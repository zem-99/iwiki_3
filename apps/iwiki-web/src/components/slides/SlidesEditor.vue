<script setup lang="ts">
/**
 * 演示文稿（PPT）编辑器：复刻 WPS 的基础操作。
 *
 * 布局：上方标签式工具栏（开始 / 插入 / 设计 / 放映 / 切换），左侧幻灯片缩略图栏，
 * 右侧画布（可直接选中、拖动、缩放、双击编辑文字），右下角放映。
 *
 * 数据：状态层是 Yjs（见 useSlidesDoc）——普通文档用本地 Y.Doc、
 * 协同文档换成协同房间的 Y.Doc，编辑动作同一套代码，因此多人协作天然可用。
 */
import { SlActionSheet, useIsTouch } from '@sse/ui';
const isTouch = useIsTouch();
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type * as Y from 'yjs';
import type { SlideAlign, SlideElement, SlidesConfig, SlideSize, SlideTransitionType } from '@/types/slides';
import { newElementId, parseSlidesConfig, slidesToMarkdown, SLIDE_BASE_SIZE } from '@/types/slides';
import { SLIDE_FONT_SIZES, SLIDE_HIGHLIGHTS, SLIDE_ALIGNS, SLIDE_SHAPES, normalizeColor } from './constants';
import { SLIDE_LAYOUTS } from './layouts';
import { SLIDE_TEMPLATES, type SlideTemplate } from './templates';
import { SLIDE_TRANSITIONS, SLIDE_TRANSITION_CSS, transitionStyle } from './transitions';
import { useSlidesDoc } from './useSlidesDoc';
import SlideCanvas from './SlideCanvas.vue';
import SlidePresenter from './SlidePresenter.vue';

const props = withDefaults(
  defineProps<{
    /** 整个 pageConfig（含 slides 字段） */
    modelValue?: Record<string, unknown>;
    /** 协同文档（首次 sync 完成后才有值）；为空则走本地 Y.Doc */
    collabDoc?: Y.Doc | null;
    /** 本端是否负责给空房间播种初始内容 */
    collabCanSeed?: boolean;
    /** 页面标题（协同文档的 meta 标题，工具栏左侧展示） */
    pageTitle?: string;
    uploadImage?: (file: File, onProgress?: (percent: number) => void) => Promise<{ url: string; alt?: string }>;
  }>(),
  { modelValue: () => ({}), collabDoc: null, collabCanSeed: false }
);

const emit = defineEmits<{
  'update:modelValue': [value: Record<string, unknown>];
  'update:content': [value: string];
  /** 文档标题改由首页标题决定：把首页第一个文本框的文字抛给父级同步 */
  'title-change': [value: string];
  /** 当前选中的幻灯片页 id（页面级评论按页归属，父级据此切换评论栏） */
  'slide-change': [slideId: string];
}>();

/* ---------------- 状态层：本地 / 协同统一的 Yjs ---------------- */
let saveTimer: ReturnType<typeof setTimeout> | null = null;
function flushSave(cfg: SlidesConfig) {
  emit('update:modelValue', { ...props.modelValue, slides: cfg });
  emit('update:content', slidesToMarkdown(cfg));
}

const docs = useSlidesDoc({
  getSharedDoc: () => props.collabDoc ?? null,
  canSeed: () => props.collabCanSeed,
  initial: () => parseSlidesConfig(props.modelValue.slides as Record<string, unknown> | undefined),
  onChange: (cfg) => {
    // 变更频繁（拖动元素每帧一次）：防抖后统一抛给父级保存
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      flushSave(cfg);
    }, 300);
  },
});

const config = docs.config;
const slides = computed(() => config.value.slides);
const size = computed(() => config.value.size);
const base = computed(() => SLIDE_BASE_SIZE[size.value]);

const current = ref(0);
const selectedId = ref<string | null>(null);
/** 画布实例：选区级样式（荧光笔/颜色/对齐）需要它的 DOM 能力 */
const canvasRef = ref<InstanceType<typeof SlideCanvas> | null>(null);

/** 高度实测：扣掉编辑器顶部到视口底部的距离，保证一屏内完整看到画布 */
const rootRef = ref<HTMLElement | null>(null);
const editorMinHeight = ref('');
function measureHeight() {
  const el = rootRef.value;
  if (!el) return;
  const top = el.getBoundingClientRect().top;
  editorMinHeight.value = `${Math.max(460, Math.round(window.innerHeight - top - 8))}px`;
}

/* 缩略图栏交互：拖动排序 / 页间插入 / 右键菜单 */
const dragIndex = ref<number | null>(null);
const dropIndex = ref<number | null>(null);
const thumbMenu = ref<{ index: number; x: number; y: number } | null>(null);

function onThumbDragStart(index: number, event: DragEvent) {
  dragIndex.value = index;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index));
  }
}
function onThumbDragOver(index: number, event: DragEvent) {
  if (dragIndex.value == null) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  dropIndex.value = index;
}
function onThumbDrop(index: number) {
  const from = dragIndex.value;
  dragIndex.value = null;
  dropIndex.value = null;
  if (from == null || from === index) return;
  docs.moveSlide(from, index);
  current.value = index;
}
function onThumbDragEnd() {
  dragIndex.value = null;
  dropIndex.value = null;
}

function openThumbMenu(index: number, event: MouseEvent) {
  event.preventDefault();
  thumbMenu.value = { index, x: Math.max(8, Math.min(event.clientX, window.innerWidth - 220)), y: Math.max(8, Math.min(event.clientY, window.innerHeight - 260)) };
}
function closeThumbMenu() {
  thumbMenu.value = null;
}
function menuDuplicate() {
  const item = thumbMenu.value;
  closeThumbMenu();
  if (!item) return;
  const target = slides.value[item.index];
  if (target) docs.duplicateSlide(target.id);
}
function menuDelete() {
  const item = thumbMenu.value;
  closeThumbMenu();
  if (!item) return;
  removeSlidePage(item.index);
}
function menuInsert() {
  const item = thumbMenu.value;
  closeThumbMenu();
  if (!item) return;
  docs.addSlide('titleContent', item.index);
  void nextTick(() => {
    current.value = item.index;
    selectedId.value = null;
  });
}
const slide = computed(() => slides.value[current.value] ?? slides.value[0] ?? null);
const selected = computed(() => slide.value?.elements.find((el) => el.id === selectedId.value) ?? null);

/* ---------------- 工具栏面板 ---------------- */
type TabKey = 'home' | 'insert' | 'design' | 'play' | 'transition';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'home', label: '开始' },
  { key: 'insert', label: '插入' },
  { key: 'design', label: '设计' },
  { key: 'play', label: '放映' },
  { key: 'transition', label: '切换' },
];
const tab = ref<TabKey>('home');
const layoutPanel = ref(false);
const shapePanel = ref(false);

/** 形状合并到一个入口：选完即插入并收起面板 */
function pickShape(shape: 'rect' | 'ellipse' | 'triangle') {
  shapePanel.value = false;
  insertShape(shape);
}
/** 页间插入：在第 index 页之前插入新页并选中它 */
function insertAt(index: number) {
  docs.addSlide('titleContent', index);
  void nextTick(() => {
    current.value = index;
    selectedId.value = null;
  });
}

