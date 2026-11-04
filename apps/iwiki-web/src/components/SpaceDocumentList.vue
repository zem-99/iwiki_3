<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/services/api';
import { onCatalogChange } from '@/services/websocket-client';
import type {
  SpaceDocument,
  SpaceDocumentFavorited,
  SpaceDocumentPublished,
  SpaceDocumentSort,
} from '@/types/document-list';
import type { Course, CourseContext, Grade, Resource, Teacher, RegisterResult } from '@/types/course-resources';
import { useCourseLibrary } from '@/composables/course-resources/useCourseLibrary';
import { useCoursePlaza } from '@/composables/course-resources/useCoursePlaza';
import { prefetchCourseContext } from '@/composables/course-resources/course-context-cache';
import { invalidateCoursePlaza } from '@/composables/course-resources/course-plaza-cache';
import { peekCourseLibrary } from '@/composables/course-resources/course-library-cache';
import CoursePlazaContent from '@/components/course-resources/CoursePlazaContent.vue';
import CourseProfile from '@/components/course-resources/CourseProfile.vue';
import {clearCourseContextCache} from '@/composables/course-resources/course-context-cache';
import {invalidateCourseLibrary} from '@/composables/course-resources/course-library-cache';
import CourseLibraryContent from '@/components/course-resources/CourseLibraryContent.vue';
import CourseContributionModal from '@/components/course-resources/CourseContributionModal.vue';

const props = defineProps<{ spaceId: string; courseContext?: CourseContext | null }>();
const router = useRouter();
const route = useRoute();
const registeredLibrary = computed(() => props.courseContext?.kind === 'library' ? props.courseContext.library : null);
const courseLibraryId = computed(() => registeredLibrary.value?.id ?? '');
/**
 * 挂载时回放上次成功加载的库快照：从课程文档页返回年级空间会重新挂载本组件，
 * 有快照时首帧就渲染课程卡，不再闪「正在加载课程资源…」。真实请求照发。
 */
