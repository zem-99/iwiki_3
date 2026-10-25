import { nextTick, onBeforeUnmount, onMounted, reactive, ref, watch, type Ref } from 'vue';
import type { PageAnnotation, SelectionInfo } from '@/types/comment';
import {
  applyHighlights,
  copyText,
  readSelection,
} from '@/utils/annotation-dom';

export interface AnnotationToolbarState {
  visible: boolean;
  x: number;
  y: number;
  /** 选区是否可剪切（需文档编辑权限） */
  canCut: boolean;
  /** 是否可对选中文字发起评论（文档开放评论时才可用） */
  canComment: boolean;
  /** 并入气泡的额外动作（如读者场景的 AI 伴写按钮），显示在主按钮组右侧 */
  extraActions: { id: string; label: string }[];
}

interface Options {
  /** 批注与选区所在的渲染容器 */
  container: Ref<HTMLElement | null>;
  /** 该容器上生效的批注（评论锚点只渲染不交互，见 extraAnnotations） */
  annotations: Ref<PageAnnotation[]>;
  canCut: () => boolean;
  onCut?: (selection: SelectionInfo) => Promise<void>;
  /** 发起评论（由调用方打开评论栏的锚点输入框）；不传则隐藏「评论」按钮 */
  onComment?: (selection: SelectionInfo) => void;
  /** 「评论」按钮的可用性（每次选区时判断；默认有 onComment 即可用） */
  canComment?: () => boolean;
  /**
   * 额外「只渲染、不参与选区交互」的批注（评论锚点红虚线）：
   * 跟随主列表一起重绘高亮，但不出现在选区交互判断里。
   */
  extraAnnotations?: Ref<PageAnnotation[]>;
  /** 每次选区时求值，返回要并入气泡的额外动作（空数组 = 不并入）；点击时 emit extra(id) */
  extraActions?: () => { id: string; label: string }[];
}

const TOOLBAR_H = 40;
/** 气泡宽度估算（仅用于视口内定位钳制）：按钮按字数估宽，宁宽勿窄 */
const BTN_W = 48;
const BTN_W_LONG = 72;

/**
 * 文本选区 → 浮动气泡（评论 / 复制 / 剪切）+ 高亮渲染。
 * 显示时机跟随 selectionchange（防抖），比只听 mouseup 更可靠：
 * 双击选词、拖选越界松开、键盘选区都能触发。
 */
