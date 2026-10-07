import { onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import type { DownloadClient, Resource } from '@/types/course-resources';
export type OriginalPreviewKind = 'none' | 'pdf' | 'image' | 'text' | 'unsupported';
const TEXT_LIMIT = 1024 * 1024;
export function originalPreviewKind(name: string): OriginalPreviewKind {
  if (/\.pdf$/i.test(name)) return 'pdf';
  if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(name)) return 'image';
  if (/\.(txt|md)$/i.test(name)) return 'text';
  return 'unsupported';
}
export function useCourseOriginalPreview(
  client: Pick<DownloadClient, 'requestCourseFile'>,
  resource: MaybeRefOrGetter<Resource | null>,
  enabled: MaybeRefOrGetter<boolean>,
  environment: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL,
) {
  const kind = ref<OriginalPreviewKind>('none'), url = ref(''), text = ref(''), downloadName = ref('');
  const loading = ref(false), error = ref(''), truncated = ref(false);
  let current = 0, controller: AbortController | null = null;
  function clear() {
    current++; controller?.abort(); controller = null;
    if (url.value) environment.revokeObjectURL(url.value);
    url.value = ''; text.value = ''; downloadName.value = ''; error.value = ''; truncated.value = false; loading.value = false; kind.value = 'none';
  }
  async function reload() {
    clear();
    const item = toValue(resource), token = current;
    if (!item || item.status !== 'active' || !toValue(enabled)) return;
    const format = originalPreviewKind(item.originalName); kind.value = format;
    if (format === 'unsupported') return;
    const request = new AbortController(); controller = request; loading.value = true;
    const active = () => token === current && !request.signal.aborted;
    try {
      // The same native authenticated endpoint and final ACL check as original downloads.
      const response = await client.requestCourseFile(item.id, request.signal);
      if (!active()) return;
      if (format === 'text') {
        const content = await response.blob.slice(0, TEXT_LIMIT).text();
        if (!active()) return;
        // Render as escaped text, never HTML or interpreted Markdown.
        text.value = content; truncated.value = response.blob.size > TEXT_LIMIT;
      } else {
        const mime = format === 'pdf' ? 'application/pdf' : /\.png$/i.test(item.originalName) ? 'image/png'
          : /\.jpe?g$/i.test(item.originalName) ? 'image/jpeg' : /\.gif$/i.test(item.originalName) ? 'image/gif'
          : /\.webp$/i.test(item.originalName) ? 'image/webp' : 'image/bmp';
        url.value = environment.createObjectURL(new Blob([response.blob], {type:mime}));
      }
      downloadName.value = response.downloadName;
    } catch {
      if (active()) error.value = '原文件预览不可用，请确认权限或重新加载。';
    } finally { if (token === current) { loading.value = false; controller = null; } }
  }
  watch(() => { const item = toValue(resource); return [toValue(enabled), item?.id, item?.version, item?.status, item?.originalName]; }, () => { void reload(); }, {immediate:true,flush:'sync'});
  onScopeDispose(clear);
  return {kind,url,text,downloadName,loading,error,truncated,reload,cancel:clear};
}
