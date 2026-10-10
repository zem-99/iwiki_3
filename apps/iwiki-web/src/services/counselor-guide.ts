import { apiUrl } from '@/config/api-base';
import { getToken } from '@/services/auth-token';
import type { CounselorGuide } from '@/types/counselor-guide';

export async function loadCounselorGuide(signal: AbortSignal): Promise<CounselorGuide> {
  const token = getToken();
  const response = await fetch(apiUrl('/counselor-guide'), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal,
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(response.status === 401 ? '登录后才能阅读学院分享，请重新登录后再试。' : '暂时无法加载分享内容，请稍后重试。');
  }
  return response.json() as Promise<CounselorGuide>;
}
