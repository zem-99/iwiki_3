/** Markdown ↔ HTML（编辑器所见即所得用，覆盖常用块/行内语法 + GFM 表格） */
import { codeCopyButtonHtml } from '../utils/code-copy';
import { parseVideoReference, videoEmbedCardHtml } from './video-embed';
import { embedToMarkdown, parseEmbedMarkdown, type EmbedAttrs } from '../embed/embed-types';
import { diagramToMarkdown, parseDiagramMarkdown, type DiagramEmbedConfig } from '../embed/diagram-types';
import { INLINE_ALIGN_SYNTAX, cleanAlignArtifacts } from './inline-align-mark';

function escapeHtml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}

/**
 * 行内字体（选区级字体标记）的自定义 Markdown 语法：%%font:<档位> <文字>%%
 * Markdown 没有字体语法，两端（编辑器解析/阅读端 markdown-it）共用这一约定。
 * 档位与文档级字体一致：yahei / kai / song / hei / tencent。
 * 分隔符必须用空格不能用 `|`：带竖线的行会被表格解析器误判为表格行。
 */
export const INLINE_FONT_SYNTAX = /%%font:([a-zA-Z][a-zA-Z0-9]*) ((?:[^%]|%(?!%))*)%%/;

function inlineMd(text: string): string {
  const slots: string[] = [];
  const park = (html: string) => {
    const i = slots.length;
    slots.push(html);
    return `\u0000${i}\u0000`;
  };
  // 行内字体必须在 HTML 转义之前切出：内部内容按「原始文本」递归解析，
  // 否则会二次转义（& → &amp;amp;）；递归返回的是已解析完的 HTML，再整体 park。
  // 每次调用新建全局正则：递归共享 /g 实例会互相踩 lastIndex。
  let s = text.replace(
    new RegExp(INLINE_FONT_SYNTAX.source, 'g'),
    (_m, f: string, inner: string) => park(`<span data-inline-font="${f}">${inlineMd(inner)}</span>`)
  );
  // 行内对齐：与字体同族（%%align:<档位> 文字%%），同样的转义前切出 + 递归解析
  s = s.replace(
    new RegExp(INLINE_ALIGN_SYNTAX.source, 'g'),
    (_m, a: string, inner: string) => park(`<span data-align="${a}">${inlineMd(inner)}</span>`)
  );
  // 残缺/嵌套残骸：语法不完整时把代码吃掉，只留文字，别漏到正文里
  s = cleanAlignArtifacts(s);
  s = escapeHtml(s);
  s = s.replace(/`([^`]+)`/g, (_m, c: string) => park(`<code>${c}</code>`));
  s = s.replace(/!\[(.*?)\]\(([^)\s]+)\)/g, (_m, alt: string, href: string) =>
    park(`<img src="${escapeAttr(href)}" alt="${escapeAttr(alt)}" />`)
  );
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) =>
    park(`<a href="${escapeAttr(href)}">${label}</a>`)
  );
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  // 槽位内容里可能还嵌着其他槽位标记（如字体 span 嵌在链接 label 里）：
  // 递归解析，否则内层标记泄漏成「 0  1 」之类的乱码文字
  const resolveSlots = (html: string, depth = 0): string =>
    depth > 8 ? html : html.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => resolveSlots(slots[Number(i)] ?? '', depth + 1));
  return resolveSlots(s);
}

function parseTableRow(line: string): string[] {
  const t = line.trim();
  const inner = t.startsWith('|') ? t.slice(1) : t;
  const trimmed = inner.endsWith('|') ? inner.slice(0, -1) : inner;
  return trimmed.split('|').map((c) => c.trim());
}

function isTableSep(line: string): boolean {
  const cells = parseTableRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function isTableRow(line: string): boolean {
  const t = line.trim();
  return t.includes('|') && !isTableSep(t) && parseTableRow(t).length >= 2;
}

function renderTableHtml(rows: string[]): string {
  if (!rows.length) return '';
  const bodySrc = rows.slice(1).filter((r) => !isTableSep(r));
  const header = parseTableRow(rows[0]);
  const thead = `<thead><tr>${header.map((c) => `<th>${inlineMd(c)}</th>`).join('')}</tr></thead>`;
  const tbody = bodySrc.length
    ? `<tbody>${bodySrc
        .map((row) => {
          const cells = parseTableRow(row);
          while (cells.length < header.length) cells.push('');
          return `<tr>${cells
            .slice(0, header.length)
            .map((c) => `<td>${inlineMd(c)}</td>`)
            .join('')}</tr>`;
        })
        .join('')}</tbody>`
    : '<tbody><tr>' + header.map(() => '<td><br></td>').join('') + '</tr></tbody>';
  return `<div class="sl-md-table-wrap"><table class="sl-md-table">${thead}${tbody}</table></div>`;
}

/**
 * 文本是否含「块级」Markdown 结构（用于大段粘贴：有结构才逐行建块，否则用少 DOM 的 br 方案）。
 */
export function hasMarkdownStructure(text: string): boolean {
  const src = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return (
    /^(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```)/m.test(src) ||
    /^\{\{video:\S+\}\}$/m.test(src) ||
    /^\{\{embed:[^}]+\}\}$/m.test(src) ||
    /^\{\{diagram:[^}]+\}\}$/m.test(src) ||
    /^\|.+\|/m.test(src) ||
    /^---+$/m.test(src.trim()) ||
    /\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|!\[[^\]]*\]\([^)]+\)/.test(src)
  );
}

