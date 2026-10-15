import { onMounted, ref } from 'vue';
import { api } from '@/services/api';

export type SessionInfo = {
  id: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  userAgent: string;
  ip: string;
};

/**
 * 把 User-Agent 压成一行能看懂的设备名。
 * 会话 token 现在是有状态、可过期的，用户要能认出「哪台设备还登着」，
 * 原始 UA 太长且全是版本号，没法一眼分辨。
 */
export function summarizeUserAgent(ua: string): string {
  if (!ua) return '未知设备';
  const browser =
    /Edg\/[\d.]+/.test(ua)
      ? 'Edge'
      : /OPR\/[\d.]+|Opera/.test(ua)
        ? 'Opera'
        : /MicroMessenger/.test(ua)
          ? '微信内置浏览器'
          : /CriOS/.test(ua)
            ? 'Chrome (iOS)'
            : /FxiOS/.test(ua)
              ? 'Firefox (iOS)'
              : /Firefox\/[\d.]+/.test(ua)
                ? 'Firefox'
                : /Chrome\/[\d.]+/.test(ua)
                  ? 'Chrome'
                  : /Safari\/[\d.]+/.test(ua)
                    ? 'Safari'
                    : '浏览器';
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : '未知系统';
  return `${browser} · ${os}`;
}

/** 登录时间：绝对时刻，按本地时区显示到分钟 */
export function formatSessionDate(iso: string): string {
  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return '未知时间';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/**
 * 有效期说成人话。会话是滑动续期的，所以「还剩几天」比「哪天到期」更有用：
 * 天天用的登录永远不会到期，只有长期不用的才会。
 */
export function formatSessionExpiry(iso: string): string {
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return '有效期未知';
  const days = Math.ceil((at - Date.now()) / 86_400_000);
  if (days <= 0) return '即将失效';
  if (days <= 3) return `${days} 天后失效`;
  return `剩余 ${days} 天有效（持续使用自动续期）`;
}

/** 相对时间：设备「最近使用」用绝对日期没意义，用户关心的是还活跃吗 */
export function formatSessionActivity(iso: string | null): string {
  if (!iso) return '从未使用';
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return '未知';
  const diff = Date.now() - at;
  if (diff < 60_000) return '刚刚使用';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前使用`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前使用`;
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前使用`;
  return `上次使用 ${iso.slice(0, 10)}`;
}

export function useSessions() {
  const sessions = ref<SessionInfo[]>([]);
  const sessionsLoading = ref(false);
  const sessionsError = ref('');
  const revokeSessionLoading = ref<string | null>(null);
  const logoutAllLoading = ref(false);

  async function loadSessions() {
    sessionsLoading.value = true;
    try {
      const { sessions: list } = await api.getSessions();
      sessions.value = list;
    } catch {
      // 会话列表读失败不影响页面其它部分，留空即可（401 时全局会引导重新登录）
      sessions.value = [];
    } finally {
      sessionsLoading.value = false;
    }
  }

  async function handleRevokeSession(sessionId: string) {
    if (revokeSessionLoading.value) return;
    revokeSessionLoading.value = sessionId;
    sessionsError.value = '';
    try {
      await api.revokeSession(sessionId);
      sessions.value = sessions.value.filter((s) => s.id !== sessionId);
    } catch (e) {
      sessionsError.value = e instanceof Error ? e.message : '下线失败，该设备可能已经下线';
    } finally {
      revokeSessionLoading.value = null;
    }
  }

  /**
   * 全端下线后当前登录态也没了，交给调用方决定后续（通常跳登录页）。
   * 返回吊销的会话数，0 表示本来就没有活跃会话。
   */
  async function handleLogoutAll(): Promise<number> {
    if (logoutAllLoading.value) return 0;
    logoutAllLoading.value = true;
    sessionsError.value = '';
    try {
      const { revoked } = await api.logoutAll();
      sessions.value = [];
      return revoked;
    } catch (e) {
      sessionsError.value = e instanceof Error ? e.message : '全端下线失败';
      return 0;
    } finally {
      logoutAllLoading.value = false;
    }
  }

  onMounted(loadSessions);

  return {
    sessions,
    sessionsLoading,
    sessionsError,
    revokeSessionLoading,
    logoutAllLoading,
    loadSessions,
    handleRevokeSession,
    handleLogoutAll,
  };
}
