<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { heritageApi, nameColor, tagColor } from './api';
import { useHeritageSession } from './store';
import type { WorkRecord, SourceChronology } from './types';
import { archiveLabel } from './archive-display';
import './library-shared.css';
import { groupSourceTimes, compareSourceTime, sourceTimeLabel } from './source-time';

const session = useHeritageSession();
const route = useRoute();
const router = useRouter();

const loading = ref(false);
const error = ref('');
interface LibraryItem extends SourceChronology, Pick<WorkRecord, 'id' | 'title' | 'organizationId' | 'departmentId' | 'tags' | 'authorName' | 'activityTitle' | 'updatedAt'> {
  kind: 'record' | 'archive';
  fileLabel: string;
  reflection?: string;
  reflectionTitle?: string;
}
const records = ref<LibraryItem[]>([]);
const search = ref(typeof route.query.search === 'string' ? route.query.search : '');
watch(() => route.query.search, value => { search.value = typeof value === 'string' ? value : ''; });
const layout = ref<'grid' | 'list'>('grid');
/** PRD：书房保留精选 + 全部资料，分类改为按部门，另有独立复盘成果池。 */
const pool = computed(() => route.query.pool === 'reflection');
const orgFilter = computed(() => (typeof route.query.org === 'string' ? route.query.org : ''));
const deptFilter = computed(() => (typeof route.query.dept === 'string' ? route.query.dept : ''));
const gradeFilter = computed(() => typeof route.query.grade === 'string' ? route.query.grade : '');
const isClasses = computed(() => session.organizationName(orgFilter.value) === '行政班');
const grades = computed(() => deptTabs.value.filter(item => !item.parentId));
const selectedGrade = computed(() => gradeFilter.value || deptTabs.value.find(item => item.id === deptFilter.value)?.parentId || '');
const classes = computed(() => deptTabs.value.filter(item => item.parentId === selectedGrade.value));
const tagFilter = computed(() => (typeof route.query.tag === 'string' ? route.query.tag : ''));

const orgTabs = computed(() => session.state.organizations);
const deptTabs = computed(() =>
  orgFilter.value ? session.departmentsOf(orgFilter.value) : [],
);

let requestId = 0;
async function load() {
  const current = ++requestId;
  loading.value = true;
  error.value = '';
  records.value = [];
  try {
    const filter = {
      organizationId: orgFilter.value || undefined,
      departmentId: deptFilter.value || (isClasses.value ? selectedGrade.value : '') || undefined,
      tag: tagFilter.value || undefined,
      search: search.value.trim().slice(0, 100) || undefined,
      limit: 100,
    };
    async function everyPage<T>(reader: (query: Record<string,unknown>) => Promise<T[]>): Promise<T[]> {
      const all:T[]=[];
      for(let offset=0;;offset+=100) {
        const batch=await reader({...filter,offset});
        if(current!==requestId) return [];
        all.push(...batch);
        if(batch.length<100) return all;
      }
    }
    const [work, archives] = await Promise.all([
      everyPage(pool.value ? heritageApi.reflections : heritageApi.library),
      pool.value ? Promise.resolve([]) : everyPage(heritageApi.libraryArchives),
    ]);
    if (current !== requestId) return;
    records.value = [
      ...work.map(record => ({...record,kind:'record' as const,fileLabel:record.files.length ? `${record.files.length} 附件` : '文稿'})),
      ...archives.map(doc => ({...doc,id:doc.id,kind:'archive' as const,title:archiveLabel(doc.title),organizationId:doc.organizationId,
        departmentId:doc.departmentId,tags:['策划案'],authorName:'组织资料',activityTitle:archiveLabel(doc.fileName),
        updatedAt:doc.createdAt,fileLabel:'原文件'})),
    ].sort(compareSourceTime);
  } catch (cause) {
    if (current === requestId) error.value = cause instanceof Error ? cause.message : '书房载入失败，请稍后重试。';
  } finally {
    if (current === requestId) loading.value = false;
  }
}