/** 默认样式：没有选中对象时改样式，落到「本页全部文本 + 后续新建元素」 */
const defaultStyle = ref({ fontFace: '', fontSize: 18, color: '' });

/** 工具栏回显：优先读选中元素，没有则读本页第一个文本元素 */
const styleState = computed(() => {
  const el = selected.value?.type === 'text' ? selected.value : slide.value?.elements.find((e) => e.type === 'text');
  return {
    fontFace: el?.fontFace ?? defaultStyle.value.fontFace,
    fontSize: el?.fontSize ?? defaultStyle.value.fontSize,
    color: el?.color ?? defaultStyle.value.color,
    align: (el?.align ?? 'left') as SlideAlign,
    bold: Boolean(el?.bold),
    italic: Boolean(el?.italic),
    underline: Boolean(el?.underline),
    strike: Boolean(el?.strike),
    highlight: el?.highlight ?? '',
  };
});

const textElementsOfPage = () => slide.value?.elements.filter((el) => el.type === 'text') ?? [];

/** 应用文字样式：选中文本元素 → 只改它；未选中 → 改本页全部文本元素并记为默认 */
function applyTextStyle(patch: Partial<SlideElement>) {
  const page = slide.value;
  if (!page) return;
  const el = selected.value;
  if (el && el.type === 'text') {
    docs.updateElement(page.id, el.id, patch);
    return;
  }
  for (const item of textElementsOfPage()) docs.updateElement(page.id, item.id, patch);
  if (patch.fontFace !== undefined) defaultStyle.value.fontFace = patch.fontFace;
  if (patch.fontSize !== undefined) defaultStyle.value.fontSize = patch.fontSize;
  if (patch.color !== undefined) defaultStyle.value.color = patch.color;
}

function bumpFontSize(delta: number) {
  const list = SLIDE_FONT_SIZES;
  const now = styleState.value.fontSize;
  let index = list.findIndex((v) => v >= now);
  if (index < 0) index = list.length - 1;
  if (list[index] !== now && delta < 0) index = Math.max(0, index - 1);
  const nextIndex = Math.min(list.length - 1, Math.max(0, index + delta));
  applyTextStyle({ fontSize: list[nextIndex] });
}

/** 光标是否落在某个文本框里且有选区（= 只改选中的那几个字） */
function hasTextSelection(): boolean {
  return Boolean(canvasRef.value?.hasEditingSelection());
}

/**
 * 荧光笔：三层分发
 * - 选中了文字 → 只给这几个字上底色；
 * - 选中整个文本框 → 整框底色（兜底），再点同色取消；
 * - 未选中 → 本页全部文本元素。
 */
function toggleHighlight(value: string) {
  const canvas = canvasRef.value;
  if (hasTextSelection() && canvas) {
    canvas.applyInlineStyle('hiliteColor', value);
    return;
  }
  const same = normalizeColor(styleState.value.highlight) === normalizeColor(value);
  const next = same ? '' : value;
  if (canvas && canvas.editingId) {
    // 正在编辑但没选中文字：作用在插入点，之后输入的字都带上底色
    canvas.applyInlineStyle('hiliteColor', next || 'transparent');
    return;
  }
  applyTextStyle({ highlight: next });
}

/** 字体颜色：同样三层（选中文字 → 只改这几个字，且不被整框颜色覆盖） */
function applyColor(value: string) {
  const canvas = canvasRef.value;
  if (canvas?.editingId) {
    canvas.applyInlineStyle('foreColor', value);
    return;
  }
  applyTextStyle({ color: value });
}

/** 粗体 / 斜体 / 下划线 / 删除线：编辑态走选区，否则整框兜底 */
function toggleInlineStyle(kind: 'bold' | 'italic' | 'underline' | 'strike') {
  const canvas = canvasRef.value;
  const command = { bold: 'bold', italic: 'italic', underline: 'underline', strike: 'strikeThrough' }[kind];
  if (canvas?.editingId) {
    canvas.applyInlineStyle(command);
    return;
  }
  applyTextStyle({ [kind]: !styleState.value[kind] } as Partial<SlideElement>);
}

/** 对齐：选区 → 只改选中的段落；选中框 → 只改该框；未选中 → 全页 */
function applyAlign(align: SlideAlign) {
  const canvas = canvasRef.value;
  // 编辑态：作用于选区覆盖的段落；没有选区时光标所在的那一行也会跟着变
  if (canvas?.editingId && canvas.applyParagraphAlign(align)) return;
  applyTextStyle({ align });
}

/** 工具栏按钮按下时不要抢走编辑焦点（否则文字选区会丢） */
function onPanelMouseDown(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (target?.closest('button')) event.preventDefault();
}

/** 撤销/重做（Yjs UndoManager）：config 每次重建快照时刷新按钮可用态 */
/**
 * 当前页 id 上报（页面级评论栏据此过滤）。
 * 必须 immediate + 同时观察 slides：进入页面时 current 恒为 0 不会变化，
 * 而 slides 又是协同同步后才到 —— 只 watch(current) 会让父级拿不到页 id，
 * 评论区就会「打不开、发不出」。
 */
watch(
  [current, slides],
  ([index]) => {
    const target = slides.value[index];
    if (target) emit('slide-change', target.id);
  },
  { immediate: true }
);

const histTick = ref(0);
let lastSyncedTitle = '';
watch(config, (cfg) => {
  histTick.value += 1;
  // 文档标题以第一页首个文本框为准：目录树 / 文档列表 / 搜索结果随之更新
  const firstText = cfg.slides[0]?.elements.find((el) => el.type === 'text' && el.text?.trim());
  const title = (firstText?.text ?? '').trim().split('\n')[0].slice(0, 80);
  if (title && title !== lastSyncedTitle) {
    lastSyncedTitle = title;
    emit('title-change', title);
  }
});
const canUndo = computed(() => {
  histTick.value;
  return docs.canUndo();
});
const canRedo = computed(() => {
  histTick.value;
  return docs.canRedo();
});
function doUndo() {
  docs.undo();
}
function doRedo() {
  docs.redo();
}

/* ---------------- 格式刷 ---------------- */
const painter = ref<Partial<SlideElement> | null>(null);
function toggleFormatPainter() {
  const el = selected.value;
  if (painter.value) {
    painter.value = null;
    return;
  }
  if (!el || el.type !== 'text') return;
  painter.value = {
    fontFace: el.fontFace,
    fontSize: el.fontSize,
    color: el.color,
    bold: el.bold,
    italic: el.italic,
    underline: el.underline,
    strike: el.strike,
    align: el.align,
    highlight: el.highlight,
  };
}
watch(selectedId, (id) => {
  const style = painter.value;
  if (!style || !id || !slide.value) return;
  const el = slide.value.elements.find((item) => item.id === id);
  if (!el || el.type !== 'text') return;
  docs.updateElement(slide.value.id, el.id, style);
  painter.value = null;
});

