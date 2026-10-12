<script setup lang="ts">
import { ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { Grade, ResourceKind, PlazaResource, PlazaQuery } from '@/types/course-resources';
import { formatCourseFileSize } from '@/utils/course-resources/file-size';
import { appPath } from '@/utils/app-path';
import { interceptAppLink } from '@/utils/app-link';
const props = defineProps<{ resources: PlazaResource[]; total: number; page: number; pageSize: number; loading: boolean; error: string | null; notice: string; filters: PlazaQuery; canUpload: boolean; uploading?: boolean; gradeSpaceIds: Partial<Record<Grade, string>> }>();
const emit = defineEmits<{ upload: []; filter: [filters: PlazaQuery]; paginate: [page: number]; retry: [] }>();
const router = useRouter();
const searchText = ref(props.filters.q ?? '');
watch(() => props.filters.q, q => { searchText.value = q ?? ''; });
function changeFilter(event: Event, key: 'grade' | 'kind') { emit('filter', { [key]: (event.target as HTMLSelectElement).value as Grade | ResourceKind | '' }); }
function resourceHref(resource: PlazaResource) {
  const spaceId = props.gradeSpaceIds[resource.grade];
  return spaceId ? appPath(`/space/${encodeURIComponent(spaceId)}/page/${encodeURIComponent(resource.pageId)}`) : undefined;
}
/** 资料行：href 保留，普通左键点击走路由内跳转，避免整页刷新 */
function openResource(event: MouseEvent, resource: PlazaResource) {
  const spaceId = props.gradeSpaceIds[resource.grade];
  if (!spaceId) return;
  interceptAppLink(event, () => router.push({ name: 'page', params: { spaceId, pageId: resource.pageId } }));
}
function date(value: string) { const d = new Date(value); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('zh-CN'); }
</script>
<template>
  <section class="plaza" :aria-busy="loading">
    <header class="plaza__heading">
      <div><h1>资料广场</h1><p class="plaza__intro">查找共享的课程资料，或上传你的学习资料。</p></div>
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
      <div v-else-if="!resources.length" class="plaza__empty"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M11 6h18l8 8v28H11zM29 6v9h8M18 25h12M18 31h8"/></svg><h3>{{ filters.q || filters.grade || filters.kind ? '没有找到符合条件的资料' : '好资料，从你的分享开始' }}</h3><p>{{ filters.q || filters.grade || filters.kind ? '试试其他关键词或筛选条件。' : '课件、真题、复习笔记，都可以在这里分享。' }}</p></div>
      <template v-else>
        <div class="plaza__columns" aria-hidden="true"><span>资料 / 所属课程</span><span>教学学期</span><span>文件大小</span><span>上传时间</span></div>
        <ul class="plaza__rows"><li v-for="resource in resources" :key="resource.id"><a :href="resourceHref(resource)" class="plaza__row" @click="openResource($event, resource)">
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
.plaza { box-sizing: border-box; min-height: 100%; width: 100%; max-width: 1020px; margin: 0 auto; padding: 32px clamp(28px,4vw,68px) 65px; background: #fff; color: var(--course-topic-ink); font-family: var(--course-topic-font); }
.plaza__heading { display: flex; justify-content: space-between; gap: 20px; align-items: center; margin-bottom: 24px; }.plaza h1 { margin: 0; font-size: 24px; font-weight: 600; font-style: normal; line-height: 1.4; letter-spacing: -0.02em; color: var(--iwiki-fg, #1f2329); }.plaza__intro { margin: 8px 0 0; color: var(--iwiki-muted-fg, #8f959e); font-size: 13px; }
.plaza button,.plaza select { font: inherit; cursor: pointer; }.plaza__upload { display: flex; align-items: center; gap: 10px; border: 0; border-radius: 5px; padding: 9px 14px; font-size: 12px; color: #fff; background: var(--course-topic-blue); font-weight: 600;  }.plaza__upload svg { width: 20px; height: 20px; }.plaza__filters { display: flex; gap: 12px; margin-bottom: 24px; }.plaza__search { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; padding: 6px 8px 6px 16px; border: 1px solid var(--course-topic-line); border-radius: 6px; background: #fff; }.plaza__search svg { flex: none; width: 20px; height: 20px; color: #94a0b1; }.plaza__search input { width: 100%; min-width: 0; border: 0; background: none; color: inherit; font: inherit; font-size: 14px; outline: none; }.plaza__search:focus-within { outline: 2px solid var(--course-topic-blue); }.plaza__search button { flex: none; padding: 8px 12px; border: 0; border-radius: 6px; background: #f1f5fc; color: var(--course-topic-blue); font-size: 13px; }.plaza select { padding: 12px 14px; border: 1px solid var(--course-topic-line); background: #fff; border-radius: 6px; color: #718198; font-size: 14px; }.plaza__notice { padding: 12px 16px; background: var(--course-topic-soft); color: #718198; border-radius: 8px; font-size: 14px; }
.plaza__list { border: 1px solid var(--course-topic-line); border-radius: 7px; background: #fff; overflow: hidden; }.plaza__list-heading { display: flex; justify-content: space-between; align-items: center; padding: 22px 24px; }.plaza h2 { margin: 0; font-size: 15px; }.plaza__list-heading>span { font-size: 13px; color: #98a6ba; }.plaza__columns,.plaza__row { display: grid; grid-template-columns: minmax(0,1fr) 120px 100px 110px; gap: 20px; align-items: center; padding: 16px 24px; }.plaza__columns { font-size: 12px; background: #f8fafc; color: #7e90a6; }.plaza__rows { list-style: none; margin: 0; padding: 0; }.plaza__rows li+li { border-top: 1px solid var(--course-topic-line); }.plaza__row { padding-block: 20px; text-decoration: none; color: #8291a7; font-size: 13px; }.plaza__row:hover { background: #f5f9ff; }.plaza__main { display: flex; gap: 14px; align-items: center; min-width: 0; }.plaza__file-icon { display: grid; place-items: center; width: 42px; height: 46px; flex: none; border-radius: 9px; background: var(--course-topic-soft); color: var(--course-topic-blue); }.plaza__file-icon svg { width: 24px; height: 24px; }.plaza__copy { min-width: 0; display: flex; flex-direction: column; gap: 8px; }.plaza__copy strong { color: #465f82; font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }.plaza__copy>span { font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }.plaza__kind { margin-left: 8px; padding: 2px 7px; border-radius: 4px; color: #6c87b0; background: #f1f5fc; white-space: nowrap; }.plaza__empty { min-height: 220px; padding: 50px 24px; text-align: center; color: #8092aa; }.plaza__empty>svg { width: 46px; height: 46px; color: #9fb8d8; }.plaza__empty h3 { margin: 18px 0 12px; color: #506d91; font-size: 15px; font-weight: 500; }.plaza__empty p { font-size: 14px; }.plaza__empty button,.plaza__pager button { padding: 8px 14px; border: 1px solid #e4eaf3; border-radius: 6px; background: #fff; color: #6c87b0; }.plaza__pager { display: flex; justify-content: flex-end; align-items: center; gap: 16px; padding: 18px 24px; border-top: 1px solid var(--course-topic-line); font-size: 13px; }.plaza button:disabled { opacity: .5; cursor: default; }.plaza__footnote { margin: 20px 0 0; color: #a3b0c3; font-size: 12px; }.plaza :focus-visible { outline: 2px solid #789de9; outline-offset: 3px; }
@media(max-width:1200px) { .plaza { padding: 28px 28px 65px; }.plaza__columns,.plaza__row { grid-template-columns: minmax(0,1fr) 90px 80px 90px; gap: 12px; } }
@media(max-width:650px) { .plaza { padding: 24px 23px 65px; }.plaza__heading { align-items: flex-start; }.plaza h1 { font-size: 27px; }.plaza__upload { padding: 10px 12px; font-size: 11px; flex: none; }.plaza__filters { flex-wrap: wrap; gap: 8px; }.plaza__search { flex-basis: 100%; }.plaza select { flex: 1; }.plaza__list-heading { padding: 18px; }.plaza__columns { display: none; }.plaza__row { grid-template-columns: minmax(0,1fr) auto; gap: 12px; padding: 18px; }.plaza__main { grid-column: 1/-1; }.plaza__semester { margin-left: 56px; }.plaza__size { text-align: right; }.plaza__row time { display: none; }.plaza__pager { justify-content: center; padding: 18px 10px; gap: 10px; }.plaza__footnote { line-height: 1.8; } }
.plaza { max-width: 1080px; padding: 48px clamp(24px,5vw,68px) 64px; }
.plaza h1 { font-size: 24px; margin: 0; letter-spacing: -0.02em; color: var(--iwiki-fg, #1f2329); }
.plaza__intro { margin: 0; font-size: 13px; line-height: 1.7; color: var(--iwiki-muted-fg, #8f959e); }
.plaza__list { border-radius: 6px; }
.plaza__search { border-radius: 6px; border-color: var(--iwiki-border, #dee0e3); }
@media(max-width:680px) { .plaza { padding: 26px 18px 40px; } }

/* 移动端适配（master 线） */
@media(max-width:650px) { .plaza { padding: 24px 23px 65px; }.plaza__heading { align-items: flex-start; }.plaza h1 { font-size: 27px; }.plaza__intro { font-size: 12px; max-width: 190px; line-height: 1.7; }.plaza__upload { padding: 10px 12px; font-size: 11px; flex: none; }.plaza__filters { flex-wrap: wrap; gap: 8px; }.plaza__search { flex-basis: 100%; }.plaza select { flex: 1; }.plaza__list-heading { padding: 18px; }.plaza__columns { display: none; }.plaza__row { grid-template-columns: minmax(0,1fr) auto; gap: 12px; padding: 18px; }.plaza__main { grid-column: 1/-1; }.plaza__semester { margin-left: 56px; }.plaza__size { text-align: right; }.plaza__row time { display: none; }.plaza__pager { justify-content: center; padding: 18px 10px; gap: 10px; }.plaza__footnote { line-height: 1.8; } }
</style>
