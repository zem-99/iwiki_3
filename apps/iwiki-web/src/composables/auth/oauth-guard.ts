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
  // 学生组织传承库（/bluehub）已接入真实账号体系：不再作为公开演示路径，
  // 与其他业务路由一样要求登录。Keep the segment boundary so other routes remain protected.
  return (
    path.startsWith('/oauth/callback') ||
    path === '/login' ||
    path.startsWith('/join-org')
  );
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