/* ---------------- 元素插入 ---------------- */
function insertTextElement(text = '双击编辑文字') {
  const page = slide.value;
  if (!page) return;
  const el: SlideElement = {
    id: newElementId(),
    type: 'text',
    x: Math.round(base.value.width * 0.3),
    y: Math.round(base.value.height * 0.38),
    w: Math.round(base.value.width * 0.4),
    h: 90,
    text,
    fontSize: defaultStyle.value.fontSize || 24,
    fontFace: defaultStyle.value.fontFace || undefined,
    color: defaultStyle.value.color || undefined,
    align: 'left',
  };
  docs.addElement(page.id, el);
  selectedId.value = el.id;
}

function insertShape(shape: 'rect' | 'ellipse' | 'triangle') {
  const page = slide.value;
  if (!page) return;
  const el: SlideElement = {
    id: newElementId(),
    type: 'shape',
    shape,
    x: Math.round(base.value.width * 0.34),
    y: Math.round(base.value.height * 0.3),
    w: Math.round(base.value.width * 0.24),
    h: Math.round(base.value.height * 0.28),
    fill: shape === 'rect' ? '#dbe4ff' : '#ffe0b2',
    outlineColor: '#94a3b8',
    outlineWidth: 1,
  };
  docs.addElement(page.id, el);
  selectedId.value = el.id;
}

/* 图片：本地选择 / 粘贴 → 上传 → 按原图比例插入 */
const uploading = ref(false);
const uploadError = ref('');
const imageInput = ref<HTMLInputElement | null>(null);
const stageRef = ref<HTMLElement | null>(null);

function insertImageUrl(url: string, naturalW = 0, naturalH = 0) {
  const page = slide.value;
  if (!page) return;
  const ratio = naturalW > 0 && naturalH > 0 ? naturalW / naturalH : 16 / 9;
  let w = Math.min(base.value.width * 0.5, naturalW || base.value.width * 0.5);
  let h = w / ratio;
  if (h > base.value.height * 0.7) {
    h = base.value.height * 0.7;
    w = h * ratio;
  }
  const el: SlideElement = {
    id: newElementId(),
    type: 'image',
    x: Math.round((base.value.width - w) / 2),
    y: Math.round((base.value.height - h) / 2),
    w: Math.round(w),
    h: Math.round(h),
    src: url,
  };
  docs.addElement(page.id, el);
  selectedId.value = el.id;
}

async function insertImageFiles(files: File[]) {
  if (!files.length || !props.uploadImage) return;
  uploadError.value = '';
  uploading.value = true;
  try {
    for (const file of files) {
      try {
        const { url } = await props.uploadImage(file, () => {});
        const meta = await readImageSize(url);
        insertImageUrl(url, meta.w, meta.h);
      } catch (e) {
        uploadError.value = e instanceof Error ? e.message : '图片上传失败';
      }
    }
  } finally {
    uploading.value = false;
  }
}

function readImageSize(url: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ w: 0, h: 0 });
    img.src = url;
  });
}

function onImagesPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []).filter((f) => f.type.startsWith('image/'));
  input.value = '';
  void insertImageFiles(files);
}

/** 粘贴：优先图片，其次纯文本 */
async function pasteFromClipboard() {
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imageType = item.types.find((t) => t.startsWith('image/'));
      if (imageType) {
        const blob = await item.getType(imageType);
        await insertImageFiles([new File([blob], 'pasted.png', { type: imageType })]);
        continue;
      }
      if (item.types.includes('text/plain')) {
        const text = await (await item.getType('text/plain')).text();
        if (text.trim()) insertTextElement(text.trim().slice(0, 500));
      }
    }
  } catch {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) insertTextElement(text.trim().slice(0, 500));
    } catch {
      uploadError.value = '浏览器未授予剪贴板权限，请用「插入 → 图片」或直接 Ctrl+V';
    }
  }
}

/** 画布上的 Ctrl+V */
function onStagePaste(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
  if (files.length) {
    event.preventDefault();
    void insertImageFiles(files);
    return;
  }
  const text = event.clipboardData?.getData('text/plain') ?? '';
  if (text.trim()) {
    event.preventDefault();
    insertTextElement(text.trim().slice(0, 500));
  }
}

/** 画布上直接拖入图片文件 */
function onStageDrop(event: DragEvent) {
  const files = Array.from(event.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'));
  if (files.length) void insertImageFiles(files);
}

/* ---------------- 幻灯片页操作 ---------------- */
function addSlidePage(layoutKey = 'titleContent') {
  docs.addSlide(layoutKey);
  void nextTick(() => {
    current.value = slides.value.length - 1;
    selectedId.value = null;
  });
}

function removeSlidePage(index: number) {
  const target = slides.value[index];
  if (!target || slides.value.length <= 1) return;
  docs.deleteSlide(target.id);
  if (current.value >= index && current.value > 0) current.value -= 1;
  selectedId.value = null;
}

function applyLayoutPanel(key: string) {
  const page = slide.value;
  if (!page) return;
  // 有内容的页换版式会重建占位元素，先确认，避免误删
  if (page.elements.length && !window.confirm('应用版式会替换本页现有内容，确定继续？')) return;
  docs.applyLayoutToSlide(page.id, key);
  layoutPanel.value = false;
  selectedId.value = null;
}

/* ---------------- 设计 / 切换 / 放映 ---------------- */
/** 设计模板默认只作用于当前页（避免误改整篇） */
function applyTemplate(tpl: SlideTemplate) {
  const page = slide.value;
  if (!page) return;
  docs.applyTemplate(tpl, page.id);
}

/** 想整篇换风格时用这个：明确确认后再应用到所有页 */
function applyTemplateToAll(tpl: SlideTemplate) {
  if (!window.confirm(`把「${tpl.label}」配色应用到全部幻灯片？`)) return;
  docs.applyTemplate(tpl);
}

function setSize(next: SlideSize) {
  docs.setSize(next);
}

const transitionOfCurrent = computed<SlideTransitionType>(
  () => slide.value?.transition?.type ?? 'none'
);
function setTransition(type: SlideTransitionType) {
  const page = slide.value;
  if (!page) return;
  docs.setTransition(page.id, { type, duration: slide.value?.transition?.duration ?? 600 });
}

/** 预览切换效果：改 key 让画布重放一次动画 */
const previewTick = ref(0);
const previewAnim = computed(() => {
  previewTick.value;
  return transitionStyle(transitionOfCurrent.value, 700);
});
function previewTransition() {
  previewTick.value += 1;
}

const presenting = ref(false);
const presentStart = ref(0);
function present(from: number) {
  presentStart.value = Math.max(0, from);
  presenting.value = true;
}

/* ---------------- 画布尺寸自适应 ---------------- */
const canvasWidth = ref(880);
let stageObserver: ResizeObserver | null = null;
function fitCanvas() {
  const el = stageRef.value;
  if (!el) return;
  const ratio = base.value.width / base.value.height;
  const byWidth = el.clientWidth - 44;
  const byHeight = (el.clientHeight - 56) * ratio;
  canvasWidth.value = Math.max(320, Math.floor(Math.min(byWidth, byHeight)));
}

/* ---------------- 键盘：删除元素 / 方向键微调 ---------------- */
function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
  // 撤销/重做不依赖选中元素
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) doRedo();
    else doUndo();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    doRedo();
    return;
  }
  const el = selected.value;
  const page = slide.value;
  if (!el || !page) return;
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    docs.removeElement(page.id, el.id);
    selectedId.value = null;
    return;
  }
  const step = event.shiftKey ? 10 : 2;
  const moves: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  };
  const move = moves[event.key];
  if (!move) return;
  event.preventDefault();
  docs.updateElement(page.id, el.id, { x: el.x + move[0], y: el.y + move[1] });
}

