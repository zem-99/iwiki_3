import { apiUrl } from '@/config/api-base';
import { getToken } from '@/services/auth-token';
import type {
  ActivityDto,
  ActivityListQuery,
  CompetitionDto,
  CompetitionListQuery,
  DirectionListQuery,
  MeetingListQuery,
  MeetingScheduleDto,
  PageResult,
  ProfessorBindingUserDto,
  ProfessorCardDto,
  ProfessorDto,
  ProfessorDocumentTargetDto,
  ProfessorListQuery,
  ProjectDto,
  ProjectListQuery,
  RecruitmentDto,
  RecruitmentListQuery,
  ResearchApiErrorBody,
  ResearchCapabilitiesDto,
  ResearchDirectionDto,
  ResearchGroupDto,
  ResearchPermissionUserDto,
  ResearchRole,
  TeamPostDto,
  TeamPostListQuery,
} from '@/types/research-space';

const BASE = '/research-space';

export class ResearchApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly requestId?: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ResearchApiError';
  }
}

type Query = Record<string, string | number | boolean | null | undefined>;

function withQuery(path: string, query: Query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const suffix = params.toString();
  return suffix ? `${path}?${suffix}` : path;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(apiUrl(path), { ...init, headers });
  } catch {
    throw new ResearchApiError('无法连接科研空间服务，请稍后重试。', 0, 'NETWORK_ERROR');
  }

  const body = (await response.json().catch(() => ({}))) as Partial<ResearchApiErrorBody>;
  if (!response.ok) {
    throw new ResearchApiError(
      body.error || `科研空间请求失败 (${response.status})`,
      response.status,
      body.code || 'REQUEST_FAILED',
      body.requestId,
      body.details
    );
  }
  return body as T;
}

function get<T>(path: string, query?: Query) {
  return request<T>(withQuery(`${BASE}${path}`, query));
}

function write<T>(path: string, method: 'POST' | 'PATCH', payload: Record<string, unknown>) {
  return request<T>(`${BASE}${path}`, { method, body: JSON.stringify(payload) });
}

export type ResearchSpaceApi = typeof researchSpaceApi;

