/**
 * 公共词库「术语高亮」：把正文里命中的术语包成
 * `<span class="iwiki-glossary" data-glossary-id="...">原文</span>`。
 *
 * 放在 sse-ui/markdown 而不是 web/utils：Markdown → HTML 的渲染管线
 * （render-markdown / md-html）就在这个目录，阅读页用同包的 SlMarkdownView 渲染，
 * 后处理与渲染待在一起才能保证「跳过代码块 / 链接」这类规则只有一份实现。
 *
 * 实现约束（务必保持）：
 *   - 只遍历文本节点，标签名与属性值永远不被触碰，也不允许用正则改写整段 HTML；
 *   - 命中规则：最长优先、大小写不敏感、但输出保留原文大小写；
 *   - 跳过高亮：<code>/<pre>/<a>（含其中的 URL）、URL 自身、形如标识符的片段
 *     （连续 ASCII 字母数字下划线点号且不含中文，如 fetch_url、user_id、v1.2.3）。
 */

/**
 * 高亮的重复控制策略：
 * 同一个词条在一篇文档里反复出现时，处处都标注会让正文花掉，
 * 也失去「这个词需要解释」的提示意义。默认两条规则：
 *   1. 同一个块级容器（段落 / 列表项 / 表格单元格 / 标题）内，同一词条只标第一次；
 *   2. 全篇同一词条最多标 maxPerTerm 次（默认 3），其余保持纯文本。
 */
export type GlossaryHighlightOptions = {
  /** 全篇同一词条最多标注几次（默认 3） */
  maxPerTerm?: number;
  /** 同一个块内同一词条只标第一次（默认 true） */
  oncePerBlock?: boolean;
};

export type GlossaryHighlightTerm = {
  id: string;
  term: string;
  aliases?: string[] | null;
  definition?: string | null;
  /** 关联文档：docId + docReadable 同时成立时，阅读页才提供「查看关联文档」跳转 */
  docId?: string | null;
  docTitle?: string | null;
  docSpaceId?: string | null;
  docReadable?: boolean;
};

export const GLOSSARY_SPAN_CLASS = 'iwiki-glossary';
export const GLOSSARY_ID_ATTR = 'data-glossary-id';

/** 这些容器内一律不高亮（代码 / 链接 / 表单 / 装饰性内容） */
const SKIP_TAG_NAMES = new Set([
  'CODE', 'PRE', 'A', 'KBD', 'SAMP', 'VAR', 'TT',
  'SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'BUTTON',
  'SVG', 'MATH', 'IFRAME', 'NOSCRIPT',
]);

/** 代码块整体跳过：工具条里的语言名/复制按钮文字也不是正文 */
const SKIP_CLASS_NAMES = ['sl-md-codeblock', 'sl-md-diagram', GLOSSARY_SPAN_CLASS];

/** 裸 URL 自身不高亮（Markdown 链接已在 <a> 内被整体跳过）；中文标点视为 URL 结束 */
const URL_PATTERN = /https?:\/\/[^\s<>"'）)】。，；、！？“”‘’]+/gi;

/** 标识符片段：连续 ASCII 字母数字下划线点号（不含中文） */
const IDENTIFIER_PATTERN = /[A-Za-z0-9_.]+/g;

/** 块级容器：同一块内同一词条只标一次，避免一段话里反复标注 */
const BLOCK_TAG_NAMES = new Set([
  'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TD', 'TH', 'DT', 'DD',
  'BLOCKQUOTE', 'FIGCAPTION', 'CAPTION', 'SECTION', 'ARTICLE',
]);

/** 半开区间 [start, end)；命名避开 DOM 的 Range */
type TextRange = { start: number; end: number };

export type CompiledTerm = { id: string; needle: string };

export type CompiledGlossary = {
  /** 首字符（小写）→ 候选词，桶内按长度降序 = 最长匹配优先 */
  byFirst: Map<string, CompiledTerm[]>;
};

export type Match = { start: number; end: number; id: string };

function collectRanges(text: string, pattern: RegExp): TextRange[] {
  const ranges: TextRange[] = [];
  pattern.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(text)) !== null) {
    if (!m[0]) {
      pattern.lastIndex += 1;
      continue;
    }
    ranges.push({ start: m.index, end: m.index + m[0].length });
  }
  return ranges;
}

function isIdentifierLikeRun(runText: string): boolean {
  return runText.includes('_') || runText.includes('.');
}