const courseState = useCourseLibrary(courseLibraryId, api, { seed: peekCourseLibrary(registeredLibrary.value?.id) });
const homeSavedIds=ref<string[]>([]);let homeGeneration=0;
watch([courseLibraryId,()=>route.query.view,()=>props.spaceId],async([id])=>{const token=++homeGeneration;homeSavedIds.value=[];if(!id||route.query.view||props.spaceId!==registeredLibrary.value?.rootSpaceId)return;try{const p=await api.getCourseProfile(id);if(token===homeGeneration)homeSavedIds.value=p.savedCourseIds;}catch{}},{immediate:true});
const isMine=computed(()=>registeredLibrary.value&&props.spaceId===registeredLibrary.value.rootSpaceId&&route.query.view==='mine');
const uploadInitialCourse=ref(''),uploadCanCreate=ref(false);
const isPlaza = computed(() => Boolean(registeredLibrary.value && props.spaceId === registeredLibrary.value.rootSpaceId && route.query.view === 'plaza'));
const plazaState = useCoursePlaza(courseLibraryId, isPlaza, api);
const activeGrade = computed(() => {
  const library = registeredLibrary.value;
  return library && props.spaceId !== library.rootSpaceId
    ? (Object.entries(library.gradeSpaceIds).find(([, id]) => id === props.spaceId)?.[0] as Grade | undefined) ?? null : (['大一','大二','大三','大四','其他'].includes(String(route.query.grade))?route.query.grade as Grade:null);
});
watch([activeGrade, () => courseState.library.value?.id], ([grade, id]) => {
  if (id && grade !== courseState.query.value.grade) void courseState.setGrade(grade);
});
const contributionOpen = ref(false), contributionCourses = ref<Course[]>([]), contributionTeachers = ref<Teacher[]>([]);
const contributionNotice = ref('');
const contributionLoading = ref(false);
let contributionGeneration = 0;
watch(courseLibraryId, () => { contributionGeneration++; contributionOpen.value = false; contributionCourses.value = []; contributionTeachers.value = []; contributionNotice.value = ''; contributionLoading.value = false; });
async function openContribution(allowedIds?:string[]) {
  if (!courseLibraryId.value || contributionLoading.value) return;
  const id = courseLibraryId.value, generation = ++contributionGeneration;
  contributionLoading.value = true; contributionNotice.value = '';
  // 先开窗后取数：弹窗立即上屏并显示加载态，不再让用户等 6 连请求。
  contributionOpen.value = true;
  try {
    // listCourses 不带 grade 即全量，弹窗自己按年级分组：一次全量 + 一次教师列表即可。
    const [profile, teachers] = await Promise.all([api.getCourseProfile(id), api.listTeachers(id)]);
    const courses=profile.courses.filter(c=>(profile.identity.role==='teacher'||profile.identity.grants.some(g=>g.courseId===c.id))&&(!Array.isArray(allowedIds)||allowedIds.includes(c.id)));
    uploadCanCreate.value=profile.identity.role==='teacher';
    uploadInitialCourse.value=courses.length===1?courses[0].id:'';
    if (generation !== contributionGeneration || id !== courseLibraryId.value) return;
    contributionCourses.value = courses; contributionTeachers.value = teachers;
  } catch { if (generation === contributionGeneration) contributionNotice.value = '上传表单加载失败，请重试。'; }
  finally { if (generation === contributionGeneration) contributionLoading.value = false; }
}
function identityChanged(){clearCourseContextCache();invalidateCourseLibrary();invalidateCoursePlaza();window.location.reload();}
async function openPersonalPage(pageId:string){const {page}=await api.getPage(pageId);void router.push({name:'page',params:{spaceId:page.spaceId,pageId}});}
function openPersonalResource(r:Resource){void openPersonalPage(r.pageId);}
function managePersonalCourse(c:Course){const id=registeredLibrary.value?.gradeSpaceIds[c.grade];if(id)void router.push({name:'page',params:{spaceId:id,pageId:c.indexPageId},query:{courseMaintain:'1'}});}
function courseSearch(q: string) { const library = registeredLibrary.value; if (library) void router.push({ name: 'search', query: { q, mode: 'courses', courseSpaceId: library.rootSpaceId, ...(activeGrade.value ? { courseGrade: activeGrade.value } : {}) } }); }
function selectGrade(grade: Grade | null) { const library = registeredLibrary.value; const id = grade ? library?.gradeSpaceIds[grade] : library?.rootSpaceId; if (id) void router.push({ name: 'space', params: { spaceId: id } });else if(grade&&library)void router.push({name:'space',params:{spaceId:library.rootSpaceId},query:{grade}}); }
/** 悬停课程卡时预取该课程文档页的上下文：点击后页面不再等“正在确认空间内容” */
function warmCourse(course: Course) {
  const id = registeredLibrary.value?.gradeSpaceIds[course.grade];
  if (id && course.indexPageId) prefetchCourseContext(id, course.indexPageId);
}
function openCourse(course: Course) {
  const id = registeredLibrary.value?.gradeSpaceIds[course.grade];
  // 把已知课程对象随路由 state 带给文档页，让它先渲染页头与骨架，再等真实详情补齐
  if (id) void router.push({ name: 'page', params: { spaceId: id, pageId: course.indexPageId }, state: { course } });
}
function openContributionResource(resource: Resource) { const course = contributionCourses.value.find(c => c.id === resource.courseId); const id = ('grade' in resource ? registeredLibrary.value?.gradeSpaceIds[resource.grade as Grade] : undefined) ?? (course && registeredLibrary.value?.gradeSpaceIds[course.grade]); if (id) void router.push({ name: 'page', params: { spaceId: id, pageId: resource.pageId } }); }
function courseCreated(course: Course) { if (course.libraryId !== courseLibraryId.value) return; contributionCourses.value = [...contributionCourses.value.filter(c => c.id !== course.id), course]; void courseState.loadLibrary(activeGrade.value); }
function teacherCreated(teacher: Teacher) { if (teacher.libraryId === courseLibraryId.value) contributionTeachers.value = [...contributionTeachers.value.filter(t => t.id !== teacher.id), teacher]; }
function registered(result: RegisterResult) { if (!contributionCourses.value.some(c => c.id === result.resource.courseId)) return; contributionNotice.value = result.indexSync === 'pending' ? '资料已登记，课程索引待同步。' : '资料已登记。'; void courseState.loadLibrary(activeGrade.value); if (isPlaza.value) { invalidateCoursePlaza(courseLibraryId.value); void plazaState.load(1); } }

