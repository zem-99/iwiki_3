<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import SlMarkdownView from './SlMarkdownView.vue';
import SlVideoInsertDialog from './SlVideoInsertDialog.vue';
import { INLINE_ALIGNS, readAlignMark, stripAlignMarks } from '../markdown/inline-align-mark';
import { INLINE_FONTS } from '../markdown/inline-font-mark';

const props = defineProps<{
  modelValue?: string;
  /** 文档兜底对齐（pageConfig.align）：left/center/right/justify */
  docAlign?: string;
  /** 文档兜底字体（pageConfig.font）：空＝跟随读者个人偏好 */
  docFont?: string;
  placeholder?: string;
  uploadImage?: (file: File, onProgress?: (percent: number) => void) => Promise<{ url: string; alt?: string }>;
  uploadFile?: (file: File, onProgress?: (percent: number) => void) => Promise<{ url: string; filename: string; name: string; type: string }>;
  /**
   * wikilink 文档建议（FM 规范 §3）：`[[` 触发补全。编辑器保持目录无关——
   * 由宿主提供搜索与「插入文本」（同空间 `[[标题]]` / 跨空间 `[[空间/标题]]`
   * 的形式判断在宿主侧）。缺省不开启。
   */
  searchWikilinks?: (query: string) => Promise<{ label: string; insert: string; hint?: string }[]>;
  /** 预览变换（如 [[…]] → 标准链接的预解析）；缺省原样 */
  previewTransform?: (content: string) => string;
}>();

const emit = defineEmits<{
  'update:modelValue': [v: string];
  'update:docAlign': [value: string];
  'update:docFont': [value: string];
}>();

const source = ref(props.modelValue ?? '');
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);
const panesRef = ref<HTMLElement | null>(null);
const fullscreen = ref(false);
/** 源码栏宽度占比（0.15 ~ 0.85），预览栏为剩余空间 */
const splitRatio = ref(0.5);
const uploading = ref(false);
const uploadError = ref('');
const uploadPercent = ref(0);
const videoDialogOpen = ref(false);
/** 最近一次失败的上传任务，供「重试」按钮使用 */
let failedUploadTask: { file: File; kind: 'image' | 'file' } | null = null;
let applying = false;
const composing = ref(false);
const dirtyDuringComposition = ref(false);
let queuedExternal: string | null = null;

/**
 * 窄屏（≤860px）时改为上下堆叠。
 * 必须由 JS 判定：分栏比例是内联 grid-template-columns，内联样式优先级高于样式表的
 * @media 规则，只靠 CSS 覆盖不了，窄屏会被强行压成左右两栏。
 */
const narrow = ref(false);
let mql: MediaQueryList | null = null;
function onNarrowChange(e: MediaQueryListEvent) {
  narrow.value = e.matches;
}
/** 宽屏按拖拽比例分栏（中间 6px 分隔条）；窄屏单列堆叠，由 CSS 决定行高 */
const panesStyle = computed(() =>
  narrow.value
    ? {}
    : { gridTemplateColumns: `${splitRatio.value}fr 6px ${1 - splitRatio.value}fr` }
);

function toggleFullscreen() {
  fullscreen.value = !fullscreen.value;
}

function onWindowKeydown(e: KeyboardEvent) {
  if (fullscreen.value && e.key === 'Escape') {
    e.preventDefault();
    fullscreen.value = false;
  }
}

/** 初始化分隔比例：优先读取本地记忆，兜底 50/50 */
function initRatio() {
  const saved = localStorage.getItem('iwiki-md-split-ratio');
  const v = saved ? Number(saved) : 0.5;
  splitRatio.value = Number.isFinite(v) && v >= 0.15 && v <= 0.85 ? v : 0.5;
}

/** 拖拽分隔条调整源码/预览栏宽，结束时持久化（与侧边栏拖拽同一模式：Pointer Events） */
function onSplitterDown(e: PointerEvent) {
  e.preventDefault();
  const container = panesRef.value;
  if (!container) return;
  const rect = container.getBoundingClientRect();
  const onMove = (ev: PointerEvent) => {
    const ratio = (ev.clientX - rect.left) / rect.width;
    splitRatio.value = Math.min(0.85, Math.max(0.15, ratio));
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    localStorage.setItem('iwiki-md-split-ratio', String(splitRatio.value));
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';
}

onMounted(() => {
  initRatio();
  window.addEventListener('keydown', onWindowKeydown);
  // textarea 的选区变化：Chrome 会在 document 上派发 selectionchange
  document.addEventListener('selectionchange', updateBubble);
  mql = window.matchMedia('(max-width: 860px)');
  narrow.value = mql.matches;
  mql.addEventListener('change', onNarrowChange);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown);
  document.removeEventListener('selectionchange', updateBubble);
  mql?.removeEventListener('change', onNarrowChange);
});

/**
 * 把「旧文本中的下标」映射到「新文本中的下标」（按公共前缀/后缀求最小变更区间）。
 * 用于外部（协同）更新正文时尽量保持本地光标/选区不跳变。
 */
