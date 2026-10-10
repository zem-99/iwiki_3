import { ref } from 'vue';
import rules from '@/data/product-rules.json';

const open = ref(false);
const activeUserId = ref('');
const dismissedInSession = new Set<string>();
export const productRulesStorageKey = (userId: string) => `iwiki:product-rules:${rules.version}:dismissed:${encodeURIComponent(userId)}`;

export function useProductRules() {
  function maybeAutoOpen(userId: string, blocked = false) {
    if (activeUserId.value !== userId) { open.value = false; activeUserId.value = userId; }
    if (!userId || blocked || open.value) return;
    const key = productRulesStorageKey(userId);
    if (dismissedInSession.has(key)) return;
    try { if (localStorage.getItem(key) === '1') return; } catch { /* Storage may be disabled; session state still works. */ }
    open.value = true;
  }
  function closeRules() {
    if (open.value && activeUserId.value) {
      const key = productRulesStorageKey(activeUserId.value);
      dismissedInSession.add(key);
      try { localStorage.setItem(key, '1'); } catch { /* Dismissal must never block closing. */ }
    }
    open.value = false;
  }
  return { open, maybeAutoOpen, openRules: () => { open.value = true; }, closeRules };
}
