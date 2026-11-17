<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  defaultCodeBlockMarkdown,
  defaultTableMarkdown,
  editableHtmlToMarkdown,
  hasMarkdownStructure,
  looksLikeMarkdown,
  looksLikeMarkdownBlock,
  markdownToEditableHtml,
  plainTextToEditableHtml,
} from '../markdown/md-html';
import { handleCodeCopyClick } from '../utils/code-copy';
import { renderMermaidContainers } from '../utils/mermaid-render';
import SlVideoInsertDialog from './SlVideoInsertDialog.vue';
import { INLINE_ALIGNS } from '../markdown/inline-align-mark';
import {
  alignMarkdownToDom,
  collectDomText,
  isBlockElement,
  type DomTextMap,
  type MdDomAlignment,
} from '../markdown/cursor-map';

const props = defineProps<{
  modelValue?: string;
  /** 文档兜底字体（pageConfig.font）：无选区时顶部下拉修改的就是它 */
  docFont?: string;
  /** 文档兜底对齐（pageConfig.align）：left/center/right/justify */
  docAlign?: string;
  placeholder?: string;
  /**
   * 飞书式插入流（阅读页在线文档用）：不显示常驻工具栏，
   * 改为「空行左侧 + 按钮 / 空行输入『/』」唤出的插入面板；
   * 行内格式（粗斜体/行内代码/字体/对齐）走选中文字时的浮动气泡。
   */
  insertFlow?: boolean;
  uploadImage?: (file: File, onProgress?: (percent: number) => void) => Promise<{ url: string; alt?: string }>;
  uploadFile?: (file: File, onProgress?: (percent: number) => void) => Promise<{ url: string; filename: string; name: string; type: string }>;
  /**
   * wikilink 文档建议（FM 规范 §3）：`[[` 触发补全。编辑器保持目录无关，
   * 由宿主提供搜索与「插入文本」（同空间 `[[标题]]` / 跨空间 `[[空间/标题]]`）。
   */
  searchWikilinks?: (query: string) => Promise<{ label: string; insert: string; hint?: string }[]>;
}>();

const emit = defineEmits<{
  'update:modelValue': [v: string];
  'update:docFont': [value: string];
  'update:docAlign': [value: string];
}>();

const editorEl = ref<HTMLElement | null>(null);
const uploading = ref(false);
const uploadError = ref('');
const uploadPercent = ref(0);
/** 最近一次失败的上传任务，供「重试」按钮使用 */
let failedUploadTask: { file: File; kind: 'image' | 'file' } | null = null;
const fileInputRef = ref<HTMLInputElement | null>(null);
const fullscreen = ref(false);
const videoDialogOpen = ref(false);

function toggleFullscreen() {
  fullscreen.value = !fullscreen.value;
}

function onWindowKeydown(e: KeyboardEvent) {
  if (fullscreen.value && e.key === 'Escape') {
    e.preventDefault();
    fullscreen.value = false;
  }
}

let applyingLocal = false;
let syncingDom = false;
let emitTimer: ReturnType<typeof setTimeout> | null = null;
/** 本地最后一次 emit 的 Markdown：识别父级回声（合并后的新正文 ≠ 它，必须继续应用） */
let lastEmittedMd: string | null = null;
/** 粘贴/写入期间抑制外部空值回写 */
let suppressEmptyOverwriteUntil = 0;
/** 是否曾把非空正文渲染进 DOM —— 用于区分「正文尚未到达的空 DOM」与「用户主动清空的 DOM」 */
let renderedNonEmptyOnce = false;
const composing = ref(false);
const dirtyDuringComposition = ref(false);
let queuedExternal: string | null = null;

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/** 只归一化换行符风格；保留尾部换行——尾部空行是可见的空段落，不能参与「是否需要重渲染」的判断 */
function normalizeMd(s: string) {
  return (s || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function safeAlt(raw: string) {
  return (
    (raw || '')
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/[\[\]\(\)\n\r#!*`]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 64) || 'image'
  );
}

function currentMarkdown(): string {
  const el = editorEl.value;
  if (!el) return props.modelValue ?? '';
  return editableHtmlToMarkdown(el);
}

/* ------------------------------------------------------------------ *
 * 协同光标映射：markdown 偏移 ↔ contenteditable DOM 位置
 * 见 ../markdown/cursor-map.ts。每次 DOM 变更提升 domRev，惰性重建对齐。
 * ------------------------------------------------------------------ */
let domRev = 0;
interface AlignmentCache {
  rev: number;
  md: string;
  dom: DomTextMap;
  mdToDom: Int32Array;
  domToMd: Int32Array;
  nodeStart: Map<Text, number>;
  /** 每个可见下标处「最近的在或之后的文本节点下标」，用于元素锚点二分 */
  textIdxAt: Int32Array;
}
let alignCache: AlignmentCache | null = null;

function bumpDomRev() {
  domRev += 1;
}

function getAlignment(): AlignmentCache | null {
  const el = editorEl.value;
  if (!el) return null;
  if (alignCache && alignCache.rev === domRev) return alignCache;
  const md = currentMarkdown();
  const dom = collectDomText(el);
  const { mdToDom, domToMd }: MdDomAlignment = alignMarkdownToDom(md, dom.text);
  const nodeStart = new Map<Text, number>();
  for (let k = 0; k < dom.nodes.length; k += 1) {
    const t = dom.nodes[k];
    if (t && !nodeStart.has(t)) nodeStart.set(t, k);
  }
  const textIdxAt = new Int32Array(dom.text.length + 1);
  textIdxAt[dom.text.length] = -1;
  for (let k = dom.text.length - 1; k >= 0; k -= 1) {
    // 文本字符与块/br/img 锚点都可作为选区锚点
    textIdxAt[k] = dom.nodes[k] || dom.markers[k] ? k : textIdxAt[k + 1];
  }
  alignCache = { rev: domRev, md, dom, mdToDom, domToMd, nodeStart, textIdxAt };
  return alignCache;
}

/** 可见文本下标处对应的 Range（折叠在字符前） */
function domRangeAt(alignment: AlignmentCache, index: number): Range | null {
  const { dom } = alignment;
  if (index < 0 || index > dom.text.length) return null;
  if (index < dom.text.length) {
    const textNode = dom.nodes[index];
    const range = document.createRange();
    if (textNode) {
      try {
        range.setStart(textNode, dom.offsets[index]);
        range.collapse(true);
        return range;
      } catch {
        return null;
      }
    }
    const marker = dom.markers[index];
    if (marker) {
      try {
        if (marker.nodeType === Node.ELEMENT_NODE && (marker as Element).tagName.toLowerCase() === 'img') {
          range.selectNode(marker);
          range.collapse(false);
        } else if (isBlockElement(marker)) {
          // 块边界锚点：贴到该块内容的末尾
          range.selectNodeContents(marker);
          range.collapse(false);
        } else {
          range.setStartBefore(marker);
          range.collapse(true);
        }
        return range;
      } catch {
        return null;
      }
    }
    return null;
  }
  // 文档末尾：贴到最后一个文本节点之后；末字符是空块锚点（无文本节点）时退回其块标记
  const last = dom.nodes[dom.text.length - 1];
  if (last) {
    const range = document.createRange();
    range.setStart(last, last.data.length);
    range.collapse(true);
    return range;
  }
  const lastMarker = dom.markers[dom.text.length - 1];
  if (lastMarker) {
    const range = document.createRange();
    try {
      if (isBlockElement(lastMarker)) {
        range.selectNodeContents(lastMarker);
        range.collapse(false);
      } else {
        range.setStartAfter(lastMarker);
        range.collapse(true);
      }
      return range;
    } catch {
      return null;
    }
  }
  return null;
}

/** 可见文本偏移 → 光标在视口中的像素矩形（供远端光标叠加层定位） */
function getMarkdownCaretRect(offset: number): DOMRect | null {
  const alignment = getAlignment();
  if (!alignment) return null;
  const len = alignment.dom.text.length;
  const index = Math.max(0, Math.min(offset, len));
  const range = domRangeAt(alignment, index);
  return range ? range.getBoundingClientRect() : null;
}

/** DOM 锚点 → 可见文本下标（元素锚点时按文档序找最近文本字符） */
function domVisibleIndex(alignment: AlignmentCache, node: Node | null, offset: number): number {
  if (!node) return -1;
  if (node.nodeType === Node.TEXT_NODE) {
    const start = alignment.nodeStart.get(node as Text);
    if (start === undefined) return -1;
    return start + offset;
  }
  let caret: Range;
  try {
    caret = document.createRange();
    caret.setStart(node, offset);
    caret.collapse(true);
  } catch {
    return -1;
  }
  const { dom, textIdxAt } = alignment;
  const len = dom.text.length;
  // 可见字符按文档序排列 → 二分找第一个「不早于 caret」的文本字符
  let lo = 0;
  let hi = len;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const ti = textIdxAt[mid];
    if (ti < 0) {
      hi = mid;
      continue;
    }
    const r = domRangeAt(alignment, ti);
    if (!r) {
      lo = mid + 1;
      continue;
    }
    if (caret.compareBoundaryPoints(Range.START_TO_START, r) <= 0) hi = mid;
    else lo = mid + 1;
  }
  const at = textIdxAt[lo] ?? -1;
  return at < 0 ? len : at;
}

/** 当前选区换算成「可见文本偏移」（协同光标同一空间） */
function getSelectionTextOffsets(): { anchor: number; head: number } | null {
  const alignment = getAlignment();
  const sel = window.getSelection();
  if (!alignment || !sel || sel.rangeCount === 0) return null;
  if (!selectionInsideEditor(sel)) return null;
  const anchor = domVisibleIndex(alignment, sel.anchorNode, sel.anchorOffset);
  const head = domVisibleIndex(alignment, sel.focusNode, sel.focusOffset);
  if (anchor < 0 || head < 0) return null;
  return { anchor, head };
}

/** 把「可见文本偏移」选区写回 DOM（远端整页重渲染后恢复光标） */
function restoreSelectionTextOffsets(offsets: { anchor: number; head: number } | null) {
  const alignment = getAlignment();
  const sel = window.getSelection();
  if (!alignment || !sel || !offsets) return;
  const len = alignment.dom.text.length;
  const ra = domRangeAt(alignment, Math.max(0, Math.min(offsets.anchor, len)));
  const rh = domRangeAt(alignment, Math.max(0, Math.min(offsets.head, len)));
  if (!ra || !rh) return;
  try {
    sel.setBaseAndExtent(ra.startContainer, ra.startOffset, rh.startContainer, rh.startOffset);
  } catch {
    /* DOM 刚重建、锚点瞬时无效时放弃恢复，不打断输入 */
  }
}

/** 当前选区换算成 markdown 偏移（兼容旧调用方） */
function getSelectionMarkdownOffsets(): { anchor: number; head: number } | null {
  return getSelectionTextOffsets();
}

function selectionInsideEditor(sel: Selection): boolean {
  const el = editorEl.value;
  if (!el) return false;
  return Boolean(sel.anchorNode && el.contains(sel.anchorNode) && sel.focusNode && el.contains(sel.focusNode));
}

defineExpose({
  getEditorElement: () => editorEl.value,
  isFocused: () => {
    const el = editorEl.value;
    if (!el) return false;
    return document.activeElement === el || el.contains(document.activeElement);
  },
  getMarkdownCaretRect,
  getSelectionMarkdownOffsets,
});

function emitFromDom(immediate = false) {
  const el = editorEl.value;
  if (!el) return;
  bumpDomRev();

  const run = () => {
    emitTimer = null;
    const root = editorEl.value;
    if (!root) return;
    refreshCodeGutters(root);
    const md = editableHtmlToMarkdown(root);
    applyingLocal = true;
    lastEmittedMd = md;
    emit('update:modelValue', md);
    // 多等一拍，避免父级异步赋值时 applyingLocal 已清掉被空值冲掉
    void nextTick(() => {
      void nextTick(() => {
        applyingLocal = false;
      });
    });
  };

  if (immediate) {
    if (emitTimer) clearTimeout(emitTimer);
    run();
    return;
  }
  if (emitTimer) clearTimeout(emitTimer);
  emitTimer = setTimeout(run, 120);
}

let mermaidTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleMermaidRender(immediate = false) {
  if (mermaidTimer) clearTimeout(mermaidTimer);
  const run = () => {
    mermaidTimer = null;
    if (editorEl.value) {
      void renderMermaidContainers(editorEl.value, '.sl-md-mermaid-block:not(.is-editing) .sl-mermaid');
    }
  };
  if (immediate) {
    void nextTick(run);
    return;
  }
  mermaidTimer = setTimeout(run, 60);
}

function setDomFromMarkdown(md: string) {
  const el = editorEl.value;
  if (!el) return;
  syncingDom = true;
  try {
    el.innerHTML = markdownToEditableHtml(md ?? '');
    refreshCodeGutters(el);
    if ((md ?? '').trim()) renderedNonEmptyOnce = true;
  } finally {
    syncingDom = false;
    bumpDomRev();
    scheduleMermaidRender(true);
  }
}

function refreshCodeGutters(root: HTMLElement) {
  root.querySelectorAll('.sl-md-codeblock').forEach((block) => {
    const pre = block.querySelector('pre');
    const gutter = block.querySelector('.sl-md-codeblock__gutter');
    if (!pre || !gutter) return;
    const text = pre.textContent || '';
    const n = Math.max(1, text.replace(/\n$/, '').split('\n').length);
    gutter.innerHTML = Array.from({ length: n }, (_, i) => `<span>${i + 1}</span>`).join('');
  });
}

function isEditorVisuallyEmpty(root: HTMLElement) {
  const text = (root.innerText || '').replace(/\u00a0/g, ' ').trim();
  return !text;
}

function placeCaretAtEnd(root: HTMLElement) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

function onCompositionStart() {
  composing.value = true;
  dirtyDuringComposition.value = false;
  queuedExternal = null;
}

function onCompositionEnd() {
  composing.value = false;
  void nextTick(() => {
    if (dirtyDuringComposition.value) {
      tryConvertInlineMarkers();
      // 先把本地合成结果冲进 Y（父级 → useYjsCollab），再应用排队的远端，
      // 避免排队远端先落 DOM 把本地刚确认的输入冲掉。
      emitFromDom(true);
    }
    const queued = queuedExternal;
    queuedExternal = null;
    if (queued !== null && queued !== currentMarkdown()) {
      const caret = getSelectionTextOffsets();
      setDomFromMarkdown(queued);
      restoreSelectionTextOffsets(caret);
    }
  });
}

function onInput() {
  if (syncingDom) return;
  if (composing.value) {
    dirtyDuringComposition.value = true;
    return;
  }
  tryConvertInlineMarkers();
  emitFromDom(false);
  updateWikilinkSuggest();
}

/* ---------- wikilink 补全（FM 规范 §3）：[[ 触发，↑↓ 选，Enter/Tab 插入 ---------- */

type WikilinkSuggestItem = { label: string; insert: string; hint?: string };
const wlOpen = ref(false);
const wlItems = ref<WikilinkSuggestItem[]>([]);
const wlActive = ref(0);
const wlStyle = ref<{ top: string; left: string }>({ top: '0px', left: '0px' });
let wlFrom = -1;
let wlQuery = ' ';
let wlSeq = 0;
let wlDebounce: ReturnType<typeof setTimeout> | null = null;

const WIKILINK_PREFIX_RE = /\[\[([^\[\]|\n]*)$/;

function closeWikilinkSuggest() {
  wlOpen.value = false;
  wlFrom = -1;
  wlQuery = ' ';
  wlItems.value = [];
  wlActive.value = 0;
  if (wlDebounce) {
    clearTimeout(wlDebounce);
    wlDebounce = null;
  }
}

/** 光标所在文本节点内是否有未闭合 `[[query`；代码块/行内代码/![[ 嵌入不触发 */
function updateWikilinkSuggest() {
  const range = caretRange();
  if (!range || !props.searchWikilinks || composing.value) {
    closeWikilinkSuggest();
    return;
  }
  const node = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) {
    closeWikilinkSuggest();
    return;
  }
  const text = node as Text;
  const data = text.data.slice(0, range.startOffset);
  const m = WIKILINK_PREFIX_RE.exec(data);
  if (!m || (m.index > 0 && data[m.index - 1] === '!')) {
    closeWikilinkSuggest();
    return;
  }
  const host = text.parentElement;
  if (host?.closest('pre, code, .sl-md-codeblock')) {
    closeWikilinkSuggest();
    return;
  }
  wlFrom = range.startOffset - m[0]!.length;
  const query = m[1] ?? '';
  if (query === wlQuery && wlOpen.value) return;
  wlQuery = query;
  wlOpen.value = true;
  wlActive.value = 0;

  const rect = range.getBoundingClientRect();
  wlStyle.value = {
    top: `${Math.min(rect.bottom + 6, window.innerHeight - 200)}px`,
    left: `${Math.max(8, Math.min(rect.left, window.innerWidth - 340))}px`,
  };

  if (wlDebounce) clearTimeout(wlDebounce);
  const seq = ++wlSeq;
  wlDebounce = setTimeout(() => {
    wlDebounce = null;
    props
      .searchWikilinks!(query)
      .then((items) => {
        if (seq !== wlSeq || !wlOpen.value) return;
        wlItems.value = items.slice(0, 8);
        if (!items.length) closeWikilinkSuggest();
      })
      .catch(() => {});
  }, 150);
}

/** 选中 `[[query` 段后整段替换为完整链接；顺手吞掉光标后已键入的 `]]` */
function commitWikilink(item: WikilinkSuggestItem) {
  const sel = window.getSelection();
  const range = caretRange();
  if (!sel || !range || wlFrom < 0) {
    closeWikilinkSuggest();
    return;
  }
  const node = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) {
    closeWikilinkSuggest();
    return;
  }
  try {
    const replace = document.createRange();
    replace.setStart(node, wlFrom);
    replace.setEnd(node, range.startOffset);
    sel.removeAllRanges();
    sel.addRange(replace);
    document.execCommand('insertText', false, item.insert);
    // 光标后紧跟的 ]] 属于手输残留，吞掉避免 [[标题]]]]
    const after = window.getSelection();
    if (after?.rangeCount && after.getRangeAt(0).startContainer.nodeType === Node.TEXT_NODE) {
      const t = after.getRangeAt(0).startContainer as Text;
      const off = after.getRangeAt(0).startOffset;
      if (t.data.slice(off, off + 2) === ']]') {
        const eat = document.createRange();
        eat.setStart(t, off);
        eat.setEnd(t, off + 2);
        sel.removeAllRanges();
        sel.addRange(eat);
        document.execCommand('insertText', false, '');
      }
    }
  } catch {
    /* 替换失败保持原文，不阻塞输入 */
  }
  closeWikilinkSuggest();
  emitFromDom(false);
}

function focusEditor() {
  editorEl.value?.focus();
}

/** 点击工具栏按钮时不要抢走编辑器的焦点；select 必须保留原生 mousedown，否则下拉根本展不开 */
function keepFocus(e: MouseEvent) {
  const target = e.target as HTMLElement | null;
  if (!target?.closest('button')) return;
  e.preventDefault();
}

function placeCaretAfter(node: Node) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function placeCaretInside(el: HTMLElement, atEnd = true) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(!atEnd);
  sel.removeAllRanges();
  sel.addRange(range);
}

function isEmptyBlock(el: HTMLElement) {
  return !(el.innerText || '').replace(/\u00a0/g, ' ').trim();
}

function getClosestBlock(node: Node | null): HTMLElement | null {
  const root = editorEl.value;
  if (!root || !node) return null;
  let cur: Node | null = node;
  while (cur && cur !== root) {
    if (cur.nodeType === Node.ELEMENT_NODE) {
      const el = cur as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'pre', 'blockquote', 'td', 'th'].includes(tag)) {
        return el;
      }
      // 仅把表格包装当块；其它 div（代码行号/工具条）继续向上找
      if (tag === 'div' && el.classList.contains('sl-md-table-wrap')) {
        return el;
      }
    }
    cur = cur.parentNode;
  }
  return null;
}

