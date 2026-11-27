<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { Course } from '@/types/course-resources';
import { appPath } from '@/utils/app-path';
import { interceptAppLink } from '@/utils/app-link';
import { warmCourseDocumentView } from '@/utils/document-prefetch';

const props = defineProps<{ course: Course; spaceId?: string; warm?: () => void; tile?: boolean; compact?: boolean }>();
const emit = defineEmits<{ open: [course: Course] }>();
const router = useRouter();
const imageFailed = ref(false);
watch(() => props.course.coverUrl, () => { imageFailed.value = false; });
const href = computed(() => props.spaceId && props.course.indexPageId
  ? appPath(`/space/${encodeURIComponent(props.spaceId)}/page/${encodeURIComponent(props.course.indexPageId)}`)
  : undefined);
/** 课程卡：有真实 href 时普通左键点击走路由内跳转，避免整页刷新 */
function openCourse(event: MouseEvent) {
  if (!props.spaceId || !props.course.indexPageId) { emit('open', props.course); return; }
  // 把已知课程对象带给文档页，先渲染页头再补齐详情
  interceptAppLink(event, () => router.push({ name: 'page', params: { spaceId: props.spaceId!, pageId: props.course.indexPageId }, state: { course: props.course } }));
}
/**
 * 悬停/聚焦即预取，点击后无需等待：
 * - 目标文档的 `/context`（由容器注入，避免卡片直接依赖数据层）；
 * - 课程文档页的路由分块 —— 懒加载分块排在数据请求之前串行下载，是最容易被忽略的一段。
 */
function warmIntent() { warmCourseDocumentView(); props.warm?.(); }
</script>

<template>
  <component :is="href ? 'a' : 'button'" :href="href" :type="href ? undefined : 'button'"
    class="course-card" :class="{ 'course-card--tile': tile, 'course-card--compact': compact }" @click="openCourse($event)" @mouseenter="warmIntent" @focusin="warmIntent">
    <img v-if="!compact && course.coverUrl && !imageFailed" :src="course.coverUrl" alt="" class="course-card__image" @error="imageFailed = true" />
    <span v-else-if="tile" class="course-card__cover-art" aria-hidden="true"><svg viewBox="0 0 240 100" fill="none"><path d="M-20 90 70-10l70 120M80 110 180-10l90 120" stroke="currentColor" stroke-width="1" opacity=".25"/><path d="m95 35 26-14 26 14v30l-26 15-26-15V35Z" stroke="currentColor" stroke-width="2"/><path d="m95 35 26 15 26-15m-26 15v30" stroke="currentColor" stroke-width="2"/><circle cx="178" cy="33" r="28" stroke="currentColor" opacity=".3"/><path d="M17 72h44m-31 8h44m100-7h43" stroke="currentColor" stroke-width="3" opacity=".3"/></svg></span>
    <span v-else-if="!compact" class="course-card__symbol" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 5h6a3 3 0 0 1 3 3v13a4 4 0 0 0-4-3H4V5Zm9 3a3 3 0 0 1 3-3h5v13h-4a4 4 0 0 0-4 3" /></svg></span>
    <span class="course-card__content"><span class="course-card__name">{{ course.name }}</span>
      <small v-if="tile" class="course-card__teacher"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 22v-3a7 7 0 0 1 14 0v3"/></svg>{{ course.teacherNames?.length ? course.teacherNames.join('、') : course.grade + ' · ' + (course.category ?? '其他') }}</small>
      <small v-else-if="!compact" class="course-card__meta">{{course.grade}} · {{course.category??'其他'}}<template v-if="course.teacherNames?.length"> · {{course.teacherNames.join('、')}}</template><template v-if="course.resourceCount!==undefined"> · {{course.resourceCount}} 份资料</template></small>
      <small v-if="tile || compact" class="course-card__details"><span v-if="course.resourceCount !== undefined">{{ course.resourceCount }} 份资料</span><span v-else>{{ course.grade }} · {{ course.category ?? '其他' }}</span><time v-if="tile && course.updatedAt" :datetime="course.updatedAt">更新于 {{ course.updatedAt.slice(5, 10) }}</time><span v-if="compact">{{ course.grade }} · {{ course.category ?? '其他' }}</span></small>
    </span><span v-if="!tile && !compact" class="course-card__arrow" aria-hidden="true">→</span>
  </component>
</template>

