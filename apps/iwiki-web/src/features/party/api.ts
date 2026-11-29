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

export interface MeetingPhoto {
  id: string;
  name: string;
  width: number;
  height: number;
}

export interface MeetingReport {
  id: string;
  photos: Array<{ id: string; ppi: number; level: 'low' | 'review' | 'normal' }>;
  signatures?: { counts: [number, number]; estimatedInkMm: number } | null;
}

export interface PersonalSampleBatch {
  classLabel: string;
  recommendedOn: string;
  candidates: Array<{ id: string; studentNo: string; passed: boolean; name: string }>;
}

export interface PersonalReport {
  documents: Array<{ id: string; candidateId: string; name: string }>;
  failures: Array<{ candidateId: string; name: string; message: string }>;
  skipped: string[];
}

export interface ClassMaterialsPlan {
  classId: string;
  batchId: string;
  classLabel: string;
  recommendedOn: string;
  name: string;
  entries: Array<{ id: string; name: string; label: string }>;
  skipped: string[];
}

export interface ClassMaterialsArchive {
  id: string;
  name: string;
  sizeBytes: number;
  expiresAt: string;
}

export interface BulkMaterialsBatch {
  classId: string;
  archivedAt?: string;
  meetingId?: string;
  id: string;
  label: string;
  revision: string;
  count: number;
}

export interface BulkMaterialsJob {
  id: string;
  status: 'queued' | 'running' | 'ready' | 'failed' | 'cancelled';
  name: string;
  message?: string;
  expiresAt: string;
}

export type SignatureMode = 'auto' | 'preserve' | 'grid-review' | 'red-review';
export type SignatureCrop = [number, number, number, number];
export interface SignatureSplit {
  axis: 'x' | 'y';
  fraction: number;
}

export interface MeetingSignatureSelection {
  attendance: Array<{ id: string; split?: SignatureSplit }>;
  secretary: string;
}

export interface SavedPartySignature {
  id: string;
  createdAt: string;
}

export interface MeetingCandidateInput {
  userId: string;
  applicationDate: string;
  votes: number;
  passed: boolean;
  profile?: Record<string, string>;
}

export interface MeetingMaterialInput {
  classId: string;
  meetingId: string;
  reviewerId: string;
  meetingDate: string;
  time: string;
  location: string;
  totalMembers: number;
  attendance: number;
  news: string;
  candidates: MeetingCandidateInput[];
}

export interface MaterialRelease {
  id: string;
  state: 'building' | 'failed' | 'draft' | 'archiving' | 'archived' | 'revoked';
  classLabel: string;
  meetingId: string;
  recommendedOn: string;
  revision?: string;
  passed: number;
  message?: string;
  files: Array<{ id: string; name: string; size: number }>;
}

export type MaterialEditorDraft = {
  form: Omit<MeetingMaterialInput, 'classId' | 'candidates'>;
  candidates: Array<MeetingCandidateInput & { profile: Record<string, string> }>;
};

export interface SignatureResult {
  id: string;
  mode: SignatureMode;
  width: number;
  height: number;
  redPresent: boolean;
  changedPixels: number;
  suggestedSplit?: SignatureSplit | null;
  qualityIssue?: string | null;
}

