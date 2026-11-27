import { onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter } from 'vue';
import type { DownloadClient, Resource } from '@/types/course-resources';
export type OriginalPreviewKind = 'none' | 'pdf' | 'image' | 'text' | 'unsupported';
const TEXT_LIMIT = 1024 * 1024;
/**
 * 预览请求的看门狗。
 *
 * 这条请求会把整份原文件读成 Blob，正常情况下几秒内完成；但实测存在请求一直不返回
 * 的情况（传输层卡住时没有超时），界面就永远停在「正在授权加载原文件…」。
 * 给一个足够宽的兜底（60s，容纳大 PDF 在慢速网络下的正常下载），超时后中止并给出
 * 可重试的错误态，而不是无限转圈。
 */
const PREVIEW_WATCHDOG_MS = 60_000;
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
    const watchdog = setTimeout(() => request.abort(), PREVIEW_WATCHDOG_MS);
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
      // 用 token 判定而非 active()：看门狗中止时不改 token，仍要给出可重试的错误态；
      // 用户点「取消」/切页走 clear()，会自增 token，此时不再改状态。
      if (token === current) error.value = '原文件预览不可用，请确认权限或重新加载。';
    } finally {
      clearTimeout(watchdog);
      if (token === current) { loading.value = false; controller = null; }
    }
  }
  watch(() => { const item = toValue(resource); return [toValue(enabled), item?.id, item?.version, item?.status, item?.originalName]; }, () => { void reload(); }, {immediate:true,flush:'sync'});
  onScopeDispose(clear);
  return {kind,url,text,downloadName,loading,error,truncated,reload,cancel:clear};
}
