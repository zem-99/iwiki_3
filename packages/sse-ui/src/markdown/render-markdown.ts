/**
 * 统一 Markdown → HTML（阅读 / 双栏预览共用），基于 markdown-it。
 * 覆盖：标题 h1–h6、表格、任务列表、代码围栏、mermaid、站内链接。
 */
import MarkdownIt from 'markdown-it';
import { normalizeMarkdownContent } from './normalize';
import { codeCopyButtonHtml } from '../utils/code-copy';
import { parseVideoReference, videoEmbedIframeHtml } from './video-embed';
import { INLINE_FONT_SYNTAX } from './md-html';
import { INLINE_ALIGN_SYNTAX, cleanAlignArtifacts } from './inline-align-mark';

type Md = InstanceType<typeof MarkdownIt>;

function escapeAttr(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function attrStr(v: string | number | null | undefined): string {
  return v == null ? '' : String(v);
}

function isInternalHref(href: string) {
  if (!href || href.startsWith('#') || href.startsWith('mailto:')) return false;
  if (/^https?:\/\//i.test(href)) {
    try {
      const u = new URL(href);
      return typeof window !== 'undefined' && u.origin === window.location.origin;
    } catch {
      return false;
    }
  }
  return href.startsWith('/') || href.startsWith('./') || href.startsWith('../');
}

/**
 * 附件/上传文件链接：dev 为 `/api/uploads/files/...`，
 * 生产为 `https://<host>/iwiki-api/uploads/files/...`（同源绝对地址）。
 * 仅凭 `/api/uploads/` 前缀判断会漏掉生产地址，故统一按路径片段识别。
 */
function isUploadHref(href: string) {
  if (!href) return false;
  let path = href;
  if (/^https?:\/\//i.test(href)) {
    try {
      path = new URL(href).pathname;
    } catch {
      return false;
    }
  }
  return path.startsWith('/api/uploads/') || path.includes('/uploads/files/');
}

function headingId(title: string) {
  return title
    .toLowerCase()
    .replace(/[^\w\u4e00-\u9fff-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

/** GFM 任务列表：把 `- [ ]` / `- [x]` 转成带勾选框的 li */
function applyTaskListPlugin(md: Md) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  md.core.ruler.after('inline', 'sl_task_lists', (state: any) => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      if (tokens[i].type !== 'inline') continue;
      const inline = tokens[i];
      if (tokens[i - 1]?.type !== 'paragraph_open') continue;
      if (tokens[i - 2]?.type !== 'list_item_open') continue;
      const m = String(inline.content).match(/^\[([ xX])\]\s+([\s\S]*)$/);
      if (!m) continue;
      const checked = m[1].toLowerCase() === 'x';
      const li = tokens[i - 2];
      li.attrSet('class', checked ? 'sl-md-task-item is-done' : 'sl-md-task-item');
      for (let j = i - 3; j >= 0; j--) {
        if (tokens[j].type === 'bullet_list_open') {
          const cls = attrStr(tokens[j].attrGet('class'));
          if (!cls.includes('sl-md-task')) {
            tokens[j].attrSet('class', `${cls ? `${cls} ` : ''}sl-md-task`);
          }
          break;
        }
        if (tokens[j].type === 'bullet_list_close') break;
      }
      const rest = m[2];
      const box = new state.Token('html_inline', '', 0);
      box.content = `<span class="sl-md-task-box" aria-hidden="true">${checked ? '✓' : ''}</span>`;
      const parsed = md.parseInline(rest, state.env);
      const kids = parsed[0]?.children || [];
      inline.content = rest;
      inline.children = [box, ...kids];
    }
  });
}

/** 行内字体：%%font:<档位> <文字>%% → <span data-inline-font>（与编辑器序列化约定共用一条语法） */
function applyInlineFontPlugin(md: Md) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  md.core.ruler.after('inline', 'sl_inline_fonts', (state: any) => {
    const textToken = (src: string) => {
      const t = new state.Token('text', '', 0);
      t.content = src;
      return t;
    };
    for (const token of state.tokens) {
      if (token.type !== 'inline' || !token.children) continue;
      if (!token.content.includes('%%font:')) continue;

      // 在 children 层改写（不能按 token.content 重建：会把 markdown-it
      // 已解析好的链接等结构破坏成字面文本）。语法可能被粗体等行内
      // 标记拆散进多个相邻 token —— 向后累积到闭合再整体重建。
      const children: unknown[] = [];
      for (let i = 0; i < token.children.length; i++) {
        const child = token.children[i];
        if (child.type !== 'text' || !child.content.includes('%%font:')) {
          children.push(child);
          continue;
        }
        let acc = child.content;
        let j = i;
        let m = INLINE_FONT_SYNTAX.exec(acc);
        while (!m && j + 1 < token.children.length) {
          acc += token.children[++j].content ?? '';
          m = INLINE_FONT_SYNTAX.exec(acc);
        }
        if (!m) {
          children.push(child);
          continue;
        }
        // 循环处理余量：相邻两个字体覆盖的 %%%% 连接会让第二段的
        // 开头少一个 %（被第一段的闭合吃掉半个），必须继续扫描，
        // 否则第二段会以字面文本直出
        let rest = acc;
        while (rest) {
          const m2 = INLINE_FONT_SYNTAX.exec(rest);
          if (!m2) {
            children.push(textToken(rest));
            break;
          }
          if (m2.index > 0) children.push(textToken(rest.slice(0, m2.index)));
          const open = new state.Token('html_inline', '', 0);
          open.content = `<span data-inline-font="${escapeAttr(m2[1])}">`;
          children.push(open);
          // 内部内容继续走行内解析：字体里的粗体/链接等照常渲染
          children.push(...(md.parseInline(m2[2], state.env)[0]?.children ?? []));
          const close = new state.Token('html_inline', '', 0);
          close.content = '</span>';
          children.push(close);
          rest = rest.slice(m2.index + m2[0].length);
        }
        i = j;
      }
      token.children = children as typeof token.children;
    }
  });
}

