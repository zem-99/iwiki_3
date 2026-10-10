/** Frozen V1 enum values shared by research-space services and routes. */
export const PROFESSOR_STATUSES = ['active', 'inactive'] as const;
export const GROUP_KINDS = ['research_group', 'lab'] as const;
export const GROUP_STATUSES = ['active', 'inactive'] as const;
export const GROUP_MEMBER_ROLES = ['lead', 'member'] as const;
export const MEETING_MODES = ['online', 'offline', 'hybrid'] as const;
export const MEETING_STATUSES = ['active', 'inactive'] as const;
export const COMPETITION_STATUSES = ['active', 'inactive'] as const;
export const ACTIVITY_TYPES = ['competition', 'activity', 'lecture', 'other'] as const;
export const ACTIVITY_STATUSES = ['draft', 'published', 'ended', 'cancelled'] as const;
export const PROJECT_STATUSES = ['planned', 'active', 'completed', 'cancelled'] as const;
export const PROJECT_PROFESSOR_ROLES = ['lead', 'member'] as const;
export const RECRUITMENT_STATUSES = ['draft', 'published', 'ended', 'withdrawn'] as const;
export const TEAM_POST_TARGET_TYPES = ['competition', 'project', 'other', 'CATALOG_COMPETITION', 'ACTIVITY_POST'] as const;
export const TEAM_POST_STATUSES = ['draft', 'open', 'closed', 'withdrawn'] as const;
export const DOCUMENT_BINDING_STATUSES = ['active', 'soft_deleted', 'unavailable'] as const;
export const KNOWLEDGE_REF_TYPES = ['course', 'research_direction', 'technology', 'lab', 'other'] as const;
export const KNOWLEDGE_TARGET_KINDS = ['document', 'route'] as const;
export const MANAGED_SECTION_KEYS = ['recruitments', 'projects'] as const;
export const DOMAIN_EVENT_STATUSES = ['pending', 'processing', 'processed', 'failed'] as const;
export const SYNC_RESULTS = ['pending', 'succeeded', 'failed', 'skipped'] as const;
export const IMPORT_RUN_STATUSES = ['running', 'succeeded', 'failed'] as const;

export type ProfessorStatus = (typeof PROFESSOR_STATUSES)[number];
export type ResearchGroupKind = (typeof GROUP_KINDS)[number];
export type ResearchGroupStatus = (typeof GROUP_STATUSES)[number];
export type ResearchGroupMemberRole = (typeof GROUP_MEMBER_ROLES)[number];
export type MeetingMode = (typeof MEETING_MODES)[number];
export type MeetingStatus = (typeof MEETING_STATUSES)[number];
export type CompetitionStatus = (typeof COMPETITION_STATUSES)[number];
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
export type ProjectProfessorRole = (typeof PROJECT_PROFESSOR_ROLES)[number];
export type RecruitmentStatus = (typeof RECRUITMENT_STATUSES)[number];
export type TeamPostTargetType = (typeof TEAM_POST_TARGET_TYPES)[number];
export type TeamPostStatus = (typeof TEAM_POST_STATUSES)[number];
export type DocumentBindingStatus = (typeof DOCUMENT_BINDING_STATUSES)[number];
export type KnowledgeRefType = (typeof KNOWLEDGE_REF_TYPES)[number];
export type KnowledgeTargetKind = (typeof KNOWLEDGE_TARGET_KINDS)[number];
export type ManagedSectionKey = (typeof MANAGED_SECTION_KEYS)[number];
export type DomainEventStatus = (typeof DOMAIN_EVENT_STATUSES)[number];
export type SyncResult = (typeof SYNC_RESULTS)[number];
export type ImportRunStatus = (typeof IMPORT_RUN_STATUSES)[number];

export function isEnumValue<const T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}
