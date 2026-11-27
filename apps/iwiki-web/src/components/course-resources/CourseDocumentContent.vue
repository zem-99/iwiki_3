<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { CourseFilters } from '@/composables/course-resources/useCourseLibrary';
import type { Course, Resource, ResourceKind, Semester, Teacher } from '@/types/course-resources';
import { courseKindResources, courseOverviewGroups, courseSemesterGroups, type CourseResourceSort } from '@/utils/course-resources/resource-view';
import { formatCourseFileSize as formatSize } from '@/utils/course-resources/file-size';
import { appPath } from '@/utils/app-path';
import { interceptAppLink } from '@/utils/app-link';
import ResourceDetailsModal from './ResourceDetailsModal.vue';
type Filters = CourseFilters;
const props = withDefaults(defineProps<{
  course: Course; teachers: Teacher[]; resources: Resource[]; spaceId?: string; rootSpaceId?: string; focusedKind?: ResourceKind | null;
  teacherSpaceIds?: Record<string,string>; selectedIds?: readonly string[]; downloadableIds?: readonly string[]; yearOptions?: readonly number[];
  filters?: Filters; notice?: string; indexSync?: 'synced' | 'pending'; pending?: boolean;
}>(), { focusedKind: null, selectedIds: () => [], downloadableIds: () => [], filters: () => ({ teacherId: '', year: null, semester: '' }), pending: false });
const emit = defineEmits<{ focusKindChanged: [kind: ResourceKind | null]; viewChanged: [];  filtersChanged: [filters: Filters]; toggleResource: [id: string]; clearSelection: []; download: [ids: string[]]; report: [resource: Resource]; openDocument: [resource: Resource]; contribute: [] }>();
const introduction = ref<HTMLElement>();
const expanded = ref(false);
const overflows = ref(false);
let observer: ResizeObserver | undefined;
async function measureIntroduction() { await nextTick(); const el = introduction.value; if (el) overflows.value = el.scrollHeight > parseFloat(getComputedStyle(el).lineHeight) * 3 + 2; }
onMounted(() => { observer = new ResizeObserver(() => { void measureIntroduction(); }); if (introduction.value) observer.observe(introduction.value); void measureIntroduction(); });
onBeforeUnmount(() => observer?.disconnect());
watch(introduction, (el, previous) => { if (previous) observer?.unobserve(previous); if (el) observer?.observe(el); void measureIntroduction(); }, {flush:'post'});
watch(() => [props.course.id, props.course.introduction], () => { expanded.value = false; void measureIntroduction(); });
const sort = ref<CourseResourceSort>('default');
const expandedKinds = ref<ResourceKind[]>([]);
function toggleKind(kind: ResourceKind) { expandedKinds.value = expandedKinds.value.includes(kind) ? expandedKinds.value.filter(value => value !== kind) : [...expandedKinds.value, kind]; }
/** 总览分组的手动排序：默认按名称（仅影响展示顺序，不改服务端默认） */
const overviewSort = ref<'name' | 'sequence' | 'recent'>('name');
const kindResources = computed(() => {
  const base = courseKindResources(props.resources);
  const map = new Map<ResourceKind, Resource[]>();
  for (const [kind, list] of base) {
    const ordered = list.slice();
    if (overviewSort.value === 'name') ordered.sort((a, b) => a.title.localeCompare(b.title, 'zh'));
    else if (overviewSort.value === 'recent') ordered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    else ordered.sort((a, b) => (a.sequence ?? Number.MAX_SAFE_INTEGER) - (b.sequence ?? Number.MAX_SAFE_INTEGER));
    map.set(kind, ordered);
  }
  return map;
});
const groups = computed(() => props.focusedKind
  ? courseSemesterGroups(props.resources, props.focusedKind, sort.value)
  : courseOverviewGroups(props.resources).map(group => {
    const sorted = kindResources.value.get(group.kind) ?? group.resources;
    // 折叠态只展示排序后的前 4 项（保持既有紧凑预览），展开态全量
    return expandedKinds.value.includes(group.kind)
      ? { ...group, resources: sorted }
      : { ...group, resources: sorted.slice(0, 4) };
  }));
