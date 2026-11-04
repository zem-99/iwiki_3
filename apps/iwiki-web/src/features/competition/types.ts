/** 竞赛组队板块类型：与 /api/competition 和 /api/research-space 的返回一一对应。 */

/** 组队帖状态：draft=问卷流程未走完；open=广场招募中；completed=已完成组队。 */
export type PostStatus = 'draft' | 'open' | 'completed';
export type SignupMode = 'contact' | 'form';

export const POST_STATUS_LABEL: Record<PostStatus, string> = {
  draft: '未发布',
  open: '招募中',
  completed: '已完成',
};

export interface CompetitionPost {
  id: string;
  userId: string;
  userName: string;
  title: string;
  grade: string;
  summary: string;
  rolesNeeded: string[];
  contact: string;
  signupMode: SignupMode;
  formId: string | null;
  formTitle: string | null;
  /** 绑定问卷状态：只有 collecting 时组队帖才能上架、同学才能申请。 */
  formStatus: 'draft' | 'collecting' | 'paused' | 'ended' | null;
  /** 绑定问卷的公开填写 token：仅发起者/管理员可见。 */
  formShareToken: string | null;
  status: PostStatus;
  applicationCount: number;
  canManage: boolean;
  canApply: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CompetitionApplication {
  id: string;
  postId: string;
  postTitle: string;
  postStatus: PostStatus;
  formId: string;
  responseId: string;
  userId: string | null;
  applicantName: string;
  createdAt: string;
}

export interface CompetitionMessage {
  id: string;
  userId: string;
  type: 'application.received' | 'post.edited' | 'post.deleted' | 'post.completed';
  title: string;
  body: string;
  linkType: string | null;
  linkId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface CompetitionMessageList {
  total: number;
  unread: number;
  items: CompetitionMessage[];
}

export interface PostDraft {
  title: string;
  grade: string;
  summary: string;
  rolesNeeded: string;
  contact: string;
  signupMode: SignupMode;
}

/** PRD 发布组队帖弹窗字段上限。 */
export const POST_LIMITS = { title: 50, grade: 20, summary: 500, roles: 100, contact: 100 } as const;

/** 竞赛（复用科研空间 research_competitions）。 */
export interface CompetitionItem {
  id: string;
  name: string;
  category: string;
  summary: string;
  typicalSchedule: string;
  bonusInfo: string;
  details: string;
  officialUrl: string | null;
  isFeatured: boolean;
  status: 'active' | 'inactive';
  version: number;
  createdByUserId?: string;
  canEdit?: boolean;
}

/** 竞赛活动（复用科研空间 research_activities，字段与 /api/research-space/activities 一致）。 */
export interface ActivityItem {
  id: string;
  title: string;
  activityType: 'competition' | 'activity' | 'lecture' | 'other';
  sourceName: string;
  summary: string;
  details: string;
  detailUrl: string | null;
  pageId: string;
  documentUrl: string;
  startsAt: string | null;
  endsAt: string | null;
  status: 'draft' | 'published' | 'ended' | 'cancelled';
  cancelledFromStatus?: string | null;
  englishTitle?: string;
  subtitle?: string;
  organizer?: string;
  tags?: string[];
  facts?: string[];
  officialUrl?: string | null;
  deadline?: string;
  period?: string;
  statusLabel?: string;
  version: number;
  createdByUserId?: string;
  canEdit?: boolean;
}

export interface CatalogCompetition {
  competitionName: string;
  organizer: string;
  classLevel: string;
  bonusLevel: string;
  awards: Array<{ bonusLevel: string; award: string }>;
  previousEventDate: string;
  note: string;
}

/** 目录备注按分组返回：{ '科技类': [...], '非科技类': [...] }。 */
export type CatalogNotice = Record<string, string[]>;

export interface CompetitionCatalog {
  technology: CatalogCompetition[];
  nonTechnology: CatalogCompetition[];
  notices?: CatalogNotice;
}

export interface PageResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export function dateOnly(iso: string | null | undefined): string {
  return (iso ?? '').slice(0, 10);
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`.trim();
}

export function isDeadlinePassed(value: string | null | undefined): boolean {
  if (!value) return false;
  const parsed = Date.parse(value.length === 10 ? `${value}T23:59:59+08:00` : value);
  return Number.isFinite(parsed) && parsed < Date.now();
}
