import type { Course, Resource, Teacher } from './contracts.js';
import { RESOURCE_KINDS } from './contracts.js';
import { compareResources } from './rules.js';

/** Paths are supplied only by the host after live authorization/publication checks. */
export type CourseIndexRenderContext = { documentPaths: Record<string, string> };
function text(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\`*_{}[\]()#+.!|~\-]/g, '\\$&');
}
function label(value: string): string { return text(value.replace(/[\r\n]/g, ' ')); }
function url(value: string): string {
  return value.replace(/[()[\]<>\\]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
}
function documentLink(name: string, pageId: string, context?: CourseIndexRenderContext): string {
  const path = context?.documentPaths[pageId];
  // No invented spaces, external URLs, HTML or executable schemes.
  return path && /^\/space\/[^/?#\s]+\/page\/[^/?#\s]+$/.test(path)
    ? `[${label(name)}](${url(path)})` : label(name);
}
/** Pure renderer. The host filters source ACLs/lifecycle before publishing its output. */
export function renderCourseIndex(course: Course, teachers: Teacher[], resources: Resource[], context?: CourseIndexRenderContext): string {
  const lines = [`# ${label(course.name)}`, '', text(course.introduction), '', '## 任教老师', ''];
  for (const teacher of teachers) {
    lines.push(`- ${teacher.pageId ? documentLink(teacher.name, teacher.pageId, context) : label(teacher.name)}`);
  }
  lines.push('', '## 学习资料', '');
  const ordered = resources.filter(resource => resource.status === 'active').sort(compareResources);
  for (const kind of RESOURCE_KINDS) {
    lines.push(`### ${kind}`, '');
    for (const resource of ordered.filter(resource => resource.kind === kind)) {
      const teacher = teachers.find(value => value.id === resource.teacherId);
      const details = [String(resource.year) + resource.semester, teacher?.name,
        kind === '课件' ? `顺序号 ${resource.sequence}` : undefined,
        resource.week ? `第 ${resource.week} 周` : undefined,
        resource.lessonDate ?? undefined].filter(Boolean).map(value => label(value!)).join(' · ');
      const file = url(`/api/course-resources/resources/${encodeURIComponent(resource.id)}/file`);
      lines.push(`- ${documentLink(resource.title, resource.pageId, context)} — ${details} · [原文件](${file})`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** Initial editable resource body uses the authenticated module endpoint, never a stored filename. */
export function renderRegisteredResourceDocument(resourceId: string, note: string): string {
  return `${text(note)}\n\n[原文件](${url(`/api/course-resources/resources/${encodeURIComponent(resourceId)}/file`)})\n`;
}
