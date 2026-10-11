<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import SlPdfViewer from '../../../../../packages/sse-ui/src/embed/SlPdfViewer.vue';
import type { DownloadClient, Resource } from '@/types/course-resources';
import { getAppBasePath } from '@/config/app-base';
import { useCourseOriginalPreview } from '@/composables/course-resources/useCourseOriginalPreview';
const props = defineProps<{
  resource: Resource;
  client: Pick<DownloadClient,'requestCourseFile'>;
  enabled: boolean;
  /** 资源页按页评论：传入即在该预览上开启「评论当页」（锚点 = data-embed-block + 页码） */
  embedBlockId?: string;
  commentsEnabled?: boolean;
  /** 初始定位页（RAG/AI 引用的 ?page=N 深链） */
  initialPage?: number;
}>();
const emit = defineEmits<{ download: [id:string]; commentPage: [page:number] }>();
const preview = useCourseOriginalPreview(props.client, () => props.resource, () => props.enabled);
const workerUrl = computed(() => new URL(getAppBasePath() + 'pdf.worker.min.js', window.location.origin).href);
function imageFailed() { preview.error.value = '图片无法预览，可重新加载或下载原文件。'; }
const loaded = computed(() => Boolean(preview.url.value) && preview.kind.value !== 'unsupported');

/** 按页评论：SlPdfViewer 上报当前页，宿主据此创建「第 N 页」锚点 */
const currentPage = ref(1);
const viewerRef = ref<{ go: (page: number) => void } | null>(null);
let pendingPage: number | null = null;
/** 深链定位：PDF 懒加载未就绪时先记下，就绪后补跳（SlPdfViewer.go 有同样的排队逻辑） */
function go(page: number) {
  if (viewerRef.value?.go) viewerRef.value.go(page);
  else pendingPage = page;
}
watch(() => preview.url.value, () => {
  if (pendingPage === null) return;
  const target = pendingPage; pendingPage = null;
  void nextTick(() => viewerRef.value?.go(target));
});
watch(() => props.initialPage, (page) => { if (page) go(page); }, { immediate: true });
function onCommentPage() { console.error('[DBG-cmt] viewer click, page', currentPage.value); emit('commentPage', currentPage.value); }
defineExpose({ go });
</script>
<template>
  <section class="course-original-preview" aria-label="原文件预览" :aria-busy="preview.loading.value" :data-embed-block="embedBlockId">
    <header class="course-original-preview__bar">
      <span class="course-original-preview__label">原文件预览</span>
      <button v-if="enabled && loaded" type="button" class="course-original-preview__link" @click="emit('download',resource.id)">下载原文件</button>
    </header>
    <p v-if="!enabled" class="course-original-preview__state" role="status">课程原件当前不可用，请确认权限或资料库配置。</p>
    <p v-else-if="preview.loading.value" class="course-original-preview__state" role="status">正在授权加载原文件… <button type="button" class="course-original-preview__link" @click="preview.cancel">取消</button></p>
    <p v-else-if="preview.error.value" class="course-original-preview__state" role="alert">{{ preview.error.value }} <button type="button" class="course-original-preview__link" @click="preview.reload">重新加载</button><span aria-hidden="true"> · </span><button type="button" class="course-original-preview__link" @click="emit('download',resource.id)">下载原文件</button></p>
    <template v-else-if="preview.kind.value === 'pdf' && preview.url.value">
      <SlPdfViewer ref="viewerRef" continuous :key="preview.url.value" :url="preview.url.value" :name="preview.downloadName.value" :worker-src="workerUrl" readonly
        :on-comment-page="commentsEnabled && embedBlockId ? onCommentPage : undefined"
        @page-change="page => currentPage = page" />
    </template>
    <img v-else-if="preview.kind.value === 'image' && preview.url.value" :src="preview.url.value" :alt="resource.title" @error="imageFailed" />
    <template v-else-if="preview.kind.value === 'text'">
      <p v-if="preview.truncated.value" class="course-original-preview__state" role="status">仅预览前 1 MiB 文本；完整内容请下载原文件。</p>
      <pre>{{ preview.text.value }}</pre>
    </template>
    <p v-else-if="preview.kind.value === 'unsupported'" class="course-original-preview__state">此格式暂不支持直接预览，<button type="button" class="course-original-preview__link" @click="emit('download',resource.id)">下载原文件</button>后打开。</p>
    <p v-else-if="enabled" class="course-original-preview__state" role="status">预览已取消。<button type="button" class="course-original-preview__link" @click="preview.reload">重新加载</button></p>
  </section>
</template>
<style scoped>
/* 内容本体即预览：不再做带大标题的「区块」，只有一行安静的来源标签 + 状态 */
.course-original-preview { margin: 16px 0 20px; color: var(--iwiki-fg); font-size: 15px; line-height: 1.6; }
.course-original-preview__bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
.course-original-preview__label { color: var(--iwiki-muted-fg); font-size: 12px; }
.course-original-preview__state { margin: 6px 0; font-size: 13px; line-height: 1.7; color: var(--iwiki-muted-fg); }
.course-original-preview__link { padding: 0; border: 0; background: none; color: var(--iwiki-primary); font: inherit; font-size: inherit; cursor: pointer; }
.course-original-preview__link:hover { text-decoration: underline; }
.course-original-preview img { display: block; max-width: 100%; max-height: 75vh; object-fit: contain; margin: 8px auto; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius); }
.course-original-preview pre { overflow: auto; max-height: 70vh; white-space: pre-wrap; overflow-wrap: anywhere; padding: 18px; background: var(--iwiki-bg); border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius); font: 13px/1.7 var(--iwiki-mono, ui-monospace, monospace); }
</style>
