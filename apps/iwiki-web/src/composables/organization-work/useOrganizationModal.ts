import { getCurrentScope, nextTick, onScopeDispose, watch } from 'vue';
import type { Ref } from 'vue';

const FOCUS_CONTROLS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface OrganizationModalOptions {
  /** Pointer-only outside-close surface; the rest of the background stays inert. */
  dismissBackdrop?: () => HTMLElement | null;
}

export function useOrganizationModal(open: () => boolean, container: Ref<HTMLElement | null>, onClose: () => void, options: OrganizationModalOptions = {}) {
  let returnFocus: HTMLElement | null = null;
  let background = new Map<HTMLElement, boolean>();

  function controls() {
    if (!container.value) return [];
    return Array.from(container.value.querySelectorAll<HTMLElement>(FOCUS_CONTROLS)).filter(element => {
      // A disabled fieldset also disables its descendants (except its first
      // legend). Own [disabled] attributes alone do not identify usable controls.
      if (element.tabIndex < 0 || element.matches(':disabled')) return false;
      for (let current: HTMLElement | null = element; current; current = current.parentElement) {
        const style = window.getComputedStyle(current);
        if (current.hidden || current.inert || style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      }
      return true;
    });
  }

  function setBackground(active: boolean) {
    if (!document.body) return;
    if (active) {
      background = new Map();
      const modal = container.value;
      const dismissBackdrop = options.dismissBackdrop?.();
      const ancestors = new Set<HTMLElement>();
      for (let parent = modal?.parentElement; parent && parent !== document.body; parent = parent.parentElement)
        ancestors.add(parent);
      const apply = (element: HTMLElement) => {
        for (const child of Array.from(element.children)) {
          if (!(child instanceof HTMLElement) || child === modal || child === dismissBackdrop) continue;
          if (ancestors.has(child)) {
            apply(child);
            continue;
          }
          background.set(child, child.inert);
          child.inert = true;
        }
      };
      apply(document.body);
      return;
    }
    for (const [element, previouslyInert] of background) element.inert = previouslyInert;
    background.clear();
  }

  async function focusInitial() {
    await nextTick();
    if (!open() || !container.value) return;
    setBackground(true);
    const initial = controls()[0] ?? container.value;
    initial?.focus({ preventScroll: true });
  }

  watch(open, active => {
    if (active) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      void focusInitial();
      return;
    }
    setBackground(false);
    void nextTick().then(() => {
      if (open()) return;
      returnFocus?.focus({ preventScroll: true });
      returnFocus = null;
    });
  }, { immediate: true });

  if (getCurrentScope()) onScopeDispose(() => {
    setBackground(false);
    returnFocus = null;
  });

  function handleKeydown(event: KeyboardEvent) {
    if (!open()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !container.value) return;
    const items = controls();
    if (!items.length) {
      event.preventDefault();
      container.value.focus({ preventScroll: true });
      return;
    }
    const first = items[0], last = items[items.length - 1], active = document.activeElement;
    if (!active || !container.value.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus({ preventScroll: true });
      return;
    }
    if (event.shiftKey && (active === first || active === container.value)) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    }
    else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  return { handleKeydown };
}
