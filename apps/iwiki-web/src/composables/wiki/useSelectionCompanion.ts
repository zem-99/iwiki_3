import { computed, onBeforeUnmount, ref } from 'vue';
import { runTextTaskStream } from '@/services/ai-agent-client';

/**
 * 阅读页选中文本伴写（§6）：选区浮动工具条（续写/润色/翻译/改成表格）
 * → POST /api/ai/text-task/stream 流式小窗展示。只挂 PageView，不碰编辑器。
 */

/** 与后端 /api/ai/text-task 的 task 对应（summarize 不做选区动作） */
export type CompanionTask = 'continue' | 'polish' | 'translate' | 'table';

/** 与后端 TEXT_TASK_MAX_CHARS 对齐 */
const MAX_SELECTION_CHARS = 30000;
/** 选区太短不值得伴写 */
const MIN_SELECTION_CHARS = 2;

/** 工具条尺寸估算值（仅用于视口内定位钳制） */
const TOOLBAR_W = 264;
const TOOLBAR_H = 40;
const POPUP_W = 520;

export const COMPANION_LANGS = [
  '英语',
  '日语',
  '韩语',
  '法语',
  '德语',
  '俄语',
  '西班牙语',
  '繁体中文',
] as const;

/** 工具条动作清单：SelectionCompanion 自渲染用它，并入批注气泡时 PageView 也复用同一份 */
export const COMPANION_ACTIONS: { task: CompanionTask; label: string }[] = [
  { task: 'continue', label: '续写' },
  { task: 'polish', label: '润色' },
  { task: 'translate', label: '翻译' },
  { task: 'table', label: '改成表格' },
];

