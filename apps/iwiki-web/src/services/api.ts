import type { CourseProfile,CourseIdentity,CourseApplication,CourseLesson } from '../types/course-resources';
import type { HackathonInput, HackathonRecord } from '@/features/hackathon/catalog';
import type { TopicComment, TopicCommentInput, QaQuestion, QaDirectory, QaGuide, ResearchModuleId, ResearchModuleResponse } from '../types/qa';
import type { CommentType } from '../types/comment';
import type { PlazaQuery, PlazaResult } from '../types/course-resources';
import type { Course, Grade, Teacher, CourseDetail, CourseContext, LibraryDto, LibraryConfig, CourseSearchResult, ResourceInput, Resource, RegisterInput, RegisterResult, CoursePatch, ResourcePatch, ModuleError, ResourceReport, HistorySummary, OcrCoverageState } from '../types/course-resources';
import type { CourseFileResponse, CourseUploadReceipt } from '../types/course-resources';
import { apiUrl } from '@/config/api-base';
import { setFileBasePath } from '@sse/ui';

/** 让嵌入块的文件直链跟随同一环境前缀（dev=/api，生产=/iwiki-api） */
setFileBasePath((import.meta.env.VITE_API_BASE as string) || '/api');

/** 与 setFileBasePath 同一来源的 API 前缀，给原生 fetch 用 */
const API_BASE = (import.meta.env.VITE_API_BASE as string) || '/api';

// 令牌读写单独成模块：缓存层只需账号标识，不该为此拉起整个 api（及 UI 组件）。
export { getToken, setToken, clearToken } from './auth-token';
import { getToken, notifySessionExpired } from './auth-token';

export type OrganizationRole = 'owner' | 'admin' | 'member';
export type OrganizationHomeMode = 'portal' | 'page';
export type OrganizationJoinStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export type JoinableOrganization = OrganizationSummary & {
  memberCount: number;
  isMember: boolean;
  pendingRequestId: string | null;
};

export type OrganizationJoinRequest = {
  id: string;
  orgId: string;
  orgName: string;
  orgSlug: string;
  orgThemeColor: string;
  message: string;
  status: OrganizationJoinStatus;
  createdAt: string;
  decidedAt: string | null;
};

export type OrganizationJoinRequestForAdmin = OrganizationJoinRequest & {
  userId: string;
  userName: string;
  userEmail: string;
  userAvatarUrl: string;
};

export type OrganizationSummary = {
  id: string;
  slug: string;
  name: string;
  description: string;
  themeColor: string;
  homeMode: OrganizationHomeMode;
  homePageId: string | null;
  rootPageId: string | null;
  rootSpaceId: string | null;
  isDefault: boolean;
  role?: OrganizationRole;
  memberCount?: number;
  spaceCount?: number;
};

export type OrganizationHome = {
  homePage: { id: string; title: string; spaceId: string; content: string } | null;
  rootPage: { id: string; title: string; spaceId: string } | null;
  rootSpace: { id: string; name: string; description: string } | null;
  rootSpaces: { id: string; name: string; description: string }[];
};

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export class CourseApiError extends Error {
  constructor(public readonly status: number, public readonly detail: ModuleError) {
    super(detail.message);
    this.name = 'CourseApiError';
  }
}
async function courseRequest(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  if (options.body) headers.set('Content-Type', 'application/json');
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(apiUrl(`/course-resources${path}`), { ...options, headers });
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { error?: ModuleError } | null;
    const detail = data?.error && typeof data.error === 'object' && typeof data.error.code === 'string' && typeof data.error.message === 'string'
      ? data.error : { code: 'INTERNAL' as const, message: `课程资料请求失败 (${response.status})` };
    throw new CourseApiError(response.status, detail);
  }
  return response;
}
async function requestCourseJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  return (await courseRequest(path, options)).json() as Promise<T>;
}
function courseDownloadName(header: string | null): string {
  const encoded = header?.match(/filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i)?.[1];
  const plain = header?.match(/filename\s*=\s*(?:"([^"\r\n]+)"|([^;\r\n]+))/i);
  let name = plain?.[1] ?? plain?.[2]?.trim() ?? 'download';
  if (encoded) try { name = decodeURIComponent(encoded.trim()); } catch { /* Use quoted fallback. */ }
  return name.replace(/[\\/\u0000-\u001f\u007f]/g, '_').replace(/^\.+$/, '_') || 'download';
}
async function requestCourseBinary(path: string, options: RequestInit): Promise<CourseFileResponse> {
  const response = await courseRequest(path, options);
  const blob = await response.blob();
  return { blob, downloadName: courseDownloadName(response.headers.get('Content-Disposition')) };
}
const cid = encodeURIComponent;
const courseApi = {
  async uploadCourseFile(courseId: string, file: File, onProgress?: (percent: number) => void): Promise<CourseUploadReceipt> {
    const token = getToken();
    const headers: Record<string, string> = {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name || 'file.bin'),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const {status, data} = await uploadWithProgress(`/course-resources/courses/${cid(courseId)}/uploads`, file, headers, onProgress);
    if (status < 200 || status >= 300) {
      const error = data.error as ModuleError | undefined;
      throw new CourseApiError(status, error && typeof error === 'object' && typeof error.code === 'string' && typeof error.message === 'string'
        ? error : {code:'INTERNAL', message:`课程上传失败 (${status})`});
    }
    if (typeof data.filename !== 'string' || !data.filename || typeof data.name !== 'string' || !data.name || typeof data.type !== 'string' || !data.type
      || !Number.isSafeInteger(data.size) || Number(data.size) < 1 || Number(data.size) > 50 * 1024 * 1024) {
      throw new CourseApiError(502, {code:'INTERNAL',message:'课程上传返回无效，无法登记'});
    }
    onProgress?.(100);
    return {filename:data.filename, name:data.name, type:data.type, size:Number(data.size)};
  },
  getCourseContext: (spaceId: string, pageId?: string) => requestCourseJson<CourseContext>(`/context?spaceId=${cid(spaceId)}${pageId ? `&pageId=${cid(pageId)}` : ''}`),
  getCourseProfile: (libraryId:string) => requestCourseJson<CourseProfile>(`/libraries/${cid(libraryId)}/profile`),
  applyCourseRole: (libraryId:string,input:Record<string,unknown>) => requestCourseJson<CourseApplication>(`/libraries/${cid(libraryId)}/applications`,{method:'POST',body:JSON.stringify(input)}),
  reviewCourseApplication: (id:string,input:{status:'approved'|'rejected';expectedVersion:number;reason?:string}) => requestCourseJson<CourseApplication>(`/applications/${cid(id)}`,{method:'PATCH',body:JSON.stringify(input)}),
  revokeCourseGrant: (id:string) => requestCourseJson<{revoked:boolean}>(`/grants/${cid(id)}`,{method:'DELETE',body:'{}'}),
  switchCourseRole: (libraryId:string,input:{target:string;courseId?:string}) => requestCourseJson<CourseIdentity>(`/libraries/${cid(libraryId)}/test-role`,{method:'POST',body:JSON.stringify(input)}),
  saveMyCourse: (courseId:string,saved:boolean) => requestCourseJson<{saved:boolean}>(`/courses/${cid(courseId)}/saved`,{method:'PUT',body:JSON.stringify({saved})}),
  readCourseMessages: (libraryId:string) => requestCourseJson<{read:boolean}>(`/libraries/${cid(libraryId)}/messages/read`,{method:'POST',body:'{}'}),
  recordCourseDownload: (resourceIds:string[]) => requestCourseJson<{recorded:boolean}>('/downloads/history',{method:'POST',body:JSON.stringify({resourceIds})}),
  getCourseLessons: (courseId:string) => requestCourseJson<CourseLesson[]>(`/courses/${cid(courseId)}/lessons`),
  saveCourseLesson: (courseId:string,input:Omit<CourseLesson,'courseId'|'version'>&{expectedVersion:number}) => requestCourseJson<CourseLesson>(`/courses/${cid(courseId)}/lessons`,{method:'PUT',body:JSON.stringify(input)}),
  getCourseLibrary: (libraryId: string) => requestCourseJson<LibraryDto>(`/libraries/${cid(libraryId)}`),
  updateCourseLibrary: (libraryId: string, input: Pick<LibraryConfig, 'rootSpaceId' | 'gradeSpaceIds' | 'enabled' | 'maintainerIds'> & { expectedVersion: number; attachmentMode?: LibraryConfig['attachmentMode'] }) => requestCourseJson<LibraryDto>(`/libraries/${cid(libraryId)}`, { method: 'PUT', body: JSON.stringify(input) }),
  listCourses: (libraryId: string, grade?: Grade) => requestCourseJson<Course[]>(`/libraries/${cid(libraryId)}/courses${grade ? `?grade=${cid(grade)}` : ''}`),
  createCourse: (libraryId: string, input: { grade: Grade; name: string; introduction?: string; coverUrl?: string | null }) => requestCourseJson<Course>(`/libraries/${cid(libraryId)}/courses`, { method: 'POST', body: JSON.stringify(input) }),
  updateCourse: (courseId: string, input: CoursePatch & { expectedVersion: number }) => requestCourseJson<Course & { indexSync: 'synced' | 'pending' }>(`/courses/${cid(courseId)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  getCourse: (courseId: string) => requestCourseJson<CourseDetail>(`/courses/${cid(courseId)}`),
  listCourseTeachers: (libraryId: string, q?: string) => requestCourseJson<Teacher[]>(`/libraries/${cid(libraryId)}/teachers${q ? `?q=${cid(q)}` : ''}`),
  createCourseTeacher: (libraryId: string, input: { name: string; pageId?: string | null }) => requestCourseJson<Teacher>(`/libraries/${cid(libraryId)}/teachers`, { method: 'POST', body: JSON.stringify(input) }),
  listCourseResources: (libraryId: string, options: PlazaQuery = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(options)) if (value !== undefined && value !== '') params.set(key, String(value));
    return requestCourseJson<PlazaResult>(`/libraries/${cid(libraryId)}/resources?${params}`);
  },
  searchCourseLibrary: (libraryId: string, q: string, grade?: string) => requestCourseJson<CourseSearchResult>(`/libraries/${cid(libraryId)}/search?q=${cid(q)}${grade ? `&grade=${cid(grade)}` : ''}`),
  precheckCourseResource: (input: ResourceInput) => requestCourseJson<{ duplicates: Resource[] }>('/resources/precheck', { method: 'POST', body: JSON.stringify(input) }),
  registerCourseResource: (input: RegisterInput) => requestCourseJson<RegisterResult>('/resources', { method: 'POST', body: JSON.stringify(input) }),
  updateCourseResource: (resourceId: string, input: ResourcePatch & { expectedVersion: number }) => requestCourseJson<Resource & { indexSync: 'synced' | 'pending' }>(`/resources/${cid(resourceId)}`, { method: 'PATCH', body: JSON.stringify(input) }),
  reportCourseResource: (resourceId: string, reason: string) => requestCourseJson<{ reportId: string; status: 'open' }>(`/resources/${cid(resourceId)}/reports`, { method: 'POST', body: JSON.stringify({ reason }) }),
  getCourseReports: (resourceId: string) => requestCourseJson<ResourceReport[]>(`/resources/${cid(resourceId)}/reports`),
  processCourseReport: (reportId: string, status: 'resolved' | 'dismissed') => requestCourseJson<ResourceReport>(`/reports/${cid(reportId)}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  removeCourseResource: (resourceId: string, input: { expectedVersion: number; reason: string }) => requestCourseJson<{ status: 'removed'; indexSync: 'synced' | 'pending' }>(`/resources/${cid(resourceId)}`, { method: 'DELETE', body: JSON.stringify(input) }),
  getCourseHistory: (entityType: 'course' | 'resource', entityId: string) => requestCourseJson<HistorySummary[]>(`/history/${entityType}/${cid(entityId)}`),
  restoreCourseMetadata: (entityType: 'course' | 'resource', entityId: string, input: { targetVersion: number; expectedVersion: number }) => requestCourseJson<(Course | Resource) & { indexSync: 'synced' | 'pending' }>(`/history/${entityType}/${cid(entityId)}/restore`, { method: 'POST', body: JSON.stringify(input) }),
  retryCourseSync: (courseId: string) => requestCourseJson<{ indexSync: 'synced' | 'pending' }>(`/courses/${cid(courseId)}/sync`, { method: 'POST', body: '{}' }),
  requestCourseFile: (resourceId: string, signal: AbortSignal) => requestCourseBinary(`/resources/${cid(resourceId)}/file`, { signal }),
  requestCourseZip: (resourceIds: string[], signal: AbortSignal) => requestCourseBinary('/downloads/zip', { method: 'POST', body: JSON.stringify({ resourceIds }), signal }),
  getUploadOcrStatus: (courseId: string, filename: string) => requestCourseJson<{ status: OcrCoverageState }>(`/courses/${cid(courseId)}/uploads/${cid(filename)}/ocr`).then(data => data.status),
};

/**
 * 二进制上传（POST + 进度回调）。
 * fetch 标准不支持上传进度事件（只有下载流），进度条场景需用 XHR 的 upload.onprogress。
 */
function uploadWithProgress(
  path: string,
  payload: Blob,
  headers: Record<string, string>,
  onProgress?: (percent: number) => void
): Promise<{ status: number; data: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', apiUrl(path));
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
        }
      };
    }
    xhr.onload = () => {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* 非 JSON 响应忽略 */
      }
      resolve({ status: xhr.status, data });
    };
    xhr.onerror = () => reject(new Error('network'));
    xhr.onabort = () => reject(new Error('aborted'));
    xhr.send(payload);
  });
}

