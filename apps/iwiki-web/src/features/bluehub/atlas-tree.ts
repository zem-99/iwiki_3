import type { ArchivedPerson, Department, OrganizationMember } from './types';

/** Appointment IDs are preserved so actions always target one explicit role. */
export type AtlasMember = OrganizationMember & { profile?: ArchivedPerson; accountMembership?: OrganizationMember };
export interface AtlasNode {
  id: string;
  name: string;
  department: Department;
  memberList: AtlasMember[];
  childCount: number;
}
export interface AtlasCohort {
  kind: 'cohort';
  id: string;
  admissionYear: number | null;
  memberList: AtlasMember[];
}
export type AtlasBranch = ({ kind: 'department' } & AtlasNode) | AtlasCohort;

/** A cohort is one tree leaf; appointments inside it retain their own action targets. */
export function groupAtlasMembers(members: readonly AtlasMember[]): AtlasCohort[] {
  const groups = new Map<number | null, AtlasMember[]>();
  for (const member of members) {
    const value = member.admissionYear ?? member.profile?.admissionYear;
    const year = Number.isInteger(value) ? value! : null;
    const group = groups.get(year);
    if (group) group.push(member); else groups.set(year, [member]);
  }
  return [...groups].sort(([a], [b]) => a === null ? 1 : b === null ? -1 : b - a)
    .map(([admissionYear, memberList]) => ({ kind: 'cohort', id: `cohort:${admissionYear ?? 'unknown'}`, admissionYear, memberList }));
}

/** An activity assignment such as “宣讲负责人” is never an organization office. */
export function isScopeLeader(member: AtlasMember, scopeId: string): boolean {
  if (!member.profile) return scopeId ? member.role === 'department_leader' : member.role === 'organization_leader';
  const title = (member.profile.roleTitle || '').replace(/[（(][^）)]*[）)]/g, '').replace(/^(往届|原任|前任|原|前)/, '').trim();
  return scopeId ? /^(?:正|副)?(?:部长|部長|主任|队长|组长)$/.test(title)
    : /^(?:正|副)?(?:会长|主席|理事长|社长|团长|总负责人)$/.test(title);
}
export function personCount(members: readonly AtlasMember[]): number {
  return new Set(members.map(member => member.personKey || member.profile?.personKey || member.profile?.linkedUserId || member.userId || `archive:${member.id}`)).size;
}
