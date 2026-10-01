import { ref } from 'vue';
import type { PageType, CollabMode } from '@/stores/wiki';

export type PageCreateChoice = { type: PageType; collabMode: CollabMode };
/** 菜单里除「文档类型」之外的操作（新建子空间 / 新建知识库等） */
export interface PageCreateAction { id: string; label: string; description: string }
export type PageCreateResult = PageCreateChoice | { action: string };

const visible = ref(false);
const personal = ref(false);
const position = ref({ top: 80, left: 100 });
/** 本次菜单要显示的空间类操作（由调用方按权限给） */
const actions = ref<PageCreateAction[]>([]);
let resolver: ((choice: PageCreateResult | null) => void) | null = null;

/**
 * 记录最近一次指针按下的位置作为菜单锚点。
 * 不用 document.activeElement：`.click()` 触发的调用不会移动焦点，
 * 菜单会跑到屏幕角落；按点击位置弹出才是用户预期的行为。
 */
let lastPointer = { x: 0, y: 0 };
let tracking = false;
function trackPointer() {
  if (tracking || typeof window === 'undefined') return;
  tracking = true;
  window.addEventListener(
    'pointerdown',
    (event) => {
      lastPointer = { x: event.clientX, y: event.clientY };
    },
    true
  );
}

/**
 * 初始定位的尺寸估算（渲染前无法拿到真实尺寸）。菜单实际宽度 302px、可高达整屏，
 * 渲染后 PageCreateMenu 会用真实尺寸再精确钳制一次，这里只需给出不溢出的初值。
 */
const MENU_WIDTH = 302;
const MENU_HEIGHT = 480;

export function usePageTypeChoice() {
  /**
   * 打开类型选择菜单。
   * anchor 由调用方显式传入（例如侧栏的 + 按钮、右键时的那一行）；
   * 没有则退回当前焦点元素，再退回最近一次按下指针的位置。
   * 不能只看 document.activeElement：右键菜单里的项点完就被销毁了，
   * 拿它的位置会把菜单锚到一个已经不存在的地方。
   */
  function choose(
    isPersonal: boolean,
    anchor?: HTMLElement | null,
    extraActions: PageCreateAction[] = []
  ): Promise<PageCreateResult | null> {
    resolver?.(null);
    personal.value = isPersonal;
    actions.value = extraActions;
    trackPointer();

    const explicit = anchor && anchor.isConnected ? anchor.getBoundingClientRect() : null;
    const focused = document.activeElement instanceof HTMLElement && document.activeElement.isConnected
      ? document.activeElement.getBoundingClientRect()
      : null;
    const anchorRect = explicit && explicit.width > 0 ? explicit : focused && focused.width > 0 ? focused : null;
    const baseLeft = anchorRect ? anchorRect.left : lastPointer.x;
    const baseTop = anchorRect ? anchorRect.bottom + 6 : lastPointer.y + 4;

    position.value = {
      top: Math.min(Math.max(8, baseTop), Math.max(8, window.innerHeight - MENU_HEIGHT)),
      left: Math.min(Math.max(8, baseLeft), Math.max(8, window.innerWidth - MENU_WIDTH - 8)),
    };
    visible.value = true;
    return new Promise((resolve) => { resolver = resolve; });
  }

  function finish(choice: PageCreateResult | null) {
    visible.value = false;
    const resolve = resolver;
    resolver = null;
    resolve?.(choice);
  }

  return { visible, personal, position, actions, choose, finish };
}
