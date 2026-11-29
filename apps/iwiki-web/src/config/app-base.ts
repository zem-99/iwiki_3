/** 路径前缀挂载（ssemarket.cn/iwiki） */
export const PATH_MOUNT = '/iwiki';

const SUBDOMAIN_HOSTS = (
  (import.meta.env.VITE_SUBDOMAIN_HOSTS as string | undefined) || 'iwiki.ssemarket.cn'
)
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

function normalizeBase(path: string): string {
  if (!path || path === '.' || path === './' || path === '/') return '/';
  return path.endsWith('/') ? path : `${path}/`;
}

/** 当前访问方式下的 Vue Router / 静态资源 base（`/iwiki/` 或 `/`） */
export function getAppBasePath(): string {
  if (typeof window === 'undefined') {
    return normalizeBase(import.meta.env.VITE_BASE_PATH || '/');
  }

  const host = window.location.hostname.toLowerCase();
  if (SUBDOMAIN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
    return '/';
  }

  const pathname = window.location.pathname;
  if (pathname === PATH_MOUNT || pathname.startsWith(`${PATH_MOUNT}/`)) {
    return `${PATH_MOUNT}/`;
  }

  return normalizeBase(import.meta.env.VITE_BASE_PATH || '/');
}

/** 同源 API 前缀：路径挂载与子域均反代到 /iwiki-api */
export function getApiBase(): string {
  const env = (import.meta.env.VITE_API_BASE as string | undefined)?.trim();
  if (typeof window !== 'undefined') {
    if (!env || env.startsWith('/')) {
      const prefix = (env || '/iwiki-api').replace(/\/$/, '');
      return `${window.location.origin}${prefix.startsWith('/') ? prefix : `/${prefix}`}`;
    }
  }
  return env || '/api';
}

/** 去掉历史 /iwiki 前缀，便于子域下打开旧文档里的站内链接 */
export function normalizeAppRoute(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const base = getAppBasePath().replace(/\/$/, '');
  const legacy = PATH_MOUNT;
  if (base !== legacy && (normalized === legacy || normalized.startsWith(`${legacy}/`))) {
    const stripped = normalized.slice(legacy.length);
    return stripped.startsWith('/') ? stripped : `/${stripped}`;
  }
  return normalized;
}