/**
 * 行内对齐：%%align:<档位> <文字>%% → <span data-align>（与编辑器序列化约定共用一条语法）。
 * 实现与行内字体插件同构：markdown-it 是 html:false，原始 HTML 不生效，
 * 必须靠插件把语法转成 html_inline token。
 */
function applyInlineAlignPlugin(md: Md) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  // 必须排在字体插件之后：清理残骸时不能碰到同段的 %%font:…%%
  md.core.ruler.after('sl_inline_fonts', 'sl_inline_aligns', (state: any) => {
    const textToken = (src: string) => {
      const t = new state.Token('text', '', 0);
      t.content = src;
      return t;
    };
    for (const token of state.tokens) {
      if (token.type !== 'inline' || !token.children) continue;
      if (!token.content.includes('%%align:')) continue;

      const children: unknown[] = [];
      for (let i = 0; i < token.children.length; i++) {
        const child = token.children[i];
        if (child.type !== 'text' || !child.content.includes('%%align:')) {
          children.push(child);
          continue;
        }
        // 语法可能被粗体等行内标记拆散进多个相邻 token —— 向后累积到闭合再整体重建
        let acc = child.content;
        let j = i;
        let m = INLINE_ALIGN_SYNTAX.exec(acc);
        while (!m && j + 1 < token.children.length) {
          acc += token.children[++j].content ?? '';
          m = INLINE_ALIGN_SYNTAX.exec(acc);
        }
        if (!m) {
          children.push(child);
          continue;
        }
        // 相邻两个对齐覆盖的 %%%% 连接会让第二段开头少一个 %，继续扫描余量
        let rest = acc;
        while (rest) {
          const m2 = INLINE_ALIGN_SYNTAX.exec(rest);
          if (!m2) {
            children.push(textToken(rest));
            break;
          }
          if (m2.index > 0) children.push(textToken(rest.slice(0, m2.index)));
          const open = new state.Token('html_inline', '', 0);
          open.content = `<span data-align="${escapeAttr(m2[1])}">`;
          children.push(open);
          // 内部内容继续走行内解析：对齐里的粗体/链接等照常渲染
          children.push(...(md.parseInline(m2[2], state.env)[0]?.children ?? []));
          const close = new state.Token('html_inline', '', 0);
          close.content = '</span>';
          children.push(close);
          rest = rest.slice(m2.index + m2[0].length);
        }
        i = j;
      }
      token.children = children as typeof token.children;
    }
    // 残缺/嵌套残骸：语法不完整时只留文字，别让 `%%align:center` 漏到正文里
    for (const token of state.tokens) {
      if (token.type !== 'inline' || !token.children) continue;
      for (const child of token.children) {
        if (child.type === 'text' && child.content.includes('%%')) {
          child.content = cleanAlignArtifacts(child.content);
        }
      }
    }
  });
}

