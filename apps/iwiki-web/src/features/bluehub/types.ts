/** 学生组织传承库前端类型：与 docs/heritage-api.md 的服务端 DTO 一一对应。 */

export type Role = 'member' | 'department_leader' | 'organization_leader';
export type Visibility = 'private' | 'organization' | 'public';
export type ApplicationStatus = 'pending' | 'approved' | 'rejected';
export type Rating = '优秀' | '称职' | '不称职';

export interface Organization {
  id: string;
  name: string;
  description: string;
  version: number;
}

export interface Department {
  id: string;
  organizationId: string;
  parentId: string | null;
  name: string;
  version: number;
}

export interface Membership {
  admissionYear?: number | null;
  displayName: string;
  positionTitle?: string;
  version?: number;
  id: string;
  userId: string;
  organizationId: string;
  departmentId: string | null;
  role: Role;
  startedAt: string;
  endedAt: string | null;
}

export interface Application {
  positionTitle?: string;
  admissionYear?: number | null;
  kind?: 'join' | 'leave';
  membershipId?: string | null;
  applicantName: string;
  id: string;
  userId: string;
  organizationId: string;
  departmentId: string | null;
  role: Role;
  status: ApplicationStatus;
  createdAt: string;
  decidedBy: string | null;
  version: number;
  name?: string;
}

export interface Attachment {
  id: string;
  recordId: string;
  name: string;
  sizeBytes: number;
  createdAt: string;
}

export interface SourceChronology {
  sourceDate?: string | null;
  sourceDateLabel?: string;
  sourceAcademicYear?: number | null;
  sourceCalendarYear?: number | null;
  sourceTimePrecision?: 'day' | 'month' | 'academic_year' | 'year' | 'unknown';
  sourceTimeSource?: 'correction' | 'activity' | 'entry' | 'term' | 'title' | 'unknown';
}

export interface ActivityOverviewItem {
  id: string;
  sourceType: 'activity' | 'archive';
  activityId: string | null;
  archiveDocId: string | null;
  archivePersonId?: string;
  archiveEntryId?: string;
  title: string;
  organizationId: string;
  departmentId: string | null;
  date: string | null;
  dateLabel: string;
  academicYear: number | null;
  calendarYear: number | null;
  timePrecision: 'day' | 'month' | 'academic_year' | 'year' | 'unknown';
}

export interface MemberRevocationPreview {
  organizationId: string;
  departmentId: string | null;
  appointments: Array<{ id: string; departmentId: string | null; role: Role; positionTitle: string; version: number }>;
  endsOwnAccess: boolean;
  lastOrganizationLeader: boolean;
}

export interface ArchivedPersonInput {
  admissionYear?: number | null;
  organizationId: string;
  departmentId: string | null;
  name: string;
  roleTitle: string;
  termLabel: string;
  contextLabel?: string;
}

export interface WorkRecord extends SourceChronology {
  canDelete?: boolean;
  tags: string[];
  id: string;
  userId: string;
  membershipId: string;
  activityId: string;
  organizationId: string;
  departmentId: string | null;
  title: string;
  content: string;
  reflectionTitle?: string;
  reflection: string;
  visibility: Visibility;
  createdAt: string;
  updatedAt: string;
  deletedAt: null;
  version: number;
  authorName: string;
  activityTitle: string;
  canManage: boolean;
  files: Attachment[];
}

export interface Activity {
  id: string;
  organizationId: string;
  departmentId: string | null;
  title: string;
  content: string;
  date: string;
  createdBy: string;
  version: number;
  canManage: boolean;
}

export interface ActivityDetail extends Activity {
  contributions: WorkRecord[];
}

export interface Evaluation {
  id: string;
  membershipId: string;
  teacherId: string;
  periodStart: string;
  periodEnd: string;
  rating: Rating;
  comment: string;
  updatedAt: string;
  version: number;
}

export interface EvaluationView extends Evaluation {
  userId: string;
  organizationId: string;
  departmentId: string | null;
  role: Role;
  memberName: string;
}

export interface BootstrapPayload {
  pendingApprovalCount?: number;
  admissionYear?: number | null;
  realName?: string;
  user: { id: string; name: string };
  permissions: { isTeacher: boolean; isPlatformAdmin: boolean; testAccount?: boolean };
  organizations: Organization[];
  departments: Department[];
  memberships: Membership[];
  applications: Application[];
  linkedProfiles?: ArchivedPerson[];
}

