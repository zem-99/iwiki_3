<script setup lang="ts">
import { computed } from 'vue';
import SlPdfViewer from '../../../../../packages/sse-ui/src/embed/SlPdfViewer.vue';
import type { DownloadClient, Resource } from '@/types/course-resources';
import { getAppBasePath } from '@/config/app-base';
import { useCourseOriginalPreview } from '@/composables/course-resources/useCourseOriginalPreview';
const props = defineProps<{ resource: Resource; client: Pick<DownloadClient,'requestCourseFile'>; enabled: boolean }>();
const emit = defineEmits<{ download: [id:string] }>();
const preview = useCourseOriginalPreview(props.client, () => props.resource, () => props.enabled);
const workerUrl = computed(() => new URL(getAppBasePath() + 'pdf.worker.min.js', window.location.origin).href);
function imageFailed() { preview.error.value = '图片无法预览，可重新加载或下载原文件。'; }
</script>
<template>
  <section class="course-original-preview" aria-label="原文件预览" :aria-busy="preview.loading.value">
    <h2>原文件预览</h2>
    <p v-if="!enabled" role="status">课程原件当前不可用，请确认权限或资料库配置。</p>
    <p v-else-if="preview.loading.value" role="status">正在授权加载原文件… <button type="button" @click="preview.cancel">取消</button></p>
    <p v-else-if="preview.error.value" role="alert">{{ preview.error.value }} <button type="button" @click="preview.reload">重新加载</button></p>
    <template v-else-if="preview.kind.value === 'pdf' && preview.url.value">
      <SlPdfViewer :key="preview.url.value" :url="preview.url.value" :name="preview.downloadName.value" :worker-src="workerUrl" readonly />
    </template>
    <img v-else-if="preview.kind.value === 'image' && preview.url.value" :src="preview.url.value" :alt="resource.title" @error="imageFailed" />
    <template v-else-if="preview.kind.value === 'text'">
      <p v-if="preview.truncated.value" role="status">仅预览前 1 MiB 文本；完整内容请下载原文件。</p>
      <pre>{{ preview.text.value }}</pre>
    </template>
    <p v-else-if="preview.kind.value === 'unsupported'">此格式暂不支持直接预览，请下载原文件后打开。</p>
    <p v-else-if="enabled" role="status">预览已取消。<button type="button" @click="preview.reload">重新加载</button></p>
    <button v-if="enabled" type="button" class="course-original-preview__download" @click="emit('download',resource.id)">下载原文件</button>
  </section>
</template>
<style scoped>
.course-original-preview { margin: 20px 0; padding: 20px 0; border-block: 1px solid #e1e7ef; color: #334155; font-size: 15px; line-height: 1.6; }
.course-original-preview h2 { margin: 0 0 16px; padding: 0; border: 0; font-size: 22px; line-height: 1.4; color: #172b4d; }
.course-original-preview p { font-size: 14px; line-height: 1.7; }
.course-original-preview img { display: block; max-width: 100%; max-height: 75vh; object-fit: contain; margin: 0 auto 16px; }
.course-original-preview pre { overflow: auto; max-height: 70vh; white-space: pre-wrap; overflow-wrap: anywhere; padding: 18px; background: var(--iwiki-muted); border: 1px solid #e2e8f0; border-radius: 8px; font: 14px/1.7 ui-monospace,monospace; }
.course-original-preview button { cursor: pointer; border: 1px solid #b9d6f3; border-radius: 7px; background: var(--iwiki-card); padding: 7px 12px; color: #246bb2; font: inherit; }
.course-original-preview__download { margin-top: 12px; }
</style>
