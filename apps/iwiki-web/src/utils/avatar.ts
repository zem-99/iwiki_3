/** OAuth 返回的头像 URL，原样用于 img src */
export function normalizeAvatarUrl(url?: string | null): string | undefined {
  const direct = url?.trim();
  if (!direct) return undefined;
  if (direct.startsWith('//')) return `https:${direct}`;
  return direct;
}
