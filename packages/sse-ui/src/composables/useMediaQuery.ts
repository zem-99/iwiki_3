import { onMounted, onBeforeUnmount, ref, readonly } from 'vue';

export function useMediaQuery(query: string) {
  const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query) : undefined;
  const matches = ref(media?.matches ?? false);
  const update = () => { matches.value = media?.matches ?? false; };
  onMounted(() => { update(); media?.addEventListener('change', update); });
  onBeforeUnmount(() => media?.removeEventListener('change', update));
  return readonly(matches);
}

export function useIsTouch() {
  return useMediaQuery('(hover: none) and (pointer: coarse)');
}
