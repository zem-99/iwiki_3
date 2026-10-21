import type { ArchivedPerson, Department, OrganizationMember } from './types';

/** Every card represents exactly one appointment or archive association. */
export type AtlasMember = OrganizationMember & { profile?: ArchivedPerson; accountMembership?: OrganizationMember };
export interface AtlasNode {
  id: string;
  name: string;
  department: Department;
  memberList: AtlasMember[];
  childCount: number;
}
