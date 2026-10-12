/**
 * wikilink 渲染变换（FM 规范 v1 §3.4）——阅读态把 [[…]] 预解析为标准链接。
 *
 * 与 API 侧 services/links/wikilink.ts 是同一算法的镜像（围栏/行内代码跳过 +
 * 文法），此处单独存在的理由：sse-ui 不感知文档目录，解析数据来自链接索引 API。
 * M3 投影层落地时一并抽取为共享包（总体计划 ADR 记录在案）。
 * 键口径与 page_links 唯一索引一致：raw|heading|display。
 */

export type PageLinkItem = {
  raw: string;
  display: string | null;
  heading: string | null;
  target: { pageId: string; title: string; spaceId: string } | null;
};

const WIKILINK_RE = /\[\[([^\[\]|\n]+)(?:\|([^\]|\n]*))?\]\]/g;
const FENCE_RE = /^\s{0,3}(```|~~)/;

/** 与 sse-ui render-markdown.ts 的 headingId 保持一致（锚点跳转才对得上） */
function headingId(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\w一-鿿-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

/** 链接显示文本里的 [] 转义（否则会截断 Markdown 链接语法） */
function escapeLinkText(text: string): string {
  return text.replace(/([[\]])/g, '\\$1');
}

/** 行内代码切分：CommonMark 式反引号串匹配（N 开、恰好 N 闭） */
function splitPlainText(line: string): { text: string; start: number }[] {
  const out: { text: string; start: number }[] = [];
  let i = 0;
  let buf = '';
  let bufStart = 0;
  const flush = (end: number) => {
    if (buf) out.push({ text: buf, start: bufStart });
    buf = '';
    bufStart = end;
  };
  while (i < line.length) {
    if (line[i] === '`') {
      let n = 0;
      while (line[i + n] === '`') n++;
      let j = i + n;
      let closed = -1;
      while (j < line.length) {
        if (line[j] === '`') {
          let m = 0;
          while (line[j + m] === '`') m++;
          if (m === n) {
            closed = j;
            break;
          }
          j += m;
        } else {
          j++;
        }
      }
      if (closed >= 0) {
        flush(i);
        i = closed + n;
        bufStart = i;
      } else {
        buf += line.slice(i, i + n);
        i += n;
      }
    } else {
      buf += line[i];
      i++;
    }
  }
  flush(line.length);
  return out;
}

/**
 * 阅读态正文变换：
 * - 已解析 → `[显示名](/space/x/page/y#锚)`（复用 sl-md-wiki-link 内链渲染与 SPA 路由）；
 * - 断链 → 纯文本显示名（去括号，规范 §3.4：不提供点击创建）；
 * - 索引里查不到（内容刚改、索引未跑完）→ 保留原文，下轮渲染自然收敛；
 * - 代码围栏/行内代码内不动。
 */
export function applyWikilinks(content: string, links: PageLinkItem[]): string {
  if (!content.includes('[[')) return content;
  const map = new Map(links.map((l) => [`${l.raw}|${l.heading ?? ''}|${l.display ?? ''}`, l]));

  const lines = content.split('\n');
  let inFence = false;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]!;
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const span of splitPlainText(line)) {
      // 先在原文片段上收集全部命中，再从右往左替换（索引不漂移）
      WIKILINK_RE.lastIndex = 0;
      const hits: { index: number; full: string; repl: string }[] = [];
      let m: RegExpExecArray | null;
      while ((m = WIKILINK_RE.exec(span.text))) {
        const target = m[1]!.trim();
        if (!target) continue;
        if (m.index > 0 && span.text[m.index - 1] === '!') continue; // ![[嵌入]]
        const hashIdx = target.indexOf('#');
        const raw = (hashIdx >= 0 ? target.slice(0, hashIdx) : target).trim();
        const heading = hashIdx >= 0 ? target.slice(hashIdx + 1).trim() : '';
        const display = (m[2] ?? '').trim();
        if (!raw) continue;
        const item = map.get(`${raw}|${heading}|${display}`);
        if (!item) continue; // 索引未含（内容刚改、索引未收敛）：保留原文
        const repl = item.target
          ? `[${escapeLinkText(display || item.target.title)}](/space/${item.target.spaceId}/page/${item.target.pageId}${
              heading ? `#${encodeURIComponent(headingId(heading))}` : ''
            })`
          : escapeLinkText(display || raw); // 断链 → 纯文本
        hits.push({ index: m.index, full: m[0], repl });
      }
      if (!hits.length) continue;
      let replaced = span.text;
      for (let k = hits.length - 1; k >= 0; k--) {
        const h = hits[k]!;
        replaced = replaced.slice(0, h.index) + h.repl + replaced.slice(h.index + h.full.length);
      }
      lines[li] = line.slice(0, span.start) + replaced + line.slice(span.start + span.text.length);
    }
  }
  return lines.join('\n');
}
