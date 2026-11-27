/** 党务板块类型：与 /api/party 返回一一对应（列名同 party schema 的 camelCase）。 */

export type PartyRole = 'teacher' | 'secretary' | 'member' | 'guest';
export type MemberType = 'secretary' | 'member';
export type PoliticalStatus = '共青团员' | '入党积极分子' | '发展对象' | '预备党员';
export type RecordType = 'milestone' | 'study' | 'volunteer';
export type RecordStatus = 'pending' | 'approved' | 'rejected';
export type ActivityCategory = '实践学习' | '理论学习' | '其他';

export const POLITICAL_STATUSES: PoliticalStatus[] = ['共青团员', '入党积极分子', '发展对象', '预备党员'];
export const MILESTONE_TYPES = [
  '提交申请书',
  '入党谈话',
  '确定为入党积极分子',
  '确定为发展对象',
  '确定为预备党员',
] as const;
export const RECORD_TYPE_LABEL: Record<RecordType, string> = {
  milestone: '时间节点',
  study: '学时活动',
  volunteer: '志愿活动',
};
export const RECORD_STATUS_LABEL: Record<RecordStatus, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回',
};
export const MEMBER_TYPE_LABEL: Record<MemberType, string> = {
  secretary: '团支书',
  member: '成员',
};
export const ROLE_LABEL: Record<PartyRole, string> = {
  teacher: '指导老师',
  secretary: '团支书',
  member: '成员',
  guest: '未加入',
};
/** 政治面貌 → 图谱列与徽标配色（固定映射，避免每次渲染抖动）。 */
export const STATUS_COLOR: Record<PoliticalStatus, string> = {
  共青团员: '#6b7a90',
  入党积极分子: '#b4531f',
  发展对象: '#8a4fbf',
  预备党员: '#b02f37',
};

export interface PartyUser { id: string; name: string }