function applyVideoEmbedPlugin(md: Md) {
  md.core.ruler.push('sse_video_embeds', (state) => {
    for (const token of state.tokens) {
      if (token.type !== 'inline' || !token.children) continue;

      const match = /^\s*\{\{video:(\S+)\}\}\s*$/.exec(token.content);
      if (!match) continue;

      const videoID = parseVideoReference(match[1]);
      if (!videoID) continue;

      const embed = new state.Token('html_inline', '', 0);
      embed.content = videoEmbedIframeHtml(videoID);
      token.children = [embed];
    }
  });
}

function createMd(): Md {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    typographer: false,
    // 单个换行渲染为 <br>（GFM 语义）：编辑器内按 Enter 的所见与发布后一致，
    // 否则换行渲染成空格，出现「编辑时换行、发布后变一行」的不一致
    breaks: true,
  });

  applyTaskListPlugin(md);
  applyInlineFontPlugin(md);
  applyInlineAlignPlugin(md);
  applyVideoEmbedPlugin(md);

  md.renderer.rules.heading_open = (tokens, idx) => {
    const token = tokens[idx];
    const level = token.tag.slice(1);
    let title = '';
    for (let i = idx + 1; i < tokens.length; i++) {
      if (tokens[i].type === 'heading_close') break;
      if (tokens[i].type === 'inline') title += tokens[i].content;
    }
    const id = escapeAttr(headingId(title));
    return `<h${level} id="${id}" class="sl-md-h">`;
  };

  const defaultLinkOpen =
    md.renderer.rules.link_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const href = attrStr(token.attrGet('href'));
    // 评论里的 @提及：`@[显示名](user:<id>)` 渲染成标签，不是链接（不跳转、不带 href）
    if (href.startsWith('user:')) {
      token.tag = 'span';
      token.attrSet('class', 'sl-md-mention');
      token.attrSet('data-user-id', href.slice('user:'.length));
      const hrefIdx = token.attrIndex('href');
      if (hrefIdx >= 0 && token.attrs) token.attrs.splice(hrefIdx, 1);
      return defaultLinkOpen(tokens, idx, options, env, self);
    }
    // 附件/上传文件下载链接：直接走浏览器下载，不走 SPA 路由
    if (isUploadHref(href)) {
      token.attrSet('download', '');
      return defaultLinkOpen(tokens, idx, options, env, self);
    }
    if (isInternalHref(href)) {
      token.attrSet('class', 'sl-md-wiki-link');
      token.attrSet('data-wiki-link', '1');
      const tIdx = token.attrIndex('target');
      if (tIdx >= 0 && token.attrs) token.attrs.splice(tIdx, 1);
    } else if (/^https?:\/\//i.test(href)) {
      token.attrSet('class', 'sl-md-ext-link');
      token.attrSet('target', '_blank');
      token.attrSet('rel', 'noopener noreferrer');
    }
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  md.renderer.rules.link_close = (tokens, idx) => {
    let depth = 1;
    let openTok: (typeof tokens)[number] | null = null;
    for (let i = idx - 1; i >= 0; i--) {
      if (tokens[i].type === 'link_close') depth += 1;
      if (tokens[i].type === 'link_open') {
        depth -= 1;
        if (depth === 0) {
          openTok = tokens[i];
          break;
        }
      }
    }
    const cls = attrStr(openTok?.attrGet('class'));
    if (cls.includes('sl-md-mention')) {
      return '</span>';
    }
    if (cls.includes('sl-md-ext-link')) {
      return '<span class="sl-md-ext-icon" aria-hidden="true">↗</span></a>';
    }
    return '</a>';
  };

  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    const info = (token.info || '').trim();
    const lang = info.split(/\s+/)[0]?.toLowerCase() || '';
    if (lang === 'mermaid') {
      const body = token.content.replace(/\n$/, '');
      return (
        `<figure class="sl-md-diagram">` +
        `<figcaption class="sl-md-diagram__cap">流程图</figcaption>` +
        `<div class="sl-mermaid" data-mermaid="${encodeURIComponent(body)}"></div>` +
        `</figure>\n`
      );
    }
    // 语言条始终渲染：即使没写语言，复制按钮也需要落点
    const langLabel = `<span class="sl-md-code-lang">${escapeAttr(lang || 'text')}</span>`;
    const code = md.utils.escapeHtml(token.content);
    return (
      `<div class="sl-md-codeblock">` +
      `<div class="sl-md-codeblock__bar">${langLabel}${codeCopyButtonHtml()}</div>` +
      `<pre><code class="language-${escapeAttr(lang || 'text')}">${code}</code></pre>` +
      `</div>\n`
    );
  };

  md.renderer.rules.table_open = () => `<div class="sl-md-table-wrap"><table class="sl-md-table">`;
  md.renderer.rules.table_close = () => `</table></div>\n`;

  md.renderer.rules.image = (tokens, idx) => {
    const token = tokens[idx];
    const src = attrStr(token.attrGet('src'));
    const alt = token.content || '';
    const title = token.attrGet('title');
    const titleAttr = title != null ? ` title="${escapeAttr(attrStr(title))}"` : '';
    const img = `<img class="sl-md-img" src="${escapeAttr(src)}" alt="${escapeAttr(alt)}"${titleAttr} loading="lazy" />`;
    /*
     * 图注：借用标准 Markdown 的 title 位——`![alt](src "图注文字")`。
     * 选它是因为它本来就是标准语法，导出成 .md 后在别的工具里也不会变成乱码。
     */
    const cap = title
      ? `<figcaption class="sl-md-figure__cap">${md.utils.escapeHtml(attrStr(title))}</figcaption>`
      : '';
    return `<figure class="sl-md-figure">${img}${cap}</figure>`;
  };

  return md;
}