<style scoped>
.course-card { box-sizing: border-box; display: flex; align-items: center; gap: 11px; min-width: 0; min-height: 98px; padding: 17px; border: 1px solid #e5eaf3; border-radius: 7px; background: #fff; text-align: left; text-decoration: none; color: #566d8e; cursor: pointer; font: inherit; transition: border-color .15s,background .15s; }.course-card:hover { border-color: #b8ccef; background: #fafcff; }.course-card:focus-visible { outline: 2px solid #789de9; outline-offset: 4px; }.course-card__image { flex: none; width: 42px; height: 42px; object-fit: contain; border-radius: 7px; }.course-card__name { font-size: 15px; font-weight: 600; line-height: 1.8; overflow-wrap: anywhere; }
@media(max-width:600px) { .course-card { min-height: 88px; padding: 16px; } }
@media(prefers-reduced-motion:reduce) { .course-card { transition: none; } }
.course-card { padding: 22px; border-radius: 12px; border-color: #e2e9f2; gap: 18px; }
.course-card:hover { background: #fff; border-color: #9eb9e0; box-shadow: 0 5px 18px rgb(47 77 119 / 6%); }
.course-card__symbol { display: grid; place-items: center; flex: 0 0 48px; height: 48px; border-radius: 11px; color: var(--course-topic-blue); background: #edf3fd; }
.course-card__symbol svg { width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.course-card__image { width: 48px; height: 48px; border-radius: 11px; }
.course-card__name { flex: 1; color: #314563; font-size: 16px; line-height: 1.5; }
.course-card__arrow { color: #7e9dc8; font-size: 20px; }
@media(max-width:680px) { .course-card { padding: 16px 13px; gap: 12px; } .course-card__symbol { flex-basis: 38px; height: 38px; } .course-card__symbol svg { width: 20px; height: 20px; } .course-card__image { width: 38px; height: 38px; } .course-card__name { font-size: 14px; } .course-card__arrow { display: none; } }
.course-card__meta{display:block;margin-top:7px;color:#8694a7;font-size:11px;font-weight:400;line-height:1.7}

.course-card__content{flex:1;min-width:0;text-align:left}.course-card--tile{display:flex;flex-direction:column;align-items:stretch;gap:0;padding:0;min-height:0;overflow:hidden;border-color:#e9eefb;border-radius:8px;background:#fff;box-shadow:0 2px 5px #2858a505}.course-card--tile:hover{border-color:#b4caff;box-shadow:0 4px 12px #2858a512}.course-card--tile .course-card__image{display:block;box-sizing:border-box;width:100%;height:100px;border-radius:0;object-fit:cover}.course-card__cover-art{display:block;height:100px;overflow:hidden;color:#b9d4ff;background:linear-gradient(125deg,#5fafff,#2258be 75%,#17396b)}.course-card__cover-art svg{width:100%;height:100%;object-fit:cover}.course-card--tile:nth-child(3n+2) .course-card__cover-art{color:#9ddfe9;background:linear-gradient(130deg,#244b62,#112c49 60%,#376187)}.course-card--tile:nth-child(3n) .course-card__cover-art{color:#91bfff;background:linear-gradient(120deg,#2268b9,#09315f 65%,#236fcc)}.course-card--tile .course-card__content{display:block;padding:12px 12px 11px}.course-card--tile .course-card__name{display:block;color:#1a2b56;font-size:14px;font-weight:650;line-height:1.6;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.course-card__teacher{display:flex;align-items:center;gap:5px;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;margin-top:5px;color:#6d81a7;font-size:11px;line-height:1.7}.course-card__teacher svg{width:12px;height:12px;flex:none}.course-card__details{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:5px;color:#7084ad;font-size:10px;font-weight:400;line-height:1.7}.course-card__details time{white-space:nowrap;font-variant-numeric:tabular-nums}.course-card--compact{min-height:0;padding:0;flex:1;gap:0;border:0;border-radius:0;box-shadow:none;background:transparent}.course-card--compact:hover{box-shadow:none;background:transparent}.course-card--compact .course-card__name{display:block;font-size:12px;font-weight:650;line-height:1.5;color:#22345c}.course-card--compact .course-card__details{justify-content:flex-start;flex-wrap:wrap;gap:2px 7px;margin-top:5px}.course-card--compact:hover .course-card__name{color:#1556ff}
@media(max-width:1200px){.course-card--tile .course-card__image,.course-card__cover-art{height:82px}.course-card--tile .course-card__content{padding:10px}.course-card__details{flex-wrap:wrap}.course-card--tile .course-card__name{font-size:13px}}
@media(max-width:600px){.course-card--tile{padding:0}.course-card--tile .course-card__content{padding:10px}.course-card--compact{padding:0}.course-card--tile .course-card__image,.course-card__cover-art{height:88px}}
</style>
