<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import { useWikiStore, type WikiPage } from '@/stores/wiki';
import { api } from '@/services/api';
import { loadCourseContext, prefetchCourseContext } from '@/composables/course-resources/course-context-cache';

import DocCard from '@/components/DocCard.vue';
import { PAGE_TYPE_OPTIONS } from '@/types/page-type';
import CourseLibraryContent from '@/components/course-resources/CourseLibraryContent.vue';
import type { Course, CourseContext, CourseSearchResult } from '@/types/course-resources';

const route = useRoute();
const router = useRouter();
const wiki = useWikiStore();

const query = ref((route.query.q as string) || '');
const courseMode = computed(() => route.query.mode === 'courses');
const courseContext = shallowRef<CourseContext | null>(null);
const courseResults = ref<CourseSearchResult>({ courses: [], resources: [] });
const courseResourceSpaces = ref<Record<string,string>>({});
const courseLoading = ref(false), courseError = ref('');
let contextSeq = 0;
const results = ref<WikiPage[]>([]);
/** 作者候选（服务端按「权限 + 空间范围」返回，保证下拉稳定） */
const authors = ref<{ id: string; name: string }[]>([]);

// 筛选条件（from/to 为 datetime-local 本地时间字符串）
const fSpaceId = ref('');
const fAuthorId = ref('');
const fFrom = ref('');
const fTo = ref('');
/** 文档类型筛选：空=全部；类型清单与创建入口保持一致 */
const fPageType = ref('');

const RECENT_KEY = 'iwiki-recent-searches';
const MAX_RECENT = 8;
/** 最近搜索：纯本地偏好，按浏览器保存，登出不清（不含敏感数据） */
const recentSearches = ref<string[]>(readRecentSearches());

function readRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function rememberSearch(text: string) {
  const value = text.trim();
  if (!value) return;
  const next = [value, ...recentSearches.value.filter((x) => x !== value)].slice(0, MAX_RECENT);
  recentSearches.value = next;
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* 隐私模式下忽略 */ }
}

function clearRecentSearches() {
  recentSearches.value = [];
  try { localStorage.removeItem(RECENT_KEY); } catch { /* ignore */ }
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** 请求序号：快速输入时丢弃过期响应，避免旧结果覆盖新结果 */
let requestSeq = 0;

const spaceOptions = computed(() =>
  wiki.spaces
    .filter((s) => wiki.canViewSpace(s))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
);

const hasActiveFilters = computed(() =>
  Boolean(fSpaceId.value || fAuthorId.value || fFrom.value || fTo.value || fPageType.value)
);

function toIsoParam(value: string): string | undefined {
  // datetime-local 无时区，按本地时间解释后转 ISO，避免跨时区漂移
  return value ? new Date(value).toISOString() : undefined;
}

async function runSearch() {
  const text = query.value.trim();
  const seq = ++requestSeq;
  if (courseMode.value) {
    courseResults.value = { courses: [], resources: [] }; courseResourceSpaces.value = {};
    const library = courseContext.value?.library;
    if (!library) return;
    if (!text) {
      courseLoading.value = false;
      courseError.value = '';
      return;
    }
    courseLoading.value = true; courseError.value = '';
    try {
      // 板块内发起的搜索带上年级（courseGrade），服务端过滤跨年级课程（测试 #22）。
      const grade = typeof route.query.courseGrade === 'string' ? route.query.courseGrade : undefined;
      const data = await api.searchCourseLibrary(library.id, text, grade);
      const mappings: Record<string,string> = {};
      await Promise.all(data.resources.map(async resource => {
        try { await wiki.ensurePage(resource.pageId); const page = wiki.getPage(resource.pageId); if (page && wiki.canViewPage(page)) mappings[resource.id] = page.spaceId; } catch { /* No admitted native document link. */ }
        try { await wiki.ensurePage(resource.indexPageId); const page = wiki.getPage(resource.indexPageId); if (page && wiki.canViewPage(page)) mappings[`${resource.id}:course`] = page.spaceId; } catch { /* No admitted course document link. */ }
      }));
      if (seq !== requestSeq) return;
      courseResults.value = data; courseResourceSpaces.value = mappings;
    } catch { if (seq === requestSeq) courseError.value = '课程资源搜索不可用，请重试。'; }
    finally { if (seq === requestSeq) courseLoading.value = false; }
    return;
  }
  const filter = {
    spaceId: fSpaceId.value || undefined,
    authorId: fAuthorId.value || undefined,
    from: toIsoParam(fFrom.value),
    to: toIsoParam(fTo.value),
    pageType: fPageType.value || undefined,
  };
  if (!text && !hasActiveFilters.value) {
    results.value = [];
    authors.value = [];
    return;
  }
  try {
    const data = await api.searchPages(text, filter);
    if (seq !== requestSeq) return;
    results.value = data.pages;
    authors.value = data.authors ?? [];
    if (text) rememberSearch(text);
  } catch {
    if (seq !== requestSeq) return;
    results.value = [];
  }
}

watch([courseMode,() => route.query.courseSpaceId], async ([enabled,spaceId]) => {
  const seq = ++contextSeq;
  requestSeq++; courseContext.value = null; courseResults.value = { courses: [], resources: [] }; courseResourceSpaces.value = {}; courseError.value = ''; courseLoading.value = false;
  if (!enabled) { void runSearch(); return; }
  if (typeof spaceId !== 'string' || !spaceId) { courseError.value = '请从已登记的课程资源库进入课程搜索。'; return; }
  courseLoading.value = true;
  try {
    const context = await loadCourseContext(spaceId);
    if (seq !== contextSeq) return;
    if (!context.library) { courseError.value = '资料库不可用或无权访问。'; return; }
    courseContext.value = context;
  } catch { if (seq === contextSeq) courseError.value = '资料库不可用或无权访问。'; }
  finally { if (seq === contextSeq) { courseLoading.value = false; if (courseContext.value?.library) void runSearch(); } }
}, { immediate: true });
onBeforeUnmount(() => { contextSeq++; requestSeq++; if (timer) clearTimeout(timer); });
function openCourse(course: Course) { const spaceId = courseContext.value?.library?.gradeSpaceIds[course.grade]; if (spaceId) void router.push({ name:'page',params:{spaceId,pageId:course.indexPageId} }); }
/** 悬停搜索结果里的课程卡时预取该课程文档页上下文，点击后不再等“正在确认空间内容” */
function warmCourse(course: Course) { const spaceId = courseContext.value?.library?.gradeSpaceIds[course.grade]; if (spaceId && course.indexPageId) void prefetchCourseContext(spaceId, course.indexPageId); }
function changeSearchMode(mode: 'global' | 'courses') { void router.replace({ name:'search',query:{...route.query,mode:mode === 'courses' ? 'courses' : undefined} }); }

watch(query, () => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void runSearch(), 300);
}, { immediate: true });

