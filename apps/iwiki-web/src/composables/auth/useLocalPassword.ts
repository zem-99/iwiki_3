import { onMounted, ref } from 'vue';
import { api } from '@/services/api';

/**
 * 故障备用密码：只在 UniSSO 不可用时用于登录，平时随时可以预先设置。
 */
export function useLocalPassword() {
  const enabled = ref(false);
  const loading = ref(false);
  const saving = ref(false);
  const error = ref('');
  const saved = ref(false);
  const password = ref('');
  const confirm = ref('');

  async function load() {
    loading.value = true;
    error.value = '';
    try {
      const res = await api.getLocalPasswordStatus();
      enabled.value = res.enabled;
    } catch {
      error.value = '加载备用密码状态失败';
    } finally {
      loading.value = false;
    }
  }

  async function save() {
    error.value = '';
    saved.value = false;
    if (password.value.length < 8) {
      error.value = '密码至少 8 位';
      return;
    }
    if (password.value !== confirm.value) {
      error.value = '两次输入的密码不一致';
      return;
    }
    saving.value = true;
    try {
      const res = await api.setLocalPassword(password.value);
      enabled.value = res.enabled;
      password.value = '';
      confirm.value = '';
      saved.value = true;
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存失败';
    } finally {
      saving.value = false;
    }
  }

  onMounted(load);

  return { enabled, loading, saving, error, saved, password, confirm, save, reload: load };
}
