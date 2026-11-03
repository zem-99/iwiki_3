<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { apiUrl } from '@/config/api-base';
import { getToken } from '@/services/auth-token';

const props = defineProps<{
  files: { id: string; name: string; type: string }[];
  mode: 'manager' | 'receipt';
  responseId?: string;
  token?: string;
}>();
const error = ref('');
const preview = ref<{ name: string; type: string; url: string }>();
const loadingId = ref('');

function canPreview(type: string): boolean { return type === 'application/pdf' || type.startsWith('image/'); }
function source(id: string, inline: boolean): string {
  if (props.mode === 'receipt') return apiUrl(`/forms/receipt/${props.responseId}/attachments/${id}?token=${encodeURIComponent(props.token ?? '')}${inline ? '&mode=preview' : ''}`);
  return apiUrl(`/forms/attachments/${id}${inline ? '?mode=preview' : ''}`);
}
async function fetchBlob(id: string, inline: boolean): Promise<{ blob: Blob; url: string }> {
  const headers = new Headers();
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(source(id, inline), { headers });
  if (!response.ok) throw new Error('附件读取失败或无权限');
  const blob = await response.blob();
  return { blob, url: URL.createObjectURL(blob) };
}
async function showPreview(file: { id: string; name: string; type: string }) {
  if (loadingId.value) return;
  error.value = '';
  loadingId.value = file.id;
  try {
    const result = await fetchBlob(file.id, true);
    closePreview();
    preview.value = { name: file.name, type: file.type, url: result.url };
  } catch (e) { error.value = e instanceof Error ? e.message : '附件预览失败'; }
  finally { loadingId.value = ''; }
}
async function download(file: { id: string; name: string }) {
  error.value = '';
  try {
    const result = await fetchBlob(file.id, false);
    const anchor = document.createElement('a');
    anchor.href = result.url;
    anchor.download = file.name;
    anchor.click();
    URL.revokeObjectURL(result.url);
  } catch (e) { error.value = e instanceof Error ? e.message : '附件下载失败'; }
}
function closePreview() {
  if (preview.value) URL.revokeObjectURL(preview.value.url);
  preview.value = undefined;
}
onBeforeUnmount(closePreview);
</script>

<template>
  <div class="attachment-actions">
    <p v-if="error" class="attachment-error">{{ error }}</p>
    <div v-for="file in files" :key="file.id" class="attachment-row">
      <span :title="file.name">{{ file.name }}</span>
      <div><button v-if="canPreview(file.type)" :disabled="loadingId === file.id" @click="showPreview(file)">{{ loadingId === file.id ? '加载中…' : '预览' }}</button><button @click="download(file)">下载</button></div>
    </div>
    <SlModal :model-value="Boolean(preview)" :title="preview?.name ?? '附件预览'" width="900px" @update:model-value="closePreview">
      <div v-if="preview" class="attachment-preview"><iframe v-if="preview.type === 'application/pdf'" :src="preview.url" title="PDF 附件预览" /><img v-else :src="preview.url" :alt="preview.name" /></div>
    </SlModal>
  </div>
</template>

<style scoped>
.attachment-actions { display: grid; gap: .4rem; margin-top: .5rem; }.attachment-row { display: flex; align-items: center; justify-content: space-between; gap: .75rem; padding: .45rem .6rem; border-radius: var(--iwiki-radius); background: var(--iwiki-muted); }.attachment-row>span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }.attachment-row>div { display: flex; gap: .6rem; flex: none; }.attachment-row button { padding: 0; border: 0; background: none; color: var(--iwiki-primary); font: inherit; font-size: .75rem; cursor: pointer; }.attachment-error { margin: 0; color: var(--iwiki-danger); font-size: .75rem; }.attachment-preview { height: 70vh; }.attachment-preview iframe { width: 100%; height: 100%; border: 0; }.attachment-preview img { display: block; max-width: 100%; max-height: 70vh; margin: auto; }
</style>
