import type { Department } from './types';

/** 同名部门用完整隶属路径区分；异常节点只显示已确认的路径。 */
export function departmentPath(departments: readonly Department[], departmentId: string | null): string {
  const lookup = new Map(departments.map(item => [item.id, item]));
  const selected = departmentId ? lookup.get(departmentId) : undefined;
  const parts: string[] = [];
  const visited = new Set<string>();
  let current = selected;
  while (current && !visited.has(current.id) && current.organizationId === selected?.organizationId) {
    visited.add(current.id);
    parts.unshift(current.name);
    current = current.parentId ? lookup.get(current.parentId) : undefined;
  }
  return parts.join(' / ');
}

export function isWithinDepartment(departments: readonly Department[], ancestorId: string, targetId: string | null): boolean {
  const lookup = new Map(departments.map(item => [item.id, item]));
  const ancestor = lookup.get(ancestorId);
  const visited = new Set<string>();
  let current = targetId ? lookup.get(targetId) : undefined;
  while (ancestor && current && !visited.has(current.id) && current.organizationId === ancestor.organizationId) {
    if (current.id === ancestorId) return true;
    visited.add(current.id);
    current = current.parentId ? lookup.get(current.parentId) : undefined;
  }
  return false;
}

export function departmentLeaderLabel(departments: readonly Department[], departmentId: string | null): string {
  return departments.find(item => item.id === departmentId)?.parentId ? '子部门负责人' : '部门负责人';
}