/* ---------------- 生命周期 ---------------- */
/** 切换动画 keyframes：注入一次（编辑器预览与放映共用，避免各组件重复声明） */
function injectTransitionCss() {
  if (document.getElementById('sl-transition-css')) return;
  const style = document.createElement('style');
  style.id = 'sl-transition-css';
  style.textContent = SLIDE_TRANSITION_CSS;
  document.head.appendChild(style);
}

onMounted(() => {
  injectTransitionCss();
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('resize', measureHeight);
  document.addEventListener('click', closeThumbMenu);
  stageObserver = new ResizeObserver(fitCanvas);
  if (stageRef.value) stageObserver.observe(stageRef.value);
  void nextTick(() => {
    measureHeight();
    fitCanvas();
  });
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('resize', measureHeight);
  document.removeEventListener('click', closeThumbMenu);
  stageObserver?.disconnect();
  stageObserver = null;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    flushSave(config.value);
  }
});
watch([size, () => slides.value.length], () => void nextTick(fitCanvas));
function menuMove(direction: -1 | 1) {
  const item = thumbMenu.value; closeThumbMenu();
  if (!item || item.index + direction < 0 || item.index + direction >= slides.value.length) return;
  docs.moveSlide(item.index, direction < 0 ? item.index - 1 : item.index + 2);
  current.value = item.index + direction; selectedId.value = null;
}
</script>

