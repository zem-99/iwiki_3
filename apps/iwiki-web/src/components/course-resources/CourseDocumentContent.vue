<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { CourseFilters } from '@/composables/course-resources/useCourseLibrary';
import type { Course, Resource, ResourceKind, Semester, Teacher } from '@/types/course-resources';
import { appPath } from '@/utils/app-path';
import ResourceDetailsModal from './ResourceDetailsModal.vue';
import banner from '@/assets/course-resources/campus-course-banner.png';
type Filters = CourseFilters;
const props = withDefaults(defineProps<{
  course: Course; teachers: Teacher[]; resources: Resource[]; spaceId?: string;
  teacherSpaceIds?: Record<string,string>; selectedIds?: readonly string[]; downloadableIds?: readonly string[]; yearOptions?: readonly number[];
  filters?: Filters; notice?: string; indexSync?: 'synced' | 'pending';
}>(), { selectedIds: () => [], downloadableIds: () => [], filters: () => ({ teacherId: '', year: null, semester: '' }) });
const emit = defineEmits<{ filtersChanged: [filters: Filters]; toggleResource: [id: string]; clearSelection: []; download: [ids: string[]]; report: [resource: Resource]; openDocument: [resource: Resource] }>();
const introduction = ref<HTMLElement>();
const expanded = ref(false);
const overflows = ref(false);
let observer: ResizeObserver | undefined;
async function measureIntroduction() { await nextTick(); const el = introduction.value; if (el) overflows.value = el.scrollHeight > parseFloat(getComputedStyle(el).lineHeight) * 3 + 2; }
onMounted(() => { observer = new ResizeObserver(() => { void measureIntroduction(); }); if (introduction.value) observer.observe(introduction.value); void measureIntroduction(); });
onBeforeUnmount(() => observer?.disconnect());
watch(() => [props.course.id, props.course.introduction], () => { expanded.value = false; void measureIntroduction(); });
const kinds: ResourceKind[] = ['课件','真题','其他'];
// Ordering is supplied by the business owner; presentation retains that order.
const groups = computed(() => kinds.map(kind => {
  const periods = new Map<string,Resource[]>();
  for (const resource of props.resources.filter(r => r.kind === kind && r.status === 'active')) {
    const key = `${resource.year} ${resource.semester}`;
    const items = periods.get(key) ?? []; items.push(resource); periods.set(key,items);
  }
  return { kind, periods: Array.from(periods, ([period,resources]) => ({ period,resources })) };
}));
const years = computed(() => props.yearOptions ?? [...new Set(props.resources.map(resource => resource.year))].sort((a,b) => b-a));
const selectedResources = computed(() => props.resources.filter(r => props.selectedIds.includes(r.id) && props.downloadableIds.includes(r.id) && r.status === 'active'));
const selectedSize = computed(() => formatSize(selectedResources.value.reduce((total,r) => total+r.sizeBytes,0)));
const hoverResource = ref<Resource | null>(null);
const hoverPosition = ref({ top: '0px', left: '0px' });
function showHover(resource: Resource, event: Event) {
  if (!window.matchMedia('(min-width: 901px) and (hover: hover)').matches) return;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  hoverPosition.value = { top: `${Math.max(12,rect.top-160)}px`, left: `${Math.min(window.innerWidth-322,Math.max(12,rect.left+60))}px` };
  hoverResource.value = resource;
}
const detailResource = ref<Resource | null>(null);
const detailsOpen = ref(false);
watch(() => [props.course.id, props.filters.teacherId, props.filters.year, props.filters.semester], () => { detailsOpen.value = false; detailResource.value = null; hoverResource.value = null; });
watch(() => props.resources, resources => {
  hoverResource.value = null;
  if (!detailResource.value) return;
  const visible = resources.find(resource => resource.id === detailResource.value?.id && resource.status === 'active');
  detailResource.value = visible ?? null;
  if (!visible) detailsOpen.value = false;
});
function openDetails(resource: Resource) { detailResource.value = resource; detailsOpen.value = true; }
async function changeResourceSelection(id: string, event: Event) {
  const input = event.target as HTMLInputElement;
  emit('toggleResource',id);
  await nextTick();
  input.checked = props.selectedIds.includes(id);
}
function changeFilter(key: keyof Filters, event: Event) { const value = (event.target as HTMLSelectElement).value; emit('filtersChanged', { ...props.filters, [key]: key === 'year' ? value ? Number(value) : null : value }); }
function formatSize(bytes: number) { return bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1048576).toFixed(1)} MiB`; }
function pageHref(pageId: string, spaceId?: string) { return spaceId ? appPath(`/space/${encodeURIComponent(spaceId)}/page/${encodeURIComponent(pageId)}`) : undefined; }
function fileLabel(resource: Resource) { return resource.originalName.split('.').pop()?.slice(0,5).toUpperCase() || '文件'; }
</script>

<template>
  <article class="course-document">
    <header class="course-document__hero" :style="{ '--campus-banner': `url(${banner})` }"><h1>{{ course.name }}</h1><p ref="introduction" class="course-document__introduction" :class="{ 'course-document__introduction--collapsed': !expanded }">{{ course.introduction }}</p><button v-if="overflows" type="button" class="course-document__text-button" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? '收起介绍' : '展开介绍' }}</button></header>
    <div class="course-document__body">
      <section class="course-document__teachers"><h2>任教老师</h2><div class="course-document__teacher-list"><template v-for="teacher in teachers" :key="teacher.id"><a v-if="teacher.pageId && teacherSpaceIds?.[teacher.id]" :href="pageHref(teacher.pageId,teacherSpaceIds[teacher.id])">{{ teacher.name }}</a><span v-else>{{ teacher.name }}</span></template><p v-if="!teachers.length">暂无登记的任教老师。</p></div></section>
      <section aria-labelledby="course-learning-heading"><h2 id="course-learning-heading">学习资料</h2>
        <div class="course-document__filters"><label>教师<select aria-label="教师" :value="filters.teacherId" @change="changeFilter('teacherId',$event)"><option value="">全部教师</option><option v-for="teacher in teachers" :key="teacher.id" :value="teacher.id">{{ teacher.name }}</option></select></label><label>教学年份<select aria-label="教学年份" :value="filters.year ?? ''" @change="changeFilter('year',$event)"><option value="">全部年份</option><option v-for="year in years" :key="year" :value="year">{{ year }}年</option></select></label><label>学期<select aria-label="学期" :value="filters.semester" @change="changeFilter('semester',$event)"><option value="">全部学期</option><option v-for="semester in ['秋','春','其他']" :key="semester" :value="semester">{{ semester }}</option></select></label></div>
        <p v-if="indexSync === 'pending'" class="course-document__notice" role="status">课程索引正在同步，以下已登记资料仍可浏览。</p><p v-if="notice" class="course-document__notice" role="status">{{ notice }}</p>
        <div v-if="selectedIds.length" class="course-document__selection" role="status"><span>已选择 {{ selectedResources.length }} 项 · {{ selectedSize }}</span><button type="button" @click="emit('clearSelection')">清空选择</button><button type="button" :disabled="!selectedResources.length" @click="selectedResources.length && emit('download',selectedResources.map(r => r.id))">下载所选资料</button></div>
        <section v-for="group in groups" :key="group.kind" class="course-document__group"><h3><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 3h11l3 3v15H5zM16 3v4h4M8 11h8M8 15h8" /></svg>{{ group.kind }}</h3><p v-if="!group.periods.length" class="course-document__empty">暂无{{ group.kind }}资料。</p>
          <details v-for="(period,i) in group.periods" :key="period.period" :open="i === 0" class="course-document__period"><summary>{{ period.period }}<span>（{{ period.resources.length }} 项资料）</span></summary><div class="course-document__resources"><div v-for="resource in period.resources" :key="resource.id" class="course-document__resource" :class="{ 'course-document__resource--selected': selectedIds.includes(resource.id) }" @mouseenter="showHover(resource,$event)" @mouseleave="hoverResource = null" @focusin="showHover(resource,$event)" @focusout="hoverResource = null"><input type="checkbox" :checked="selectedIds.includes(resource.id)" :disabled="!downloadableIds.includes(resource.id)" :aria-label="`选择${resource.title}`" @change="changeResourceSelection(resource.id,$event)" /><span class="course-document__file" :data-format="fileLabel(resource)" aria-hidden="true"><svg viewBox="0 0 40 48" fill="none"><path d="M5 1h22l10 10v35H5z" fill="currentColor" opacity=".12"/><path d="M5 1h22l10 10v35H5zM27 1v10h10" stroke="currentColor"/></svg><b>{{ fileLabel(resource) }}</b></span><div class="course-document__resource-text"><component :is="pageHref(resource.pageId,spaceId) ? 'a' : 'button'" :href="pageHref(resource.pageId,spaceId)" :type="spaceId ? undefined : 'button'" class="course-document__resource-title" @click="!spaceId && emit('openDocument',resource)">{{ resource.title }}</component><span>{{ resource.kind }} · {{ formatSize(resource.sizeBytes) }} · {{ resource.year }}{{ resource.semester }}</span></div><button type="button" class="course-document__more" :aria-label="`${resource.title}资料详情`" aria-haspopup="dialog" @click="openDetails(resource)">•••</button></div></div></details>
        </section>
      </section>
    </div>
    <Teleport to="body"><div v-if="hoverResource && !detailsOpen" class="course-document__tooltip" role="tooltip" :style="hoverPosition"><dl><dt>教师</dt><dd>{{ teachers.find(t => t.id === hoverResource?.teacherId)?.name ?? '未登记教师' }}</dd><dt>学期</dt><dd>{{ hoverResource.year }}年 {{ hoverResource.semester }}</dd><dt>贡献时间</dt><dd>{{ hoverResource.createdAt.slice(0,10) }} UTC</dd><dt>补充说明</dt><dd>{{ hoverResource.note || '暂无补充说明' }}</dd></dl></div></Teleport>
    <ResourceDetailsModal v-model:open="detailsOpen" :resource="detailResource" :teacher="teachers.find(t => t.id === detailResource?.teacherId)" :space-id="spaceId" :downloadable="Boolean(detailResource && downloadableIds.includes(detailResource.id))" @download="emit('download',[$event])" @report="emit('report',$event)" @open-document="emit('openDocument',$event)" />
  </article>
</template>

<style scoped>
.course-document__tooltip { position: fixed; z-index: 120; pointer-events: none; width: 310px; padding: 16px 20px; border: 1px solid #cbdff5; border-radius: 12px; background: #fff; box-shadow: 0 5px 18px rgb(38 75 126 / 16%); font-family: 'PingFang SC','Microsoft YaHei',sans-serif; color: #375579; font-size: 14px; line-height: 1.5; }.course-document__tooltip dl { display: grid; grid-template-columns: 68px minmax(0,1fr); gap: 5px 10px; margin: 0; }.course-document__tooltip dd { margin: 0; overflow-wrap: anywhere; max-height: 63px; overflow: hidden; }.course-document__tooltip::after { content: ''; position: absolute; bottom: -7px; left: 28px; width: 12px; height: 12px; background: #fff; border-right: 1px solid #cbdff5; border-bottom: 1px solid #cbdff5; transform: rotate(45deg); }
.course-document { font-size: 16px; min-width: 0; color: #0a1e41; background: linear-gradient(#eff8ff,#fbfdff); font-family: 'PingFang SC','Microsoft YaHei','Noto Sans SC',sans-serif; }
.course-document__hero { padding: 44px 42px 27px; background-image: linear-gradient(90deg,#f1f9ff 45%,rgb(241 249 255 / 0) 85%),var(--campus-banner); background-size: 100% 100%,auto 230px; background-position: right top; background-repeat: no-repeat; }
.course-document h1 { margin: 0 0 14px; font-size: 48px; font-weight: 800; line-height: 1.25; }.course-document__introduction { margin: 0; max-width: 1050px; color: #7183a7; font-size: 19px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }.course-document__introduction--collapsed { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.course-document__text-button { padding: 8px 0 0; border: 0; background: transparent; color: #2768b3; cursor: pointer; font: inherit; font-size: 15px; }
.course-document__body { padding: 0 42px 36px; }.course-document h2 { margin: 21px 0 16px; font-size: 27px; line-height: 1.3; }.course-document__teacher-list { display: flex; flex-wrap: wrap; gap: 10px; color: #52688f; }.course-document__teacher-list>span,.course-document__teacher-list>a { padding: 8px 17px; background: #fff; border: 1px solid #deedfc; border-radius: 10px; color: #375579; text-decoration: none; }
.course-document__filters { display: flex; flex-wrap: wrap; align-items: center; gap: 28px; padding: 15px 30px; background: #eff7fd; border: 1px solid #edf5fe; border-radius: 18px; margin-bottom: 20px; }.course-document__filters label { display: flex; align-items: center; gap: 14px; font-size: 17px; color: #25456f; }.course-document__filters select { width: 180px; height: 40px; padding: 0 14px; border: 1px solid #cbdff5; border-radius: 11px; background: #fff; color: #375579; font: inherit; font-size: 16px; }
.course-document__notice,.course-document__empty { color: #7183a7; font-size: 15px; padding: 14px 18px; margin: 0; }.course-document__selection { display: flex; flex-wrap: wrap; align-items: center; gap: 15px; background: #eaf5fe; padding: 12px 18px; border-radius: 10px; margin: 12px 0; font-size: 15px; }.course-document__selection button { border: 1px solid #a5ceff; background: #fff; padding: 7px 12px; border-radius: 8px; color: #087bff; font: inherit; cursor: pointer; }.course-document__selection button:disabled { opacity: .5; }
.course-document__group { border: 1px solid #deedfc; border-radius: 21px; background: rgb(255 255 255 / 65%); overflow: hidden; margin-bottom: 21px; box-shadow: 0 4px 16px rgb(43 98 158 / 4%); }.course-document__group h3 { display: flex; gap: 20px; align-items: center; margin: 0; padding: 16px 20px; font-size: 28px; line-height: 1.2; background: #eaf5fe; }.course-document__group h3 svg { width: 30px; height: 30px; color: #087bff; flex: none; }
.course-document__period { container: course-resource-period / inline-size; padding: 12px 17px 16px; }.course-document__period + .course-document__period { border-top: 1px solid #deedfc; }.course-document__period summary { font-size: 19px; color: #2768b3; cursor: pointer; padding: 3px 0 12px; }.course-document__period summary span { color: #7183a7; font-size: 15px; margin-left: 8px; }
.course-document__resources { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 12px; }.course-document__resource { display: flex; align-items: center; min-width: 0; min-height: 81px; gap: 10px; padding: 12px 11px; background: #fff; border: 1px solid #deedfc; border-radius: 13px; box-shadow: 0 3px 8px rgb(43 98 158 / 5%); }.course-document__resource--selected { border-color: #087bff; background: #f0f8ff; }.course-document__resource input { accent-color: #087bff; width: 16px; height: 16px; margin: 0; flex: none; }
.course-document__file { position: relative; width: 34px; height: 43px; flex: none; color: #087bff; }.course-document__file[data-format="PPTX"],.course-document__file[data-format="PPT"] { color: #f45633; }.course-document__file[data-format="PDF"] { color: #ee3440; }.course-document__file[data-format="ZIP"] { color: #42a345; }.course-document__file svg { width: 100%; height: 100%; }.course-document__file b { position: absolute; left: 0; right: 0; top: 19px; font-size: 12px; text-align: center; }
.course-document__resource-text { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 10px; }.course-document__resource-title { color: #173968; display: block; font: inherit; font-size: 16px; font-weight: 600; line-height: 1.4; text-decoration: none; padding: 0; border: 0; text-align: left; background: transparent; cursor: pointer; overflow-wrap: anywhere; }.course-document__resource-text>span { color: #52688f; font-size: 14px; line-height: 1.4; }.course-document__more { flex: none; border: 0; background: #eff7fd; padding: 6px; border-radius: 9px; color: #375579; font-size: 14px; cursor: pointer; }
.course-document button:focus-visible,.course-document a:focus-visible,.course-document select:focus-visible,.course-document summary:focus-visible,.course-document input:focus-visible { outline: 3px solid #087bff; outline-offset: 3px; }
@container course-resource-period (max-width:995px) { .course-document__resources { grid-template-columns: repeat(2,minmax(0,1fr)); } }
@container course-resource-period (max-width:491px) { .course-document__resources { grid-template-columns: minmax(0,1fr); } }
@media(max-width:900px) { .course-document__hero { padding: 34px 24px 24px; }.course-document h1 { font-size: 39px; }.course-document__body { padding: 0 24px 30px; }.course-document__filters { padding: 15px; gap: 15px; }.course-document__filters label { font-size: 15px; }.course-document__filters select { width: 160px; } }
@media(max-width:600px) { .course-document__hero { padding: 30px 18px 20px; }.course-document h1 { font-size: 32px; }.course-document__introduction { font-size: 17px; }.course-document__body { padding: 0 18px 25px; }.course-document h2 { font-size: 24px; }.course-document__filters { gap: 12px; }.course-document__filters label { width: 100%; justify-content: space-between; }.course-document__filters select { width: 205px; max-width: 70%; }.course-document__group h3 { font-size: 24px; padding: 15px; }.course-document__period { padding: 12px 12px 14px; }.course-document__period summary { font-size: 17px; }.course-document__resource { min-height: 86px; }.course-document__more { padding: 11px 8px; } }
</style>
