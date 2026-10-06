<script setup lang="ts">
import { ref, watch } from 'vue';
import type { Grade, ResourceKind, PlazaResource, PlazaQuery } from '@/types/course-resources';
import { formatCourseFileSize } from '@/utils/course-resources/file-size';
import { appPath } from '@/utils/app-path';
const props = defineProps<{ resources: PlazaResource[]; total: number; page: number; pageSize: number; loading: boolean; error: string | null; notice: string; filters: PlazaQuery; canUpload: boolean; uploading?: boolean; gradeSpaceIds: Partial<Record<Grade, string>> }>();
const emit = defineEmits<{ upload: []; filter: [filters: PlazaQuery]; paginate: [page: number]; retry: [] }>();
const searchText = ref(props.filters.q ?? '');
watch(() => props.filters.q, q => { searchText.value = q ?? ''; });
function changeFilter(event: Event, key: 'grade' | 'kind') { emit('filter', { [key]: (event.target as HTMLSelectElement).value as Grade | ResourceKind | '' }); }
function resourceHref(resource: PlazaResource) {
  const spaceId = props.gradeSpaceIds[resource.grade];
  return spaceId ? appPath(`/space/${encodeURIComponent(spaceId)}/page/${encodeURIComponent(resource.pageId)}`) : undefined;
}
function date(value: string) { const d = new Date(value); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('zh-CN'); }
</script>
<template>
  <section class="plaza" :aria-busy="loading">
    <header class="plaza__heading">
      <div><p class="iwiki-eyebrow">课程教学资源库</p><h1 class="iwiki-page-title">资料广场</h1><p class="plaza__intro">查找共享的课程资料，或上传你的学习资料。</p></div>
      <button v-if="canUpload" type="button" class="plaza__upload" :disabled="uploading" @click="emit('upload')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 16V3m-4 4 4-4 4 4M4 15v5h16v-5"/></svg>{{ uploading ? '正在准备表单…' : '上传资料' }}</button>
    </header>
    <form class="plaza__filters" role="search" @submit.prevent="emit('filter', { q: searchText.trim() })">
      <div class="plaza__search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg><input v-model="searchText" type="search" aria-label="搜索资料" placeholder="搜索资料标题、课程或教师"><button type="submit">搜索</button></div>
      <select :value="filters.grade || ''" aria-label="按年级筛选" @change="changeFilter($event, 'grade')"><option value="">全部年级</option><option v-for="grade in ['大一','大二','大三','大四','其他']" :key="grade">{{ grade }}</option></select>
      <select :value="filters.kind || ''" aria-label="按资料类型筛选" @change="changeFilter($event, 'kind')"><option value="">全部类型</option><option>课件</option><option>真题</option><option>其他</option></select>
    </form>
    <p v-if="notice" class="plaza__notice" role="status">{{ notice }}</p>
    <div class="plaza__list">
      <div class="plaza__list-heading"><h2>共享资料</h2><span v-if="!loading && !error">{{ total }} 份资料</span></div>
      <div v-if="loading" class="plaza__empty" role="status">正在整理资料列表…</div>
      <div v-else-if="error" class="plaza__empty" role="alert"><p>{{ error }}</p><button type="button" @click="emit('retry')">重新加载</button></div>
      <div v-else-if="!resources.length" class="plaza__empty"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M11 6h18l8 8v28H11zM29 6v9h8M18 25h12M18 31h8"/></svg><h3>{{ filters.q || filters.grade || filters.kind ? '没有找到符合条件的资料' : '暂无共享资料' }}</h3><p>{{ filters.q || filters.grade || filters.kind ? '试试其他关键词或筛选条件。' : '课件、真题、复习笔记，都可以在这里分享。' }}</p></div>
      <template v-else>
        <div class="plaza__columns" aria-hidden="true"><span>资料 / 所属课程</span><span>教学学期</span><span>文件大小</span><span>上传时间</span></div>
        <ul class="plaza__rows"><li v-for="resource in resources" :key="resource.id"><a :href="resourceHref(resource)" class="plaza__row">
          <span class="plaza__main"><span class="plaza__file-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4"/></svg></span><span class="plaza__copy"><strong>{{ resource.title }}</strong><span>{{ resource.grade }} · {{ resource.courseName }} <span class="plaza__kind">{{ resource.kind }}</span></span></span></span>
          <span class="plaza__semester">{{ resource.year }} · {{ resource.semester }}季</span><span class="plaza__size">{{ formatCourseFileSize(resource.sizeBytes) }}</span><time :datetime="resource.createdAt">{{ date(resource.createdAt) }}</time>
        </a></li></ul>
      </template>
      <div v-if="total > pageSize" class="plaza__pager"><button type="button" :disabled="loading || page === 1" @click="emit('paginate', page - 1)">上一页</button><span>第 {{ page }} / {{ Math.ceil(total / pageSize) }} 页</span><button type="button" :disabled="loading || page * pageSize >= total" @click="emit('paginate', page + 1)">下一页</button></div>
    </div>
    <p class="plaza__footnote">上传后自动归入对应课程，课程资料与资料广场同步更新。</p>
  </section>
