/** 竞赛组队板块 API 客户端：组队帖走 /api/competition，竞赛与活动复用 /api/research-space。 */
import { apiUrl } from '@/config/api-base';
import { getToken, notifySessionExpired } from '@/services/auth-token';
import { researchSpaceApi } from '@/services/research-space-api';
import type {
  ActivityItem,
  CompetitionApplication,
  CompetitionCatalog,
  CompetitionItem,
  CompetitionMessageList,
  CompetitionPost,
  PageResult,
  PostDraft,
} from './types';

export class CompetitionApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'CompetitionApiError';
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
    response = await fetch(apiUrl(`/competition${path}`), { ...options, method, headers });
  } catch {
    throw new CompetitionApiError('无法连接服务器，请检查网络后重试。', 0);
  }
  if (response.status === 401) notifySessionExpired();
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new CompetitionApiError(data.error ?? `请求失败 (${response.status})`, response.status);
  }
  return data as T;
}

const id = encodeURIComponent;
const json = (value: unknown): RequestInit => ({ body: JSON.stringify(value) });

export const competitionApi = {
  // ---- 组队帖 ----
  posts: (filter: { status?: string; q?: string } = {}) => {
    const params = new URLSearchParams();
    if (filter.status && filter.status !== 'all') params.set('status', filter.status);
    if (filter.q?.trim()) params.set('q', filter.q.trim());
    const suffix = params.toString();
    return request<{ items: CompetitionPost[] }>(`/posts${suffix ? `?${suffix}` : ''}`);
  },
  myPosts: (filter: { status?: string } = {}) =>
    request<{ items: CompetitionPost[] }>(`/mine/posts${filter.status && filter.status !== 'all' ? `?status=${id(filter.status)}` : ''}`),
  post: (postId: string) => request<CompetitionPost>(`/posts/${id(postId)}`),
  createPost: (draft: PostDraft) => request<CompetitionPost>('/posts', { method: 'POST', ...json(draft) }),
  updatePost: (postId: string, draft: Omit<PostDraft, 'signupMode'> & { expectedVersion: number }) =>
    request<CompetitionPost>(`/posts/${id(postId)}`, { method: 'PATCH', ...json(draft) }),
  publishPost: (postId: string, expectedVersion: number) =>
    request<CompetitionPost>(`/posts/${id(postId)}/publish`, { method: 'POST', ...json({ expectedVersion }) }),
  completePost: (postId: string, expectedVersion: number) =>
    request<CompetitionPost>(`/posts/${id(postId)}/complete`, { method: 'POST', ...json({ expectedVersion }) }),
  reopenPost: (postId: string, expectedVersion: number) =>
    request<CompetitionPost>(`/posts/${id(postId)}/reopen`, { method: 'POST', ...json({ expectedVersion }) }),
  deletePost: (postId: string, expectedVersion: number) =>
    request<{ ok: boolean }>(`/posts/${id(postId)}?expectedVersion=${expectedVersion}`, { method: 'DELETE' }),

  // ---- 申请与消息 ----
  postApplications: (postId: string) => request<{ items: CompetitionApplication[] }>(`/posts/${id(postId)}/applications`),
  myApplications: () => request<{ items: CompetitionApplication[] }>('/mine/applications'),
  messages: () => request<CompetitionMessageList>('/messages'),
  markMessageRead: (messageId: string) => request<{ ok: boolean }>(`/messages/${id(messageId)}/read`, { method: 'POST' }),
  markAllRead: () => request<{ ok: boolean }>('/messages/read-all', { method: 'POST' }),

  // ---- 竞赛与活动（科研空间既有端点） ----
  competitions: (query: { q?: string; status?: string } = {}) =>
    researchSpaceApi.getCompetitions({ ...query, pageSize: 100 } as never) as Promise<PageResult<CompetitionItem>>,
  competition: (competitionId: string) => researchSpaceApi.getCompetition(competitionId) as Promise<CompetitionItem>,
  createCompetition: (payload: Record<string, unknown>) =>
    researchSpaceApi.createCompetition(payload) as Promise<CompetitionItem>,
  updateCompetition: (competitionId: string, payload: Record<string, unknown>) =>
    researchSpaceApi.updateCompetition(competitionId, payload) as Promise<CompetitionItem>,
  deleteCompetition: (competitionId: string) =>
    researchSpaceApi.deleteCompetition(competitionId) as Promise<{ ok: boolean }>,
  activities: (query: { status?: string; q?: string } = {}) =>
    researchSpaceApi.getActivities({ ...query, pageSize: 100 } as never) as Promise<PageResult<ActivityItem>>,
  catalog: () => researchSpaceApi.getCompetitionCatalog() as unknown as Promise<CompetitionCatalog>,
};