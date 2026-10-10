import { computed, onScopeDispose, readonly, ref, type ComputedRef } from 'vue';
import { NARROW_QUERY, PHONE_QUERY } from '@/constants/breakpoints';

/**
 * 全局断点（模块级单例，所有调用方共享同一组 matchMedia 监听）。
 *
 * - isPhone：≤640px，手机竖屏
 * - isNarrowViewport：≤900px，与主布局的移动端断点一致（抽屉、底部 TabBar）
 * - isDesktop：其余
 *
 * 注意：这里只应驱动「布局」分支。交互分支（长按 / hover 显隐）用 useIsTouch()。
 */
const phone = ref(false);
const narrow = ref(false);

let phoneMql: MediaQueryList | null = null;
let narrowMql: MediaQueryList | null = null;
let watcherCount = 0;

function applyPhone(e: MediaQueryList | MediaQueryListEvent) {
  phone.value = e.matches;
}
function applyNarrow(e: MediaQueryList | MediaQueryListEvent) {
  narrow.value = e.matches;
}

function acquire() {
  if (typeof window === 'undefined') return;
  if (!phoneMql) {
    phoneMql = window.matchMedia(PHONE_QUERY);
    applyPhone(phoneMql);
    phoneMql.addEventListener('change', applyPhone);
  }
  if (!narrowMql) {
    narrowMql = window.matchMedia(NARROW_QUERY);
    applyNarrow(narrowMql);
    narrowMql.addEventListener('change', applyNarrow);
  }
  watcherCount += 1;
}

function release() {
  watcherCount -= 1;
  if (watcherCount > 0) return;
  phoneMql?.removeEventListener('change', applyPhone);
  narrowMql?.removeEventListener('change', applyNarrow);
  phoneMql = null;
  narrowMql = null;
}

export function useBreakpoint() {
  acquire();
  onScopeDispose(release);

  return {
    isPhone: readonly(phone) as ComputedRef<boolean>,
    isNarrowViewport: readonly(narrow) as ComputedRef<boolean>,
    isDesktop: computed(() => !narrow.value) as ComputedRef<boolean>,
  };
}
