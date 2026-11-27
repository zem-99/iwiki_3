import { watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useWikiStore } from '@/stores/wiki';
import { getToken, api } from '@/services/api';
import { loadPersistedUser, clearPersistedAuth, persistAuth } from './oauth-session';
import { isPublicPath } from './oauth-guard';

/** 进站失败的错误信息：把技术措辞换成用户能理解的说法 */
function friendlyBootstrapError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  if (/无法连接后端|Failed to fetch|NetworkError|network|timeout|超时/i.test(msg)) {
    return '网络连接失败，请检查网络后重试';
  }
  return msg || '加载失败，请稍后重试';
}

/**
 * 手机端在 WiFi/4G 之间切换时首个请求很容易失败。
 * 进站是整站入口，一次抖动就让用户停在错误页体验很差，
 * 因此这里先做几次指数退避重试，仍失败才回报错误。
 */
async function bootstrapWithRetry(
  bootstrap: () => Promise<void>,
  setError: (v: string | null) => void,
  attempts = 3
) {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      await bootstrap();
      return;
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : String(e ?? '');
      // 认证类问题重试无意义，交给外层跳登录
      if (msg.includes('用户不存在') || msg.includes('未登录')) throw e;
      if (i < attempts - 1) {
        // 重试期间收敛到加载态，避免错误页闪一下又消失
        setError(null);
        await new Promise((r) => setTimeout(r, 400 * 2 ** i));
      }
    }
  }
  throw lastErr;
}

export function useAppBootstrap() {
  const route = useRoute();
  const router = useRouter();
  const auth = useAuthStore();
  const wiki = useWikiStore();

  async function ensureAuthenticated() {
    const browserPath = window.location.pathname;
    if (isPublicPath(browserPath)) return false;

    /**
     * 单点登出：父域 sse_sso 已失效（401）时本地会话必须跟着失效，
     * 哪怕本地 token 还有效——别的平台登出后这里刷新就要回登录页。
     * 503 / 网络失败（UniSSO 不可达）保留本地会话，不踢人。
     * probe 每次页面加载只跑一次，后续路由切换直接跳过。
     */
    const ssoProbe = await auth.probeSharedSso();
    if (ssoProbe.status === 'expired') {
      auth.clearLocalSession();
      await router.replace({
        name: 'login',
        query: { redirect: route.fullPath, reason: 'session' },
      });
      return false;
    }
    if (ssoProbe.status === 'ok') {
      if (ssoProbe.login.requiresOrgSelection) {
        await router.replace({ name: 'select-org' });
        return false;
      }
      if (ssoProbe.login.requiresOrganizationJoin) {
        await router.replace({ name: 'join-org' });
        return false;
      }
    }

    if (!getToken()) {
      await router.replace({ name: 'login', query: { redirect: route.fullPath } });
      return false;
    }

    if (auth.user) return !redirectIfNoOrganization();

    const cached = loadPersistedUser();
    if (cached) {
      auth.user = cached;
      return !redirectIfNoOrganization();
    }

    const ok = await auth.restoreSession();
    if (!ok) {
      await router.replace({
        name: 'login',
        query: { redirect: route.fullPath, reason: 'session' },
      });
      return false;
    }

    return !redirectIfNoOrganization();
  }

  /** 未加入任何组织的用户不能进工作区，先去申请页 */
  function redirectIfNoOrganization(): boolean {
    const organizations = auth.user?.organizations;
    if (Array.isArray(organizations) && organizations.length === 0) {
      void router.replace({ name: 'join-org' });
      return true;
    }
    return false;
  }

  async function ensureWikiReady() {
    const userId = auth.user?.id;
    if (wiki.initialized && userId && wiki.currentUser.id === userId) {
      try {
        const { user } = await api.getMe();
        if (user.id === userId) {
          wiki.currentUser = { ...wiki.currentUser, ...user };
          auth.user = { ...auth.user!, ...user };
          const token = getToken();
          if (token) persistAuth(token, auth.user!);
        }
      } catch {
        /* ignore profile refresh errors */
      }
      // 用户组可能在本次会话中变动（入组/退组），而文档级权限依赖它；
      // 跟随资料刷新一并更新，避免「服务端已放行但前端不显示编辑入口」
      void wiki.refreshMyTeamIds();
      return;
    }
    if (wiki.initialized && userId && wiki.currentUser.id !== userId) {
      wiki.reset();
    }
    try {
      await bootstrapWithRetry(
        () => wiki.bootstrap(),
        (v) => { wiki.error = v; }
      );
      if (auth.user && wiki.currentUser.id === auth.user.id) {
        const merged = {
          ...auth.user,
          name: wiki.currentUser.name,
          email: wiki.currentUser.email,
          avatarUrl: wiki.currentUser.avatarUrl,
          isPlatformAdmin: wiki.currentUser.isPlatformAdmin,
        };
        auth.user = merged;
        const token = getToken();
        if (token) persistAuth(token, merged);
        if (redirectIfNoOrganization()) return;
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message.includes('用户不存在') || message.includes('未登录')) {
        clearPersistedAuth();
        auth.user = null;
        wiki.reset();
        await router.replace({
          name: 'login',
          query: { redirect: route.fullPath, reason: 'session' },
        });
      }
    }
  }

  async function initApp() {
    await router.isReady();

    const browserPath = window.location.pathname;
    if (isPublicPath(route.path) || isPublicPath(browserPath)) return;

    if (!(await ensureAuthenticated())) return;
    await ensureWikiReady();
  }

  watch(
    () => route.path,
    () => {
      void (async () => {
        await router.isReady();
        const browserPath = window.location.pathname;
        if (!isPublicPath(route.path) && !isPublicPath(browserPath)) {
          await initApp();
        }
      })();
    },
    { immediate: true }
  );

  return { wiki, initApp };
}