export function useAnnotationSelection(options: Options) {
  const toolbar = reactive<AnnotationToolbarState>({
    visible: false,
    x: 0,
    y: 0,
    canCut: false,
    canComment: false,
    extraActions: [],
  });
  const pending = ref<SelectionInfo | null>(null);

  function hideToolbar() {
    toolbar.visible = false;
  }

  /** 当前渲染按钮估算出的气泡宽度，用于水平居中与视口钳制 */
  function estimateToolbarWidth(): number {
    const main = (toolbar.canComment ? BTN_W : 0) + BTN_W + (toolbar.canCut ? BTN_W : 0);
    const extras = toolbar.extraActions.reduce(
      (w, a) => w + (a.label.length > 2 ? BTN_W_LONG : BTN_W) + 2,
      0
    );
    return 10 + main + (toolbar.extraActions.length ? 12 + extras : 0);
  }

  /** 当前选区落在容器内且非空 → 在选区上方显示气泡 */
  function showForCurrentSelection() {
    const element = options.container.value;
    if (!element) {
      hideToolbar();
      return;
    }
    const selection = readSelection(element);
    if (!selection) {
      hideToolbar();
      return;
    }
    pending.value = selection;
    toolbar.extraActions = options.extraActions?.() ?? [];
    toolbar.canCut = options.canCut();
    toolbar.canComment = options.canComment ? options.canComment() : Boolean(options.onComment);
    const domSelection = window.getSelection();
    const rect =
      domSelection && domSelection.rangeCount > 0
        ? domSelection.getRangeAt(0).getBoundingClientRect()
        : null;
    if (rect && rect.width > 0) {
      // 定位到选区上方（延续编辑器黑色气泡的位置语义）；贴近顶栏时翻到下方
      const width = estimateToolbarWidth();
      toolbar.x = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 12));
      toolbar.y =
        rect.top > TOOLBAR_H + 56
          ? rect.top - TOOLBAR_H - 8
          : Math.min(rect.bottom + 8, window.innerHeight - TOOLBAR_H - 12);
    } else {
      toolbar.x = Math.max(8, window.innerWidth / 2 - 110);
      toolbar.y = 96;
    }
    toolbar.visible = true;
  }

  let selectionRaf = 0;
  function onSelectionChange() {
    cancelAnimationFrame(selectionRaf);
    selectionRaf = requestAnimationFrame(() => {
      // 气泡已显示且选区未变化时不重复定位；选区消失（点击别处）则收起
      if (!toolbar.visible) {
        const element = options.container.value;
        if (!element) return;
        const domSelection = window.getSelection();
        if (!domSelection || domSelection.isCollapsed || domSelection.rangeCount === 0) return;
        if (!element.contains(domSelection.anchorNode)) return;
      }
      showForCurrentSelection();
    });
  }

  /** 在指定矩形处强制显示气泡（点击正文里的评论锚点红虚线时用），并预置该段文字为待操作选区 */
  function showAtRange(range: Range, selection: SelectionInfo) {
    pending.value = selection;
    toolbar.extraActions = options.extraActions?.() ?? [];
    toolbar.canCut = options.canCut();
    toolbar.canComment = options.canComment ? options.canComment() : Boolean(options.onComment);
    const rect = range.getBoundingClientRect();
    const width = estimateToolbarWidth();
    toolbar.x = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 12));
    toolbar.y =
      rect.top > TOOLBAR_H + 56
        ? rect.top - TOOLBAR_H - 8
        : Math.min(rect.bottom + 8, window.innerHeight - TOOLBAR_H - 12);
    toolbar.visible = true;
  }

  async function copySelection() {
    const selection = pending.value;
    hideToolbar();
    if (!selection) return;
    const ok = await copyText(selection.text);
    if (!ok) window.alert('复制失败，请手动选择文本复制。');
  }

  async function cutSelection() {
    const selection = pending.value;
    hideToolbar();
    if (!selection || !options.onCut) return;
    await options.onCut(selection);
  }

  /** 对选中文字发起评论：交给调用方打开评论栏的锚点输入框 */
  function commentSelection() {
    const selection = pending.value;
    hideToolbar();
    if (selection && options.onComment) options.onComment(selection);
  }

  /** 重新渲染高亮：批注变化、容器出现/内容变化都要跑一遍 */
  function repaint() {
    const element = options.container.value;
    if (!element) return;
    const all = options.extraAnnotations?.value?.length
      ? [...options.annotations.value, ...options.extraAnnotations.value]
      : options.annotations.value;
    const ownIds = new Set(all.filter((a) => a.own).map((a) => a.id));
    applyHighlights(element, all, ownIds);
  }

  watch(
    [options.annotations, options.container, () => options.extraAnnotations?.value],
    () => {
      void nextTick(repaint);
    },
    { deep: true, immediate: true }
  );

  /** 点击页面其他地方或按 Esc 关闭工具条 */
  function onDocumentMouseDown(event: MouseEvent) {
    const target = event.target as HTMLElement | null;
    if (target?.closest('.anno-toolbar')) return;
    if (!target?.closest('.anno-host') && !target?.closest('.anno-mark')) hideToolbar();
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') hideToolbar();
  }

  onMounted(() => {
    document.addEventListener('mousedown', onDocumentMouseDown);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('selectionchange', onSelectionChange);
    void nextTick(repaint);
  });
  onBeforeUnmount(() => {
    document.removeEventListener('mousedown', onDocumentMouseDown);
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('selectionchange', onSelectionChange);
    cancelAnimationFrame(selectionRaf);
  });

  return {
    toolbar,
    onMouseUp: showForCurrentSelection,
    hideToolbar,
    copySelection,
    cutSelection,
    commentSelection,
    showAtRange,
    repaint,
  };
}
