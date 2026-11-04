<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { Resource, Teacher } from '@/types/course-resources';
import { formatCourseFileSize } from '@/utils/course-resources/file-size';
import { appPath } from '@/utils/app-path';
import { interceptAppLink } from '@/utils/app-link';
const props = defineProps<{ open: boolean; resource: Resource | null; teacher?: Teacher | null; spaceId?: string; downloadable?: boolean }>();
const emit = defineEmits<{ 'update:open': [open: boolean]; download: [id: string]; report: [resource: Resource]; openDocument: [resource: Resource] }>();
const router = useRouter();
const dialog = ref<HTMLDialogElement>();
function containFocus(event: KeyboardEvent) {
  if (event.key !== 'Tab' || !dialog.value) return;
  const controls = Array.from(dialog.value.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]'))
    .filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0);
  const first = controls[0], last = controls[controls.length - 1];
  if (!first || !last) { event.preventDefault(); dialog.value.focus(); return; }
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.value)) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.value)) { event.preventDefault(); first.focus(); }
}
const href = computed(() => props.resource && props.spaceId ? appPath(`/space/${encodeURIComponent(props.spaceId)}/page/${encodeURIComponent(props.resource.pageId)}`) : undefined);
/** 弹窗内打开资料文档：href 保留，普通左键点击走路由内跳转；跳转前先关掉弹窗 */
function openDocument(event: MouseEvent) {
  if (!props.resource) return;
  if (!props.spaceId) { emit('openDocument', props.resource); return; }
  const handled = interceptAppLink(event, () => router.push({ name: 'page', params: { spaceId: props.spaceId!, pageId: props.resource!.pageId } }));
  if (handled) emit('update:open', false);
}
const size = computed(() => props.resource ? formatCourseFileSize(props.resource.sizeBytes) : '');
/** 与 originalPreviewKind 的可预览格式保持一致（此处此前漏了 bmp，会把可预览的 bmp 误报“不支持”） */
const previewSupported = computed(() => Boolean(props.resource && /\.(pdf|txt|md|png|jpe?g|gif|webp|bmp)$/i.test(props.resource.originalName)));
watch(() => props.open, async open => { await nextTick(); if (open && !dialog.value?.open) dialog.value?.showModal(); else if (!open && dialog.value?.open) dialog.value.close(); }, { immediate: true });
onBeforeUnmount(() => dialog.value?.close());
</script>

<template>
  <dialog ref="dialog" class="resource-details" aria-labelledby="resource-details-title" @keydown="containFocus" @close="emit('update:open', false)" @cancel.prevent="emit('update:open', false)" @click="($event.target === dialog) && emit('update:open', false)">
    <template v-if="resource">
      <header><div><span class="resource-details__kind">{{ resource.kind }}</span><h3 id="resource-details-title">{{ resource.title }}</h3></div><button type="button" class="resource-details__close" aria-label="关闭资料详情" autofocus @click="emit('update:open', false)">×</button></header>
      <dl><dt>教师</dt><dd>{{ teacher?.name ?? '未登记教师' }}</dd><dt>教学年份 / 学期</dt><dd>{{ resource.year }}年 · {{ resource.semester }}</dd><dt>周次 / 上课日期</dt><dd>{{ resource.week ? `第 ${resource.week} 周` : '未标注周次' }}{{ resource.lessonDate ? ` · ${resource.lessonDate}` : '' }}</dd><dt>贡献时间</dt><dd>{{ resource.createdAt.replace('T', ' ').replace('Z', ' UTC') }}</dd><dt>原文件名</dt><dd>{{ resource.originalName }}</dd><dt>文件大小</dt><dd>{{ size }}</dd><dt>补充说明</dt><dd>{{ resource.note || '暂无补充说明' }}</dd></dl>
      <p v-if="!previewSupported" class="resource-details__hint">此格式不支持直接预览，请下载原文件后打开。</p>
      <footer><component :is="href ? 'a' : 'button'" :href="href" :type="href ? undefined : 'button'" class="resource-details__document" @click="openDocument($event)">打开资料文档</component><button type="button" @click="emit('report', resource)">举报</button><button type="button" class="resource-details__download" :disabled="!downloadable || resource.status !== 'active'" @click="emit('download', resource.id)">下载原文件</button></footer>
    </template>
  </dialog>
</template>

<style scoped>
.resource-details { box-sizing: border-box; width: min(540px,calc(100vw - 32px)); max-height: calc(100dvh - 48px); padding: 25px; border: 1px solid var(--course-topic-line); border-radius: 7px; background: #fff; color: #465f82; box-shadow: 0 8px 30px #23344c1a; font-family: var(--course-topic-font); }
.resource-details::backdrop { background: rgb(21 40 73 / 32%); }
.resource-details header { display: flex; justify-content: space-between; align-items: flex-start; gap: 15px; }
.resource-details h3 { margin: 9px 0 24px; font-size: 23px; line-height: 1.4; overflow-wrap: anywhere; }
.resource-details__kind { padding: 5px 11px; border-radius: 20px; background: var(--course-topic-soft); color: var(--course-topic-blue); font-size: 13px; }
.resource-details button,.resource-details__document { padding: 10px 14px; border: 1px solid #d5e5f7; border-radius: 9px; background: #fff; color: var(--course-topic-blue); font: inherit; font-size: 13px; cursor: pointer; text-decoration: none; text-align: center; }
.resource-details .resource-details__close { padding: 0; width: 30px; height: 30px; border: 0; background: #f0f7fe; font-size: 24px; flex: none; }
.resource-details dl { display: grid; grid-template-columns: 120px minmax(0,1fr); gap: 15px 12px; margin: 0; font-size: 13px; line-height: 1.5; }
.resource-details dt { color: #647b9e; }.resource-details dd { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.resource-details__hint { margin: 22px 0 0; padding: 12px; background: var(--course-topic-wash); border-radius: 9px; color: #718198; font-size: 14px; line-height: 1.6; }
.resource-details footer { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 10px; margin-top: 26px; }
.resource-details .resource-details__download { background: var(--course-topic-blue); color: #fff; border-color: var(--course-topic-blue); }.resource-details button:disabled { opacity: .5; cursor: default; }
.resource-details button:focus-visible,.resource-details a:focus-visible { outline: 3px solid var(--course-topic-blue); outline-offset: 3px; }
@media(max-width:600px) { .resource-details { padding: 20px; }.resource-details dl { grid-template-columns: 1fr; gap: 5px; }.resource-details dd { margin-bottom: 10px; }.resource-details footer { justify-content: stretch; }.resource-details footer>* { flex: 1; } }
</style>
