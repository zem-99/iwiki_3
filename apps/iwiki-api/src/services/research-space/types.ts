import type {
  ActivityStatus,
  ActivityType,
  CompetitionStatus,
  KnowledgeRefType,
  MeetingMode,
  MeetingStatus,
  ProfessorStatus,
  ProjectProfessorRole,
  ProjectStatus,
  RecruitmentStatus,
  ResearchGroupKind,
  TeamPostStatus,
  TeamPostTargetType,
} from './status.js';

export interface PageResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface DirectionRefDto {
  id: string;
  name: string;
  isPrimary: boolean;
}

export interface ProfessorRefDto {
  id: string;
  name: string;
  title: string;
  avatarUrl: string | null;
}

export type ProfessorDocumentState = 'ready' | 'missing' | 'soft_deleted' | 'unavailable' | 'forbidden';

export interface ProfessorDocumentTargetDto {
  state: ProfessorDocumentState;
  clickable: boolean;
  pageId: string | null;
  spaceId: string | null;
  href: string | null;
  canEdit: boolean;
}

export interface ProfessorOpportunityDto {
  id: string;
  kind: 'recruitment' | 'project';
  title: string;
  summary: string;
  status: 'published' | 'active';
  deadlineAt: string | null;
  href: string;
}

export interface ProfessorCardDto {
  id: string;
  name: string;
  title: string;
  organization: string;
  avatarUrl: string | null;
  profileSummary: string;
  directions: DirectionRefDto[];
  hasActiveOpportunity: boolean;
  opportunity: ProfessorOpportunityDto | null;
  contactSummary: string;
  homepageUrl: string | null;
  document: ProfessorDocumentTargetDto;
}

export interface ProfessorDto extends ProfessorCardDto {
  userId: string | null;
  status: ProfessorStatus;
  sortOrder: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeTargetDto {
  type: KnowledgeRefType;
  key: string;
  label: string;
  definition: string;
  clickable: boolean;
  target: null | {
    kind: 'document' | 'route';
    href: string;
    documentId?: string;
    spaceId?: string;
  };
  reason: null | 'unbound' | 'disabled' | 'missing' | 'deleted' | 'forbidden';
}

export interface ResearchDirectionDto {
  id: string;
  name: string;
  definition: string;
  summary: string;
  href: string | null;
  plainDescription: string;
  undergraduateWork: string;
  prerequisites: string;
  keywords: string[];
  isFeatured: boolean;
  isEnabled: boolean;
  sortOrder: number;
  professorCount: number;
  professorPreview: ProfessorRefDto[];
  knowledgeRef: KnowledgeTargetDto | null;
  version: number;
}

export interface MeetingScheduleDto {
  id: string;
  group: { id: string; kind: ResearchGroupKind; name: string };
  professor: ProfessorRefDto | null;
  subgroupName: string;
  topic: string;
  weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  startTime: string;
  endTime: string;
  timezone: string;
  meetingMode: MeetingMode;
  location: string | null;
  meetingCode: string | null;
  joinUrl: string | null;
  joinNote: string;
  audienceNote: string;
  validFrom: string | null;
  validUntil: string | null;
  status: MeetingStatus;
  isPublic: boolean;
  createdByUserId: string;
  canEdit: boolean;
  version: number;
}

export interface ResearchGroupDto {
  id: string;
  kind: ResearchGroupKind;
  name: string;
  description: string;
  status: 'active' | 'inactive';
  professorIds: string[];
  version: number;
}

export interface CompetitionDto {
  id: string;
  name: string;
  category: string;
  summary: string;
  typicalSchedule: string;
  bonusInfo: string;
  details: string;
  officialUrl: string | null;
  isFeatured: boolean;
  status: CompetitionStatus;
  version: number;
  /** 创建者（发布者），供前端展示与权限判断。 */
  createdByUserId?: string;
  /** 编辑/撤销入口仅管理员和发布者可见（PRD 权限④）。 */
  canEdit?: boolean;
}

export interface ActivityDto {
  id: string;
  title: string;
  activityType: ActivityType;
  sourceName: string;
  summary: string;
  details: string;
  detailUrl: string | null;
  pageId: string;
  documentUrl: string;
  startsAt: string | null;
  endsAt: string | null;
  status: ActivityStatus;
  cancelledFromStatus: Exclude<ActivityStatus, 'cancelled'> | null;
  englishTitle: string;
  subtitle: string;
  organizer: string;
  tags: string[];
  facts: string[];
  officialUrl: string | null;
  deadline: string;
  period: string;
  statusLabel: string;
  createdByUserId: string;
  canEdit: boolean;
  version: number;
}

export interface ProjectDto {
  id: string;
  title: string;
  summary: string;
  details: string;
  status: ProjectStatus;
  professors: Array<ProfessorRefDto & { role: ProjectProfessorRole }>;
  startsOn: string | null;
  endsOn: string | null;
  href: string;
  pageId: string | null;
  documentUrl: string | null;
  tags: string[];
  roles: Array<{ name: string; count: number }>;
  createdByUserId: string;
  canEdit: boolean;
  version: number;
  updatedAt: string;
}

export interface RecruitmentDto {
  id: string;
  title: string;
  summary: string;
  details: string;
  requirements: string;
  neededRoles: string[];
  contact: string;
  professor: ProfessorRefDto;
  project: { id: string; title: string } | null;
  competition: { id: string; name: string } | null;
  status: RecruitmentStatus;
  deadlineAt: string | null;
  publishedAt: string | null;
  endedAt: string | null;
  withdrawnAt: string | null;
  href: string;
  canEdit: boolean;
  version: number;
  updatedAt: string;
}

export interface TeamPostDto {
  id: string;
  title: string;
  summary: string;
  targetType: TeamPostTargetType | 'CATALOG_COMPETITION' | 'ACTIVITY_POST';
  targetId: string | null;
  initiatorName: string;
  target: { id: string; label: string; href: string | null } | null;
  initiatorGrade: string;
  neededRoles: Array<{ key: string; label: string }>;
  contact: string;
  status: TeamPostStatus;
  expiresAt: string | null;
  canEdit: boolean;
  version: number;
  updatedAt: string;
}
