/** 应用内路由路径（不含挂载前缀 /iwiki），供 API 返回与 Markdown 站内链 */
export function appPath(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return normalized;
}

/** 邮件等对外链接：PUBLIC_WEB_URL + 路由路径 */
export function publicWebUrl(path: string): string {
  const origin = (process.env.PUBLIC_WEB_URL ?? 'http://localhost:5173').replace(/\/$/, '');
  return `${origin}${appPath(path)}`;
}