<template>
  <div ref="rootRef" class="sl-editor" :style="{ minHeight: editorMinHeight || undefined }">
    <!-- 顶部工具栏：五个标签页，布局对标 WPS -->
    <div class="sl-tools">
      <div class="sl-tools__tabs sl-tools__tabs--host" role="tablist">
        <!-- 文档标题（只读，以首页标题为准，编辑在首页文本框里改） -->
        <span v-if="pageTitle" class="sl-tools__title" :title="pageTitle">{{ pageTitle }}</span>
        <button
          v-for="item in TABS"
          :key="item.key"
          type="button"
          role="tab"
          class="sl-tools__tab"
          :class="{ 'sl-tools__tab--on': tab === item.key }"
          :aria-selected="tab === item.key"
          @click="tab = item.key"
        >{{ item.label }}</button>
      </div>

      <div class="sl-tools__panel" @mousedown="onPanelMouseDown">
        <!-- 开始 -->
        <template v-if="tab === 'home'">
          <div class="sl-group">
            <button type="button" :disabled="!canUndo" title="撤销 Ctrl+Z" @click="doUndo">↶</button>
            <button type="button" :disabled="!canRedo" title="重做 Ctrl+Shift+Z" @click="doRedo">↷</button>
            <button type="button" :class="{ 'is-on': painter }" title="格式刷：先选中带样式的文字，再点目标文字" @click="toggleFormatPainter">格式刷</button>
            <button type="button" title="粘贴剪贴板内容" @click="pasteFromClipboard">粘贴</button>
          </div>
          <span class="sl-sep" />
          <div class="sl-group">
            <button type="button" title="从头开始放映" @click="present(0)">从头开始</button>
            <button type="button" title="从当前页开始放映" @click="present(current)">当页开始</button>
          </div>
          <span class="sl-sep" />
          <div class="sl-group">
            <button type="button" :class="{ 'is-on': layoutPanel }" title="更换本页版式" @click="layoutPanel = !layoutPanel">版式 ▾</button>
          </div>
          <span class="sl-sep" />
          <div class="sl-group">
            <select
              class="sl-select"
              :value="styleState.fontFace"
              title="字体"
              @change="applyTextStyle({ fontFace: ($event.target as HTMLSelectElement).value })"
            >
              <option value="">微软雅黑 (正文)</option>
              <option value="yahei">微软雅黑</option>
              <option value="kai">楷体</option>
              <option value="song">宋体</option>
              <option value="hei">黑体</option>
              <option value="tencent">腾讯体</option>
            </select>
            <select
              class="sl-select sl-select--size"
              :value="String(styleState.fontSize)"
              title="字号（8–96）"
              @change="applyTextStyle({ fontSize: Number(($event.target as HTMLSelectElement).value) })"
            >
              <option v-for="n in SLIDE_FONT_SIZES" :key="n" :value="String(n)">{{ n }}</option>
            </select>
            <button type="button" title="增大字号" @click="bumpFontSize(1)">A⁺</button>
            <button type="button" title="减小字号" @click="bumpFontSize(-1)">A⁻</button>
          </div>
          <span class="sl-sep" />
          <div class="sl-group">
            <label class="sl-color" title="字体颜色">
              <span class="sl-color__label">A</span>
              <input
                type="color"
                :value="styleState.color || '#1f2937'"
                @input="applyColor(($event.target as HTMLInputElement).value)"
              />
            </label>
            <span class="sl-group__hint">荧光笔</span>
            <button
              v-for="h in SLIDE_HIGHLIGHTS"
              :key="h.value"
              type="button"
              class="sl-highlight"
              :class="{ 'is-on': styleState.highlight === h.value }"
              :style="{ background: h.value }"
              :title="h.label"
              @click="toggleHighlight(h.value)"
            />
            <button type="button" class="sl-highlight sl-highlight--none" title="取消标记" @click="applyTextStyle({ highlight: '' })">无</button>
          </div>
          <span class="sl-sep" />
          <div class="sl-group">
            <button type="button" class="sl-mark" :class="{ 'is-on': styleState.bold }" title="加粗" @click="toggleInlineStyle('bold')">B</button>
            <button type="button" class="sl-mark sl-mark--italic" :class="{ 'is-on': styleState.italic }" title="斜体" @click="toggleInlineStyle('italic')">I</button>
            <button type="button" class="sl-mark sl-mark--underline" :class="{ 'is-on': styleState.underline }" title="下划线" @click="toggleInlineStyle('underline')">U</button>
            <button type="button" class="sl-mark sl-mark--strike" :class="{ 'is-on': styleState.strike }" title="删除线" @click="toggleInlineStyle('strike')">S</button>
          </div>
          <span class="sl-sep" />
          <div class="sl-group">
            <button
              v-for="a in SLIDE_ALIGNS"
              :key="a.value"
              type="button"
              class="sl-icon-btn"
              :class="{ 'is-on': styleState.align === a.value }"
              :title="a.label"
              @click="applyAlign(a.value)"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
                <path :d="a.icon" />
              </svg>
            </button>
          </div>
        </template>

        <!-- 插入 -->
        <template v-else-if="tab === 'insert'">
          <div class="sl-group">
            <button type="button" @click="addSlidePage()">新建幻灯片</button>
            <button type="button" @click="docs.duplicateSlide(slide?.id ?? '')">复制本页</button>
            <button type="button" @click="removeSlidePage(current)">删除本页</button>
          </div>
          <span class="sl-sep" />
          <div class="sl-group">
            <button type="button" :disabled="uploading" @click="imageInput?.click()">{{ uploading ? '上传中…' : '图片' }}</button>
            <button
              type="button"
              :class="{ 'is-on': shapePanel }"
              title="插入形状"
              @click="shapePanel = !shapePanel; layoutPanel = false"
            >形状 ▾</button>
            <button type="button" @click="insertTextElement()">文本框</button>
          </div>
          <span class="sl-sep" />
          <p class="sl-hint">图片支持本机选择，也可以直接在画布上 Ctrl+V 粘贴或拖入</p>
        </template>

        <!-- 设计 -->
        <template v-else-if="tab === 'design'">
          <div class="sl-group sl-group--templates">
            <span v-for="t in SLIDE_TEMPLATES" :key="t.key" class="sl-tpl">
              <button
                type="button"
                class="sl-tpl__main"
                :title="`应用到当前页：${t.label}`"
                @click="applyTemplate(t)"
              >
                <span class="sl-tpl__swatch">
                  <i :style="{ background: t.swatch[0] }" />
                  <i :style="{ background: t.swatch[1] }" />
                  <i :style="{ background: t.swatch[2] }" />
                </span>
                <span class="sl-tpl__label">{{ t.label }}</span>
              </button>
              <button
                type="button"
                class="sl-tpl__all"
                :title="`把「${t.label}」应用到全部幻灯片`"
                @click="applyTemplateToAll(t)"
              >全部页</button>
            </span>
          </div>
          <span class="sl-sep" />
          <div class="sl-group">
            <span class="sl-group__hint">幻灯片大小</span>
            <button type="button" :class="{ 'is-on': size === '16_9' }" @click="setSize('16_9')">16:9</button>
            <button type="button" :class="{ 'is-on': size === '4_3' }" @click="setSize('4_3')">4:3</button>
          </div>
        </template>

        <!-- 放映 -->
        <template v-else-if="tab === 'play'">
          <div class="sl-group">
            <button type="button" @click="present(0)">从头开始</button>
            <button type="button" @click="present(current)">当页开始</button>
          </div>
          <span class="sl-sep" />
          <p class="sl-hint">放映中：← → / 空格翻页，Esc 退出</p>
        </template>

        <!-- 切换 -->
        <template v-else>
          <div class="sl-group">
            <button type="button" title="预览当前页的切换效果" @click="previewTransition">预览效果</button>
          </div>
          <span class="sl-sep" />
          <div class="sl-group sl-group--transitions">
            <button
              v-for="t in SLIDE_TRANSITIONS"
              :key="t.key"
              type="button"
              class="sl-trans"
              :class="{ 'is-on': transitionOfCurrent === t.key }"
              @click="setTransition(t.key)"
            >
              <span class="sl-trans__icon" :data-icon="t.icon" aria-hidden="true" />
              <span class="sl-trans__label">{{ t.label }}</span>
            </button>
          </div>
        </template>
      </div>
    </div>

    <!-- 版式选择面板 -->
    <div v-if="layoutPanel" class="sl-layouts" role="dialog" aria-label="选择版式">
      <div class="sl-layouts__head">
        <strong>版式</strong>
        <button type="button" title="关闭" @click="layoutPanel = false">✕</button>
      </div>
      <div class="sl-layouts__grid">
        <button
          v-for="l in SLIDE_LAYOUTS"
          :key="l.key"
          type="button"
          class="sl-layouts__item"
          :class="{ 'is-on': slide?.layout === l.key }"
          @click="applyLayoutPanel(l.key)"
        >
          <span class="sl-layouts__preview">
            <i
              v-for="(box, i) in l.preview"
              :key="i"
              :style="{ left: `${box.x}%`, top: `${box.y}%`, width: `${box.w}%`, height: `${box.h}%` }"
            />
          </span>
          <span class="sl-layouts__label">{{ l.label }}</span>
        </button>
      </div>
    </div>

    <!-- 形状选择面板 -->
    <div v-if="shapePanel" class="sl-pop" role="dialog" aria-label="选择形状">
      <div class="sl-pop__head">
        <strong>形状</strong>
        <button type="button" title="关闭" @click="shapePanel = false">✕</button>
      </div>
      <div class="sl-pop__row">
        <button
          v-for="sh in SLIDE_SHAPES"
          :key="sh.value"
          type="button"
          class="sl-shape-item"
          :title="sh.label"
          @click="pickShape(sh.value)"
        >
          <svg width="36" height="36" viewBox="0 0 100 100" aria-hidden="true">
            <rect v-if="sh.value === 'rect'" x="8" y="22" width="84" height="56" rx="4" fill="#dbe4ff" stroke="#7b8db8" />
            <circle v-else-if="sh.value === 'ellipse'" cx="50" cy="50" r="34" fill="#ffe0b2" stroke="#b08a5a" />
            <polygon v-else points="50,12 92,88 8,88" fill="#d8f0dd" stroke="#5b8f68" />
          </svg>
          <span>{{ sh.label }}</span>
        </button>
      </div>
    </div>

    <div class="sl-editor__body">
      <!-- 左：幻灯片缩略图栏 -->
      <aside class="sl-thumbs">
        <div class="sl-thumbs__head">幻灯片</div>
        <div class="sl-thumbs__list">
          <template v-for="(item, i) in slides" :key="item.id">
            <!-- 页间分隔缝：悬停浮现一条横线，点击即在两页之间插入（WPS 同款） -->
            <div
              class="sl-thumbs__gap"
              :class="{ 'sl-thumbs__gap--on': dropIndex === i }"
              title="点击在此处插入新幻灯片"
              @click="insertAt(i)"
              @dragover="onThumbDragOver(i, $event)"
              @drop.prevent="onThumbDrop(i)"
            ><i /></div>
          <div
            class="sl-thumbs__item"
            :class="{
              'sl-thumbs__item--on': i === current,
              'sl-thumbs__item--dragging': dragIndex === i,
              'sl-thumbs__item--drop': dropIndex === i && dragIndex !== null && dragIndex !== i,
            }"
            draggable="true"
            @dragstart="onThumbDragStart(i, $event)"
            @dragover="onThumbDragOver(i, $event)"
            @drop.prevent="onThumbDrop(i)"
            @dragend="onThumbDragEnd"
            v-long-press
      @contextmenu="openThumbMenu(i, $event)"
          >
            <span class="sl-thumbs__no">{{ i + 1 }}</span>
            <button type="button" class="sl-thumbs__preview" :title="`第 ${i + 1} 页`" @click="current = i; selectedId = null">
              <SlideCanvas :slide="item" :size="size" :width="132" />
            </button>
            <button
              v-if="slides.length > 1"
              type="button"
              class="sl-thumbs__del"
              title="删除这一页"
              @click.stop="removeSlidePage(i)"
            >✕</button>
            <button type="button" class="sl-thumbs__touch-more touch-action-button" data-long-press-ignore :aria-label="`第 ${i + 1} 页操作`" @click.stop="openThumbMenu(i, $event)">⋯</button>
          </div>
          </template>
          <!-- 末尾插入缝 -->
          <div
            class="sl-thumbs__gap sl-thumbs__gap--tail"
            title="点击在末尾插入新幻灯片"
            @click="insertAt(slides.length)"
            @dragover="onThumbDragOver(slides.length, $event)"
            @drop.prevent="onThumbDrop(slides.length)"
          ><i /></div>
        </div>
        <button type="button" class="sl-thumbs__add" @click="addSlidePage()">＋ 新建</button>
      </aside>

      <!-- 右：画布 -->
      <main
        ref="stageRef"
        class="sl-stage"
        @paste="onStagePaste"
        @dragover.prevent
        @drop.prevent="onStageDrop"
      >
        <p v-if="uploading" class="sl-stage__hint">图片上传中…</p>
        <p v-if="uploadError" class="sl-stage__error" role="alert">{{ uploadError }}</p>

        <div v-if="!slides.length" class="sl-stage__empty">
          <p>这份演示文稿还没有内容</p>
          <button type="button" class="sl-stage__present" @click="addSlidePage()">＋ 新建第一页</button>
        </div>

        <div v-else-if="slide" class="sl-stage__wrap">
          <div class="sl-stage__preview-note" v-if="tab === 'transition'">
            预览效果（第 {{ current + 1 }} 页）
          </div>
          <SlideCanvas
            ref="canvasRef"
            :key="`${slide.id}-${tab === 'transition' ? previewTick : 0}`"
            :slide="slide"
            :size="size"
            :width="canvasWidth"
            :style="tab === 'transition' ? previewAnim : undefined"
            interactive
            :selected-id="selectedId"
            @select="selectedId = $event"
            @move="(p) => slide && docs.updateElement(slide.id, p.id, { x: p.x, y: p.y })"
            @resize="(p) => slide && docs.updateElement(slide.id, p.id, { x: p.x, y: p.y, w: p.w, h: p.h })"
            @text-change="(p) => slide && docs.updateElement(slide.id, p.id, { text: p.text, paragraphs: p.paragraphs })"
          />
        </div>

        <div class="sl-stage__bar">
          <span class="sl-stage__count">第 {{ current + 1 }} / {{ slides.length }} 页</span>
          <span v-if="docs.shared.value" class="sl-stage__collab">协同编辑中</span>
          <button type="button" class="sl-stage__present" title="从当前页放映" @click="present(current)">
            ▶ 放映
          </button>
        </div>
      </main>
    </div>

    <input ref="imageInput" type="file" accept="image/*" multiple class="sl-file" @change="onImagesPicked" />

    <SlActionSheet v-if="isTouch && thumbMenu" :model-value="true" :title="`第 ${thumbMenu.index + 1} 页`" @update:model-value="!$event && closeThumbMenu()">
      <div class="sl-touch-menu" @click.stop>
        <button type="button" :disabled="thumbMenu.index === 0" @click="menuMove(-1)">上移一页</button>
        <button type="button" :disabled="thumbMenu.index === slides.length - 1" @click="menuMove(1)">下移一页</button>
        <button type="button" @click="menuDuplicate">复制本页</button>
        <button type="button" @click="menuInsert">在上方插入</button>
        <button type="button" :disabled="slides.length <= 1" @click="menuDelete">删除本页</button>
      </div>
    </SlActionSheet>
    <Teleport v-else to="body">
      <div
        v-if="thumbMenu"
        class="sl-menu"
        role="menu"
        :style="{ left: `${thumbMenu.x}px`, top: `${thumbMenu.y}px` }"
        @click.stop
        @contextmenu.prevent
      >
        <button type="button" role="menuitem" @click="menuInsert">在上方插入幻灯片</button>
        <button type="button" role="menuitem" @click="menuDuplicate">复制本页</button>
        <button type="button" role="menuitem" class="sl-menu__danger" @click="menuDelete">删除本页</button>
      </div>
    </Teleport>

    <SlidePresenter
      v-if="presenting"
      :slides="slides"
      :size="size"
      :start-index="presentStart"
      @close="presenting = false"
    />
  </div>