function isInsideCode(node: Node | null): boolean {
  const el = node instanceof HTMLElement ? node : node?.parentElement;
  return Boolean(el?.closest('pre, .sl-md-codeblock'));
}

function getTextBeforeCaretInBlock(block: HTMLElement): string {
  const sel = window.getSelection();
  if (!sel?.anchorNode || !block.contains(sel.anchorNode)) return '';
  const range = document.createRange();
  range.selectNodeContents(block);
  range.setEnd(sel.anchorNode, sel.anchorOffset);
  return range.toString().replace(/\u00a0/g, ' ');
}

function insertHtmlAtCaret(html: string): HTMLElement | null {
  focusEditor();
  const root = editorEl.value;
  const sel = window.getSelection();
  if (!root || !sel) return null;

  // 先构建 fragment，避免「先清空再慢慢插入」导致大段粘贴卡死变空白
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  const frag = document.createDocumentFragment();
  let last: HTMLElement | null = null;
  while (tmp.firstChild) {
    last = tmp.firstChild as HTMLElement;
    frag.appendChild(tmp.firstChild);
  }

  const block = getClosestBlock(sel.anchorNode) || getClosestBlock(root);
  const parent = block?.parentNode && root.contains(block) ? block.parentNode : root;

  if (block && root.contains(block) && parent && isEmptyBlock(block)) {
    parent.insertBefore(frag, block);
    parent.removeChild(block);
  } else if (block && root.contains(block) && parent) {
    if (sel.rangeCount) {
      const range = sel.getRangeAt(0);
      if (root.contains(range.commonAncestorContainer)) {
        range.deleteContents();
      }
    }
    parent.insertBefore(frag, block.nextSibling);
  } else {
    if (sel.rangeCount) {
      const range = sel.getRangeAt(0);
      if (root.contains(range.commonAncestorContainer)) {
        range.deleteContents();
        range.insertNode(frag);
        if (last) placeCaretAfter(last);
        return last;
      }
    }
    root.appendChild(frag);
  }

  if (last) {
    const code = last.querySelector?.('pre code') as HTMLElement | null;
    if (code) placeCaretInside(code, false);
    else placeCaretAfter(last);
  }
  return last;
}

/** 大段粘贴：整页一次 innerHTML，绝不先清空再逐节点插 */
function replaceEditorWithMarkdown(text: string) {
  const root = editorEl.value;
  if (!root) return;
  const html = hasMarkdownStructure(text)
    ? markdownToEditableHtml(text)
    : plainTextToEditableHtml(text);
  applyingLocal = true;
  syncingDom = true;
  suppressEmptyOverwriteUntil = Date.now() + 1500;
  try {
    root.innerHTML = html;
    refreshCodeGutters(root);
    placeCaretAtEnd(root);
  } finally {
    syncingDom = false;
  }
  emitFromDom(true);
}

function wrapInline(tag: 'strong' | 'em' | 'del' | 'code') {
  focusEditor();
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  if (!editorEl.value?.contains(range.commonAncestorContainer)) return;
  if (isInsideCode(range.commonAncestorContainer) && tag !== 'code') return;

  const text = range.toString() || (tag === 'code' ? 'code' : tag === 'del' ? '删除线' : '文本');
  const node = document.createElement(tag);
  node.textContent = text;
  range.deleteContents();
  range.insertNode(node);

  sel.removeAllRanges();
  const after = document.createRange();
  after.selectNodeContents(node);
  after.collapse(false);
  sel.addRange(after);
  emitFromDom();
}

/** 光标所在行的样式（供下拉回显）：按行首的 # 个数判断 */
const currentHeading = ref<'0' | '1' | '2' | '3' | '4' | '5' | '6'>('0');
function refreshCurrentHeading() {
  const host = editorEl.value;
  const selection = window.getSelection();
  if (!host || !selection?.anchorNode || !host.contains(selection.anchorNode)) return;
  let node: Node | null = selection.anchorNode;
  while (node && node.nodeType !== Node.ELEMENT_NODE) node = node.parentNode;
  const block = (node as HTMLElement | null)?.closest?.('h1,h2,h3,h4,h5,h6,p,div,li,blockquote');
  const tag = block?.tagName?.toLowerCase() ?? '';
  currentHeading.value = /^h[1-6]$/.test(tag) ? (tag.slice(1) as '1') : '0';
  // 光标处的行内字体（供下拉回显）：覆盖档位优先，否则文档兜底字体
  const fontEl = (node as HTMLElement | null)?.closest?.('span[data-inline-font]') as HTMLElement | null;
  currentInlineFont.value = fontEl?.getAttribute('data-inline-font') ?? props.docFont ?? '';
  const alignEl = (node as HTMLElement | null)?.closest?.('span[data-align]') as HTMLElement | null;
  currentInlineAlign.value = alignEl?.getAttribute('data-align') ?? '';
  // 选中文字时把气泡浮到选区上方（折叠光标或选区不在正文里则收起）
  updateBubble();
  // 插入流：光标停在空行时在行首浮出「+」
  refreshInsertAffordance();
}

/** 行内字体档位（与块编辑器/阅读端共用同一组 key） */
const INLINE_FONTS = [
  { value: 'yahei', label: '微软雅黑' },
  { value: 'kai', label: '楷体' },
  { value: 'song', label: '宋体' },
  { value: 'hei', label: '黑体' },
  { value: 'tencent', label: '腾讯体' },
] as const;
const currentInlineAlign = ref('');
const currentInlineFont = ref('');

/**
 * 统一「选中什么改什么，没选中就改兜底」：
 * 有选区 → 行内覆盖 span（applyInlineFont）；无选区 → 设置文档兜底字体
 * （pageConfig.font，经 data-doc-font 生效于全部未覆盖文字与阅读端）。
 */
/**
 * 对选中文字套一层 span 标记（行内字体 / 行内对齐共用）：
 * 逐文本节点包 span（保留粗体等嵌套标记）。value 为空＝清除该标记。
 */