function mapIndex(prev: string, next: string, index: number): number {
  if (prev === next) return index;
  let start = 0;
  const minLen = Math.min(prev.length, next.length);
  while (start < minLen && prev[start] === next[start]) start += 1;
  let endPrev = prev.length;
  let endNext = next.length;
  while (endPrev > start && endNext > start && prev[endPrev - 1] === next[endNext - 1]) {
    endPrev -= 1;
    endNext -= 1;
  }
  if (index <= start) return index;
  if (index >= endPrev) return index + (endNext - endPrev);
  return start + Math.min(index - start, endNext - start);
}

watch(
  () => props.modelValue,
  (v) => {
    if (applying) return;
    if ((v ?? '') === source.value) return;
    const next = v ?? '';
    if (composing.value) {
      queuedExternal = next;
      return;
    }
    const el = textareaRef.value;
    const focused = Boolean(el) && document.activeElement === el;
    const selStart = el?.selectionStart ?? 0;
    const selEnd = el?.selectionEnd ?? 0;
    const prev = source.value;
    source.value = next;
    // 协同场景：远端更新写入时，按最小变更映射本地选区，避免光标被甩到末尾
    if (focused && el) {
      const s = mapIndex(prev, next, selStart);
      const e = mapIndex(prev, next, selEnd);
      void nextTick(() => {
        el.setSelectionRange(s, e);
      });
    }
  }
);

function emitCommitted() {
  applying = true;
  dirtyDuringComposition.value = false;
  emit('update:modelValue', source.value);
  void nextTick(() => {
    applying = false;
  });
}

function onCompositionStart() {
  composing.value = true;
  dirtyDuringComposition.value = false;
  queuedExternal = null;
}

function onCompositionEnd() {
  composing.value = false;
  void nextTick(() => {
    if (dirtyDuringComposition.value) emitCommitted();
    const queued = queuedExternal;
    queuedExternal = null;
    if (queued !== null && queued !== source.value) {
      source.value = queued;
    }
  });
}

function onInput() {
  if (composing.value) {
    dirtyDuringComposition.value = true;
    return;
  }
  emitCommitted();
  updateWikilinkSuggest();
}

const preview = computed(() =>
  props.previewTransform ? props.previewTransform(source.value) : source.value
);

/* ---------- wikilink 补全（FM 规范 §3）：[[ 触发，↑↓ 选，Enter/Tab 插入 ---------- */

type WikilinkSuggestItem = { label: string; insert: string; hint?: string };
const wlOpen = ref(false);
const wlItems = ref<WikilinkSuggestItem[]>([]);
const wlActive = ref(0);
const wlStyle = ref<{ top: string; left: string }>({ top: '0px', left: '0px' });
/** 未闭合 `[[` 的起点（指向第一个 `[`）；插入时替换 [from, caret) */
let wlFrom = -1;
let wlQuery = ' ';
let wlSeq = 0;
let wlDebounce: ReturnType<typeof setTimeout> | null = null;

/** 光标前是未闭合的 `[[query`（不含 ]、|、换行）即触发；`![[` 嵌入与代码上下文不触发 */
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

function updateWikilinkSuggest() {
  const el = textareaRef.value;
  if (!el || !props.searchWikilinks || document.activeElement !== el || composing.value) {
    closeWikilinkSuggest();
    return;
  }
  // source 与 DOM 短暂不同步（程序性赋值后、v-model 回写前）时，DOM 光标位与新文本
  // 错位，检测会误开面板——跳过本轮，等同步后的 input/keyup 事件再判
  if (el.value !== source.value) return;
  const caret = el.selectionStart;
  if (caret !== el.selectionEnd) {
    closeWikilinkSuggest();
    return;
  }
  const before = source.value.slice(0, caret);
  const m = WIKILINK_PREFIX_RE.exec(before);
  // 前缀 ! 表示 ![[ 嵌入语法，不属于 wikilink
  if (!m || m.index === 0 || before[m.index - 1] === '!') {
    closeWikilinkSuggest();
    return;
  }
  wlFrom = m.index;
  const query = m[1] ?? '';
  if (query === wlQuery && wlOpen.value) return;
  if (wlInCodeContext(before)) {
    closeWikilinkSuggest();
    return;
  }
  wlQuery = query;
  wlOpen.value = true;
  wlActive.value = 0;
  wlPositionPanel(el, caret);
  if (wlDebounce) clearTimeout(wlDebounce);
  const seq = ++wlSeq;
  wlDebounce = setTimeout(() => {
    wlDebounce = null;
    props
      .searchWikilinks!(query)
      .then((items) => {
        if (seq !== wlSeq || !wlOpen.value) return; // 竞态守卫
        wlItems.value = items.slice(0, 8);
        if (!items.length) closeWikilinkSuggest();
      })
      .catch(() => {});
  }, 150);
}