const PAGE_SIZE = 20;

const sort = ref<SpaceDocumentSort>('recent');
const published = ref<SpaceDocumentPublished>('all');
const favorited = ref<SpaceDocumentFavorited>('all');
const keyword = ref('');

const documents = ref<SpaceDocument[]>([]);
const total = ref(0);
const page = ref(1);
const loading = ref(false);
const error = ref<string | null>(null);
const truncated = ref(false);

/** 请求序号：快速输入 / 连续切换筛选时丢弃过期响应 */
let requestSeq = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

async function load(targetPage = 1) {
  if (registeredLibrary.value) { requestSeq++; documents.value = []; total.value = 0; loading.value = false; return; }
  const seq = ++requestSeq;
  loading.value = true;
  error.value = null;
  try {
    const data = await api.listSpaceDocuments(props.spaceId, {
      sort: sort.value,
      published: published.value,
      favorited: favorited.value,
      q: keyword.value,
      limit: PAGE_SIZE,
      offset: (targetPage - 1) * PAGE_SIZE,
    });
    if (seq !== requestSeq) return;
    documents.value = data.documents;
    total.value = data.total;
    page.value = targetPage;
    truncated.value = data.truncated;
  } catch (e) {
    if (seq !== requestSeq) return;
    documents.value = [];
    total.value = 0;
    error.value = e instanceof Error ? e.message : '加载文档列表失败';
  } finally {
    if (seq === requestSeq) loading.value = false;
  }
}

/** 搜索输入防抖，避免每敲一个字打一次接口 */
watch(keyword, () => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void load(1), 300);
});

// 排序 / 筛选改动立即重查；切换空间回到第一页
watch([sort, published, favorited], () => void load(1));
watch([() => props.spaceId, registeredLibrary], () => void load(1), { immediate: true });

/* ---- 实时刷新：其他端在任意空间增删改文档/权限时（全平台广播），防抖重查当前列表；
   广播事件低频且服务端按权限过滤，收到即刷可覆盖「子空间文档也列在本空间」的场景 ---- */
let unsubCatalog: (() => void) | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
async function refreshSoon() {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    refreshTimer = null;
    if (isPlaza.value) { await plazaState.load(); return; }
    const target = page.value || 1;
    await load(target);
    // 列表变短导致当前页越界（页首为空）时回到第一页
    if (seqEmptyAfterLoad(target)) void load(1);
  }, 400);
}
function seqEmptyAfterLoad(target: number): boolean {
  return target > 1 && documents.value.length === 0 && !error.value;
}
function onVisibilityChange() {
  if (document.visibilityState === 'visible') void refreshSoon();
}

onMounted(() => {
  unsubCatalog = onCatalogChange(() => void refreshSoon());
  document.addEventListener('visibilitychange', onVisibilityChange);
});

onBeforeUnmount(() => {
  contributionGeneration++;
  if (timer) clearTimeout(timer);
  if (refreshTimer) clearTimeout(refreshTimer);
  unsubCatalog?.();
  document.removeEventListener('visibilitychange', onVisibilityChange);
  requestSeq += 1;
});

const hasFilters = computed(
  () => Boolean(keyword.value.trim()) || published.value !== 'all' || favorited.value !== 'all'
);

function resetFilters() {
  keyword.value = '';
  published.value = 'all';
  favorited.value = 'all';
  sort.value = 'recent';
}

function open(doc: SpaceDocument) {
  router.push({ name: 'page', params: { spaceId: doc.spaceId, pageId: doc.id } });
}