/**
 * 通用 JSON 请求的超时。
 *
 * 这里原先**没有任何超时**：一条请求只要不返回，Promise 就永远 pending，
 * 界面永远停在「正在加载内容…」（首页各卡片、课程原文件预览就是这么卡死的），
 * 而且会把连接一直占住。线上实测确有请求挂 30～50 秒不返回的情况。
 *
 * 20 秒后中止并抛「请求超时」，让调用方的错误兜底生效。
 * 确实可能长时间不返回的接口（大模型推理等）显式传 `timeoutMs: 0` 关掉。
 */
const DEFAULT_TIMEOUT_MS = 20_000;

async function request<T>(path: string, options: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal: externalSignal, ...init } = options;
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  // 调用方自带 signal（可取消的下载/预览等）就由它负责，不再叠加计时器
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;
  let signal = externalSignal ?? undefined;
  if (!signal && timeoutMs > 0) {
    const controller = new AbortController();
    signal = controller.signal;
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  let res: Response;
  try {
    res = await fetch(apiUrl(path), { ...init, headers, ...(signal ? { signal } : {}) });
  } catch {
    throw new Error(
      timedOut
        ? '请求超时，请稍后重试'
        : import.meta.env.DEV
          ? '无法连接后端 API，请确认 iwiki-api 已在 localhost:3001 运行'
          : '无法连接后端 API'
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // 会话 token 会过期也可被吊销，所以「本地还存着 token」不等于「登录有效」。
    // 带凭证的业务请求拿到 401 → 通知登录态失效，清掉本地凭证，让路由守卫送去重登；
    // /auth/* 自身（登录换 token、退出、me）不触发，避免登录失败也把界面搞乱。
    if (res.status === 401 && token && !path.startsWith('/auth/')) {
      notifySessionExpired();
    }
    throw new ApiError(
      (data as { error?: string }).error ?? `请求失败 (${res.status})`,
      res.status
    );
  }
  return data as T;
}

export type WikiConflictItem = {
  startLine: number;
  endLine: number;
  oursContent: string[];
  theirsContent: string[];
};

export type TrashedPage = {
  id: string;
  title: string;
  spaceId: string;
  spaceName: string;
  deletedAt: string;
  parentId: string | null;
  canRestore: boolean;
};

export type TeamRole = 'owner' | 'admin' | 'member';

export type OnboardingSettings = {
  onboardingCompleted: boolean;
  onboardingStep: number;
};
/** open=免审批直接加入；approval=需管理员审批；closed=仅管理员添加 */
export type TeamJoinMode = 'open' | 'approval' | 'closed';
export type WikiTeam = {
  id: string; name: string; description: string; myRole?: TeamRole;
  memberCount: number; spaceCount: number;
  /** 加入模式 */
  joinMode?: TeamJoinMode;
  /** 管理端：待审批入组申请数 */
  pendingCount?: number;
};
/** 可自助加入的用户组（发现列表） */
export type JoinableTeam = {
  id: string; name: string; description: string;
  joinMode: TeamJoinMode; memberCount: number;
  requestStatus: 'pending' | null;
};
export type TeamMember = {
  id: string; name: string; email?: string; avatarUrl?: string;
  role: TeamRole; joinedAt: string;
};
/** 入组申请 */
export type TeamJoinRequest = {
  id: string; teamId: string; teamName?: string;
  userId: string; userName?: string; userEmail?: string; userAvatarUrl?: string;
  message: string; status: 'pending' | 'approved' | 'rejected';
  createdAt: string; decidedAt?: string | null; decidedBy?: string | null;
};
/** 邀请码 */
export type TeamInvite = {
  code: string; teamId: string; teamName?: string;
  role: TeamRole; createdBy: string; createdByName?: string; createdAt: string;
  expiresAt?: string | null; maxUses?: number | null; usedCount: number;
  revoked: boolean; expired?: boolean;
};
/** 邀请码预览 */
export type TeamInvitePreview = {
  code: string; teamId: string; teamName?: string;
  role: TeamRole; roleLabel: string; expired: boolean; alreadyMember: boolean;
};

/** 一次「文档收集」：发起时自动建一个收集空间，提交的文档都落在里面 */
export type AssignmentCollection = {
  id: string;
  /** 发起收集时所在的空间 */
  spaceId: string;
  title: string;
  description: string;
  dueAt: string | null;
  pastDue: boolean;
  createdBy?: string;
  creatorName: string;
  createdAt: string;
  templatePageId?: string | null;
  templateTitle?: string | null;
  /** 自动创建的收集空间（老数据可能为空，此时提交仍在发起空间） */
  collectionSpaceId: string | null;
  collectionSpaceName: string | null;
  /** 已提交份数 / 应提交人数（进度条用） */
  submissionCount?: number;
  audience?: number;
  /** 当前用户视角：我的提交 / 我在这个收集里的身份 */
  myPageId?: string | null;
  mySubmittedAt?: string | null;
  myRole?: 'teacher' | 'reviewer';
  canManage?: boolean;
};

/** 收集催交提醒记录（定时提醒到点后 status 变 sent） */
export type AssignmentReminder = {
  id: string;
  /** 提醒时间（epoch ms） */
  remindAt: number;
  channels: { inApp: boolean; email: boolean };
  status: 'pending' | 'sent' | 'canceled';
  sentAt: number | null;
  sentCount: number;
  lastError: string | null;
};

async function wikiCollabFetch<T>(path: string, options: RequestInit = {}): Promise<{
  ok: boolean;
  status: number;
  body: T;
}> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(apiUrl(path), { ...options, headers });
  const body = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, body };
}

export type LoginProfile = {
  userId: string | number;
  name: string;
  email?: string;
  avatarUrl?: string;
  intro?: string;
  identity?: string;
  identityKind?: string;
  ssoSub?: string;
  sseSub?: string;
  username?: string;
  studentId?: string;
  roles?: string[];
};

export type LoginUser = {
  id: string;
  name: string;
  email?: string;
  avatarUrl?: string;
  oauthId?: string;
  ssoSub?: string;
  isPlatformAdmin?: boolean;
  onboardingCompleted?: boolean;
  onboardingStep?: number;
  organizationId?: string;
  organization?: OrganizationSummary | null;
  organizations?: OrganizationSummary[];
};

/** OIDC 与本地备用登录共用的登录结果 */
export type LoginResponse = {
  token?: string;
  /** 用户属于多个组织时：先不签发会话，等用户选择组织 */
  requiresOrgSelection?: boolean;
  /** 新用户尚未加入任何组织：需先申请并等待审批 */
  requiresOrganizationJoin?: boolean;
  pendingToken?: string;
  organizations?: OrganizationSummary[];
  user?: LoginUser;
  profile: LoginProfile;
};

