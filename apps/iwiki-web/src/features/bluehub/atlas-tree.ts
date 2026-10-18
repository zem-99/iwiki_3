import type { ArchivedPerson, Department, OrganizationMember } from './types';

export type AtlasMember = OrganizationMember & { profile?: ArchivedPerson; accountMembership?: OrganizationMember };
export interface AtlasNode {
  id: string;
  name: string;
  department?: Department;
  memberList: AtlasMember[];
  children: AtlasNode[];
  expanded: boolean;
}
