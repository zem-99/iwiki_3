import { setToken, clearToken, getToken } from '@/services/auth-token';
import type { OrganizationSummary } from '@/services/api';

const USER_KEY = 'iwiki-session-user';
const PENDING_ORG_KEY = 'iwiki-pending-org-login';

export type SessionUser = {
  id: string;
  name: string;
  email?: string;
  avatarUrl?: string;
  oauthId?: string;
  ssoSub?: string;
  isPlatformAdmin?: boolean;
  onboardingCompleted?: boolean;
  onboardingStep?: number;
  organizationId?: string;
  organization?: OrganizationSummary | null;
  organizations?: OrganizationSummary[];
};

export function persistAuth(token: string, user: SessionUser) {
  setToken(token);
  sessionStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function loadPersistedUser(): SessionUser | null {
  if (!getToken()) return null;
  const raw = sessionStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SessionUser;
  } catch {
    return null;
  }
}

export function clearPersistedAuth() {
  clearToken();
  sessionStorage.removeItem(USER_KEY);
}

export type PendingOrgLogin = {
  pendingToken: string;
  organizations: OrganizationSummary[];
  profile?: { name: string; email?: string; avatarUrl?: string; userId?: string };
};

/**
 * 多组织登录的中间态：SSO 已验证，但尚未选择进入哪个组织。
 * 短期 token 只放 sessionStorage，5 分钟有效，选择后立即作废。
 */
export function savePendingOrgLogin(value: PendingOrgLogin) {
  sessionStorage.setItem(PENDING_ORG_KEY, JSON.stringify(value));
}

export function loadPendingOrgLogin(): PendingOrgLogin | null {
  const raw = sessionStorage.getItem(PENDING_ORG_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PendingOrgLogin;
    if (!parsed.pendingToken || !Array.isArray(parsed.organizations)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingOrgLogin() {
  sessionStorage.removeItem(PENDING_ORG_KEY);
}
