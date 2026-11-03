import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import {
  api,
  type AdminUser,
  type AiApiFormat,
  type AiCustomEndpointInput,
  type AiProviderId,
  type AiSettingsStatus,
  type CodeWikiGitCredentialStatus,
  type CodeWikiUserQuota,
  type DingTalkSettingsStatus,
  type PlatformAdmin,
  type RagSettingsStatus,
} from '@/services/api';
import { useWikiStore, type WikiSpace } from '@/stores/wiki';
import { encryptSecret } from '@/config/crypto';

export type AdminSpaceTreeNode = WikiSpace & { children: AdminSpaceTreeNode[] };

export type FlatAdminSpaceRow = {
  space: WikiSpace;
  depth: number;
};

function buildSpaceTree(spaces: WikiSpace[], parentId: string | null = null): AdminSpaceTreeNode[] {
  return spaces
    .filter((s) => (s.parentId ?? null) === parentId)
    .map((s) => ({
      ...s,
      children: buildSpaceTree(spaces, s.id),
    }));
}

function flattenSpaceTree(nodes: AdminSpaceTreeNode[], depth = 0): FlatAdminSpaceRow[] {
  const rows: FlatAdminSpaceRow[] = [];
  for (const node of nodes) {
    rows.push({ space: node, depth });
    if (node.children.length) rows.push(...flattenSpaceTree(node.children, depth + 1));
  }
  return rows;
}

function emptyCustomEndpointForm(): AiCustomEndpointInput & { apiKey: string } {
  return {
    label: '',
    baseUrl: '',
    apiKey: '',
    model: '',
    format: 'openai',
  };
}

