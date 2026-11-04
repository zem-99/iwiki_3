import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useWikiStore } from '@/stores/wiki';
import { saveOAuthRedirect, consumeOAuthRedirect } from './oauth-redirect';
import { getToken } from '@/services/api';
import { HOME_PATH } from '@/constants/home-sections';

/**
 * 静默 SSO 等待上界：慢链路或 UniSSO 抖动时，超过该时长先展示表单，
 * 静默流程在后台继续；成功结果晚到且用户未输入时仍会完成跳转。
 */
const SSO_TRY_WAIT_MS = 4000;

/**
 * 邮箱+密码登录（无感，不跳转 UniSSO）。
 *
 * 后端用 client 凭据到 UniSSO 校验；UniSSO 不可用时自动降级本地备用密码，
 * 前端无需感知主/兜底模式的切换。
 */
export function usePasswordLogin() {
  const auth = useAuthStore();
  const wiki = useWikiStore();
  const route = useRoute();
  const router = useRouter();
  const email = ref('');
  const password = ref('');
  const error = ref('');
  const loading = ref(false);
  /** 静默 SSO 尝试中：登录页先显示检查状态，失败再展示表单 */
  const ssoTrying = ref(false);

  /**
   * 静默登录成功后的跳转，与密码登录一致。任何失败都不提示，
   * 直接留在登录页展示表单。
   */
  async function enterAfterSilentSso(result: Awaited<ReturnType<typeof auth.trySilentSso>>) {
    if (!result) return;
    // 表单已开始输入：放弃晚到的静默跳转，交给密码登录
    if (email.value.trim() || password.value) return;
    try {
      if (result.requiresOrgSelection) {
        await router.replace({ name: 'select-org' });
        return;
      }
      if (result.requiresOrganizationJoin) {
        await router.replace({ name: 'join-org' });
        return;
      }
      if (!result.user) return;
      await wiki.bootstrap();
      await router.replace(consumeOAuthRedirect());
    } catch {
      /* 静默失败：保留表单 */
    }
  }

  async function trySilentSso() {
    ssoTrying.value = true;
    try {
      // 不让“正在检查统一登录状态”无限转圈：到达上界先放表单，
      // 静默流程后台继续，晚到的成功结果仍会跳转。
      await Promise.race([
        auth.trySilentSso().then(result => enterAfterSilentSso(result)),
        new Promise<void>(resolve => setTimeout(resolve, SSO_TRY_WAIT_MS)),
      ]);
    } catch {
      /* 静默失败：保留表单 */
    } finally {
      ssoTrying.value = false;
    }
  }

  async function submit() {
    if (!email.value.trim() || !password.value) {
      error.value = '请输入邮箱和密码';
      return;
    }
    loading.value = true;
    error.value = '';
    try {
      const result = await auth.loginWithPassword(email.value.trim(), password.value);
      if (result.requiresOrgSelection) {
        await router.replace({ name: 'select-org' });
        return;
      }
      if (result.requiresOrganizationJoin) {
        await router.replace({ name: 'join-org' });
        return;
      }
      if (!result.user) throw new Error('登录状态写入失败');
      await wiki.bootstrap();
      await router.replace(consumeOAuthRedirect());
    } catch (e) {
      error.value = e instanceof Error ? e.message : '登录失败';
    } finally {
      loading.value = false;
    }
  }

  onMounted(() => {
    const redirect = (route.query.redirect as string | undefined) || HOME_PATH;
    if (getToken()) {
      void router.replace(redirect);
      return;
    }
    if (route.query.redirect) saveOAuthRedirect(redirect);
    void trySilentSso();
  });

  return { email, password, error, loading, ssoTrying, submit };
}