function applyInlineSpan(attr: 'data-inline-font' | 'data-align', value: string, keepSelection = false) {
  focusEditor();
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  if (!editorEl.value?.contains(range.commonAncestorContainer)) return;
  if (isInsideCode(range.commonAncestorContainer)) return;
  // 统一口径：无选区（折叠光标）＝全文范围
  const workRange = range.cloneRange();
  if (workRange.collapsed) workRange.selectNodeContents(editorEl.value);

  if (!value) {
    const spans = [...editorEl.value.querySelectorAll(`span[${attr}]`)].filter((el) =>
      workRange.intersectsNode(el)
    );
    if (!spans.length) return;
    for (const span of spans) {
      const parent = span.parentNode;
      if (!parent) continue;
      while (span.firstChild) parent.insertBefore(span.firstChild, span);
      parent.removeChild(span);
    }
    editorEl.value.normalize();
    emitFromDom();
    return;
  }
  // 收集范围内的文本节点（跳过代码块/行内代码），逐个包 span
  const walker = document.createTreeWalker(workRange.commonAncestorContainer, NodeFilter.SHOW_TEXT);
  const targets: Text[] = [];
  let node = walker.nextNode() as Text | null;
  while (node) {
    if (
      workRange.intersectsNode(node) &&
      node.textContent &&
      editorEl.value.contains(node) &&
      !node.parentElement?.closest('pre, code')
    ) {
      targets.push(node);
    }
    node = walker.nextNode() as Text | null;
  }
  if (!targets.length) return;
  for (const tn of targets) {
    // 已在同类标记内：直接改外层 span 的档位，不再嵌套包裹
    //（嵌套的 %%font:a|%%font:b|…%% 会互相截断序列化语法）
    const existing = tn.parentElement?.closest(`span[${attr}]`) as HTMLElement | null;
    if (existing && editorEl.value.contains(existing)) {
      existing.setAttribute(attr, value);
      continue;
    }
    const span = document.createElement('span');
    span.setAttribute(attr, value);
    tn.parentNode?.insertBefore(span, tn);
    span.appendChild(tn);
  }
  if (keepSelection) return;
  sel.removeAllRanges();
  const last = targets[targets.length - 1];
  const after = document.createRange();
  after.setStartAfter(last);
  after.collapse(true);
  sel.addRange(after);
  emitFromDom();
}

/**
 * 统一「选中什么改什么，没选中就改兜底」：
 * 有选区 → 行内覆盖 span（applyInlineSpan）；无选区 → 设置文档兜底字体
 * （pageConfig.font，经 data-doc-font 生效于全部未覆盖文字与阅读端）。
 */
function onFontSelect(font: string) {
  const sel = window.getSelection();
  const hasSelection = Boolean(
    sel &&
      !sel.isCollapsed &&
      sel.rangeCount > 0 &&
      editorEl.value &&
      editorEl.value.contains(sel.anchorNode)
  );
  if (hasSelection) {
    applyInlineSpan('data-inline-font', font);
    return;
  }
  emit('update:docFont', font);
}

/** 对齐同理：有选区改选中那一段，无选区改全文兜底（pageConfig.align）。
 *  写入前先拆掉选区里已有的对齐标记（span 不能嵌套，嵌套会让 %%align: 语法互相截断），
 *  目标档位与文档兜底一致时干脆不写标记，正文里不留多余结构。 */
function onAlignSelect(align: string) {
  const sel = window.getSelection();
  const hasSelection = Boolean(
    sel &&
      !sel.isCollapsed &&
      sel.rangeCount > 0 &&
      editorEl.value &&
      editorEl.value.contains(sel.anchorNode)
  );
  if (!hasSelection) {
    emit('update:docAlign', align);
    return;
  }
  const base = props.docAlign || 'left';
  applyInlineSpan('data-align', '', true);
  if (align !== base) applyInlineSpan('data-align', align);
}

/**
 * 选区浮动气泡（与顶部工具栏同一套动作，只是作用在选区上）：
 * 选中文字时浮在选区上方，方便就近改格式，不用回到顶部工具栏。
 */
const bubbleVisible = ref(false);
const bubbleStyle = ref<Record<string, string>>({});

function updateBubble() {
  const host = editorEl.value;
  const sel = window.getSelection();
  if (!host || host !== document.activeElement && !host.contains(document.activeElement)) {
    bubbleVisible.value = false;
    return;
  }
  if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !host.contains(sel.anchorNode)) {
    bubbleVisible.value = false;
    return;
  }
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  if (!rect.width && !rect.height) {
    bubbleVisible.value = false;
    return;
  }
  // 定位基准 = 滚动容器（.sl-live__canvas）：加上 scrollTop 后气泡随正文一起滚动
  const base = host.parentElement ?? host;
  const baseRect = base.getBoundingClientRect();
  const top = rect.top - baseRect.top + (base.scrollTop ?? 0) - 46;
  const half = rect.left - baseRect.left + rect.width / 2;
  const left = Math.min(Math.max(0, half - 110), Math.max(0, baseRect.width - 220));
  bubbleStyle.value = { top: `${Math.max(0, top)}px`, left: `${left}px` };
  bubbleVisible.value = true;
}

function closeBubble() {
  bubbleVisible.value = false;
}

/* ------------------------------------------------------------------ */
/* 飞书式插入流（insertFlow）                                            */
/* 阅读页的在线文档不再常驻一排版式工具栏（它会顶在正文上方影响阅读）：      */
/*   1. 光标停在空行时，行首浮出一个「+」，点它唤出插入面板；              */
/*   2. 空行直接输入「/」也能唤出同一个面板；                            */
/*   3. 行内格式（粗斜体/行内代码/字体/对齐）走选中文字时的浮动气泡；       */
/*   4. 文档级字体/对齐作为面板底部的兜底项保留。                        */
/* ------------------------------------------------------------------ */

const plusVisible = ref(false);
const plusStyle = ref<Record<string, string>>({});
const insertPanel = ref<{ top: number; left: number } | null>(null);
/** 鼠标悬停的那一段（飞书式：靠近任意一行就在行首浮出「+」） */
const hoverBlock = ref<HTMLElement | null>(null);

type InsertItem = { key: string; icon: string; label: string; run: () => void };

/** 「+」的挂靠对象：段落/标题/列表项，以及表格、代码块这类整块容器 */
function isInsertAnchor(el: HTMLElement): boolean {
  return (
    isBlockElement(el) ||
    el.classList.contains('sl-md-table-wrap') ||
    el.classList.contains('sl-md-codeblock') ||
    el.classList.contains('sl-md-diagram')
  );
}

/** 光标所在块（判断是否空行用） */
function caretBlock(range: Range): HTMLElement | null {
  const root = editorEl.value;
  let el: HTMLElement | null =
    range.startContainer instanceof HTMLElement ? range.startContainer : range.startContainer.parentElement;
  while (el && el !== root) {
    if (isBlockElement(el)) return el;
    el = el.parentElement;
  }
  return null;
}

/** 正文里折叠光标的位置（选区/焦点不在正文则返回 null） */
function caretRange(): Range | null {
  const root = editorEl.value;
  const sel = window.getSelection();
  if (!root || !sel || sel.rangeCount === 0 || !sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  return root.contains(range.startContainer) ? range : null;
}

/** 光标是否停在空段落里（表格/代码块/图片等块不算空行） */
function caretOnEmptyLine(range: Range): boolean {
  const block = caretBlock(range);
  if (!block) return false;
  if (block.querySelector('table, pre, img, hr, .sl-md-codeblock, .sl-md-table-wrap')) return false;
  return (block.textContent ?? '').replace(/[​\s]/g, '') === '';
}

/**
 * 把「+」摆到某一段首行的左侧留白里。
 * 正文栏（画布）本身就是内容列、左侧没有留白可用，所以「+」和插入面板一样
 * Teleport 到 body 用视口坐标固定定位，滚动时由 scroll 监听重算。
 */
function positionPlus(box: { top: number; left: number; height?: number }) {
  const size = 22;
  const firstLineOffset = Math.min(Math.max(0, ((box.height ?? size) - size) / 2), 4);
  plusStyle.value = {
    top: `${Math.round(box.top + firstLineOffset)}px`,
    left: `${Math.round(Math.max(8, box.left - 30))}px`,
  };
  plusVisible.value = true;
}

/** 鼠标从正文移到「+」会先触发画布 mouseleave：延迟收起，进「+」就取消 */
let hidePlusTimer: ReturnType<typeof setTimeout> | null = null;
function cancelHidePlus() {
  if (hidePlusTimer) {
    clearTimeout(hidePlusTimer);
    hidePlusTimer = null;
  }
}
function scheduleHidePlus() {
  cancelHidePlus();
  hidePlusTimer = setTimeout(() => {
    hidePlusTimer = null;
    hoverBlock.value = null;
    refreshInsertAffordance();
  }, 220);
}

/**
 * 鼠标划过正文：飞书式「靠近哪一段，哪一段行首出现 +」。
 * 监听挂在画布上（含正文外侧的留白），否则鼠标移向「+」时会先离开正文，
 * 把刚出现的按钮又收起来。
 */
function onEditorMouseMove(e: MouseEvent) {
  if (!props.insertFlow || insertPanel.value) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest('.sl-live__plus')) return; // 落在「+」上：保持当前段落
  const root = editorEl.value;
  const canvas = root?.parentElement;
  if (!root || !canvas || !target || !canvas.contains(target)) return;
  if (!root.contains(target)) return; // 正文留白区不算任何一段
  let el: HTMLElement | null = target;
  while (el && el !== root && !isInsertAnchor(el)) el = el.parentElement;
  if (!el || el === root) return;
  if (hoverBlock.value === el) return;
  hoverBlock.value = el;
  refreshInsertAffordance();
}

function onEditorMouseLeave() {
  if (!props.insertFlow) return;
  scheduleHidePlus();
}

function refreshInsertAffordance() {
  if (!props.insertFlow || insertPanel.value) return;
  const root = editorEl.value;
  // 悬停优先：鼠标停在哪一段，就为哪一段提供样式入口
  if (hoverBlock.value && root?.contains(hoverBlock.value)) {
    positionPlus(hoverBlock.value.getBoundingClientRect());
    return;
  }
  const range = caretRange();
  if (!range || !caretOnEmptyLine(range)) {
    plusVisible.value = false;
    return;
  }
  /*
   * 空段落里（<p><br></p>）折叠光标的 range 矩形是 0×0（浏览器不给几何），
   * 这时退回用该段落自身的盒子定位——否则「+」永远不出现。
   */
  const caretBox = range.getBoundingClientRect();
  const rect = caretBox.width || caretBox.height || caretBox.top || caretBox.left
    ? caretBox
    : caretBlock(range)?.getBoundingClientRect() ?? null;
  if (!rect || (!rect.width && !rect.height && !rect.top && !rect.left)) {
    plusVisible.value = false;
    return;
  }
  positionPlus(rect);
}

function openInsertPanel() {
  const root = editorEl.value;
  // 悬停唤出：先把光标放进那一段，随后选「标题 1 / 列表」等就是改这一段的样式
  const targetBlock = hoverBlock.value && root?.contains(hoverBlock.value) ? hoverBlock.value : null;
  if (targetBlock) placeCaretInside(targetBlock, false);
  const range = caretRange();
  const caretBox = range?.getBoundingClientRect();
  const anchor =
    caretBox && (caretBox.width || caretBox.height || caretBox.top || caretBox.left)
      ? caretBox
      : targetBlock?.getBoundingClientRect() ??
        (range ? caretBlock(range)?.getBoundingClientRect() : null) ??
        root?.getBoundingClientRect();
  if (!anchor) return;
  insertPanel.value = {
    top: Math.max(12, Math.min(window.innerHeight - 420, anchor.bottom + 6)),
    left: Math.max(12, Math.min(window.innerWidth - 280, anchor.left)),
  };
  plusVisible.value = false;
}

function closeInsertPanel() {
  insertPanel.value = null;
  // 面板收起后，鼠标仍停在那一段就应把「+」放回来
  refreshInsertAffordance();
}

function insertDivider() {
  focusEditor();
  insertHtmlAtCaret('<hr><p><br></p>');
  emitFromDom();
}

/** 插入面板的条目（与旧工具栏同一批动作，只是不再常驻） */
const INSERT_ITEMS = computed<InsertItem[]>(() => {
  const items: InsertItem[] = [
    { key: 'h1', icon: 'H1', label: '标题 1', run: () => formatHeading(1) },
    { key: 'h2', icon: 'H2', label: '标题 2', run: () => formatHeading(2) },
    { key: 'h3', icon: 'H3', label: '标题 3', run: () => formatHeading(3) },
    { key: 'ul', icon: '•', label: '无序列表', run: () => insertUnorderedList() },
    { key: 'ol', icon: '1.', label: '有序列表', run: () => insertOrderedList() },
    { key: 'quote', icon: '❝', label: '引用', run: () => insertQuote() },
    { key: 'code', icon: '{ }', label: '代码块', run: () => insertCodeBlock() },
    { key: 'table', icon: '▦', label: '表格', run: () => insertTable() },
    { key: 'hr', icon: '—', label: '分隔线', run: insertDivider },
  ];
  if (props.uploadImage) items.push({ key: 'image', icon: '🖼', label: '图片', run: () => openPicker() });
  if (props.uploadFile) items.push({ key: 'file', icon: '📎', label: '附件', run: () => openPicker() });
  items.push({ key: 'video', icon: '▶', label: '视频', run: () => openVideoDialog() });
  return items;
});

function runInsert(item: InsertItem) {
  closeInsertPanel();
  plusVisible.value = false;
  item.run();
}