const filterKey = computed(() => JSON.stringify([props.course.id, props.focusedKind, props.filters]));
watch(filterKey, () => { expandedKinds.value = []; });
watch(() => props.focusedKind, () => { sort.value = 'default'; expanded.value = false; void measureIntroduction(); });
watch([groups, () => props.focusedKind], async () => { await nextTick(); emit('viewChanged'); });
watch([groups, () => props.selectedIds], () => {
  const visible = new Set(groups.value.flatMap(group => group.resources.map(resource => resource.id)));
  if (props.selectedIds.some(id => !visible.has(id))) emit('clearSelection');
}, {flush:'post'});
function focusKind(kind: ResourceKind | null) { emit('focusKindChanged',kind); }
function spaceHref(id: string) { return appPath(`/space/${encodeURIComponent(id)}`); }
const router = useRouter();
/** 面包屑（课程资源 / 年级）与教师、资料链接：href 保留，普通左键点击走路由内跳转 */
function openSpace(event: MouseEvent, id: string) { interceptAppLink(event, () => router.push({ name: 'space', params: { spaceId: id } })); }
function openPage(event: MouseEvent, pageId: string, spaceId: string) { interceptAppLink(event, () => router.push({ name: 'page', params: { spaceId, pageId } })); }
function openResourceDocument(event: MouseEvent, resource: Resource) {
  if (!props.spaceId) { emit('openDocument', resource); return; }
  openPage(event, resource.pageId, props.spaceId);
}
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
watch(() => [props.course.id, props.focusedKind, props.filters.teacherId, props.filters.year, props.filters.semester], () => { detailsOpen.value = false; detailResource.value = null; hoverResource.value = null; });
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
function pageHref(pageId: string, spaceId?: string) { return spaceId ? appPath(`/space/${encodeURIComponent(spaceId)}/page/${encodeURIComponent(pageId)}`) : undefined; }
function fileLabel(resource: Resource) { return resource.originalName.split('.').pop()?.slice(0,5).toUpperCase() || '文件'; }
</script>