/** 测试身份切换（仅测试账号）：current 为 clear 时表示真实身份。 */
export interface TestRolesState {
  current: string;
  organizations: Pick<Organization, 'id' | 'name'>[];
  departments?: Department[];
}

export interface OrganizationMember extends Membership {
  personKey?: string;
  canManage?: boolean;
  name: string;
  canViewTimeline: boolean;
}

export interface OrganizationDetail {
  structureAcademicYear?: number;
  structureCanManage?: boolean;
  structureYears?: number[];
  academicYear?: number;
  rosterCount?: number;
  organization: Organization;
  departments: Department[];
  members: OrganizationMember[];
}

export interface PersonalProfile {
  admissionYear?: number | null;
  realName: string;
  memberships: Membership[];
  applications: Application[];
}

export interface RecordHistoryEntry {
  id: string;
  recordId: string;
  editorId: string;
  editorName: string;
  editedAt: string;
  version: number;
  title: string;
  content: string;
  reflectionTitle?: string;
  reflection: string;
  tags: string[];
  visibility: Visibility;
}

export interface ArchivedPerson {
  admissionYear?: number | null;
  personKey?: string;
  canRevokeAccess?: boolean;
  academicYears?: number[];
  periodStatus?: 'dated' | 'undated';
  canManage?: boolean;
  id: string;
  name: string;
  organizationId: string;
  departmentId: string | null;
  contextLabel: string;
  roleTitle?: string;
  termLabel?: string;
  linkedUserId?: string | null;
  linkedUserName?: string | null;
  version?: number;
  canViewTimeline?: boolean;
  canBind?: boolean;
  recordCount?: number;
}
export interface ArchivedEntry {
  id: string;
  personId: string;
  title: string;
  date: string | null;
  dateLabel: string;
  evidenceKind: 'planned' | 'reported' | 'authored';
  content: string;
  sources: Array<{ file: string; sha256: string; locator: string; documentId?: string | null }>;
  createdAt: string;
}

/** 策划案文稿：原件承载为可读文档，档案来源可一键跳转。 */
export interface ArchiveDocSummary extends SourceChronology {
  version?: number;
  id: string;
  organizationId: string;
  departmentId: string | null;
  title: string;
  fileKind: 'docx' | 'doc' | 'pdf' | 'txt' | 'md' | 'other';
  fileName: string;
  sha256: string;
  sizeBytes: number;
  note: string;
  createdAt: string;
  citedEntries: number;
}
export interface ArchiveDocCitation {
  entryId: string;
  title: string;
  date: string | null;
  dateLabel: string;
  personId: string;
  personName: string;
  locator: string;
}
export interface ArchiveDocDetail extends ArchiveDocSummary {
  canCorrectTime?: boolean;
  content: string;
  citations: ArchiveDocCitation[];
}

/** 历史档案人物评级：仅教师可评，可读时间轴者可见结果。 */
export interface ArchivedEvaluation {
  rating: Rating;
  comment: string;
  teacherId: string;
  teacherName: string | null;
  updatedAt: string;
}
export interface ArchivedEvaluationState {
  canRate: boolean;
  mine: ArchivedEvaluation | null;
  evaluations: ArchivedEvaluation[];
}
/** 评测记录页批量读取：全组织档案评级一次取回，逐人仍按时间轴可读性过滤。 */
export interface ArchiveRatingSummary {
  personId: string;
  mine: ArchivedEvaluation | null;
  evaluations: ArchivedEvaluation[];
}
export interface ArchiveRatingsState {
  canRate: boolean;
  ratings: ArchiveRatingSummary[];
}

/** 当前登录者在本组织、本部门范围内的可见角色：仅用于界面呈现，判权以服务端为准。 */
export type ViewerRole = 'teacher' | 'organization_leader' | 'department_leader' | 'member' | 'guest';

export const ROLE_LABEL: Record<Role, string> = {
  member: '成员',
  department_leader: '部门负责人',
  organization_leader: '组织负责人',
};

export const VISIBILITY_LABEL: Record<Visibility, string> = {
  public: '公开 · 附件进入书房，复盘进入成果池',
  organization: '仅组织内可见',
  private: '仅自己可见',
};

/** 记录列表查询条件；全部为服务端筛选，前端不做权限裁剪。 */
export interface RecordQuery {
  organizationId?: string;
  departmentId?: string;
  activityId?: string;
  userId?: string;
  membershipId?: string;
  tag?: string;
  search?: string;
  limit?: number;
  offset?: number;
}
