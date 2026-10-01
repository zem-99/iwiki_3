import { ref, computed } from 'vue';
import { defineStore } from 'pinia';
import { getToken, clearToken, api } from '@/services/api';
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
    useOnboardingStore().resetForLogout();
    clearPersistedAuth();
    user.value = null;
    useWikiStore().reset();
    useAiHomeChatStore().resetSession();
  }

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