/**
 * 文本是否像 Markdown（粘贴 / 当前行自动渲染用）。
 * 宽松：多行、标题、列表、表格、代码围栏、引用、常见行内标记。
 */
export function looksLikeMarkdown(text: string): boolean {
  const src = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!src.trim()) return false;
  if (src.includes('\n')) return true;
  return hasMarkdownStructure(src);
}

/** 纯文本大段：用 br 合并，避免上万个 <p> 卡死 */
export function plainTextToEditableHtml(src: string): string {
  if (!src.trim()) return '<p><br></p>';
  const lines = src.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const CHUNK = 80;
  const parts: string[] = [];
  for (let i = 0; i < lines.length; i += CHUNK) {
    const slice = lines.slice(i, i + CHUNK);
    const body = slice.map((l) => (l ? inlineMd(l) : '')).join('<br>');
    parts.push(`<p>${body || '<br>'}</p>`);
  }
  return parts.join('') || '<p><br></p>';
}

/** 当前块文本是否应触发「源码 → 渲染」 */
export function looksLikeMarkdownBlock(text: string): boolean {
  const src = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trimEnd();
  if (!src.trim()) return false;
  const lines = src.split('\n');
  return lines.some(
    (line) =>
      /^(#{1,6})\s+\S/.test(line) ||
      /^[-*+]\s+\S/.test(line) ||
      /^\d+\.\s+\S/.test(line) ||
      /^>\s+\S/.test(line) ||
      isTableRow(line) ||
      isTableSep(line) ||
      /^```/.test(line) ||
      /^---+$/.test(line.trim()) ||
      /^\{\{video:\S+\}\}$/.test(line) ||
      /^\{\{embed:[^}]+\}\}$/.test(line) ||
      /^\{\{diagram:[^}]+\}\}$/.test(line) ||
      /\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|!\[[^\]]*\]\([^)]+\)/.test(line)
  );
}

function renderMermaidBlockHtml(body: string): string {
  const normalized = body.replace(/\n$/, '');
  const isEmpty = !normalized.trim();
  const encoded = encodeURIComponent(normalized);
  const codeText = escapeHtml(normalized);
  return (
    `<figure class="sl-md-diagram sl-md-mermaid-block${isEmpty ? ' is-editing' : ''}" data-mermaid="${encoded}" contenteditable="false">` +
    `<figcaption class="sl-md-diagram__cap" contenteditable="false">` +
    `<span class="sl-md-diagram__label">流程图 · mermaid</span>` +
    `<span class="sl-md-diagram__actions">` +
    `<button type="button" class="sl-md-diagram__btn" data-mermaid-toggle="1">${isEmpty ? '预览图表' : '编辑源码'}</button>` +
    `${codeCopyButtonHtml()}` +
    `</span>` +
    `</figcaption>` +
    `<div class="sl-mermaid" data-mermaid-svg="1"></div>` +
    `<pre class="sl-md-mermaid-src" data-lang="mermaid" contenteditable="${isEmpty ? 'true' : 'false'}"><code class="language-mermaid">${codeText || '\n'}</code></pre>` +
    `</figure>`
  );
}

function renderFenceHtml(lang: string, body: string): string {
  if (lang.trim().toLowerCase() === 'mermaid') {
    return renderMermaidBlockHtml(body);
  }
  return renderCodeBlockHtml(lang, body);
}

function renderCodeBlockHtml(lang: string, body: string): string {
  const safeLang = escapeAttr(lang || '');
  const label = escapeHtml(lang || 'code');
  const lines = body.replace(/\n$/, '').split('\n');
  const gutter = lines.map((_, i) => `<span>${i + 1}</span>`).join('');
  // 代码区用 &#10; 保行：contenteditable 下 textContent 仍可读换行
  const codeText = escapeHtml(lines.join('\n'));
  // code 同时携带 language-* class，Tiptap 解析时可还原代码块语言
  const codeCls = safeLang ? ` class="language-${safeLang}"` : '';
  return (
    `<div class="sl-md-codeblock"${safeLang ? ` data-lang="${safeLang}"` : ''}>` +
    `<div class="sl-md-codeblock__bar" contenteditable="false">` +
    `<span class="sl-md-code-lang">${label}</span>` +
    `${codeCopyButtonHtml()}` +
    `</div>` +
    `<div class="sl-md-codeblock__body">` +
    `<div class="sl-md-codeblock__gutter" contenteditable="false" aria-hidden="true">${gutter}</div>` +
    `<pre data-lang="${safeLang}"><code${codeCls}>${codeText || '\n'}</code></pre>` +
    `</div></div>`
  );
}

/** Markdown → 可 contenteditable 的 HTML */
export function markdownToEditableHtml(src: string): string {
  if (!src) return '<p><br></p>';
  const lines = src.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];
  let inCode = false;
  let codeLang = '';
  let codeBuf: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let listItems: string[] = [];
  /** 有序列表首行的真实编号：列表被空行拆散时逐段还原编号，不能全部从 1 重排 */
  let listStart: number | null = null;
  let tableBuf: string[] = [];
  let quoteBuf: string[] = [];
  let paraBuf: string[] = [];

  const flushList = () => {
    if (!listType) return;
    const tag = listType;
    const startAttr = tag === 'ol' && listStart !== null && listStart !== 1 ? ` start="${listStart}"` : '';
    out.push(
      `<${tag}${startAttr}>${listItems.map((t) => `<li>${inlineMd(t)}</li>`).join('')}</${tag}>`
    );
    listType = null;
    listItems = [];
    listStart = null;
  };

  const flushTable = () => {
    if (!tableBuf.length) return;
    out.push(renderTableHtml(tableBuf));
    tableBuf = [];
  };

  const flushQuote = () => {
    if (!quoteBuf.length) return;
    out.push(
      `<blockquote>${quoteBuf.map((t) => `<p>${inlineMd(t)}</p>`).join('')}</blockquote>`
    );
    quoteBuf = [];
  };

  // 普通段落：连续的非空行合并为同一个 <p>，行间软换行记作 <br>。
  // 空行是「段间分隔符」；但连续两个空行 = 一个空段落（往返保留用户按两次
  // Enter 产生的空段落），其与 blockToMd 的「空 <p> → '\n\n'」互逆。
  const flushPara = () => {
    if (!paraBuf.length) return;
    const body = paraBuf.map((t) => inlineMd(t)).join('<br>');
    out.push(`<p>${body || '<br>'}</p>`);
    paraBuf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (inCode) {
      if (line.startsWith('```')) {
        out.push(renderFenceHtml(codeLang, codeBuf.join('\n')));
        codeBuf = [];
        codeLang = '';
        inCode = false;
      } else {
        codeBuf.push(line);
      }
      continue;
    }

    if (line.startsWith('```')) {
      flushPara();
      flushList();
      flushTable();
      flushQuote();
      inCode = true;
      codeLang = line.slice(3).trim();
      continue;
    }

    const diagramSyntax = /^\{\{diagram:([^}]+)\}\}$/.exec(line.trim());
    if (diagramSyntax) {
      const cfg = parseDiagramMarkdown(diagramSyntax[1]!);
      if (cfg) {
        out.push(`<figure class="sl-md-diagram" data-diagram="${encodeURIComponent(JSON.stringify(cfg))}" contenteditable="false"></figure>`);
        continue;
      }
    }
    const embedSyntax = /^\{\{embed:([^}]+)\}\}$/.exec(line.trim());
    if (embedSyntax) {
      const parsed = parseEmbedMarkdown(embedSyntax[1]!);
      if (parsed) {
        out.push(embedFigureHtml(parsed));
        continue;
      }
    }
    const videoSyntax = /^\{\{video:(\S+)\}\}$/.exec(line.trim());
    const videoID = videoSyntax ? parseVideoReference(videoSyntax[1]) : null;
    if (videoID) {
      flushPara();
      flushList();
      flushTable();
      flushQuote();
      out.push(videoEmbedCardHtml(videoID));
      continue;
    }

    // 表格：连续 | 行（含分隔行）
    if (isTableRow(line) || (tableBuf.length && isTableSep(line))) {
      flushPara();
      flushList();
      flushQuote();
      tableBuf.push(line);
      const next = lines[i + 1];
      if (!next || !(isTableRow(next) || isTableSep(next))) {
        flushTable();
      }
      continue;
    }
    flushTable();

    const quote = line.match(/^>\s?(.*)$/);
    if (quote) {
      flushPara();
      flushList();
      quoteBuf.push(quote[1]);
      const next = lines[i + 1];
      if (!next || !/^>\s?/.test(next)) flushQuote();
      continue;
    }
    flushQuote();

    const ol = line.match(/^(\d+)\.\s+(.*)$/);
    const ul = line.match(/^[-*+]\s+(.*)$/);
    if (ol || ul) {
      flushPara();
      const nextType = ol ? 'ol' : 'ul';
      const text = (ol ? ol[2] : ul![1]) as string;
      if (listType && listType !== nextType) flushList();
      // 首个条目记下真实编号（"10. xxx" 拆段后仍还原为 10 起），连续条目沿用
      if (nextType === 'ol' && (listType === null || listStart === null)) {
        listStart = Number.parseInt(ol![1], 10);
      }
      listType = nextType;
      listItems.push(text);
      continue;
    }
    flushList();

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushPara();
      const lv = heading[1].length;
      out.push(`<h${lv}>${inlineMd(heading[2])}</h${lv}>`);
      continue;
    }
    if (/^---+$/.test(line.trim()) || /^\*\*\*+$/.test(line.trim())) {
      flushPara();
      out.push('<hr>');
      continue;
    }
    const imgOnly = line.trim().match(/^!\[(.*)\]\(([^)\s]+)\)$/);
    if (imgOnly) {
      flushPara();
      out.push(
        `<p><img src="${escapeAttr(imgOnly[2])}" alt="${escapeAttr(imgOnly[1])}"></p>`
      );
      continue;
    }
    if (!line.trim()) {
      flushPara();
      // 统计连续空行：段间空行与前后段落共享分隔符，每 2 个空行还原为 1 个空段落
      //（与 blockToMd 的空 <p> → '\n\n' 互逆）。
      let blanks = 1;
      while (i + 1 < lines.length && !lines[i + 1].trim()) {
        blanks += 1;
        i += 1;
      }
      if (i < lines.length - 1) {
        const emptyParas = Math.floor(blanks / 2);
        for (let k = 0; k < emptyParas; k += 1) out.push('<p><br></p>');
      } else {
        // 尾部空行 = 尾部空段落：末尾有 1 个基线换行（文档结束符），其后每多 1 个换行
        // 对应 1 个空段落（与 editableHtmlToMarkdown 的 body + '\n'×(1+空段落数) 互逆）。
        const trailingEmpties = Math.max(0, blanks - 1);
        for (let k = 0; k < trailingEmpties; k += 1) out.push('<p><br></p>');
      }
      continue;
    }
    paraBuf.push(line);
  }
  flushList();
  flushTable();
  flushQuote();
  flushPara();
  if (inCode) {
    out.push(renderFenceHtml(codeLang, codeBuf.join('\n')));
  }
  return out.join('') || '<p><br></p>';
}

function textOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === 'br') return '\n';
  if (tag === 'img') {
    const alt = (el.getAttribute('alt') || 'image').replace(/[\[\]\(\)]/g, '');
    const src = el.getAttribute('src') || '';
    if (!src) return '';
    // 图注写进标准 Markdown 的 title 位：![alt](src "图注")。
    // 用它是因为这就是标准语法，导出后在别的 Markdown 工具里也能正常显示。
    const cap = (el.getAttribute('data-caption') || el.getAttribute('title') || '').trim();
    const title = cap ? ` "${cap.replace(/"/g, "'")}"` : '';
    return `![${alt}](${src}${title})`;
  }
  if (tag === 'strong' || tag === 'b') return `**${inlineChildren(el)}**`;
  if (tag === 'em' || tag === 'i') return `*${inlineChildren(el)}*`;
  if (tag === 'code' && el.parentElement?.tagName.toLowerCase() !== 'pre') {
    return `\`${el.textContent || ''}\``;
  }
  if (tag === 'a') {
    const href = el.getAttribute('href') || '';
    return href ? `[${inlineChildren(el)}](${href})` : inlineChildren(el);
  }
  if (tag === 'span' && el.getAttribute('data-inline-font')) {
    // 行内字体标记：序列化成自定义语法（见 INLINE_FONT_SYNTAX），跨编辑器/阅读端共用
    const inner = inlineChildren(el);
    const f = el.getAttribute('data-inline-font') ?? '';
    return inner ? `%%font:${f} ${inner}%%` : '';
  }
  if (tag === 'span' && el.getAttribute('data-align')) {
    // 行内对齐标记：序列化成自定义语法（见 INLINE_ALIGN_SYNTAX），跨编辑器/阅读端共用
    const inner = inlineChildren(el);
    const a = el.getAttribute('data-align') ?? '';
    return inner ? `%%align:${a} ${inner}%%` : '';
  }
  if (tag === 'del' || tag === 's') return `~~${inlineChildren(el)}~~`;
  return inlineChildren(el);
}