/** 触发点是否在代码上下文（行内代码奇数反引号 / 代码围栏内） */
function wlInCodeContext(before: string): boolean {
  const lineStart = before.lastIndexOf('\n', wlFrom - 1) + 1;
  const ticks = (before.slice(lineStart, wlFrom).match(/`/g) ?? []).length;
  if (ticks % 2 === 1) return true;
  let fence = false;
  for (const line of before.slice(0, lineStart).split('\n')) {
    if (/^\s{0,3}(```|~~~)/.test(line)) fence = !fence;
  }
  return fence;
}

/** 镜像 div 测光标像素位（textarea 取不到）：同样式复制 → 文本截到光标 → 标记 span 偏移 */
function wlPositionPanel(el: HTMLTextAreaElement, caret: number) {
  const styles = window.getComputedStyle(el);
  const mirror = document.createElement('div');
  for (const p of [
    'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
    'paddingLeft', 'paddingTop', 'borderLeftWidth', 'borderTopWidth', 'boxSizing', 'width',
  ] as const) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (mirror.style as any)[p] = styles[p];
  }
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.wordWrap = 'break-word';
  mirror.style.overflow = 'hidden';
  mirror.style.height = 'auto';
  mirror.textContent = source.value.slice(0, caret);
  const marker = document.createElement('span');
  marker.textContent = '\u200b';
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  const top = marker.offsetTop - el.scrollTop;
  const left = marker.offsetLeft - el.scrollLeft;
  document.body.removeChild(mirror);
  // 锚在光标行下一行；左右与可视区钳制，避免贴边溢出
  wlStyle.value = {
    top: `${Math.max(4, Math.min(top + 22, el.clientHeight - 12))}px`,
    left: `${Math.max(8, Math.min(left, Math.max(8, el.clientWidth - 300)))}px`,
  };
}

function commitWikilink(item: WikilinkSuggestItem) {
  const el = textareaRef.value;
  if (!el || wlFrom < 0) {
    closeWikilinkSuggest();
    return;
  }
  const caret = el.selectionStart;
  let after = source.value.slice(caret);
  if (after.startsWith(']]')) after = after.slice(2); // 吞掉已键入的闭合括号
  source.value = source.value.slice(0, wlFrom) + item.insert + after;
  const newCaret = wlFrom + item.insert.length;
  closeWikilinkSuggest();
  // onInput 必须等 textarea DOM 与 source 同步后再发：此刻同步触发会用旧 DOM 的
  // 光标位 + 新 source 值做检测，[[ 恰好又匹配 → 面板刚关又开（实测抓到）
  void nextTick(() => {
    el.focus();
    el.setSelectionRange(newCaret, newCaret);
    onInput();
  });
}

function insertAtCursor(snippet: string, selectInside = false) {
  const el = textareaRef.value;
  if (!el) {
    source.value += snippet;
    onInput();
    return;
  }
  const start = el.selectionStart;
  const end = el.selectionEnd;
  const before = source.value.slice(0, start);
  const after = source.value.slice(end);
  source.value = before + snippet + after;
  onInput();
  void nextTick(() => {
    el.focus();
    if (selectInside) {
      const open = snippet.indexOf('\n') + 1;
      const close = snippet.lastIndexOf('\n');
      el.setSelectionRange(start + open, start + Math.max(open, close));
    } else {
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    }
  });
}

function openVideoDialog() {
  textareaRef.value?.focus();
  videoDialogOpen.value = true;
}

function insertVideo(videoID: number) {
  textareaRef.value?.focus();
  insertAtCursor(`\n\n{{video:${videoID}}}\n\n`);
}

function onVideoDialogOpenChanged(value: boolean) {
  videoDialogOpen.value = value;
}

function wrapSelection(prefix: string, suffix = prefix) {
  const el = textareaRef.value;
  if (!el) return;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  const selected = source.value.slice(start, end) || '文本';
  const snippet = `${prefix}${selected}${suffix}`;
  const before = source.value.slice(0, start);
  const after = source.value.slice(end);
  source.value = before + snippet + after;
  onInput();
  void nextTick(() => {
    el.focus();
    el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
  });
}

/** 插入行首标题标记：与富文本模式的「标题」按钮/快捷键语义对齐 */
function heading(level: number) {
  insertAtCursor(`${'#'.repeat(level)} `);
}

