import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useWikiStore } from '@/stores/wiki';
import { consumeOAuthRedirect } from './oauth-redirect';
import { markOAuthPending, clearOAuthPending } from './oauth-guard';
import { formatOAuthCallbackError } from '@/utils/format';
import { getToken } from '@/services/api';
import { normalizeAvatarUrl } from '@/utils/avatar';

export type OAuthCallbackStep =
  | 'token'
  | 'userinfo'
  | 'bootstrap'
  | 'done'
  | 'error';

export type OAuthProfilePreview = {
  name: string;
  email?: string;
  avatarUrl?: string;
  userId?: string;
  identity?: string;
  scope?: string;
};

const doneCodes = new Set<string>();

export function useOAuthCallback() {
  const route = useRoute();
  const router = useRouter();
  const auth = useAuthStore();
  const wiki = useWikiStore();

  const error = ref('');
  const step = ref<OAuthCallbackStep>('token');
  const statusText = ref('正在换取访问令牌…');
  const profile = ref<OAuthProfilePreview | null>(null);
  const finished = ref(false);

  function setStep(next: OAuthCallbackStep, text: string) {
    step.value = next;
    statusText.value = text;
  }

  async function completeLogin(code: string, state: string) {
    markOAuthPending();

    try {
      setStep('token', '正在换取 access_token…');
      const result = await auth.completeOAuthLogin(code, state);

      profile.value = {
        name: result.profile.name,
        email: result.profile.email,
        userId: result.user.id,
        avatarUrl: normalizeAvatarUrl(result.profile.avatarUrl ?? result.user.avatarUrl),
        identity: result.profile.identity,
        scope: result.oauth.scope,
      };

      setStep('userinfo', `欢迎，${result.profile.name}`);
      auth.user = result.user;

      if (!getToken()) {
        throw new Error('登录状态写入失败');
      }

      setStep('bootstrap', '正在加载工作区…');
      await wiki.bootstrap();

      setStep('done', '登录完成');
      finished.value = true;

      clearOAuthPending();

      const redirect = consumeOAuthRedirect();
      await router.replace(redirect);
    } catch (e) {
      clearOAuthPending();
      throw e;
    }
  }

  function goLogin() {
    clearOAuthPending();
    router.replace({ name: 'login', query: { from: 'callback' } });
  }

  onMounted(async () => {
    const code = route.query.code as string | undefined;
    const state = route.query.state as string | undefined;

    if (!code || !state) {
      step.value = 'error';
      error.value = '授权参数缺失';
      return;
    }

    if (doneCodes.has(code)) return;
    doneCodes.add(code);
    markOAuthPending();

    try {
      await completeLogin(code, state);
    } catch (e) {
      step.value = 'error';
      doneCodes.delete(code);
      error.value = formatOAuthCallbackError(
        e instanceof Error ? e.message : '登录失败'
      );
    }
  });

  return { error, step, statusText, profile, finished, goLogin };
}