/** 字节 → 易读大小；文档都是文本，按 UTF-8 字节数折算 */
function formatSize(bytes: number) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/** ISO → 本地「MM-DD HH:mm」，列表里够用且不占宽度 */
function formatTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
</script>

<template>
  <template v-if="registeredLibrary">
    <CourseProfile v-if="isMine" :library-id="registeredLibrary.id" :client="api" @upload="openContribution" @open-course="openCourse" @open-resource="openPersonalResource" @open-page="openPersonalPage" @manage-course="managePersonalCourse" @identity-changed="identityChanged" @catalog-changed="invalidateCourseLibrary();courseState.loadLibrary()"/>
    <CoursePlazaContent v-else-if="isPlaza" :resources="plazaState.resources.value" :total="plazaState.total.value" :page="plazaState.page.value" :page-size="plazaState.pageSize"
      :loading="plazaState.loading.value" :error="plazaState.error.value" :notice="contributionNotice" :filters="plazaState.filters.value" :grade-space-ids="registeredLibrary.gradeSpaceIds"
      :can-upload="false" :uploading="contributionLoading" @upload="openContribution" @filter="plazaState.setFilters" @paginate="plazaState.load" @retry="plazaState.load()" />
    <CourseLibraryContent v-else :saved-course-ids="homeSavedIds" :courses="courseState.courses.value" :active-grade="activeGrade" :grade-space-ids="registeredLibrary.gradeSpaceIds"
      :loading="courseState.loading.value" :error="courseState.error.value" :notice="contributionNotice || courseState.downloadNotice.value"
      :can-contribute="false" :query="courseState.query.value.q" :warm-grade="prefetchCourseContext" :warm-course="warmCourse" @select-grade="selectGrade" @open-course="openCourse" @search="courseSearch" @contribute="openContribution" />
    <CourseContributionModal v-model:open="contributionOpen" :client="api" :library="registeredLibrary" :courses="contributionCourses" :teachers="contributionTeachers"
      :options-loading="contributionLoading" :initial-course-id="uploadInitialCourse" :allow-catalog-creation="uploadCanCreate"
      @registered="registered" @course-created="courseCreated" @teacher-created="teacherCreated" @open-resource="openContributionResource" />
  </template>
  <div v-else class="doc-list">
    <div class="doc-list__toolbar">
      <input
        v-model="keyword"
        class="doc-list__search"
        type="search"
        placeholder="搜索文档标题或作者名"
        aria-label="搜索文档标题或作者名"
      />
      <select v-model="sort" class="doc-list__select" title="排序方式" aria-label="排序方式">
        <option value="recent">最近访问</option>
        <option value="updated">最近更新</option>
        <option value="size">文件大小</option>
        <option value="title">标题</option>
      </select>
      <select v-model="published" class="doc-list__select" title="发布状态" aria-label="发布状态">
        <option value="all">全部状态</option>
        <option value="published">已发布</option>
        <option value="draft">草稿</option>
      </select>
      <select v-model="favorited" class="doc-list__select" title="收藏筛选" aria-label="收藏筛选">
        <option value="all">全部文档</option>
        <option value="yes">已收藏</option>
        <option value="no">未收藏</option>
      </select>
      <button
        v-if="hasFilters || sort !== 'recent'"
        type="button"
        class="doc-list__reset"
        @click="resetFilters"
      >
        重置
      </button>
      <span class="doc-list__count">{{ total }} 篇</span>
    </div>

    <p v-if="loading" class="doc-list__hint">加载中…</p>
    <p v-else-if="error" class="doc-list__hint doc-list__hint--error">{{ error }}</p>
    <p v-else-if="!documents.length" class="doc-list__hint">没有符合条件的文档</p>

    <ul v-else class="doc-list__rows iwiki-surface">
      <li v-for="doc in documents" :key="doc.id">
        <button type="button" class="doc-list__row" :title="doc.title" @click="open(doc)">
          <span class="doc-list__icon" aria-hidden="true">▤</span>
          <span class="doc-list__main">
            <span class="doc-list__title">
              {{ doc.title || '无标题文档' }}
              <span v-if="doc.aiGenerated" class="doc-list__tag doc-list__tag--ai" title="由 AI Agent 生成">AI</span>
              <span v-if="doc.pinned" class="doc-list__tag doc-list__tag--pin">置顶</span>
              <span v-else-if="doc.favorited" class="doc-list__tag">已收藏</span>
              <span v-if="!doc.published" class="doc-list__tag doc-list__tag--draft">草稿</span>
            </span>
            <span class="doc-list__meta">
              <span v-if="doc.spaceName && doc.spaceId !== spaceId">{{ doc.spaceName }}</span>
              <span>{{ doc.editorName || '未知作者' }}</span>
              <span>{{ formatSize(doc.sizeBytes) }}</span>
              <span v-if="doc.lastViewedAt">最近访问 {{ formatTime(doc.lastViewedAt) }}</span>
              <span v-else>未访问过</span>
            </span>
          </span>
          <span class="doc-list__arrow" aria-hidden="true">→</span>
        </button>
      </li>
    </ul>

    <div v-if="total > PAGE_SIZE" class="doc-list__pager">
      <SlPagination
        :page="page"
        :page-size="PAGE_SIZE"
        :total="total"
        :disabled="loading"
        @update:page="(p: number) => load(p)"
      />
    </div>

    <p v-if="truncated" class="doc-list__hint">
      文档数量超过 5000 篇，列表只覆盖扫描到的部分，请用搜索或筛选缩小范围。
    </p>
  </div>