/**
 * 图注 / 表注的第二种写法：元素后面紧跟一个「图：xxx」「表：xxx」「视频：xxx」独立段落。
 *
 * 图片的图注优先用 `![alt](src "图注")`；表格、流程图、视频在标准 Markdown 里
 * 没有对应的标题语法，只能用这个约定（GFM 也没有表格标题）。
 */
function attachCaptions(html: string): string {
  let out = html;
  // 视频先包成 figure，好跟图片 / 流程图走同一套图注处理
  out = out.replace(
    /(<iframe class="sl-md-video-embed"[\s\S]*?<\/iframe>)/g,
    '<figure class="sl-md-figure sl-md-figure--video">$1</figure>'
  );
  // 表格：紧跟其后的「表：xxx」收进 figure
  out = out.replace(
    /(<div class="sl-md-table-wrap">[\s\S]*?<\/div>)(\s*<p>表\s*[:：]\s*([^<]*?)<\/p>)/g,
    (_m, table: string, _cap: string, text: string) =>
      `<figure class="sl-md-figure sl-md-figure--table">${table}<figcaption class="sl-md-figure__cap">${text.trim()}</figcaption></figure>`
  );
  // 图片 / 流程图 / 视频：紧跟其后的「图：」「视频：」追加到 figure 末尾（显示在下方）
  out = out.replace(
    /(<\/figure>)(\s*<p>(?:图|视频)\s*[:：]\s*([^<]*?)<\/p>)/g,
    (_m, close: string, _cap: string, text: string) =>
      `<figcaption class="sl-md-figure__cap">${text.trim()}</figcaption>${close}`
  );
  return out;
}

let mdInstance: Md | null = null;

function getMd(): Md {
  if (!mdInstance) mdInstance = createMd();
  return mdInstance;
}

/** Markdown → 安全 HTML（已 normalize） */
export function renderMarkdownToHtml(src: string): string {
  const normalized = normalizeMarkdownContent(src);
  if (!normalized.trim()) return '';
  return attachCaptions(getMd().render(normalized));
}

export { normalizeMarkdownContent };
