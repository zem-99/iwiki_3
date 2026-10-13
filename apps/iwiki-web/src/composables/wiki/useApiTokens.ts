import { onMounted, ref } from 'vue';
import { api, type ApiTokenInfo } from '@/services/api';

export function useApiTokens() {
  const tokens = ref<ApiTokenInfo[]>([]);
  const tokensLoading = ref(false);
  const tokenName = ref('');
  /** 权限档位：read-write=可写（默认，Obsidian 一键开源开箱即用）/ read=只读 */
  const tokenScope = ref<'read' | 'read-write'>('read-write');
  const createLoading = ref(false);
  const createError = ref('');
  const revokeLoading = ref<string | null>(null);
  /** 创建成功后弹窗展示的明文 token（只显示一次） */
  const createdToken = ref<{ name: string; token: string } | null>(null);
  const showTokenModal = ref(false);
  const tokenCopied = ref(false);

  async function loadTokens() {
    tokensLoading.value = true;
    try {
      const { tokens: list } = await api.listApiTokens();
      tokens.value = list;
    } catch {
      tokens.value = [];
    } finally {
      tokensLoading.value = false;
    }
  }

  async function handleCreateToken() {
    if (createLoading.value || !tokenName.value.trim()) return;
    createLoading.value = true;
    createError.value = '';
    try {
      const { token } = await api.createApiToken(tokenName.value.trim(), tokenScope.value);
      createdToken.value = { name: token.name, token: token.token };
      tokenCopied.value = false;
      showTokenModal.value = true;
      tokenName.value = '';
      tokenScope.value = 'read-write';
      await loadTokens();
    } catch (e) {
      createError.value = e instanceof Error ? e.message : '创建失败';
    } finally {
      createLoading.value = false;
    }
  }

  async function handleRevokeToken(tokenId: string) {
    if (revokeLoading.value) return;
    revokeLoading.value = tokenId;
    try {
      await api.revokeApiToken(tokenId);
      tokens.value = tokens.value.filter((t) => t.id !== tokenId);
    } finally {
      revokeLoading.value = null;
    }
  }

  function closeTokenModal() {
    showTokenModal.value = false;
    createdToken.value = null;
  }

  function markTokenCopied() {
    tokenCopied.value = true;
  }

  onMounted(loadTokens);

  return {
    tokens,
    tokensLoading,
    tokenName,
    tokenScope,
    createLoading,
    createError,
    revokeLoading,
    createdToken,
    showTokenModal,
    tokenCopied,
    handleCreateToken,
    handleRevokeToken,
    closeTokenModal,
    markTokenCopied,
  };
}
