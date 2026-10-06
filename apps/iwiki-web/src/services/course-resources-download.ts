import type { DownloadClient } from '../types/course-resources';
export type DownloadEnvironment = {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
  createAnchor(): { href: string; download: string; click(): void; remove(): void };
};
const browserEnvironment: DownloadEnvironment = {
  createObjectURL: blob => URL.createObjectURL(blob),
  revokeObjectURL: url => URL.revokeObjectURL(url),
  createAnchor: () => document.createElement('a'),
};
function checkAbort(signal: AbortSignal): void {
  if (signal.aborted) throw Object.assign(new Error('下载已取消'), { name: 'AbortError' });
}
/** The canonical T4 client resolves only after a complete successful response Blob. */
export async function saveCourseDownload(client: DownloadClient, ids: string[], signal: AbortSignal, environment: DownloadEnvironment = browserEnvironment): Promise<void> {
  checkAbort(signal);
  const selected = [...new Set(ids)];
  if (!selected.length) throw new Error('请选择资料');
  const response = selected.length === 1 ? await client.requestCourseFile(selected[0], signal) : await client.requestCourseZip(selected, signal);
  checkAbort(signal);
  const url = environment.createObjectURL(response.blob);
  let anchor: ReturnType<DownloadEnvironment['createAnchor']> | undefined;
  try {
    anchor = environment.createAnchor(); anchor.href = url;
    anchor.download = response.downloadName.replace(/[\\/\u0000-\u001f\u007f]/g, '_');
    checkAbort(signal); anchor.click();
  } finally {
    try { anchor?.remove(); } finally { environment.revokeObjectURL(url); }
  }
}
/** UI lifecycle: a single active save, cancellation and unconditional loading reset. Selection remains caller-owned. */
export function createCourseDownloadController(client: DownloadClient, environment: DownloadEnvironment = browserEnvironment) {
  let active: AbortController | null = null;
  return {
    get loading(): boolean { return active !== null; },
    cancel(): void { active?.abort(); },
    async save(ids: string[], signal: AbortSignal): Promise<void> {
      if (active) throw new Error('下载正在进行');
      const controller = new AbortController(); active = controller;
      const onAbort = () => controller.abort();
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) controller.abort();
      try { await saveCourseDownload(client, ids, controller.signal, environment); }
      finally { signal.removeEventListener('abort', onAbort); active = null; }
    },
  };
}