let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch([search, pool, orgFilter, deptFilter, tagFilter, gradeFilter], (_value, previous) => {
  if (searchTimer) clearTimeout(searchTimer);
  ++requestId;
  records.value = [];
  if (previous[0] !== search.value) {
    searchTimer = setTimeout(() => void load(), 350);
  } else {
    void load();
  }
});
watch(() => [session.state.loaded, session.state.user.id, session.state.isTeacher, session.state.isPlatformAdmin,
  session.state.memberships, session.state.linkedProfiles], () => {
  if (searchTimer) clearTimeout(searchTimer);
  if (session.state.loaded) void load();
  else { ++requestId; records.value = []; }
}, { immediate: true });
onBeforeUnmount(() => { ++requestId; if (searchTimer) clearTimeout(searchTimer); });

const academicGroups = computed(() => groupSourceTimes(records.value));

const featured = computed(() => records.value.slice(0, 4));
const knownTags = computed(() => {
  const counts = new Map<string, number>();
  for (const record of records.value) for (const tag of record.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([tag]) => tag);
});

function setQuery(patch: Record<string, string | undefined>) {
  router.replace({ query: { ...route.query, search:search.value || undefined, ...patch } });
}
const deptCount = (departmentId: string) => records.value.filter(item => item.departmentId === departmentId).length;
const recordPath = (record: LibraryItem) => record.kind === 'archive'
  ? { name:'bluehub-archive-doc',params:{docId:record.id},query:{...route.query,search:search.value || undefined,from:'library'} }
  : { name:'bluehub-document',params:{recordId:record.id} };
const authorInitial = (record: LibraryItem) => record.authorName.slice(-2);
</script>

