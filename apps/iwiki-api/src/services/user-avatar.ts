import { getUserById } from './permission.js';
import { oauthConfig } from '../config/oauth.js';

export function normalizeAvatarUrl(raw?: string | null): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('/')) {
    const base = oauthConfig.apiBaseUrl.replace(/\/$/, '');
    return `${base}${trimmed}`;
  }
  return trimmed;
}

export function getUserAvatarUrl(userId: string): string | undefined {
  const user = getUserById(userId);
  return normalizeAvatarUrl(user?.avatarUrl);
}

export async function proxyUserAvatar(userId: string): Promise<Response | null> {
  const url = getUserAvatarUrl(userId);
  if (!url) return null;

  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SoftLab-iWiki/1.0', Accept: 'image/*' },
    });
    if (!res.ok) return null;
    return res;
  } catch {
    return null;
  }
}