export function useAdminSettings() {
  const router = useRouter();
  const wiki = useWikiStore();

  const loading = ref(true);
  const error = ref<string | null>(null);
  const admins = ref<PlatformAdmin[]>([]);
  const registeredUsers = ref<AdminUser[]>([]);
  const personalSpaces = ref<WikiSpace[]>([]);
  const sharedSpaces = ref<WikiSpace[]>([]);
  const aiSettings = ref<AiSettingsStatus | null>(null);
  const ragSettings = ref<RagSettingsStatus | null>(null);
  const dingtalkSettings = ref<DingTalkSettingsStatus | null>(null);
  const dingtalkClientId = ref('');
  const dingtalkClientSecret = ref('');
  const dingtalkSaving = ref(false);
  const deepseekApiKey = ref('');
  const siliconflowApiKey = ref('');
  const embeddingModel = ref('');
  const rerankModel = ref('');
  const aiSavingProvider = ref<AiProviderId | null>(null);
  const modelAccessSaving = ref(false);
  const defaultModelOptions = computed(() =>
    (aiSettings.value?.models ?? []).filter((model) => model.configured && model.enabled)
  );

  async function saveModelSettings(data: { defaultModel?: string | null; modelsDisabled?: Record<string, boolean> }) {
    if (modelAccessSaving.value) return;
    modelAccessSaving.value = true;
    error.value = null;
    try {
      aiSettings.value = await api.saveAdminAiModelSettings(data);
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存模型设置失败';
    } finally {
      modelAccessSaving.value = false;
    }
  }

  async function changeDefaultModel(event: Event) {
    const select = event.target as HTMLSelectElement;
    await saveModelSettings({ defaultModel: select.value || null });
    select.value = aiSettings.value?.defaultModel ?? '';
  }

  async function changeModelEnabled(modelId: string, event: Event) {
    const input = event.target as HTMLInputElement;
    await saveModelSettings({ modelsDisabled: { [modelId]: !input.checked } });
    input.checked = aiSettings.value?.models?.find((model) => model.id === modelId)?.enabled ?? false;
  }
  // ===== Wiki Agent 工具模式 + search_web（编辑态本地保存，保存时整体提交） =====
  const agentEnabled = ref(false);
  const agentSearchWebEnabled = ref(false);
  const agentSearchWebBaseUrl = ref('');
  /** 输入框仅作写入：留空=保留现有 Key，'__clear__'=清除；回显走 maskedKey */
  const agentSearchWebApiKey = ref('');
  const agentSaving = ref(false);
  const customEndpointForm = ref(emptyCustomEndpointForm());
  const editingCustomEndpointId = ref<string | null>(null);
  const customEndpointSaving = ref(false);
  const customEndpointDeletingId = ref<string | null>(null);
  const ragSaving = ref(false);
  const ragReindexLoading = ref(false);
  const ragReindexJob = ref<{
    id: string;
    status: 'queued' | 'running' | 'done' | 'failed';
    totalPages: number;
    donePages: number;
    chunks: number;
    percent: number;
    currentTitle: string | null;
    error: string | null;
  } | null>(null);
  let ragPollTimer: ReturnType<typeof setInterval> | null = null;

  const concurrency = ref<{
    maxConcurrent: number;
    inFlight: number;
    queued: number;
    envLocked: boolean;
  } | null>(null);
  const concurrencyDraft = ref(32);
  const concurrencySaving = ref(false);

  const userPage = ref(1);
  const userPageSize = ref(20);
  const userTotal = ref(0);
  const userQuery = ref('');
  const usersLoading = ref(false);
  const codeWikiQuota = ref(10);
  const codeWikiQuotaSaving = ref(false);
  const codeWikiUsers = ref<CodeWikiUserQuota[]>([]);
  const codeWikiUserFilter = ref('');
  const codeWikiUserSavingId = ref<string | null>(null);
  const codeWikiUserDraft = ref<Record<string, string>>({});
  const codeWikiGitCred = ref<CodeWikiGitCredentialStatus | null>(null);
  const codeWikiGiteeUsername = ref('');
  const codeWikiGiteeSecret = ref('');
  const codeWikiGitCredSaving = ref(false);
  const pageLookupId = ref('');
  const pageLookup = ref<{
    page: import('@/stores/wiki').WikiPage;
    space: import('@/stores/wiki').WikiSpace;
    childCount: number;
  } | null>(null);
  const pageLookupLoading = ref(false);
  const pageDeleteLoading = ref(false);
  const newAdminOAuthId = ref('');
  const adminSaving = ref(false);

  const spaceForm = ref({
    name: '',
    description: '',
    visibility: 'public' as const,
    parentId: '' as string,
  });
  const editingSpaceId = ref<string | null>(null);
  const editSpaceForm = ref({
    name: '',
    description: '',
    visibility: 'public' as WikiSpace['visibility'],
  });

  const sharedSpaceTree = computed(() => buildSpaceTree(sharedSpaces.value));
  const flatSharedSpaces = computed(() => flattenSpaceTree(sharedSpaceTree.value));

  const parentSpaceOptions = computed(() =>
    flatSharedSpaces.value.map(({ space, depth }) => ({
      value: space.id,
      label: `${'　'.repeat(depth)}${depth > 0 ? '↳ ' : ''}${space.name}`,
    }))
  );

  const userNameById = computed(() => {
    const map = new Map<string, string>();
    for (const user of registeredUsers.value) {
      map.set(user.id, user.name);
    }
    return map;
  });

  const filteredCodeWikiUsers = computed(() => {
    const q = codeWikiUserFilter.value.trim().toLowerCase();
    if (!q) return codeWikiUsers.value;
    return codeWikiUsers.value.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        u.userId.toLowerCase().includes(q)
    );
  });

  function applyCodeWikiUsers(users: CodeWikiUserQuota[]) {
    codeWikiUsers.value = users;
    const draft: Record<string, string> = {};
    for (const u of users) {
      if (u.unlimited) {
        draft[u.userId] = '';
      } else {
        draft[u.userId] = String(u.quota ?? codeWikiQuota.value);
      }
    }
    codeWikiUserDraft.value = draft;
  }

  function ownerLabel(space: WikiSpace) {
    if (!space.ownerId) return '未知用户';
    return userNameById.value.get(space.ownerId) ?? space.ownerId;
  }

  async function loadRegisteredUsers(opts?: { page?: number; q?: string }) {
    if (opts?.page != null) userPage.value = opts.page;
    if (opts?.q != null) userQuery.value = opts.q;
    usersLoading.value = true;
    try {
      const offset = (userPage.value - 1) * userPageSize.value;
      const res = await api.listAdminUsers({
        q: userQuery.value,
        limit: userPageSize.value,
        offset,
      });
      registeredUsers.value = res.users;
      userTotal.value = res.total;
    } finally {
      usersLoading.value = false;
    }
  }

  async function refresh() {
    loading.value = true;
    error.value = null;
    try {
      const [adminRes, orgRes, aiRes, ragRes, dingtalkRes, cwRes, concRes] = await Promise.all([
        api.listPlatformAdmins(),
        api.getAdminOrg(),
        api.getAdminAiSettings(),
        api.getAdminRagSettings(),
        api.getAdminDingTalkSettings(),
        api.getAdminCodeWikiSettings(),
        api.getAdminConcurrency().catch(() => null),
      ]);
      admins.value = adminRes.admins;
      personalSpaces.value = orgRes.personalSpaces;
      sharedSpaces.value = orgRes.sharedSpaces;
      aiSettings.value = aiRes;
      agentEnabled.value = aiRes.agent?.agentEnabled ?? false;
      agentSearchWebEnabled.value = aiRes.agent?.searchWeb.enabled ?? false;
      agentSearchWebBaseUrl.value = aiRes.agent?.searchWeb.baseUrl ?? '';
      agentSearchWebApiKey.value = '';
      contextWindowDefault.value = aiRes.contextWindows?.default ?? 32768;
      contextWindowModels.value = { ...(aiRes.contextWindows?.models ?? {}) };
      ragSettings.value = ragRes;
      dingtalkSettings.value = dingtalkRes;
      dingtalkClientId.value = dingtalkRes.clientId;
      dingtalkClientSecret.value = '';
      embeddingModel.value = ragRes.embeddingModel;
      rerankModel.value = ragRes.rerankModel;
      codeWikiQuota.value = cwRes.defaultQuota;
      applyCodeWikiUsers(cwRes.users || []);
      codeWikiGitCred.value = cwRes.gitCredentials?.gitee ?? null;
      if (concRes) {
        concurrency.value = concRes;
        concurrencyDraft.value = concRes.maxConcurrent;
      }
      await Promise.all([loadRegisteredUsers({ page: 1 }), wiki.bootstrap()]);
      const active = await api.getAdminRagReindexStatus().catch(() => ({ job: null }));
      if (active.job && (active.job.status === 'queued' || active.job.status === 'running')) {
        ragReindexJob.value = active.job;
        startRagPoll(active.job.id);
      }
    } catch (e) {
      error.value = e instanceof Error ? e.message : '加载失败';
    } finally {
      loading.value = false;
    }
  }

  async function addAdmin() {
    const oauthId = newAdminOAuthId.value.trim();
    if (!oauthId) return;
    adminSaving.value = true;
    error.value = null;
    try {
      const { admins: list } = await api.addPlatformAdmin(oauthId);
      admins.value = list;
      newAdminOAuthId.value = '';
    } catch (e) {
      error.value = e instanceof Error ? e.message : '添加失败';
    } finally {
      adminSaving.value = false;
    }
  }

  async function removeAdmin(oauthId: string) {
    if (!confirm(`确定移除 OAuth ID ${oauthId} 的管理员权限？`)) return;
    adminSaving.value = true;
    error.value = null;
    try {
      const { admins: list } = await api.removePlatformAdmin(oauthId);
      admins.value = list;
    } catch (e) {
      error.value = e instanceof Error ? e.message : '移除失败';
    } finally {
      adminSaving.value = false;
    }
  }

  async function createSpace() {
    if (!spaceForm.value.name.trim()) return;
    error.value = null;
    try {
      await api.createAdminSpace({
        name: spaceForm.value.name,
        description: spaceForm.value.description,
        visibility: spaceForm.value.visibility,
        parentId: spaceForm.value.parentId.trim() || null,
      });
      spaceForm.value = { name: '', description: '', visibility: 'public', parentId: '' };
      await refresh();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '创建空间失败';
    }
  }

  function startEditSpace(space: WikiSpace) {
    editingSpaceId.value = space.id;
    editSpaceForm.value = {
      name: space.name,
      description: space.description,
      visibility: space.visibility,
    };
  }

  async function saveSpace() {
    if (!editingSpaceId.value) return;
    error.value = null;
    try {
      await api.updateAdminSpace(editingSpaceId.value, editSpaceForm.value);
      editingSpaceId.value = null;
      await refresh();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存空间失败';
    }
  }

  async function deleteSpace(spaceId: string) {
    if (!confirm('确定删除该空间？需先删除其下所有子空间与文档。')) return;
    error.value = null;
    try {
      await api.deleteAdminSpace(spaceId);
      await refresh();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '删除空间失败';
    }
  }

  async function saveAiKey(provider: AiProviderId) {
    const key = deepseekApiKey.value.trim();
    if (!key) return;
    aiSavingProvider.value = provider;
    error.value = null;
    try {
      // 公钥加密后传输，明文不落到请求体里
      const encrypted = await encryptSecret(key);
      aiSettings.value = await api.saveAdminAiSettings(encrypted, provider);
      deepseekApiKey.value = '';
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存 API Key 失败';
    } finally {
      aiSavingProvider.value = null;
    }
  }

  async function clearAiKey(provider: AiProviderId) {
    const label = 'DeepSeek';
    if (!confirm(`确定清除已保存的 ${label} API Key？`)) return;
    aiSavingProvider.value = provider;
    error.value = null;
    try {
      aiSettings.value = await api.clearAdminAiSettings(provider);
      deepseekApiKey.value = '';
    } catch (e) {
      error.value = e instanceof Error ? e.message : '清除失败';
    } finally {
      aiSavingProvider.value = null;
    }
  }

  /** 保存 Wiki Agent 开关 + search_web 配置（§2/§3，管理后台「AI 问答」页） */
  async function saveAgentSettings() {
    agentSaving.value = true;
    error.value = null;
    try {
      const keyInput = agentSearchWebApiKey.value.trim();
      const encryptedKey = keyInput && keyInput !== '__clear__' ? await encryptSecret(keyInput) : keyInput;
      aiSettings.value = await api.saveAdminAgentSettings({
        agentEnabled: agentEnabled.value,
        searchWeb: {
          enabled: agentSearchWebEnabled.value,
          baseUrl: agentSearchWebBaseUrl.value.trim(),
          apiKey: encryptedKey || undefined,
        },
      });
      agentEnabled.value = aiSettings.value.agent?.agentEnabled ?? agentEnabled.value;
      agentSearchWebApiKey.value = '';
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存 Agent 配置失败';
    } finally {
      agentSaving.value = false;
    }
  }

  /* ---- Agent 上下文窗口（达到 95% 触发压缩并沉淀个人知识库） ---- */
  const contextWindowDefault = ref(32768);
  const contextWindowModels = ref<Record<string, number>>({});
  const contextWindowSaving = ref(false);

  function syncContextWindowInputs() {
    contextWindowDefault.value = aiSettings.value?.contextWindows?.default ?? 32768;
    contextWindowModels.value = { ...(aiSettings.value?.contextWindows?.models ?? {}) };
  }

  async function saveContextWindows() {
    contextWindowSaving.value = true;
    error.value = null;
    try {
      const models: Record<string, number> = {};
      for (const [id, tokens] of Object.entries(contextWindowModels.value)) {
        const n = Number(tokens);
        if (Number.isFinite(n) && n >= 1024) models[id] = Math.floor(n);
      }
      aiSettings.value = await api.saveAdminContextWindows({
        default: Math.max(1024, Math.floor(Number(contextWindowDefault.value) || 32768)),
        models,
      });
      syncContextWindowInputs();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存上下文窗口失败';
    } finally {
      contextWindowSaving.value = false;
    }
  }

  function contextWindowFor(modelId: string): number {
    return contextWindowModels.value[modelId] ?? contextWindowDefault.value;
  }

  function setContextWindowFor(modelId: string, tokens: number) {
    const n = Math.floor(Number(tokens));
    if (Number.isFinite(n) && n >= 1024 && n !== contextWindowDefault.value) {
      contextWindowModels.value[modelId] = n;
    } else {
      delete contextWindowModels.value[modelId];
    }
  }

  async function setModelEnabledForUsers(modelId: string, enabled: boolean) {
    if (!aiSettings.value?.models) return;
    modelAccessSaving.value = true;
    error.value = null;
    try {
      aiSettings.value = await api.saveAdminAiModelUserAccess({ [modelId]: enabled });
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存模型开关失败';
    } finally {
      modelAccessSaving.value = false;
    }
  }

  function resetCustomEndpointForm() {
    editingCustomEndpointId.value = null;
    customEndpointForm.value = emptyCustomEndpointForm();
  }

  function startEditCustomEndpoint(id: string) {
    const item = aiSettings.value?.customEndpoints?.find((ep) => ep.id === id);
    if (!item) return;
    editingCustomEndpointId.value = id;
    customEndpointForm.value = {
      label: item.label,
      baseUrl: item.baseUrl,
      apiKey: '',
      model: item.model,
      format: item.format,
    };
  }

  function onCustomFormatChange(format: AiApiFormat) {
    customEndpointForm.value.format = format;
    if (format === 'vllm' && !customEndpointForm.value.baseUrl.trim()) {
      customEndpointForm.value.baseUrl = 'http://127.0.0.1:8000/v1';
    }
  }

  async function saveCustomEndpoint() {
    const form = customEndpointForm.value;
    if (!form.label.trim() || !form.baseUrl.trim() || !form.model.trim()) {
      error.value = '请填写显示名称、Base URL 与 Model';
      return;
    }
    if (form.format === 'openai' && !editingCustomEndpointId.value && !form.apiKey.trim()) {
      error.value = 'OpenAI 兼容格式需要填写 API Key';
      return;
    }
    customEndpointSaving.value = true;
    error.value = null;
    try {
      const payload: AiCustomEndpointInput = {
        label: form.label.trim(),
        baseUrl: form.baseUrl.trim(),
        model: form.model.trim(),
        format: form.format,
        apiKey: form.apiKey.trim() ? await encryptSecret(form.apiKey) : undefined,
      };
      if (editingCustomEndpointId.value) {
        aiSettings.value = await api.updateAdminAiCustomEndpoint(
          editingCustomEndpointId.value,
          payload
        );
      } else {
        aiSettings.value = await api.createAdminAiCustomEndpoint(payload);
      }
      resetCustomEndpointForm();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存自定义 AI 配置失败';
    } finally {
      customEndpointSaving.value = false;
    }
  }

  async function deleteCustomEndpoint(id: string) {
    const item = aiSettings.value?.customEndpoints?.find((ep) => ep.id === id);
    if (!item) return;
    if (!confirm(`确定删除自定义配置「${item.label}」？`)) return;
    customEndpointDeletingId.value = id;
    error.value = null;
    try {
      aiSettings.value = await api.deleteAdminAiCustomEndpoint(id);
      if (editingCustomEndpointId.value === id) resetCustomEndpointForm();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '删除失败';
    } finally {
      customEndpointDeletingId.value = null;
    }
  }

  async function saveRagSettings() {
    ragSaving.value = true;
    error.value = null;
    try {
      ragSettings.value = await api.saveAdminRagSettings({
        apiKey: siliconflowApiKey.value.trim()
          ? await encryptSecret(siliconflowApiKey.value)
          : undefined,
        embeddingModel: embeddingModel.value.trim() || undefined,
        rerankModel: rerankModel.value.trim() || undefined,
      });
      embeddingModel.value = ragSettings.value.embeddingModel;
      rerankModel.value = ragSettings.value.rerankModel;
      siliconflowApiKey.value = '';
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存 RAG 配置失败';
    } finally {
      ragSaving.value = false;
    }
  }

  async function clearRagKey() {
    if (!confirm('确定清除已保存的 SiliconFlow API Key？')) return;
    ragSaving.value = true;
    error.value = null;
    try {
      ragSettings.value = await api.clearAdminRagSettings();
      siliconflowApiKey.value = '';
    } catch (e) {
      error.value = e instanceof Error ? e.message : '清除失败';
    } finally {
      ragSaving.value = false;
    }
  }

  async function saveDingTalkSettings() {
    dingtalkSaving.value = true;
    error.value = null;
    try {
      dingtalkSettings.value = await api.saveAdminDingTalkSettings({
        clientId: dingtalkClientId.value.trim(),
        clientSecret: dingtalkClientSecret.value.trim() ? await encryptSecret(dingtalkClientSecret.value.trim()) : undefined,
      });
      dingtalkClientId.value = dingtalkSettings.value.clientId;
      dingtalkClientSecret.value = '';
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存钉钉配置失败';
    } finally {
      dingtalkSaving.value = false;
    }
  }

  async function clearDingTalkSettings() {
    if (!confirm('确定清除钉钉机器人凭证？清除后需要重启 API，机器人将停止接收消息。')) return;
    dingtalkSaving.value = true;
    error.value = null;
    try {
      dingtalkSettings.value = await api.clearAdminDingTalkSettings();
      dingtalkClientId.value = '';
      dingtalkClientSecret.value = '';
    } catch (e) {
      error.value = e instanceof Error ? e.message : '清除钉钉配置失败';
    } finally {
      dingtalkSaving.value = false;
    }
  }

  /** 【全站权限强制重置】按空间类型归位可见性，清空页面白名单/组授权（破坏性，需确认） */
  const fixNotesLoading = ref(false);
  const fixNotesResult = ref<string>('');
  async function fixAgentNotes() {
    const ok = window.confirm(
      '将强制重置全站文档权限：\n' +
        '· 个人空间文档 → 仅本人可见（已分享的人全部移除）\n' +
        '· 用户组团队空间文档 → 团队内可见\n' +
        '· 公开空间文档 → 公开\n' +
        '· 所有页面白名单与用户组授权清空（private 文档恢复创建者与协作者）\n\n' +
        '该操作不可撤销，确定继续？'
    );
    if (!ok) return;
    fixNotesLoading.value = true;
    error.value = null;
    try {
      const stats = await api.resetAllPermissions();
      fixNotesResult.value =
        `已重置：个人空间 ${stats.personal} 篇 → 私有，团队空间 ${stats.team} 篇 → 团队可见，公开空间 ${stats.publicSpace} 篇 → 公开；` +
        `白名单 ${stats.whitelistBefore} → ${stats.whitelistAfter} 条，组授权清除 ${stats.teamGrantsCleared} 条`;
    } catch (e) {
      error.value = e instanceof Error ? e.message : '重置失败';
    } finally {
      fixNotesLoading.value = false;
    }
  }

  async function reindexRag() {
    if (!confirm('将在后台重建全部文档的向量索引，可在本页查看进度。继续？')) return;
    ragReindexLoading.value = true;
    error.value = null;
    try {
      const res = await api.reindexAdminRag();
      ragReindexJob.value = res.job;
      startRagPoll(res.job.id);
    } catch (e) {
      error.value = e instanceof Error ? e.message : '重建索引失败';
      ragReindexLoading.value = false;
    }
  }

  function stopRagPoll() {
    if (ragPollTimer) {
      clearInterval(ragPollTimer);
      ragPollTimer = null;
    }
    ragReindexLoading.value = false;
  }

  function startRagPoll(jobId: string) {
    stopRagPoll();
    ragReindexLoading.value = true;
    ragPollTimer = setInterval(async () => {
      try {
        const res = await api.getAdminRagReindexJob(jobId);
        ragReindexJob.value = res.job;
        if (res.job.status === 'done' || res.job.status === 'failed') {
          stopRagPoll();
          if (res.job.status === 'done') {
            ragSettings.value = await api.getAdminRagSettings();
          } else if (res.job.error) {
            error.value = res.job.error;
          }
        }
      } catch {
        /* ignore transient */
      }
    }, 1200);
  }

  async function saveConcurrency() {
    concurrencySaving.value = true;
    error.value = null;
    try {
      concurrency.value = await api.saveAdminConcurrency(Number(concurrencyDraft.value));
      concurrencyDraft.value = concurrency.value.maxConcurrent;
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存并发上限失败';
    } finally {
      concurrencySaving.value = false;
    }
  }

  async function saveCodeWikiQuota() {
    codeWikiQuotaSaving.value = true;
    error.value = null;
    try {
      const res = await api.saveAdminCodeWikiSettings(Number(codeWikiQuota.value));
      codeWikiQuota.value = res.defaultQuota;
      if (res.users) applyCodeWikiUsers(res.users);
      else {
        const fresh = await api.getAdminCodeWikiSettings();
        applyCodeWikiUsers(fresh.users || []);
      }
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存 CodeWiki 配额失败';
    } finally {
      codeWikiQuotaSaving.value = false;
    }
  }

  async function saveCodeWikiUserQuota(userId: string) {
    const row = codeWikiUsers.value.find((u) => u.userId === userId);
    if (!row || row.unlimited) return;
    const raw = (codeWikiUserDraft.value[userId] ?? '').trim();
    const n = Number(raw);
    if (!raw || !Number.isFinite(n) || n < 1) {
      error.value = '请输入有效的配额数字（至少 1）';
      return;
    }
    codeWikiUserSavingId.value = userId;
    error.value = null;
    try {
      const res = await api.saveAdminCodeWikiUserQuota(userId, Math.floor(n));
      codeWikiQuota.value = res.defaultQuota;
      applyCodeWikiUsers(res.users || []);
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存用户配额失败';
    } finally {
      codeWikiUserSavingId.value = null;
    }
  }

  async function clearCodeWikiUserQuota(userId: string) {
    const row = codeWikiUsers.value.find((u) => u.userId === userId);
    if (!row || row.unlimited || !row.hasOverride) return;
    codeWikiUserSavingId.value = userId;
    error.value = null;
    try {
      const res = await api.saveAdminCodeWikiUserQuota(userId, null);
      codeWikiQuota.value = res.defaultQuota;
      applyCodeWikiUsers(res.users || []);
    } catch (e) {
      error.value = e instanceof Error ? e.message : '清除用户配额失败';
    } finally {
      codeWikiUserSavingId.value = null;
    }
  }

  async function saveCodeWikiGitCredentials() {
    const username = codeWikiGiteeUsername.value.trim();
    const secret = codeWikiGiteeSecret.value.trim();
    if (!username || !secret) {
      error.value = '请填写 Gitee 用户名和密码（或私人令牌）';
      return;
    }
    codeWikiGitCredSaving.value = true;
    error.value = null;
    try {
      const res = await api.saveAdminCodeWikiGitCredentials(
        username,
        await encryptSecret(secret)
      );
      codeWikiGitCred.value = res.gitCredentials.gitee;
      codeWikiGiteeSecret.value = '';
      if (res.users) applyCodeWikiUsers(res.users);
    } catch (e) {
      error.value = e instanceof Error ? e.message : '保存 Gitee 账号失败';
    } finally {
      codeWikiGitCredSaving.value = false;
    }
  }

  async function clearCodeWikiGitCredentials() {
    if (!confirm('确定清除已保存的平台 Gitee 拉取账号？')) return;
    codeWikiGitCredSaving.value = true;
    error.value = null;
    try {
      const res = await api.clearAdminCodeWikiGitCredentials();
      codeWikiGitCred.value = res.gitCredentials.gitee;
      codeWikiGiteeUsername.value = '';
      codeWikiGiteeSecret.value = '';
      if (res.users) applyCodeWikiUsers(res.users);
    } catch (e) {
      error.value = e instanceof Error ? e.message : '清除失败';
    } finally {
      codeWikiGitCredSaving.value = false;
    }
  }

  async function lookupPage() {
    const id = pageLookupId.value.trim();
    if (!id) return;
    pageLookupLoading.value = true;
    error.value = null;
    pageLookup.value = null;
    try {
      pageLookup.value = await api.getAdminPage(id);
    } catch (e) {
      error.value = e instanceof Error ? e.message : '查询失败';
    } finally {
      pageLookupLoading.value = false;
    }
  }

  async function deletePageById() {
    const id = pageLookupId.value.trim();
    if (!id || !pageLookup.value) return;
    const { page, childCount } = pageLookup.value;
    const hint =
      childCount > 0
        ? `将同时移入 ${childCount} 篇子文档。`
        : '';
    if (!confirm(`确定将文档「${page.title}」（${id}）移入回收站？${hint}可在个人主页的「回收站」中恢复。`)) return;

    pageDeleteLoading.value = true;
    error.value = null;
    try {
      await api.deleteAdminPage(id);
      pageLookup.value = null;
      pageLookupId.value = '';
      await wiki.bootstrap();
    } catch (e) {
      error.value = e instanceof Error ? e.message : '删除失败';
    } finally {
      pageDeleteLoading.value = false;
    }
  }

  onMounted(async () => {
    // 深链直接打开 /admin 时，App 启动的 bootstrap 可能还没跑完，
    // 先等它就绪再判断权限，否则会误判为「非管理员」被弹回首页
    await wiki.ensureInitialized().catch(() => undefined);
    if (!wiki.isPlatformAdmin) {
      router.replace({ name: 'spaces' });
      return;
    }
    await refresh();
  });

  return {
    wiki,
    loading,
    error,
    admins,
    registeredUsers,
    personalSpaces,
    sharedSpaces,
    flatSharedSpaces,
    parentSpaceOptions,
    ownerLabel,
    aiSettings,
    agentEnabled,
    agentSearchWebEnabled,
    agentSearchWebBaseUrl,
    agentSearchWebApiKey,
    agentSaving,
    ragSettings,
    dingtalkSettings,
    dingtalkClientId,
    dingtalkClientSecret,
    dingtalkSaving,
    saveDingTalkSettings,
    clearDingTalkSettings,
    deepseekApiKey,
    siliconflowApiKey,
    embeddingModel,
    rerankModel,
    aiSavingProvider,
    ragSaving,
    ragReindexLoading,
    ragReindexJob,
    concurrency,
    concurrencyDraft,
    concurrencySaving,
    saveConcurrency,
    userPage,
    userPageSize,
    userTotal,
    userQuery,
    usersLoading,
    loadRegisteredUsers,
    codeWikiQuota,
    codeWikiQuotaSaving,
    codeWikiUsers,
    codeWikiUserFilter,
    codeWikiUserSavingId,
    codeWikiUserDraft,
    filteredCodeWikiUsers,
    saveCodeWikiQuota,
    saveCodeWikiUserQuota,
    clearCodeWikiUserQuota,
    codeWikiGitCred,
    codeWikiGiteeUsername,
    codeWikiGiteeSecret,
    codeWikiGitCredSaving,
    saveCodeWikiGitCredentials,
    clearCodeWikiGitCredentials,
    pageLookupId,
    pageLookup,
    pageLookupLoading,
    pageDeleteLoading,
    newAdminOAuthId,
    adminSaving,
    spaceForm,
    editingSpaceId,
    editSpaceForm,
    addAdmin,
    removeAdmin,
    createSpace,
    startEditSpace,
    saveSpace,
    deleteSpace,
    saveAiKey,
    clearAiKey,
    saveAgentSettings,
    contextWindowDefault,
    contextWindowModels,
    contextWindowSaving,
    saveContextWindows,
    contextWindowFor,
    setContextWindowFor,
    setModelEnabledForUsers,
    modelAccessSaving,
    defaultModelOptions,
    changeDefaultModel,
    changeModelEnabled,
    customEndpointForm,
    editingCustomEndpointId,
    customEndpointSaving,
    customEndpointDeletingId,
    onCustomFormatChange,
    startEditCustomEndpoint,
    resetCustomEndpointForm,
    saveCustomEndpoint,
    deleteCustomEndpoint,
    saveRagSettings,
    clearRagKey,
    reindexRag,
    fixNotesLoading,
    fixNotesResult,
    fixAgentNotes,
    lookupPage,
    deletePageById,
  };
}
