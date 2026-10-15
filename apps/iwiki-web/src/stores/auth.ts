import { ref, computed } from 'vue';
import { defineStore } from 'pinia';
import { api } from '@/services/api';
import { getToken, onSessionExpired } from '@/services/auth-token';
import { persistAuth, clearPersistedAuth, loadPersistedUser } from '@/composables/auth/oauth-session';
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
      const { token, user: u, profile } = await api.oauthFetchUserInfo(tokenRes.sessionId);
      persistAuth(token, u);
      user.value = u;
      return { user: u, profile, oauth: tokenRes };
    } finally {
      loading.value = false;
    }
  }

  async function handleOAuthCallback(code: string, state: string) {
    const { user: u } = await completeOAuthLogin(code, state);
    return u;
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

  return {
    user,
    loading,
    oauthApp,
    isLoggedIn,
    loadOAuthConfig,
    startOAuthLogin,
    completeOAuthLogin,
    handleOAuthCallback,
    restoreSession,
    logout,
  };
});
