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
  /**
   * 同一课程库内导航（年级空间 ⇄ 课程资料根 ⇄ 广场）时先保留当前导航，
   * 等新上下文回来再替换：否则每次点击都会先收起侧栏再展开，看起来像闪屏。
   * 跨库 / 非课程空间则立即清空，绝不复用另一个库的导航。
   */
  function covers(candidate: CourseContext | null, spaceId: string): boolean {
    const current = candidate?.library;
    if (!current) return false;
    return current.rootSpaceId === spaceId || Object.values(current.gradeSpaceIds).includes(spaceId);
  }
  watch(route, async current => {
    const request = ++generation;
    if (!current.spaceId || !['space', 'page'].includes(current.name)) {
      context.value = null;
      return;
    }
    if (!covers(context.value, current.spaceId)) context.value = null;
    try {
      const result = await loadContext(current.spaceId, current.pageId);
      if (request !== generation || !result.library?.enabled) return;
      const admitted = current.name === 'space' ? result.kind === 'library' : result.kind === 'course' || result.kind === 'resource';
      context.value = admitted ? result : null;
    } catch {
      // An unavailable context must not reuse another library's navigation.
      if (request === generation) context.value = null;
    }
  }, { immediate: true, flush: 'sync' });
  onScopeDispose(() => { generation++; });
  return { rootSpaceId, library, shellActive };
}