</template>

<style scoped>
.doc-list__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.625rem;
}
.doc-list__search {
  flex: 1 1 14rem;
  min-width: 10rem;
  padding: 0.4rem 0.65rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius-sm, 6px);
  background: var(--iwiki-card);
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.8rem;
}
.doc-list__select {
  padding: 0.4rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius-sm, 6px);
  background: var(--iwiki-card);
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.8rem;
}
.doc-list__reset {
  padding: 0.35rem 0.6rem;
  border: 1px solid var(--iwiki-primary-border);
  border-radius: 999px;
  background: var(--iwiki-card);
  color: var(--iwiki-primary);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}
.doc-list__count {
  margin-left: auto;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.doc-list__hint {
  margin: 0.5rem 0;
  font-size: 0.8rem;
  color: var(--iwiki-muted-fg);
}
.doc-list__hint--error { color: var(--iwiki-danger, #b91c1c); }
.doc-list__rows {
  list-style: none;
  margin: 0;
  padding: 0;
  overflow: hidden;
}
.doc-list__row {
  width: 100%;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.65rem;
  padding: 0.7rem 1rem;
  border: 0;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.doc-list__rows li:last-child .doc-list__row { border-bottom: 0; }
.doc-list__row:hover { background: var(--iwiki-primary-soft); }
.doc-list__icon { color: var(--iwiki-primary); }
.doc-list__main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
.doc-list__title {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  min-width: 0;
  font-size: 0.875rem;
  color: var(--iwiki-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.doc-list__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  font-size: 0.72rem;
  color: var(--iwiki-muted-fg);
}
.doc-list__meta > span + span::before {
  content: '·';
  margin-right: 0.5rem;
}
.doc-list__tag {
  padding: 0.02rem 0.35rem;
  border: 1px solid var(--iwiki-primary-border);
  border-radius: 999px;
  font-size: 0.66rem;
  color: var(--iwiki-primary);
}
.doc-list__tag--pin { background: var(--iwiki-primary-soft); }
.doc-list__tag--ai {
  border-color: color-mix(in srgb, #7c3aed 45%, transparent);
  color: #7c3aed;
  background: color-mix(in srgb, #7c3aed 8%, transparent);
}
.doc-list__tag--draft {
  border-color: var(--iwiki-warning, #b45309);
  color: var(--iwiki-warning, #b45309);
}
.doc-list__arrow { color: var(--iwiki-muted-fg); font-size: 0.85rem; }
.doc-list__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 0.75rem;
}
@media (max-width: 760px) {
  .doc-list__count { margin-left: 0; }
  .doc-list__meta > span + span::before { content: ''; margin: 0; }
}
</style>