export const partyApi = {
  savedSignature: () => request<SavedPartySignature | null>('/meeting-photos/saved-signature'),
  saveSignature: (resultId: string) => request<SavedPartySignature>('/meeting-photos/saved-signature', {
    method: 'POST', body: JSON.stringify({ resultId }),
  }),
  revokeSignature: (signatureId: string) => request<void>('/meeting-photos/saved-signature/' + id(signatureId), { method: 'DELETE' }),
  materialReviewers: () => request<Array<{ id: string; name: string }>>('/meeting-photos/release-reviewers'),
  materialReleases: () => request<MaterialRelease[]>('/meeting-photos/releases'),
  materialEditor: (classId: string) =>
    request<{ version: number; data: MaterialEditorDraft | null }>('/meeting-photos/editor/' + id(classId)),
  saveMaterialEditor: (classId: string, expectedVersion: number, data: MaterialEditorDraft) =>
    request<{ version: number }>('/meeting-photos/editor/' + id(classId), {
      method: 'PUT', body: JSON.stringify({ expectedVersion, data }),
    }),
  submitMaterials: (input: { requestId: string; snapshot: MeetingMaterialInput; photos: string[]; attendance: MeetingSignatureSelection['attendance'] }) =>
    request<MaterialRelease>('/meeting-photos/releases', { method: 'POST', body: JSON.stringify(input) }),
  approveMaterials: (releaseId: string, revision: string) =>
    request<MaterialRelease>('/meeting-photos/releases/' + id(releaseId) + '/approve', {
      method: 'POST', body: JSON.stringify({ revision }),
    }),
  revokeMaterials: (releaseId: string) =>
    request<void>('/meeting-photos/releases/' + id(releaseId) + '/revoke', { method: 'POST' }),
  releaseFile: (releaseId: string, revision: string, file: { id: string; name: string }) =>
    partyApi.downloadBinary('/party/meeting-photos/releases/' + [releaseId, revision, file.id].map(id).join('/'), file.name),
  signatureSource: (photoId: string) =>
    partyApi.downloadBinary(`/party/meeting-photos/signature-source/${id(photoId)}`, 'signature-source.jpg'),
  processSignature: (photoId: string, crop: SignatureCrop, mode: SignatureMode) =>
    request<SignatureResult>('/meeting-photos/signatures', {
      method: 'POST', body: JSON.stringify({ photoId, crop, mode }),
    }),
  signatureFile: (resultId: string, file: 'original.png' | 'processed.png') =>
    partyApi.downloadBinary(`/party/meeting-photos/signature-result/${id(resultId)}/${file}`, file),
  signatureExport: (resultId: string) =>
    partyApi.downloadBinary(`/party/meeting-photos/signature-export/${id(resultId)}`, 'processed.png'),
  bulkMaterialsBatches: () => request<BulkMaterialsBatch[]>('/material-exports/batches'),
  startBulkMaterials: (batchIds: string[]) => request<BulkMaterialsJob>('/material-exports/jobs', {
    method: 'POST', body: JSON.stringify({ batchIds }),
  }),
  bulkMaterialsJob: (jobId: string) => request<BulkMaterialsJob>('/material-exports/jobs/' + id(jobId)),
  cancelBulkMaterials: (jobId: string) => request<BulkMaterialsJob>('/material-exports/jobs/' + id(jobId), { method: 'DELETE' }),
  bulkMaterialsFile: (job: BulkMaterialsJob) =>
    partyApi.downloadBinary('/party/material-exports/jobs/' + id(job.id) + '/file', job.name),
  classMaterialsPlan: () => request<ClassMaterialsPlan>('/meeting-photos/materials'),
  prepareClassMaterials: (scope: Pick<ClassMaterialsPlan, 'classId' | 'batchId'>) =>
    request<ClassMaterialsArchive>('/meeting-photos/materials', {
      method: 'POST', body: JSON.stringify(scope),
    }),
  classMaterialsFile: (archive: ClassMaterialsArchive) =>
    partyApi.downloadBinary(`/party/meeting-photos/materials/${id(archive.id)}`, archive.name),
  personalFormSamples: () => request<PersonalSampleBatch>('/meeting-photos/personal'),
  createPersonalForms: (selected: string[]) => request<PersonalReport>('/meeting-photos/personal', {
    method: 'POST', body: JSON.stringify({ selected }),
  }),
  personalFormFile: (reportId: string, file: 'page-1.png' | 'personal.pdf' | 'personal.docx') =>
    partyApi.downloadBinary(`/party/meeting-photos/personal/${id(reportId)}/${file}`, file),
  uploadMeetingPhoto: (file: File) => request<MeetingPhoto>('/meeting-photos/photos', {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
    body: file,
  }),
  meetingPhotoExamples: () => request<MeetingPhoto[]>('/meeting-photos/examples', { method: 'POST' }),
  renderMeetingPhotos: (photos: string[], signatures?: MeetingSignatureSelection) => request<MeetingReport>('/meeting-photos/render', {
    method: 'POST', body: JSON.stringify({ photos, signatures }),
  }),
  meetingPhotoThumbnail: (photoId: string) =>
    partyApi.downloadBinary(`/party/meeting-photos/thumb/${id(photoId)}`, 'thumbnail.jpg'),
  meetingPhotoResult: (reportId: string, file: 'page-1.png' | 'page-2.png' | 'photo-layout.png' | 'meeting.docx' | 'meeting.pdf') =>
    partyApi.downloadBinary(`/party/meeting-photos/result/${id(reportId)}/${file}`, file),
  session: () => request<PartySession>('/session'),
  testRoles: () => request<PartyTestRolesState>('/test/roles'),
  switchTestRole: (target: string) =>
    request<PartyTestRolesState>('/test/roles', { method: 'POST', body: JSON.stringify({ target }) }),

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

/** 触发浏览器下载，并在浏览器开始读取后释放临时 URL。 */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  try {
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
