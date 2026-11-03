import { apiUrl } from '@/config/api-base';
import { getToken } from './auth-token';
import type { Activity, ActivityComment, ActivityEditInput, ActivitySeries, ActivityTargetType, FavoriteItem } from '@/types/activity';

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('Content-Type', 'application/json');
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(apiUrl(`/activities${path}`), { ...init, headers });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? `请求失败 (${response.status})`);
  return data as T;
}

export interface ActivityListResult {
  items: Activity[];
  total: number;
  counts: { total: number; deadline: number; ongoing: number; upcoming: number; ended: number };
}

export const activityApi = {
  list(params: { q: string; state: string; offset: number; limit: number }) {
    const query = new URLSearchParams({ q: params.q, state: params.state, offset: String(params.offset), limit: String(params.limit) });
    return request<ActivityListResult>(`/?${query}`);
  },
  series(params: { q: string; offset: number; limit: number }) {
    const query = new URLSearchParams({ q: params.q, offset: String(params.offset), limit: String(params.limit) });
    return request<{ items: ActivitySeries[]; total: number }>(`/series?${query}`);
  },
  favorites(q: string) {
    return request<{ items: FavoriteItem[]; total: number }>(`/favorites?q=${encodeURIComponent(q)}`);
  },
  activity(id: string) { return request<Activity>(`/${encodeURIComponent(id)}`); },
  seriesDetail(id: string) { return request<ActivitySeries>(`/series/${encodeURIComponent(id)}`); },
  favorite(type: ActivityTargetType, id: string, favorite: boolean) {
    return request<{ favorited: boolean }>(`/${type}/${encodeURIComponent(id)}/favorite`, { method: 'PUT', body: JSON.stringify({ favorite }) });
  },
  comments(type: ActivityTargetType, id: string) { return request<{ items: ActivityComment[] }>(`/${type}/${encodeURIComponent(id)}/comments`); },
  comment(type: ActivityTargetType, id: string, content: string, parentId: string | null) {
    return request<ActivityComment>(`/${type}/${encodeURIComponent(id)}/comments`, { method: 'POST', body: JSON.stringify({ content, parentId }) });
  },
  reminder(id: string, subscribed: boolean) {
    return request<{ subscribed: boolean }>(`/${encodeURIComponent(id)}/reminder`, { method: 'PUT', body: JSON.stringify({ subscribed }) });
  },
  update(id: string, input: ActivityEditInput) {
    return request<Activity>(`/admin/activities/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) });
  },
};
