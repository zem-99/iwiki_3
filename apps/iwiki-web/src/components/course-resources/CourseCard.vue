<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { Course } from '@/types/course-resources';
import { appPath } from '@/utils/app-path';
import { interceptAppLink } from '@/utils/app-link';
import { warmCourseDocumentView } from '@/utils/document-prefetch';

const props = defineProps<{ course: Course; spaceId?: string; warm?: () => void }>();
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
    class="course-card" @click="openCourse($event)" @mouseenter="warmIntent" @focusin="warmIntent">
    <img v-if="course.coverUrl && !imageFailed" :src="course.coverUrl" alt="" class="course-card__image" @error="imageFailed = true" />
    <span v-else class="course-card__symbol" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 5h6a3 3 0 0 1 3 3v13a4 4 0 0 0-4-3H4V5Zm9 3a3 3 0 0 1 3-3h5v13h-4a4 4 0 0 0-4 3" /></svg></span>
    <span class="course-card__name">{{ course.name }}<small class="course-card__meta">{{course.grade}} · {{course.category??'其他'}}<template v-if="course.teacherNames?.length"> · {{course.teacherNames.join('、')}}</template><template v-if="course.resourceCount!==undefined"> · {{course.resourceCount}} 份资料</template></small></span><span class="course-card__arrow" aria-hidden="true">→</span>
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
</style>
