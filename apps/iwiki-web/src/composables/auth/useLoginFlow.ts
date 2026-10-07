import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { saveOAuthRedirect } from './oauth-redirect';
import { isOAuthPending } from './oauth-guard';
import { getToken } from '@/services/api';
import { HOME_PATH } from '@/constants/home-sections';

export function useLoginFlow() {
  const auth = useAuthStore();
  const route = useRoute();
  const router = useRouter();
  const error = ref('');
  const loading = ref(false);

  async function startLogin() {
    error.value = '';
    loading.value = true;
    try {
      await auth.startOAuthLogin();
    } finally {
      loading.value = false;
    }
  }

  onMounted(async () => {
    if (isOAuthPending()) return;

    const redirect = (route.query.redirect as string | undefined) || HOME_PATH;

    if (getToken()) {
      await router.replace(redirect);
      return;
    }

    if (route.query.redirect) saveOAuthRedirect(redirect);

    if (route.query.from === 'callback') return;

    try {
      await startLogin();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '无法跳转登录';
    }
  });

  return { error, loading, startLogin };
}