<template>
  <article class="course-document" :class="{ 'course-document--focused': focusedKind }">
    <header class="course-document__hero">
      <nav class="course-document__breadcrumbs" aria-label="课程资料路径">
        <a v-if="rootSpaceId" :href="spaceHref(rootSpaceId)" @click="openSpace($event, rootSpaceId)">课程资源</a><span v-else>课程资源</span><span aria-hidden="true">/</span>
        <a v-if="spaceId" :href="spaceHref(spaceId)" @click="openSpace($event, spaceId)">{{ course.grade }}</a><span v-else>{{ course.grade }}</span><span aria-hidden="true">/</span>
        <button v-if="focusedKind" type="button" @click="focusKind(null)">{{ course.name }}</button><span v-else aria-current="page">{{ course.name }}</span>
        <template v-if="focusedKind"><span aria-hidden="true">/</span><span aria-current="page">{{ focusedKind }}</span></template>
      </nav>
      <div class="course-document__title-row"><img v-if="focusedKind && course.coverUrl" class="course-document__cover" :src="course.coverUrl" alt="" /><h1>{{ course.name }}<template v-if="focusedKind"> · {{ focusedKind }}</template></h1></div>
      <template v-if="!focusedKind"><p ref="introduction" class="course-document__introduction" :class="{ 'course-document__introduction--collapsed': !expanded }">{{ course.introduction }}</p><button v-if="overflows" type="button" class="course-document__text-button" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? '收起介绍' : '展开介绍' }}</button></template>
      <button v-else type="button" class="course-document__text-button" aria-label="返回课程总览" @click="focusKind(null)">← 返回课程总览</button>
    </header>
    <div class="course-document__body">
      <section v-if="!focusedKind" class="course-document__teachers"><h2>任教老师</h2><div class="course-document__teacher-list"><template v-for="teacher in teachers" :key="teacher.id"><a v-if="teacher.pageId && teacherSpaceIds?.[teacher.id]" :href="pageHref(teacher.pageId,teacherSpaceIds[teacher.id])" @click="openPage($event, teacher.pageId, teacherSpaceIds[teacher.id])">{{ teacher.name }}</a><span v-else>{{ teacher.name }}</span></template><p v-if="!teachers.length && !pending">暂无登记的任教老师。</p></div></section>
      <section :aria-label="focusedKind ? `${focusedKind}学期资料` : '学习资料'">
        <div v-if="!focusedKind" class="course-document__section-head">
          <h2 id="course-learning-heading">学习资料</h2>
          <button type="button" class="course-document__upload" @click="emit('contribute')"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 16V3m-5 5 5-5 5 5M4 21h16" /></svg>上传资料</button>
        </div>
        <div class="course-document__filters">
          <label>教师<select aria-label="教师" :value="filters.teacherId" @change="changeFilter('teacherId',$event)"><option value="">全部教师</option><option v-for="teacher in teachers" :key="teacher.id" :value="teacher.id">{{ teacher.name }}</option></select></label>
          <label>教学年份<select aria-label="教学年份" :value="filters.year ?? ''" @change="changeFilter('year',$event)"><option value="">全部年份</option><option v-for="year in years" :key="year" :value="year">{{ year }}年</option></select></label>
          <label>学期<select aria-label="学期" :value="filters.semester" @change="changeFilter('semester',$event)"><option value="">全部学期</option><option v-for="semester in ['秋','春','其他']" :key="semester" :value="semester">{{ semester }}</option></select></label>
          <label v-if="!focusedKind">排序<select v-model="overviewSort" aria-label="资料排序"><option value="name">按名称</option><option value="sequence">按顺序号</option><option value="recent">按最新上传</option></select></label>
          <label v-if="focusedKind">排序方式<select v-model="sort" aria-label="排序方式"><option value="default">{{ focusedKind === '课件' ? '按章节顺序' : '按教学年份 / 学期' }}</option><option value="uploaded">按上传时间（学期内）</option></select></label>
        </div>
        <p v-if="indexSync === 'pending'" class="course-document__notice" role="status">课程索引正在同步，以下已登记资料仍可浏览。</p><p v-if="pending" class="course-document__notice" role="status">正在加载课程资料…</p><p v-if="notice" class="course-document__notice" role="status">{{ notice }}</p>
        <div v-if="selectedIds.length" class="course-document__selection" role="status"><span>已选择 {{ selectedResources.length }} 项 · {{ selectedSize }}</span><button type="button" @click="emit('clearSelection')">清空选择</button><button type="button" :disabled="!selectedResources.length" @click="selectedResources.length && emit('download',selectedResources.map(r => r.id))">下载所选资料</button></div>
        <p v-if="focusedKind && !groups.length && !pending" class="course-document__empty">当前筛选下暂无{{ focusedKind }}资料，可调整筛选或返回课程总览。</p>
        <component :is="focusedKind ? 'details' : 'section'" v-for="(group,index) in groups" :key="filterKey + ':' + group.key" :class="focusedKind ? 'course-document__period' : 'course-document__group'" :open="focusedKind && index === 0 ? true : undefined" :data-period="focusedKind ? group.key : undefined">
          <component :is="focusedKind ? 'summary' : 'div'" class="course-document__group-heading">
            <template v-if="focusedKind"><h2>{{ group.label }}</h2><span>（共 {{ group.total }} 个文件）</span><span v-if="index === 0" class="course-document__latest">最新资料学期</span></template>
            <template v-else><h3><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M5 3h11l3 3v15H5zM16 3v4h4M8 11h8M8 15h8" /></svg>{{ group.kind }}</h3>
              <button v-if="group.total > 4" type="button" class="course-document__view-more" :aria-label="`${expandedKinds.includes(group.kind) ? '收起' : '展开'}${group.kind}`" :aria-expanded="expandedKinds.includes(group.kind)" :aria-controls="`course-${course.id}-${group.kind}-resources`" @click="toggleKind(group.kind)">{{ expandedKinds.includes(group.kind) ? '收起' : '展开' }} <span aria-hidden="true">{{ expandedKinds.includes(group.kind) ? '↑' : '↓' }}</span><span class="course-document__group-count">（{{ group.total }}）</span></button>
            </template>
          </component>
          <p v-if="!group.resources.length && !pending" class="course-document__empty">暂无{{ group.kind }}资料。</p>
          <div :id="`course-${course.id}-${group.key}-resources`" class="course-document__resources">
            <div v-for="resource in group.resources" :key="resource.id" class="course-document__resource" :class="{ 'course-document__resource--selected': selectedIds.includes(resource.id) }" @mouseenter="showHover(resource,$event)" @mouseleave="hoverResource = null" @focusin="showHover(resource,$event)" @focusout="hoverResource = null">
              <input type="checkbox" :checked="selectedIds.includes(resource.id)" :disabled="!downloadableIds.includes(resource.id)" :aria-label="`选择${resource.title}`" @change="changeResourceSelection(resource.id,$event)" />
              <span v-if="focusedKind && resource.sequence !== null" class="course-document__sequence" aria-label="顺序号">{{ String(resource.sequence).padStart(2,'0') }}</span>
              <span class="course-document__file" :data-format="fileLabel(resource)" aria-hidden="true"><svg viewBox="0 0 40 48" fill="none"><path d="M5 1h22l10 10v35H5z" fill="currentColor" opacity=".12"/><path d="M5 1h22l10 10v35H5zM27 1v10h10" stroke="currentColor"/></svg><b>{{ fileLabel(resource) }}</b></span>
              <div class="course-document__resource-text"><component :is="pageHref(resource.pageId,spaceId) ? 'a' : 'button'" :href="pageHref(resource.pageId,spaceId)" :type="spaceId ? undefined : 'button'" class="course-document__resource-title" @click="openResourceDocument($event,resource)">{{ resource.title }}</component><span v-if="focusedKind">{{ teachers.find(t => t.id === resource.teacherId)?.name ?? '未指定教师' }}<template v-if="resource.week"> · 第{{ resource.week }}周</template> · {{ resource.createdAt.slice(0,10) }} UTC · {{ formatSize(resource.sizeBytes) }}<template v-if="resource.lessonDate"> · 上课 {{ resource.lessonDate }}</template></span><span v-else>{{ fileLabel(resource) }}</span></div>
              <div class="course-document__resource-actions"><button v-if="focusedKind" type="button" class="course-document__download" :aria-label="`下载${resource.title}原文件`" :disabled="!downloadableIds.includes(resource.id)" @click="downloadableIds.includes(resource.id) && emit('download',[resource.id])"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" /></svg></button><button type="button" class="course-document__more" :aria-label="`${resource.title}资料详情`" aria-haspopup="dialog" @click="openDetails(resource)">•••</button></div>
            </div>
          </div>
        </component>
      </section>
    </div>
    <Teleport to="body"><div v-if="hoverResource && !detailsOpen" class="course-document__tooltip" role="tooltip" :style="hoverPosition"><dl><dt>教师</dt><dd>{{ teachers.find(t => t.id === hoverResource?.teacherId)?.name ?? '未登记教师' }}</dd><dt>学期</dt><dd>{{ hoverResource.year }}年 {{ hoverResource.semester }}</dd><dt>周次</dt><dd>{{ hoverResource.week ? `第 ${hoverResource.week} 周` : '未标注' }}{{ hoverResource.lessonDate ? ` · ${hoverResource.lessonDate}` : '' }}</dd><dt>贡献时间</dt><dd>{{ hoverResource.createdAt.slice(0,10) }} UTC</dd><dt>补充说明</dt><dd>{{ hoverResource.note || '暂无补充说明' }}</dd></dl></div></Teleport>
    <ResourceDetailsModal v-model:open="detailsOpen" :resource="detailResource" :teacher="teachers.find(t => t.id === detailResource?.teacherId)" :space-id="spaceId" :downloadable="Boolean(detailResource && downloadableIds.includes(detailResource.id))" @download="emit('download',[$event])" @report="emit('report',$event)" @open-document="emit('openDocument',$event)" />
  </article>