export const api = {
  listHackathonProjects(manage = false) {
    return request<{ projects: HackathonRecord[]; canManage: boolean }>(`/hackathon/projects${manage ? '?manage=1' : ''}`);
  },
  getHackathonProject(slug: string) {
    return request<HackathonRecord>(`/hackathon/projects/${encodeURIComponent(slug)}`);
  },
  getHackathonAccess() {
    return request<{ canManage: boolean }>('/hackathon/access');
  },
  createHackathonProject(input: HackathonInput) {
    return request<HackathonRecord>('/hackathon/projects', { method: 'POST', body: JSON.stringify(input) });
  },
  updateHackathonProject(slug: string, input: HackathonInput & { expectedVersion: number }) {
    return request<HackathonRecord>(`/hackathon/projects/${encodeURIComponent(slug)}`, { method: 'PUT', body: JSON.stringify(input) });
  },
  ...courseApi,
  // Compatibility with the already published T1 injection contract.
  listTeachers: courseApi.listCourseTeachers,
  createTeacher: courseApi.createCourseTeacher,
  precheckResource: courseApi.precheckCourseResource,
  registerResource: courseApi.registerCourseResource,
  updateResource: courseApi.updateCourseResource,
  reportResource: courseApi.reportCourseResource,
  syncCourse: courseApi.retryCourseSync,
  /** 邮箱+密码登录（后端到 UniSSO 校验，UniSSO 不可用时降级本地备用密码） */
  login(email: string, password: string) {
    return request<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  /** 静默 SSO：浏览器自动带父域 sse_sso Cookie，成功返回与密码登录相同结构 */
  trySso() {
    return request<LoginResponse>('/auth/sso/try', { method: 'POST' });
  },

  getLocalPasswordStatus() {
    return request<{ enabled: boolean }>('/auth/local/password');
  },

  setLocalPassword(password: string) {
    return request<{ ok: boolean; enabled: boolean; updatedAt: string }>('/auth/local/password', {
      method: 'PUT',
      body: JSON.stringify({ password }),
    });
  },

  getMe() {
    return request<{
      user: {
        id: string;
        name: string;
        email?: string;
        avatarUrl?: string;
        oauthId?: string;
        ssoSub?: string;
        isPlatformAdmin?: boolean;
        onboardingCompleted?: boolean;
        onboardingStep?: number;
        organizationId?: string;
        organization?: OrganizationSummary | null;
        organizations?: OrganizationSummary[];
      };
      organization?: {
        activeOrganizationId?: string;
        organizations: OrganizationSummary[];
      };
    }>('/auth/me');
  },

  /** 我加入的组织 */
  getMyOrganizations() {
    return request<{ organizations: OrganizationSummary[]; activeOrganizationId?: string }>(
      '/auth/orgs'
    );
  },

  /** 多组织登录：选择要进入的组织，换取正式会话 */
  selectOrganization(pendingToken: string, organizationId: string) {
    return request<{
      token: string;
      user: {
        id: string;
        name: string;
        email?: string;
        avatarUrl?: string;
        oauthId?: string;
        isPlatformAdmin?: boolean;
        onboardingCompleted?: boolean;
        onboardingStep?: number;
        organizationId?: string;
        organization?: OrganizationSummary | null;
        organizations?: OrganizationSummary[];
      };
      organization?: OrganizationSummary;
      organizations: OrganizationSummary[];
    }>('/auth/org/select', {
      method: 'POST',
      body: JSON.stringify({ pendingToken, organizationId }),
    });
  },

  /** 切换当前会话进入的组织（只影响这台设备） */
  switchOrganization(organizationId: string) {
    return request<{
      ok: boolean;
      user: {
        id: string;
        name: string;
        email?: string;
        avatarUrl?: string;
        oauthId?: string;
        isPlatformAdmin?: boolean;
        onboardingCompleted?: boolean;
        onboardingStep?: number;
        organizationId?: string;
        organization?: OrganizationSummary | null;
        organizations?: OrganizationSummary[];
      };
      organization?: OrganizationSummary;
      organizations: OrganizationSummary[];
    }>('/auth/org/switch', {
      method: 'POST',
      body: JSON.stringify({ organizationId }),
    });
  },

  /** 全部组织（平台管理员管理页） */
  listOrganizations() {
    return request<{ organizations: (OrganizationSummary & { memberCount: number; spaceCount: number })[]; mine: OrganizationSummary[] }>(
      '/orgs?all=1'
    );
  },

  getOrganization(orgId: string) {
    return request<{
      organization: OrganizationSummary;
      membership: { orgId: string; role: OrganizationRole } | null;
      home: OrganizationHome;
      canManage: boolean;
    }>(`/orgs/${encodeURIComponent(orgId)}`);
  },

  createOrganization(input: {
    name: string;
    slug?: string;
    description?: string;
    themeColor?: string;
    createRootSpace?: boolean;
  }) {
    return request<{ organization: OrganizationSummary; rootSpaceCreated: boolean }>('/orgs', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  updateOrganization(
    orgId: string,
    input: {
      name?: string;
      description?: string;
      themeColor?: string;
      homeMode?: OrganizationHomeMode;
      homePageId?: string | null;
      rootPageId?: string | null;
      rootSpaceId?: string | null;
      createRootSpace?: boolean;
    }
  ) {
    return request<{ organization: OrganizationSummary; home: OrganizationHome }>(
      `/orgs/${encodeURIComponent(orgId)}`,
      { method: 'PUT', body: JSON.stringify(input) }
    );
  },

  deleteOrganization(orgId: string) {
    return request<{ ok: boolean }>(`/orgs/${encodeURIComponent(orgId)}`, { method: 'DELETE' });
  },

  listOrganizationMembers(orgId: string) {
    return request<{
      members: {
        id: string;
        name: string;
        email?: string;
        avatarUrl?: string;
        oauthId?: string;
        ssoSub?: string;
        role: OrganizationRole;
        joinedAt: string;
      }[];
    }>(`/orgs/${encodeURIComponent(orgId)}/members`);
  },

  addOrganizationMember(orgId: string, userId: string, role: OrganizationRole = 'member') {
    return request<{ ok: boolean; added: number }>(
      `/orgs/${encodeURIComponent(orgId)}/members`,
      { method: 'POST', body: JSON.stringify({ userId, role }) }
    );
  },

  setOrganizationMemberRole(orgId: string, userId: string, role: OrganizationRole) {
    return request<{ ok: boolean }>(
      `/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
      { method: 'PUT', body: JSON.stringify({ role }) }
    );
  },

  removeOrganizationMember(orgId: string, userId: string) {
    return request<{ ok: boolean }>(
      `/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' }
    );
  },

  /** 可搜索、可申请加入的组织（未归属用户也能访问） */
  searchJoinableOrganizations(query = '') {
    return request<{ organizations: JoinableOrganization[] }>(
      `/orgs/joinable?q=${encodeURIComponent(query)}`
    );
  },

  applyToOrganization(orgId: string, message = '') {
    return request<{ request: OrganizationJoinRequest }>(
      `/orgs/${encodeURIComponent(orgId)}/join-requests`,
      { method: 'POST', body: JSON.stringify({ message }) }
    );
  },

  getMyJoinRequests() {
    return request<{ requests: OrganizationJoinRequest[] }>('/orgs/join-requests/mine');
  },

  cancelJoinRequest(requestId: string) {
    return request<{ ok: boolean }>(
      `/orgs/join-requests/${encodeURIComponent(requestId)}/cancel`,
      { method: 'POST' }
    );
  },

  listOrganizationJoinRequests(orgId: string, status: OrganizationJoinStatus = 'pending') {
    return request<{ requests: OrganizationJoinRequestForAdmin[] }>(
      `/orgs/${encodeURIComponent(orgId)}/join-requests?status=${status}`
    );
  },

  approveOrganizationJoinRequest(orgId: string, requestId: string) {
    return request<{ request: OrganizationJoinRequest }>(
      `/orgs/${encodeURIComponent(orgId)}/join-requests/${encodeURIComponent(requestId)}/approve`,
      { method: 'POST' }
    );
  },

  rejectOrganizationJoinRequest(orgId: string, requestId: string) {
    return request<{ request: OrganizationJoinRequest }>(
      `/orgs/${encodeURIComponent(orgId)}/join-requests/${encodeURIComponent(requestId)}/reject`,
      { method: 'POST' }
    );
  },

  /** 退出登录：吊销服务端会话（会话是有状态的，只清本地等于还挂在别人设备上） */
  logout() {
    return request<{ ok: boolean }>('/auth/logout', { method: 'POST' });
  },

  /** 本人当前仍有效的登录会话（设备）列表 */
  getSessions() {
    return request<{
      sessions: {
        id: string;
        createdAt: string;
        lastUsedAt: string | null;
        expiresAt: string;
        userAgent: string;
        ip: string;
      }[];
    }>('/auth/sessions');
  },

  /** 下线某台设备 */
  revokeSession(sessionId: string) {
    return request<{ ok: boolean }>(`/auth/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
  },

  /** 全端下线（怀疑凭证泄露时用） */
  logoutAll() {
    return request<{ ok: boolean; revoked: number }>('/auth/logout-all', { method: 'POST' });
  },

  getMeSettings() {
    return request<{ settings: OnboardingSettings }>('/auth/me/settings');
  },

  updateMeSettings(patch: Partial<OnboardingSettings>) {
    return request<{ settings: OnboardingSettings }>('/auth/me/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  },

  listUsers() {
    return request<{ users: { id: string; name: string }[] }>('/auth/users');
  },

  searchUsers(q: string, scope: 'all' | 'teams' = 'all') {
    return request<{ users: { id: string; name: string; avatarUrl?: string }[] }>(
      `/auth/users/search?q=${encodeURIComponent(q)}&scope=${scope}`
    );
  },

  bootstrap() {
    return request<{
      user: import('@/stores/wiki').WikiUser;
      spaces: import('@/stores/wiki').WikiSpace[];
      pages: import('@/stores/wiki').WikiPage[];
      grantedPageIds: string[];
      pendingRequestPageIds?: string[];
      /** 我所在的用户组 id */
      myTeamIds?: string[];
    }>('/bootstrap');
  },

  getPage(pageId: string) {
    return request<{ page: import('@/stores/wiki').WikiPage; space: import('@/stores/wiki').WikiSpace }>(
      `/pages/${pageId}`
    );
  },

  getPagesContent(ids: string[]) {
    return request<{ pages: { id: string; content: string; updatedAt: string }[] }>(
      '/pages/batch-content',
      { method: 'POST', body: JSON.stringify({ ids }) }
    );
  },

  /** 文档选择器搜索（服务端过滤，避免前端拉全站目录） */
  searchPickerPages(params?: { q?: string; spaceId?: string; limit?: number }) {
    const qs = new URLSearchParams();
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    if (params?.spaceId) qs.set('spaceId', params.spaceId);
    if (params?.limit != null) qs.set('limit', String(params.limit));
    const s = qs.toString();
    return request<{
      pages: { id: string; spaceId: string; title: string; updatedAt: string; spaceName: string }[];
    }>(`/pages/picker${s ? `?${s}` : ''}`);
  },

  /** 文档面包屑路径（根 → 当前），避免整树加载 */
  getPagePath(pageId: string) {
    return request<{
      space: import('@/stores/wiki').WikiSpace | null;
      ancestors: { id: string; title: string; spaceId: string }[];
      spaceAncestors?: import('@/stores/wiki').WikiSpace[];
    }>(`/pages/${encodeURIComponent(pageId)}/path`);
  },

  /** 出链（FM 规范 §6）：wikilink 渲染预解析的数据源 */
  getPageLinks(pageId: string) {
    return request<{ links: import('./wikilink-render').PageLinkItem[] }>(
      `/pages/${encodeURIComponent(pageId)}/links`
    );
  },

  /** 反向链接（按查看者权限过滤） */
  getPageBacklinks(pageId: string) {
    return request<{
      backlinks: {
        pageId: string;
        title: string;
        spaceId: string;
        spaceName: string;
        rawText: string;
        displayText: string | null;
        heading: string | null;
        updatedAt: string;
      }[];
    }>(`/pages/${encodeURIComponent(pageId)}/backlinks`);
  },

  getPageHistory(pageId: string, limit = 50) {
    return request<{
      currentRevNo: number;
      currentContent: string;
      /** content-and-config：该页版本同时快照了结构化配置，回滚会一起还原 */
      scope: 'markdown-content' | 'content-and-config';
      rollbackUnavailableReason: string | null;
      revisions: {
        revNo: number;
        editorId: string;
        editor: string;
        createdAt: string;
        isSnapshot: boolean;
        /** 该版本是否带结构化配置快照 */
        hasConfig?: boolean;
      }[];
    }>(`/pages/${encodeURIComponent(pageId)}/history?limit=${encodeURIComponent(String(limit))}`);
  },

  /** 读取历史版本完整正文（预览 / diff 用） */
  getRevisionContent(pageId: string, revNo: number) {
    return request<{ revNo: number; content: string }>(
      `/pages/${encodeURIComponent(pageId)}/history/${encodeURIComponent(String(revNo))}/content`
    );
  },

  /** 回滚到指定版本（服务端以追加新版本方式落库，历史不丢失） */
  rollbackPage(pageId: string, revNo: number, expectedRevNo: number) {
    return request<{ ok: boolean; newRevNo: number; page: import('@/stores/wiki').WikiPage }>(`/pages/${encodeURIComponent(pageId)}/rollback`, {
      method: 'POST',
      body: JSON.stringify({ revNo, expectedRevNo }),
    });
  },

  getPageMeta(pageId: string) {
    return request<{
      page: {
        id: string;
        spaceId: string;
        title: string;
        updatedAt: string;
        visibility: import('@/stores/wiki').PageVisibility;
        allowAllEdit?: boolean;
        collabMode?: 'normal' | 'collab';
        pageType?: import('@/stores/wiki').PageType;
        pageConfig?: Record<string, unknown>;
        viewCount?: number;
        editorId?: string;
        editor?: string;
        editors?: { id: string; name: string }[];
        editorUserIds?: string[];
        allowedUserIds?: string[];
        allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
      };
    }>(`/pages/${pageId}/meta`);
  },

  recordView(pageId: string) {
    return request<{ ok: boolean; viewCount: number }>(`/pages/${pageId}/view`, { method: 'POST' });
  },

  getPageReaders(pageId: string) {
    return request<{ readers: { userId: string; name: string; avatarUrl?: string; readAt: string }[] }>(
      `/pages/${pageId}/readers`
    );
  },

  searchPages(
    q: string,
    filters?: { spaceId?: string; authorId?: string; from?: string; to?: string; pageType?: string }
  ) {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (filters?.spaceId) params.set('spaceId', filters.spaceId);
    if (filters?.authorId) params.set('authorId', filters.authorId);
    if (filters?.from) params.set('from', filters.from);
    if (filters?.to) params.set('to', filters.to);
    if (filters?.pageType) params.set('pageType', filters.pageType);
    const qs = params.toString();
    return request<{
      pages: import('@/stores/wiki').WikiPage[];
      authors: { id: string; name: string }[];
    }>(`/pages/search${qs ? `?${qs}` : ''}`);
  },

  /** 当前用户创建的全部可见文档，不依赖目录懒加载 */
  getMyDocuments() {
    return request<{ pages: import('@/stores/wiki').WikiPage[] }>('/pages/mine');
  },

  getHotPages() {
    return request<{ pages: import('@/stores/wiki').WikiPage[] }>('/pages/hot');
  },

  getRecentRead() {
    return request<{
      records: {
        record: { pageId: string; spaceId: string; readAt: string };
        page: import('@/stores/wiki').WikiPage;
        space: import('@/stores/wiki').WikiSpace;
      }[];
    }>('/pages/recent');
  },

  /** 我的收藏文档（置顶优先，服务端已按权限过滤） */
  getFavorites() {
    return request<{
      favorites: {
        record: {
          pageId: string;
          spaceId: string;
          pinned: boolean;
          favoritedAt: string;
          pinnedAt: string | null;
        };
        page: import('@/stores/wiki').WikiPage;
        space: import('@/stores/wiki').WikiSpace;
      }[];
    }>('/pages/favorites');
  },

  addFavorite(pageId: string, pinned = false) {
    return request<{
      ok: boolean;
      favorite: {
        pageId: string;
        spaceId: string;
        pinned: boolean;
        favoritedAt: string;
        pinnedAt: string | null;
      };
    }>(`/pages/${encodeURIComponent(pageId)}/favorite`, {
      method: 'POST',
      body: JSON.stringify({ pinned }),
    });
  },

  setFavoritePinned(pageId: string, pinned: boolean) {
    return request<{
      ok: boolean;
      favorite: {
        pageId: string;
        spaceId: string;
        pinned: boolean;
        pinnedAt: string | null;
      };
    }>(
      `/pages/${encodeURIComponent(pageId)}/favorite`,
      { method: 'PATCH', body: JSON.stringify({ pinned }) }
    );
  },

  removeFavorite(pageId: string) {
    return request<{ ok: boolean }>(`/pages/${encodeURIComponent(pageId)}/favorite`, {
      method: 'DELETE',
    });
  },

  /** 知识库文档列表（含子空间文档）：排序 / 筛选 / 搜索，仅元数据 */
  listSpaceDocuments(
    spaceId: string,
    params?: {
      sort?: import('@/types/document-list').SpaceDocumentSort;
      published?: import('@/types/document-list').SpaceDocumentPublished;
      favorited?: import('@/types/document-list').SpaceDocumentFavorited;
      q?: string;
      limit?: number;
      offset?: number;
    }
  ) {
    const qs = new URLSearchParams();
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.published) qs.set('published', params.published);
    if (params?.favorited) qs.set('favorited', params.favorited);
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    const s = qs.toString();
    return request<import('@/types/document-list').SpaceDocumentPage>(
      `/spaces/${encodeURIComponent(spaceId)}/documents${s ? `?${s}` : ''}`
    );
  },

  /** 空间配额（含本级与子空间用量、祖先配额） */
  getSpaceQuota(spaceId: string) {
    return request<import('@/types/space-quota').SpaceQuotaInfo>(
      `/spaces/${encodeURIComponent(spaceId)}/quota`
    );
  },

  /** 设置空间配额；maxPages / maxBytes 传 null 表示该项不限 */
  setSpaceQuota(spaceId: string, body: { maxPages: number | null; maxBytes: number | null }) {
    return request<import('@/types/space-quota').SpaceQuotaInfo>(
      `/spaces/${encodeURIComponent(spaceId)}/quota`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  },

  /** 取消空间配额（回到不限） */
  clearSpaceQuota(spaceId: string) {
    return request<import('@/types/space-quota').SpaceQuotaInfo>(
      `/spaces/${encodeURIComponent(spaceId)}/quota`,
      { method: 'DELETE' }
    );
  },

  /* ---------- 文档评论与行内批注 ---------- */

  /** 评论 + 可见批注（发布者批注全员可见，他人批注仅自己可见） */
  getPageComments(pageId: string) {
    return request<import('@/types/comment').PageCommentsResponse>(
      `/pages/${encodeURIComponent(pageId)}/comments`
    );
  },

  getPageAnnotations(pageId: string) {
    return request<import('@/types/comment').PageAnnotationsResponse>(
      `/pages/${encodeURIComponent(pageId)}/annotations`
    );
  },

  /** 评论/批注上限（作者或平台管理员） */
  getPageCommentLimits(pageId: string) {
    return request<import('@/types/comment').PageCommentLimitsResponse>(
      `/pages/${encodeURIComponent(pageId)}/comment-limits`
    );
  },

  setPageCommentLimits(
    pageId: string,
    body: { maxComments: number; maxAnnotations: number }
  ) {
    return request<import('@/types/comment').PageCommentLimitsResponse>(
      `/pages/${encodeURIComponent(pageId)}/comment-limits`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  },

  getQaQuestions(options?: { q?: string; status?: 'all'|'open'|'answered'; limit?: number; offset?: number; theme?: string; group?: string; scene?: string }) {
    const query=options ? '?'+new URLSearchParams(Object.entries(options).map(([key,value])=>[key,String(value)])).toString() : '';
    return request<{ questions: QaQuestion[]; total?: number; limit: number; offset?: number; directory?: QaDirectory; guides?: QaGuide[]; search?: {mode:'keyword'|'hybrid';degraded:boolean} }>((options?.q?.trim() ? '/qa/search' : '/qa/questions')+query);
  },
  getTopicDiscussions(topic: string) { return request<{ comments: TopicComment[] }>(`/topics/${encodeURIComponent(topic)}/discussions`); },
  getResearchModule(module: ResearchModuleId) { return request<ResearchModuleResponse>(`/topics/research/modules/${encodeURIComponent(module)}`); },
  createTopicDiscussion(topic: string, input: TopicCommentInput) { return request<{ comment: TopicComment }>(`/topics/${encodeURIComponent(topic)}/discussions`, { method: 'POST', body: JSON.stringify(input) }); },
  resolveTopicDiscussion(topic: string, id: string, resolved: boolean) { return request<{ comment: TopicComment }>(`/topics/${encodeURIComponent(topic)}/discussions/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ resolved }) }); },
  createPageComment(pageId: string, content: string, parentId?: string | null, commentType: CommentType = 'comment') {
    return request<{ comment: import('@/types/comment').PageComment }>(
      `/pages/${encodeURIComponent(pageId)}/comments`,
      { method: 'POST', body: JSON.stringify({ content, parentId: parentId ?? null, commentType }) }
    );
  },

  updatePageComment(commentId: string, content: string) {
    return request<{ comment: import('@/types/comment').PageComment }>(
      `/comments/${encodeURIComponent(commentId)}`,
      { method: 'PUT', body: JSON.stringify({ content }) }
    );
  },

  deletePageComment(commentId: string) {
    return request<{ ok: boolean }>(`/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
    });
  },

  createPageAnnotation(
    pageId: string,
    body: {
      quote: string;
      prefix?: string;
      suffix?: string;
      startOffset?: number;
      endOffset?: number;
      body: string;
      commentId?: string | null;
      /** 评论锚点（协同文档存 Yjs 相对位置编码 JSON） */
      anchorJson?: string;
    }
  ) {
    return request<{ annotation: import('@/types/comment').PageAnnotation }>(
      `/pages/${encodeURIComponent(pageId)}/annotations`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },

  updatePageAnnotation(annotationId: string, body: string) {
    return request<{ annotation: import('@/types/comment').PageAnnotation }>(
      `/annotations/${encodeURIComponent(annotationId)}`,
      { method: 'PUT', body: JSON.stringify({ body }) }
    );
  },

  deletePageAnnotation(annotationId: string) {
    return request<{ ok: boolean }>(`/annotations/${encodeURIComponent(annotationId)}`, {
      method: 'DELETE',
    });
  },

  /** 操作审计日志（平台管理员）：支持按操作人 / 动作 / 关键词 / 时间范围筛选 */
  getAuditLogs(params?: {
    userId?: string;
    action?: string;
    q?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  }) {
    const qs = new URLSearchParams();
    if (params?.userId) qs.set('userId', params.userId);
    if (params?.action) qs.set('action', params.action);
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
    const s = qs.toString();
    return request<{
      logs: import('@/types/audit').AuditLog[];
      total: number;
      page: number;
      pageSize: number;
      actions: import('@/types/audit').AuditActionOption[];
      users: import('@/types/audit').AuditUserOption[];
    }>(`/admin/audit-logs${s ? `?${s}` : ''}`);
  },

  listTeams() {
    return request<{ teams: WikiTeam[] }>('/teams');
  },

  createTeam(body: { name: string; description?: string }) {
    return request<{ team: WikiTeam }>('/teams', { method: 'POST', body: JSON.stringify(body) });
  },

  getTeam(teamId: string) {
    return request<{ team: WikiTeam }>(`/teams/${encodeURIComponent(teamId)}`);
  },

  updateTeam(teamId: string, body: { name?: string; description?: string; joinMode?: TeamJoinMode }) {
    return request<{ team: WikiTeam }>(`/teams/${encodeURIComponent(teamId)}`, { method: 'PUT', body: JSON.stringify(body) });
  },

  deleteTeam(teamId: string) {
    return request<{ ok: boolean }>(`/teams/${encodeURIComponent(teamId)}`, { method: 'DELETE' });
  },

  listTeamMembers(teamId: string) {
    return request<{ members: TeamMember[] }>(`/teams/${encodeURIComponent(teamId)}/members`);
  },

  addTeamMembers(teamId: string, userIds: string[], role: TeamRole = 'member') {
    return request<{ ok: boolean; added: number }>(`/teams/${encodeURIComponent(teamId)}/members`, {
      method: 'POST', body: JSON.stringify({ userIds, role }),
    });
  },

  updateTeamMember(teamId: string, userId: string, role: TeamRole) {
    return request<{ ok: boolean }>(`/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`, {
      method: 'PUT', body: JSON.stringify({ role }),
    });
  },

  removeTeamMember(teamId: string, userId: string) {
    return request<{ ok: boolean }>(`/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' });
  },

  // ---- 团队加入机制 ----

  /** 可自助加入的用户组 */
  discoverTeams(q = '') {
    const qs = q ? `?q=${encodeURIComponent(q)}` : '';
    return request<{ teams: JoinableTeam[] }>(`/teams/discover${qs}`);
  },

  /** 我所在的用户组 id（轻量，入组/退组后即时刷新） */
  getMyTeamIds() {
    return request<{ teamIds: string[] }>(`/teams/me/ids`);
  },

  /** 我发起的入组申请 */
  listMyTeamJoinRequests() {
    return request<{ requests: TeamJoinRequest[] }>(`/teams/me/join-requests`);
  },

  /** 自助加入：open 直接入组，approval 生成待审批申请 */
  joinTeam(teamId: string, message = '') {
    return request<{ status: 'joined' | 'pending'; teamId: string; joinMode: TeamJoinMode; request?: TeamJoinRequest }>(
      `/teams/${encodeURIComponent(teamId)}/join`,
      { method: 'POST', body: JSON.stringify({ message }) }
    );
  },

  /** 管理端：入组申请列表（默认仅待审批） */
  listTeamJoinRequests(teamId: string, status: 'pending' | 'all' = 'pending') {
    return request<{ requests: TeamJoinRequest[] }>(
      `/teams/${encodeURIComponent(teamId)}/join-requests?status=${status}`
    );
  },

  decideTeamJoinRequest(teamId: string, requestId: string, action: 'approve' | 'reject') {
    return request<{ request: TeamJoinRequest }>(
      `/teams/${encodeURIComponent(teamId)}/join-requests/${encodeURIComponent(requestId)}/${action}`,
      { method: 'POST' }
    );
  },

  listTeamInvites(teamId: string) {
    return request<{ invites: TeamInvite[] }>(`/teams/${encodeURIComponent(teamId)}/invites`);
  },

  createTeamInvite(teamId: string, body: { role?: TeamRole; expiresInDays?: number | null; maxUses?: number | null }) {
    return request<{ invite: TeamInvite }>(`/teams/${encodeURIComponent(teamId)}/invites`, {
      method: 'POST', body: JSON.stringify(body),
    });
  },

  revokeTeamInvite(teamId: string, code: string) {
    return request<{ ok: boolean }>(
      `/teams/${encodeURIComponent(teamId)}/invites/${encodeURIComponent(code)}`,
      { method: 'DELETE' }
    );
  },

  /** 邀请码预览（登录后） */
  getTeamInvite(code: string) {
    return request<{ invite: TeamInvitePreview }>(`/teams/invites/${encodeURIComponent(code)}`);
  },

  /** 接受邀请码加入 */
  acceptTeamInvite(code: string) {
    return request<{ outcome: 'joined' | 'already-member'; teamId: string; teamName: string }>(
      `/teams/invites/${encodeURIComponent(code)}/accept`,
      { method: 'POST' }
    );
  },

  /** 团队空间列表 */
  listTeamSpaces(teamId: string) {
    return request<{ spaces: import('@/stores/wiki').WikiSpace[] }>(
      `/teams/${encodeURIComponent(teamId)}/spaces`
    );
  },

  getTeamTemplates(teamId: string) {
    return request<{
      templates: import('@/stores/wiki').DocumentTemplate[];
      canManage: boolean;
    }>(`/teams/${encodeURIComponent(teamId)}/templates`);
  },

  createTeamTemplate(
    teamId: string,
    body: { name: string; description?: string; content?: string; editorMode?: 'rich' | 'markdown' | 'block' }
  ) {
    return request<{ template: import('@/stores/wiki').DocumentTemplate }>(
      `/teams/${encodeURIComponent(teamId)}/templates`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },

  updateTeamTemplate(
    teamId: string,
    templateId: string,
    body: { name?: string; description?: string; content?: string; editorMode?: 'rich' | 'markdown' | 'block' }
  ) {
    return request<{ template: import('@/stores/wiki').DocumentTemplate }>(
      `/teams/${encodeURIComponent(teamId)}/templates/${encodeURIComponent(templateId)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  },

  deleteTeamTemplate(teamId: string, templateId: string) {
    return request<{ ok: boolean }>(
      `/teams/${encodeURIComponent(teamId)}/templates/${encodeURIComponent(templateId)}`,
      { method: 'DELETE' }
    );
  },

  createSpace(body: {
    name: string;
    description?: string;
    visibility?: string;
    allowedUserIds?: string[];
    allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
    teamId?: string;
    parentId?: string | null;
    isRoot?: boolean;
    memberAccess?: 'viewer' | 'editor';
  }) {
    return request<{ space: import('@/stores/wiki').WikiSpace }>('/spaces', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getSpaceCatalog(
    spaceId: string,
    opts?: { limit?: number; offset?: number; parentPageId?: string | null }
  ) {
    const q = new URLSearchParams();
    if (opts?.limit != null) q.set('limit', String(opts.limit));
    if (opts?.offset != null) q.set('offset', String(opts.offset));
    if (opts?.parentPageId) q.set('parentPageId', opts.parentPageId);
    const qs = q.toString();
    return request<{
      space: import('@/stores/wiki').WikiSpace;
      childSpaces: import('@/stores/wiki').WikiSpace[];
      pages: import('@/stores/wiki').WikiPage[];
      parentPageId: string | null;
      total: number;
      limit: number;
      offset: number;
      hasMore: boolean;
    }>(`/spaces/${encodeURIComponent(spaceId)}/catalog${qs ? `?${qs}` : ''}`);
  },

  getSpaceTree(spaceId: string) {
    return request<{
      space: import('@/stores/wiki').WikiSpace;
      childSpaces: (import('@/stores/wiki').WikiSpace & { kind: 'space' })[];
      pages: (import('@/stores/wiki').WikiPage & { kind: 'page' })[];
    }>(`/spaces/${encodeURIComponent(spaceId)}/tree`);
  },

  updateSpace(
    spaceId: string,
    data: { name?: string; description?: string; visibility?: string; allowedUserIds?: string[]; allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[]; isRoot?: boolean; memberAccess?: 'viewer' | 'editor'; openEdit?: boolean }
  ) {
    return request<{ space: import('@/stores/wiki').WikiSpace }>(
      `/spaces/${encodeURIComponent(spaceId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(data),
      }
    );
  },

  deleteSpace(spaceId: string) {
    return request<{ ok: boolean; deletedSpaces?: number; deletedPages?: number }>(`/spaces/${encodeURIComponent(spaceId)}`, {
      method: 'DELETE',
    });
  },

  /** 迁移成根空间：空间脱离父级，成为独立根知识库（子树随迁） */
  makeSpaceRoot(spaceId: string) {
    return request<{ space: import('@/stores/wiki').WikiSpace; detachedFrom?: string | null }>(
      `/spaces/${encodeURIComponent(spaceId)}/make-root`,
      { method: 'POST', body: JSON.stringify({}) }
    );
  },

  /** 迁移至空间：整棵子树（子空间+文档）移动到目标空间之下；targetSpaceId 为空表示提为顶级 */
  moveSpace(spaceId: string, targetSpaceId: string | null) {
    return request<{ space: import('@/stores/wiki').WikiSpace; wasRoot?: boolean }>(
      `/spaces/${encodeURIComponent(spaceId)}/move`,
      { method: 'POST', body: JSON.stringify({ targetSpaceId }) }
    );
  },

  createPage(body: {
    spaceId: string;
    title: string;
    parentId?: string | null;
    visibility?: string;
    allowAllEdit?: boolean;
    allowedUserIds?: string[];
    editorUserIds?: string[];
    content?: string;
    editorMode?: 'rich' | 'markdown' | 'block';
    collabMode?: 'collab' | 'normal';
    pageType?: import('@/stores/wiki').PageType;
    pageConfig?: Record<string, unknown>;
  }) {
    return request<{ page: import('@/stores/wiki').WikiPage }>('/pages', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  /**
   * 只切换可见性/可见成员：不触发发布、不写修订、不清云草稿。
   * 阅读页「分享」下拉用它；需要连正文一起改时仍用 updatePage。
   */
  updatePageVisibility(
    pageId: string,
    visibility: 'public' | 'private' | 'restricted',
    allowAllEdit?: boolean
  ) {
    return request<{ page: import('@/stores/wiki').WikiPage }>(
      `/pages/${encodeURIComponent(pageId)}/visibility`,
      { method: 'PUT', body: JSON.stringify({ visibility, allowAllEdit }) }
    );
  },

  /** 手动重建某篇文档的 RAG 向量索引（阅读页「更新检索」按钮；需编辑权限） */
  reindexPageRag(pageId: string) {
    return request<{
      queued: boolean;
      queue: { active: number; queued: number; concurrency: number; indexed: number; failed: number };
    }>(`/pages/${encodeURIComponent(pageId)}/reindex`, { method: 'POST' });
  },

  /* ---- 文档收集（教学场景） ---- */

  listAssignmentCollections(spaceId: string) {
    return request<{ collections: AssignmentCollection[] }>(
      `/assignments/spaces/${encodeURIComponent(spaceId)}/collections`
    );
  },

  /** 我可发起收集的目标（我管理的用户组团队空间 + 指定为老师的空间） */
  getAssignmentManagedTargets() {
    return request<{
      targets: Array<{ teamId: string; teamName: string; spaceId: string; spaceName: string }>;
    }>('/assignments/managed-targets');
  },

  getAssignmentCollection(collectionId: string) {
    return request<{
      collection: AssignmentCollection;
      mySubmission: { pageId: string; submittedAt: string; updatedAt: string } | null;
      locked: boolean;
      submissions?: Array<{
        pageId: string;
        studentId: string;
        studentName: string;
        title: string;
        submittedAt: string;
        updatedAt: string;
      }>;
      /** 还没交的人数（进度条补集） */
      pendingCount?: number;
      /** 上次提醒时间（epoch ms） */
      lastReminderAt?: number | null;
      /** 催交提醒记录（老师/管理可见） */
      reminders?: AssignmentReminder[];
    }>(`/assignments/collections/${encodeURIComponent(collectionId)}`);
  },

  /** 催交提醒：立刻给「还没交的人」发提醒（站内信 / 邮件） */
  remindAssignmentCollection(collectionId: string, channels: { inApp: boolean; email: boolean }) {
    return request<{
      audience: number;
      pending: number;
      inApp: number;
      email: number;
      noEmail: number;
      note?: string;
    }>(`/assignments/collections/${encodeURIComponent(collectionId)}/remind`, {
      method: 'POST',
      body: JSON.stringify({ channels }),
    });
  },

  /** 定时提醒：到点自动催「还没交的人」；同一收集只保留一条待发 */
  scheduleAssignmentReminder(
    collectionId: string,
    body: { remindAt: string; channels: { inApp: boolean; email: boolean } }
  ) {
    return request<{ reminder: AssignmentReminder }>(
      `/assignments/collections/${encodeURIComponent(collectionId)}/reminders`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },

  /** 取消待发的定时提醒 */
  cancelAssignmentReminder(collectionId: string, reminderId: string) {
    return request<{ ok: boolean }>(
      `/assignments/collections/${encodeURIComponent(collectionId)}/reminders/${encodeURIComponent(reminderId)}`,
      { method: 'DELETE' }
    );
  },

  createAssignmentCollection(
    spaceId: string,
    body: { title: string; description?: string; dueAt?: string | null; templatePageId?: string | null }
  ) {
    return request<{ collection: AssignmentCollection }>(
      `/assignments/spaces/${encodeURIComponent(spaceId)}/collections`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },

  /** 删除收集：连同自动创建的收集空间与其中全部提交文档、RAG 索引一起删除 */
  deleteAssignmentCollection(collectionId: string) {
    return request<{ ok: boolean; deletedPages: number; deletedSpaces: number }>(
      `/assignments/collections/${encodeURIComponent(collectionId)}`,
      { method: 'DELETE' }
    );
  },

  submitAssignment(collectionId: string, body: { title?: string; content?: string }) {
    return request<{ pageId: string; title: string }>(
      `/assignments/collections/${encodeURIComponent(collectionId)}/submit`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },

  getAssignmentRoles(spaceId: string) {
    return request<{
      teachers: Array<{ id: string; name: string }>;
      reviewers: Array<{ id: string; name: string }>;
      myRole?: 'teacher' | 'reviewer';
      canManage: boolean;
    }>(`/assignments/spaces/${encodeURIComponent(spaceId)}/roles`);
  },

  updateAssignmentRoles(
    spaceId: string,
    body: { teachers: string[]; reviewers: string[] }
  ) {
    return request<{ ok: boolean }>(
      `/assignments/spaces/${encodeURIComponent(spaceId)}/roles`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  },

  /** 侧栏「收集」入口：跨空间列出与我相关的收集（可见空间的全部收集 + 我的提交状态） */
  getMyAssignments() {
    return request<{
      items: Array<
        AssignmentCollection & {
          spaceName: string;
          myPageId: string | null;
          mySubmittedAt: string | null;
          myRole?: 'teacher' | 'reviewer';
          canManage: boolean;
        }
      >;
    }>('/assignments/my');
  },

  /** 元数据轻量自动保存（去发布化）：标题 / 可见性 / 所有人可编辑 / pageConfig，不动正文不写版本 */
  updatePageMeta(
    pageId: string,
    body: { title?: string; visibility?: string; allowAllEdit?: boolean; pageConfig?: Record<string, unknown> }
  ) {
    return request<{ page: import('@/stores/wiki').WikiPage }>(
      `/pages/${encodeURIComponent(pageId)}/meta`,
      { method: 'PATCH', body: JSON.stringify(body) }
    );
  },

  /** 文档成员面板数据：所有者 / 可编辑 / 可查看成员（含头像） */
  getPageMembers(pageId: string) {
    return request<{
      pageId: string;
      visibility: 'public' | 'private' | 'restricted';
      allowAllEdit: boolean;
      canEdit: boolean;
      owner: { id: string; name: string; avatarUrl?: string };
      editors: { id: string; name: string }[];
      viewers: { id: string; name: string; avatarUrl?: string }[];
    }>(`/pages/${encodeURIComponent(pageId)}/members`);
  },

  updatePage(
    pageId: string,
    body: {
      title?: string;
      content?: string;
      visibility?: string;
      allowAllEdit?: boolean;
      allowedUserIds?: string[];
      editorMode?: 'rich' | 'markdown' | 'block';
    }
  ) {
    return request<{ page: import('@/stores/wiki').WikiPage }>(`/pages/${pageId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  /** 显式设置文档可编辑成员（覆盖式，允许移除；创建者与操作者始终保留） */
  setPageMembers(pageId: string, editorUserIds: string[]) {
    return request<{ page: import('@/stores/wiki').WikiPage }>(`/pages/${pageId}/members`, {
      method: 'PUT',
      body: JSON.stringify({ editorUserIds }),
    });
  },

  /** 移动文档（目录树拖拽）：改父文档 / 跨空间移动 */
  movePage(pageId: string, body: { targetSpaceId?: string | null; targetParentPageId?: string | null }) {
    return request<{ page: import('@/stores/wiki').WikiPage }>(`/pages/${pageId}/move`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  deletePage(pageId: string) {
    return request<{
      deletedId: string;
      title: string;
      spaceId: string;
      spaceName: string;
      deletedWithChildren?: boolean;
    }>(`/pages/${pageId}`, { method: 'DELETE' });
  },

  getTrashedPages() {
    return request<{ pages: TrashedPage[] }>('/pages/trash');
  },

  restorePage(pageId: string) {
    return request<{ page: import('@/stores/wiki').WikiPage; restoredIds: string[] }>(
      `/pages/${encodeURIComponent(pageId)}/restore`,
      { method: 'POST' }
    );
  },

  publishPageToSpace(
    pageId: string,
    body: {
      targetSpaceId: string;
      visibility?: import('@/stores/wiki').PageVisibility;
      allowedUserIds?: string[];
    }
  ) {
    return request<{ page: import('@/stores/wiki').WikiPage }>(
      `/pages/${pageId}/publish-to-space`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },

  getDraft(pageId: string) {
    return request<{ draft: import('@/stores/wiki').PageDraft | null }>(`/pages/${pageId}/draft`);
  },

  saveDraft(
    pageId: string,
    body: {
      title: string;
      content: string;
      visibility: string;
      allowedUserIds: string[];
      allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
      pageType?: import('@/stores/wiki').PageType;
      pageConfig?: Record<string, unknown>;
      baseRevNo?: number;
    }
  ) {
    return request<{ ok: boolean; updatedAt: string }>(`/pages/${pageId}/draft`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  deleteDraft(pageId: string) {
    return request<{ ok: boolean }>(`/pages/${pageId}/draft`, { method: 'DELETE' });
  },

  publishDraft(
    pageId: string,
    body: {
      pageType?: import('@/stores/wiki').PageType;
      pageConfig?: Record<string, unknown>;
      baseRevNo?: number;
      title: string;
      content: string;
      visibility: string;
      allowedUserIds: string[];
      allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
    }
  ) {
    return request<{ page: import('@/stores/wiki').WikiPage }>(`/pages/${pageId}/draft/publish`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  /** 协同：打开编辑页信息 */
  getWikiPageEditInfo(pageId: string) {
    return request<{
      code: number;
      data: {
        title: string;
        latestRevNo: number;
        baseRevNo: number;
        content: string;
        pageType: import('@/stores/wiki').PageType;
        pageConfig: Record<string, unknown>;
        lock: { locked: boolean; lockedByMe: boolean; lockedByUserId?: string };
      };
    }>(`/wiki/page/${pageId}`);
  },

  /** 协同：保存（三路合并），409 不抛错 */
  async saveWikiPage(pageId: string, body: {
    baseRevNo: number;
    draftContent: string;
    title?: string;
    visibility?: string;
    allowAllEdit?: boolean;
    allowedUserIds?: string[];
    allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
    editorUserIds?: string[];
    editorMode?: 'rich' | 'markdown' | 'block';
    pageType?: import('@/stores/wiki').PageType;
    pageConfig?: Record<string, unknown>;
  }) {
    const { ok, status, body: data } = await wikiCollabFetch<{
      code: number;
      msg: string;
      newRevNo?: number;
      page?: import('@/stores/wiki').WikiPage;
      data?: { mergedDraft: string; conflictList: WikiConflictItem[] };
    }>(`/wiki/page/${pageId}/save`, { method: 'POST', body: JSON.stringify(body) });

    if (status === 409 && data.data) {
      return { conflict: true as const, ...data };
    }
    if (!ok) {
      throw new Error(data.msg || `请求失败 (${status})`);
    }
    return { conflict: false as const, ...data };
  },

  getWikiConflictDraft(pageId: string) {
    return request<{
      code: number;
      data: {
        baseRevNo: number;
        mergedDraft: string;
        conflictList: WikiConflictItem[];
        expireTs: number;
      } | null;
    }>(`/wiki/page/${pageId}/draft`);
  },

  resolveWikiConflict(
    pageId: string,
    body: {
      finalContent: string;
      title?: string;
      visibility?: string;
      allowedUserIds?: string[];
      allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
    }
  ) {
    return request<{
      code: number;
      msg: string;
      newRevNo: number;
      page: import('@/stores/wiki').WikiPage;
    }>(`/wiki/page/${pageId}/resolve-conflict`, { method: 'POST', body: JSON.stringify(body) });
  },

  requestAccess(
    pageId: string,
    body: { type?: 'view' | 'edit'; message?: string; approverIds?: string[] } = {}
  ) {
    return request<{ request: import('@/stores/wiki').AccessRequest }>(
      `/permissions/${pageId}/access-requests`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  },

  getPageApprovers(pageId: string) {
    return request<{ approvers: import('@/stores/wiki').PageApprover[] }>(
      `/permissions/${pageId}/approvers`
    );
  },

  remindAccessRequest(requestId: string, approverIds?: string[]) {
    return request<{ ok: boolean; sentTo: number; request: import('@/stores/wiki').AccessRequest }>(
      `/permissions/access-requests/${requestId}/remind`,
      {
        method: 'POST',
        body: JSON.stringify(approverIds?.length ? { approverIds } : {}),
      }
    );
  },

  getMyAccessRequests() {
    return request<{ requests: import('@/stores/wiki').AccessRequest[] }>(
      '/permissions/me/access-requests'
    );
  },

  getPendingApprovals() {
    return request<{ requests: import('@/stores/wiki').AccessRequest[] }>(
      '/permissions/me/pending-approvals'
    );
  },

  approveAccessRequest(requestId: string) {
    return request<{ request: import('@/stores/wiki').AccessRequest }>(
      `/permissions/access-requests/${requestId}/approve`,
      { method: 'POST' }
    );
  },

  rejectAccessRequest(requestId: string) {
    return request<{ request: import('@/stores/wiki').AccessRequest }>(
      `/permissions/access-requests/${requestId}/reject`,
      { method: 'POST' }
    );
  },

  /** 我已获授权的文档 id 列表（权限变更后用于即时刷新前端判权） */
  getMyGrants() {
    return request<{ grantedPageIds: string[] }>('/permissions/me/grants');
  },

  /** 经后端上传图片，返回可写入 Markdown 的本地或图床 URL */
  async uploadImage(
    file: File,
    onProgress?: (percent: number) => void,
    compress?: { maxEdge?: number; maxBytes?: number }
  ): Promise<{ url: string; filename: string; alt: string }> {
    const { prepareImageUpload } = await import('@/utils/compress-image');
    const payload = await prepareImageUpload(file, compress);
    const token = getToken();
    const headers: Record<string, string> = {
      'Content-Type': payload.type || 'application/octet-stream',
      'X-Filename': encodeURIComponent(payload.name || file.name || 'image.png'),
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    let status: number;
    let data: {
      error?: string;
      url?: string;
      filename?: string;
      alt?: string;
    };
    try {
      const res = await uploadWithProgress('/uploads/image', payload, headers, onProgress);
      status = res.status;
      data = res.data;
    } catch {
      throw new Error(
        import.meta.env.DEV
          ? '无法连接后端 API，请确认 iwiki-api 已在 localhost:3001 运行'
          : '无法连接后端 API'
      );
    }
    if (status < 200 || status >= 300 || !data.url) {
      throw new Error(
        data.error ??
          (status === 413 ? '图片过大，请换一张更小的图或截图后再试' : `上传失败 (${status})`)
      );
    }
    // 图床返回完整 URL；本地存储返回 /api/...，后者再按当前 API 根地址补全。
    const path = data.url.startsWith('/api/') ? data.url.slice(4) : data.url;
    return {
      url: /^https?:\/\//i.test(path) ? path : apiUrl(path),
      filename: data.filename ?? '',
      alt: (() => {
          const raw = data.alt ?? (file.name.replace(/\.[^.]+$/, '') || 'image');
        return (
          raw
            .replace(/[\[\]\(\)\n\r#!*`]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 64) || 'image'
        );
      })(),
    };
  },

  /**
   * 一次提交权限弹窗里的全部设置：可见性 + 可查看成员 + 可编辑成员 + 用户组授权。
   * 弹窗点「完成」走这里，四项立刻落库，不用等下一次「保存 / 发布」。
   * allowAllEdit 即「所有人可编辑」（仅 public 生效，后端不传即不动）。
   */
  updatePagePermissions(
    pageId: string,
    body: {
      visibility?: 'public' | 'private' | 'restricted';
      allowedUserIds?: string[];
      editorUserIds?: string[];
      allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
      allowAllEdit?: boolean;
    }
  ) {
    return request<{ page: import('@/stores/wiki').WikiPage }>(
      `/pages/${encodeURIComponent(pageId)}/permissions`,
      { method: 'PUT', body: JSON.stringify(body) }
    );
  },

  /**
   * Office（ppt/pptx/doc/docx）→ PDF：由服务端 LibreOffice 转换，返回转换后 PDF 的文件信息。
   * 未安装 LibreOffice 时抛错（调用方降级为附件卡片模式）。
   */
  async convertOfficeFile(
    file: File,
    onProgress?: (percent: number) => void
  ): Promise<{ url: string; filename: string; name: string; type: string }> {
    const token = getToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name || 'source.pptx'),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    let status: number;
    let data: { error?: string; url?: string; filename?: string; name?: string; type?: string };
    try {
      const res = await uploadWithProgress('/uploads/convert-office', file, headers, onProgress);
      status = res.status;
      data = res.data;
    } catch {
      throw new Error('无法连接后端 API，暂时无法在线转换 PPT');
    }
    if (status < 200 || status >= 300 || !data.url) {
      throw new Error(data.error ?? `PPT 转换失败 (${status})`);
    }
    const path = data.url.startsWith('/api/') ? data.url.slice(4) : data.url;
    return {
      url: path,
      filename: data.filename ?? '',
      name: data.name ?? file.name,
      type: data.type ?? '.pdf',
    };
  },

  /** 内嵌 HTML 片段上传（受控通道：服务端强制 CSP sandbox） */
  async uploadHtmlSnippet(
    fileName: string,
    content: string
  ): Promise<{ url: string; filename: string; name: string }> {
    const token = getToken();
    // 注意：前缀要跟随环境（dev=/api，生产=/iwiki-api），不能写死 /api，
    // 否则生产环境会打到被前端 SPA 接管的 /api 上，静态目录对 POST 返回 405。
    const res = await fetch(`${API_BASE}/uploads/html`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Filename': encodeURIComponent(fileName || 'page.html'),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: content,
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      url?: string;
      filename?: string;
      name?: string;
    };
    if (!res.ok || !data.filename) {
      throw new Error(data.error ?? `HTML 上传失败 (${res.status})`);
    }
    const path = (data.url ?? '').startsWith('/api/') ? String(data.url).slice(4) : String(data.url ?? '');
    return { url: path, filename: data.filename, name: data.name ?? fileName };
  },

  /** 上传任意文件到后端 upload 目录，返回下载链接 */
  async uploadFile(
    file: File,
    onProgress?: (percent: number) => void
  ): Promise<{ url: string; filename: string; name: string; type: string }> {
    const token = getToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name || 'file.bin'),
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    let status: number;
    let data: {
      error?: string;
      url?: string;
      filename?: string;
      name?: string;
      type?: string;
    };
    try {
      const res = await uploadWithProgress('/uploads/file', file, headers, onProgress);
      status = res.status;
      data = res.data;
    } catch {
      throw new Error(
        import.meta.env.DEV
          ? '无法连接后端 API，请确认 iwiki-api 已在 localhost:3001 运行'
          : '无法连接后端 API'
      );
    }
    if (status < 200 || status >= 300 || !data.url) {
      throw new Error(
        data.error ??
          (status === 413 ? '文件过大，请换一个更小的文件或压缩后再试' : `上传失败 (${status})`)
      );
    }
    // 开发代理 / 生产 VITE_API_BASE 统一成可访问地址
    const path = data.url.startsWith('/api/') ? data.url.slice(4) : data.url;
    return {
      url: apiUrl(path),
      filename: data.filename ?? '',
      name: data.name ?? file.name,
      type: data.type || '',
    };
  },

  listApiTokens() {
    return request<{ tokens: ApiTokenInfo[] }>('/tokens');
  },

  createApiToken(name: string, scope: string = 'read') {
    return request<{ token: ApiTokenInfo & { token: string } }>('/tokens', {
      method: 'POST',
      body: JSON.stringify({ name, scope }),
    });
  },

  revokeApiToken(tokenId: string) {
    return request<{ ok: boolean }>(`/tokens/${encodeURIComponent(tokenId)}`, {
      method: 'DELETE',
    });
  },

  askAi(
    question: string,
    options: {
      scope?: 'global' | 'document' | 'space' | 'pages';
      pageId?: string;
      spaceId?: string;
      pageIds?: string[];
      searchQuery?: string;
      model?: string;
      history?: { role: 'user' | 'assistant'; content: string }[];
    } = {}
  ) {
    return request<{ answer: string; citations: import('./ai-rag').RagCitation[]; model?: string }>(
      '/ai/ask',
      // 大模型整段生成可能超过默认 20s 超时，这里不设上限（由后端自己的超时兜底）
      { method: 'POST', body: JSON.stringify({ question, ...options }), timeoutMs: 0 }
    );
  },

  getAiModels() {
    return request<{
      models: { id: string; label: string; provider: string; available: boolean }[];
      default: string | null;
      configured: boolean;
      agentEnabled?: boolean;
    }>('/ai/models');
  },

  textTask(input: {
    task: 'summarize' | 'continue' | 'translate';
    text: string;
    title?: string;
    targetLang?: string;
    model?: string;
  }) {
    return request<{ answer: string; model?: string; task: string }>('/ai/text-task', {
      method: 'POST',
      body: JSON.stringify(input),
      // 摘要/续写/翻译同样是整段生成，可能超过默认 20s
      timeoutMs: 0,
    });
  },

  listAdminUsers(params?: { q?: string; limit?: number; offset?: number }) {
    const q = new URLSearchParams();
    if (params?.q?.trim()) q.set('q', params.q.trim());
    if (params?.limit != null) q.set('limit', String(params.limit));
    if (params?.offset != null) q.set('offset', String(params.offset));
    const qs = q.toString();
    return request<{ users: AdminUser[]; total: number; limit: number; offset: number }>(
      `/admin/users${qs ? `?${qs}` : ''}`
    );
  },

  getAdminConcurrency() {
    return request<{
      maxConcurrent: number;
      inFlight: number;
      queued: number;
      envLocked: boolean;
    }>('/admin/settings/concurrency');
  },

  saveAdminConcurrency(maxConcurrent: number) {
    return request<{
      maxConcurrent: number;
      inFlight: number;
      queued: number;
      envLocked: boolean;
    }>('/admin/settings/concurrency', {
      method: 'PUT',
      body: JSON.stringify({ maxConcurrent }),
    });
  },

  listPlatformAdmins() {
    return request<{
      admins: {
        oauthId: string;
        userId?: string;
        name?: string;
        avatarUrl?: string;
        addedAt: string;
      }[];
    }>('/admin/admins');
  },

  addPlatformAdmin(oauthId: string) {
    return request<{ admins: PlatformAdmin[] }>('/admin/admins', {
      method: 'POST',
      body: JSON.stringify({ oauthId }),
    });
  },

  removePlatformAdmin(oauthId: string) {
    return request<{ admins: PlatformAdmin[] }>(
      `/admin/admins/${encodeURIComponent(oauthId)}`,
      { method: 'DELETE' }
    );
  },

  getAdminOrg() {
    return request<{
      spaces: import('@/stores/wiki').WikiSpace[];
      personalSpaces: import('@/stores/wiki').WikiSpace[];
      sharedSpaces: import('@/stores/wiki').WikiSpace[];
    }>('/admin/org');
  },

  createAdminSpace(data: {
    name: string;
    description?: string;
    visibility?: import('@/stores/wiki').PageVisibility;
    allowedUserIds?: string[];
    parentId?: string | null;
  }) {
    return request<{ space: import('@/stores/wiki').WikiSpace }>('/admin/spaces', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateAdminSpace(
    spaceId: string,
    data: {
      name?: string;
      description?: string;
      visibility?: import('@/stores/wiki').PageVisibility;
      allowedUserIds?: string[];
    }
  ) {
    return request<{ space: import('@/stores/wiki').WikiSpace }>(`/admin/spaces/${spaceId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  deleteAdminSpace(spaceId: string) {
    return request<{ ok: boolean }>(`/admin/spaces/${spaceId}`, { method: 'DELETE' });
  },

  getAdminAiSettings() {
    return request<AiSettingsStatus>('/admin/settings/ai');
  },

  getAdminCryptoPublicKey() {
    return request<{ algorithm: string; cipherMode: number; publicKey: string; configured: boolean }>(
      '/admin/crypto/public-key'
    );
  },

  saveAdminAiSettings(apiKey: string, provider: AiProviderId = 'deepseek') {
    return request<AiSettingsStatus>('/admin/settings/ai', {
      method: 'PUT',
      body: JSON.stringify({ apiKey, provider }),
    });
  },

  saveAdminAiModelSettings(data: { defaultModel?: string | null; modelsDisabled?: Record<string, boolean> }) {
    return request<AiSettingsStatus>('/admin/settings/ai', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  saveAdminAiModelUserAccess(modelUserAccess: Record<string, boolean>) {
    return request<AiSettingsStatus>('/admin/settings/ai', {
      method: 'PUT',
      body: JSON.stringify({ modelUserAccess }),
    });
  },

  /** Wiki Agent 开关 + search_web 配置（apiKey 需前端 SM2 加密；''=保留，'__clear__'=清除） */
  saveAdminAgentSettings(data: {
    agentEnabled?: boolean;
    searchWeb?: { enabled?: boolean; baseUrl?: string; apiKey?: string };
  }) {
    return request<AiSettingsStatus>('/admin/settings/ai', {
      method: 'PUT',
      body: JSON.stringify({ agent: data }),
    });
  },

  /** 【全站权限强制重置】按空间类型归位可见性，清空页面白名单/组授权（破坏性） */
  resetAllPermissions() {
    return request<{
      personal: number;
      team: number;
      publicSpace: number;
      whitelistBefore: number;
      whitelistAfter: number;
      teamGrantsCleared: number;
    }>('/admin/permissions/reset-all', { method: 'POST' });
  },

  /** 手动收敛存量 Agent 笔记为私有（识别署名头；返回收敛篇数，幂等） */
  fixAgentNotesPrivacy() {
    return request<{ fixed: number }>('/admin/rag/fix-agent-notes', { method: 'POST' });
  },

  /** Agent 上下文窗口（tokens）：全局默认 + 按模型覆盖；达窗口 95% 触发压缩并沉淀个人知识库 */
  saveAdminContextWindows(data: { default: number; models: Record<string, number> }) {
    return request<AiSettingsStatus>('/admin/settings/ai', {
      method: 'PUT',
      body: JSON.stringify({ contextWindows: data }),
    });
  },

  clearAdminAiSettings(provider: AiProviderId = 'deepseek') {
    return request<AiSettingsStatus>('/admin/settings/ai', {
      method: 'DELETE',
      body: JSON.stringify({ provider }),
    });
  },

  createAdminAiCustomEndpoint(data: AiCustomEndpointInput) {
    return request<AiSettingsStatus>('/admin/settings/ai/custom-endpoints', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  updateAdminAiCustomEndpoint(id: string, data: AiCustomEndpointInput) {
    return request<AiSettingsStatus>(`/admin/settings/ai/custom-endpoints/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  deleteAdminAiCustomEndpoint(id: string) {
    return request<AiSettingsStatus>(`/admin/settings/ai/custom-endpoints/${id}`, {
      method: 'DELETE',
    });
  },

  getAdminDingTalkSettings() {
    return request<DingTalkSettingsStatus>('/admin/settings/dingtalk');
  },

  saveAdminDingTalkSettings(data: { clientId: string; clientSecret?: string }) {
    return request<DingTalkSettingsStatus>('/admin/settings/dingtalk', { method: 'PUT', body: JSON.stringify(data) });
  },

  clearAdminDingTalkSettings() {
    return request<DingTalkSettingsStatus>('/admin/settings/dingtalk', { method: 'DELETE' });
  },

  getAdminRagSettings() {
    return request<RagSettingsStatus>('/admin/settings/rag');
  },

  saveAdminRagSettings(data: {
    apiKey?: string;
    embeddingModel?: string;
    rerankModel?: string;
  }) {
    return request<RagSettingsStatus>('/admin/settings/rag', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  clearAdminRagSettings() {
    return request<RagSettingsStatus>('/admin/settings/rag', { method: 'DELETE' });
  },

  reindexAdminRag() {
    return request<{
      job: {
        id: string;
        status: 'queued' | 'running' | 'done' | 'failed';
        totalPages: number;
        donePages: number;
        chunks: number;
        percent: number;
        currentTitle: string | null;
        error: string | null;
      };
    }>('/admin/rag/reindex', { method: 'POST' });
  },

  getAdminRagReindexJob(jobId: string) {
    return request<{
      job: {
        id: string;
        status: 'queued' | 'running' | 'done' | 'failed';
        totalPages: number;
        donePages: number;
        chunks: number;
        percent: number;
        currentTitle: string | null;
        error: string | null;
      };
    }>(`/admin/rag/reindex/${encodeURIComponent(jobId)}`);
  },

  getAdminRagReindexStatus() {
    return request<{
      job: {
        id: string;
        status: 'queued' | 'running' | 'done' | 'failed';
        totalPages: number;
        donePages: number;
        chunks: number;
        percent: number;
        currentTitle: string | null;
        error: string | null;
      } | null;
    }>('/admin/rag/reindex-status');
  },

  getAdminCodeWikiSettings() {
    return request<{
      defaultQuota: number;
      users: CodeWikiUserQuota[];
      gitCredentials?: {
        gitee: CodeWikiGitCredentialStatus;
      };
    }>('/admin/settings/code-wiki');
  },

  saveAdminCodeWikiSettings(defaultQuota: number) {
    return request<{
      defaultQuota: number;
      users?: CodeWikiUserQuota[];
      gitCredentials?: {
        gitee: CodeWikiGitCredentialStatus;
      };
    }>('/admin/settings/code-wiki', {
      method: 'PUT',
      body: JSON.stringify({ defaultQuota }),
    });
  },

  saveAdminCodeWikiGitCredentials(username: string, secret: string) {
    return request<{
      defaultQuota: number;
      users?: CodeWikiUserQuota[];
      gitCredentials: { gitee: CodeWikiGitCredentialStatus };
    }>('/admin/settings/code-wiki/git-credentials', {
      method: 'PUT',
      body: JSON.stringify({ username, secret }),
    });
  },

  clearAdminCodeWikiGitCredentials() {
    return request<{
      defaultQuota: number;
      users?: CodeWikiUserQuota[];
      gitCredentials: { gitee: CodeWikiGitCredentialStatus };
    }>('/admin/settings/code-wiki/git-credentials', { method: 'DELETE' });
  },

  /** quota 为 null 时清除该用户专属配额，恢复全局默认 */
  saveAdminCodeWikiUserQuota(userId: string, quota: number | null) {
    return request<{
      defaultQuota: number;
      users: CodeWikiUserQuota[];
    }>(`/admin/settings/code-wiki/users/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: JSON.stringify({ quota }),
    });
  },

  registerCodeWiki(repoUrl: string, modelId?: string) {
    return request<{
      kind: 'created' | 'existing';
      wiki: CodeWikiItem;
      quota: number | null;
      unlimited: boolean;
      used: number;
      proModelQuota?: CodeWikiProModelQuota;
      spaceId: string;
    }>('/code-wiki', {
      method: 'POST',
      body: JSON.stringify({ repoUrl, modelId }),
    });
  },

  listMyCodeWikis() {
    return request<{
      items: CodeWikiItem[];
      quota: number | null;
      unlimited: boolean;
      used: number;
      proModelQuota?: CodeWikiProModelQuota;
      spaceId: string;
    }>('/code-wiki/me');
  },

  listCodeWikiQuotaApprovers() {
    return request<{ approvers: CodeWikiQuotaApprover[] }>('/code-wiki/quota-approvers');
  },

  listMyCodeWikiQuotaRequests() {
    return request<{ requests: CodeWikiQuotaRequest[] }>('/code-wiki/quota-requests/me');
  },

  listPendingCodeWikiQuotaRequests() {
    return request<{ requests: CodeWikiQuotaRequest[] }>('/code-wiki/quota-requests/pending');
  },

  createCodeWikiQuotaRequest(requestedQuota: number, message?: string) {
    return request<{
      kind: 'created' | 'existing';
      request: CodeWikiQuotaRequest;
    }>('/code-wiki/quota-requests', {
      method: 'POST',
      body: JSON.stringify({ requestedQuota, message }),
    });
  },

  remindCodeWikiQuotaRequest(requestId: string, approverIds?: string[]) {
    return request<{
      ok: boolean;
      sentTo: number;
      request: CodeWikiQuotaRequest;
    }>(`/code-wiki/quota-requests/${encodeURIComponent(requestId)}/remind`, {
      method: 'POST',
      body: JSON.stringify({ approverIds }),
    });
  },

  approveCodeWikiQuotaRequest(requestId: string) {
    return request<{ request: CodeWikiQuotaRequest }>(
      `/code-wiki/quota-requests/${encodeURIComponent(requestId)}/approve`,
      { method: 'POST' }
    );
  },

  rejectCodeWikiQuotaRequest(requestId: string) {
    return request<{ request: CodeWikiQuotaRequest }>(
      `/code-wiki/quota-requests/${encodeURIComponent(requestId)}/reject`,
      { method: 'POST' }
    );
  },

  getCodeWiki(id: string) {
    return request<{ wiki: CodeWikiItem; spaceId: string }>(`/code-wiki/${encodeURIComponent(id)}`);
  },

  cancelCodeWikiQueue(id: string) {
    return request<{
      kind: 'deleted' | 'reverted';
      deletedId?: string;
      deletedPageIds?: string[];
      wiki?: CodeWikiItem;
    }>(`/code-wiki/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    });
  },

  updateCodeWiki(id: string, modelId?: string) {
    return request<{ wiki: CodeWikiItem }>(`/code-wiki/${encodeURIComponent(id)}/update`, {
      method: 'POST',
      body: JSON.stringify(modelId ? { modelId } : {}),
    });
  },

  retryCodeWiki(id: string, modelId?: string) {
    return request<{ wiki: CodeWikiItem }>(`/code-wiki/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
      body: JSON.stringify(modelId ? { modelId } : {}),
    });
  },

  deleteCodeWiki(id: string) {
    return request<{ deletedId: string; deletedPageIds?: string[]; deletedSpaceIds?: string[] }>(
      `/code-wiki/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      }
    );
  },

  getAdminPage(pageId: string) {
    return request<{
      page: import('@/stores/wiki').WikiPage;
      space: import('@/stores/wiki').WikiSpace;
      childCount: number;
    }>(`/admin/pages/${encodeURIComponent(pageId)}`);
  },

  deleteAdminPage(pageId: string) {
    return request<{
      deletedId: string;
      title: string;
      spaceId: string;
      spaceName: string;
      deletedWithChildren: boolean;
    }>(`/admin/pages/${encodeURIComponent(pageId)}`, { method: 'DELETE' });
  },

  /* ---- 公共词库（读：所有登录用户；增删改：平台管理员） ---- */

  listGlossaryTerms(q?: string) {
    const qs = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
    return request<{ terms: GlossaryTerm[] }>(`/glossary${qs}`);
  },

  createGlossaryTerm(input: GlossaryTermInput) {
    return request<{ term: GlossaryTerm }>('/glossary', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  updateGlossaryTerm(id: string, input: GlossaryTermInput) {
    return request<{ term: GlossaryTerm }>(`/glossary/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },

  deleteGlossaryTerm(id: string) {
    return request<{ ok: boolean }>(`/glossary/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
};

export interface AskAiStreamHandlers {
  onCitations?: (citations: import('./ai-rag').RagCitation[]) => void;
  /** 开始生成前的检索说明：搜了什么、命中/读取了哪些文档 */
  onRetrieval?: (info: {
    query: string;
    scope?: string;
    documents: { pageId: string; spaceId: string; title: string }[];
  }) => void;
  onDelta?: (content: string) => void;
  onThinking?: (content: string) => void;
  onError?: (message: string) => void;
}

function parseSseBuffer(
  buffer: string,
  onEvent: (payload: string) => void
): string {
  const parts = buffer.split('\n');
  const rest = parts.pop() ?? '';

  for (const line of parts) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload) continue;
    onEvent(payload);
  }

  return rest;
}

export async function askAiStream(
  question: string,
  options: {
    scope?: 'global' | 'document' | 'space' | 'pages';
    pageId?: string;
    spaceId?: string;
    pageIds?: string[];
    searchQuery?: string;
    model?: string;
    history?: { role: 'user' | 'assistant'; content: string }[];
  } = {},
  handlers: AskAiStreamHandlers = {},
  signal?: AbortSignal
): Promise<void> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(apiUrl('/ai/ask/stream'), {
    method: 'POST',
    headers,
    body: JSON.stringify({ question, ...options }),
    signal,
  });

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `请求失败 (${res.status})`);
  }

  if (!res.body) {
    throw new Error('未收到流式响应');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let streamError: string | null = null;
  let eventCount = 0;

  const handlePayload = (payload: string) => {
    try {
      const event = JSON.parse(payload) as
        | { type: 'meta'; citations: import('./ai-rag').RagCitation[] }
        | {
            type: 'retrieval';
            query: string;
            scope?: string;
            documents: { pageId: string; spaceId: string; title: string }[];
          }
        | { type: 'delta'; content: string }
        | { type: 'thinking'; content: string }
        | { type: 'done' }
        | { type: 'error'; message: string };

      eventCount += 1;
      if (event.type === 'meta') {
        handlers.onCitations?.(event.citations);
      } else if (event.type === 'retrieval') {
        handlers.onRetrieval?.({ query: event.query, scope: event.scope, documents: event.documents ?? [] });
      } else if (event.type === 'delta') {
        handlers.onDelta?.(event.content);
      } else if (event.type === 'thinking') {
        handlers.onThinking?.(event.content);
      } else if (event.type === 'error') {
        streamError = event.message;
        handlers.onError?.(event.message);
      }
    } catch {
      /* ignore malformed chunk */
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: true });
      buffer = parseSseBuffer(buffer, handlePayload);
    }
    if (done) break;
  }

  if (buffer.trim()) {
    parseSseBuffer(`${buffer}\n`, handlePayload);
  }

  if (streamError) {
    throw new Error(streamError);
  }

  if (eventCount === 0) {
    throw new Error('未收到有效的流式事件');
  }
}

export type AiProviderId = 'deepseek';
export type AiModelProviderId = AiProviderId | 'custom';
export type AiApiFormat = 'openai' | 'vllm';

export type AiProviderSettings = {
  configured: boolean;
  source: 'database' | null;
  maskedKey: string | null;
  encrypted: boolean;
};

export type AiCustomEndpointStatus = {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  format: AiApiFormat;
  configured: boolean;
  hasApiKey: boolean;
  maskedKey: string | null;
  encrypted: boolean;
};

export type AiCustomEndpointInput = {
  label: string;
  baseUrl: string;
  apiKey?: string;
  model: string;
  format: AiApiFormat;
};

export type AiSettingsStatus = {
  configured: boolean;
  defaultModel: string | null;
  effectiveDefaultModel: string | null;
  providers: Record<AiProviderId, AiProviderSettings>;
  customEndpoints?: AiCustomEndpointStatus[];
  models?: {
    id: string;
    label: string;
    provider: AiModelProviderId;
    format?: AiApiFormat;
    apiModel?: string;
    configured: boolean;
    enabled: boolean;
    enabledForUsers: boolean;
  }[];
  /** Wiki Agent 工具模式 + search_web 配置（platform-settings getAgentAdminSettings） */
  agent?: {
    agentEnabled: boolean;
    searchWeb: {
      enabled: boolean;
      baseUrl: string;
      configured: boolean;
      maskedKey: string | null;
    };
  };
  /** Agent 上下文窗口（tokens）：全局默认 + 按模型覆盖（达到 95% 触发压缩） */
  contextWindows?: {
    default: number;
    models: Record<string, number>;
  };
};

export type DingTalkSettingsStatus = {
  configured: boolean;
  clientId: string;
  secretConfigured: boolean;
  encrypted: boolean;
  restartRequired: boolean;
};

export type RagSettingsStatus = {
  configured: boolean;
  source: 'database' | null;
  maskedKey: string | null;
  encrypted: boolean;
  embeddingModel: string;
  rerankModel: string;
  apiBaseUrl: string;
  indexedChunks: number;
};

export type ApiTokenInfo = {
  id: string;
  name: string;
  scope?: string;
  createdAt: string;
  lastUsedAt: string | null;
};

export type CodeWikiProgressStep = {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'skipped' | 'failed';
  detail?: string;
};

export type CodeWikiGitCredentialStatus = {
  host: 'gitee';
  configured: boolean;
  source: 'database' | null;
  username: string | null;
  maskedSecret: string | null;
  encrypted: boolean;
};

export type CodeWikiUserQuota = {
  userId: string;
  name: string;
  email?: string;
  used: number;
  quota: number | null;
  unlimited: boolean;
  hasOverride: boolean;
  isAdmin: boolean;
};

export type CodeWikiQuotaApprover = {
  id: string;
  name: string;
  hasEmail: boolean;
  roles: ('admin')[];
};

export type CodeWikiQuotaRequest = {
  id: string;
  kind: 'code_wiki_quota';
  userId: string;
  userName: string;
  requestedQuota: number;
  currentQuota: number | null;
  used: number;
  message: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  lastNotifiedAt: string | null;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  approvalPath: string;
};

export type CodeWikiProgressDetail = {
  modelId: string | null;
  projectType: string | null;
  hasApi: boolean | null;
  steps: CodeWikiProgressStep[];
};

export type CodeWikiProModelQuota = {
  used: number;
  limit: number | null;
  remaining: number | null;
  unlimited: boolean;
};

export type CodeWikiQueueInfo = {
  jobStatus: 'queued' | 'running' | null;
  position: number | null;
  ahead: number;
  canCancel: boolean;
};

export type CodeWikiItem = {
  id: string;
  userId: string;
  repoUrl: string;
  repoUrlNorm: string;
  repoName: string;
  defaultBranch: string | null;
  headCommit: string | null;
  status: string;
  progress: number;
  stageMessage: string;
  rootPageId: string | null;
  spaceId: string;
  wikiSpaceId: string | null;
  errorMessage: string | null;
  modelId?: string | null;
  progressDetail?: CodeWikiProgressDetail | null;
  queue?: CodeWikiQueueInfo | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminUser = {
  id: string;
  name: string;
  email?: string;
  role: string;
  avatarUrl?: string;
  oauthId?: string;
};

export type PlatformAdmin = {
  oauthId: string;
  userId?: string;
  name?: string;
  avatarUrl?: string;
  addedAt: string;
};

/** 公共词库词条 */
export type GlossaryTerm = {
  id: string;
  term: string;
  aliases: string[];
  definition: string;
  docId: string | null;
  /** 关联文档标题：仅当前用户可读（且文档未删除）时返回，否则为 null */
  docTitle: string | null;
  docSpaceId: string | null;
  docReadable: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
};

export type GlossaryTermInput = {
  term: string;
  aliases?: string[];
  definition?: string;
  docId?: string | null;
};