/** 面板/「+」之外点一下即收起 */
function onWindowPointerDownForInsert(e: PointerEvent) {
  if (!insertPanel.value) return;
  const target = e.target as HTMLElement | null;
  if (!target?.closest('.sl-live__insert')) closeInsertPanel();
}

function formatHeading(level: HeadingLevel | 0) {
  focusEditor();
  const tag = level === 0 ? 'p' : (`h${level}` as const);
  try {
    document.execCommand('formatBlock', false, tag);
  } catch {
    /* ignore */
  }
  emitFromDom();
}

function insertUnorderedList() {
  focusEditor();
  try {
    document.execCommand('insertUnorderedList');
  } catch {
    /* ignore */
  }
  emitFromDom();
}

function insertOrderedList() {
  focusEditor();
  try {
    document.execCommand('insertOrderedList');
  } catch {
    /* ignore */
  }
  emitFromDom();
}

function insertQuote() {
  focusEditor();
  try {
    document.execCommand('formatBlock', false, 'blockquote');
  } catch {
    /* ignore */
  }
  emitFromDom();
}

function insertTable() {
  insertHtmlAtCaret(markdownToEditableHtml(defaultTableMarkdown()));
  const td = editorEl.value?.querySelector('table td') as HTMLElement | null;
  if (td) {
    if (!td.innerHTML.trim()) td.innerHTML = '<br>';
    placeCaretInside(td, false);
  }
  emitFromDom();
}

function openVideoDialog() {
  focusEditor();
  videoDialogOpen.value = true;
}

function insertVideo(videoID: number) {
  focusEditor();
  const card = insertHtmlAtCaret(markdownToEditableHtml(`{{video:${videoID}}}`));
  if (card) {
    const paragraph = document.createElement('p');
    paragraph.innerHTML = '<br>';
    card.after(paragraph);
    placeCaretInside(paragraph, false);
  }
  emitFromDom();
}

function onVideoDialogOpenChanged(value: boolean) {
  videoDialogOpen.value = value;
}

function insertCodeBlock(lang = '') {
  const last = insertHtmlAtCaret(markdownToEditableHtml(defaultCodeBlockMarkdown(lang)));
  const code = (last?.querySelector?.('pre code') ||
    editorEl.value?.querySelector('.sl-md-codeblock:last-of-type pre code')) as HTMLElement | null;
  if (code) {
    if (!code.textContent) code.textContent = '\n';
    placeCaretInside(code, false);
  }
  emitFromDom();
}

function escapeAttr(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function insertImageHtml(url: string, alt: string) {
  const html = `<p><img src="${escapeAttr(url)}" alt="${escapeAttr(safeAlt(alt))}"></p><p><br></p>`;
  insertHtmlAtCaret(html);
  emitFromDom();
}

async function handleFiles(files: FileList | File[]) {
  if (!props.uploadImage && !props.uploadFile) {
    uploadError.value = '当前未配置上传功能';
    return;
  }
  const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'));
  const otherFiles = Array.from(files).filter((f) => !f.type.startsWith('image/'));
  uploadError.value = '';
  uploadPercent.value = 0;
  failedUploadTask = null;
  uploading.value = true;
  try {
    // 每张图/每个文件独立处理失败：单个失败不中断后续文件
    for (const file of imgs) {
      await uploadOne(file, 'image');
    }
    for (const file of otherFiles) {
      await uploadOne(file, 'file');
    }
  } finally {
    uploading.value = false;
  }
}

/** 上传单个文件：带进度回调；失败记录到 failedUploadTask 供重试 */
async function uploadOne(file: File, kind: 'image' | 'file') {
  uploadPercent.value = 0;
  try {
    if (kind === 'image') {
      if (!props.uploadImage) return;
      const res = await props.uploadImage(file, (p) => {
        uploadPercent.value = p;
      });
      uploadPercent.value = 100;
      insertImageHtml(res.url, res.alt || file.name);
    } else {
      if (!props.uploadFile) return;
      const res = await props.uploadFile(file, (p) => {
        uploadPercent.value = p;
      });
      uploadPercent.value = 100;
      // 插入文件链接
      const html = `<p><a href="${escapeAttr(res.url)}" download="${escapeAttr(res.filename)}">${escapeAttr(res.name)}</a> (${res.type})</p><p><br></p>`;
      insertHtmlAtCaret(html);
      emitFromDom();
    }
  } catch (e) {
    // 只保留首个失败：多文件中后续文件的成败不应覆盖最早的错误提示与重试入口
    if (!failedUploadTask) {
      failedUploadTask = { file, kind };
      uploadError.value = e instanceof Error ? e.message : kind === 'image' ? '图片上传失败' : '文件上传失败';
    }
  }
}

/** 重试最近一次失败的上传 */
async function retryFailedUpload() {
  const task = failedUploadTask;
  if (!task) return;
  failedUploadTask = null;
  uploadError.value = '';
  uploading.value = true;
  try {
    await uploadOne(task.file, task.kind);
  } finally {
    uploading.value = false;
  }
}

/** 拖拽文件到编辑器区域上传 */
function onDrop(e: DragEvent) {
  const files = e.dataTransfer?.files;
  if (!files?.length) return;
  if (!props.uploadImage && !props.uploadFile) return;
  void handleFiles(files);
}

function openPicker() {
  fileInputRef.value?.click();
}

function onFilePicked(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files?.length) void handleFiles(input.files);
  input.value = '';
}

/** 思源风格：行首 # / - / > / 1. + 空格 → 立刻成块 */
function trySiYuanSpaceShortcut(e: KeyboardEvent): boolean {
  const sel = window.getSelection();
  if (!sel?.anchorNode) return false;
  if (isInsideCode(sel.anchorNode)) return false;
  const block = getClosestBlock(sel.anchorNode);
  if (!block || block.tagName.toLowerCase() !== 'p') return false;

  const before = getTextBeforeCaretInBlock(block).trimEnd();
  const parent = block.parentNode;
  if (!parent) return false;

  const heading = before.match(/^(#{1,6})$/);
  if (heading) {
    e.preventDefault();
    const level = heading[1].length as HeadingLevel;
    const h = document.createElement(`h${level}`);
    h.innerHTML = '<br>';
    parent.replaceChild(h, block);
    placeCaretInside(h, false);
    emitFromDom();
    return true;
  }

  if (before === '-' || before === '*' || before === '+') {
    e.preventDefault();
    block.innerHTML = '<br>';
    placeCaretInside(block, false);
    insertUnorderedList();
    return true;
  }

  if (/^\d+\.$/.test(before)) {
    e.preventDefault();
    block.innerHTML = '<br>';
    placeCaretInside(block, false);
    insertOrderedList();
    return true;
  }

  if (before === '>') {
    e.preventDefault();
    try {
      document.execCommand('formatBlock', false, 'blockquote');
    } catch {
      /* ignore */
    }
    emitFromDom();
    return true;
  }

  return false;
}

/** 行内 `code` / **粗体** / *斜体* 打完闭合符后渲染（正文中） */
function tryConvertInlineMarkers() {
  const sel = window.getSelection();
  if (!sel?.anchorNode || sel.anchorNode.nodeType !== Node.TEXT_NODE) return;
  if (isInsideCode(sel.anchorNode)) return;

  const textNode = sel.anchorNode as Text;
  const text = textNode.textContent || '';
  const caret = sel.anchorOffset;
  const before = text.slice(0, caret);

  const patterns: { re: RegExp; tag: 'code' | 'strong' | 'em' }[] = [
    { re: /`([^`\n]+)`$/, tag: 'code' },
    { re: /\*\*([^*]+)\*\*$/, tag: 'strong' },
    { re: /(^|[^*])\*([^*]+)\*$/, tag: 'em' },
  ];

  for (const item of patterns) {
    const m = before.match(item.re);
    if (!m || m.index == null) continue;
    let start = m.index;
    let full = m[0];
    let inner = m[1];
    let tag = item.tag;
    // 斜体：保留前导字符
    if (tag === 'em' && m[2] != null) {
      const lead = m[1];
      inner = m[2];
      full = m[0].slice(lead.length);
      start = m.index + lead.length;
    } else if (tag === 'em') {
      inner = m[1];
    }

    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + full.length);
    range.deleteContents();

    const el = document.createElement(tag);
    el.textContent = inner;
    range.insertNode(el);

    const after = document.createRange();
    after.setStartAfter(el);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
    return;
  }
}

function tryRenderCurrentMarkdownBlock(): HTMLElement | null {
  const root = editorEl.value;
  const sel = window.getSelection();
  if (!root || !sel?.rangeCount) return null;
  if (isInsideCode(sel.anchorNode)) return null;
  const block = getClosestBlock(sel.anchorNode);
  if (!block || !root.contains(block)) return null;

  const tag = block.tagName.toLowerCase();
  if (tag === 'td' || tag === 'th' || tag === 'li' || tag === 'pre') return null;
  if (tag !== 'p' && tag !== 'div') return null;
  if (block.classList.contains('sl-md-table-wrap') || block.classList.contains('sl-md-codeblock')) {
    return null;
  }

  const text = (block.innerText || '').replace(/\u00a0/g, ' ');
  if (!looksLikeMarkdownBlock(text)) return null;

  const html = markdownToEditableHtml(text);
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  const parent = block.parentNode;
  if (!parent) return null;

  let last: HTMLElement | null = null;
  while (tmp.firstChild) {
    last = tmp.firstChild as HTMLElement;
    parent.insertBefore(tmp.firstChild, block);
  }
  parent.removeChild(block);
  return last;
}

function insertEmptyParagraphAfter(node: Node) {
  const p = document.createElement('p');
  p.innerHTML = '<br>';
  if (node.parentNode) {
    if (node.nextSibling) node.parentNode.insertBefore(p, node.nextSibling);
    else node.parentNode.appendChild(p);
  }
  placeCaretInside(p, false);
}

/** ``` 或 ```lang + Enter → 代码块（思源同款） */
function tryCodeFenceEnter(e: KeyboardEvent): boolean {
  const sel = window.getSelection();
  if (!sel?.anchorNode) return false;
  if (isInsideCode(sel.anchorNode)) return false;
  const block = getClosestBlock(sel.anchorNode);
  if (!block || block.tagName.toLowerCase() !== 'p') return false;
  const before = getTextBeforeCaretInBlock(block).trim();
  const m = before.match(/^```([\w+-]*)$/);
  if (!m) return false;
  e.preventDefault();
  const parent = block.parentNode;
  if (!parent) return false;
  const html = markdownToEditableHtml(defaultCodeBlockMarkdown(m[1] || ''));
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  const node = tmp.firstChild as HTMLElement;
  parent.replaceChild(node, block);
  const code = node.querySelector('pre code') as HTMLElement | null;
  if (code) {
    if (!code.textContent) code.textContent = '\n';
    placeCaretInside(code, false);
  }
  emitFromDom();
  return true;
}

async function onPaste(e: ClipboardEvent) {
  const sel = window.getSelection();
  // 代码块内：保持纯文本，不走 md 解析
  if (sel?.anchorNode && isInsideCode(sel.anchorNode)) {
    const text = e.clipboardData?.getData('text/plain');
    if (text != null) {
      e.preventDefault();
      document.execCommand('insertText', false, text);
      emitFromDom(true);
    }
    return;
  }

  const items = e.clipboardData?.items;
  if (items && props.uploadImage) {
    const images: File[] = [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) images.push(f);
      }
    }
    if (images.length) {
      e.preventDefault();
      await handleFiles(images);
      return;
    }
  }

  const text = e.clipboardData?.getData('text/plain') ?? '';
  if (!text) return;

  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lineCount = normalized.split('\n').length;
  const large = normalized.length > 1200 || lineCount > 40;
  const root = editorEl.value;
  const empty = root ? isEditorVisuallyEmpty(root) : true;

  // 多行 / markdown / 大段：统一解析后写入（大段或空编辑器一次替换，避免卡死变白）
  if (looksLikeMarkdown(normalized) || normalized.includes('\n') || large) {
    e.preventDefault();
    if (large || empty) {
      replaceEditorWithMarkdown(normalized);
    } else {
      suppressEmptyOverwriteUntil = Date.now() + 1500;
      const html = hasMarkdownStructure(normalized)
        ? markdownToEditableHtml(normalized)
        : plainTextToEditableHtml(normalized);
      insertHtmlAtCaret(html);
      scheduleMermaidRender();
      emitFromDom(true);
    }
    return;
  }

  void nextTick(() => emitFromDom(true));
}