</template>

<style scoped>
.course-document__tooltip { position: fixed; z-index: 120; pointer-events: none; width: 310px; padding: 16px 20px; border: 1px solid var(--course-topic-line); border-radius: 7px; background: #fff; box-shadow: 0 5px 18px rgb(38 75 126 / 16%); font-family: var(--course-topic-font); color: #617694; font-size: 14px; line-height: 1.5; }.course-document__tooltip dl { display: grid; grid-template-columns: 68px minmax(0,1fr); gap: 5px 10px; margin: 0; }.course-document__tooltip dd { margin: 0; overflow-wrap: anywhere; max-height: 63px; overflow: hidden; }.course-document__tooltip::after { content: ''; position: absolute; bottom: -7px; left: 28px; width: 12px; height: 12px; background: #fff; border-right: 1px solid var(--course-topic-line); border-bottom: 1px solid var(--course-topic-line); transform: rotate(45deg); }
.course-document { container: course-document / inline-size; --course-title-size: 32px; --course-section-size: 22px; --course-group-size: 18px; --course-body-size: 15px; --course-aux-size: 13px; font-size: var(--course-body-size); line-height: 1.6; min-width: 0; color: var(--course-topic-ink); background: #fff; font-family: var(--course-topic-font); }
.course-document__hero { padding: 26px 28px 18px;  }
.course-document h1 { margin: 0 0 12px; padding: 0; border: 0; color: var(--course-topic-ink); font-size: var(--course-title-size); font-weight: 750; font-style: normal; letter-spacing: -1px; line-height: 1.5; }.course-document__introduction { margin: 0; max-width: 1050px; color: var(--course-topic-muted); font-size: var(--course-body-size); line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }.course-document__introduction--collapsed { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.course-document__text-button { padding: 8px 0 0; border: 0; background: transparent; color: var(--course-topic-blue); cursor: pointer; font: inherit; font-size: 15px; }
.course-document__body { padding: 0 28px 26px; }.course-document h2 { margin: 18px 0 12px; padding: 0; border: 0; color: var(--course-topic-ink); font-size: var(--course-section-size); font-weight: 650; line-height: 1.4; }.course-document__teacher-list { display: flex; flex-wrap: wrap; gap: 10px; color: #718198; }.course-document__teacher-list>span,.course-document__teacher-list>a { padding: 6px 12px; background: #fff; border: 1px solid var(--course-topic-line); border-radius: 6px; color: #617694; text-decoration: none; }
.course-document__section-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 18px 0 12px; }.course-document__section-head h2 { margin: 0; }.course-document__upload { display: inline-flex; align-items: center; gap: 6px; padding: 6px 14px; border: 1px solid var(--course-topic-line); border-radius: 6px; background: #fff; color: var(--course-topic-blue); font: inherit; font-size: var(--course-aux-size); cursor: pointer; transition: background .15s, border-color .15s; }.course-document__upload:hover { background: var(--course-topic-wash); border-color: var(--course-topic-blue); }.course-document__upload svg { width: 15px; height: 15px; }
.course-document__filters { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,180px),1fr)); align-items: end; gap: 12px; padding: 12px 16px; background: var(--course-topic-wash); border: 1px solid var(--course-topic-line); border-radius: 7px; margin-bottom: 16px; }.course-document__filters label { display: flex; flex-direction: column; align-items: stretch; min-width: 0; gap: 6px; font-size: 14px; color: #617694; }.course-document__filters select { width: 100%; min-width: 0; height: 40px; padding: 0 10px; border: 1px solid var(--course-topic-line); border-radius: 8px; background: #fff; color: #617694; font: inherit; font-size: var(--course-body-size); }
.course-document__notice,.course-document__empty { color: var(--course-topic-muted); font-size: 15px; padding: 14px 18px; margin: 0; }.course-document__selection { display: flex; flex-wrap: wrap; align-items: center; gap: 15px; background: var(--course-topic-soft); padding: 12px 18px; border-radius: 6px; margin: 12px 0; font-size: 15px; }.course-document__selection button { border: 1px solid #b8ccef; background: #fff; padding: 7px 12px; border-radius: 8px; color: var(--course-topic-blue); font: inherit; cursor: pointer; }.course-document__selection button:disabled { opacity: .5; }
.course-document__group { container: course-resource-period / inline-size; border: 1px solid var(--course-topic-line); border-radius: 7px; background: #fff; overflow: hidden; margin-bottom: 16px;  }.course-document__group h3 { display: flex; gap: 10px; align-items: center; margin: 0; padding: 12px 16px; color: var(--course-topic-ink); font-size: var(--course-group-size); font-weight: 600; line-height: 1.4; background: var(--course-topic-soft); }.course-document__group h3 svg { width: 22px; height: 22px; color: var(--course-topic-blue); flex: none; }
.course-document__period { container: course-resource-period / inline-size; padding: 0; margin: 0 0 16px; border: 1px solid var(--course-topic-line); border-radius: 6px; background: #fff; overflow: hidden; }.course-document__period + .course-document__period { border-top: 1px solid var(--course-topic-line); }.course-document__period summary { font-size: var(--course-body-size); color: var(--course-topic-blue); cursor: pointer; padding: 14px 18px; background: #f8faff; }.course-document__period summary span { color: var(--course-topic-muted); font-size: var(--course-aux-size); margin-left: 8px; }
.course-document__resources { display: grid; grid-template-columns: repeat(var(--course-card-columns,4),minmax(0,1fr)); gap: 12px; padding: 12px 16px; }.course-document__resource { display: flex; align-items: center; min-width: 0; min-height: 72px; gap: 10px; padding: 12px 11px; background: #fff; border: 1px solid var(--course-topic-line); border-radius: 6px;  }.course-document__resource--selected { border-color: var(--course-topic-blue); background: #fafcff; }.course-document__resource input { accent-color: var(--course-topic-blue); width: 18px; height: 18px; margin: 0; flex: none; }
.course-document__file { position: relative; width: 34px; height: 43px; flex: none; color: var(--course-topic-blue); }.course-document__file[data-format="PPTX"],.course-document__file[data-format="PPT"] { color: #f45633; }.course-document__file[data-format="PDF"] { color: #ee3440; }.course-document__file[data-format="ZIP"] { color: #42a345; }.course-document__file svg { width: 100%; height: 100%; }.course-document__file b { position: absolute; left: 0; right: 0; top: 19px; font-size: 12px; text-align: center; }
.course-document__resource-text { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 6px; }.course-document__resource-title { color: #465f82; display: block; font: inherit; font-size: var(--course-body-size); font-weight: 600; line-height: 1.4; text-decoration: none; padding: 0; border: 0; text-align: left; background: transparent; cursor: pointer; overflow-wrap: anywhere; }.course-document__resource-text>span { color: #718198; font-size: var(--course-aux-size); line-height: 1.4; }.course-document__more { min-width: 32px; min-height: 32px; flex: none; border: 0; background: var(--course-topic-wash); padding: 6px; border-radius: 9px; color: #617694; font-size: 14px; cursor: pointer; }
.course-document button:focus-visible,.course-document a:focus-visible,.course-document select:focus-visible,.course-document summary:focus-visible,.course-document input:focus-visible { outline: 2px solid #789de9; outline-offset: 3px; }
.course-document__sequence { flex: none; color: #465f82; font-size: 13px; font-variant-numeric: tabular-nums; }
.course-document__resource-actions { display: flex; flex-direction: column; gap: 3px; flex: none; }
.course-document__download { display: grid; place-items: center; min-width: 32px; min-height: 32px; padding: 5px; border: 0; border-radius: 8px; background: transparent; color: var(--course-topic-blue); cursor: pointer; }
.course-document__download svg { width: 20px; height: 20px; }
.course-document__download:disabled { color: #8495ad; opacity: .5; cursor: default; }
.course-document--focused { --course-card-columns: 3; }
.course-document__breadcrumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 18px; color: #718198; font-size: 13px; }
.course-document__breadcrumbs a,.course-document__breadcrumbs button { color: inherit; text-decoration: none; font: inherit; border: 0; padding: 0; background: transparent; cursor: pointer; }
.course-document__breadcrumbs [aria-current] { color: #465f82; font-weight: 600; }
.course-document__title-row { display: flex; align-items: center; gap: 20px; min-width: 0; }
.course-document__title-row h1 { min-width: 0; overflow-wrap: anywhere; }
.course-document__cover { width: 160px; height: 92px; object-fit: cover; border-radius: 8px; }
/* 分类标题与原地展开控制共享同一条背景。 */
.course-document__group-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; background: var(--course-topic-soft); border-radius: 6px 6px 0 0; }
.course-document__group-heading h3 { flex: 1; }
.course-document__view-more { display: inline-flex; gap: 6px; align-items: center; min-height: 44px; margin-right: 16px; padding: 6px; border: 0; background: transparent; color: var(--course-topic-blue); font: inherit; font-size: 14px; cursor: pointer; }
.course-document__group-count { font-size: 13px; }
.course-document__period > summary { list-style: none; }
.course-document__period > summary::-webkit-details-marker { display: none; }
.course-document__period > summary::before { content: '›'; display: inline-block; width: 14px; font-size: 25px; line-height: 1; }
.course-document__period[open] > summary::before { transform: rotate(90deg); }
.course-document__period > summary h2 { margin: 0; font-size: var(--course-section-size); color: var(--course-topic-blue); }
.course-document__period > summary .course-document__latest { margin-left: auto; padding: 3px 9px; background: #ddecff; border-radius: 5px; color: var(--course-topic-blue); font-size: 12px; }
@media(max-width:600px) { .course-document__cover { width: 96px; height: 64px; }.course-document__title-row { gap: 12px; }.course-document__period > summary .course-document__latest { margin-left: 0; }.course-document__resources { padding: 10px; } }
@container course-document (min-width:800px) { .course-document__filters label { flex-direction: row; align-items: center; white-space: nowrap; gap: 10px; }.course-document__filters select { flex: 1; width: 0; }.course-document__filters { padding: 12px 16px; } }
@container course-resource-period (max-width:1050px) { .course-document__resources { --course-card-columns: 3; } }
@container course-resource-period (max-width:800px) { .course-document__resources { --course-card-columns: 2; } }
@container course-resource-period (max-width:491px) { .course-document__resources { --course-card-columns: 1; } }
@media(max-width:900px) { .course-document__hero { padding: 24px 20px 16px; }.course-document__body { padding: 0 20px 24px; } }
@media(max-width:600px) { .course-document { container: course-document / inline-size; --course-title-size: 28px; --course-section-size: 20px; }.course-document__hero { padding: 22px 16px 16px; }.course-document__body { padding: 0 16px 22px; }.course-document__filters { padding: 12px; }.course-document__filters select { min-height: 44px; }.course-document__period summary { padding: 12px; }.course-document__resource { min-height: 80px; }.course-document__more,.course-document__download { min-width: 44px; min-height: 44px; } }
</style>
