/** Preserve native HTTP/root-relative sources; private previews add only same-origin blobs. */
export function isPdfPreviewUrl(value: string, origin: string): boolean {
  const url = value.trim();
  if (/^(https?:)?\//i.test(url)) return true;
  if (!url.startsWith('blob:')) return false;
  try { return origin !== 'null' && new URL(url).origin === origin; } catch { return false; }
}
