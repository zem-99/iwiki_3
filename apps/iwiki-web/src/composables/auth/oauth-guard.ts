/** callback 处理中，阻止 App /bootstrap 误跳登录页 */

const PENDING_KEY = 'iwiki-oauth-pending';

export function markOAuthPending() {
  sessionStorage.setItem(PENDING_KEY, '1');
}

export function clearOAuthPending() {
  sessionStorage.removeItem(PENDING_KEY);
}

export function isOAuthPending() {
  return sessionStorage.getItem(PENDING_KEY) === '1';
}

export function isPublicPath(path: string) {
  // The future-scenario frontend has its own local data; it never authenticates
  // against iWiki. Keep the segment boundary so other routes remain protected.
  return path.startsWith('/oauth/callback') || path === '/login' || /^(?:\/iwiki)?\/bluehub(?:\/|$)/.test(path);
}

export function hasOAuthCallbackParams(search = location.search) {
  const params = new URLSearchParams(search);
  return Boolean(params.get('code') && params.get('state'));
}

/** 以浏览器地址栏为准，避免 router 未就绪时 route.path 仍为 / */
export function isOAuthCallbackLocation(pathname = location.pathname, search = location.search) {
  return isOAuthCallbackPath(pathname) || (pathname === '/' && hasOAuthCallbackParams(search));
}

export function isOAuthCallbackPath(path: string) {
  return path.startsWith('/oauth/callback');
}

/** 在 app mount 前调用，防止 bootstrap 抢跑 */
export function bootGuardOAuthCallback() {
  if (!isOAuthCallbackLocation()) return false;
  if (!isOAuthPending()) markOAuthPending();
  return true;
}