</template>
<style scoped>
.plaza { min-height: 100%; padding: 24px 28px 88px; background: var(--iwiki-muted); color: var(--iwiki-fg); font-family: var(--iwiki-font); }
.plaza__heading { display: flex; justify-content: space-between; gap: 20px; align-items: center; margin-bottom: 30px; }.plaza__eyebrow { margin: 0 0 13px; font-size: 11px; font-weight: 650; letter-spacing: 2px; color: var(--iwiki-muted-fg); }.plaza h1 { margin: 0; font-size: 26px; font-weight: 700; letter-spacing: normal; }.plaza__intro { margin: 13px 0 0; color: var(--iwiki-fg-secondary); font-size: 14px; }
.plaza button,.plaza select { font: inherit; cursor: pointer; }.plaza__upload { display: flex; align-items: center; gap: 10px; border: 0; border-radius: var(--iwiki-radius); padding: 9px 16px; color: var(--iwiki-card); background: var(--iwiki-primary); font-weight: 600; box-shadow: none; }.plaza__upload svg { width: 20px; height: 20px; }.plaza__filters { display: flex; gap: 12px; margin-bottom: 24px; }.plaza__search { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; padding: 6px 8px 6px 16px; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: var(--iwiki-card); }.plaza__search svg { flex: none; width: 20px; height: 20px; color: var(--iwiki-muted-fg); }.plaza__search input { width: 100%; min-width: 0; border: 0; background: none; color: inherit; font: inherit; font-size: 14px; outline: none; }.plaza__search:focus-within { outline: 2px solid var(--iwiki-primary); }.plaza__search button { flex: none; padding: 8px 12px; border: 0; border-radius: 6px; background: var(--iwiki-primary-soft); color: var(--iwiki-primary); font-size: 13px; }.plaza select { padding: 12px 14px; border: 1px solid var(--iwiki-border); background: var(--iwiki-card); border-radius: var(--iwiki-radius); color: var(--iwiki-fg-secondary); font-size: 14px; }.plaza__notice { padding: 12px 16px; background: var(--iwiki-primary-soft); color: var(--iwiki-fg-secondary); border-radius: 8px; font-size: 14px; }
.plaza__list { border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius-lg); background: var(--iwiki-card); overflow: hidden; }.plaza__list-heading { display: flex; justify-content: space-between; align-items: center; padding: 18px 20px; }.plaza h2 { margin: 0; font-size: 16px; }.plaza__list-heading>span { font-size: 13px; color: var(--iwiki-muted-fg); }.plaza__columns,.plaza__row { display: grid; grid-template-columns: minmax(0,1fr) 120px 100px 110px; gap: 20px; align-items: center; padding: 16px 24px; }.plaza__columns { font-size: 12px; background: var(--iwiki-muted); color: var(--iwiki-muted-fg); }.plaza__rows { list-style: none; margin: 0; padding: 0; }.plaza__rows li+li { border-top: 1px solid var(--iwiki-border-subtle); }.plaza__row { padding-block: 20px; text-decoration: none; color: var(--iwiki-muted-fg); font-size: 13px; }.plaza__row:hover { background: #f5f9ff; }.plaza__main { display: flex; gap: 14px; align-items: center; min-width: 0; }.plaza__file-icon { display: grid; place-items: center; width: 42px; height: 46px; flex: none; border-radius: 9px; background: var(--iwiki-primary-soft); color: var(--iwiki-primary); }.plaza__file-icon svg { width: 24px; height: 24px; }.plaza__copy { min-width: 0; display: flex; flex-direction: column; gap: 8px; }.plaza__copy strong { color: var(--iwiki-fg); font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }.plaza__copy>span { font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }.plaza__kind { margin-left: 8px; padding: 2px 7px; border-radius: 4px; color: var(--iwiki-primary); background: var(--iwiki-primary-soft); white-space: nowrap; }.plaza__empty { min-height: 180px; padding: 50px 24px; text-align: center; color: var(--iwiki-muted-fg); }.plaza__empty>svg { width: 46px; height: 46px; color: var(--iwiki-muted-fg); }.plaza__empty h3 { margin: 18px 0 12px; color: var(--iwiki-fg-secondary); font-size: 16px; font-weight: 500; }.plaza__empty p { font-size: 14px; }.plaza__empty button,.plaza__pager button { padding: 8px 14px; border: 1px solid var(--iwiki-border); border-radius: 6px; background: var(--iwiki-card); color: var(--iwiki-primary); }.plaza__pager { display: flex; justify-content: flex-end; align-items: center; gap: 16px; padding: 18px 24px; border-top: 1px solid var(--iwiki-border-subtle); font-size: 13px; }.plaza button:disabled { opacity: .5; cursor: default; }.plaza__footnote { margin: 20px 0 0; color: var(--iwiki-muted-fg); font-size: 12px; }.plaza :focus-visible { outline: 3px solid var(--iwiki-primary); outline-offset: 3px; }
@media(max-width:1200px) { .plaza { padding: 24px 28px 88px; }.plaza__columns,.plaza__row { grid-template-columns: minmax(0,1fr) 90px 80px 90px; gap: 12px; } }
@media(max-width:650px) { .plaza { padding: 20px 16px 88px; }.plaza__heading { align-items: flex-start; }.plaza h1 { font-size: 26px; }.plaza__intro { font-size: 14px; max-width: 180px; line-height: 1.7; }.plaza__upload { padding: 11px 13px; font-size: 13px; flex: none; }.plaza__filters { flex-wrap: wrap; gap: 8px; }.plaza__search { flex-basis: 100%; }.plaza select { flex: 1; }.plaza__list-heading { padding: 18px; }.plaza__columns { display: none; }.plaza__row { grid-template-columns: minmax(0,1fr) auto; gap: 12px; padding: 18px; }.plaza__main { grid-column: 1/-1; }.plaza__semester { margin-left: 56px; }.plaza__size { text-align: right; }.plaza__row time { display: none; }.plaza__pager { justify-content: center; padding: 18px 10px; gap: 10px; }.plaza__footnote { line-height: 1.8; } }
</style>
