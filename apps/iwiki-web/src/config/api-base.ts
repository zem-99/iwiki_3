import { getApiBase } from '@/config/app-base';

/** 生产: 同源 /iwiki-api；开发: /api（Vite 代理） */
export function apiUrl(path: string): string {
  const base = getApiBase().replace(/\/$/, '');
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalized}`;
}