function onFilterChange() {
  if (timer) clearTimeout(timer);
  void runSearch();
}

function resetFilters() {
  fSpaceId.value = '';
  fAuthorId.value = '';
  fFrom.value = '';
  fTo.value = '';
  fPageType.value = '';
  void runSearch();
}

function search() {
  const nextQ = query.value.trim();
  const existing = (route.query.q as string) ?? '';
  if (nextQ === existing) {
    void runSearch();
    return;
  }
  router.replace({ name: 'search', query: { ...route.query, q: nextQ } });
}

watch(
  () => route.query.q,
  (q) => {
    const nq = (q as string) || '';
    if (nq !== query.value) query.value = nq;
  }
);

function go(page: { spaceId: string; id: string }) {
  router.push({ name: 'page', params: { spaceId: page.spaceId, pageId: page.id } });
}

function applyRecent(text: string) {
  query.value = text;
  search();
}

const showResults = computed(
  () => query.value.trim() || hasActiveFilters.value
);
</script>

<template>
  <div class="iwiki-container iwiki-container--wide search-page">
    <div v-if="typeof route.query.courseSpaceId === 'string'" class="search-mode" aria-label="搜索范围">
      <button type="button" :aria-pressed="!courseMode" @click="changeSearchMode('global')">全站文档</button>
      <button type="button" :aria-pressed="courseMode" @click="changeSearchMode('courses')">课程资源</button>
    </div>
    <template v-if="courseMode">
      <CourseLibraryContent :courses="courseResults.courses" :query="query" :grade-space-ids="courseContext?.library?.gradeSpaceIds"
        :loading="courseLoading" :error="courseError" :warm-course="warmCourse" @search="query = $event; search()" @open-course="openCourse"
        @select-grade="grade => courseContext?.library && router.push({name:'space',params:{spaceId:grade ? courseContext.library.gradeSpaceIds[grade] : courseContext.library.rootSpaceId}})" />
      <section v-if="query.trim() && !courseError" class="course-search-resources" aria-label="相关资料">
        <h2>相关资料</h2><p v-if="!courseLoading && !courseResults.resources.length">暂无符合条件的资料。</p>
        <ul><li v-for="resource in courseResults.resources" :key="resource.id"><button type="button" :disabled="!courseResourceSpaces[resource.id]" @click="go({spaceId:courseResourceSpaces[resource.id],id:resource.pageId})">{{ resource.title }}</button><button type="button" :disabled="!courseResourceSpaces[`${resource.id}:course`]" @click="go({spaceId:courseResourceSpaces[`${resource.id}:course`],id:resource.indexPageId})">所属课程：{{ resource.courseName }}</button></li></ul>
      </section>
    </template>
    <template v-else>
    <h1 class="search-page__title">搜索</h1>

    <div class="docs-search">
      <svg class="docs-search__icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
      </svg>
      <input
        v-model="query"
        class="docs-search__input"
        placeholder="输入关键词，搜索标题与正文..."
        @keydown.enter="search"
      />
      <SlButton size="sm" @click="search">搜索</SlButton>
    </div>

    <!-- 最近搜索：只在还没有输入关键词时露出，避免干扰当前检索 -->
    <div v-if="!query.trim() && recentSearches.length" class="search-recent">
      <span class="search-recent__label">最近搜索</span>
      <button
        v-for="item in recentSearches"
        :key="item"
        type="button"
        class="search-recent__chip"
        @click="applyRecent(item)"
      >
        {{ item }}
      </button>
      <button type="button" class="search-recent__clear" @click="clearRecentSearches">清除</button>
    </div>

    <div class="search-filters">
      <select v-model="fSpaceId" class="search-filters__select" title="按空间筛选" @change="onFilterChange">
        <option value="">全部空间</option>
        <option v-for="s in spaceOptions" :key="s.id" :value="s.id">{{ s.name }}</option>
      </select>

      <select v-model="fAuthorId" class="search-filters__select" title="按作者筛选" @change="onFilterChange">
        <option value="">全部作者</option>
        <option v-for="a in authors" :key="a.id" :value="a.id">{{ a.name }}</option>
      </select>

      <select v-model="fPageType" class="search-filters__select" title="按文档类型筛选" @change="onFilterChange">
        <option value="">全部类型</option>
        <option v-for="option in PAGE_TYPE_OPTIONS" :key="option.type" :value="option.type">{{ option.label }}</option>
      </select>

      <div class="search-filters__time">
        <span class="search-filters__label">更新时间</span>
        <input v-model="fFrom" type="datetime-local" class="search-filters__date" @change="onFilterChange" />
        <span class="search-filters__tilde">~</span>
        <input v-model="fTo" type="datetime-local" class="search-filters__date" @change="onFilterChange" />
      </div>

      <button v-if="hasActiveFilters" class="search-filters__reset" @click="resetFilters">重置</button>
    </div>

    <p v-if="showResults" class="search-page__count">找到 {{ results.length }} 篇文档</p>

    <div v-if="showResults && results.length" class="docs-grid">
      <DocCard
        v-for="page in results"
        :key="page.id"
        :page="page"
        :space="wiki.getSpace(page.spaceId)"
        :query="query"
        @click="go(page)"
      />
    </div>

    <div v-else-if="showResults" class="search-empty">
      <p>没有符合条件的文档，试试更换关键词或筛选条件</p>
    </div>

    <div v-else class="search-empty">
      <p>输入关键词开始全文搜索，也可按空间 / 作者 / 类型 / 更新时间筛选</p>
    </div>
    </template>
  </div>