function onEditorClick(e: MouseEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return;
  // 代码块「一键复制」：先于链接与光标逻辑处理，避免 contenteditable 抢焦点
  if (t.closest('.sl-md-copy[data-copy-code]')) {
    e.preventDefault();
    e.stopPropagation();
    void handleCodeCopyClick(t);
    return;
  }
  const toggleBtn = t.closest('[data-mermaid-toggle]') as HTMLButtonElement | null;
  if (toggleBtn) {
    e.preventDefault();
    e.stopPropagation();
    const block = toggleBtn.closest('.sl-md-mermaid-block') as HTMLElement | null;
    const pre = block?.querySelector('pre.sl-md-mermaid-src') as HTMLElement | null;
    if (!block || !pre) return;
    const toEdit = !block.classList.contains('is-editing');
    block.classList.toggle('is-editing', toEdit);
    pre.setAttribute('contenteditable', toEdit ? 'true' : 'false');
    toggleBtn.textContent = toEdit ? '预览图表' : '编辑源码';
    if (toEdit) {
      const code = pre.querySelector('code') as HTMLElement | null;
      if (code) {
        if (!code.textContent) code.textContent = '\n';
        placeCaretInside(code, true);
      }
    } else {
      const body = (pre.querySelector('code')?.textContent ?? pre.textContent ?? '').replace(/\n$/, '');
      block.setAttribute('data-mermaid', encodeURIComponent(body));
      block.querySelector('.sl-mermaid')?.removeAttribute('data-rendered-mermaid');
      scheduleMermaidRender(true);
      emitFromDom(true);
    }
    return;
  }
  const a = t.closest('a');
  if (a && editorEl.value?.contains(a)) {
    // 编辑态点击链接：新页面打开（与阅读端一致）
    e.preventDefault();
    e.stopPropagation();
    const href = a.getAttribute('href');
    if (href) window.open(a.href, '_blank', 'noopener,noreferrer');
  }
}

/* ---------- 表格：回车换到下一行（不是拆表格），右键插入行/列 ---------- */
const tableMenu = ref<{ x: number; y: number; row: number; column: number } | null>(null);

/** 光标所在的表格单元格（不在表格里返回 null） */
function caretCell(): HTMLTableCellElement | null {
  const sel = window.getSelection();
  if (!sel?.anchorNode) return null;
  let node: Node | null = sel.anchorNode;
  while (node && node.nodeType !== Node.ELEMENT_NODE) node = node.parentNode;
  const cell = (node as HTMLElement | null)?.closest?.('td,th') as HTMLTableCellElement | null;
  if (!cell || !editorEl.value?.contains(cell)) return null;
  return cell;
}

/** 把光标放进某个单元格 */
function focusCell(cell: HTMLElement, atEnd = false) {
  placeCaretInside(cell, atEnd);
}

/**
 * 表格内方向键：上下切到上/下一行的同一列，左右切到相邻单元格。
 * 左右只在文字首尾时才接管，避免影响单元格内的正常光标移动。
 */
function onTableArrow(e: KeyboardEvent): boolean {
  const key = e.key;
  if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'ArrowLeft' && key !== 'ArrowRight') return false;
  const cell = caretCell();
  const table = cell?.closest('table') as HTMLTableElement | null;
  const row = cell?.closest('tr') as HTMLTableRowElement | null;
  if (!cell || !table || !row) return false;

  const rows = tableRows(table);
  const rowIndex = rows.indexOf(row);
  const columnIndex = [...row.children].indexOf(cell);

  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const target = rows[rowIndex + (key === 'ArrowDown' ? 1 : -1)]?.children[columnIndex] as HTMLElement | undefined;
    if (!target) return false;
    e.preventDefault();
    focusCell(target, key === 'ArrowUp');
    return true;
  }

  // 左右：只有光标已经在文字首/尾时才跨格
  const sel = window.getSelection();
  if (!sel?.rangeCount) return false;
  const range = sel.getRangeAt(0);
  if (!range.collapsed) return false;
  const atStart = range.startOffset === 0;
  const atEnd = range.endOffset >= (range.endContainer.textContent?.length ?? 0);
  if (key === 'ArrowLeft' && !atStart) return false;
  if (key === 'ArrowRight' && !atEnd) return false;
  const next = row.children[columnIndex + (key === 'ArrowRight' ? 1 : -1)] as HTMLElement | undefined;
  if (!next) return false;
  e.preventDefault();
  focusCell(next, key === 'ArrowLeft');
  return true;
}

/**
 * 表格内按回车：
 * - 下面还有行 → 光标进入下一行同一列（像表格软件那样纵向录入）
 * - 已经是最后一行 → 在表格之后另起一段普通正文
 */
function leaveTableToParagraph(): boolean {
  const cell = caretCell();
  const table = cell?.closest('table') as HTMLTableElement | null;
  const row = cell?.closest('tr') as HTMLTableRowElement | null;
  if (!cell || !table || !row) return false;

  // 下面还有行：进入下一行同一列
  const rows = tableRows(table);
  const rowIndex = rows.indexOf(row);
  const nextRow = rows[rowIndex + 1];
  if (nextRow) {
    const columnIndex = [...row.children].indexOf(cell);
    const target = nextRow.children[columnIndex] as HTMLElement | undefined;
    if (target) {
      focusCell(target, false);
      return true;
    }
  }

  // 最后一行：另起普通正文，方便继续写文档
  const block = (table.closest('.sl-md-table-wrap') ?? table) as HTMLElement;
  const paragraph = document.createElement('p');
  paragraph.innerHTML = '<br>';
  block.insertAdjacentElement('afterend', paragraph);
  placeCaretInside(paragraph, false);
  emitFromDom();
  return true;
}

function tableRows(table: HTMLTableElement): HTMLTableRowElement[] {
  return [...table.querySelectorAll('tr')] as HTMLTableRowElement[];
}

function closeTableMenu() {
  if (tableMenu.value) tableMenu.value = null;
}

function insertRowAt(offset: number) {
  const menu = tableMenu.value;
  const table = caretCell()?.closest('table') as HTMLTableElement | null;
  const rows = table ? tableRows(table) : [];
  const target = rows[menu?.row ?? -1];
  tableMenu.value = null;
  if (!table || !target) return;
  const columns = target.children.length;
  const row = document.createElement('tr');
  for (let i = 0; i < columns; i += 1) {
    const td = document.createElement('td');
    td.innerHTML = '<br>';
    row.appendChild(td);
  }
  target.insertAdjacentElement(offset < 0 ? 'beforebegin' : 'afterend', row);
  placeCaretInside(row.firstElementChild as HTMLElement, false);
  emitFromDom();
}

function deleteRowAt() {
  const menu = tableMenu.value;
  const table = caretCell()?.closest('table') as HTMLTableElement | null;
  const rows = table ? tableRows(table) : [];
  const target = rows[menu?.row ?? -1];
  tableMenu.value = null;
  if (!table || !target) return;
  target.remove();
  // 删到最后一行时把空壳一起删掉：没有单元格的表格再也点不进去，等于删不掉
  if (!tableRows(table).length) removeWholeTable(table);
  emitFromDom();
}

/**
 * 删掉整个表格（连同外层 wrap）。
 * 表格是块级元素、没有「选中整表」这回事，光标永远落在单元格里，
 * 所以删除必须有一个显式入口（右键菜单），否则用户只能删字符删不到表。
 */
function removeWholeTable(table: HTMLTableElement) {
  (table.closest('.sl-md-table-wrap') ?? table).remove();
}

function deleteTableAt() {
  const table = caretCell()?.closest('table') as HTMLTableElement | null;
  tableMenu.value = null;
  if (!table) return;
  removeWholeTable(table);
  emitFromDom();
}

function onTableContextMenu(e: MouseEvent) {
  const cell = caretCell();
  const table = cell?.closest('table') as HTMLTableElement | null;
  if (!cell || !table) return;
  e.preventDefault();
  const rows = tableRows(table);
  tableMenu.value = {
    x: e.clientX,
    y: e.clientY,
    row: rows.indexOf(cell.closest('tr') as HTMLTableRowElement),
    column: [...(cell.closest('tr')?.children ?? [])].indexOf(cell),
  };
}

function onKeydown(e: KeyboardEvent) {
  if (e.isComposing) return;

  // wikilink 补全面板打开时优先接管导航键（↑↓ 选择、Enter/Tab 插入、Esc 关闭）
  if (wlOpen.value && wlItems.value.length) {
    const modWl = e.ctrlKey || e.metaKey;
    if (e.key === 'ArrowDown' || (e.key === 'Tab' && !modWl && !e.altKey && !e.shiftKey)) {
      e.preventDefault();
      wlActive.value = (wlActive.value + 1) % wlItems.value.length;
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      wlActive.value = (wlActive.value - 1 + wlItems.value.length) % wlItems.value.length;
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !modWl && !e.altKey) {
      e.preventDefault();
      commitWikilink(wlItems.value[wlActive.value]!);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeWikilinkSuggest();
      return;
    }
  }

  // 表格内 Ctrl+Enter＝单元格内换行
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && caretCell()) {
    e.preventDefault();
    document.execCommand('insertLineBreak');
    emitFromDom();
    return;
  }
  // 表格内方向键：按单元格移动
  if (onTableArrow(e)) return;

  // 表格内按回车＝在表格后面另起一段普通文本继续写文档；
  // 表格加行只通过右键菜单，Ctrl+Enter 才是单元格内换行
  if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (leaveTableToParagraph()) {
      e.preventDefault();
      return;
    }
  }
  if (e.key === 'Escape') {
    tableMenu.value = null;
    closeInsertPanel();
  }

  // 飞书式插入：空行里输入「/」唤出插入面板（不落字符）
  if (props.insertFlow && e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const range = caretRange();
    if (range && caretOnEmptyLine(range)) {
      e.preventDefault();
      openInsertPanel();
      return;
    }
  }

  const mod = e.ctrlKey || e.metaKey;

  // Ctrl+B / I / E
  if (mod && !e.altKey && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    wrapInline('strong');
    return;
  }
  if (mod && !e.altKey && e.key.toLowerCase() === 'i') {
    e.preventDefault();
    wrapInline('em');
    return;
  }
  if (mod && !e.altKey && e.key.toLowerCase() === 'e') {
    e.preventDefault();
    wrapInline('code');
    return;
  }

  // Ctrl+Alt+1..6 → H1..H6；Ctrl+Alt+0 → 正文（对齐常见笔记快捷键）
  if (mod && e.altKey && !e.shiftKey && /^[0-6]$/.test(e.key)) {
    e.preventDefault();
    formatHeading(Number(e.key) as HeadingLevel | 0);
    return;
  }

  // Ctrl+Shift+K → 代码块（思源同款）
  if (mod && e.shiftKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    insertCodeBlock();
    return;
  }

  // 代码块内 Tab 缩进
  if (e.key === 'Tab') {
    const sel = window.getSelection();
    if (sel?.anchorNode && isInsideCode(sel.anchorNode)) {
      e.preventDefault();
      document.execCommand('insertText', false, '  ');
      emitFromDom();
      return;
    }
  }

  // 思源：行首标记 + 空格
  if (e.key === ' ' && !mod) {
    if (trySiYuanSpaceShortcut(e)) return;
  }

  if (e.key === 'Enter' && !e.shiftKey) {
    if (tryCodeFenceEnter(e)) return;

    // 代码块末尾空行再 Enter：跳出代码块
    const sel = window.getSelection();
    if (sel?.anchorNode && isInsideCode(sel.anchorNode)) {
      const pre = (sel.anchorNode instanceof HTMLElement
        ? sel.anchorNode
        : sel.anchorNode.parentElement
      )?.closest('pre');
      if (pre) {
        const text = pre.textContent || '';
        const before = getTextBeforeCaretInBlock(pre);
        if (text.endsWith('\n\n') && before === text) {
          e.preventDefault();
          const wrap = pre.closest('.sl-md-codeblock, .sl-md-mermaid-block') || pre;
          insertEmptyParagraphAfter(wrap);
          emitFromDom();
          return;
        }
      }
      // 默认换行，刷新行号
      void nextTick(() => emitFromDom());
      return;
    }

    const last = tryRenderCurrentMarkdownBlock();
    if (last) {
      e.preventDefault();
      insertEmptyParagraphAfter(last);
      scheduleMermaidRender();
      emitFromDom();
    }
  }
}

watch(
  () => props.modelValue,
  (v) => {
    const next = v ?? '';
    if (syncingDom) return;
    // 只跳过自己 emit 的回声；不能用 applyingLocal 当闸：flush 未决输入后
    // Y 合并出的新正文（本地+远端）会在同一微任务窗口回来，误杀会停在过期 DOM 上。
    if (next === lastEmittedMd) return;
    const el = editorEl.value;
    if (!el) return;

    // 归一化只折换行符风格，绝不剥尾部换行：尾部空行是可见的空段落，
    // 若在这里被「视为相同」跳过重渲染，对端就会少画空行、后续文字整体上移。
    if (normalizeMd(next) === normalizeMd(currentMarkdown())) return;
    if (composing.value) {
      queuedExternal = next;
      return;
    }

    // 外部空串不要冲掉编辑器里已有正文（无标题/异步加载时常见）
    if (
      !next.trim() &&
      !isEditorVisuallyEmpty(el) &&
      (Date.now() < suppressEmptyOverwriteUntil || document.activeElement === el)
    ) {
      return;
    }

    // 未决的 120ms 本地输入先同步冲进 Y，否则下面整页替换 DOM 会把它冲掉；
    // 冲进去后 Y.Text 合并出的新正文会经 modelValue 再回到本 watch（本回调不可重入，随后即达）。
    if (emitTimer) emitFromDom(true);
    const caret = getSelectionTextOffsets();
    setDomFromMarkdown(next);
    restoreSelectionTextOffsets(caret);
  }
);

onMounted(() => {
  // 首屏：props 可能稍后才从 loadEditor 到来，这里先画一次
  setDomFromMarkdown(props.modelValue ?? '');
  if (!(props.modelValue || '').trim()) {
    void nextTick(() => focusEditor());
  }
});

