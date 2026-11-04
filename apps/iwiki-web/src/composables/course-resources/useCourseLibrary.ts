import { computed, getCurrentScope, onScopeDispose, readonly, ref, shallowReadonly, shallowRef, watch, type Ref } from 'vue';
import type { Course, CourseClient, CourseDetail, CourseSearchResult, Grade, LibraryDto, Resource, Semester, Teacher } from '@/types/course-resources';
import { createSelectionState, reduceSelection } from '@/utils/course-resources-selection';
import { rememberCourseLibrary, type CourseLibrarySnapshot } from './course-library-cache';
export type CourseFilters = { teacherId: string; year: number | null; semester: Semester | '' };
export type LibraryQuery = { grade: Grade | null; q: string };
export type CourseQueryStatus = 'idle' | 'loading' | 'ready' | 'denied' | 'error';
const emptyFilters = (): CourseFilters => ({ teacherId: '', year: null, semester: '' });

export type CourseLibraryOptions = {
    /**
     * 挂载前已经加载过的同一资料库快照：同步上屏，避免跨路由返回时闪一次
     * 「正在加载课程资源…」。只影响首帧，真实请求照发、结果回来覆盖。
     * 不传（含全部单元测试）时行为与从前完全一致。
     */
    seed?: CourseLibrarySnapshot | null;
};
/** Query orchestration only. The injected client is the frozen T4 client; native mounting belongs to T8. */
export function useCourseLibrary(libraryId: Ref<string>, client: CourseClient, options: CourseLibraryOptions = {}) {
  const library = shallowRef<LibraryDto | null>(null);
  const courses = shallowRef<Course[]>([]);
  const libraryTeachers = shallowRef<Teacher[]>([]);
  const detail = shallowRef<CourseDetail | null>(null);
  const searchResult = shallowRef<CourseSearchResult | null>(null);
  const filters = ref<CourseFilters>(emptyFilters());
  const query = ref<LibraryQuery>({ grade: null, q: '' });
  const selection = ref(createSelectionState());
  const requestedCourseId = ref<string | null>(null);
  const explicitDownloadableIds = shallowRef<readonly string[] | null>(null);
  const libraryStatus = ref<CourseQueryStatus>('idle');
  const courseStatus = ref<CourseQueryStatus>('idle');
  const searchStatus = ref<CourseQueryStatus>('idle');
  const libraryError = ref<string | null>(null);
  const courseError = ref<string | null>(null);
  const searchError = ref<string | null>(null);
  let libraryGeneration = 0, courseGeneration = 0, searchGeneration = 0, disposed = false;
  const currentCourse = computed(() => detail.value?.course ?? null);
  const teachers = computed(() => detail.value?.teachers ?? []);
  const allResources = computed(() => {
    const seen = new Set<string>();
    return (detail.value?.resources ?? []).filter(resource => {
      if (resource.status !== 'active' || resource.courseId !== currentCourse.value?.id || seen.has(resource.id)) return false;
      seen.add(resource.id); return true;
    });
  });
  // Keep the authorized server's DTO order; the presentation must not introduce another comparator.
  const resources = computed(() => allResources.value.filter(resource =>
    (!filters.value.teacherId || resource.teacherId === filters.value.teacherId) &&
    (filters.value.year === null || resource.year === filters.value.year) &&
    (!filters.value.semester || resource.semester === filters.value.semester)));
  const yearOptions = computed(() => [...new Set(allResources.value.map(resource => resource.year))].sort((a,b) => b-a));
  const downloadableIds = computed(() => library.value?.enabled && library.value.attachmentMode === 'verified'
    ? resources.value.filter(resource => Number.isSafeInteger(resource.sizeBytes) && resource.sizeBytes >= 0 &&
      (explicitDownloadableIds.value === null || explicitDownloadableIds.value.includes(resource.id))).map(resource => resource.id)
    : []);
  const selectedResources = computed(() => resources.value.filter(resource => selection.value.selectedIds.includes(resource.id) && downloadableIds.value.includes(resource.id)));
  const selectedCount = computed(() => selectedResources.value.length);
  const selectedSizeBytes = computed(() => selectedResources.value.reduce((total,resource) => total + resource.sizeBytes,0));
  const indexSync = computed(() => detail.value?.indexSync ?? null);
  const syncNotice = computed(() => indexSync.value === 'pending' ? '课程索引正在同步，已登记资料仍可浏览。' : null);
  const downloadNotice = computed(() => library.value?.attachmentMode === 'blocked' ? '附件平台授权尚未验证，暂不可下载原文件。' : null);
  const status = computed(() => requestedCourseId.value ? courseStatus.value : query.value.q ? searchStatus.value : libraryStatus.value);
  const error = computed(() => requestedCourseId.value ? courseError.value : query.value.q ? searchError.value : libraryError.value);
  const loading = computed(() => [libraryStatus.value,courseStatus.value,searchStatus.value].includes('loading'));
  const searchResources = computed(() => searchResult.value?.resources ?? []);
  function clearCourse(id: string | null, libraryChanged = false) {
    selection.value = reduceSelection(selection.value,libraryChanged ? { type: 'library-changed' } : { type: 'course-changed', courseId: id });
    detail.value = null; requestedCourseId.value = id; filters.value = emptyFilters(); explicitDownloadableIds.value = null;
    courseError.value = null; courseStatus.value = 'idle';
  }
  function failure(reason: unknown): { status: CourseQueryStatus; message: string } {
    const e = reason as { status?: number; detail?: { code?: string } } | null;
    const denied = e?.detail?.code === 'FORBIDDEN' || [401,403,404].includes(e?.status ?? 0);
    return denied ? { status: 'denied', message: '资料不可用或无权访问。' } : { status: 'error', message: '课程资料加载失败，请重试。' };
  }
  const reconcileSelection = () => { selection.value = reduceSelection(selection.value,{ type: 'resources-reconciled', eligibleIds: downloadableIds.value }); };
  const stopEligibilityWatch = watch(downloadableIds,reconcileSelection,{ flush: 'sync' });
  /** 一次性播种：只用于首次挂载，之后由真实响应接管。 */
  let pendingSeed = options.seed ?? null;
  function applySeed(id: string): void {
    const snapshot = pendingSeed;
    pendingSeed = null;
    if (!snapshot || snapshot.library.id !== id) return;
    library.value = snapshot.library;
    // 与真实响应同一套过滤：始终取全量课程，年级由视图本地过滤。
    courses.value = snapshot.courses.filter(course => course.libraryId === id);
    libraryTeachers.value = snapshot.teachers.filter(teacher => teacher.libraryId === id);
    libraryStatus.value = 'ready';
  }
  async function loadLibrary(grade: Grade | null = query.value.grade): Promise<void> {
    if (disposed) return;
    const generation = ++libraryGeneration, id = libraryId.value;
    ++courseGeneration; const searchToken = ++searchGeneration;
    clearCourse(null,true); library.value = null; courses.value = []; libraryTeachers.value = []; searchResult.value = null;
    query.value = { grade, q: '' }; libraryError.value = null; searchError.value = null; searchStatus.value = 'idle';
    libraryStatus.value = id ? 'loading' : 'idle';
    if (!id) return;
    // 同步回放上次成功结果：首帧即有课程卡，不再闪「正在加载课程资源…」。
    // 状态仍会走完下面这次真实请求，所以 loading / denied / 权限语义不变。
    applySeed(id);
    try {
      // 始终取全量课程：年级切换由视图按 activeGrade 本地过滤（CourseLibraryContent:24），
      // 一个资料库只请求一次课程列表，进年级不再重发同一批数据。
      const [config,items,people] = await Promise.all([client.getCourseLibrary(id),client.listCourses(id),client.listTeachers(id)]);
      if (disposed || generation !== libraryGeneration || id !== libraryId.value) return;
      if (config.id !== id || !config.enabled) throw { status: 404 };
      library.value = config; if (searchToken === searchGeneration && !query.value.q) courses.value = items.filter(course => course.libraryId === id); libraryTeachers.value = people.filter(teacher => teacher.libraryId === id);
      libraryStatus.value = 'ready';
      // 记住这次成功结果，供下次挂载播种（跨路由返回时首帧不闪加载态）。
      rememberCourseLibrary({ library: config, courses: items.filter(course => course.libraryId === id), teachers: people.filter(teacher => teacher.libraryId === id) });
    } catch (reason) {
      if (disposed || generation !== libraryGeneration || id !== libraryId.value) return;
      ++courseGeneration; ++searchGeneration; clearCourse(null,true); library.value = null; courses.value = []; libraryTeachers.value = []; searchResult.value = null;
      query.value = { ...query.value,q: '' };
      const result = failure(reason); libraryStatus.value = result.status; libraryError.value = result.message; searchStatus.value = 'idle';
    }
  }
  async function loadCourse(id: string): Promise<void> {
    if (disposed) return;
    const generation = ++courseGeneration, libraryToken = libraryGeneration, context = libraryId.value;
    ++searchGeneration; searchStatus.value = 'idle'; clearCourse(id || null);
    if (!id || !context) return;
    courseStatus.value = 'loading';
    try {
      const result = await client.getCourse(id);
      if (disposed || generation !== courseGeneration || libraryToken !== libraryGeneration || context !== libraryId.value) return;
      if (result.course.id !== id || result.course.libraryId !== context) throw new Error('Mismatched course context');
      detail.value = result; courseStatus.value = 'ready';
    } catch (reason) {
      if (disposed || generation !== courseGeneration || libraryToken !== libraryGeneration || context !== libraryId.value) return;
      detail.value = null; explicitDownloadableIds.value = null; reconcileSelection();
      const result = failure(reason); courseStatus.value = result.status; courseError.value = result.message;
      if (result.status === 'denied') {
        // Cached list/search DTOs are no longer admitted. Invalidate pending library
        // and search responses too, so they cannot restore the denied titles later.
        ++libraryGeneration; ++searchGeneration;
        courses.value = []; libraryTeachers.value = []; searchResult.value = null;
        libraryStatus.value = 'denied'; libraryError.value = result.message;
        searchStatus.value = 'idle'; searchError.value = null;
      }
    }
  }
  async function search(text: string): Promise<void> {
    if (disposed) return;
    const q = text.trim();
    if (!q) { await loadLibrary(); return; }
    const generation = ++searchGeneration, libraryToken = libraryGeneration, context = libraryId.value;
    ++courseGeneration; clearCourse(null); query.value = { ...query.value,q }; courses.value = []; searchResult.value = null;
    searchError.value = null; searchStatus.value = context ? 'loading' : 'idle';
    if (!context) return;
    try {
      const result = await client.searchCourseLibrary(context,q,query.value.grade??undefined);
      if (disposed || generation !== searchGeneration || libraryToken !== libraryGeneration || context !== libraryId.value) return;
      courses.value = result.courses.filter(course => course.libraryId === context);
      searchResult.value = { courses: courses.value, resources: result.resources.filter(resource => resource.status === 'active') };
      searchStatus.value = 'ready';
    } catch (reason) {
      if (disposed || generation !== searchGeneration || libraryToken !== libraryGeneration || context !== libraryId.value) return;
      courses.value = []; searchResult.value = null;
      const result = failure(reason); searchStatus.value = result.status; searchError.value = result.message;
    }
  }
  function setFilters(patch: Partial<CourseFilters>): void {
    const next = { ...filters.value,...patch };
    if (next.teacherId === filters.value.teacherId && next.year === filters.value.year && next.semester === filters.value.semester) return;
    // Clear first, so the synchronous eligibility watcher cannot replace the readable context notice.
    selection.value = reduceSelection(selection.value,{ type: 'filters-changed' }); filters.value = next;
  }
  function toggleResource(id: string): void { selection.value = reduceSelection(selection.value,{ type: 'resource-toggled', id, eligibleIds: downloadableIds.value }); }
  function clearSelection(): void { selection.value = reduceSelection(selection.value,{ type: 'cleared' }); }
  function setDownloadableIds(ids: readonly string[]): void { explicitDownloadableIds.value = [...new Set(ids)]; }
  function reconcileResources(items: Resource[]): void { if (detail.value) detail.value = { ...detail.value,resources: items }; }
  function downloadSelection(download: (ids: string[]) => unknown): boolean {
    reconcileSelection();
    if (!selection.value.selectedIds.length) return false;
    download([...selection.value.selectedIds]); return true;
  }
  const stopLibraryWatch = watch(libraryId,() => { void loadLibrary(null); },{ immediate: true, flush: 'sync' });
  function dispose(): void { disposed = true; ++libraryGeneration; ++courseGeneration; ++searchGeneration; stopLibraryWatch(); stopEligibilityWatch(); }
  if (getCurrentScope()) onScopeDispose(dispose);
  return { canUpload:computed(()=>detail.value?.canUpload===true),manageableResourceIds:computed(()=>detail.value?.manageableResourceIds??[]),canMaintain:computed(()=>detail.value?.canMaintain===true),library: shallowReadonly(library), courses: shallowReadonly(courses), libraryTeachers: shallowReadonly(libraryTeachers), currentCourse,
    teachers, allResources, resources, yearOptions, downloadableIds, selection: readonly(selection), selectedResources, selectedCount, selectedSizeBytes,
    filters: readonly(filters), query: readonly(query), searchResult: shallowReadonly(searchResult), searchResources, indexSync, syncNotice, downloadNotice,
    status, error, loading, loadLibrary, loadCourse, search,
    /**
     * 年级只影响本地过滤：全量课程已在 courses 中，切换年级不再触发任何请求，
     * 因此也就不会出现“正在加载课程资源…”的中间态。
     */
    setGrade: (grade: Grade | null) => { if (query.value.grade !== grade || query.value.q) query.value = { grade, q: '' }; },
    setFilters, toggleResource,
    clearSelection, setDownloadableIds, reconcileResources, downloadSelection, dispose };
}
export type CourseLibraryState = ReturnType<typeof useCourseLibrary>;
