import { onScopeDispose, readonly, ref, type ComputedRef } from 'vue';
import { TOUCH_QUERY } from '@/constants/breakpoints';

/**
 * 是否触屏设备（`(hover: none) and (pointer: coarse)`）。
 *
 * 用途：决定「交互」分支——长按菜单、hover 按钮常显、tap 行为。
 * 不要用它做布局分支，也不要用屏宽做交互分支：触屏笔记本（有鼠标，不命中）
 * 和窄桌面窗口（命中屏宽、不命中触屏）是两个独立维度。
 *
 * 模块级单例：同一页面只需要一个 matchMedia 监听。
 */
const isTouch = ref(false);
let mql: MediaQueryList | null = null;
let watcherCount = 0;

function apply(e: MediaQueryList | MediaQueryListEvent) {
  isTouch.value = e.matches;
}

function acquire() {
  if (typeof window === 'undefined') return;
  if (!mql) {
    mql = window.matchMedia(TOUCH_QUERY);
    apply(mql);
    mql.addEventListener('change', apply);
  }
  watcherCount += 1;
}

function release() {
  watcherCount -= 1;
  if (watcherCount > 0) return;
  mql?.removeEventListener('change', apply);
  mql = null;
}

export function useIsTouch() {
  acquire();
  onScopeDispose(release);
  return { isTouch: readonly(isTouch) as ComputedRef<boolean> };
}