</template>

<style scoped>
.search-mode { display:flex; gap:10px; margin:12px 0; }
.search-mode button,.course-search-resources button { background:#fff; border:1px solid #b7d9ff; border-radius:5px; color:#087bff; padding:8px 14px; cursor:pointer; font:inherit; }
.search-mode button[aria-pressed=true] { background:#046af8; color:#fff; }
.course-search-resources { padding:25px 34px; background:#f8fcff; color:#173968; }
.course-search-resources h2 { font-size:23px; margin:0 0 18px; }
.course-search-resources ul { list-style:none; padding:0; }
.course-search-resources li { display:flex; flex-wrap:wrap; align-items:center; gap:16px; padding:12px 0; border-bottom:1px solid #e0effb; }
.course-search-resources span { color:#7183a7; font-size:14px; }
.course-search-resources button:disabled { opacity:.5; cursor:default; }
.search-page { padding-bottom: 3rem; }

.search-page__title { font-size: 1.75rem; font-weight: 700; margin: 0 0 1.5rem; letter-spacing: -0.02em; }

.search-page__count { font-size: 0.875rem; color: var(--iwiki-muted-fg); margin: 0 0 1rem; }

.docs-search {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.5rem 0.5rem 0.5rem 1rem;
  background: #fff;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius);
  margin-bottom: 0.75rem;
}

.docs-search__icon { color: var(--iwiki-muted-fg); }

.docs-search__input {
  flex: 1;
  border: none;
  outline: none;
  font-family: inherit;
  font-size: 0.9375rem;
  background: transparent;
}

.search-filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem 0.75rem;
  padding: 0.625rem 0.75rem;
  background: #fff;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius);
  margin-bottom: 1.5rem;
}

.search-filters__select,
.search-filters__date {
  font-family: inherit;
  font-size: 0.875rem;
  color: var(--iwiki-fg, #333);
  background: #fff;
  border: 1px solid var(--iwiki-border);
  border-radius: calc(var(--iwiki-radius) - 2px);
  padding: 0.3rem 0.5rem;
  outline: none;
}

.search-filters__select:hover,
.search-filters__date:hover { border-color: var(--iwiki-accent, #4a6cf7); }

.search-filters__time { display: inline-flex; align-items: center; gap: 0.35rem; }

.search-filters__label { font-size: 0.8125rem; color: var(--iwiki-muted-fg); }

.search-recent {
  display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem;
  margin: -0.75rem 0 1.25rem;
}
.search-recent__label { font-size: 0.8125rem; color: var(--iwiki-muted-fg); }
.search-recent__chip,
.search-recent__clear {
  padding: 0.25rem 0.6rem; border: 1px solid var(--iwiki-border);
  border-radius: 999px; background: var(--iwiki-card, #fff);
  color: inherit; font: inherit; font-size: 0.78rem; cursor: pointer;
}
.search-recent__chip:hover { border-color: var(--iwiki-accent, #4a6cf7); color: var(--iwiki-accent, #4a6cf7); }
.search-recent__clear { border-style: dashed; color: var(--iwiki-muted-fg); }

.search-filters__tilde { color: var(--iwiki-muted-fg); }

.search-filters__reset {
  border: none;
  background: transparent;
  color: var(--iwiki-muted-fg);
  font-size: 0.8125rem;
  cursor: pointer;
  padding: 0.2rem 0.4rem;
}

.search-filters__reset:hover { color: var(--iwiki-danger, #d9534f); }

.docs-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 1.25rem;
}

.search-empty {
  text-align: center;
  padding: 4rem 0;
  color: var(--iwiki-muted-fg);
}

/* ---- 移动端：筛选换行堆叠、日期控件占满、卡片单列 ---- */
@media (max-width: 640px) {
  .search-page__title { font-size: 1.375rem; margin-bottom: 1rem; }
  .course-search-resources { padding: 16px 14px; }
  .search-filters { align-items: stretch; flex-direction: column; }
  .search-filters__select,
  .search-filters__date { width: 100%; min-height: 2.4rem; }
  .search-filters__time { flex-wrap: wrap; }
  .search-filters__date { flex: 1 1 45%; min-width: 0; }
  .docs-search__input { font-size: 1rem; } /* ≥16px 防 iOS 聚焦自动放大 */
  .docs-grid { grid-template-columns: 1fr; gap: 0.75rem; }
}

/* 移动端适配（保留自 release 线） */
@media(max-width:900px){.search-page{padding:20px 16px 32px}.search-filters{flex-wrap:wrap;gap:10px}.search-filters__time{flex-wrap:wrap;width:100%}.search-filters__date{min-width:0;max-width:100%}.docs-search__input{min-width:0}.course-search-resources{padding:20px 16px}}
@media(max-width:640px){.search-page__title{font-size:24px;margin-bottom:16px}.docs-search{gap:8px}.docs-grid{grid-template-columns:minmax(0,1fr)}.search-filters{display:grid;grid-template-columns:minmax(0,1fr);width:100%}.search-filters__select{width:100%;max-width:100%;min-height:44px}.search-filters__time{display:grid;grid-template-columns:minmax(0,1fr)}.search-filters__tilde{display:none}.search-filters__date{width:100%;box-sizing:border-box;min-height:44px}.search-recent__chip{min-height:36px}.search-mode button{min-height:44px}.course-search-resources button{white-space:normal;overflow-wrap:anywhere}}
</style>
