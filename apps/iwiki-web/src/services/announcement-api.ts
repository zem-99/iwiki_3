import { apiUrl } from '@/config/api-base';
import { getToken } from './auth-token';

export type AnnouncementDisplayMode = 'every_visit' | 'once_per_version';
export type AnnouncementStatus = 'offline' | 'published';

export interface SplashAnnouncement {
  id: string;
  title: string;
  content: string;
  displayMode: AnnouncementDisplayMode;
  status: AnnouncementStatus;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface AnnouncementInput {
  title: string;
  content: string;
  displayMode: AnnouncementDisplayMode;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('Content-Type', 'application/json');
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(apiUrl(`/announcements${path}`), { ...init, headers });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? `请求失败 (${response.status})`);
  return data as T;
}

export const announcementApi = {
  active() {
    return request<{ items: SplashAnnouncement[] }>('/active');
  },
  list() {
    return request<{ items: SplashAnnouncement[] }>('/admin');
  },
  create(input: AnnouncementInput) {
    return request<SplashAnnouncement>('/admin', { method: 'POST', body: JSON.stringify(input) });
  },
  update(id: string, input: Partial<AnnouncementInput> & { status?: AnnouncementStatus }) {
    return request<SplashAnnouncement>(`/admin/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(input) });
  },
};