onBeforeUnmount(() => {
  if (emitTimer) clearTimeout(emitTimer);
  if (mermaidTimer) clearTimeout(mermaidTimer);
  const el = editorEl.value;
  if (!el || applyingLocal) return;
  // 关键保护：组件可能在正文到达前就已挂载（例如 editorMode 解析完成前先渲染了富文本编辑器）。
  // 此时 DOM 仍是空的，卸载时若把空串回写，会把父级刚加载好的正文抹成空。
  // 只有「从未渲染过非空正文」时才判定为未就绪；用户主动清空正文的情况不受影响。
  const md = editableHtmlToMarkdown(el);
  if (!md.trim() && !renderedNonEmptyOnce) return;
  emitFromDom(true);
});

onMounted(() => {
  window.addEventListener('keydown', onWindowKeydown);
  window.addEventListener('pointerdown', closeTableMenu);
  window.addEventListener('pointerdown', onWindowPointerDownForInsert);
  // 捕获阶段监听所有滚动：正文滚动时「+」跟着光标走（insertFlow）
  window.addEventListener('scroll', refreshInsertAffordance, true);
  document.addEventListener('selectionchange', refreshCurrentHeading);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown);
  window.removeEventListener('pointerdown', closeTableMenu);
  window.removeEventListener('pointerdown', onWindowPointerDownForInsert);
  window.removeEventListener('scroll', refreshInsertAffordance, true);
  document.removeEventListener('selectionchange', refreshCurrentHeading);
});
const mobileToolsOpen = ref(false);
</script>

<template>
  <div class="sl-live" :class="{ 'sl-live--fullscreen': fullscreen, 'sl-live--tools-open': mobileToolsOpen }" @dragover.prevent @drop.prevent="onDrop">
    <div class="sl-live__mobile-bar">
      <button v-if="!insertFlow" type="button" :aria-expanded="mobileToolsOpen" @click="mobileToolsOpen = !mobileToolsOpen">{{ mobileToolsOpen ? '收起格式工具' : '格式与插入' }}</button>
      <button v-else type="button" @mousedown.prevent @click="openInsertPanel()">＋ 插入内容</button>
    </div>
    <div class="sl-live__chrome" @mousedown="keepFocus">
      <div v-if="!insertFlow" class="sl-live__bar" role="toolbar" aria-label="格式工具">
        <!-- 段落样式：与 WPS 一样用一个下拉，不再排 7 个按钮 -->
        <select
          class="sl-live__select"
          :value="currentHeading"
          aria-label="段落样式"
          title="段落样式：正文或 1–6 级标题"
          @change="formatHeading(Number(($event.target as HTMLSelectElement).value) as HeadingLevel | 0)"
        >
          <option value="0">正文</option>
          <option v-for="level in 6" :key="level" :value="level">标题 {{ level }}</option>
        </select>

        <span class="sl-live__sep" aria-hidden="true" />
        <button type="button" class="sl-live__tool sl-live__tool--mark" title="粗体 Ctrl+B" @click="wrapInline('strong')">
          B
        </button>
        <button type="button" class="sl-live__tool sl-live__tool--mark sl-live__tool--italic" title="斜体 Ctrl+I" @click="wrapInline('em')">
          I
        </button>
        <button type="button" class="sl-live__tool sl-live__tool--mark sl-live__tool--strike" title="删除线" @click="wrapInline('del')">
          S
        </button>
        <button type="button" class="sl-live__tool sl-live__tool--mark" title="行内代码 Ctrl+E" @click="wrapInline('code')">
          ‹›
        </button>
        <select
          class="sl-live__select"
          :value="currentInlineFont"
          aria-label="选中文字字体"
          title="字体：有选中改选中，无选中改全文（兜底）"
          @change="onFontSelect(($event.target as HTMLSelectElement).value)"
        >
          <option value="">字体</option>
          <option v-for="f in INLINE_FONTS" :key="f.value" :value="f.value">{{ f.label }}</option>
        </select>
        <!-- 对齐：有选中改选中，无选中改全文兜底（与字体下拉同一层语义） -->
        <span class="sl-live__aligns" role="group" aria-label="对齐方式">
          <button
            v-for="a in INLINE_ALIGNS"
            :key="a.value"
            type="button"
            class="sl-live__tool sl-live__tool--align"
            :class="{ 'sl-live__on': currentInlineAlign ? currentInlineAlign === a.value : (docAlign || 'left') === a.value }"
            :title="`${a.label}：有选中改选中，无选中改全文`"
            :aria-label="a.label"
            @click="onAlignSelect(a.value)"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
              <path :d="a.icon" />
            </svg>
          </button>
        </span>
        <span class="sl-live__sep" aria-hidden="true" />
        <button
          type="button"
          class="sl-live__tool sl-live__tool--accent"
          title="代码块 Ctrl+Shift+K"
          @click="insertCodeBlock()"
        >
          代码块
        </button>
        <button type="button" class="sl-live__tool" title="引用" @click="insertQuote">引用</button>
        <button type="button" class="sl-live__tool" title="无序列表" @click="insertUnorderedList">
          列表
        </button>
        <button type="button" class="sl-live__tool" title="有序列表" @click="insertOrderedList">
          编号
        </button>
        <button type="button" class="sl-live__tool" title="插入表格" @click="insertTable">表格</button>
        <button type="button" class="sl-live__tool" title="插入集市视频" @click="openVideoDialog">视频</button>
        <button
          v-if="uploadImage"
          type="button"
          class="sl-live__tool sl-live__tool--accent"
          :disabled="uploading"
          title="上传并插入图片"
          @click="openPicker"
        >
          {{ uploading ? '上传中…' : '插图' }}
        </button>
        <button
          v-if="uploadFile"
          type="button"
          class="sl-live__tool sl-live__tool--accent"
          :disabled="uploading"
          title="上传文件"
          @click="openPicker"
        >
          {{ uploading ? '上传中…' : '附件' }}
        </button>
        <button
          type="button"
          class="sl-live__tool sl-live__tool--fullscreen"
          :title="fullscreen ? '退出全屏 · Esc' : '全屏编辑'"
          @click="toggleFullscreen"
        >
          <svg v-if="!fullscreen" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>
          </svg>
          <svg v-else width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>
          </svg>
        </button>
      </div>
      <p v-if="uploading" class="sl-live__uploading" role="progressbar" aria-live="polite" :aria-valuenow="uploadPercent" aria-valuemin="0" aria-valuemax="100">
        <span class="sl-live__upload-bar"><i :style="{ width: uploadPercent + '%' }"></i></span>
        <span class="sl-live__upload-pct">{{ uploadPercent }}%</span>
      </p>
      <p v-if="uploadError" class="sl-live__error">
        {{ uploadError }}
        <button v-if="failedUploadTask" type="button" class="sl-live__retry" @click="retryFailedUpload">重试</button>
      </p>
    </div>

    <input
      ref="fileInputRef"
      type="file"
      accept="*/*"
      multiple
      class="sl-live__file"
      @change="onFilePicked"
    />

    <div
      class="sl-live__canvas"
      @click="focusEditor"
      @mousemove="onEditorMouseMove"
      @mouseleave="onEditorMouseLeave"
    >
      <div
        ref="editorEl"
        class="sl-live__editor sl-markdown"
        contenteditable="true"
        role="textbox"
        aria-multiline="true"
        :data-doc-align="docAlign || undefined"
        :data-placeholder="placeholder || '开始输入…'"
        spellcheck="false"
        @input="onInput"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
        @paste="onPaste"
        @click="onEditorClick"
        @keydown="onKeydown"
        @keyup="updateWikilinkSuggest"
        @blur="closeWikilinkSuggest"
        v-long-press
      @contextmenu="onTableContextMenu"
      />

      <!-- wikilink 补全面板：fixed 定位贴光标；@mousedown.prevent 保住编辑器焦点 -->
      <Teleport to="body">
        <div
          v-if="wlOpen && wlItems.length"
          class="sl-live__wl-suggest"
          :style="wlStyle"
          role="listbox"
          aria-label="链接文档建议"
          @mousedown.prevent
        >
          <button
            v-for="(it, i) in wlItems"
            :key="it.insert + ':' + i"
            type="button"
            class="sl-live__wl-item"
            :class="{ 'is-active': i === wlActive }"
            role="option"
            :aria-selected="i === wlActive"
            @mouseenter="wlActive = i"
            @click="commitWikilink(it)"
          >
            <span class="sl-live__wl-label">{{ it.label }}</span>
            <span v-if="it.hint" class="sl-live__wl-hint">{{ it.hint }}</span>
          </button>
        </div>
      </Teleport>

      <!-- 插入流：悬停某一段（或光标停在空行）时行首浮出的「+」 -->

      <!-- 选区浮动气泡：选中文字时浮在选区上方，就近改格式（与顶部工具栏同一套动作） -->
      <div
        v-if="bubbleVisible"
        class="sl-live__bubble"
        :style="bubbleStyle"
        role="toolbar"
        aria-label="选中文字格式"
        @mousedown.prevent
      >
        <button type="button" class="sl-live__bubble-btn sl-live__bubble-btn--bold" title="粗体 Ctrl+B" @click="wrapInline('strong')">B</button>
        <button type="button" class="sl-live__bubble-btn sl-live__bubble-btn--italic" title="斜体 Ctrl+I" @click="wrapInline('em')">I</button>
        <button type="button" class="sl-live__bubble-btn sl-live__bubble-btn--strike" title="删除线" @click="wrapInline('del')">S</button>
        <button type="button" class="sl-live__bubble-btn" title="行内代码 Ctrl+E" @click="wrapInline('code')">‹›</button>
        <span class="sl-live__bubble-sep" aria-hidden="true" />
        <button
          v-for="a in INLINE_ALIGNS"
          :key="a.value"
          type="button"
          class="sl-live__bubble-btn"
          :class="{ 'sl-live__bubble-btn--on': currentInlineAlign === a.value }"
          :title="`${a.label}（选中文字）`"
          :aria-label="a.label"
          @click="applyInlineSpan('data-align', a.value)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
            <path :d="a.icon" />
          </svg>
        </button>
        <select
          class="sl-live__bubble-select"
          :value="currentInlineFont"
          aria-label="选中文字字体"
          title="选中文字的字体（覆盖兜底）"
          @change="applyInlineSpan('data-inline-font', ($event.target as HTMLSelectElement).value)"
        >
          <option value="">字体</option>
          <option v-for="f in INLINE_FONTS" :key="f.value" :value="f.value">{{ f.label }}</option>
        </select>
      </div>
    </div>
  </div>
  <Teleport to="body">
    <!-- 插入流：行首「+」——Teleport 到 body 固定定位，才能落在正文栏左侧的留白里 -->
    <button
      v-if="insertFlow && plusVisible"
      type="button"
      class="sl-live__plus"
      :style="plusStyle"
      title="插入内容 / 改这一段样式（空行输入 / 也可以）"
      aria-label="插入内容"
      @mousedown.prevent
      @mouseenter="cancelHidePlus"
      @mouseleave="scheduleHidePlus"
      @click="openInsertPanel()"
    >
      +
    </button>
  </Teleport>
  <Teleport to="body">
    <!-- 插入面板：飞书式「+ / 斜杠」唤出的内容插入菜单（不占正文版面） -->
    <div
      v-if="insertPanel"
      class="sl-live__insert"
      :style="{ top: `${insertPanel.top}px`, left: `${insertPanel.left}px` }"
      role="menu"
      aria-label="插入内容"
      @mousedown.prevent
      @pointerdown.stop
    >
      <p class="sl-live__insert-group">插入</p>
      <div class="sl-live__insert-grid">
        <button
          v-for="item in INSERT_ITEMS"
          :key="item.key"
          type="button"
          class="sl-live__insert-item"
          role="menuitem"
          @click="runInsert(item)"
        >
          <span class="sl-live__insert-ico" aria-hidden="true">{{ item.icon }}</span>
          <span>{{ item.label }}</span>
        </button>
      </div>
      <p class="sl-live__insert-group">整篇样式（有选中文字时改选中）</p>
      <div class="sl-live__insert-fallback">
        <select
          class="sl-live__insert-select"
          :value="currentInlineFont"
          aria-label="文档字体"
          @change="onFontSelect(($event.target as HTMLSelectElement).value)"
        >
          <option value="">文档字体</option>
          <option v-for="f in INLINE_FONTS" :key="f.value" :value="f.value">{{ f.label }}</option>
        </select>
        <span class="sl-live__aligns" role="group" aria-label="对齐方式">
          <button
            v-for="a in INLINE_ALIGNS"
            :key="a.value"
            type="button"
            class="sl-live__insert-align"
            :class="{ 'sl-live__insert-align--on': currentInlineAlign ? currentInlineAlign === a.value : (docAlign || 'left') === a.value }"
            :title="a.label"
            :aria-label="a.label"
            @click="onAlignSelect(a.value)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
              <path :d="a.icon" />
            </svg>
          </button>
        </span>
      </div>
    </div>
  </Teleport>
  <Teleport to="body">
    <!-- 表格右键菜单：传送到 body，且固定在鼠标位置 -->
    <div
      v-if="tableMenu"
      class="sl-live__table-menu"
      :style="{ top: `${tableMenu.y}px`, left: `${tableMenu.x}px` }"
      role="menu"
      @pointerdown.stop
      @contextmenu.prevent
    >
      <button type="button" role="menuitem" @click="insertRowAt(-1)">在上方插入行</button>
      <button type="button" role="menuitem" @click="insertRowAt(1)">在下方插入行</button>
      <button type="button" role="menuitem" @click="deleteRowAt">删除本行</button>
      <button type="button" role="menuitem" class="sl-live__table-menu-danger" @click="deleteTableAt">
        删除整个表格
      </button>
    </div>
  </Teleport>
  <SlVideoInsertDialog
    :model-value="videoDialogOpen"
    @update:model-value="onVideoDialogOpenChanged"
    @insert="insertVideo"
  />