/** 清除行首标题标记（正文）：Ctrl/Cmd+Alt+0 */
function clearHeading() {
  const el = textareaRef.value;
  if (!el) return;
  const start = el.selectionStart;
  const lineStart = source.value.lastIndexOf('\n', start - 1) + 1;
  const m = source.value.slice(lineStart).match(/^(#{1,6})\s+/);
  if (!m) return;
  const cut = m[0].length;
  source.value = source.value.slice(0, lineStart) + source.value.slice(lineStart + cut);
  el.setSelectionRange(Math.max(lineStart, start - cut), Math.max(lineStart, el.selectionEnd - cut));
  onInput();
}

/**
 * 对齐：选中文字 → 用行内语法 %%align:<档位> 文字%% 包裹（与编辑器/阅读端共用）；
 * 没有选区 → 改全文兜底对齐（pageConfig.align）。
 *
 * 写入前先剥掉选区里已有的对齐标记：包裹式语法不能嵌套，反复调整会留下
 * `align:right …%%%%` 之类的残骸；剥完再包，源码里永远只有一层。
 * 目标档位与文档兜底一致（都是 left）时干脆不写标记，源码里不留任何语法。
 */
function onAlignSelect(align: string) {
  const el = textareaRef.value;
  if (!el) return;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  if (start === end) {
    emit('update:docAlign', align);
    return;
  }
  const base = props.docAlign || 'left';
  const raw = source.value.slice(start, end);
  const text = stripAlignMarks(raw);
  const next = align === base ? text : `%%align:${align} ${text}%%`;
  if (next === raw) return;
  source.value = source.value.slice(0, start) + next + source.value.slice(end);
  onInput();
  void nextTick(() => {
    el.focus();
    el.setSelectionRange(start, start + next.length);
  });
}

/**
 * 字体：与对齐同一套「有选中改选中、没选中改全文兜底」。
 *
 * 选区用 %%font:<档位> …%% 包一层（与阅读端渲染、块编辑器序列化共用同一语法），
 * 写入前先把选区里已有的字体标记剥掉——包裹式语法不能嵌套，
 * 反复换字体会留下 `font:kai …%%%%` 的残骸。
 * 目标档位与文档兜底一致时不写标记，源码里不留多余语法。
 */
function stripFontMarks(text: string): string {
  if (!text || !text.includes('%%font:')) return text;
  let out = text;
  for (let round = 0; round < 10; round += 1) {
    const start = out.indexOf('%%font:');
    if (start < 0) break;
    const head = out.slice(start);
    const m = /^%%font:[a-zA-Z][a-zA-Z0-9]*\s?/.exec(head);
    if (!m) break;
    const close = out.lastIndexOf('%%');
    if (close <= start) {
      out = out.slice(0, start) + out.slice(start + m[0].length);
      continue;
    }
    const inner = out.slice(start + m[0].length, close);
    out = out.slice(0, start) + inner + out.slice(close + 2);
  }
  return out;
}

function readFontMark(text: string): string {
  const m = /%%font:([a-zA-Z][a-zA-Z0-9]*)\s?/.exec(text ?? '');
  return m ? m[1]! : '';
}

function onFontSelect(font: string) {
  const el = textareaRef.value;
  if (!el) return;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  if (start === end) {
    emit('update:docFont', font);
    return;
  }
  const base = props.docFont || '';
  const raw = source.value.slice(start, end);
  const text = stripFontMarks(raw);
  const next = font === base || !font ? text : `%%font:${font} ${text}%%`;
  if (next === raw) return;
  source.value = source.value.slice(0, start) + next + source.value.slice(end);
  onInput();
  void nextTick(() => {
    el.focus();
    el.setSelectionRange(start, start + next.length);
  });
}

/**
 * 选区浮动气泡：textarea 没有选区矩形，按「选区起始行 × 行高」定位到该行上方，
 * 滚动时同步重算（top 已扣掉 scrollTop）。
 */
const bubbleVisible = ref(false);
const bubbleStyle = ref<Record<string, string>>({});
/** 选区里当前的对齐档位（供气泡/工具栏回显），无选区或没有标记时为空 */
const currentAlign = ref('');
const activeAlign = computed(() => currentAlign.value || props.docAlign || 'left');
/** 选区里的字体（供下拉回显）：覆盖档位优先，否则回显文档兜底字体 */
const currentFont = ref('');
const activeFont = computed(() => currentFont.value || props.docFont || '');

/** 光标活动统一口：选区气泡 + wikilink 补全（keyup / pointerup / scroll 各自挂接） */
function onCaretActivity() {
  updateBubble();
  updateWikilinkSuggest();
}

function updateBubble() {
  const el = textareaRef.value;
  if (!el || document.activeElement !== el) {
    bubbleVisible.value = false;
    currentAlign.value = '';
    currentFont.value = '';
    return;
  }
  const start = el.selectionStart;
  const end = el.selectionEnd;
  currentAlign.value = start === end ? '' : readAlignMark(source.value.slice(start, end));
  currentFont.value = start === end ? '' : readFontMark(source.value.slice(start, end));
  if (start === end) {
    bubbleVisible.value = false;
    return;
  }
  const styles = window.getComputedStyle(el);
  const lineHeight = parseFloat(styles.lineHeight) || 20;
  const paddingTop = parseFloat(styles.paddingTop) || 0;
  const lineIndex = source.value.slice(0, start).split('\n').length - 1;
  const top = paddingTop + lineIndex * lineHeight - el.scrollTop - 42;
  bubbleStyle.value = { top: `${Math.max(0, top)}px` };
  bubbleVisible.value = true;
}

/** 图片上传成功后插入 Markdown 图片语法 */
async function uploadImages(files: File[]) {
  if (!props.uploadImage || !files.length) return;
  uploadError.value = '';
  uploadPercent.value = 0;
  failedUploadTask = null;
  uploading.value = true;
  try {
    // 每张图独立处理失败：单个失败不中断后续文件
    for (const file of files) {
      await uploadOne(file, 'image');
    }
  } finally {
    uploading.value = false;
  }
}

/** 文件上传成功后插入 Markdown 链接 */
async function uploadOtherFiles(files: File[]) {
  if (!props.uploadFile || !files.length) return;
  uploadError.value = '';
  uploadPercent.value = 0;
  failedUploadTask = null;
  uploading.value = true;
  try {
    for (const file of files) {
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
      // alt 兜底用文件名时必须清洗 Markdown 特殊字符，否则 ]/() 会破坏图片语法
      const alt =
        res.alt ||
        file.name
          .replace(/[\[\]\(\)\n\r]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      insertAtCursor(`![${alt}](${res.url})`);
    } else {
      if (!props.uploadFile) return;
      const res = await props.uploadFile(file, (p) => {
        uploadPercent.value = p;
      });
      uploadPercent.value = 100;
      insertAtCursor(`[${res.name}](${res.url})`);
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

/** 拖拽文件到编辑器区域上传（图片/其他文件串行处理，避免并发覆盖进度与错误状态） */
function onDrop(e: DragEvent) {
  const files = e.dataTransfer?.files;
  if (!files?.length) return;
  if (!props.uploadImage && !props.uploadFile) return;
  const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'));
  const others = Array.from(files).filter((f) => !f.type.startsWith('image/'));
  void (async () => {
    await uploadImages(imgs);
    await uploadOtherFiles(others);
  })();
}

function onFilePicked(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.files?.length) return;
  const imgs = Array.from(input.files).filter((f) => f.type.startsWith('image/'));
  const others = Array.from(input.files).filter((f) => !f.type.startsWith('image/'));
  void (async () => {
    await uploadImages(imgs);
    await uploadOtherFiles(others);
  })();
  input.value = '';
}

/** 粘贴图片：与富文本模式一致，拦截剪贴板图片走上传 */
function onPaste(e: ClipboardEvent) {
  if (!props.uploadImage) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  const images: File[] = [];
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const f = item.getAsFile();
      if (f) images.push(f);
    }
  }
  if (images.length) {
    e.preventDefault();
    void uploadImages(images);
  }
}

function onKeydown(e: KeyboardEvent) {
  // wikilink 补全面板打开时优先接管导航键（↑↓ 选择、Enter/Tab 插入、Esc 关闭）
  if (wlOpen.value && wlItems.value.length) {
    const mod2 = e.ctrlKey || e.metaKey;
    if (e.key === 'ArrowDown' || (e.key === 'Tab' && !mod2 && !e.altKey && !e.shiftKey)) {
      e.preventDefault();
      wlActive.value = (wlActive.value + 1) % wlItems.value.length;
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      wlActive.value = (wlActive.value - 1 + wlItems.value.length) % wlItems.value.length;
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !mod2 && !e.altKey) {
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

  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === 'b') {
    e.preventDefault();
    wrapSelection('**');
  } else if (mod && e.key === 'i') {
    e.preventDefault();
    wrapSelection('*');
  } else if (mod && e.key === 'e') {
    e.preventDefault();
    wrapSelection('`');
  } else if (mod && e.altKey && /^[0-6]$/.test(e.key)) {
    // 标题：Ctrl/Cmd+Alt+0-6（0 为正文），与富文本模式对齐
    e.preventDefault();
    if (e.key === '0') clearHeading();
    else heading(Number(e.key));
  } else if (mod && e.shiftKey && (e.key === 'k' || e.key === 'K')) {
    // 代码块：Ctrl/Cmd+Shift+K，与富文本模式对齐
    e.preventDefault();
    insertAtCursor('```\n\n```\n', true);
  } else if (e.key === 'Tab' && !mod && !e.altKey && !e.shiftKey) {
    // 行首缩进：textarea 默认 Tab 会跳焦，改为插入两空格
    e.preventDefault();
    insertAtCursor('  ');
  }
}

/** 供外部（实时协同时的光标定位）读取源码 textarea 元素 */
defineExpose({
  getTextarea: () => textareaRef.value,
  focus: () => textareaRef.value?.focus(),
});
</script>

<template>
  <div class="sl-md-split" :class="{ 'sl-md-split--fullscreen': fullscreen }" @dragover.prevent @drop.prevent="onDrop">
    <div class="sl-md-split__toolbar">
      <button type="button" class="sl-md-split__btn" title="标题1 · Ctrl+Alt+1" @click="heading(1)">H1</button>
      <button type="button" class="sl-md-split__btn" title="标题2 · Ctrl+Alt+2" @click="heading(2)">H2</button>
      <button type="button" class="sl-md-split__btn" title="标题3 · Ctrl+Alt+3" @click="heading(3)">H3</button>
      <button type="button" class="sl-md-split__btn" title="标题4 · Ctrl+Alt+4" @click="heading(4)">H4</button>
      <button type="button" class="sl-md-split__btn" title="标题5 · Ctrl+Alt+5" @click="heading(5)">H5</button>
      <button type="button" class="sl-md-split__btn" title="标题6 · Ctrl+Alt+6" @click="heading(6)">H6</button>
      <button type="button" class="sl-md-split__btn" title="正文 · Ctrl+Alt+0" @click="clearHeading">正文</button>
      <button type="button" class="sl-md-split__btn" title="加粗 · Ctrl+B" @click="wrapSelection('**')">B</button>
      <button type="button" class="sl-md-split__btn" title="斜体 · Ctrl+I" @click="wrapSelection('*')">I</button>
      <button type="button" class="sl-md-split__btn" title="行内代码 · Ctrl+E" @click="wrapSelection('`')">``</button>
      <!-- 字体：有选中改选中（%%font: 语法），无选中改全文兜底 -->
      <select
        class="sl-md-split__select"
        :value="activeFont"
        aria-label="文档字体"
        title="字体：有选中改选中，无选中改全文（兜底）"
        @change="onFontSelect(($event.target as HTMLSelectElement).value)"
      >
        <option value="">字体</option>
        <option v-for="f in INLINE_FONTS" :key="f.value" :value="f.value">{{ f.label }}</option>
      </select>
      <!-- 对齐：有选中改选中（%%align: 语法），无选中改全文兜底 -->
      <span class="sl-md-split__aligns" role="group" aria-label="对齐方式">
        <button
          v-for="a in INLINE_ALIGNS"
          :key="a.value"
          type="button"
          class="sl-md-split__btn sl-md-split__btn--align"
          :class="{ 'sl-md-split__btn--on': activeAlign === a.value }"
          :title="`${a.label}：有选中改选中，无选中改全文`"
          :aria-label="a.label"
          @click="onAlignSelect(a.value)"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
            <path :d="a.icon" />
          </svg>
        </button>
      </span>
      <button
        type="button"
        class="sl-md-split__btn"
        title="代码块 · Ctrl+Shift+K"
        @click="insertAtCursor('```\n\n```\n', true)"
      >
        代码
      </button>
      <button type="button" class="sl-md-split__btn" title="引用" @click="insertAtCursor('> ')">引用</button>
      <button type="button" class="sl-md-split__btn" title="无序列表" @click="insertAtCursor('- ')">列表</button>
      <button type="button" class="sl-md-split__btn" title="有序列表" @click="insertAtCursor('1. ')">编号</button>
      <button
        type="button"
        class="sl-md-split__btn"
        title="流程图"
        @click="insertAtCursor('```mermaid\nflowchart TD\n  A[开始] --> B[结束]\n```\n', true)"
      >
        流程图
      </button>
      <button
        type="button"
        class="sl-md-split__btn"
        title="表格"
        @click="insertAtCursor('| 列1 | 列2 |\n| --- | --- |\n|  |  |\n')"
      >
        表格
      </button>
      <button type="button" class="sl-md-split__btn" title="插入集市视频" @click="openVideoDialog">视频</button>
      <button
        v-if="uploadImage"
        type="button"
        class="sl-md-split__btn"
        title="插图"
        :disabled="uploading"
        @click="fileInputRef?.click()"
      >
        {{ uploading ? '上传中…' : '插图' }}
      </button>
      <button
        v-if="uploadFile"
        type="button"
        class="sl-md-split__btn"
        title="附件"
        :disabled="uploading"
        @click="fileInputRef?.click()"
      >
        附件
      </button>
      <span class="sl-md-split__hint">左侧写 Markdown，右侧实时预览</span>
      <button
        type="button"
        class="sl-md-split__btn sl-md-split__btn--fullscreen"
        :title="fullscreen ? '退出全屏 · Esc' : '全屏编辑'"
        @click="toggleFullscreen"
      >
        <svg v-if="!fullscreen" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>
        </svg>
        <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>
        </svg>
      </button>
    </div>
    <p v-if="uploading" class="sl-md-split__uploading" role="progressbar" aria-live="polite" :aria-valuenow="uploadPercent" aria-valuemin="0" aria-valuemax="100">
      <span class="sl-md-split__upload-bar"><i :style="{ width: uploadPercent + '%' }"></i></span>
      <span class="sl-md-split__upload-pct">{{ uploadPercent }}%</span>
    </p>
    <p v-if="uploadError" class="sl-md-split__error">
      {{ uploadError }}
      <button v-if="failedUploadTask" type="button" class="sl-md-split__retry" @click="retryFailedUpload">重试</button>
    </p>
    <input ref="fileInputRef" type="file" multiple class="sl-md-split__file" @change="onFilePicked" />
    <div class="sl-md-split__panes" ref="panesRef" :style="panesStyle">
      <div class="sl-md-split__pane sl-md-split__pane--src">
        <textarea
          ref="textareaRef"
          v-model="source"
          class="sl-md-split__textarea"
          :placeholder="placeholder || '输入 Markdown…'"
          spellcheck="false"
          @input="onInput"
          @compositionstart="onCompositionStart"
          @compositionend="onCompositionEnd"
          @keydown="onKeydown"
          @keyup="onCaretActivity"
          @pointerup="onCaretActivity"
          @scroll.passive="onCaretActivity"
          @blur="closeWikilinkSuggest"
          @paste="onPaste"
        />
        <!-- wikilink 补全面板：@mousedown.prevent 保住 textarea 焦点（与选区气泡同法） -->
        <div
          v-if="wlOpen && wlItems.length"
          class="sl-md-split__wl-suggest"
          :style="wlStyle"
          role="listbox"
          aria-label="链接文档建议"
          @mousedown.prevent
        >
          <button
            v-for="(it, i) in wlItems"
            :key="it.insert + ':' + i"
            type="button"
            class="sl-md-split__wl-item"
            :class="{ 'is-active': i === wlActive }"
            role="option"
            :aria-selected="i === wlActive"
            @mouseenter="wlActive = i"
            @click="commitWikilink(it)"
          >
            <span class="sl-md-split__wl-label">{{ it.label }}</span>
            <span v-if="it.hint" class="sl-md-split__wl-hint">{{ it.hint }}</span>
          </button>
        </div>
        <!-- 选区浮动气泡：textarea 取不到选区矩形，按选区所在行定位到该行上方 -->
        <div
          v-if="bubbleVisible"
          class="sl-md-split__bubble"
          :style="bubbleStyle"
          role="toolbar"
          aria-label="选中文字格式"
          @mousedown.prevent
        >
          <button type="button" class="sl-md-split__bubble-btn sl-md-split__bubble-btn--bold" title="加粗 · Ctrl+B" @click="wrapSelection('**')">B</button>
          <button type="button" class="sl-md-split__bubble-btn sl-md-split__bubble-btn--italic" title="斜体 · Ctrl+I" @click="wrapSelection('*')">I</button>
          <button type="button" class="sl-md-split__bubble-btn" title="行内代码 · Ctrl+E" @click="wrapSelection('`')">``</button>
          <span class="sl-md-split__bubble-sep" aria-hidden="true" />
          <button
            v-for="a in INLINE_ALIGNS"
            :key="a.value"
            type="button"
            class="sl-md-split__bubble-btn"
            :title="`${a.label}（选中文字）`"
            :aria-label="a.label"
            :class="{ 'sl-md-split__bubble-btn--on': (currentAlign || activeAlign) === a.value }"
            @click="onAlignSelect(a.value)"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
              <path :d="a.icon" />
            </svg>
          </button>
        </div>
      </div>
      <div
        class="sl-md-split__splitter"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整源码/预览宽度"
        @pointerdown="onSplitterDown"
      ></div>
      <div class="sl-md-split__pane sl-md-split__pane--preview" :data-doc-align="docAlign || undefined">
        <SlMarkdownView :content="preview" />
      </div>
    </div>
    <SlVideoInsertDialog
      :model-value="videoDialogOpen"
      @update:model-value="onVideoDialogOpenChanged"
      @insert="insertVideo"
    />
  </div>
</template>

<style scoped>
.sl-md-split {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  min-height: 28rem;
  height: 100%;
  border: 1px solid var(--sl-border-subtle, #e8eef5);
  border-radius: 0.75rem;
  overflow: hidden;
  background: #fff;
}
/* 字体下拉：与工具栏按钮同高同字重，不抢视线 */
.sl-md-split__select {
  height: 26px;
  padding: 0 0.3rem;
  border: 1px solid var(--sl-border, #e6e8ee);
  border-radius: 6px;
  background: var(--sl-bg-surface, #fff);
  color: var(--sl-text-secondary, #52627a);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}
.sl-md-split__select:hover {
  border-color: color-mix(in srgb, var(--sl-primary, #3370ff) 40%, transparent);
  color: var(--sl-primary, #3370ff);
}
.sl-md-split__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  padding: 0.35rem 0.25rem;
  border-bottom: 1px solid var(--iwiki-border-subtle, #eef0f3);
  background: #fff;
}
.sl-md-split__btn {
  appearance: none;
  height: 28px;
  display: inline-flex;
  align-items: center;
  border: none;
  background: transparent;
  color: #334155;
  font-size: 13px;
  font-weight: 600;
  padding: 0 8px;
  border-radius: 4px;
  cursor: pointer;
  line-height: 1.4;
}
.sl-md-split__btn:hover { background: var(--iwiki-muted, #f2f3f5); }
/* 对齐按钮组（图标按钮） */
.sl-md-split__aligns { display: inline-flex; align-items: center; gap: 1px; margin-left: 4px; }
.sl-md-split__btn--align { min-width: 28px; display: inline-flex; align-items: center; justify-content: center; padding: 0 5px; }
.sl-md-split__btn--on { background: var(--iwiki-primary-soft, #eef4ff); color: var(--iwiki-primary, #1d4ed8); }
/* 选区浮动气泡（源码栏内，按选区所在行定位） */
.sl-md-split__bubble {
  position: absolute;
  z-index: 5;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 0.2rem 0.25rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px;
  background: var(--iwiki-card, #fff);
  box-shadow: 0 6px 20px rgb(15 23 42 / 16%);
}
/* wikilink 补全面板：光标行下方浮动，与选区气泡同层 */
.sl-md-split__wl-suggest {
  position: absolute;
  z-index: 6;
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
.sl-md-split__wl-item {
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
.sl-md-split__wl-item.is-active {
  background: var(--iwiki-muted, #f2f4f7);
}
.sl-md-split__wl-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sl-md-split__wl-hint {
  flex-shrink: 0;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg, #94a3b8);
}
.sl-md-split__bubble-btn {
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
.sl-md-split__bubble-btn:hover { background: var(--iwiki-muted, #f2f3f5); color: var(--iwiki-fg, #111827); }
.sl-md-split__bubble-btn--bold { font-weight: 600; }
.sl-md-split__bubble-btn--italic { font-style: italic; }
.sl-md-split__bubble-sep { width: 1px; height: 16px; margin: 0 3px; background: var(--iwiki-border-subtle, #e5e7eb); }
.sl-md-split__hint {
  margin-left: auto;
  font-size: 0.72rem;
  color: #94a3b8;
}
.sl-md-split__error {
  margin: 0;
  padding: 0.3rem 0.65rem;
  font-size: 0.75rem;
  color: #dc2626;
  background: #fef2f2;
  border-bottom: 1px solid var(--sl-border-subtle, #eef2f7);
}
.sl-md-split__uploading {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  padding: 0.3rem 0.65rem;
  font-size: 0.75rem;
  color: #475569;
  background: #f8fafc;
  border-bottom: 1px solid var(--sl-border-subtle, #eef2f7);
}
.sl-md-split__upload-bar {
  flex: 1;
  height: 0.3rem;
  max-width: 12rem;
  border-radius: 999px;
  background: #e2e8f0;
  overflow: hidden;
}
.sl-md-split__upload-bar i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: #3b82f6;
  transition: width 0.15s ease;
}
.sl-md-split__upload-pct {
  min-width: 2.6rem;
  font-variant-numeric: tabular-nums;
}
.sl-md-split__retry {
  margin-left: 0.5rem;
  border: 1px solid #fca5a5;
  background: #fff;
  color: #b91c1c;
  font-size: 0.72rem;
  padding: 0.1rem 0.5rem;
  border-radius: 0.35rem;
  cursor: pointer;
}
.sl-md-split__retry:hover {
  background: #fef2f2;
}
.sl-md-split__file {
  display: none;
}
.sl-md-split__panes {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  flex: 1;
  min-height: 0;
  min-width: 0;
}
.sl-md-split__splitter {
  cursor: col-resize;
  background: transparent;
  touch-action: none;
}
.sl-md-split__splitter::before {
  content: '';
  display: block;
  height: 100%;
  width: 1px;
  margin: 0 auto;
  background: var(--sl-border-subtle, #eef2f7);
}
.sl-md-split__splitter:hover,
.sl-md-split__splitter:active {
  background: rgba(59, 130, 246, 0.1);
}
.sl-md-split__splitter:hover::before,
.sl-md-split__splitter:active::before {
  background: #93c5fd;
}
.sl-md-split__pane {
  min-height: 24rem;
  min-width: 0;
  overflow: auto;
}
.sl-md-split__pane--src {
  border-right: 1px solid var(--sl-border-subtle, #eef2f7);
  background: #fcfdff;
  /* 选区气泡的定位基准 */
  position: relative;
}
.sl-md-split__pane--preview {
  padding: 1rem 1.15rem;
  background: #fff;
}
.sl-md-split__textarea {
  width: 100%;
  height: 100%;
  min-height: 24rem;
  border: 0;
  resize: none;
  padding: 1rem 1.1rem;
  font-family: var(--sl-font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  font-size: 0.875rem;
  line-height: 1.65;
  color: #0f172a;
  background: transparent;
  outline: none;
}
.sl-md-split__btn--fullscreen {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.25rem 0.4rem;
}
.sl-md-split--fullscreen {
  position: fixed;
  inset: 0;
  z-index: 9999;
  border-radius: 0;
  border: 0;
  background: #fff;
}
.sl-md-split--fullscreen .sl-md-split__panes {
  flex: 1;
  min-height: 0;
}
@media (max-width: 860px) {
  .sl-md-split__panes {
    grid-template-columns: minmax(0, 1fr);
  }
  /* 单列堆叠时不需要竖向分隔条（宽屏才由 JS 注入内联分栏比例） */
  .sl-md-split__splitter {
    display: none;
  }
  .sl-md-split__pane--src {
    border-right: 0;
    border-bottom: 1px solid var(--sl-border-subtle, #eef2f7);
  }
  .sl-md-split__hint {
    display: none;
  }
}
</style>