function inlineChildren(el: HTMLElement): string {
  let s = '';
  for (const child of Array.from(el.childNodes)) s += textOf(child);
  return s;
}

function embedFigureHtml(attrs: EmbedAttrs): string {
  return [
    '<figure class="sl-md-embed"',
    ` data-embed-kind="${attrs.kind}"`,
    ` data-embed-file="${attrs.fileId}"`,
    ` data-embed-src="${attrs.srcFileId}"`,
    ` data-embed-name="${attrs.name}"`,
    ` data-embed-mode="${attrs.mode}"`,
    ` data-embed-size="${attrs.size}"`,
    ` data-embed-block="${attrs.blockId}"`,
    ' contenteditable="false"></figure>',
  ].join('');
}

function blockToMd(el: HTMLElement): string {
  const tag = el.tagName.toLowerCase();
  // 富内容嵌入块：直接输出语法，不遍历内部（内部是渲染器 UI，文案不该进投影）
  if (el.classList.contains('sl-md-embed') || el.hasAttribute('data-embed-kind')) {
    const attrs: EmbedAttrs = {
      kind: (el.getAttribute('data-embed-kind') ?? 'file') as EmbedAttrs['kind'],
      fileId: el.getAttribute('data-embed-file') ?? '',
      srcFileId: el.getAttribute('data-embed-src') ?? '',
      name: el.getAttribute('data-embed-name') ?? '',
      mode: (el.getAttribute('data-embed-mode') === 'render' ? 'render' : 'card') as EmbedAttrs['mode'],
      size: Number(el.getAttribute('data-embed-size') ?? 0) || 0,
      blockId: el.getAttribute('data-embed-block') ?? '',
    };
    return `${embedToMarkdown(attrs)}\n\n`;
  }
  if (el.hasAttribute('data-diagram')) {
    // 流程图块：data-diagram 可能是 base64（编辑器）或 encodeURIComponent(JSON)（md 解析产物）
    const raw = el.getAttribute('data-diagram') ?? '';
    let config: DiagramEmbedConfig | null = parseDiagramMarkdown(raw);
    if (!config) {
      try {
        config = JSON.parse(decodeURIComponent(raw)) as DiagramEmbedConfig;
      } catch {
        config = null;
      }
    }
    const md = config ? diagramToMarkdown(JSON.stringify(config)) : '';
    return md ? `${md}\n\n` : '';
  }
  if (el.classList.contains('sl-md-video-card')) {
    const videoID = Number(el.getAttribute('data-video-id'));
    return Number.isInteger(videoID) && videoID > 0 ? `{{video:${videoID}}}\n\n` : '';
  }
  if (tag === 'h1') return `# ${inlineChildren(el).trim()}\n\n`;
  if (tag === 'h2') return `## ${inlineChildren(el).trim()}\n\n`;
  if (tag === 'h3') return `### ${inlineChildren(el).trim()}\n\n`;
  if (tag === 'h4') return `#### ${inlineChildren(el).trim()}\n\n`;
  if (tag === 'h5') return `##### ${inlineChildren(el).trim()}\n\n`;
  if (tag === 'h6') return `###### ${inlineChildren(el).trim()}\n\n`;
  if (tag === 'p') {
    let s = '';
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).tagName.toLowerCase() === 'br') {
        s += '\n';
      } else {
        s += textOf(child);
      }
    }
    const t = s.replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').trim();
    // 空段落用 '\n\n' 占位（不返回空串），保证按两次 Enter 产生的空段落能往返保留
    return t ? `${t}\n\n` : '\n\n';
  }
  if (tag === 'blockquote') {
    const inner = Array.from(el.children)
      .map((c) => blockToMd(c as HTMLElement).trim())
      .filter(Boolean)
      .join('\n');
    return `${inner
      .split('\n')
      .map((l) => (l.startsWith('>') ? l : `> ${l}`))
      .join('\n')}\n\n`;
  }
  if (tag === 'ul') {
    return (
      Array.from(el.children)
        .filter((c) => (c as HTMLElement).tagName.toLowerCase() === 'li')
        .map((li) => `- ${inlineChildren(li as HTMLElement).trim()}`)
        .join('\n') + '\n\n'
    );
  }
  if (tag === 'ol') {
    return (
      Array.from(el.children)
        .filter((c) => (c as HTMLElement).tagName.toLowerCase() === 'li')
        .map((li, i) => `${i + 1}. ${inlineChildren(li as HTMLElement).trim()}`)
        .join('\n') + '\n\n'
    );
  }
  if (tag === 'pre') {
    const code = el.querySelector('code');
    // 兼容三种来源：sl-md-codeblock 的 data-lang、Tiptap 的 code.language-*、无标注。
    const codeLangClass = /(?:^|\s)language-([\w+-]+)(?:\s|$)/.exec(code?.className ?? '')?.[1] ?? '';
    const lang =
      el.getAttribute('data-lang') ||
      el.closest('.sl-md-codeblock')?.getAttribute('data-lang') ||
      codeLangClass;
    const body = (code?.textContent ?? el.textContent ?? '').replace(/\n$/, '');
    return `\`\`\`${lang}\n${body}\n\`\`\`\n\n`;
  }
  if (tag === 'hr') return '---\n\n';
  if (tag === 'table') {
    const rows = Array.from(el.querySelectorAll('tr'));
    if (!rows.length) return '';
    const cells = (tr: Element) =>
      Array.from(tr.querySelectorAll('th,td')).map((c) =>
        (c.textContent || '').trim().replace(/\|/g, '\\|')
      );
    const head = cells(rows[0]);
    if (!head.length) return '';
    const lines = [
      `| ${head.join(' | ')} |`,
      `| ${head.map(() => '---').join(' | ')} |`,
      ...rows.slice(1).map((r) => {
        const cs = cells(r);
        while (cs.length < head.length) cs.push('');
        return `| ${cs.slice(0, head.length).join(' | ')} |`;
      }),
    ];
    // 表注：GFM 没有表格标题语法，用表格后面紧跟一行「表：xxx」的约定
    // （渲染时由 attachCaptions 识别并还原成 <figcaption>）
    const cap = (el.getAttribute('data-caption') || '').trim();
    const captionLine = cap ? `表：${cap}\n\n` : '';
    return `${lines.join('\n')}\n\n${captionLine}`;
  }
  if (
    el.classList.contains('sl-md-mermaid-block') ||
    (el.classList.contains('sl-md-diagram') && el.hasAttribute('data-mermaid'))
  ) {
    const pre = el.querySelector('pre');
    let body = '';
    if (pre) {
      body = (pre.querySelector('code')?.textContent ?? pre.textContent ?? '').replace(/\n$/, '');
    } else {
      const raw = el.getAttribute('data-mermaid') ?? '';
      try {
        body = decodeURIComponent(raw);
      } catch {
        body = raw;
      }
    }
    return `\`\`\`mermaid\n${body}\n\`\`\`\n\n`;
  }
  if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'figure') {
    if (el.classList.contains('sl-md-codeblock')) {
      const pre = el.querySelector('pre');
      if (pre) return blockToMd(pre as HTMLElement);
    }
    // 浏览器允许在表格包装内、table 的前后继续输入。逐个序列化所有子节点，
    // 不能只取 table，否则界面可见的相邻文字会在发布时丢失。
    const inner = Array.from(el.childNodes)
      .map((n) => {
        if (n.nodeType === Node.ELEMENT_NODE) return blockToMd(n as HTMLElement);
        if (n.nodeType === Node.TEXT_NODE && n.textContent?.trim()) {
          return `${n.textContent.trim()}\n\n`;
        }
        return '';
      })
      .join('');
    // 空容器也视作空段落：contenteditable 换行时浏览器可能产生空 <div> 而非 <p>
    return inner.trim() ? inner : '\n\n';
  }
  if (tag === 'img') {
    return `${textOf(el)}\n\n`;
  }
  const t = inlineChildren(el).trim();
  return t ? `${t}\n\n` : '';
}

