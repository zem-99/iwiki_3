/** 党务板块 API 客户端：复用 heritage 的 apiUrl/getToken 模式，附件与导出走认证 fetch。 */
import { apiUrl } from '@/config/api-base';
import { getToken, notifySessionExpired } from '@/services/auth-token';
import type {
  MemberProfile,
  CultivationSummary,
  MemberStats,
  MembershipRow,
  MessageList,
  OrganizationState,
  PartyActivity,
  PartyApplication,
  PartyClass,
  PartyRecord,
  PartyRecordFile,
  PartySession,
  PartyTestRolesState,
  RecordTimeline,
  RecordType,
  StageConfigRow,
  ReportContext,
  ReportSubmission,
  ReportFileRow,
  ReportHistoryItem,
  CollectOverview,
  SignatureState,
} from './types';

export class PartyApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'PartyApiError';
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
  const headers = authHeaders(method === 'GET' || method === 'DELETE'
    ? options.headers as Record<string, string> | undefined
    : { 'Content-Type': 'application/json', ...(options.headers as Record<string, string> | undefined) });
  let response: Response;
  try {
    response = await fetch(apiUrl(`/party${path}`), { ...options, method, headers });
  } catch {
    throw new PartyApiError('无法连接服务器，请检查网络后重试。', 0);
  }
  if (response.status === 401) notifySessionExpired();
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new PartyApiError(data.error ?? `请求失败 (${response.status})`, response.status);
  }
  return data as T;
}

