import { createHash } from 'node:crypto';
import { SEMESTERS, RESOURCE_KINDS } from './contracts.js';
import type { Resource, ResourceInput } from './contracts.js';

function invalid(field: string, message: string): never {
  throw Object.assign(new Error(message), { code: 'VALIDATION', fieldErrors: { [field]: message } });
}
function nonempty(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(field, `${field}不能为空`);
  return value.trim();
}
export function normalizeCourseName(name: string): string {
  if (typeof name !== 'string') invalid('name', '课程名必须是文本');
  return nonempty(name.normalize('NFKC'), 'name');
}
export function validateResource(input: ResourceInput): ResourceInput {
  if (!input || typeof input !== 'object') invalid('resource', '资料字段无效');
  const courseId = nonempty(input.courseId, 'courseId');
  const teacherId = input.teacherId === null ? null : nonempty(input.teacherId, 'teacherId');
  if (!Number.isInteger(input.year) || input.year < 1000 || input.year > 9999) invalid('year', '年份必须是四位整数');
  if (!SEMESTERS.includes(input.semester)) invalid('semester', '学期无效');
  if (!RESOURCE_KINDS.includes(input.kind)) invalid('kind', '资料类型无效');
  if (input.sequence !== null && (!Number.isSafeInteger(input.sequence) || input.sequence <= 0)) invalid('sequence', '顺序号必须是正整数');
  if (input.kind === '课件' && (teacherId === null || input.sequence === null)) invalid(teacherId === null ? 'teacherId' : 'sequence', '课件需要教师及顺序号');
  const title = nonempty(input.title, 'title');
  if (typeof input.note !== 'string') invalid('note', '备注必须是文本');
  if(input.week!==undefined&&input.week!==null&&(!Number.isSafeInteger(input.week)||input.week<1||input.week>30))invalid('week','周次必须为1至30');
  if(input.lessonDate!==undefined&&input.lessonDate!==null&&(!/^\d{4}-\d{2}-\d{2}$/.test(input.lessonDate)||!Number.isFinite(Date.parse(input.lessonDate))||new Date(input.lessonDate).toISOString().slice(0,10)!==input.lessonDate))invalid('lessonDate','日期无效');
  // Explicit field projection prevents client identity/status fields leaking through.
  return { courseId, teacherId, year: input.year, semester: input.semester, kind: input.kind,
    title, sequence: input.sequence, note: input.note.trim(), ...(input.week!==undefined?{week:input.week}:{}),...(input.lessonDate!==undefined?{lessonDate:input.lessonDate}:{}) };
}

function safePart(value: string): string {
  return value.normalize('NFKC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/\.{2,}/g, '_').trim().replace(/[. ]+$/g, '') || '_';
}
function truncateUtf8(value: string, maxBytes: number): string {
  let text = '';
  let used = 0;
  for (const char of value) {
    const size = Buffer.byteLength(char);
    if (used + size > maxBytes) break;
    text += char; used += size;
  }
  return text;
}
export function buildDownloadName(courseName: string, teacherName: string | null, input: ResourceInput, originalName: string): string {
  const clean = validateResource(input);
  const original = nonempty(originalName, 'originalName');
  if (/[\\/\u0000-\u001f\u007f]/.test(original) || original === '.' || original === '..') invalid('originalName', '原名必须是单个文件名');
  const dot = original.lastIndexOf('.');
  const extension = dot > 0 && dot < original.length - 1 ? original.slice(dot) : '';
  if (/[\\/:*?"<>|\u0000-\u001f\u007f]/.test(extension)) invalid('originalName', '扩展名无效');
  const parts = [safePart(normalizeCourseName(courseName))];
  if (clean.kind === '课件') parts.push(safePart(nonempty(teacherName, 'teacherName')));
  parts.push(`${clean.year}${clean.semester}`, clean.kind);
  if (clean.kind === '课件') parts.push(String(clean.sequence).padStart(2, '0'));
  parts.push(safePart(clean.title));
  const stem = parts.join('_');
  if (Buffer.byteLength(stem + extension) <= 180) return stem + extension;
  const suffix = '_' + createHash('sha256').update(JSON.stringify([courseName, teacherName, clean, original])).digest('hex').slice(0, 12);
  const budget = 180 - Buffer.byteLength(suffix + extension);
  if (budget < 1) invalid('originalName', '扩展名过长');
  return truncateUtf8(stem, budget) + suffix + extension;
}
const semesterOrder = { 秋: 0, 春: 1, 其他: 2 } as const;
const kindOrder = { 课件: 0, 真题: 1, 其他: 2 } as const;
function compareText(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
export function compareResources(a: Resource, b: Resource): number {
  const kind = kindOrder[a.kind] - kindOrder[b.kind];
  if (kind) return kind;
  const calendar = b.year - a.year || semesterOrder[a.semester] - semesterOrder[b.semester];
  if (calendar) return calendar;
  if (a.kind === '课件') {
    const sequence = (a.sequence ?? 0) - (b.sequence ?? 0);
    if (sequence) return sequence;
  }
  return compareText(b.createdAt, a.createdAt) || compareText(a.id, b.id);
}
export function makeDuplicateKey(input: ResourceInput): string {
  const clean = validateResource(input);
  return JSON.stringify([clean.courseId, clean.teacherId, clean.year, clean.semester, clean.kind, clean.title.normalize('NFKC').trim()]);
}