</template>

<style scoped>
/* 切换效果 keyframes（编辑器预览与放映共用一份定义） */
:global(html) { --sl-trans-css: 1; }
.sl-editor {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  /* 高度下限与视口挂钩：父容器高度「由内容决定」时 flex:1 撑不开，
     画布会被左栏长度压小（页数越多画布越大，这是错的）。
     给个一屏高的下限，第 1 页起画布就是正常大小，左栏自己内部滚动。 */
  min-height: max(460px, calc(100dvh - 14rem));
  background: #f3f5f9;
}
/* ---------- 工具栏 ---------- */
.sl-tools { flex: none; background: var(--iwiki-card, #fff); border-bottom: 1px solid var(--iwiki-border-subtle, #eef0f3); }
.sl-tools__tabs {
  position: relative;
  display: flex;
  justify-content: center;
  gap: 0.15rem;
  padding: 0.25rem 0.75rem 0;
}
/* 文档标题：工具栏左侧只读展示（超长省略） */
.sl-tools__title {
  position: absolute;
  left: 0.75rem;
  top: 0.4rem;
  max-width: 15rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--iwiki-fg-secondary, #475569);
}
.sl-tools__tab {
  padding: 0.3rem 0.7rem;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--iwiki-muted-fg, #6b7280);
  font: inherit;
  font-size: 0.82rem;
  cursor: pointer;
}
.sl-tools__tab:hover { color: var(--iwiki-fg, #111827); }
.sl-tools__tab--on { color: var(--iwiki-primary, #2563eb); border-bottom-color: var(--iwiki-primary, #2563eb); font-weight: 500; }
.sl-tools__panel {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.25rem;
  min-height: 2.6rem;
  padding: 0.3rem 0.75rem 0.4rem;
}
.sl-group { display: flex; align-items: center; gap: 0.2rem; }
.sl-group__hint { font-size: 0.72rem; color: var(--iwiki-muted-fg, #6b7280); margin: 0 0.2rem; }
.sl-sep { width: 1px; height: 1.15rem; margin: 0 0.4rem; background: var(--iwiki-border-subtle, #e5e7eb); }
.sl-hint { margin: 0 0.4rem; font-size: 0.72rem; color: var(--iwiki-muted-fg, #6b7280); }
.sl-tools__panel button {
  /* 用 min-height：模板卡/切换卡是「图标 + 文字」两行，固定 height 会把文字裁掉 */
  height: auto;
  min-height: 28px;
  min-width: 28px;
  padding: 0 0.45rem;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--iwiki-fg-secondary, #334155);
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
}
.sl-tools__panel button:hover:not(:disabled) { background: var(--iwiki-muted, #f2f3f5); }
.sl-tools__panel button:disabled { opacity: 0.5; cursor: not-allowed; }
.sl-tools__panel button.is-on { background: var(--iwiki-primary-soft, #eef4ff); color: var(--iwiki-primary, #1d4ed8); border-color: var(--iwiki-primary-border, #c7d9ff); }
.sl-mark { font-weight: 700; }
.sl-mark--italic { font-style: italic; }
.sl-mark--underline { text-decoration: underline; }
.sl-mark--strike { text-decoration: line-through; }
.sl-icon-btn { display: inline-flex; align-items: center; justify-content: center; }
.sl-select {
  height: 28px;
  padding: 0 0.25rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 4px;
  background: var(--iwiki-card, #fff);
  color: var(--iwiki-fg-secondary, #334155);
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
}
.sl-select--size { width: 4rem; }
.sl-color { position: relative; display: inline-flex; align-items: center; gap: 0.15rem; height: 28px; padding: 0 0.3rem; cursor: pointer; }
.sl-color__label { font-size: 0.82rem; font-weight: 600; border-bottom: 3px solid var(--iwiki-danger, #ef4444); line-height: 1; }
.sl-color input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; border: 0; padding: 0; }
.sl-highlight {
  width: 22px;
  min-width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 4px;
}
.sl-highlight.is-on { outline: 2px solid var(--iwiki-primary, #2563eb); outline-offset: 1px; }
.sl-highlight--none { width: auto; min-width: 28px; background: var(--iwiki-card, #fff); font-size: 0.7rem; }
.sl-group--templates { gap: 0.5rem; }
.sl-tpl {
  position: relative;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 0.1rem;
  padding: 0.2rem 0.3rem;
  border: 1px solid transparent;
  border-radius: 8px;
}
.sl-tpl:hover { border-color: var(--iwiki-border-subtle, #e5e7eb); }
.sl-tpl__main {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 0.15rem;
  padding: 0.15rem 0.2rem;
}
.sl-tpl__all {
  height: auto;
  min-height: 1.1rem;
  padding: 0 0.35rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 999px;
  color: var(--iwiki-muted-fg, #6b7280);
  font-size: 0.62rem;
  line-height: 1.1rem;
}
.sl-tpl__swatch { display: inline-flex; gap: 2px; }
.sl-tpl__swatch i { width: 14px; height: 22px; border-radius: 2px; border: 1px solid rgb(15 23 42 / 10%); }
.sl-tpl__label { font-size: 0.68rem; color: var(--iwiki-muted-fg, #6b7280); }
.sl-group--transitions { gap: 0.35rem; }
.sl-trans { display: inline-flex; flex-direction: column; align-items: center; gap: 0.1rem; height: auto; padding: 0.2rem 0.35rem; }
.sl-trans__icon {
  width: 30px;
  height: 22px;
  border: 1px solid var(--iwiki-border-subtle, #d1d5db);
  border-radius: 3px;
  background: linear-gradient(135deg, #eef2ff, #f8fafc);
}
.sl-trans__icon[data-icon='none'] { border-style: dashed; background: transparent; }
.sl-trans__icon[data-icon='fade'] { background: linear-gradient(135deg, #eef2ff, #ffffff, #dbeafe); }
.sl-trans__icon[data-icon='push'] { background: linear-gradient(90deg, #c7d2fe 55%, #eef2ff 55%); }
.sl-trans__icon[data-icon='wipe'] { background: linear-gradient(90deg, #eef2ff 45%, #c7d2fe 45%); }
.sl-trans__icon[data-icon='shape'] { background: radial-gradient(circle at 50% 50%, #c7d2fe 40%, #eef2ff 42%); }
.sl-trans__icon[data-icon='dissolve'] { background-image: radial-gradient(#c7d2fe 1px, transparent 1px); background-size: 5px 5px; }
.sl-trans__icon[data-icon='ripple'] { background: radial-gradient(circle at 85% 85%, #c7d2fe 45%, #eef2ff 47%); }
.sl-trans__label { font-size: 0.68rem; color: var(--iwiki-muted-fg, #6b7280); }
/* ---------- 版式面板 ---------- */
.sl-layouts,
.sl-pop {
  position: absolute;
  z-index: 40;
  top: 5.4rem;
  left: 50%;
  transform: translateX(-50%);
  max-height: 60vh;
  overflow: auto;
  padding: 0.6rem 0.75rem 0.9rem;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  border-radius: 10px;
  background: var(--iwiki-card, #fff);
  box-shadow: 0 12px 32px rgb(15 23 42 / 16%);
}
.sl-layouts { width: min(560px, 92vw); }
.sl-pop__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.5rem; }
.sl-pop__head strong { font-size: 0.85rem; }
.sl-pop__head button { border: 0; background: transparent; color: var(--iwiki-muted-fg, #6b7280); cursor: pointer; font-size: 0.85rem; }
.sl-pop__row { display: flex; align-items: center; gap: 0.5rem; }
.sl-shape-item {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 0.2rem;
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 8px;
  background: var(--iwiki-card, #fff);
  cursor: pointer;
  font-size: 0.7rem;
  color: var(--iwiki-fg-secondary, #475569);
}
.sl-shape-item:hover { border-color: var(--iwiki-primary, #2563eb); color: var(--iwiki-primary, #2563eb); }
.sl-layouts__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.5rem; }
.sl-layouts__head strong { font-size: 0.85rem; }
.sl-layouts__head button { border: 0; background: transparent; color: var(--iwiki-muted-fg, #6b7280); cursor: pointer; font-size: 0.85rem; }
.sl-layouts__grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.6rem; }
.sl-layouts__item { display: flex; flex-direction: column; align-items: center; gap: 0.25rem; padding: 0.35rem; border: 1px solid var(--iwiki-border-subtle, #e5e7eb); border-radius: 6px; background: var(--iwiki-card, #fff); cursor: pointer; }
.sl-layouts__item:hover { border-color: var(--iwiki-primary-border, #c7d9ff); }
.sl-layouts__item.is-on { border-color: var(--iwiki-primary, #2563eb); background: var(--iwiki-primary-soft, #eef4ff); }
.sl-layouts__preview { position: relative; display: block; width: 100%; aspect-ratio: 16 / 9; background: #fff; border: 1px solid var(--iwiki-border-subtle, #e5e7eb); border-radius: 3px; }
.sl-layouts__preview i { position: absolute; background: #dfe5f0; border-radius: 1px; }
.sl-layouts__label { font-size: 0.68rem; color: var(--iwiki-muted-fg, #6b7280); }
/* ---------- 主体 ---------- */
.sl-editor__body { flex: 1; min-height: 0; display: flex; }
.sl-thumbs {
  flex: none;
  width: 172px;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--iwiki-border-subtle, #eef0f3);
  background: var(--iwiki-card, #fff);
}
.sl-thumbs__head { flex: none; padding: 0.5rem 0.75rem; font-size: 0.75rem; font-weight: 600; color: var(--iwiki-fg-secondary, #475569); }
.sl-thumbs__list { flex: 1; min-height: 0; overflow-y: auto; padding: 0.4rem 0.5rem 0.6rem; display: flex; flex-direction: column; }
/* 页间分隔缝：本身是插入热区，悬停浮现一条横线 + 中间加号（替代原来的文字按钮） */
.sl-thumbs__gap {
  position: relative;
  flex: none;
  height: 1.35rem;
  cursor: pointer;
}
.sl-thumbs__gap--tail { height: 1.1rem; }
.sl-thumbs__gap i {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: 2px;
  margin-top: -1px;
  border-radius: 2px;
  background: var(--iwiki-primary, #2563eb);
  opacity: 0;
  transition: opacity var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease);
}
.sl-thumbs__gap:hover i,
.sl-thumbs__gap--on i { opacity: 1; }
.sl-thumbs__gap:hover::after {
  content: '+';
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 1.05rem;
  height: 1.05rem;
  line-height: 1.05rem;
  border-radius: 50%;
  background: var(--iwiki-primary, #2563eb);
  color: #fff;
  font-size: 0.72rem;
  text-align: center;
}
.sl-thumbs__item { position: relative; display: flex; align-items: flex-start; gap: 0.25rem; padding: 0.25rem; border: 1px solid transparent; border-radius: 6px; }
.sl-thumbs__item--on { border-color: var(--iwiki-primary, #2563eb); background: var(--iwiki-primary-soft, #eef4ff); }
.sl-thumbs__item--dragging { opacity: 0.45; }
.sl-thumbs__item--drop::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: -3px;
  height: 2px;
  border-radius: 2px;
  background: var(--iwiki-primary, #2563eb);
}
/* 缩略图右键气泡 */
.sl-menu {
  position: fixed;
  z-index: 2000;
  min-width: 10rem;
  padding: 0.25rem;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  border-radius: 8px;
  background: var(--iwiki-card, #fff);
  box-shadow: 0 10px 28px rgb(15 23 42 / 18%);
}
.sl-menu button {
  display: block;
  width: 100%;
  padding: 0.4rem 0.6rem;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  font: inherit;
  font-size: 0.78rem;
  color: var(--iwiki-fg, #111827);
  cursor: pointer;
}
.sl-menu button:hover { background: var(--iwiki-muted, #f2f3f5); }
.sl-menu__danger { color: var(--iwiki-danger, #dc2626); }
.sl-thumbs__no { flex: none; width: 0.9rem; font-size: 0.68rem; color: var(--iwiki-muted-fg, #6b7280); text-align: right; line-height: 1.2; }
.sl-thumbs__preview { flex: 1; min-width: 0; padding: 0; border: 0; background: transparent; cursor: default; }
/* 缩略图只做预览：内部元素不接管指针，鼠标始终是箭头，也不会误触编辑控件 */
.sl-thumbs__preview :deep(.sl-canvas) { pointer-events: none; }
.sl-thumbs__preview :deep(.sl-canvas) { box-shadow: 0 1px 4px rgb(15 23 42 / 14%); }
.sl-thumbs__del {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 1.1rem;
  height: 1.1rem;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgb(15 23 42 / 55%);
  color: #fff;
  font-size: 0.66rem;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--iwiki-duration, 0.16s) var(--iwiki-ease, ease);
}
.sl-thumbs__item:hover .sl-thumbs__del { opacity: 1; }
/* 触屏设备没有 hover：删除按钮常显，否则无法删除幻灯片 */
@media (hover: none) and (pointer: coarse) {
  .sl-thumbs__del { opacity: 1; }
}
.sl-thumbs__add { flex: none; margin: 0 0.5rem 0.6rem; padding: 0.45rem; border: 1px dashed var(--iwiki-border, #cbd5e1); border-radius: 6px; background: transparent; color: var(--iwiki-fg-secondary, #475569); font: inherit; font-size: 0.75rem; cursor: pointer; }
.sl-thumbs__add:hover { border-color: var(--iwiki-primary, #2563eb); color: var(--iwiki-primary, #2563eb); }
.sl-stage { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 1rem; overflow: hidden; }
.sl-stage__wrap { position: relative; }
.sl-stage__preview-note { position: absolute; top: -1.4rem; left: 0; font-size: 0.7rem; color: var(--iwiki-muted-fg, #6b7280); }
.sl-stage__hint, .sl-stage__error { position: absolute; top: 0.6rem; left: 50%; transform: translateX(-50%); margin: 0; padding: 0.25rem 0.7rem; border-radius: 6px; font-size: 0.75rem; }
.sl-stage__hint { background: rgb(37 99 235 / 10%); color: var(--iwiki-primary, #2563eb); }
.sl-stage__error { top: 2.4rem; background: rgb(239 68 68 / 10%); color: #b91c1c; }
.sl-stage__bar { position: absolute; right: 1rem; bottom: 0.75rem; display: flex; align-items: center; gap: 0.6rem; }
.sl-stage__count { font-size: 0.72rem; color: var(--iwiki-muted-fg, #6b7280); font-variant-numeric: tabular-nums; }
.sl-stage__collab { font-size: 0.7rem; color: var(--iwiki-primary, #2563eb); }
.sl-stage__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  color: var(--iwiki-muted-fg, #6b7280);
  font-size: 0.85rem;
}
.sl-stage__empty p { margin: 0; }
.sl-stage__present {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.35rem 0.8rem;
  border: 1px solid var(--iwiki-primary-border, #c7d9ff);
  border-radius: 999px;
  background: var(--iwiki-primary, #2563eb);
  color: #fff;
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
}
.sl-stage__present:hover { filter: brightness(1.06); }
.sl-file { display: none; }
@media (max-width: 900px) {
  .sl-thumbs { width: 116px; }
  .sl-layouts__grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media(hover:none) and (pointer:coarse){.sl-thumbs__del{opacity:1;min-width:32px;min-height:32px}.sl-tools button,.sl-tools select{min-height:44px}.sl-thumbs__menu button{min-height:44px}}

 .sl-touch-menu{display:flex;flex-direction:column}.sl-touch-menu button{min-height:44px;text-align:left;background:none;border:0;font:inherit;padding:10px 12px}.sl-touch-menu button:disabled{opacity:.4}
@media(hover:none) and (pointer:coarse){.sl-thumbs__touch-more{position:absolute;right:0;bottom:0;background:#fff;border-radius:6px}.sl-thumbs__del{display:none}}
@media(max-width:900px){.sl-tools__tabs{overflow-x:auto;flex-wrap:nowrap}.sl-tools__panel{flex-wrap:nowrap;overflow-x:auto;max-height:96px}.sl-tools__panel>.sl-group{flex:none}.sl-tools__title{display:none}.sl-thumbs{max-height:190px}.sl-stage{min-width:0}.sl-menu{max-width:calc(100vw - 16px);max-height:70dvh;overflow:auto}}

</style>