/** party_members 行（profile/updateMember 返回完整行）。 */
export interface MembershipRow {
  id: string;
  userId: string;
  classId: string;
  memberType: MemberType;
  politicalStatus: PoliticalStatus;
  studentNo: string;
  birthDate: string;
  verdict: '符合' | '不符合' | null;
  verdictBy: string | null;
  verdictAt: string | null;
  startedAt: string;
  endedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface PartySession {
  user: PartyUser;
  role: PartyRole;
  isTeacher: boolean;
  isPlatformAdmin: boolean;
  /** 服务端在 party_test_accounts 名单内时为 true（名单随 heritage_test_accounts 启动同步）。 */
  testAccount?: boolean;
  requiresRealName?: boolean;
  membership: MembershipRow | null;
  pendingApplication: PartyApplication | null;
  unreadMessages: number;
}

/** 测试身份切换（仅测试账号）：current 为 clear 时表示真实身份。 */
export interface PartyTestRolesState {
  current: string;
  classes: Array<Pick<PartyClass, 'id' | 'grade' | 'name'>>;
}

export interface PartyClass {
  id: string;
  grade: string;
  name: string;
  secretary: PartyUser | null;
  memberCount: number;
  graduated: boolean;
  version: number;
}

export interface MemberCard {
  memberId: string;
  userId: string;
  name: string;
  memberType: MemberType;
  politicalStatus: PoliticalStatus;
  verdict: '符合' | '不符合' | null;
  studentNo: string;
  /** 成员任职行版本：组织页直接移出时用于乐观锁。 */
  version: number;
  isSelf: boolean;
}

export interface OrganizationGrade {
  grade: string;
  graduated: boolean;
  classes: Array<PartyClass & { members: MemberCard[] }>;
}

export interface OrganizationState {
  role: PartyRole;
  canSeeAllMembers: boolean;
  myMembership: { classId: string; memberType: MemberType; politicalStatus: PoliticalStatus } | null;
  grades: OrganizationGrade[];
}

export interface MemberProfile {
  userId: string;
  name: string;
  memberId: string;
  class: { id: string; grade: string; name: string };
  secretary: PartyUser | null;
  memberType: MemberType;
  politicalStatus: PoliticalStatus;
  studentNo: string;
  birthDate: string;
  verdict: '符合' | '不符合' | null;
  startedAt: string;
  version: number;
}

export interface PartyApplication {
  id: string;
  userId: string;
  classId: string;
  memberType: MemberType;
  politicalStatus: PoliticalStatus;
  note: string;
  realName: string;
  studentNo: string;
  birthDate: string;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string;
  version: number;
  createdAt: string;
  applicantName?: string;
  grade?: string;
  className?: string;
}

export interface PartyRecord {
  id: string;
  userId: string;
  classId: string;
  recordType: RecordType;
  occurredAt: string;
  milestoneType: typeof MILESTONE_TYPES[number] | null;
  title: string;
  location: string;
  content: string;
  hours: number | null;
  orgName: string;
  witness: string;
  status: RecordStatus;
  submittedBy: string;
  reviewerId: string | null;
  reviewedAt: string | null;
  reviewNote: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  submitterName: string;
  /** 待审队列联表带出班级（时间线接口没有这两个字段）。 */
  grade?: string;
  className?: string;
  fileCount: number;
  canDecide: boolean;
  canManage: boolean;
}

export interface RecordTimeline {
  user: PartyUser;
  items: PartyRecord[];
}

export interface PartyRecordFile {
  id: string;
  recordId: string;
  name: string;
  mime: string;
  sizeBytes: number;
  createdAt: string;
}

export interface PartyActivity {
  id: string;
  classId: string;
  title: string;
  brief: string;
  category: ActivityCategory;
  categoryLabel: string;
  location: string;
  occurredAt: string;
  createdBy: string;
  docPageId: string | null;
  docSpaceId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  creatorName: string;
  grade: string;
  className: string;
}

export interface PartyMessage {
  id: string;
  userId: string;
  type: string;
  title: string;
  body: string;
  linkType: string | null;
  linkId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface MessageList {
  total: number;
  unread: number;
  items: PartyMessage[];
}

export interface StageProgress {
  configured: boolean;
  stage: PoliticalStatus | null;
  study: { value: number; target: number } | null;
  volunteer: { value: number; target: number } | null;
  culture: { startedAt: string | null; months: number | null; targetMonths: number } | null;
}

export interface MemberStats {
  studyHours: number;
  volunteerHours: number;
  pendingCount: number;
  approvedCount: number;
  milestones: Record<string, string>;
  progress: StageProgress;
}

export interface StageConfigRow {
  stage: PoliticalStatus;
  studyHours: number;
  volunteerHours: number;
  cultureMonths: number;
  updatedBy: string;
  updatedAt: string;
}

export interface CultivationSummaryItem {
  userId: string;
  classId: string;
  className: string;
  grade: string;
  graduated: boolean;
  name: string;
  studentNo: string;
  memberType: MemberType;
  politicalStatus: PoliticalStatus;
  verdict: '符合' | '不符合' | null;
  studyHours: number;
  volunteerHours: number;
  progress: StageProgress;
  eligibility: 'eligible' | 'incomplete' | 'unconfigured';
}

export interface CultivationSummary {
  generatedAt: string;
  items: CultivationSummaryItem[];
}

/* ---------------- 推优材料报送（B 线，PRD 第二章） ---------------- */

export type ReportStatus = 'draft' | 'submitted' | 'returned' | 'archived';
/** 汇总列表里多一个「未提交」态 */
export type CollectStatus = ReportStatus | 'missing';

export interface SignatureState {
  hasSignature: boolean;
  updatedAt: string | null;
  sizeBytes: number;
}

export interface ReportMember {
  userId: string;
  name: string;
  studentNo: string;
  politicalStatus: PoliticalStatus;
  isSecretary: boolean;
  /** 只有「共青团员」可被推优为入党积极分子 */
  eligible: boolean;
  /** 已提交本阶段线上申请待审批 → 勾选后走「一键确认」 */
  appliedStage: string | null;
  applyMode: 'confirm' | 'proxy';
  selected: boolean;
  votes: number;
  stage: string;
  /** 1=票数过半、0=未过半、null=未判定（出席人数未填） */
  passed: number | null;
}

export interface ReportFileRow {
  id: string;
  kind: 'signature-sheet' | 'meeting-photo' | 'meeting-docx' | 'personal-docx' | 'zip';
  ownerUserId: string | null;
  name: string;
  mime?: string;
  sizeBytes: number;
  createdAt: string;
  /** 文档引擎未接入时：原图已存，白底化/排版尚未处理 */
  processing?: boolean;
}

/** 团支书「报送记录」里的一行（含已归档批次）。 */
export interface ReportHistoryItem {
  id: string;
  term: string;
  status: ReportStatus;
  receiptNo: string | null;
  submittedAt: string | null;
  archivedAt: string | null;
  returnReason: string;
  memberCount: number;
  passedCount: number;
  fileCount: number;
}

export interface ReportSubmission {
  id: string;
  classId: string;
  classLabel: string;
  /** 团支部名称（自动生成，可手动修改） */
  branchName: string;
  term: string;
  meetingAt: string;
  meetingPlace: string;
  memberTotal: number;
  attendCount: number;
  newsText: string;
  status: ReportStatus;
  receiptNo: string | null;
  submittedAt: string | null;
  archivedAt: string | null;
  /** 团支书写给党务老师的提交说明（Step5） */
  submitNote: string;
  returnReason: string;
  version: number;
  members: ReportMember[];
  files: ReportFileRow[];
  /** 统一命名（PRD 2.1 ps2）：文档引擎接入后按这些名字产出文件 */
  names: { meeting: string; zip: string };
  /** 个人推优表清单：只含票数过半者（未通过不生成），固定意见文案一并给出 */
  personalDocs: {
    userId: string;
    studentName: string;
    votes: number;
    fileName: string;
    branchOpinion: string;
    groupOpinion: string;
  }[];
  engineReady: boolean;
  engineCapabilities?: {
    signatureWhiteBg: boolean;
    photoLayout: boolean;
    renderDocs: boolean;
    packZip: boolean;
  };
}

export interface ReportContext {
  term: string;
  termOptions: string[];
  classes: { id: string; label: string }[];
  classId: string;
  classLabel: string;
  branchName: string;
  memberTotal: number;
  signature: SignatureState;
  submission: ReportSubmission | null;
  members: ReportMember[];
}

export interface CollectClassRow {
  classId: string;
  classLabel: string;
  status: CollectStatus;
  submissionId: string | null;
  receiptNo: string | null;
  submittedAt: string | null;
  archivedAt: string | null;
  returnReason: string;
  memberCount: number;
  fileCount: number;
  secretary: { userId: string; name: string } | null;
}

export interface CollectOverview {
  term: string;
  termOptions: string[];
  /** 老师本人的签名状态：缺签名时归档会失败，界面提前提示 */
  signature: SignatureState;
  summary: { submitted: number; archived: number; missing: number; total: number };
  classes: CollectClassRow[];
}