/** contenteditable 根节点 HTML → Markdown */
export function editableHtmlToMarkdown(root: HTMLElement): string {
  let md = '';
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      md += blockToMd(child as HTMLElement);
    } else if (child.nodeType === Node.TEXT_NODE) {
      const t = (child.textContent || '').trim();
      if (t) md += `${t}\n\n`;
    }
  }
  if (!md) return '';
  // 每个块（含空段落）都以 '\n\n' 收尾；尾部换行数 T 与尾部空段落数 M 互逆：
  // T = 2 + 2M → M = floor((T-2)/2)。基线保留 1 个 '\n'（文档结束符，兼容旧数据），
  // 空段落各补 1 个 '\n'——与 markdownToEditableHtml 的「尾部 blanks-1」规则互逆。
  const trailing = md.match(/\n+$/)?.[0].length ?? 0;
  const trailingEmpties = Math.max(0, Math.floor((trailing - 2) / 2));
  const body = md.replace(/\n+$/, '');
  return body + '\n'.repeat(1 + trailingEmpties);
}

/** 默认空代码块 */
export function defaultCodeBlockMarkdown(lang = ''): string {
  return `\`\`\`${lang}\n\n\`\`\`\n`;
}

/** 默认插入的 2×3 示例表（含表头） */
export function defaultTableMarkdown(): string {
  return `| 列1 | 列2 | 列3 |
| --- | --- | --- |
|  |  |  |
|  |  |  |
`;
}