/** 命中位置是否落在「URL 自身」或「标识符片段」里 */
function isBlockedRange(
  start: number,
  end: number,
  text: string,
  urls: TextRange[],
  identifiers: TextRange[]
): boolean {
  for (const range of urls) {
    if (start < range.end && end > range.start) return true;
  }
  for (const range of identifiers) {
    if (start >= range.end || end <= range.start) continue;
    const run = text.slice(range.start, range.end);
    // 命中只是长标识符的一部分（user 之于 user_id），或整段就是带 _ / . 的标识符
    if (range.end - range.start > end - start || isIdentifierLikeRun(run)) return true;
  }
  return false;
}

/** 编译词条：原词 + 别名都参与匹配，同一词条的多种写法指向同一个 id */
export function compileGlossaryTerms(terms: GlossaryHighlightTerm[] | null | undefined): CompiledGlossary {
  const byFirst = new Map<string, CompiledTerm[]>();
  for (const term of terms ?? []) {
    const id = typeof term?.id === 'string' ? term.id : '';
    if (!id) continue;
    const candidates = [term.term, ...(term.aliases ?? [])];
    for (const candidate of candidates) {
      const text = typeof candidate === 'string' ? candidate.trim() : '';
      if (!text) continue;
      const needle = text.toLowerCase();
      const bucket = byFirst.get(needle[0]!) ?? [];
      if (!bucket.some((item) => item.needle === needle)) bucket.push({ id, needle });
      byFirst.set(needle[0]!, bucket);
    }
  }
  // 最长匹配优先：同一首字符的候选按长度降序，位置 i 命中更长的先返回
  for (const bucket of byFirst.values()) bucket.sort((a, b) => b.needle.length - a.needle.length);
  return { byFirst };
}

/** 在单个文本节点的纯文本里找出所有命中区间（不重叠、最长优先） */
export function findMatches(text: string, glossary: CompiledGlossary): Match[] {
  if (!text.trim()) return [];
  const lower = text.toLowerCase();
  const urls = collectRanges(text, URL_PATTERN);
  const identifiers = collectRanges(text, IDENTIFIER_PATTERN);
  const matches: Match[] = [];

  let i = 0;
  while (i < lower.length) {
    const bucket = glossary.byFirst.get(lower[i]!);
    let hit: Match | null = null;
    if (bucket) {
      for (const candidate of bucket) {
        if (!lower.startsWith(candidate.needle, i)) continue;
        const end = i + candidate.needle.length;
        if (isBlockedRange(i, end, text, urls, identifiers)) break;
        hit = { start: i, end, id: candidate.id };
        break;
      }
    }
    if (!hit) {
      i += 1;
      continue;
    }
    matches.push(hit);
    i = hit.end;
  }
  return matches;
}

/** 高亮过程中的重复控制状态 */
export type HighlightState = {
  /** 当前块内已标注过的词条 id */
  blockSeen: Set<string>;
  /** 全篇每个词条已标注次数 */
  totalById: Map<string, number>;
  maxPerTerm: number;
  oncePerBlock: boolean;
};

/** 建一个空的重复控制状态（编辑器装饰插件按块逐个复用同一套规则） */
export function createHighlightState(options: GlossaryHighlightOptions = {}): HighlightState {
  return {
    blockSeen: new Set(),
    totalById: new Map(),
    maxPerTerm: Math.max(1, options.maxPerTerm ?? 3),
    oncePerBlock: options.oncePerBlock ?? true,
  };
}

/** 该命中是否还允许标注（全篇次数上限 + 块内只标一次） */
export function allowMatch(match: Match, state: HighlightState): boolean {
  if (state.oncePerBlock && state.blockSeen.has(match.id)) return false;
  const used = state.totalById.get(match.id) ?? 0;
  return used < state.maxPerTerm;
}

/**
 * 编辑器装饰插件用：从一段纯文本里挑出「这条还允许标注」的命中，并就地记账。
 * 与 DOM 版 highlightTextNode 共用 allowMatch，两条渲染路径的策略不会漂。
 */
export function pickAllowedMatches(
  text: string,
  glossary: CompiledGlossary,
  state: HighlightState
): Match[] {
  const allowed: Match[] = [];
  for (const match of findMatches(text, glossary)) {
    if (!allowMatch(match, state)) continue;
    state.blockSeen.add(match.id);
    state.totalById.set(match.id, (state.totalById.get(match.id) ?? 0) + 1);
    allowed.push(match);
  }
  return allowed;
}

