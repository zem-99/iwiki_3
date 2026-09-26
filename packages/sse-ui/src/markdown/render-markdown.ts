/**
 * 统一 Markdown → HTML（阅读 / 双栏预览共用），基于 markdown-it。
 * 覆盖：标题 h1–h6、表格、任务列表、代码围栏、mermaid、站内链接。
 */
import MarkdownIt from 'markdown-it';
import { normalizeMarkdownContent } from './normalize';
import { codeCopyButtonHtml } from '../utils/code-copy';
import { parseVideoReference, videoEmbedIframeHtml } from './video-embed';
import { INLINE_FONT_SYNTAX } from './md-html';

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
  const parseChildren = (state: any, src: string) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (md.parseInline(src, state.env)[0]?.children ?? []) as any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  md.core.ruler.after('inline', 'sl_inline_fonts', (state: any) => {
    for (const token of state.tokens) {
      if (token.type !== 'inline' || !token.children) continue;
      if (!token.content.includes('%%font:')) continue;
      // 不能按 children 逐个改写：粗体等行内标记会把语法拆散进多个 text token。
      // token.content 始终是原始文本 —— 以它为准按语法切段，逐段重新行内解析。
      const children: unknown[] = [];
      let rest: string = token.content;
      while (rest) {
        const m = INLINE_FONT_SYNTAX.exec(rest);
        if (!m) {
          children.push(...parseChildren(state, rest));
          break;
        }
        if (m.index > 0) children.push(...parseChildren(state, rest.slice(0, m.index)));
        const open = new state.Token('html_inline', '', 0);
        open.content = `<span data-inline-font="${escapeAttr(m[1])}">`;
        children.push(open);
        // 内部内容继续走行内解析：字体里的粗体/斜体等嵌套标记照常渲染
        children.push(...parseChildren(state, m[2]));
        const close = new state.Token('html_inline', '', 0);
        close.content = '</span>';
        children.push(close);
        rest = rest.slice(m.index + m[0].length);
      }
      token.children = children as typeof token.children;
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
    breaks: false,
  });

  applyTaskListPlugin(md);
  applyInlineFontPlugin(md);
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
    return `<figure class="sl-md-figure">${img}</figure>`;
  };

  return md;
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
  return getMd().render(normalized);
}

export { normalizeMarkdownContent };
