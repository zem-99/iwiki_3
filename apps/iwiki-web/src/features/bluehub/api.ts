/** 学生组织传承库 API 客户端：统一走 apiUrl/getToken，附件经认证 fetch 转 Blob。 */
import { apiUrl } from '@/config/api-base';
import { getToken, notifySessionExpired } from '@/services/auth-token';
import type { EvaluationReportFilter, EvaluationReportPreview, EvaluationReport, EvaluationReportSummary } from './evaluation-report';
import type {
  Activity,
  ActivityOverviewItem,
  ArchivedPersonInput,
  MemberRevocationPreview,
  ArchivedEntry,
  ArchivedPerson,
  ArchivedEvaluationState,
  ArchiveDocDetail,
  ArchiveDocSummary,
  ArchiveRatingsState,
  ActivityDetail,
  Application,
  Attachment,
  BootstrapPayload,
  Department,
  Evaluation,
  EvaluationView,
  Organization,
  OrganizationDetail,
  OrganizationMember,
  RecordQuery,
  Rating,
  Role,
  TestRolesState,
  WorkRecord,
  PersonalProfile,
  RecordHistoryEntry,
} from './types';

export class HeritageApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'HeritageApiError';
    this.status = status;
  }
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getToken();
  return {
    ...(extra ?? {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers = authHeaders(method === 'GET' || method === 'DELETE' ? options.headers as Record<string, string> | undefined : { 'Content-Type': 'application/json', ...(options.headers as Record<string, string> | undefined) });
  let response: Response;
  try {
    response = await fetch(apiUrl(`/heritage${path}`), { ...options, method, headers });
  } catch {
    throw new HeritageApiError('无法连接服务器，请检查网络后重试。', 0);
  }
  if (response.status === 401) notifySessionExpired();
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new HeritageApiError(data.error ?? `请求失败 (${response.status})`, response.status);
  }
  return data as T;
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const id = encodeURIComponent;

export const heritageApi = {
  archivedPeople: (organizationId: string, academicYear?: number) => request<ArchivedPerson[]>(`/archives${query({ organizationId, academicYear })}`),
  createArchivedPerson: (body: ArchivedPersonInput) => request<ArchivedPerson>('/archives', { method: 'POST', body: JSON.stringify(body) }),
  updateArchivedPerson: (personId: string, body: Partial<Omit<ArchivedPersonInput, 'organizationId'>> & { organizationId?: string; expectedVersion: number }) => request<ArchivedPerson>(`/archives/${id(personId)}`, { method: 'PUT', body: JSON.stringify(body) }),
  archivedPeopleAll: (organizationId: string) => request<ArchivedPerson[]>(`/archives${query({ organizationId, scope: 'all' })}`),
  archiveRatings: (organizationId: string) => request<ArchiveRatingsState>(`/archives/ratings${query({ organizationId })}`),
  archivedTimeline: (personId: string) => request<{person: ArchivedPerson; entries: ArchivedEntry[]}>(`/archives/${id(personId)}`),
  archiveEvaluation: (personId: string) => request<ArchivedEvaluationState>(`/archives/${id(personId)}/evaluation`),
  rateArchivePerson: (personId: string, rating: Rating) =>
    request<ArchivedEvaluationState>(`/archives/${id(personId)}/evaluation`, { method: 'POST', body: JSON.stringify({ rating }) }),
  archiveDocuments: (organizationId: string) => request<ArchiveDocSummary[]>(`/archives/documents${query({ organizationId })}`),
  libraryArchives: (filter: Pick<RecordQuery, 'organizationId' | 'departmentId' | 'search' | 'tag' | 'limit' | 'offset'>) =>
    request<ArchiveDocSummary[]>(`/library/archives${query(filter)}`),
  archiveDocument: (docId: string) => request<ArchiveDocDetail>(`/archives/documents/${id(docId)}`),
  /** 经认证 fetch 下载策划案原件；调用方负责释放 ObjectURL。 */
  async downloadArchiveDocOriginal(docId: string): Promise<{ blob: Blob; name: string }> {
    const response = await fetch(apiUrl(`/heritage/archives/documents/${id(docId)}/original`), { headers: authHeaders() });
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      throw new HeritageApiError(data.error ?? `原件下载失败 (${response.status})`, response.status);
    }
    const blob = await response.blob();
    return { blob, name: heritageApi.downloadName(response.headers.get('Content-Disposition'), docId) };
  },
  profileAccounts: (personId: string, q: string) => request<Array<{id: string; name: string}>>(`/archives/${id(personId)}/accounts${query({q})}`),
  bindProfile: (personId: string, userId: string, expectedVersion: number) => request<ArchivedPerson>(`/archives/${id(personId)}/binding`, { method: 'POST', body: JSON.stringify({userId,expectedVersion}) }),
  correctArchiveDocumentTime: (docId: string, body: { sourceDate: string | null; sourceAcademicYear: number | null; expectedVersion: number }) =>
    request<ArchiveDocDetail>(`/archive-documents/${id(docId)}/time`, { method: 'PUT', body: JSON.stringify(body) }),
  // ---- 登录与组织 ----
  bootstrap: () => request<BootstrapPayload>('/bootstrap'),
  profile: () => request<PersonalProfile>('/profile'),
  saveProfile: (realName: string, admissionYear?: number | null) => request<PersonalProfile>('/profile', { method: 'PUT', body: JSON.stringify({ realName, admissionYear }) }),
  leaveMembership: (membershipId: string) => request<Application>(`/memberships/${id(membershipId)}/leave`, { method: 'POST', body: '{}' }),
  recordHistory: (recordId: string) => request<RecordHistoryEntry[]>(`/records/${id(recordId)}/history`),
  testRoles: () => request<TestRolesState>('/test/roles'),
  switchTestRole: (target: string) => request<TestRolesState>('/test/roles', { method: 'POST', body: JSON.stringify({ target }) }),
  getOrganization: (organizationId: string, academicYear?: number) => request<OrganizationDetail>(`/organizations/${id(organizationId)}${query({ academicYear })}`),
  removeOrganizationMember: (organizationId: string, memberId: string, body: { kind: 'membership' | 'archive'; expectedDepartmentId: string | null; expectedVersion?: number }) =>
    request<{ removed: boolean }>(`/organizations/${id(organizationId)}/members/${id(memberId)}`, { method: 'DELETE', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  moveOrganizationMember: (organizationId: string, memberId: string, body: { kind: 'membership' | 'archive'; departmentId: string | null; expectedDepartmentId: string | null; expectedVersion?: number; admissionYear?: number | null }) =>
    request<{id: string; departmentId: string | null}>(`/organizations/${id(organizationId)}/members/${id(memberId)}/department`, { method: 'PUT', body: JSON.stringify(body) }),
  updateAppointment: (organizationId: string, memberId: string, body: { departmentId: string | null; positionTitle: string; role: Role; expectedVersion: number; expectedDepartmentId: string | null; admissionYear?: number | null }) =>
    request<OrganizationMember>(`/organizations/${id(organizationId)}/members/${id(memberId)}/appointment`, { method: 'PUT', body: JSON.stringify(body) }),
  previewMemberRevocation: (organizationId: string, memberId: string, filter: { kind: 'membership' | 'archive'; departmentId?: string | null }) =>
    request<MemberRevocationPreview>(`/organizations/${id(organizationId)}/members/${id(memberId)}/revocation${query({ kind: filter.kind, departmentId: filter.departmentId ?? undefined })}`),
  revokeMemberAccess: (organizationId: string, memberId: string, body: { kind: 'membership' | 'archive'; departmentId: string | null; expectedMemberships: Array<{ id: string; version: number }> }) =>
    request<{ endedCount: number }>(`/organizations/${id(organizationId)}/members/${id(memberId)}/revocation`, { method: 'POST', body: JSON.stringify(body) }),
  updateOrganization: (organizationId: string, body: { name: string; description: string; expectedVersion: number }) =>
    request<{ organization: Organization }>(`/organizations/${id(organizationId)}`, { method: 'PUT', body: JSON.stringify(body) }),
  createDepartment: (body: { organizationId: string; parentId: string | null; name: string; academicYear?: number }) =>
    request<Department>('/departments', { method: 'POST', body: JSON.stringify(body) }),
  updateDepartment: (departmentId: string, body: { name?: string; parentId?: string | null; expectedVersion: number; academicYear?: number }) =>
    request<Department>(`/departments/${id(departmentId)}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteDepartment: (departmentId: string, expectedVersion: number, academicYear?: number) =>
    request<{ deleted: boolean }>(`/departments/${id(departmentId)}${query({expectedVersion, academicYear})}`, { method: 'DELETE' }).then(() => undefined),

  // ---- 申请、审批与管理员引导 ----
  submitApplication: (body: { organizationId: string; departmentId: string | null; role: Role; positionTitle?: string; applicantName?: string; admissionYear: number }) =>
    // 空岗位名称不进请求体：成员申请与非班委岗位不带 positionTitle 字段。
    request<Application>('/applications', { method: 'POST', body: JSON.stringify({ ...body, positionTitle: body.positionTitle?.trim() || undefined }) }),
  pendingApprovalCount: () => request<{ count: number }>('/applications/pending-count'),
  async listApplications(organizationId?: string): Promise<Application[]> {
    const result: Application[] = [];
    const limit = 100;
    for (let offset = 0; ; offset += limit) {
      const batch = await request<Application[]>(`/applications${query({ organizationId, limit, offset })}`);
      result.push(...batch);
      if (batch.length < limit) return result;
    }
  },
  decideApplication: (applicationId: string, body: { decision: 'approved' | 'rejected'; expectedVersion: number }) =>
    request<Application>(`/applications/${id(applicationId)}/decision`, { method: 'POST', body: JSON.stringify(body) }),
  searchAccounts: (q: string) => request<Array<{ id: string; name: string }>>(`/admin/users${query({ q })}`),
  grantRole: (body: { userId: string; role: 'teacher' | 'organization_leader'; organizationId?: string; enabled?: boolean }) =>
    request<{ userId: string; role: string; organizationId?: string; enabled: boolean }>('/admin/grants', { method: 'POST', body: JSON.stringify(body) }),

  // ---- 活动与个人文档 ----
  async listActivities(organizationId: string, departmentId?: string): Promise<Activity[]> {
    const activities: Activity[] = [];
    const limit = 100;
    for (let offset = 0; ; offset += limit) {
      const batch = await request<Activity[]>(`/activities${query({ organizationId, departmentId, limit, offset })}`);
      activities.push(...batch);
      if (batch.length < limit) return activities;
    }
  },
  async activityOverview(filter: { organizationId: string; departmentId?: string; academicYear?: number }): Promise<ActivityOverviewItem[]> {
    const result: ActivityOverviewItem[] = [];
    const limit = 100;
    for (let offset = 0; ; offset += limit) {
      const batch = await request<ActivityOverviewItem[]>(`/activity-overview${query({ ...filter, limit, offset })}`);
      result.push(...batch);
      if (batch.length < limit) return result;
    }
  },
  createActivity: (body: { organizationId: string; departmentId: string | null; title: string; content: string; date: string }) =>
    request<Activity>('/activities', { method: 'POST', body: JSON.stringify(body) }),
  getActivity: (activityId: string) => request<ActivityDetail>(`/activities/${id(activityId)}`),
  updateActivity: (activityId: string, body: { title: string; content: string; date: string; expectedVersion: number }) =>
    request<Activity>(`/activities/${id(activityId)}`, { method: 'PUT', body: JSON.stringify(body) }),

  createRecord: (body: { membershipId: string; activityId: string; title: string; content: string; reflectionTitle?: string; reflection: string; visibility: WorkRecord['visibility']; tags?: string[] }) =>
    request<WorkRecord>('/records', { method: 'POST', body: JSON.stringify(body) }),
  getRecord: (recordId: string) => request<WorkRecord>(`/records/${id(recordId)}`),
  updateRecord: (recordId: string, body: { title: string; content: string; reflectionTitle?: string; reflection: string; visibility: WorkRecord['visibility']; tags?: string[]; expectedVersion: number }) =>
    request<WorkRecord>(`/records/${id(recordId)}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteRecord: (recordId: string, expectedVersion: number) =>
    request<{ deleted: boolean }>(`/records/${id(recordId)}?expectedVersion=${expectedVersion}`, { method: 'DELETE' }),
  listRecords: (filter: RecordQuery = {}) =>
    request<WorkRecord[]>(`/records${query({ ...filter })}`),
  // 单页请求；取全分页由调用方逐批驱动，以便在切换人物后停止翻页。
  memberTimeline: (userId: string, filter: Omit<RecordQuery, 'userId'> = {}) =>
    request<WorkRecord[]>(`/members/${id(userId)}/timeline${query({ ...filter })}`),
  library: (filter: RecordQuery = {}) => request<WorkRecord[]>(`/library${query({ ...filter })}`),
  reflections: (filter: RecordQuery = {}) => request<WorkRecord[]>(`/reflections${query({ ...filter })}`),

  // ---- 附件 ----
  async uploadFile(recordId: string, file: File): Promise<Attachment> {
    const response = await fetch(apiUrl(`/heritage/records/${id(recordId)}/files`), {
      method: 'POST',
      headers: authHeaders({
        'Content-Type': 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name || 'file.bin'),
      }),
      body: file,
    });
    if (response.status === 401) notifySessionExpired();
    const data = (await response.json().catch(() => ({}))) as Partial<Attachment> & { error?: string };
    if (!response.ok || !data.id) {
      throw new HeritageApiError(data.error ?? `附件「${file.name}」上传失败 (${response.status})`, response.status);
    }
    return data as Attachment;
  },
  /** 经认证 fetch 下载附件为 Blob；调用方负责 URL.createObjectURL 的释放。 */
  async downloadFile(fileId: string): Promise<{ blob: Blob; name: string }> {
    const response = await fetch(apiUrl(`/heritage/files/${id(fileId)}`), {
      headers: authHeaders(),
    });
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      throw new HeritageApiError(data.error ?? `附件下载失败 (${response.status})`, response.status);
    }
    const blob = await response.blob();
    return { blob, name: heritageApi.downloadName(response.headers.get('Content-Disposition'), fileId) };
  },
  downloadName(header: string | null, fallback: string): string {
    const encoded = header?.match(/filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i)?.[1];
    const plain = header?.match(/filename\s*=\s*(?:"([^"\r\n]+)"|([^;\r\n]+))/i);
    let name = plain?.[1] ?? plain?.[2]?.trim() ?? '';
    if (encoded) try { name = decodeURIComponent(encoded.trim()); } catch { /* 保留旧名 */ }
    return name || fallback;
  },

  // ---- 教师评价汇总：所有范围与快照权限由服务端实时检查 ----
  previewEvaluationReport: (filter: EvaluationReportFilter) =>
    request<EvaluationReportPreview>(`/evaluation-reports/preview${query({ ...filter })}`),
  createEvaluationReport: (body: EvaluationReportFilter & { allowIncomplete?: boolean }) =>
    request<EvaluationReport>('/evaluation-reports', { method: 'POST', body: JSON.stringify(body) }),
  listEvaluationReports: (limit = 100, offset = 0) =>
    request<EvaluationReportSummary[]>(`/evaluation-reports${query({ limit, offset })}`),
  getEvaluationReport: (reportId: string) => request<EvaluationReport>(`/evaluation-reports/${id(reportId)}`),
  getEvaluationMembership: (membershipId: string) => request<OrganizationMember>(`/evaluation-memberships/${id(membershipId)}`),
  async downloadEvaluationWorkbook(reportId: string): Promise<{ blob: Blob; name: string }> {
    let response: Response;
    try {
      response = await fetch(apiUrl(`/heritage/evaluation-reports/${id(reportId)}/workbook`), { headers: authHeaders() });
    } catch { throw new HeritageApiError('无法连接服务器，请检查网络后重试。', 0); }
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      throw new HeritageApiError(data.error ?? `Excel 下载失败 (${response.status})`, response.status);
    }
    return { blob: await response.blob(), name: heritageApi.downloadName(response.headers.get('Content-Disposition'), `教师评价汇总-${reportId}.xlsx`) };
  },

  // ---- 教师评价 ----
  listEvaluations: (filter: { membershipId?: string; organizationId?: string } = {}) =>
    request<EvaluationView[]>(`/evaluations${query({ ...filter })}`),
  /** 精确任职评价不能被组织默认分页截断；旧期间也需要版本号才能编辑。 */
  async listMembershipEvaluations(membershipId: string, organizationId: string): Promise<EvaluationView[]> {
    const result: EvaluationView[] = [];
    const limit = 100;
    for (let offset = 0; ; offset += limit) {
      const batch = await request<EvaluationView[]>(`/evaluations${query({ membershipId, organizationId, limit, offset })}`);
      result.push(...batch);
      if (batch.length < limit) return result;
    }
  },
  createEvaluation: (body: { membershipId: string; periodStart: string; periodEnd: string; rating: Rating; comment: string; expectedVersion?: number }) =>
    request<Evaluation>('/evaluations', { method: 'POST', body: JSON.stringify(body) }),
};

/** 标签文字 → 固定颜色（PRD：每种标签固定用一种颜色；不使用文件类型徽标）。 */
const TAG_PALETTE = ['#2864df', '#117a78', '#8a4fbf', '#b4531f', '#1f7a3d', '#a83a5e', '#4a5bba', '#5f6b25'];
export function tagColor(tag: string): string {
  let hash = 0;
  for (let index = 0; index < tag.length; index += 1) hash = (hash * 31 + tag.charCodeAt(index)) >>> 0;
  return TAG_PALETTE[hash % TAG_PALETTE.length];
}

/** 姓名最后一个字做头像底色，同人恒定。 */
const NAME_PALETTE = ['#3664a3', '#117a78', '#8a4fbf', '#b4531f', '#a83a5e', '#1f7a3d'];
export function nameColor(name: string): string {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) hash = (hash * 33 + name.charCodeAt(index)) >>> 0;
  return NAME_PALETTE[hash % NAME_PALETTE.length];
}

/** PRD：右上角显示学期；按当前月份推导，无需后端字段。 */
export function currentSemester(now = new Date()): string {
  const month = now.getMonth() + 1;
  const year = month >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  return `${year}–${year + 1} ${month >= 2 && month <= 7 ? '春季学期' : '秋季学期'}`;
}

/** 详细日期（PRD：日期写详细）。 */
export function formatDate(iso: string): string {
  return iso.slice(0, 10);
}

export function formatBytes(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}
