import { getAppBasePath } from '@/config/app-base';

/** 拼接带当前挂载 base 的应用内路径 */
export function appPath(path: string): string {
  const base = getAppBasePath().replace(/\/$/, '');
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (base && (normalized === base || normalized.startsWith(`${base}/`))) {
    return normalized;
  }
  if (!base || base === '/') {
    return normalized;
  }
  return `${base}${normalized}`;
}

/** 完整 URL（origin + base path） */
export function appFullUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${window.location.origin}${appPath(path.startsWith('/') ? path : `/${path}`)}`;
}