</template>

<style scoped>
.sl-live {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  height: 100%;
  background: transparent;
  border: none;
  overflow: hidden;
}

.sl-live__chrome {
  position: relative;
  z-index: 5;
  flex-shrink: 0;
  border-bottom: 1px solid #eef2f7;
  background: #fff;
}

/* 插入流：「+」——飞书式的极简圆角块，平时无边框无阴影，悬停才浮出色底 */
.sl-live__plus {
  position: fixed;
  z-index: 9998;
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #98a2b3;
  font-size: 1.0625rem;
  font-weight: 400;
  line-height: 1;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.sl-live__plus:hover {
  background: var(--iwiki-muted, #f2f4f7);
  color: var(--iwiki-primary, #3370ff);
}

/* 插入面板（Teleport 到 body，固定定位，不随正文滚动） */
.sl-live__insert {
  position: fixed;
  z-index: 9998;
  width: 268px;
  max-height: 400px;
  overflow-y: auto;
  padding: 0.5rem 0.5rem 0.6rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
}
.sl-live__insert-group {
  margin: 0.25rem 0.5rem 0.35rem;
  color: #94a3b8;
  font-size: 0.75rem;
}
.sl-live__insert-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
}
.sl-live__insert-item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.4rem 0.5rem;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--iwiki-fg, #111827);
  font: inherit;
  font-size: 0.8125rem;
  text-align: left;
  cursor: pointer;
}
.sl-live__insert-item:hover {
  background: var(--iwiki-muted, #f3f4f6);
}
.sl-live__insert-ico {
  flex: none;
  width: 20px;
  text-align: center;
  color: #64748b;
  font-size: 0.75rem;
}
.sl-live__insert-fallback {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  padding: 0 0.5rem;
}
.sl-live__insert-select {
  flex: 1;
  min-width: 0;
  padding: 0.25rem 0.4rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px;
  background: #fff;
  color: #334155;
  font: inherit;
  font-size: 0.8125rem;
}
.sl-live__insert-align {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.25rem 0.3rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  cursor: pointer;
}
.sl-live__insert-align:hover { background: var(--iwiki-muted, #f3f4f6); }
.sl-live__insert-align--on { color: var(--iwiki-primary, #3370ff); background: var(--iwiki-primary-soft, #eef4ff); }

.sl-live__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  padding: 0.35rem 0.25rem;
  border-bottom: 1px solid var(--iwiki-border-subtle, #eef0f3);
}
/* 手机上工具栏收成单行横向滚动（WPS/飞书移动端惯例）：保住全部能力又不挤占正文 */
@media (max-width: 640px) {
  .sl-live__bar {
    flex-wrap: nowrap;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    padding: 0.35rem 0.5rem;
  }
  .sl-live__bar::-webkit-scrollbar { display: none; }
  .sl-live__bar > * { flex: none; }
}

/* 表格右键菜单：固定定位，点选后自行关闭 */
.sl-live__table-menu {
  position: fixed;
  z-index: 60;
  display: flex;
  flex-direction: column;
  min-width: 9.5rem;
  padding: .25rem;
  border: 1px solid #dbe2ea;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 8px 24px rgb(15 23 42 / 14%);
}
.sl-live__table-menu button {
  padding: .4rem .55rem;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: .78rem;
  text-align: left;
  cursor: pointer;
}
.sl-live__table-menu button:hover { background: var(--iwiki-primary-soft, #eef4ff); color: var(--iwiki-primary, #3370ff); }
.sl-live__table-menu-danger {
  margin-top: .15rem;
  border-top: 1px solid #eef2f7;
  border-radius: 0 0 4px 4px !important;
  color: #b91c1c !important;
}
.sl-live__table-menu-danger:hover { background: #fef2f2 !important; color: #b91c1c !important; }
.sl-live__select {
  height: 28px;
  border: none; border-radius: 4px;
  background: transparent; color: #334155; font: inherit; font-size: 13px; cursor: pointer;
  padding: 0 4px 0 7px; width: auto;
}
.sl-live__select:hover { background: var(--iwiki-muted, #f2f3f5); }
.sl-live__sep { width: 1px; height: 16px; margin: 0 5px; background: var(--iwiki-border-subtle, #eef0f3); }
.sl-live__tool--mark { min-width: 28px; justify-content: center; padding: 0; font-weight: 600; }
.sl-live__tool--italic { font-style: italic; }
.sl-live__tool--strike { text-decoration: line-through; }
/* ghost 工具栏控件：与块编辑器同一套视觉 */
.sl-live__tool {
  height: 28px;
  display: inline-flex;
  align-items: center;
  border: none;
  background: transparent;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  color: #334155;
  padding: 0 8px;
  border-radius: 4px;
  cursor: pointer;
}

.sl-live__tool:hover {
  background: var(--iwiki-muted, #f2f3f5);
}

.sl-live__tool--accent {
  color: var(--iwiki-primary, #1d4ed8);
  background: var(--iwiki-primary-soft, #eff6ff);
}

.sl-live__tool:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.sl-live__error {
  margin: 0;
  padding: 0.35rem 1.5rem 0.55rem;
  font-size: 0.75rem;
  color: #b91c1c;
}

.sl-live__uploading {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  padding: 0.3rem 1.5rem 0.4rem;
  font-size: 0.75rem;
  color: #475569;
}
.sl-live__upload-bar {
  flex: 1;
  height: 0.3rem;
  max-width: 12rem;
  border-radius: 999px;
  background: #e2e8f0;
  overflow: hidden;
}
.sl-live__upload-bar i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: #3b82f6;
  transition: width 0.15s ease;
}
.sl-live__upload-pct {
  min-width: 2.6rem;
  font-variant-numeric: tabular-nums;
}
.sl-live__retry {
  margin-left: 0.5rem;
  border: 1px solid #fca5a5;
  background: #fff;
  color: #b91c1c;
  font-size: 0.72rem;
  padding: 0.1rem 0.5rem;
  border-radius: 0.35rem;
  cursor: pointer;
}
.sl-live__retry:hover {
  background: #fef2f2;
}

.sl-live__file {
  display: none;
}

/* 选区浮动气泡：贴选区上方，风格与顶部工具栏一致（浅色卡片） */
.sl-live__bubble {
  position: absolute;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 2px;
  max-width: 220px;
  padding: 0.2rem 0.25rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px;
  background: var(--iwiki-card, #fff);
  box-shadow: 0 6px 20px rgb(15 23 42 / 16%);
}
/* wikilink 补全面板：Teleport 到 body + fixed 贴光标（坐标来自 getBoundingClientRect） */
.sl-live__wl-suggest {
  position: fixed;
  z-index: 90;
  min-width: 16rem;
  max-width: 22rem;
  max-height: 16rem;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: 0.25rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px;
  background: var(--iwiki-card, #fff);
  box-shadow: 0 6px 20px rgb(15 23 42 / 16%);
}
.sl-live__wl-item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.375rem 0.5rem;
  border: none;
  border-radius: 6px;
  background: transparent;
  font: inherit;
  font-size: 0.8125rem;
  text-align: left;
  cursor: pointer;
  color: inherit;
}
.sl-live__wl-item.is-active {
  background: var(--iwiki-muted, #f2f4f7);
}
.sl-live__wl-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sl-live__wl-hint {
  flex-shrink: 0;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #94a3b8);
}
.sl-live__bubble-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 26px;
  height: 26px;
  padding: 0 5px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--iwiki-fg-secondary, #475569);
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
}
.sl-live__bubble-btn:hover { background: var(--iwiki-muted, #f2f3f5); color: var(--iwiki-fg, #111827); }
.sl-live__bubble-btn--on { background: var(--iwiki-primary-soft, #eef4ff); color: var(--iwiki-primary, #1d4ed8); }
.sl-live__bubble-btn--bold { font-weight: 600; }
.sl-live__bubble-btn--italic { font-style: italic; }
.sl-live__bubble-btn--strike { text-decoration: line-through; }
.sl-live__bubble-sep { width: 1px; height: 16px; margin: 0 3px; background: var(--iwiki-border-subtle, #e5e7eb); }
.sl-live__bubble-select {
  height: 26px;
  max-width: 5.5rem;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--iwiki-fg-secondary, #475569);
  font: inherit;
  font-size: 0.72rem;
  cursor: pointer;
}
/* 工具栏对齐块：与相邻工具按钮同一排布 */
.sl-live__aligns { display: inline-flex; align-items: center; gap: 1px; margin-left: 4px; }
.sl-live__tool--align { min-width: 28px; justify-content: center; padding: 0 5px; }
.sl-live__on, .sl-live__on:hover {
  background: var(--iwiki-primary-soft, #eef4ff);
  color: var(--iwiki-primary, #1d4ed8);
}
.sl-live__canvas {
  flex: 1;
  min-height: 0;
  overflow: auto;
  cursor: text;
  /* 选区气泡的定位基准 */
  position: relative;
}

.sl-live__editor {
  min-height: 100%;
  /* 横向内边距归零：与阅读端正文同一起笔位置（列宽由外层栅格统一） */
  padding: 0.85rem 0 8rem;
  width: 100%;
  box-sizing: border-box;
  outline: none;
  color: var(--sl-text-primary, #18181b);
  font-size: var(--sl-doc-font-size, 15px);
  /* 与阅读端、块编辑器共用 tokens.css 的 --sl-prose-*（原先 1.75 太松散） */
  line-height: var(--sl-prose-line-height, 1.45);
  letter-spacing: var(--sl-doc-letter-spacing, -0.01em);
  caret-color: #2563eb;
}

.sl-live__editor:empty::before,
.sl-live__editor:has(> br:only-child)::before,
.sl-live__editor:has(> p:only-child > br:only-child)::before {
  content: attr(data-placeholder);
  color: #94a3b8;
  pointer-events: none;
  float: left;
  height: 0;
}

/* 标题刻度与阅读端 .sl-md-h 完全一致（tokens.css 的 --sl-doc-*），编辑/阅读逐段等高 */
.sl-live__editor :deep(h1),
.sl-live__editor :deep(h2),
.sl-live__editor :deep(h3),
.sl-live__editor :deep(h4),
.sl-live__editor :deep(h5),
.sl-live__editor :deep(h6) {
  font-weight: var(--sl-doc-heading-weight, 650);
  letter-spacing: var(--sl-doc-heading-letter-spacing, -0.02em);
  font-style: normal;
  color: var(--sl-text-primary, #18181b);
}

.sl-live__editor :deep(h1) {
  font-size: var(--sl-doc-h1, 1.75rem);
  margin: 0 0 1rem;
  padding-bottom: 0.65rem;
  border-bottom: 1px solid var(--sl-border-subtle, #eef2f7);
  line-height: 1.3;
}

/*
 * 字重统一用 700：650 / 680 都不是标准值，浏览器会按自己的规则取整，
 * 碰到只有单一字重的字体（腾讯体）时这点差异会直接消失，标题看起来和正文一样。
 * 颜色也统一加深，并让每一级都不小于正文字号。
 */
.sl-live__editor :deep(h2) {
  font-size: var(--sl-doc-h2, 1.45rem);
  font-weight: var(--sl-doc-heading-weight, 700);
  margin: 1.75rem 0 0.7rem;
  line-height: 1.35;
  color: #0f172a;
}

.sl-live__editor :deep(h3) {
  font-size: var(--sl-doc-h3, 1.18rem);
  font-weight: var(--sl-doc-heading-weight, 700);
  margin: 1.4rem 0 0.55rem;
  color: #0f172a;
}

.sl-live__editor :deep(h4) {
  font-size: var(--sl-doc-h4, 1.05rem);
  font-weight: var(--sl-doc-heading-weight, 700);
  margin: 1.2rem 0 0.45rem;
  color: #0f172a;
}

.sl-live__editor :deep(h5) {
  font-size: var(--sl-doc-h5, 0.98rem);
  font-weight: var(--sl-doc-heading-weight, 700);
  margin: 1.05rem 0 0.4rem;
  color: #0f172a;
}

.sl-live__editor :deep(h6) {
  /* 原先 0.9rem 比正文还小——标题比正文小就完全认不出是标题了 */
  font-size: var(--sl-doc-h6, 0.9375rem);
  font-weight: var(--sl-doc-heading-weight, 700);
  margin: 0.95rem 0 0.35rem;
  color: #1f2937;
  text-transform: none;
  letter-spacing: 0.01em;
}

.sl-live__editor :deep(p) {
  margin: 0 0 var(--sl-prose-para-gap, 0.4rem);
}

.sl-live__editor :deep(ul),
.sl-live__editor :deep(ol) {
  margin: 0 0 var(--sl-prose-para-gap, 0.4rem);
  padding-left: 1.35rem;
}

.sl-live__editor :deep(li) {
  margin: 0.2rem 0;
  line-height: var(--sl-prose-line-height, 1.45);
}

.sl-live__editor :deep(blockquote) {
  margin: 0 0 1rem;
  padding: 0.75rem 1rem;
  border-left: 3px solid #93c5fd;
  background: linear-gradient(90deg, #f8fbff, #f8fafc);
  border-radius: 0 0.5rem 0.5rem 0;
  color: #475569;
}
.sl-live__editor :deep(blockquote p:last-child) {
  margin-bottom: 0;
}

/* 行内代码：正文里 `code` 也是代码样式（与阅读端同一尺寸，行盒高度一致） */
.sl-live__editor :deep(code) {
  font-family: var(--sl-font-mono, ui-monospace, monospace);
  font-size: 0.88em;
  background: #f1f5f9;
  color: #0f172a;
  padding: 0.1em 0.4em;
  border-radius: 0.3rem;
}
.sl-live__editor :deep(.sl-md-video-card) {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: 0.7rem;
  margin: 1rem 0;
  padding: 0.85rem;
  border: 1px solid var(--sl-border-subtle, #e8eef5);
  border-radius: 0.65rem;
  background: #f8fafc;
  color: var(--sl-text-primary, #18181b);
  user-select: none;
}
.sl-live__editor :deep(.sl-md-video-card__icon) {
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  border-radius: 999px;
  background: #0f172a;
  color: #f8fafc;
  font-size: 0.7rem;
}
.sl-live__editor :deep(.sl-md-video-card__body) {
  display: grid;
  gap: 0.15rem;
  line-height: 1.35;
}
.sl-live__editor :deep(.sl-md-video-card__body small) {
  color: #64748b;
}

/* Mermaid 流程图卡片（预览/源码切换） */
.sl-live__editor :deep(.sl-md-diagram) {
  margin: 0.85rem 0 1.15rem;
  padding: 0;
  border: 1px solid #e8eef5;
  border-radius: 0.75rem;
  overflow: hidden;
  background: #fcfdff;
  user-select: none;
}
.sl-live__editor :deep(.sl-md-diagram__cap) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin: 0;
  padding: 0.35rem 0.65rem 0.35rem 0.85rem;
  font-size: 0.7rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #64748b;
  background: #f8fafc;
  border-bottom: 1px solid #eef2f7;
}
.sl-live__editor :deep(.sl-md-diagram__actions) {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}
.sl-live__editor :deep(.sl-md-diagram__btn) {
  padding: 0.2rem 0.55rem;
  border: 1px solid #cbd5e1;
  border-radius: 0.4rem;
  background: #ffffff;
  font-family: inherit;
  font-size: 0.6875rem;
  line-height: 1.4;
  color: #334155;
  cursor: pointer;
}
.sl-live__editor :deep(.sl-md-diagram__btn:hover) {
  background: #f1f5f9;
  color: #0f172a;
}
.sl-live__editor :deep(.sl-md-diagram .sl-md-copy) {
  color: #475569;
  border-color: #cbd5e1;
  background: #ffffff;
  opacity: 0.9;
}
.sl-live__editor :deep(.sl-md-diagram .sl-md-copy:hover) {
  color: #0f172a;
  background: #f1f5f9;
}
.sl-live__editor :deep(.sl-mermaid) {
  margin: 0;
  padding: 1.1rem 1rem;
  overflow-x: auto;
  text-align: center;
}
.sl-live__editor :deep(.sl-mermaid svg) {
  max-width: 100%;
  height: auto;
}
.sl-live__editor :deep(.sl-md-mermaid-block:not(.is-editing) .sl-md-mermaid-src) {
  display: none;
}
.sl-live__editor :deep(.sl-md-mermaid-block.is-editing .sl-mermaid) {
  display: none;
}
.sl-live__editor :deep(.sl-md-mermaid-src) {
  margin: 0;
  padding: 0.95rem 1rem;
  background: #0b1220;
  color: #e2e8f0;
  font-size: 0.8125rem;
  line-height: 1.65;
  overflow-x: auto;
  white-space: pre;
  user-select: text;
}
.sl-live__editor :deep(.sl-md-mermaid-src code) {
  background: transparent;
  padding: 0;
  color: inherit;
  font-size: inherit;
}

/* 高级代码块：行号 + 宽松行距 */
.sl-live__editor :deep(.sl-md-codeblock) {
  margin: 0.85rem 0 1.1rem;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid #1e293b;
  background: #0b1220;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
}

.sl-live__editor :deep(.sl-md-codeblock__bar) {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.4rem 0.75rem;
  background: #111827;
  border-bottom: 1px solid #1f2937;
  user-select: none;
}

.sl-live__editor :deep(.sl-md-code-lang) {
  font-size: 0.72rem;
  font-weight: 650;
  color: #93c5fd;
  letter-spacing: 0.04em;
  text-transform: lowercase;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 代码块「一键复制」：与语言标签同条工具条，靠右对齐 */
.sl-live__editor :deep(.sl-md-copy) {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  margin-left: auto;
  flex-shrink: 0;
  padding: 0.2rem 0.5rem;
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-radius: 0.4rem;
  background: rgba(148, 163, 184, 0.1);
  font-family: inherit;
  font-size: 0.6875rem;
  line-height: 1.4;
  color: #cbd5e1;
  cursor: pointer;
  user-select: none;
  opacity: 0.78;
  transition: opacity 0.15s ease, background-color 0.15s ease, color 0.15s ease,
    border-color 0.15s ease;
}
.sl-live__editor :deep(.sl-md-copy:hover) {
  opacity: 1;
  background: rgba(148, 163, 184, 0.22);
  color: #f1f5f9;
}
.sl-live__editor :deep(.sl-md-copy.is-copied) {
  opacity: 1;
  color: #86efac;
  border-color: rgba(134, 239, 172, 0.45);
  background: rgba(34, 197, 94, 0.14);
}
.sl-live__editor :deep(.sl-md-copy.is-failed) {
  opacity: 1;
  color: #fca5a5;
  border-color: rgba(252, 165, 165, 0.45);
  background: rgba(239, 68, 68, 0.14);
}
.sl-live__editor :deep(.sl-md-copy__icon) {
  display: inline-flex;
  align-items: center;
}

.sl-live__editor :deep(.sl-md-codeblock__body) {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: stretch;
}

.sl-live__editor :deep(.sl-md-codeblock__gutter) {
  display: flex;
  flex-direction: column;
  padding: 0.95rem 0.55rem 0.95rem 0.75rem;
  background: #0b1220;
  border-right: 1px solid #1e293b;
  color: #64748b;
  font-family: var(--sl-font-mono, ui-monospace, Menlo, Consolas, monospace);
  font-size: 0.8125rem;
  line-height: 1.65;
  text-align: right;
  user-select: none;
  min-width: 2.1rem;
}

.sl-live__editor :deep(.sl-md-codeblock__gutter span) {
  display: block;
  height: 1.65em;
  line-height: 1.65;
}

.sl-live__editor :deep(.sl-md-codeblock pre) {
  margin: 0;
  padding: 0.95rem 1rem;
  background: transparent;
  color: #e2e8f0;
  border-radius: 0;
  overflow-x: auto;
  font-size: 0.8125rem;
  line-height: 1.65;
  tab-size: 2;
  white-space: pre;
}

.sl-live__editor :deep(.sl-md-codeblock pre code) {
  display: block;
  background: transparent;
  border: none;
  padding: 0;
  color: inherit;
  font-size: inherit;
  line-height: 1.65;
  white-space: pre;
  font-family: var(--sl-font-mono, ui-monospace, Menlo, Consolas, monospace);
}

.sl-live__editor :deep(pre:not(.sl-md-codeblock pre)) {
  margin: 0 0 0.85rem;
  padding: 0.95rem 1rem;
  background: #0b1220;
  color: #e2e8f0;
  border-radius: 10px;
  overflow-x: auto;
  font-size: 0.8125rem;
  line-height: 1.65;
  tab-size: 2;
  white-space: pre;
}

.sl-live__editor :deep(pre:not(.sl-md-codeblock pre) code) {
  background: transparent;
  border: none;
  padding: 0;
  color: inherit;
}

.sl-live__editor :deep(img) {
  /* 与阅读端、块编辑器同一套上限（见 tokens.css 的 --sl-content-img-*） */
  max-width: min(100%, var(--sl-content-img-max-width, 720px));
  max-height: var(--sl-content-img-max-height, 540px);
  width: auto;
  height: auto;
  border-radius: 8px;
  display: block;
  margin: 1rem auto;
}

.sl-live__editor :deep(a) {
  color: #2563eb;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: text;
}

.sl-live__editor :deep(hr) {
  border: none;
  height: 1px;
  background: linear-gradient(90deg, transparent, #e2e8f0 20%, #e2e8f0 80%, transparent);
  margin: 1.75rem 0;
}

.sl-live__editor :deep(.sl-md-table-wrap) {
  overflow-x: auto;
  margin: 0 0 1rem;
  /* 与阅读端（SlMarkdownView）同一套表格外观：只有一圈浅外框 + 行分隔线，
     不再给每个单元格描边——整格网格线正是「和普通文档不一样」的观感来源 */
  border: 1px solid var(--sl-border-subtle, #e8eef5);
  border-radius: 0.65rem;
}

.sl-live__editor :deep(.sl-md-table) {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;
}

.sl-live__editor :deep(.sl-md-table th),
.sl-live__editor :deep(.sl-md-table td) {
  border-bottom: 1px solid var(--sl-border-subtle, #eef2f7);
  /* 与阅读端一致：空单元格也要有和 Excel 一样的行高，不能塌成一条线 */
  height: 2.5rem;
  padding: 0.6rem 0.85rem;
  text-align: left;
  vertical-align: top;
  min-width: 4rem;
  /* 长文本自动换行，行高随内容增长 */
  white-space: normal;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.sl-live__editor :deep(.sl-md-table th) {
  background: #f8fafc;
  font-weight: 600;
  color: #334155;
}

.sl-live__editor :deep(.sl-md-table tr:last-child td) {
  border-bottom: 0;
}

.sl-live__editor :deep(.sl-md-table tbody tr:hover td) {
  background: #fafbfc;
}

.sl-live__tool--fullscreen {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.3rem 0.5rem;
  color: #475569;
}
.sl-live--fullscreen {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: #fff;
  display: flex;
  flex-direction: column;
}
.sl-live--fullscreen .sl-live__canvas {
  flex: 1;
  min-height: 0;
}
@media (max-width: 640px) {
  .sl-live__bar {
    padding: 0.4rem 0.85rem;
  }
  .sl-live__editor {
    -webkit-user-select: text;
    user-select: text;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
    caret-color: #0f172a;
  }
  .sl-live__editor:focus {
    outline: none;
  }
}
/* 移动端（<=900px）：与阅读端 SlMarkdownView 的移动端刻度一致 */
@media (max-width: 900px) {
  .sl-live__editor {
    font-size: var(--sl-doc-font-size-mobile, 16px);
    line-height: var(--sl-doc-line-height-mobile, 1.8);
    letter-spacing: 0;
  }
  .sl-live__editor :deep(h1) { font-size: var(--sl-doc-h1-mobile, 1.5rem); margin-bottom: 0.875rem; }
  .sl-live__editor :deep(h2) { font-size: var(--sl-doc-h2-mobile, 1.25rem); margin: 1.75rem 0 0.625rem; }
  .sl-live__editor :deep(h3) { font-size: var(--sl-doc-h3-mobile, 1.0625rem); margin: 1.35rem 0 0.5rem; }
  .sl-live__editor :deep(h4) { font-size: var(--sl-doc-h4-mobile, 1rem); }
  .sl-live__editor :deep(ul),
  .sl-live__editor :deep(ol) { padding-left: 1.15rem; }
  .sl-live__editor :deep(blockquote) { padding: 0.625rem 0.75rem; }
  .sl-live__editor :deep(.sl-md-table) { font-size: 0.8125rem; }
  .sl-live__editor :deep(.sl-md-table th),
  .sl-live__editor :deep(.sl-md-table td) { padding: 0.5rem 0.625rem; }
}

.sl-live__mobile-bar{display:none}
@media(max-width:900px){.sl-live__mobile-bar{display:flex;gap:8px;padding:6px 12px;border-bottom:1px solid #eef0f3}.sl-live__mobile-bar button{min-height:44px;padding:0 12px;border:1px solid #dbe2ea;border-radius:8px;background:white;color:#475569;font:inherit;font-size:14px}.sl-live:not(.sl-live--tools-open) .sl-live__bar{display:none}}
@media(hover:none) and (pointer:coarse){.sl-live__plus{width:44px;height:44px;background:white;box-shadow:0 2px 10px #0f172a12}.sl-live__insert-item{min-height:44px}.sl-live__tablebar{overflow-x:auto;flex-wrap:nowrap}.sl-live__tablebar button{min-height:44px;white-space:nowrap;flex:none}}
@media(max-width:640px){.sl-live__insert-panel,.sl-live__insert{left:12px!important;right:12px;max-width:calc(100vw - 24px);width:auto!important;max-height:65dvh;overflow:auto}}

</style>
