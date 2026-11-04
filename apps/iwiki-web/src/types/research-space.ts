export type PageResult<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export type ResearchApiErrorBody = {
  error: string;
  code: string;
  details?: Record<string, unknown>;
  requestId?: string;
};

export type PaginationQuery = { page?: number; pageSize?: number };
export type ProfessorListQuery = PaginationQuery & {
  q?: string;
  directionId?: string;
  hasActiveOpportunity?: boolean;
  includeInactive?: boolean;
  sort?: 'name' | 'recentOpportunity';
};
export type DirectionListQuery = PaginationQuery & {
  featured?: boolean;
  enabled?: boolean;
  q?: string;
};
export type MeetingListQuery = PaginationQuery & {
  professorId?: string;
  groupId?: string;
  weekday?: number;
};
export type CompetitionListQuery = PaginationQuery & { q?: string; featured?: boolean };
export type ActivityListQuery = PaginationQuery & {
  status?: 'draft' | 'published' | 'ended' | 'cancelled';
  upcoming?: boolean;
  source?: string;
  type?: 'competition' | 'activity' | 'lecture' | 'other';
};
export type ProjectListQuery = PaginationQuery & {
  professorId?: string;
  status?: 'planned' | 'active' | 'completed' | 'cancelled';
  q?: string;
};
export type RecruitmentListQuery = PaginationQuery & {
  professorId?: string;
  projectId?: string;
  competitionId?: string;
  status?: 'draft' | 'published' | 'ended' | 'withdrawn';
  q?: string;
  deadlineFrom?: string;
  deadlineTo?: string;
  sort?: string;
};
export type TeamPostListQuery = PaginationQuery & {
  targetType?: 'competition' | 'project' | 'other';
  status?: 'draft' | 'open' | 'closed' | 'withdrawn';
  q?: string;
};

export type KnowledgeRefType = 'course' | 'research_direction' | 'technology' | 'lab' | 'other';
export type KnowledgeTargetDto = {
  type: KnowledgeRefType;
  key: string;
  label: string;
  definition: string;
  clickable: boolean;
  target: null | { kind: 'document' | 'route'; href: string; documentId?: string; spaceId?: string };
  reason: null | 'unbound' | 'disabled' | 'missing' | 'deleted' | 'forbidden';
};

export type DirectionRefDto = { id: string; name: string; isPrimary: boolean };
export type ProfessorRefDto = { id: string; name: string; title: string; avatarUrl: string | null };
export type ProfessorDocumentTargetDto = {
  state: 'ready' | 'missing' | 'soft_deleted' | 'unavailable' | 'forbidden';
  clickable: boolean;
  pageId: string | null;
  spaceId: string | null;
  href: string | null;
  canEdit: boolean;
};
export type ProfessorCardDto = {
  id: string;
  name: string;
  title: string;
  organization: string;
  avatarUrl: string | null;
  profileSummary: string;
  directions: DirectionRefDto[];
  hasActiveOpportunity: boolean;
  opportunity: null | {
    id: string;
    kind: 'recruitment' | 'project';
    title: string;
    summary: string;
    status: 'published' | 'active';
    deadlineAt: string | null;
    href: string;
  };
  contactSummary: string;
  homepageUrl: string | null;
  document: ProfessorDocumentTargetDto;
};
export type ProfessorDto = ProfessorCardDto & {
  userId: string | null;
  status: 'active' | 'inactive';
  sortOrder: number;
  version: number;
  createdAt: string;
  updatedAt: string;
};
export type ResearchDirectionDto = {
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
};
export type MeetingScheduleDto = {
  id: string;
  group: { id: string; kind: 'research_group' | 'lab'; name: string };
  professor: ProfessorRefDto | null;
  subgroupName: string;
  topic: string;
  weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  startTime: string;
  endTime: string;
  timezone: string;
  meetingMode: 'online' | 'offline' | 'hybrid';
  location: string | null;
  meetingCode: string | null;
  joinUrl: string | null;
  joinNote: string;
  audienceNote: string;
  validFrom: string | null;
  validUntil: string | null;
  status: 'active' | 'inactive';
  isPublic: boolean;
  createdByUserId: string;
  canEdit: boolean;
  version: number;
};
export type ResearchGroupDto = {
  id: string;
  kind: 'research_group' | 'lab';
  name: string;
  description: string;
  status: 'active' | 'inactive';
  professorIds: string[];
  version: number;
};
export type CompetitionDto = {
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
};
export type CatalogCompetition = {
  competitionName: string; organizer: string; classLevel: string; bonusLevel: string;
  awards: Array<{ bonusLevel: string; award: string }>;
  previousEventDate: string; note: string;
};
export type CatalogNotice = { '科技类': string[]; '非科技类': string[] };
export type ActivityDto = {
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
  cancelledFromStatus: 'draft' | 'published' | 'ended' | null;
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
};
export type ProjectDto = {
  id: string;
  title: string;
  summary: string;
  details: string;
  status: 'planned' | 'active' | 'completed' | 'cancelled';
  professors: Array<ProfessorRefDto & { role: 'lead' | 'member' }>;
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
};
export type RecruitmentDto = {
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
  status: 'draft' | 'published' | 'ended' | 'withdrawn';
  deadlineAt: string | null;
  publishedAt: string | null;
  endedAt: string | null;
  withdrawnAt: string | null;
  href: string;
  canEdit: boolean;
  version: number;
  updatedAt: string;
};
export type TeamPostDto = {
  id: string;
  title: string;
  summary: string;
  targetType: 'competition' | 'project' | 'other' | 'CATALOG_COMPETITION' | 'ACTIVITY_POST';
  targetId: string | null;
  initiatorName: string;
  target: { id: string; label: string; href: string | null } | null;
  initiatorGrade: string;
  neededRoles: Array<{ key: string; label: string }>;
  contact: string;
  status: 'draft' | 'open' | 'closed' | 'withdrawn';
  expiresAt: string | null;
  canEdit: boolean;
  version: number;
  updatedAt: string;
};

export type ResearchRole = 'research_admin' | 'content_publisher' | 'meeting_publisher' | 'professor_manager';
export type ResearchPermissionUserDto = {
  id: string;
  name: string;
  email: string | null;
  roles: ResearchRole[];
};
export type CompetitionTimelineItem = {
  category: string; competitionName: string; previousEventDate: string; source: string; note: string;
  organizer: string; classLevel: string; groupKey: string;
  documentUrl?: string;
};
export type ProfessorBindingUserDto = {
  id: string;
  name: string;
  email: string | null;
  boundProfessor: { id: string; name: string } | null;
};
export type ResearchCapabilitiesDto = {
  isResearchAdmin: boolean;
  canManageProfessors: boolean;
  canPublishMeeting: boolean;
  canPublishActivity: boolean;
  canPublishMentorProject: boolean;
  canPublishTeamPost: boolean;
};
