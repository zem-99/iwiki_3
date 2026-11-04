import { getUserById } from './permission.js';
import { loadEnvFile } from '../config/load-env.js';

loadEnvFile();

/** 集市站点根地址：历史头像存的是 `/api/...` 相对路径，用它补成绝对地址 */
const MARKET_BASE_URL = (process.env.MARKET_BASE_URL ?? 'https://ssemarket.cn').replace(/\/+$/, '');

export function normalizeAvatarUrl(raw?: string | null): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('/')) {
    return `${MARKET_BASE_URL}${trimmed}`;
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
