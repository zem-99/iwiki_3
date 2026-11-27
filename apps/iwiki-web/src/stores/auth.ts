import { ref, computed } from 'vue';
import { defineStore } from 'pinia';
import { api, ApiError, type LoginResponse } from '@/services/api';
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

  const isLoggedIn = computed(() => Boolean(getToken() && user.value));

  /**
   * 登录结果的统一落地：多组织 → 存 pending；单组织 → 直接签发会话；
   * 无组织 → 会话可用但前端要引导去申请加入。
   */
  function applyLoginInfo(info: LoginResponse) {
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
      requiresOrgSelection: false as const,
      requiresOrganizationJoin: Boolean(info.requiresOrganizationJoin),
      organizations: info.user.organizations ?? [],
    };
  }

  /**
   * 邮箱+密码登录（无感）：后端用 client 凭据到 UniSSO 校验，UniSSO
   * 不可用时自动降级本地备用密码。结果形态统一走 applyLoginInfo。
   */
  async function loginWithPassword(email: string, password: string) {
    loading.value = true;
    try {
      const info = await api.login(email, password);
      return applyLoginInfo(info);
    } finally {
      loading.value = false;
    }
  }

  /**
   * 共享 SSO Cookie 探测（每次页面加载最多一次，boot 与登录页共用）。
   *
   * - ok：本地会话被 SSO 身份覆盖（同/不同用户都成立），多组织/无组织形态照常返回；
   * - expired（401 no_sso / invalid_sso）：父域会话已不存在——单点登出的信号，
   *   调用方应清掉本地会话回登录页；
   * - unavailable（无 Cookie 以外的失败：503 / 网络等）：UniSSO 不可达，
   *   保留本地会话，不要把用户踢下线。
   */
  let ssoProbed = false;
  type SharedSsoOutcome =
    | { status: 'ok'; login: ReturnType<typeof applyLoginInfo> }
    | { status: 'expired' }
    | { status: 'unavailable' };
  async function probeSharedSso(): Promise<SharedSsoOutcome> {
    if (ssoProbed) return { status: 'unavailable' };
    ssoProbed = true;
    try {
      const info = await api.trySso();
      const login = applyLoginInfo(info);
      // 多组织中间态不落正式 token：本地若有旧 token 会遮住 pending 流程，清掉
      if (!login.user) clearPersistedAuth();
      return { status: 'ok', login };
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return { status: 'expired' };
      return { status: 'unavailable' };
    }
  }

  /** 登录页的静默尝试：任何失败都返回 null，展示原表单不弹错 */
  async function trySilentSso() {
    const outcome = await probeSharedSso();
    return outcome.status === 'ok' ? outcome.login : null;
  }

  /** 清本地登录态（父域会话已失效时的单点登出落点） */
  function clearLocalSession() {
    useOnboardingStore().resetForLogout();
    clearPersistedAuth();
    user.value = null;
    useWikiStore().reset();
    useAiHomeChatStore().resetSession();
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
    isLoggedIn,
    organizations,
    activeOrganization,
    loginWithPassword,
    trySilentSso,
    probeSharedSso,
    clearLocalSession,
    selectOrganization,
    switchOrganization,
    restoreSession,
    logout,
  };
});
