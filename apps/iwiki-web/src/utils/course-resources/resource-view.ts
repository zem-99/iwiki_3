import type { Resource, ResourceKind } from '@/types/course-resources';

export const COURSE_RESOURCE_KINDS: readonly ResourceKind[] = ['课件','真题','其他'];
export type CourseResourceSort = 'default' | 'uploaded';
export type CourseResourceGroup = { key: string; label: string; kind: ResourceKind; resources: Resource[]; total: number };
export function parseCourseResourceKind(value: unknown): ResourceKind | null {
  return typeof value === 'string' && COURSE_RESOURCE_KINDS.includes(value as ResourceKind) ? value as ResourceKind : null;
}
/**
 * 总览卡片只预览 4 条，但「查看更多」的下拉栏要能直接跳到该类型的任意一份文件，
 * 因此按与 `courseOverviewGroups` 完全相同的过滤口径给出全量列表（顺序也一致）。
 */
export function courseKindResources(resources: readonly Resource[]): Map<ResourceKind, Resource[]> {
  const map = new Map<ResourceKind, Resource[]>(COURSE_RESOURCE_KINDS.map(kind => [kind, [] as Resource[]]));
  for (const resource of resources) if (resource.status === 'active') map.get(resource.kind)?.push(resource);
  return map;
}
/** Overview preserves the server's authorized default order; it does not invent cards. */
export function courseOverviewGroups(resources: readonly Resource[]): CourseResourceGroup[] {
  return COURSE_RESOURCE_KINDS.map(kind => {
    const items = resources.filter(resource => resource.status === 'active' && resource.kind === kind);
    return {key:kind,label:kind,kind,resources:items.slice(0,4),total:items.length};
  });
}
/** Only explicit in-term sort controls differ from the authoritative default order. */
export function courseSemesterGroups(resources: readonly Resource[], kind: ResourceKind, sort: CourseResourceSort): CourseResourceGroup[] {
  const periods = new Map<string,Resource[]>();
  for (const resource of resources) {
    if (resource.status !== 'active' || resource.kind !== kind) continue;
    const key = `${resource.year} ${resource.semester}`;
    const items = periods.get(key) ?? []; items.push(resource); periods.set(key,items);
  }
  const semesterOrder = {秋:0,春:1,其他:2};
  const text = (a:string,b:string) => a < b ? -1 : a > b ? 1 : 0;
  return [...periods].map(([key,items]) => ({key,label:key,kind,total:items.length,resources:items.sort((a,b) => {
    if (sort === 'default' && kind === '课件') {
      const order = (a.sequence ?? 0) - (b.sequence ?? 0); if (order) return order;
    }
    return text(b.createdAt,a.createdAt) || text(a.id,b.id);
  })})).sort((a,b) => b.resources[0].year-a.resources[0].year || semesterOrder[a.resources[0].semester]-semesterOrder[b.resources[0].semester]);
}
