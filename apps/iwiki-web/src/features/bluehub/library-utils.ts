export function matchesDocument(document: { title: string; tags: string[]; categoryId: string; projectId?: string }, query: string, category: string, project: string): boolean {
  const normalized = query.trim().toLocaleLowerCase();
  return (!category || document.categoryId === category) && (!project || document.projectId === project) && (!normalized || [document.title, ...document.tags].join(' ').toLocaleLowerCase().includes(normalized));
}
export function uploadError(file: { size: number; name: string; type: string }): string {
  if (!file.size) return '请选择有内容的文件。';
  if (file.size > 20 * 1024 * 1024) return '文件超过 20 MB，请压缩后重试。';
  if (/\.(html?|svg|js|mjs|exe|sh)$/i.test(file.name) || /html|javascript|svg/i.test(file.type)) return '不支持网页、脚本或可执行文件，请使用 PDF、图片或办公文档。';
  return '';
}
export function isPanGesture(dx: number, dy: number): boolean { return Math.hypot(dx, dy) > 6; }
export function attachmentPreviewKind(mime: string, signature: string): 'pdf' | 'image' | 'none' {
  if (mime === 'application/pdf' && signature === '%PDF-') return 'pdf';
  if (/^image\/(png|jpeg|gif|webp)$/i.test(mime)) return 'image';
  return 'none';
}
export function documentSection(text: string): { heading?: string; body: string } {
  const [first = '', ...rest] = text.split('\n');
  if (/^#{1,3}\s/.test(first)) return { heading: first.replace(/^#{1,3}\s+/, ''), body: rest.join('\n') };
  if (rest.length && first.trim().length <= 35) return { heading: first.trim(), body: rest.join('\n') };
  return { body: text };
}
