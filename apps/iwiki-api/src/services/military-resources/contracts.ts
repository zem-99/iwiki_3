export const militaryKinds = ['课件', '真题', '复习笔记', '其他资料'] as const;
export type MilitaryKind = typeof militaryKinds[number];
export interface MilitaryDraft { title: string; kind: MilitaryKind; year: number | null; note: string }
export interface MilitaryUpload { id: string; originalName: string; mime: string; sizeBytes: number }
export interface MilitaryResource extends MilitaryDraft, Omit<MilitaryUpload, 'id'> {
  id: string; authorId: string; authorName: string; createdAt: string; updatedAt: string;
  version: number; canManage: boolean; previewable: boolean;
}
export class MilitaryError extends Error {
  constructor(public status: number, message: string, public code?: 'preview-unavailable') { super(message); }
}
export function fail(status: number, message: string): never { throw new MilitaryError(status, message); }
export function previewUnavailable(): never { throw new MilitaryError(503, '此文件暂时无法预览，请下载原始文件', 'preview-unavailable'); }
export function object(input: unknown, allowed: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, '请求必须是对象');
  const data = input as Record<string, unknown>;
  if (Object.keys(data).some(key => !allowed.includes(key))) fail(400, '包含不支持的字段');
  return data;
}
export function kind(input: unknown): MilitaryKind {
  if (!militaryKinds.includes(input as MilitaryKind)) fail(400, '资料分类无效');
  return input as MilitaryKind;
}
export function draft(data: Record<string, unknown>): MilitaryDraft {
  if (typeof data.title !== 'string' || !data.title.trim() || data.title.trim().length > 200) fail(400, '标题无效');
  if (typeof data.note !== 'string' || data.note.length > 2000) fail(400, '说明无效');
  if (data.year !== null && (typeof data.year !== 'number' || !Number.isInteger(data.year) || data.year < 1900 || data.year > 2100)) fail(400, '年份无效');
  return { title: data.title.trim(), kind: kind(data.kind), year: data.year as number | null, note: data.note };
}
export function version(input: unknown): number {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 1) fail(400, '需要有效的 expectedVersion');
  return input;
}