function query(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const id = encodeURIComponent;

export interface RecordDraft {
  recordType: RecordType;
  occurredAt: string;
  milestoneType?: string | null;
  title?: string;
  location?: string;
  content?: string;
  hours?: number | null;
  orgName?: string;
  witness?: string;
}

export interface ActivityDraft {
  classId: string;
  title: string;
  brief: string;
  category: string;
  categoryLabel?: string;
  location?: string;
  occurredAt: string;
  createDoc: boolean;
}

export const partyApi = {
  session: () => request<PartySession>('/session'),
  testRoles: () => request<PartyTestRolesState>('/test/roles'),
  switchTestRole: (target: string) =>
    request<PartyTestRolesState>('/test/roles', { method: 'POST', body: JSON.stringify({ target }) }),

  // ---- 推优材料报送：电子签名（仅本人可见） ----
  signature: () => request<SignatureState>('/signature/me'),
  async uploadSignature(file: File): Promise<SignatureState> {
    const response = await fetch(apiUrl('/party/signature/me/image'), {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/octet-stream' }),
      body: file,
    });
    if (response.status === 401) notifySessionExpired();
    const data = (await response.json().catch(() => ({}))) as SignatureState & { error?: string };
    if (!response.ok) throw new PartyApiError(data.error ?? `签名上传失败 (${response.status})`, response.status);
    return data;
  },
  deleteSignature: () => request<SignatureState>('/signature/me', { method: 'DELETE' }),
  /** 取本人签名图（带鉴权），调用方负责释放 ObjectURL。 */
  async signatureImage(): Promise<{ blob: Blob; type: string }> {
    const response = await fetch(apiUrl('/party/signature/me/image'), { headers: authHeaders() });
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) throw new PartyApiError('签名读取失败', response.status);
    return { blob: await response.blob(), type: response.headers.get('Content-Type') ?? 'image/png' };
  },

  // ---- 推优材料报送：向导与老师端汇总 ----
  reportContext: (filter: { classId?: string; term?: string } = {}) =>
    request<ReportContext>(`/report/context${query(filter)}`),
  saveReportDraft: (body: {
    classId: string;
    term: string;
    branchName?: string;
    meetingAt?: string;
    meetingPlace?: string;
    memberTotal?: number;
    attendCount?: number;
    newsText?: string;
    members: { userId: string; votes: number; applyMode: 'confirm' | 'proxy' }[];
    expectedVersion?: number;
  }) => request<{ submission: ReportSubmission }>('/report/draft', { method: 'PUT', body: JSON.stringify(body) }),
  submitReport: (submissionId: string, note = '') =>
    request<{ submission: ReportSubmission; receiptNo: string; appliedStage: number }>(
      `/report/submissions/${id(submissionId)}/submit`,
      { method: 'POST', body: JSON.stringify({ note }) },
    ),
  reportSubmission: (submissionId: string) =>
    request<{ submission: ReportSubmission }>(`/report/submissions/${id(submissionId)}`),
  collectOverview: (filter: { term?: string } = {}) =>
    request<CollectOverview>(`/report/submissions${query(filter)}`),
  remindReport: (submissionId: string) =>
    request<{ ok: boolean }>(`/report/submissions/${id(submissionId)}/remind`, { method: 'POST' }),
  /** 按班级催办：未提交（连草稿都没有）的班级没有 submissionId，必须走这个入口 */
  remindReportClass: (classId: string) =>
    request<{ ok: boolean }>(`/report/classes/${id(classId)}/remind`, { method: 'POST' }),
  archiveReport: (submissionId: string) =>
    request<{ submission: ReportSubmission }>(`/report/submissions/${id(submissionId)}/archive`, { method: 'POST' }),
  returnReport: (submissionId: string, reason: string) =>
    request<{ submission: ReportSubmission }>(`/report/submissions/${id(submissionId)}/return`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  reportHistory: (filter: { classId?: string } = {}) =>
    request<{ classId: string; items: ReportHistoryItem[] }>(`/report/history${query(filter)}`),

  /** 上传签字照 / 会议照片（原图；白底化与排版待文档引擎）。 */
  async uploadReportFile(
    submissionId: string,
    kind: 'signature-sheet' | 'meeting-photo',
    file: File,
  ): Promise<ReportFileRow> {
    const response = await fetch(apiUrl(`/party/report/submissions/${id(submissionId)}/files`), {
      method: 'POST',
      headers: authHeaders({
        'Content-Type': 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name || 'file.jpg'),
        'X-Kind': kind,
      }),
      body: file,
    });
    if (response.status === 401) notifySessionExpired();
    const data = (await response.json().catch(() => ({}))) as ReportFileRow & { error?: string };
    if (!response.ok || !data.id) {
      throw new PartyApiError(data.error ?? `「${file.name}」上传失败 (${response.status})`, response.status);
    }
    return data;
  },
  deleteReportFile: (fileId: string) =>
    request<{ ok: boolean }>(`/report/files/${id(fileId)}`, { method: 'DELETE' }),
  /** 取报送附件（带鉴权），调用方负责释放 ObjectURL。 */
  async reportFileBlob(fileId: string): Promise<Blob> {
    const response = await fetch(apiUrl(`/party/report/files/${id(fileId)}`), { headers: authHeaders() });
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) throw new PartyApiError('附件读取失败', response.status);
    return response.blob();
  },

  // ---- 组织与成员 ----
  classes: () => request<PartyClass[]>('/classes'),
  createClass: (body: { grade: string; name: string }) =>
    request<PartyClass>('/classes', { method: 'POST', body: JSON.stringify(body) }),
  updateClass: (classId: string, body: { grade: string; name: string; expectedVersion: number }) =>
    request<PartyClass>(`/classes/${id(classId)}`, { method: 'PUT', body: JSON.stringify(body) }),
  organization: () => request<OrganizationState>('/organization'),
  profile: (userId: string) => request<MemberProfile>(`/members/${id(userId)}`),
  updateMember: (userId: string, body: {
    politicalStatus?: string;
    studentNo?: string;
    birthDate?: string;
    verdict?: string | null;
    ended?: boolean;
    expectedVersion: number;
  }) => request<MembershipRow>(`/members/${id(userId)}`, { method: 'PUT', body: JSON.stringify(body) }),

  saveRealName: (realName: string) => request<{ realName: string }>('/identity', { method: 'PUT', body: JSON.stringify({ realName }) }),

  // ---- 申请 ----
  apply: (body: { classId: string; memberType: string; politicalStatus: string; realName: string; studentNo: string; birthDate: string; note?: string }) =>
    request<PartyApplication>('/applications', { method: 'POST', body: JSON.stringify(body) }),
  myApplications: () => request<PartyApplication[]>('/applications/mine'),
  applications: () => request<PartyApplication[]>('/applications'),
  decideApplication: (applicationId: string, body: { decision: 'approved' | 'rejected'; decisionNote?: string; expectedVersion: number }) =>
    request<PartyApplication>(`/applications/${id(applicationId)}/decision`, { method: 'POST', body: JSON.stringify(body) }),

  // ---- 记录 ----
  timeline: (userId: string) => request<RecordTimeline>(`/records${query({ userId })}`),
  pendingQueue: () => request<PartyRecord[]>('/records/pending'),
  createRecord: (body: RecordDraft) =>
    request<PartyRecord>('/records', { method: 'POST', body: JSON.stringify(body) }),
  updateRecord: (recordId: string, body: RecordDraft & { expectedVersion: number }) =>
    request<PartyRecord>(`/records/${id(recordId)}`, { method: 'PUT', body: JSON.stringify(body) }),
  decideRecord: (recordId: string, body: { decision: 'approved' | 'rejected'; reviewNote?: string }) =>
    request<PartyRecord>(`/records/${id(recordId)}/decision`, { method: 'POST', body: JSON.stringify(body) }),
  deleteRecord: (recordId: string, expectedVersion: number) =>
    request<{ ok: boolean }>(`/records/${id(recordId)}${query({ expectedVersion })}`, { method: 'DELETE' }),
  recordFiles: (recordId: string) => request<PartyRecordFile[]>(`/records/${id(recordId)}/files`),

  // ---- 附件 ----
  async uploadFile(recordId: string, file: File): Promise<PartyRecordFile> {
    const response = await fetch(apiUrl(`/party/records/${id(recordId)}/files`), {
      method: 'POST',
      headers: authHeaders({
        'Content-Type': 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name || 'file.bin'),
      }),
      body: file,
    });
    if (response.status === 401) notifySessionExpired();
    const data = (await response.json().catch(() => ({}))) as Partial<PartyRecordFile> & { error?: string };
    if (!response.ok || !data.id) {
      throw new PartyApiError(data.error ?? `附件「${file.name}」上传失败 (${response.status})`, response.status);
    }
    return data as PartyRecordFile;
  },
  /** 经认证 fetch 下载附件；调用方负责释放 ObjectURL。 */
  async downloadFile(fileId: string): Promise<{ blob: Blob; name: string }> {
    return partyApi.downloadBinary(`/party/files/${id(fileId)}`, fileId);
  },
  /** 经认证 fetch 下载 Word 导出（学时登记表 / 证明材料汇编）。 */
  async downloadExport(userId: string, kind: 'register-table' | 'proof-materials'): Promise<{ blob: Blob; name: string }> {
    return partyApi.downloadBinary(`/party/export/${id(userId)}/${kind}.docx`, kind);
  },
  async downloadBinary(path: string, fallback: string): Promise<{ blob: Blob; name: string }> {
    const response = await fetch(apiUrl(path), { headers: authHeaders() });
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      throw new PartyApiError(data.error ?? `下载失败 (${response.status})`, response.status);
    }
    const blob = await response.blob();
    return { blob, name: partyApi.downloadName(response.headers.get('Content-Disposition'), fallback) };
  },
  downloadName(header: string | null, fallback: string): string {
    const encoded = header?.match(/filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i)?.[1];
    const plain = header?.match(/filename\s*=\s*(?:"([^"\r\n]+)"|([^;\r\n]+))/i);
    let name = plain?.[1] ?? plain?.[2]?.trim() ?? '';
    if (encoded) try { name = decodeURIComponent(encoded.trim()); } catch { /* 保留旧名 */ }
    return name || fallback;
  },

  // ---- 活动 ----
  activities: (filter: { classId?: string; year?: string } = {}) =>
    request<PartyActivity[]>(`/activities${query(filter)}`),
  createActivity: (body: ActivityDraft) =>
    request<PartyActivity>('/activities', { method: 'POST', body: JSON.stringify(body) }),
  updateActivity: (activityId: string, body: Partial<ActivityDraft> & { expectedVersion: number }) =>
    request<PartyActivity>(`/activities/${id(activityId)}`, { method: 'PUT', body: JSON.stringify(body) }),

  deleteActivity: (activityId: string, expectedVersion: number) =>
    request<{ ok: boolean }>(`/activities/${id(activityId)}${query({ expectedVersion })}`, { method: 'DELETE' }),

  // ---- 消息 ----
  messages: (filter: { unread?: boolean; limit?: number; offset?: number } = {}) =>
    request<MessageList>(`/messages${query({
      unread: filter.unread ? '1' : undefined,
      limit: filter.limit,
      offset: filter.offset,
    })}`),
  markRead: (messageId: string) => request<{ ok: boolean }>(`/messages/${id(messageId)}/read`, { method: 'POST' }),
  markAllRead: () => request<{ ok: boolean }>('/messages/read-all', { method: 'POST' }),

  // ---- 统计与培养配置 ----
  cultivationSummary: () => request<CultivationSummary>('/cultivation-summary'),
  stats: (userId: string) => request<MemberStats>(`/stats/${id(userId)}`),
  stageConfigs: () => request<StageConfigRow[]>('/stage-config'),
  updateStageConfig: (body: { stage: string; studyHours: number; volunteerHours: number; cultureMonths: number }) =>
    request<StageConfigRow>('/admin/stage-config', { method: 'PUT', body: JSON.stringify(body) }),

  // ---- 平台管理员 ----
  searchAccounts: (q: string) => request<Array<{ id: string; name: string }>>(`/admin/users${query({ q })}`),
  grantTeacher: (userId: string, enabled: boolean) =>
    request<{ userId: string; enabled: boolean }>('/admin/teachers', { method: 'POST', body: JSON.stringify({ userId, enabled }) }),
  activitySpace: () => request<{ spaceId: string | null; spaceName: string | null }>('/admin/activity-space'),
  activitySpaceOptions: () =>
    request<{ spaces: Array<{ id: string; name: string }> }>('/admin/activity-space-options'),
  setActivitySpace: (spaceId: string | null) =>
    request<{ ok: boolean }>('/admin/activity-space', { method: 'POST', body: JSON.stringify({ spaceId }) }),
};

/** 打开 /space/:spaceId/page/:pageId 文档路由（活动卡片 → 万能文档）。 */
export function activityDocPath(activity: Pick<PartyActivity, 'docSpaceId' | 'docPageId'>): string | null {
  if (!activity.docSpaceId || !activity.docPageId) return null;
  return `/space/${encodeURIComponent(activity.docSpaceId)}/page/${encodeURIComponent(activity.docPageId)}`;
}

/** 姓名 → 头像底色（同人恒定；红色系为主，与板块主题一致）。 */
const NAME_PALETTE = ['#a83a2f', '#8a4a2a', '#7a4a8a', '#2f6a58', '#365a8a', '#6a5a2a'];
export function nameColor(name: string): string {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) hash = (hash * 33 + name.charCodeAt(index)) >>> 0;
  return NAME_PALETTE[hash % NAME_PALETTE.length];
}

export function formatBytes(size: number): string {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}

/** 详细日期（PRD：日期写详细）。 */
export function formatDate(iso: string | null): string {
  return (iso ?? '').slice(0, 10);
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '';
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`.trim();
}

/** 触发浏览器下载；调用方负责释放 ObjectURL。 */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
