import { nextTick, onBeforeUnmount, onMounted, reactive, ref, watch, type Ref } from 'vue';
import type { PageAnnotation, SelectionInfo } from '@/types/comment';
import {
  applyHighlights,
  copyText,
  findOverlappingAnnotations,
  readSelection,
} from '@/utils/annotation-dom';

export interface AnnotationToolbarState {
  visible: boolean;
  x: number;
  y: number;
  /** 选区是否可剪切（文档需编辑权限、评论需本人） */
  canCut: boolean;
  /** 是否可对选中文字发起评论（文档开放评论时才可用） */
  canComment: boolean;
  /** 覆盖选区的本人批注 id（可取消批注），空串表示没有 */
  removableId: string;
}

interface Options {
  /** 批注与选区所在的渲染容器 */
  container: Ref<HTMLElement | null>;
  /** 该容器上生效的批注（文档正文或某条评论） */
  annotations: Ref<PageAnnotation[]>;
  canCut: () => boolean;
  onCut?: (selection: SelectionInfo) => Promise<void>;
  /** 打开批注编辑框（由调用方渲染弹窗） */
  onAnnotate: (selection: SelectionInfo) => void;
  /** 发起评论（由调用方打开评论栏的锚点输入框）；不传则隐藏「评论」按钮 */
  onComment?: (selection: SelectionInfo) => void;
  /** 「评论」按钮的可用性（每次选区时判断；默认有 onComment 即可用） */
  canComment?: () => boolean;
  onRemove: (annotationId: string) => Promise<void>;
  /**
   * 额外「只渲染、不参与选区交互」的批注（评论锚点红虚线）：
   * 跟随主列表一起重绘高亮，但不出现在「取消批注」等交互判断里。
   */
  extraAnnotations?: Ref<PageAnnotation[]>;
}

/**
 * 文本选区 → 浮动工具条（批注 / 复制 / 剪切 / 取消批注）+ 高亮渲染。
 * 文档正文与评论条目各用一份实例。
 */
export function useAnnotationSelection(options: Options) {
  const toolbar = reactive<AnnotationToolbarState>({
    visible: false,
    x: 0,
    y: 0,
    canCut: false,
    canComment: false,
    removableId: '',
  });
  const pending = ref<SelectionInfo | null>(null);
  const orphanIds = ref<string[]>([]);

  function hideToolbar() {
    toolbar.visible = false;
    toolbar.removableId = '';
  }

  function onMouseUp(event: MouseEvent) {
    const element = options.container.value;
    if (!element) return;
    const selection = readSelection(element);
    if (!selection) {
      hideToolbar();
      return;
    }
    pending.value = selection;
    const overlapping = findOverlappingAnnotations(options.annotations.value, selection);
    // 只能取消「自己的」批注（发布者的批注读者不能撤销）
    const mine = overlapping.find((a) => a.own);
    toolbar.visible = true;
    // 定位到选区上方（延续编辑器黑色气泡的位置语义）；贴近顶栏时翻到下方
    const domSelection = window.getSelection();
    const rect =
      domSelection && domSelection.rangeCount > 0
        ? domSelection.getRangeAt(0).getBoundingClientRect()
        : null;
    const TOOLBAR_H = 40;
    if (rect && rect.width > 0) {
      toolbar.x = Math.max(8, Math.min(rect.left + rect.width / 2 - 110, window.innerWidth - 232));
      toolbar.y =
        rect.top > TOOLBAR_H + 56
          ? rect.top - TOOLBAR_H - 8
          : Math.min(rect.bottom + 8, window.innerHeight - TOOLBAR_H - 12);
    } else {
      toolbar.x = Math.min(event.clientX, window.innerWidth - 240);
      toolbar.y = event.clientY + 12;
    }
    toolbar.canCut = options.canCut();
    toolbar.canComment = options.canComment ? options.canComment() : Boolean(options.onComment);
    toolbar.removableId = mine?.id ?? '';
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

  function annotateSelection() {
    const selection = pending.value;
    hideToolbar();
    if (selection) options.onAnnotate(selection);
  }

  /** 对选中文字发起评论：交给调用方打开评论栏的锚点输入框 */
  function commentSelection() {
    const selection = pending.value;
    hideToolbar();
    if (selection && options.onComment) options.onComment(selection);
  }

  async function removeAnnotation() {
    const id = toolbar.removableId;
    hideToolbar();
    if (!id) return;
    await options.onRemove(id);
  }

  /** 重新渲染高亮：批注变化、容器出现/内容变化都要跑一遍 */
  function repaint() {
    const element = options.container.value;
    if (!element) return;
    const all = options.extraAnnotations?.value?.length
      ? [...options.annotations.value, ...options.extraAnnotations.value]
      : options.annotations.value;
    const ownIds = new Set(all.filter((a) => a.own).map((a) => a.id));
    orphanIds.value = applyHighlights(element, all, ownIds);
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
    void nextTick(repaint);
  });
  onBeforeUnmount(() => {
    document.removeEventListener('mousedown', onDocumentMouseDown);
    document.removeEventListener('keydown', onKeyDown);
  });

  return {
    toolbar,
    orphanIds,
    onMouseUp,
    copySelection,
    cutSelection,
    annotateSelection,
    commentSelection,
    removeAnnotation,
    repaint,
  };
}