<template>
  <div class="library-page">
    <header class="library-heading">
      <div><h1 class="bh-heading">{{ pool ? '复盘成果池' : '传承书房' }}</h1><p class="bh-lead">{{ pool ? '从这里回看大家的复盘成果：原文始终保存在作者的时间轴里，这里只是汇总入口。' : '汇集成员公开的时间轴记录，以及你有权查看的组织策划案。' }}</p></div>
      <RouterLink class="bh-button" :to="{ name: 'bluehub-library', query: pool ? {} : { pool: 'reflection' } }">{{ pool ? '← 返回全部资料' : '进入复盘成果池 →' }}</RouterLink>
    </header>

    <section v-if="!pool" class="reading-shelf" aria-label="本期书架">
      <div class="shelf-intro"><h2>本期精选</h2><a href="#library-collection">查看全部资料 <span aria-hidden="true">↓</span></a></div>
      <div v-if="featured.length" class="shelf-books">
        <RouterLink v-for="(record, index) in featured" :key="record.kind + record.id" class="shelf-book" :class="`shelf-book-${index}`" :style="{ '--cover-color': tagColor(record.tags[0] ?? record.organizationId) }" :to="recordPath(record)">
          <div class="book-topline"><span>{{ session.organizationName(record.organizationId) }}</span><span>{{ String(index + 1).padStart(2, '0') }}</span></div>
          <span class="cover-category">{{ session.departmentName(record.departmentId) || '组织记录' }}</span>
          <h3>{{ record.title }}</h3><span class="cover-rule"></span>
          <p>{{ record.authorName }} · {{ sourceTimeLabel(record) }}</p>
        </RouterLink>
      </div>
      <div v-else class="shelf-placeholder">书房的第一批资料，会从成员的时间轴记录里来。</div>
    </section>

    <section id="library-collection" class="library-collection" :aria-label="pool ? '复盘成果池' : '全部传承资料'">
      <div class="collection-title"><div><h2>{{ pool ? '复盘成果池' : '全部传承资料' }}</h2></div><span>{{ records.length }} 份可浏览{{ pool ? '复盘' : '资料' }}</span></div>

      <div class="category-tabs" aria-label="按组织筛选">
        <button :class="{ active: !orgFilter }" :aria-pressed="!orgFilter" @click="setQuery({ org: undefined, dept: undefined, grade: undefined })">全部组织<span>{{ records.length }}</span></button>
        <button v-for="org in orgTabs" :key="org.id" :class="{ active: orgFilter === org.id }" :aria-pressed="orgFilter === org.id" @click="setQuery({ org: org.id, dept: undefined, grade: undefined })">{{ org.name }}</button>
      </div>
      <div v-if="isClasses && deptTabs.length" class="class-filters">
        <label>年级<select aria-label="选择年级" class="bh-input" :value="selectedGrade" @change="setQuery({ grade: ($event.target as HTMLSelectElement).value || undefined, dept: undefined })">
          <option value="">全部年级</option><option v-for="grade in grades" :key="grade.id" :value="grade.id">{{ grade.name }}</option>
        </select></label>
        <label>班级<select aria-label="选择班级" class="bh-input" :value="deptFilter" :disabled="!selectedGrade" @change="setQuery({ dept: ($event.target as HTMLSelectElement).value || undefined })">
          <option value="">{{ selectedGrade ? '全部班级' : '请先选择年级' }}</option><option v-for="item in classes" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select></label>
      </div>
      <div v-else-if="deptTabs.length" class="category-tabs dept-tabs" aria-label="按部门筛选">
        <button :class="{ active: !deptFilter }" :aria-pressed="!deptFilter" @click="setQuery({ dept: undefined })">全部部门</button>
        <button v-for="dept in deptTabs" :key="dept.id" :class="{ active: deptFilter === dept.id }" :aria-pressed="deptFilter === dept.id" @click="setQuery({ dept: dept.id })">{{ dept.name }}<span>{{ deptCount(dept.id) }}</span></button>
      </div>

      <div class="collection-tools">
        <label class="library-search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg>
          <input v-model="search" type="search" :aria-label="pool ? '搜索复盘成果' : '搜索资料标题或正文'" :placeholder="pool ? '搜索复盘成果的关键词' : '搜索标题、正文关键词'">
        </label>
        <span class="result-count">{{ records.length }} 份结果</span>
        <div v-if="!pool" class="layout-toggle" aria-label="资料排列方式">
          <button :class="{ active: layout === 'grid' }" aria-label="封面排列" :aria-pressed="layout === 'grid'" @click="layout = 'grid'"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" aria-hidden="true"><rect x="2" y="2" width="6" height="6" rx="1"/><rect x="12" y="2" width="6" height="6" rx="1"/><rect x="2" y="12" width="6" height="6" rx="1"/><rect x="12" y="12" width="6" height="6" rx="1"/></svg></button>
          <button :class="{ active: layout === 'list' }" aria-label="列表排列" :aria-pressed="layout === 'list'" @click="layout = 'list'"><svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M6 4h12M6 10h12M6 16h12M2 4h1M2 10h1M2 16h1"/></svg></button>
        </div>
      </div>

      <div v-if="tagFilter || deptFilter" class="project-filter">
        <span>筛选：{{ [tagFilter ? `标签「${tagFilter}」` : '', deptFilter ? session.departmentName(deptFilter) : ''].filter(Boolean).join(' · ') }}</span>
        <button aria-label="清除筛选" @click="setQuery({ tag: undefined, dept: undefined })">清除 ×</button>
      </div>
      <div v-if="!tagFilter && knownTags.length" class="tag-cloud" aria-label="按标签筛选">
        <button v-for="tag in knownTags" :key="tag" :style="{ '--tag-color': tagColor(tag) }" :aria-pressed="tagFilter === tag" @click="setQuery({ tag: tagFilter === tag ? undefined : tag })">{{ tag }}</button>
      </div>

      <p v-if="error" class="bh-error" role="alert">{{ error }} <button class="bh-button is-soft" @click="load()">重试</button></p>
      <div v-else-if="loading && !records.length" class="bh-empty" role="status"><h3>正在取回{{ pool ? '复盘成果' : '书房资料' }}…</h3></div>
      <div v-else-if="!records.length" class="bh-empty">
        <h3>书架的这一格，等待新的发现</h3>
        <p>{{ pool ? '当成员们在时间轴里写下复盘成果并公开，这里就会汇总起来。' : '成员公开的时间轴记录会自动汇入；组织策划案按原有权限展示给成员、指导教师与管理员。' }}</p>
        <button class="bh-button is-soft" @click="setQuery({ tag: undefined, dept: undefined, org: undefined, search: undefined }); search = ''">查看全部</button>
      </div>
      <!-- 复盘池一行一条：独立标题 + 正文预览 + 组织与作者，不使用书籍封面。 -->
      <div v-else-if="pool" class="reflection-list">
        <RouterLink v-for="record in records" :key="record.id" class="reflection-row" :to="recordPath(record)">
          <div class="reflection-main">
            <h3>{{ record.reflectionTitle || record.title }}</h3>
            <p>{{ (record.reflection || record.activityTitle || '').slice(0, 160) }}</p>
          </div>
          <div class="reflection-meta">
            <span>{{ session.organizationName(record.organizationId) }}</span>
            <span>{{ record.authorName }} · {{ sourceTimeLabel(record) }}</span>
          </div>
        </RouterLink>
      </div>
      <div v-else class="academic-year-collection">
      <section v-for="group in academicGroups" :key="group.key" class="academic-year-group" :aria-label="group.label">
        <h3 class="academic-year-heading">{{ group.label }}<span>{{ group.items.length }} 份</span></h3>
        <div class="document-collection" :class="layout">
        <RouterLink v-for="record in group.items" :key="record.kind + record.id" class="document-card" :to="recordPath(record)">
          <div class="document-cover" :class="`cover-style-${record.id.length % 3}`" :style="{ '--cover-color': tagColor(record.tags[0] ?? record.organizationId) }">
            <span class="mini-imprint">{{ sourceTimeLabel(record) }}</span>
            <span class="mini-category">{{ session.organizationName(record.organizationId) }}</span>
            <h3>{{ record.title }}</h3>
            <span class="cover-monogram" aria-hidden="true">传<span>承</span></span>
            <span class="mini-author">{{ record.authorName }}<b>{{ record.fileLabel }}</b></span>
          </div>
          <div class="document-info">
            <span class="document-category">{{ session.departmentName(record.departmentId) || '组织记录' }}</span>
            <span v-if="record.kind === 'archive'" class="archive-scope"> · 组织内可见</span>
            <h3>{{ record.title }}</h3>
            <p>{{ record.activityTitle }}</p>
            <div class="document-tags"><span v-for="tag in record.tags.slice(0, 2)" :key="tag" :style="{ background: `${tagColor(tag)}14`, color: tagColor(tag) }">{{ tag }}</span></div>
            <div class="document-meta"><span :style="{ color: nameColor(record.authorName) }">{{ authorInitial(record) }}</span><span>{{ record.authorName }} <i>·</i> {{ sourceTimeLabel(record) }}</span><span class="document-open" aria-hidden="true">↗</span></div>
          </div>
        </RouterLink>
        </div>
      </section>
      </div>
      <p v-if="records.length" class="collection-end">已呈现 {{ records.length }} 份{{ pool ? '复盘成果' : '传承资料' }}</p>
    </section>
  </div>
</template>

<style scoped>
.academic-year-collection{display:grid;gap:30px}.academic-year-heading{display:flex;align-items:baseline;gap:12px;font-size:18px;margin:8px 0 16px}.academic-year-heading span{font-size:11px;color:var(--bh-muted);font-weight:400}.class-filters{display:flex;gap:16px;flex-wrap:wrap;margin:14px 0}.class-filters label{display:grid;gap:6px;font-size:12px;color:var(--bh-muted)}.class-filters select{min-width:150px}
.archive-scope { font-size: 11px; color: var(--bh-muted); }
.reflection-list{display:grid;gap:12px}
.reflection-row{display:flex;justify-content:space-between;gap:18px;padding:16px 18px;border:1px solid var(--bh-line, #e3e0d8);border-radius:12px;background:var(--bh-surface, #fff);transition:border-color .15s ease}
.reflection-row:hover{border-color:var(--bh-accent, #8a7a52)}
.reflection-main{display:grid;gap:6px;min-width:0}
.reflection-main h3{margin:0;font-size:16px}
.reflection-main p{margin:0;color:var(--bh-muted);font-size:13px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.reflection-meta{display:grid;gap:4px;justify-items:end;font-size:12px;color:var(--bh-muted);white-space:nowrap}
</style>
