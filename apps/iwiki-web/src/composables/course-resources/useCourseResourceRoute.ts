import { computed, watch } from 'vue';
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router';
import type { ResourceKind } from '@/types/course-resources';
import { parseCourseResourceKind } from '@/utils/course-resources/resource-view';

/** A view of the same managed document, never another resource/index registration. */
export function useCourseResourceRoute(route: Pick<RouteLocationNormalizedLoaded,'query'>, router: Pick<Router,'push'>, changed: () => void) {
  const focusedKind = computed(() => parseCourseResourceKind(route.query.courseType));
  watch(focusedKind, changed, {flush:'sync'});
  async function setFocusedKind(kind: ResourceKind | null) {
    if (kind !== null && !parseCourseResourceKind(kind)) return;
    if (kind === focusedKind.value) return;
    await router.push({query:{...route.query,courseType:kind ?? undefined}});
  }
  return {focusedKind,setFocusedKind};
}
