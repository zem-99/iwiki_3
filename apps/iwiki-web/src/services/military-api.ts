import { apiUrl } from '@/config/api-base';
import type { MilitaryClient } from '@/types/military';
export class MilitaryApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); this.name = 'MilitaryApiError'; }
}
async function request(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers), token = localStorage.getItem('iwiki-token');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (typeof options.body === 'string') headers.set('Content-Type', 'application/json');
  const response = await fetch(apiUrl('/military-resources' + path), { ...options, headers });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new MilitaryApiError(typeof data?.error === 'string' ? data.error : `请求失败 (${response.status})`, response.status, typeof data?.code === 'string' ? data.code : undefined);
  }
  return response;
}
async function json<T>(path: string, options: RequestInit = {}): Promise<T> { return (await request(path, options)).json(); }
const id = encodeURIComponent;
export const militaryApi: MilitaryClient = {
  listResources: (filters, signal) => {
    const params = new URLSearchParams(); if (filters.kind) params.set('kind', filters.kind); if (filters.search) params.set('search', filters.search);
    return json('/resources?' + params, { signal });
  },
  upload: (file, signal) => json('/uploads', { method: 'POST', body: file, signal, headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) } }),
  register: (draft, uploadId, signal) => json('/resources', { method: 'POST', body: JSON.stringify({ ...draft, uploadId }), signal }),
  update: (value, draft, expectedVersion, signal) => json('/resources/' + id(value), { method: 'PUT', body: JSON.stringify({ ...draft, expectedVersion }), signal }),
  remove: async (value, expectedVersion, signal) => { await request(`/resources/${id(value)}?expectedVersion=${expectedVersion}`, { method: 'DELETE', signal }); },
  file: async (value, preview, signal) => (await request(`/resources/${id(value)}/${preview ? 'preview' : 'file'}`, { signal })).blob(),
};