export const researchSpaceApi = {
  getConfiguration() { return get<{ state: "ready" | "unconfigured" | "unavailable"; missing: string[] }>("/configuration"); },
  getResearchGroup(id: string) { return get<ResearchGroupDto>(`/groups/${encodeURIComponent(id)}`); },
  getShowcasePage(pageId: string) {
    return request<Record<string, unknown>>(`${BASE}/showcase/pages/${encodeURIComponent(pageId)}`);
  },
  getCompetitionCatalog() { return get<{ technology: import('@/types/research-space').CatalogCompetition[]; nonTechnology: import('@/types/research-space').CatalogCompetition[]; notices: import('@/types/research-space').CatalogNotice }>('/competition-catalog'); },
  getCompetitionTimeline() { return get<import('@/types/research-space').CompetitionTimelineItem[]>('/competition-timeline'); },
  getCapabilities() { return get<ResearchCapabilitiesDto>('/capabilities'); },
  searchPermissionUsers(q: string) {
    return get<ResearchPermissionUserDto[]>('/permissions/users', { q });
  },
  grantResearchRole(userId: string, role: ResearchRole) {
    return request<{ userId: string; role: ResearchRole; granted: true }>(`${BASE}/permissions/${encodeURIComponent(userId)}/${encodeURIComponent(role)}`, { method: 'PUT' });
  },
  revokeResearchRole(userId: string, role: ResearchRole) {
    return request<{ userId: string; role: ResearchRole; granted: false }>(`${BASE}/permissions/${encodeURIComponent(userId)}/${encodeURIComponent(role)}`, { method: 'DELETE' });
  },
  getProfessors(query: ProfessorListQuery = {}) {
    return get<PageResult<ProfessorDto>>('/professors', query);
  },
  searchProfessorBindingUsers(q: string) {
    return get<ProfessorBindingUserDto[]>('/professors/users', { q });
  },
  getProfessor(professorId: string) {
    return get<ProfessorDto>(`/professors/${encodeURIComponent(professorId)}`);
  },
  createProfessor(payload: Record<string, unknown>) { return write<ProfessorDto>('/professors', 'POST', payload); },
  updateProfessor(id: string, payload: Record<string, unknown>) { return write<ProfessorDto>(`/professors/${encodeURIComponent(id)}`, 'PATCH', payload); },
  replaceProfessorDirections(id: string, payload: Record<string, unknown>) {
    return request<ProfessorDto>(`${BASE}/professors/${encodeURIComponent(id)}/directions`, { method: 'PUT', body: JSON.stringify(payload) });
  },
  setProfessorUserBinding(id: string, payload: Record<string, unknown>) {
    return request<ProfessorDto>(`${BASE}/professors/${encodeURIComponent(id)}/user-binding`, { method: 'PUT', body: JSON.stringify(payload) });
  },
  initializeProfessorManualBody(professorId: string, markdown: string) {
    return request<{ professorId: string; documentId: string; initialized: true; newRevNo: number }>(`${BASE}/professors/${encodeURIComponent(professorId)}/document/initialize-manual-body`, { method: 'POST', body: JSON.stringify({ markdown }) });
  },
  bindProfessorDocument(professorId: string, documentId: string) {
    return request<{ documentId: string }>(`${BASE}/professors/${encodeURIComponent(professorId)}/document`, {
      method: 'PUT', body: JSON.stringify({ documentId }),
    });
  },
  getProfessorDocument(professorId: string) {
    return get<ProfessorDocumentTargetDto>(`/professors/${encodeURIComponent(professorId)}/document`);
  },
  createProfessorDocument(professorId: string) {
    return request<{ documentId: string }>(`${BASE}/professors/${encodeURIComponent(professorId)}/document:get-or-create`, { method: 'POST' });
  },
  getResearchAdmins() {
    return get<{ admins: Array<{ userId: string; name: string; addedBy: string | null; createdAt: string }> }>('/admins');
  },
  getDirections(query: DirectionListQuery = {}) {
    return get<PageResult<ResearchDirectionDto>>('/directions', query);
  },
  getDirection(directionId: string) {
    return get<ResearchDirectionDto>(`/directions/${encodeURIComponent(directionId)}`);
  },
  getDirectionProfessors(directionId: string, query: Pick<ProfessorListQuery, 'page' | 'pageSize'> = {}) {
    return get<PageResult<ProfessorCardDto>>(`/directions/${encodeURIComponent(directionId)}/professors`, query);
  },
  createDirection(payload: Record<string, unknown>) { return write<ResearchDirectionDto>('/directions', 'POST', payload); },
  updateDirection(id: string, payload: Record<string, unknown>) { return write<ResearchDirectionDto>(`/directions/${encodeURIComponent(id)}`, 'PATCH', payload); },
  getAdminMeetings(query: MeetingListQuery & { status?: 'active' | 'inactive' } = {}) { return get<PageResult<MeetingScheduleDto>>('/admin/meetings', query); },
  getMeetings(query: MeetingListQuery = {}) {
    return get<PageResult<MeetingScheduleDto>>('/meetings', query);
  },
  getResearchGroups(query: { page?: number; pageSize?: number; status?: 'active' | 'inactive' } = {}) {
    return get<PageResult<ResearchGroupDto>>('/groups', query);
  },
  createResearchGroup(payload: Record<string, unknown>) { return write<ResearchGroupDto>('/groups', 'POST', payload); },
  updateResearchGroup(id: string, payload: Record<string, unknown>) { return write<ResearchGroupDto>(`/groups/${encodeURIComponent(id)}`, 'PATCH', payload); },
  deactivateResearchGroup(id: string) { return request<ResearchGroupDto>(`${BASE}/groups/${encodeURIComponent(id)}/disable`, { method: 'POST', body: '{}' }); },
  getMeeting(meetingId: string) {
    return get<MeetingScheduleDto>(`/meetings/${encodeURIComponent(meetingId)}`);
  },
  createMeeting(payload: Record<string, unknown>) {
    return write<MeetingScheduleDto>('/meetings', 'POST', payload);
  },
  updateMeeting(meetingId: string, payload: Record<string, unknown>) {
    return write<MeetingScheduleDto>(`/meetings/${encodeURIComponent(meetingId)}`, 'PATCH', payload);
  },
  deactivateMeeting(meetingId: string, expectedVersion: number) {
    return write<MeetingScheduleDto>(`/meetings/${encodeURIComponent(meetingId)}/disable`, 'POST', { expectedVersion });
  },
  getCompetitions(query: CompetitionListQuery = {}) {
    return get<PageResult<CompetitionDto>>('/competitions', query);
  },
  getCompetition(competitionId: string) {
    return get<CompetitionDto>(`/competitions/${encodeURIComponent(competitionId)}`);
  },
  createCompetition(payload: Record<string, unknown>) { return write<CompetitionDto>('/competitions', 'POST', payload); },
  updateCompetition(id: string, payload: Record<string, unknown>) { return write<CompetitionDto>(`/competitions/${encodeURIComponent(id)}`, 'PATCH', payload); },
  deleteCompetition(id: string) { return request<{ ok: boolean }>(`${BASE}/competitions/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
  getActivities(query: ActivityListQuery = {}) {
    return get<PageResult<ActivityDto>>('/activities', query);
  },
  getActivity(activityId: string) {
    return get<ActivityDto>(`/activities/${encodeURIComponent(activityId)}`);
  },
  createActivity(payload: Record<string, unknown>) { return write<ActivityDto>('/activities', 'POST', payload); },
  updateActivity(id: string, payload: Record<string, unknown>) { return write<ActivityDto>(`/activities/${encodeURIComponent(id)}`, 'PATCH', payload); },
  withdrawActivity(id: string, expectedVersion: number) { return write<ActivityDto>(`/activities/${encodeURIComponent(id)}/withdraw`, 'POST', { expectedVersion }); },
  restoreActivity(id: string, expectedVersion: number) { return write<ActivityDto>(`/activities/${encodeURIComponent(id)}/restore`, 'POST', { expectedVersion }); },
  getProjects(query: ProjectListQuery = {}) {
    return get<PageResult<ProjectDto>>('/projects', query);
  },
  getProject(projectId: string) {
    return get<ProjectDto>(`/projects/${encodeURIComponent(projectId)}`);
  },
  getProjectRecruitments(query: RecruitmentListQuery = {}) {
    return get<PageResult<RecruitmentDto>>('/recruitments', query);
  },
  createProject(payload: Record<string, unknown>) { return write<ProjectDto>('/projects', 'POST', payload); },
  updateProject(id: string, payload: Record<string, unknown>) { return write<ProjectDto>(`/projects/${encodeURIComponent(id)}`, 'PATCH', payload); },
  getRecruitments(query: RecruitmentListQuery = {}) {
    return get<PageResult<RecruitmentDto>>('/recruitments', query);
  },
  getRecruitment(recruitmentId: string) {
    return get<RecruitmentDto>(`/recruitments/${encodeURIComponent(recruitmentId)}`);
  },
  createRecruitment(payload: Record<string, unknown>) { return write<RecruitmentDto>('/recruitments', 'POST', payload); },
  createPublishedProjectRecruitment(payload: Record<string, unknown>) { return write<{ project: ProjectDto; recruitment: RecruitmentDto }>('/project-recruitments', 'POST', payload); },
  updatePublishedProjectRecruitment(id: string, payload: Record<string, unknown>) { return write<{ project: ProjectDto; recruitment: RecruitmentDto }>(`/project-recruitments/${encodeURIComponent(id)}`, 'PATCH', payload); },
  updateRecruitment(id: string, payload: Record<string, unknown>) { return write<RecruitmentDto>(`/recruitments/${encodeURIComponent(id)}`, 'PATCH', payload); },
  transitionRecruitment(id: string, action: 'publish' | 'end' | 'withdraw') { return request<RecruitmentDto>(`${BASE}/recruitments/${encodeURIComponent(id)}/${action}`, { method: 'POST' }); },
  publishRecruitment(id: string) { return request<RecruitmentDto>(`${BASE}/recruitments/${encodeURIComponent(id)}/publish`, { method: 'POST' }); },
  endRecruitment(id: string) { return request<RecruitmentDto>(`${BASE}/recruitments/${encodeURIComponent(id)}/end`, { method: 'POST' }); },
  withdrawRecruitment(id: string) { return request<RecruitmentDto>(`${BASE}/recruitments/${encodeURIComponent(id)}/withdraw`, { method: 'POST' }); },
  getTeamPosts(query: TeamPostListQuery = {}) {
    return get<PageResult<TeamPostDto>>('/team-posts', query);
  },
  getTeamPost(teamPostId: string) {
    return get<TeamPostDto>(`/team-posts/${encodeURIComponent(teamPostId)}`);
  },
  createTeamPost(payload: Record<string, unknown>) { return write<TeamPostDto>('/team-posts', 'POST', payload); },
  updateTeamPost(id: string, payload: Record<string, unknown>) { return write<TeamPostDto>(`/team-posts/${encodeURIComponent(id)}`, 'PATCH', payload); },
};

export type { PageResult } from '@/types/research-space';
