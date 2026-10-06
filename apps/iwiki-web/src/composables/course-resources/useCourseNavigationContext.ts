import { computed, onScopeDispose, shallowRef, watch, type Ref } from 'vue';
import type { CourseContext } from '../../types/course-resources';

type NavigationRoute = { name: string; spaceId?: string; pageId?: string };

/** Only registered course-module pages receive the course navigation shell. */
export function useCourseNavigationContext(
  route: Ref<NavigationRoute>,
  loadContext: (spaceId: string, pageId?: string) => Promise<CourseContext>,
) {
  const context = shallowRef<CourseContext | null>(null);
  const library = computed(() => context.value?.library ?? null);
  const rootSpaceId = computed(() => library.value?.rootSpaceId ?? null);
  const shellActive = computed(() => Boolean(rootSpaceId.value));
  let generation = 0;
  watch([() => route.value.name, () => route.value.spaceId, () => route.value.pageId], async ([name, spaceId, pageId]) => {
    const current = { name, spaceId, pageId };
    const request = ++generation;
    context.value = null;
    if (!current.spaceId || !['space', 'page'].includes(current.name)) return;
    try {
      const result = await loadContext(current.spaceId, current.pageId);
      if (request !== generation || !result.library?.enabled) return;
      const admitted = current.name === 'space' ? result.kind === 'library' : result.kind === 'course' || result.kind === 'resource';
      if (admitted) context.value = result;
    } catch {
      // An unavailable context must not reuse another library's navigation.
    }
  }, { immediate: true, flush: 'sync' });
  onScopeDispose(() => { generation++; });
  return { rootSpaceId, library, shellActive };
}
