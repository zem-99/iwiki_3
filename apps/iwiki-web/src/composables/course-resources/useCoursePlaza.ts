import { onScopeDispose, readonly, ref, shallowRef, watch, type Ref } from 'vue';
import type { CourseApiMethods, PlazaQuery, PlazaResource } from '../../types/course-resources';
export function useCoursePlaza(libraryId: Ref<string>, active: Ref<boolean>, client: Pick<CourseApiMethods, 'listCourseResources'>) {
  const resources = shallowRef<PlazaResource[]>([]), total = ref(0), page = ref(1);
  const loading = ref(false), error = ref<string | null>(null);
  const filters = ref<PlazaQuery>({ q: '', grade: '', kind: '' });
  const pageSize = 20;
  let generation = 0, disposed = false;
  function clear() { resources.value = []; total.value = 0; error.value = null; loading.value = false; }
  async function load(targetPage = page.value) {
    const request = ++generation, id = libraryId.value;
    clear();
    if (disposed || !id || !active.value) return;
    loading.value = true;
    try {
      const result = await client.listCourseResources(id, { ...filters.value, limit: pageSize, offset: (targetPage - 1) * pageSize });
      if (disposed || request !== generation || id !== libraryId.value || !active.value) return;
      if (targetPage > 1 && !result.resources.length && result.total > 0) { await load(1); return; }
      resources.value = result.resources; total.value = result.total; page.value = targetPage;
    } catch (reason) {
      if (disposed || request !== generation || id !== libraryId.value || !active.value) return;
      error.value = [401, 403, 404].includes((reason as { status?: number })?.status ?? 0)
        ? '资料不可用或无权访问。' : '资料广场加载失败，请重试。';
    } finally { if (request === generation) loading.value = false; }
  }
  async function setFilters(patch: PlazaQuery) { filters.value = { ...filters.value, ...patch }; page.value = 1; await load(1); }
  watch([libraryId, active], ([id], [previousId]) => {
    generation++; clear(); page.value = 1;
    if (id !== previousId) filters.value = { q: '', grade: '', kind: '' };
    void load(1);
  }, { immediate: true, flush: 'sync' });
  onScopeDispose(() => { disposed = true; generation++; });
  return { resources, total, page, pageSize, loading, error, filters: readonly(filters), load, setFilters };
}
