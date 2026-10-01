import type { WikiPage } from '@/stores/wiki';

/**
 * 站内「相对文件名链接」解析工具。
 *
 * 文档正文里常出现仓库式相对链接，例如：
 *   [流式输出](./流式输出)
 *   [API 参考](./API参考.md#12-codewiki代码仓库-wiki)
 *   [设计系统](../design-system/00-设计系统规范.md)
 *
 * 这些链接指向的是“标题/文件名”而非 wiki 页面 ID。打开时无法直接命中
 * /space/:sid/page/:pid 路由，需要用标题做模糊匹配来定位真实页面。
 */

/** 去掉文档扩展名，去掉分隔符/括号/空格并转小写，用于标题对拍。
 *  如「API：Chat Completions」与「API-Chat-Completions」归一化后一致。 */
export function normalizeTitleForMatch(s: string): string {
  return s
    .replace(/\.(md|markdown|txt)$/i, '')
    .toLowerCase()
    .replace(/[\s\-_./\\（）()【】\[\]：:、，,。·&+#"'！!？?]+/g, '')
    .trim();
}

/** 常见标题前缀，去掉后能让「sse-iwiki 多人协作实现说明」匹配到「多人协作实现说明」。 */
const TITLE_PREFIXES = [
  'sseiwiki',
  'sseiwikiapi',
  'iwiki',
  'sse',
];

function stripTitlePrefix(s: string): string {
  let out = s;
  for (const p of TITLE_PREFIXES) {
    if (out.startsWith(p)) {
      out = out.slice(p.length);
      break;
    }
  }
  return out;
}

/** 从相对链接里取出“候选标题词”：去掉目录、.md 扩展名与 #锚点。
 *  './API参考.md#12-xxx' → 'API参考'；'../design-system/00-设计系统规范.md' → '00-设计系统规范' */
export function titleTokenFromHref(href: string): string {
  const withoutQuery = href.split('?')[0];
  const withoutAnchor = withoutQuery.split('#')[0];
  const seg = withoutAnchor.split('/').filter(Boolean).pop() ?? withoutAnchor;
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

function pageMatchScore(title: string, token: string): number {
  const t = normalizeTitleForMatch(title);
  const k = normalizeTitleForMatch(token);
  if (!t || !k) return 0;
  // 去前缀后再比一次（sse-iwiki xxx ↔ xxx）
  const tNoPrefix = stripTitlePrefix(t);
  const kNoPrefix = stripTitlePrefix(k);
  if (t === k || tNoPrefix === kNoPrefix) return 100;
  // 子串包含（较长一边包含较短一边）；太短易误匹配
  const minLen = Math.min(t.length, k.length);
  if (minLen < 4) return 0;
  if (tNoPrefix.includes(kNoPrefix) || kNoPrefix.includes(tNoPrefix)) return 60;
  // 去掉首部序号前缀（00-、PRD-004-）后包含
  const tNum = t.replace(/^\d{2,}[a-z0-9\-_]*/, '');
  const kNum = k.replace(/^\d{2,}[a-z0-9\-_]*/, '');
  if (tNum.length >= 4 && (tNum.includes(kNum) || kNum.includes(tNum))) return 40;
  return 0;
}

/**
 * 在候选页面里按标题匹配链接 token。优先同空间、分数高者；分数相同取标题更短更精确的。
 * 返回命中页面；找不到返回 undefined（调用方回退到常规路由/404）。
 */
export function findPageByTitleToken(
  candidates: WikiPage[],
  token: string,
  preferredSpaceId?: string
): WikiPage | undefined {
  if (!token) return undefined;
  let best: WikiPage | undefined;
  let bestScore = 0;
  for (const p of candidates) {
    const score = pageMatchScore(p.title, token);
    if (score <= 0) continue;
    let effective = score;
    if (preferredSpaceId && p.spaceId === preferredSpaceId) effective += 20;
    if (effective > bestScore) {
      bestScore = effective;
      best = p;
    } else if (effective === bestScore && best) {
      // 同分取标题更精确（更短）的
      if (p.title.length < best.title.length) best = p;
    }
  }
  return best;
}
