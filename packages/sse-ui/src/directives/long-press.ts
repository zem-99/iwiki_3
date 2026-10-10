import type { Directive } from 'vue';

type State = { dispose: () => void };
const states = new WeakMap<HTMLElement, State>();

/** Touch/pen hold opens an existing action menu. Scrolling and short taps stay native. */
export const longPress: Directive<HTMLElement> = {
  mounted(el) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pointer: number | undefined;
    let x = 0, y = 0, suppressUntil = 0;
    const cancel = () => { clearTimeout(timer); timer = undefined; pointer = undefined; };
    const state: State = { dispose: () => {} };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
      if (event.isPrimary === false || event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-long-press]') !== el) return;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [data-long-press-ignore]')) return;
      cancel(); pointer = event.pointerId; x = event.clientX; y = event.clientY;
      timer = setTimeout(() => {
        timer = undefined; suppressUntil = Date.now() + 1200;
        // Dispatch to the element so existing handlers receive target/currentTarget as on desktop.
        const menu = new MouseEvent('contextmenu', { clientX: x, clientY: y, bubbles: true, cancelable: true });
        if (target?.isConnected && el.contains(target)) target.dispatchEvent(menu);
      }, 500);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerId === pointer && Math.hypot(event.clientX - x, event.clientY - y) > 12) cancel();
    };
    const end = (event: PointerEvent) => { if (event.pointerId === pointer) cancel(); };
    const click = (event: MouseEvent) => {
      if (Date.now() < suppressUntil) { event.preventDefault(); event.stopImmediatePropagation(); suppressUntil = 0; }
    };
    // Native long-press context menus are redundant with the controlled menu; desktop right-click stays intact.
    const context = (event: MouseEvent) => {
      if (event.isTrusted && pointer !== undefined) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    };
    el.setAttribute('data-long-press', '');
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move, { passive: true });
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', cancel);
    el.addEventListener('click', click, true);
    el.addEventListener('contextmenu', context, true);
    state.dispose = () => {
      cancel(); el.removeAttribute('data-long-press');
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
      el.removeEventListener('pointerleave', cancel);
      el.removeEventListener('click', click, true); el.removeEventListener('contextmenu', context, true);
    };
    states.set(el, state);
  },
  beforeUnmount(el) { states.get(el)?.dispose(); states.delete(el); },
};