export interface CompanionPopupState {
  open: boolean;
  task: CompanionTask;
  /** 触发本次任务的选区原文（重试/重翻译用） */
  source: string;
  title: string;
  streaming: boolean;
  output: string;
  error: string;
  lang: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/** 复制文本：优先 Clipboard API，失败回退隐藏 textarea（http 环境常见） */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function useSelectionCompanion(containerSelector = '.doc-article__body') {
  const toolbarPos = ref<{ x: number; y: number } | null>(null);
  const selectionText = ref('');
  const popupPos = ref<{ x: number; y: number }>({ x: 80, y: 80 });
  const copied = ref(false);

  const popup = ref<CompanionPopupState>({
    open: false,
    task: 'continue',
    source: '',
    title: '',
    streaming: false,
    output: '',
    error: '',
    lang: '英语',
  });

  const showToolbar = computed(() => toolbarPos.value !== null && !popup.value.open);

  let abort: AbortController | null = null;
  /** 最近一次失败的任务（错误提示里的「重试」用） */
  let lastAttempt: { task: CompanionTask; text: string; title?: string } | null = null;

  function containerEl(): HTMLElement | null {
    return document.querySelector(containerSelector);
  }

  function selectionInsideContainer(sel: Selection): boolean {
    if (!sel.anchorNode || !sel.focusNode) return false;
    const el = containerEl();
    if (!el) return false;
    return el.contains(sel.anchorNode) && el.contains(sel.focusNode);
  }

  function currentSelectionText(): string {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return '';
    if (!selectionInsideContainer(sel)) return '';
    return sel.toString();
  }

  function hideToolbar() {
    toolbarPos.value = null;
  }

  /** mouseup 后根据当前选区刷新工具条位置/可见性 */
  function syncToolbar() {
    const text = currentSelectionText().trim();
    selectionText.value = text;
    if (text.length < MIN_SELECTION_CHARS || text.length > MAX_SELECTION_CHARS) {
      hideToolbar();
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) {
      hideToolbar();
      return;
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      hideToolbar();
      return;
    }
    const x = clamp(rect.left + rect.width / 2 - TOOLBAR_W / 2, 12, Math.max(12, window.innerWidth - TOOLBAR_W - 12));
    const y = rect.top > TOOLBAR_H + 16 ? rect.top - TOOLBAR_H - 8 : rect.bottom + 8;
    toolbarPos.value = { x, y };
  }

  function placePopup() {
    const anchor = toolbarPos.value;
    const cx = anchor ? anchor.x + TOOLBAR_W / 2 : window.innerWidth / 2;
    const top = anchor ? anchor.y + TOOLBAR_H + 6 : 120;
    popupPos.value = {
      x: clamp(cx - POPUP_W / 2, 12, Math.max(12, window.innerWidth - POPUP_W - 12)),
      y: clamp(top, 12, Math.max(12, window.innerHeight - 300)),
    };
  }

  function startTask(task: CompanionTask, text: string, title?: string) {
    const trimmed = text.trim().slice(0, MAX_SELECTION_CHARS);
    if (!trimmed) return;
    hideToolbar();
    abort?.abort();
    abort = new AbortController();
    lastAttempt = { task, text: trimmed, title };
    copied.value = false;
    popup.value = {
      ...popup.value,
      open: true,
      task,
      source: trimmed,
      title: title ?? '',
      streaming: true,
      output: '',
      error: '',
    };
    placePopup();
    void runTextTaskStream(
      {
        task,
        text: trimmed,
        title: title || undefined,
        targetLang: task === 'translate' ? popup.value.lang : undefined,
      },
      {
        onDelta: (chunk) => {
          popup.value.output += chunk;
        },
      },
      abort.signal
    )
      .then(() => {
        popup.value.streaming = false;
      })
      .catch((e: unknown) => {
        popup.value.streaming = false;
        if (e instanceof DOMException && e.name === 'AbortError') return;
        popup.value.error = e instanceof Error ? e.message : 'AI 服务暂时不可用';
      });
  }

  function runTask(task: CompanionTask, meta: { title?: string } = {}) {
    const text = selectionText.value || currentSelectionText();
    if (!text.trim()) return;
    startTask(task, text, meta.title);
  }

  /** 翻译弹窗里切换目标语言后重跑（复用原文，不要求用户重新选择） */
  function rerunTranslate() {
    const p = popup.value;
    if (!p.open || !p.source || p.streaming) return;
    startTask('translate', p.source, p.title || undefined);
  }

  function retryLast() {
    if (!lastAttempt || popup.value.streaming) return;
    startTask(lastAttempt.task, lastAttempt.text, lastAttempt.title);
  }

  function closePopup() {
    abort?.abort();
    abort = null;
    popup.value.open = false;
  }

  async function copyOutput(): Promise<boolean> {
    const ok = await copyText(popup.value.output);
    copied.value = ok;
    if (ok) window.setTimeout(() => (copied.value = false), 1600);
    return ok;
  }

  const onMouseUp = () => syncToolbar();
  const onSelectionChange = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) hideToolbar();
  };
  // capture 捕获内层滚动容器（doc-page__scroll 等），滚动后选区位置失准 → 收起工具条
  const onScroll = () => hideToolbar();
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (popup.value.open) {
      closePopup();
      e.stopPropagation();
    }
    hideToolbar();
  };

  document.addEventListener('mouseup', onMouseUp);
  document.addEventListener('selectionchange', onSelectionChange);
  window.addEventListener('scroll', onScroll, { capture: true, passive: true });
  document.addEventListener('keydown', onKeyDown, true);
  onBeforeUnmount(() => {
    document.removeEventListener('mouseup', onMouseUp);
    document.removeEventListener('selectionchange', onSelectionChange);
    window.removeEventListener('scroll', onScroll, { capture: true });
    document.removeEventListener('keydown', onKeyDown, true);
    abort?.abort();
    abort = null;
  });

  return {
    toolbarPos,
    showToolbar,
    popup,
    popupPos,
    copied,
    runTask,
    rerunTranslate,
    retryLast,
    closePopup,
    copyOutput,
  };
}