/** 命中多个词条时只保留一次文本遍历：文本节点 → 分包后的节点片段 */
function highlightTextNode(node: Text, glossary: CompiledGlossary, state: HighlightState): number {
  const text = node.nodeValue ?? '';
  const matches = findMatches(text, glossary).filter((m) => allowMatch(m, state));
  if (!matches.length) return 0;

  const doc = node.ownerDocument;
  if (!doc) return 0;
  const fragment = doc.createDocumentFragment();
  let cursor = 0;
  for (const match of matches) {
    state.blockSeen.add(match.id);
    state.totalById.set(match.id, (state.totalById.get(match.id) ?? 0) + 1);
    if (match.start > cursor) fragment.appendChild(doc.createTextNode(text.slice(cursor, match.start)));
    const span = doc.createElement('span');
    span.className = GLOSSARY_SPAN_CLASS;
    span.setAttribute(GLOSSARY_ID_ATTR, match.id);
    // 保留原文大小写：用原文切片而不是命中的 needle
    span.textContent = text.slice(match.start, match.end);
    fragment.appendChild(span);
    cursor = match.end;
  }
  if (cursor < text.length) fragment.appendChild(doc.createTextNode(text.slice(cursor)));
  node.parentNode?.replaceChild(fragment, node);
  return matches.length;
}

function walk(node: Node, glossary: CompiledGlossary, state: HighlightState, counter: { count: number }): void {
  if (node.nodeType === 3 /* Text */) {
    counter.count += highlightTextNode(node as Text, glossary, state);
    return;
  }
  // 元素与文档片段（template.content）都继续下钻，其余节点类型（注释等）直接跳过
  if (node.nodeType !== 1 /* Element */ && node.nodeType !== 11 /* DocumentFragment */) return;

  if (node.nodeType === 1) {
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP_TAG_NAMES.has(tag)) return;
    if (el.getAttribute('aria-hidden') === 'true') return;
    for (const className of SKIP_CLASS_NAMES) {
      if (el.classList?.contains(className)) return;
    }
    // 进入新的块：块内「同词只标一次」重新计数（进入与离开都复位，兄弟块之间不互相影响）
    if (BLOCK_TAG_NAMES.has(tag)) {
      const outer = state.blockSeen;
      state.blockSeen = new Set();
      for (const child of [...node.childNodes]) walk(child, glossary, state, counter);
      state.blockSeen = outer;
      return;
    }
  }
  // childNodes 会因文本节点被替换而变化，先快照
  for (const child of [...node.childNodes]) walk(child, glossary, state, counter);
}

/**
 * 清掉 root 下已有的术语标注（把 span 拆回纯文本）。
 *
 * 重新高亮前必须先清：否则已标注的 span 会被 walk 跳过（避免重复包裹），
 * 但它们占用的「块内名额 / 全篇次数」不会被算回去，
 * 下一次遍历就会在同一块里再标一个同词 —— 结果同一段出现两次标注。
 */
export function clearGlossaryHighlight(root: Element | DocumentFragment | null | undefined): number {
  if (!root) return 0;
  const spans = Array.from(root.querySelectorAll?.(`.${GLOSSARY_SPAN_CLASS}`) ?? []) as HTMLElement[];
  if (!spans.length) return 0;
  for (const span of spans) {
    const parent = span.parentNode;
    if (!parent) continue;
    while (span.firstChild) parent.insertBefore(span.firstChild, span);
    parent.removeChild(span);
  }
  // 拆完后合并相邻文本节点，保持 DOM 干净
  for (const parent of new Set(spans.map((s) => s.parentNode).filter(Boolean))) {
    (parent as Element).normalize?.();
  }
  return spans.length;
}

/**
 * 就地高亮：遍历 root 下的文本节点并包裹命中术语，返回命中的术语个数。
 * 传入词条为空 / 无命中时不做任何改动。
 */
export function applyGlossaryHighlight(
  root: Element | DocumentFragment | null | undefined,
  terms: GlossaryHighlightTerm[] | null | undefined,
  options: GlossaryHighlightOptions = {}
): number {
  if (!root) return 0;
  const glossary = compileGlossaryTerms(terms);
  if (!glossary.byFirst.size) return 0;
  const state = createHighlightState(options);
  const counter = { count: 0 };
  walk(root, glossary, state, counter);
  return counter.count;
}

/**
 * HTML 字符串版本：常用于「先渲染 → 再高亮」的文本管线。
 * 内部仍按 DOM 文本节点处理（template 解析，不用正则改 HTML）。
 */
export function highlightGlossaryHtml(
  html: string,
  terms: GlossaryHighlightTerm[] | null | undefined
): string {
  if (!html || typeof document === 'undefined') return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  const count = applyGlossaryHighlight(template.content, terms);
  return count ? template.innerHTML : html;
}
