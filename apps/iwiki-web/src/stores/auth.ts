import { ref, computed } from 'vue';
import { defineStore } from 'pinia';
import { api } from '@/services/api';
import { getToken, onSessionExpired } from '@/services/auth-token';
import {
  persistAuth,
  clearPersistedAuth,
  loadPersistedUser,
  savePendingOrgLogin,
} from '@/composables/auth/oauth-session';
import { useWikiStore } from '@/stores/wiki';
import { useAiHomeChatStore } from '@/stores/ai-home-chat';
import { useOnboardingStore } from '@/stores/onboarding';

export const useAuthStore = defineStore('auth', () => {
  const user = ref<import('@/composables/auth/oauth-session').SessionUser | null>(null);
  const loading = ref(false);
  const oauthApp = ref<{ appName?: string; appIcon?: string; description?: string } | null>(null);

  const isLoggedIn = computed(() => Boolean(getToken() && user.value));

  async function loadOAuthConfig() {
    try {
      oauthApp.value = await api.getOAuthConfig();
    } catch {
      oauthApp.value = null;
    }
  }

  async function startOAuthLogin() {
    const { authorizeUrl } = await api.getOAuthLoginUrl();
    window.location.href = authorizeUrl;
  }

  async function completeOAuthLogin(code: string, state: string) {
    loading.value = true;
    try {
      const tokenRes = await api.oauthExchangeToken(code, state);
      const info = await api.oauthFetchUserInfo(tokenRes.sessionId);

      // 多组织：SSO 已验明身份，但必须由用户选择进入哪个组织后才签发会话
      if (info.requiresOrgSelection || !info.token || !info.user) {
        const organizations = info.organizations ?? [];
        if (!info.pendingToken || !organizations.length) {
          throw new Error('组织信息缺失，请重新登录');
        }
        savePendingOrgLogin({
          pendingToken: info.pendingToken,
          organizations,
          profile: {
            userId: String(info.profile.userId ?? ''),
            name: info.profile.name,
            email: info.profile.email,
            avatarUrl: info.profile.avatarUrl,
          },
        });
        return {
          user: null,
          profile: info.profile,
          oauth: tokenRes,
          requiresOrgSelection: true as const,
          requiresOrganizationJoin: false as const,
          organizations,
        };
      }

      persistAuth(info.token, info.user);
      user.value = info.user;
      return {
        user: info.user,
        profile: info.profile,
        oauth: tokenRes,
        requiresOrgSelection: false as const,
        requiresOrganizationJoin: Boolean(info.requiresOrganizationJoin),
        organizations: info.user.organizations ?? [],
      };
    } finally {
      loading.value = false;
    }
  }

  /** 多组织登录第二步：选择组织并换取会话 */
  async function selectOrganization(pendingToken: string, organizationId: string) {
    loading.value = true;
    try {
      const res = await api.selectOrganization(pendingToken, organizationId);
      persistAuth(res.token, res.user);
      user.value = res.user;
      return res;
    } finally {
      loading.value = false;
    }
  }

  /** 已登录用户切换组织（只影响当前设备） */
  async function switchOrganization(organizationId: string) {
    if (user.value?.organizationId === organizationId) return null;
    loading.value = true;
    try {
      const res = await api.switchOrganization(organizationId);
      persistAuth(getToken()!, res.user);
      user.value = res.user;
      useWikiStore().reset();
      return res;
    } finally {
      loading.value = false;
    }
  }

  async function handleOAuthCallback(code: string, state: string) {
    const result = await completeOAuthLogin(code, state);
    return result.user;
  }

  async function restoreSession() {
    if (!getToken()) return false;

    const cached = loadPersistedUser();
    if (cached) {
      user.value = cached;
      return true;
    }

    try {
      const { user: u } = await api.getMe();
      user.value = u;
      persistAuth(getToken()!, u);
      return true;
    } catch {
      clearPersistedAuth();
      user.value = null;
      return false;
    }
  }

  function logout() {
    // 会话在服务端是有状态的：只清本地凭证，别人设备上的登录态还活着，所以先吊销。
    // 失败不阻塞登出（网络断了也要让用户界面退出）。
    api.logout().catch(() => undefined);
    useOnboardingStore().resetForLogout();
    clearPersistedAuth();
    user.value = null;
    useWikiStore().reset();
    useAiHomeChatStore().resetSession();
  }

  // 会话过期 / 被吊销：业务请求拿到 401 时清掉本地登录态，路由守卫随即引导重新登录。
  onSessionExpired(() => {
    if (!getToken()) return;
    useOnboardingStore().resetForLogout();
    clearPersistedAuth();
    user.value = null;
    useWikiStore().reset();
    useAiHomeChatStore().resetSession();
  });

  const organizations = computed(() => user.value?.organizations ?? []);
  const activeOrganization = computed(
    () =>
      organizations.value.find((org) => org.id === user.value?.organizationId) ??
      user.value?.organization ??
      organizations.value[0] ??
      null
  );

  return {
    user,
    loading,
    oauthApp,
    isLoggedIn,
    organizations,
    activeOrganization,
    loadOAuthConfig,
    startOAuthLogin,
    completeOAuthLogin,
    selectOrganization,
    switchOrganization,
    handleOAuthCallback,
    restoreSession,
    logout,
  };
});
