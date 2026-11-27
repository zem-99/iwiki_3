<script setup lang="ts">
import OrganizationCertificates from '@/components/organization-work/OrganizationCertificates.vue';
import AdminOrganizationsSection from '@/components/organization/AdminOrganizationsSection.vue';
import AnnouncementAdminSection from '@/components/AnnouncementAdminSection.vue';
import { ref, watch } from 'vue';
import { useAdminSettings } from '@/composables/admin/useAdminSettings';
import { useAuditLogs } from '@/composables/admin/useAuditLogs';
import { normalizeAvatarUrl } from '@/utils/avatar';

const {
  wiki,
  loading,
  error,
  admins,
  registeredUsers,
  newAdminOAuthId,
  adminSaving,
  addAdmin,
  removeAdmin,
  aiSettings,
  deepseekApiKey,
  aiSavingProvider,
  saveAiKey,
  clearAiKey,
  agentEnabled,
  agentSearchWebEnabled,
  agentSearchWebBaseUrl,
  agentSearchWebApiKey,
  agentSaving,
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
  ragSettings,
  dingtalkSettings,
  dingtalkClientId,
  dingtalkClientSecret,
  dingtalkSaving,
  saveDingTalkSettings,
  clearDingTalkSettings,
  siliconflowApiKey,
  embeddingModel,
  rerankModel,
  ragSaving,
  ragReindexLoading,
  saveRagSettings,
  clearRagKey,
  reindexRag,
  fixNotesLoading,
  fixNotesResult,
  fixAgentNotes,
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
  saveCodeWikiQuota,
  codeWikiUserFilter,
  codeWikiUserSavingId,
  codeWikiUserDraft,
  filteredCodeWikiUsers,
  saveCodeWikiUserQuota,
  clearCodeWikiUserQuota,
  codeWikiGitCred,
  codeWikiGiteeUsername,
  codeWikiGiteeSecret,
  codeWikiGitCredSaving,  saveCodeWikiGitCredentials,
  clearCodeWikiGitCredentials,
  pageLookupId,
  pageLookup,
  pageLookupLoading,
  pageDeleteLoading,
  lookupPage,
  deletePageById,
} = useAdminSettings();

/** 操作审计：独立 composable，首次进入该配置域时才拉取 */
const {
  logs: auditLogs,
  total: auditTotal,
  page: auditPage,
  pageSize: auditPageSize,
  loading: auditLoading,
  error: auditError,
  actionOptions: auditActionOptions,
  userOptions: auditUserOptions,
  filterUserId: auditUserId,
  filterAction: auditAction,
  query: auditQuery,
  filterFrom: auditFrom,
  filterTo: auditTo,
  hasFilters: auditHasFilters,
  load: loadAuditLogs,
  resetFilters: resetAuditFilters,
  formatTime: formatAuditTime,
  statusLabel: auditStatusLabel,
  statusTone: auditStatusTone,
} = useAuditLogs();

/** 管理配置域：左侧分组导航，一屏内切换，避免长滚动 */
type SectionKey =
  | 'users'
  | 'organizations'
  | 'admins'
  | 'ai'
  | 'rag'
  | 'dingtalk'
  | 'concurrency'
  | 'audit'
  | 'codewiki-quota'
  | 'codewiki-git'
  | 'pages'
  | 'announcements'
  | 'organization-members';

const activeSection = ref<SectionKey>('users');

const navGroups: { label: string; items: { key: SectionKey; label: string }[] }[] = [
  {
    label: '用户与权限',
    items: [
      { key: 'users', label: '已登录用户' },
      { key: 'organizations', label: '组织管理' },
      { key: 'admins', label: '平台管理员' },
      { key: 'organization-members', label: '组织库申请与成员' },
    ],
  },
  {
    label: 'AI 与检索',
    items: [
      { key: 'ai', label: 'AI 问答' },
      { key: 'rag', label: 'RAG 检索' },
    ],
  },
  {
    label: '消息集成',
    items: [{ key: 'dingtalk', label: '钉钉机器人' }],
  },
  {
    label: 'CodeWiki',
    items: [
      { key: 'codewiki-quota', label: '配额管理' },
      { key: 'codewiki-git', label: '源码拉取账号' },
    ],
  },
  {
    label: '系统',
    items: [
      { key: 'concurrency', label: 'API 并发' },
      { key: 'audit', label: '操作审计' },
      { key: 'pages', label: '删除文档' },
      { key: 'announcements', label: '开屏公告' },
    ],
  },
];

/** 切到「操作审计」时再拉第一页，避免进管理页就多发一次请求 */
let auditLoaded = false;
watch(activeSection, (section) => {
  if (section === 'audit' && !auditLoaded) {
    auditLoaded = true;
    void loadAuditLogs(1);
  }
});
</script>

<template>
  <div class="admin-page iwiki-animate-in">
    <header class="admin-head">
      <div>
        <h1 class="admin-head__title">平台管理</h1>
        <p class="admin-head__desc">用户权限 · AI 与检索 · CodeWiki · 系统</p>
      </div>
    </header>

    <p v-if="error" class="admin-error">{{ error }}</p>
    <p v-if="loading" class="iwiki-empty">加载中…</p>

    <div v-else class="admin-body">
      <!-- 左侧分组导航：把 8 个配置域收敛到一屏，避免长滚动 -->
      <nav class="admin-nav" aria-label="管理配置域">
        <template v-for="group in navGroups" :key="group.label">
          <p class="admin-nav__group">{{ group.label }}</p>
          <button
            v-for="item in group.items"
            :key="item.key"
            type="button"
            class="admin-nav__item"
            :class="{ 'admin-nav__item--active': activeSection === item.key }"
            @click="activeSection = item.key"
          >
            {{ item.label }}
          </button>
        </template>
        <!-- 公共词库：独立管理页（表格 + 表单），这里只放入口 -->
        <p class="admin-nav__group">内容</p>
        <RouterLink class="admin-nav__item" :to="{ name: 'admin-glossary' }">公共词库</RouterLink>
      </nav>

      <div class="admin-content">
        <AnnouncementAdminSection v-if="activeSection === 'announcements'" class="admin-section iwiki-surface" />
        <section v-if="activeSection === 'organization-members'" class="admin-section iwiki-surface"><OrganizationCertificates /></section>
        <section v-if="activeSection === 'organizations'" class="admin-section iwiki-surface">
          <AdminOrganizationsSection />
        </section>
        <section v-show="activeSection === 'users'" class="admin-section iwiki-surface">
          <header class="admin-section__head">
            <h2 class="admin-section__title">已登录用户</h2>
            <p class="admin-section__desc">
              通过 OAuth 登录过的用户及其系统内 ID，可用于添加管理员或排查权限问题。
            </p>
          </header>
          <form class="admin-form" @submit.prevent="loadRegisteredUsers({ page: 1, q: userQuery })">
            <SlInput v-model="userQuery" placeholder="搜索姓名 / 邮箱 / ID" />
            <SlButton type="submit" size="sm" :disabled="usersLoading">搜索</SlButton>
          </form>
          <p v-if="usersLoading" class="iwiki-empty">加载中…</p>
          <ul v-else-if="registeredUsers.length" class="admin-users">
            <li v-for="user in registeredUsers" :key="user.id" class="admin-users__item">
              <SlAvatar :name="user.name" :src="normalizeAvatarUrl(user.avatarUrl)" size="sm" />
              <div class="admin-users__main">
                <span class="admin-users__name">{{ user.name }}</span>
                <span class="admin-users__meta">
                  <code>{{ user.id }}</code>
                  <template v-if="user.oauthId"> · OAuth {{ user.oauthId }}</template>
                  <template v-if="user.email"> · {{ user.email }}</template>
                </span>
              </div>
            </li>
          </ul>
          <p v-else class="iwiki-empty">暂无已登录用户</p>
          <div v-if="userTotal > userPageSize" class="admin-pager">
            <SlPagination
              :page="userPage"
              :page-size="userPageSize"
              :total="userTotal"
              :disabled="usersLoading"
              @update:page="(p: number) => loadRegisteredUsers({ page: p })"
            />
          </div>
        </section>

        <section v-show="activeSection === 'admins'" class="admin-section iwiki-surface">
          <header class="admin-section__head">
            <h2 class="admin-section__title">平台管理员</h2>
            <p class="admin-section__desc">
              按 SSE Market OAuth 用户 ID 添加管理员，对方登录后即可获得管理权限。
            </p>
          </header>

          <ul v-if="admins.length" class="admin-list">
            <li v-for="admin in admins" :key="admin.oauthId" class="admin-list__item">
              <div class="admin-list__main">
                <SlAvatar
                  :name="admin.name ?? admin.oauthId"
                  :src="normalizeAvatarUrl(admin.avatarUrl)"
                  size="sm"
                />
                <div>
                  <span class="admin-list__name">{{ admin.name ?? '尚未登录过' }}</span>
                  <span class="admin-list__meta">OAuth ID：{{ admin.oauthId }}</span>
                </div>
              </div>
              <SlButton
                size="sm"
                variant="secondary"
                :disabled="adminSaving"
                @click="removeAdmin(admin.oauthId)"
              >
                移除
              </SlButton>
            </li>
          </ul>
          <p v-else class="iwiki-empty">暂无管理员</p>

          <form class="admin-form" @submit.prevent="addAdmin">
            <SlInput v-model="newAdminOAuthId" placeholder="OAuth 用户 ID，如 561" />
            <SlButton type="submit" size="sm" :disabled="adminSaving || !newAdminOAuthId.trim()">
              添加管理员
            </SlButton>
          </form>
        </section>

        <section v-if="aiSettings" v-show="activeSection === 'ai'" class="admin-section iwiki-surface">
          <header class="admin-section__head">
            <h2 class="admin-section__title">AI 问答</h2>
            <p class="admin-section__desc">
              配置 DeepSeek 或自定义 OpenAI 兼容 / vLLM 端点。用户可在 AI 对话框中选择已配置的模型。
              密钥经 SM2 加密传输、SM4 加密存储，保存后仅显示掩码。
            </p>
            <div class="admin-ai-status">
              <span
                class="admin-ai-status__dot"
                :class="aiSettings.configured ? 'admin-ai-status__dot--ok' : 'admin-ai-status__dot--off'"
              />
              <span v-if="aiSettings.configured">至少一个模型可用</span>
              <span v-else>尚未配置任何模型</span>
            </div>
          </header>

          <!-- 内置供应商 -->
          <div class="admin-grid">
            <div class="admin-card">
              <h3 class="admin-card__title">DeepSeek</h3>
              <div class="admin-ai-status admin-ai-status--sub">
                <span
                  class="admin-ai-status__dot"
                  :class="aiSettings.providers.deepseek.configured ? 'admin-ai-status__dot--ok' : 'admin-ai-status__dot--off'"
                />
                <span v-if="aiSettings.providers.deepseek.configured">
                  已配置
                  <template v-if="aiSettings.providers.deepseek.maskedKey">
                    （{{ aiSettings.providers.deepseek.maskedKey }}）
                  </template>
                </span>
                <span v-else>未配置</span>
              </div>
              <form class="admin-form admin-form--stack" @submit.prevent="saveAiKey('deepseek')">
                <SlInput
                  v-model="deepseekApiKey"
                  type="password"
                  placeholder="sk-xxxxxxxx（DeepSeek API Key）"
                  autocomplete="off"
                />
                <div class="admin-form__actions">
                  <SlButton type="submit" size="sm" :disabled="aiSavingProvider === 'deepseek' || !deepseekApiKey.trim()">
                    保存
                  </SlButton>
                  <SlButton
                    v-if="aiSettings.providers.deepseek.configured"
                    type="button"
                    size="sm"
                    variant="secondary"
                    :disabled="aiSavingProvider === 'deepseek'"
                    @click="clearAiKey('deepseek')"
                  >
                    清除
                  </SlButton>
                </div>
              </form>
            </div>
          </div>

          <div class="admin-card admin-card--wide">
            <h3 class="admin-card__title">自定义端点（自部署 / 兼容服务）</h3>
            <p class="admin-hint admin-hint--tight">
              Base URL + API Key + Model；协议选 OpenAI 兼容（需 Key）或 vLLM（Key 可空），请求路径
              <code>{baseUrl}/chat/completions</code>。
            </p>

            <ul v-if="aiSettings.customEndpoints?.length" class="admin-custom-ep">
              <li
                v-for="ep in aiSettings.customEndpoints"
                :key="ep.id"
                class="admin-custom-ep__item"
              >
                <div class="admin-custom-ep__main">
                  <div class="admin-custom-ep__title-row">
                    <span
                      class="admin-ai-status__dot"
                      :class="ep.configured ? 'admin-ai-status__dot--ok' : 'admin-ai-status__dot--off'"
                    />
                    <span class="admin-custom-ep__name">{{ ep.label }}</span>
                    <span class="admin-ai-status__tag">{{ ep.format }}</span>
                  </div>
                  <span class="admin-custom-ep__meta">
                    <code>{{ ep.model }}</code>
                    · {{ ep.baseUrl }}
                    <template v-if="ep.maskedKey"> · {{ ep.maskedKey }}</template>
                    <template v-else-if="ep.format === 'vllm'"> · 无 Key</template>
                  </span>
                </div>
                <div class="admin-form__actions">
                  <SlButton
                    type="button"
                    size="sm"
                    variant="secondary"
                    :disabled="customEndpointSaving"
                    @click="startEditCustomEndpoint(ep.id)"
                  >
                    编辑
                  </SlButton>
                  <SlButton
                    type="button"
                    size="sm"
                    variant="secondary"
                    :disabled="customEndpointDeletingId === ep.id"
                    @click="deleteCustomEndpoint(ep.id)"
                  >
                    删除
                  </SlButton>
                </div>
              </li>
            </ul>

            <form class="admin-form admin-form--stack admin-custom-ep__form" @submit.prevent="saveCustomEndpoint">
              <p class="admin-hint admin-hint--tight">
                {{ editingCustomEndpointId ? '编辑自定义配置（留空 API Key 表示保持原值）' : '新增自定义配置' }}
              </p>
              <SlInput
                v-model="customEndpointForm.label"
                placeholder="显示名称（如 校内部署 Qwen）"
                autocomplete="off"
              />
              <div class="admin-custom-ep__format">
                <label class="admin-custom-ep__radio">
                  <input
                    type="radio"
                    name="ai-custom-format"
                    value="openai"
                    :checked="customEndpointForm.format === 'openai'"
                    @change="onCustomFormatChange('openai')"
                  />
                  OpenAI 兼容
                </label>
                <label class="admin-custom-ep__radio">
                  <input
                    type="radio"
                    name="ai-custom-format"
                    value="vllm"
                    :checked="customEndpointForm.format === 'vllm'"
                    @change="onCustomFormatChange('vllm')"
                  />
                  vLLM
                </label>
              </div>
              <SlInput
                v-model="customEndpointForm.baseUrl"
                :placeholder="
                  customEndpointForm.format === 'vllm'
                    ? 'http://127.0.0.1:8000/v1'
                    : 'https://api.example.com/v1'
                "
                autocomplete="off"
              />
              <SlInput
                v-model="customEndpointForm.apiKey"
                type="password"
                :placeholder="
                  customEndpointForm.format === 'vllm'
                    ? 'API Key（可选）'
                    : editingCustomEndpointId
                      ? 'API Key（留空则保持原值）'
                      : 'API Key'
                "
                autocomplete="off"
              />
              <SlInput
                v-model="customEndpointForm.model"
                placeholder="Model 名（如 Qwen/Qwen2.5-7B-Instruct）"
                autocomplete="off"
              />
              <div class="admin-form__actions">
                <SlButton
                  type="submit"
                  size="sm"
                  :disabled="
                    customEndpointSaving ||
                    !customEndpointForm.label.trim() ||
                    !customEndpointForm.baseUrl.trim() ||
                    !customEndpointForm.model.trim()
                  "
                >
                  {{ editingCustomEndpointId ? '保存修改' : '添加配置' }}
                </SlButton>
                <SlButton
                  v-if="editingCustomEndpointId"
                  type="button"
                  size="sm"
                  variant="secondary"
                  :disabled="customEndpointSaving"
                  @click="resetCustomEndpointForm"
                >
                  取消编辑
                </SlButton>
              </div>
            </form>
          </div>

          <div v-if="aiSettings.models?.length" class="admin-card admin-card--wide">
            <h3 class="admin-card__title">默认模型与可用范围</h3>
            <p class="admin-hint admin-hint--tight">
              修改后立即保存。全局关闭对所有用户（含管理员）生效；普通用户开关单独控制开放范围。
              默认模型只能选择已配置且全局启用的模型；不可用时自动回退到其他可用模型。
            </p>
            <label class="admin-form">
              <span>默认模型</span>
              <select
                class="admin-audit__select"
                :value="aiSettings.defaultModel ?? ''"
                :disabled="modelAccessSaving"
                @change="changeDefaultModel"
              >
                <option value="">自动选择</option>
                <option v-for="model in defaultModelOptions" :key="model.id" :value="model.id">
                  {{ model.label }}
                </option>
              </select>
            </label>
            <p v-if="!defaultModelOptions.length" class="admin-hint">暂无已配置且全局启用的模型。</p>
            <ul class="admin-model-access">
              <li v-for="m in aiSettings.models" :key="m.id" class="admin-model-access__item">
                <div class="admin-model-access__main">
                  <span class="admin-model-access__name">{{ m.label }}</span>
                  <span class="admin-model-access__meta">
                    <code>{{ m.id }}</code>
                    · {{ m.provider }}{{ m.format ? `/${m.format}` : '' }}
                    <template v-if="m.apiModel && m.apiModel !== m.id">
                      · api model <code>{{ m.apiModel }}</code>
                    </template>
                    <template v-if="!m.configured"> · 未配置</template>
                  </span>
                </div>
                <label class="admin-model-access__switch">
                  <input
                    type="checkbox"
                    :checked="m.enabled"
                    :disabled="modelAccessSaving"
                    :aria-label="`${m.label} 全局启用`"
                    @change="changeModelEnabled(m.id, $event)"
                  />
                  <span>{{ m.enabled ? '全局启用' : '全局关闭' }}</span>
                </label>
                <label class="admin-model-access__switch">
                  <input
                    type="checkbox"
                    :checked="m.enabledForUsers"
                    :disabled="modelAccessSaving"
                    @change="
                      setModelEnabledForUsers(
                        m.id,
                        ($event.target as HTMLInputElement).checked
                      )
                    "
                  />
                  <span>{{ m.enabledForUsers ? '对用户开放' : '仅管理员' }}</span>
                </label>
              </li>
            </ul>
          </div>

          <!-- Wiki Agent 工具模式 + search_web（§2/§3） -->
          <div class="admin-card admin-card--wide">
            <h3 class="admin-card__title">Wiki Agent 工具模式</h3>
            <p class="admin-hint admin-hint--tight">
              开启后 AI 侧边栏提供 Agent 模式：多步调用工具（检索知识库、读文档、联网搜索、写笔记等），
              过程逐步可视化为步骤卡片。工具能读到的内容始终由当前用户的权限决定。
            </p>
            <label class="admin-model-access__switch admin-agent__toggle">
              <input v-model="agentEnabled" type="checkbox" />
              <span>{{ agentEnabled ? 'Agent 模式已开启' : 'Agent 模式已关闭' }}</span>
            </label>

            <div class="admin-agent__web">
              <h4 class="admin-agent__sub">联网搜索（search_web）</h4>
              <p class="admin-hint admin-hint--tight">
                填写完整搜索接口地址（POST JSON，例如 Tavily/博查兼容端点）；
                需启用并配置完整地址与 API Key 才可使用。缺少地址或 Key 时工具灰色降级，不影响其余工具。
              </p>
              <div class="admin-ai-status admin-ai-status--sub">
                <span
                  class="admin-ai-status__dot"
                  :class="aiSettings.agent?.searchWeb.configured ? 'admin-ai-status__dot--ok' : 'admin-ai-status__dot--off'"
                />
                <span v-if="aiSettings.agent?.searchWeb.configured">
                  已配置
                  <template v-if="aiSettings.agent.searchWeb.maskedKey">
                    （{{ aiSettings.agent.searchWeb.maskedKey }}）
                  </template>
                </span>
                <span v-else>未配置</span>
              </div>
              <form class="admin-form admin-form--stack" @submit.prevent="saveAgentSettings">
                <label class="admin-custom-ep__radio">
                  <input v-model="agentSearchWebEnabled" type="checkbox" />
                  允许 Agent 联网搜索（用户仍可在面板按次关闭「含全网」）
                </label>
                <SlInput
                  v-model="agentSearchWebBaseUrl"
                  placeholder="完整搜索接口 URL（如 https://api.tavily.com/search）"
                  autocomplete="off"
                />
                <SlInput
                  v-model="agentSearchWebApiKey"
                  type="password"
                  :placeholder="
                    aiSettings.agent?.searchWeb.maskedKey
                      ? 'API Key（留空则保持原值；输入 __clear__ 清除）'
                      : 'API Key（必填，缺少时联网搜索不可用）'
                  "
                  autocomplete="off"
                />
                <div class="admin-form__actions">
                  <SlButton type="submit" size="sm" :disabled="agentSaving">保存 Agent 配置</SlButton>
                </div>
              </form>
            </div>
          </div>

          <!-- 上下文窗口：达到 95% 触发压缩并沉淀个人知识库 -->
          <div class="admin-agent__web">
            <h4 class="admin-agent__sub">上下文窗口（tokens）</h4>
            <p class="admin-hint admin-hint--tight">
              Agent 对话的上下文窗口按模型设置。对话估算 token 达到窗口的
              <strong>95%</strong> 时自动压缩：中段对话整理为摘要，原文沉淀到用户的
              个人知识库《AI 对话沉淀（自动 · 压缩上下文）》文档并进入检索索引。
              未单独设置的模型使用全局默认。
            </p>
            <div class="admin-form admin-form--stack">
              <label class="admin-agent__sub">全局默认（tokens，不小于 1024）</label>
              <input
                v-model.number="contextWindowDefault"
                type="number"
                min="1024"
                step="1024"
                class="admin-form__input"
              />
              <label class="admin-agent__sub">按模型覆盖（留空使用全局默认）</label>
              <div v-for="model in aiSettings?.models ?? []" :key="model.id" class="admin-agent__cw-row">
                <span class="admin-agent__cw-label">{{ model.label }}（{{ model.id }}）</span>
                <input
                  type="number"
                  min="1024"
                  step="1024"
                  class="admin-form__input admin-agent__cw-input"
                  :value="contextWindowFor(model.id)"
                  :placeholder="`默认 ${contextWindowDefault}`"
                  @input="setContextWindowFor(model.id, Number(($event.target as HTMLInputElement).value))"
                />
              </div>
              <div class="admin-form__actions">
                <SlButton type="button" size="sm" :disabled="contextWindowSaving" @click="saveContextWindows">
                  {{ contextWindowSaving ? '保存中…' : '保存窗口设置' }}
                </SlButton>
              </div>
            </div>
          </div>
        </section>

        <section v-if="ragSettings" v-show="activeSection === 'rag'" class="admin-section iwiki-surface">
          <header class="admin-section__head">
            <h2 class="admin-section__title">RAG 知识库检索</h2>
            <p class="admin-section__desc">
              使用 SiliconFlow Embedding + Rerank 增强 AI 问答。API Key 可通过 .env 或下方配置；Embedding / Rerank 模型可更换。
            </p>
            <div class="admin-ai-status">
              <span
                class="admin-ai-status__dot"
                :class="ragSettings.configured ? 'admin-ai-status__dot--ok' : 'admin-ai-status__dot--off'"
              />
              <span v-if="ragSettings.configured">
                向量检索已启用 · 已索引 {{ ragSettings.indexedChunks }} 个片段
              </span>
              <span v-else>未配置 SiliconFlow Key，AI 将使用关键词检索</span>
            </div>
          </header>

          <div class="admin-grid admin-grid--2">
            <div class="admin-card">
              <h3 class="admin-card__title">API Key</h3>
              <p class="admin-hint admin-hint--tight">
                API 地址：<code>{{ ragSettings.apiBaseUrl }}</code>
              </p>
              <div class="admin-ai-status admin-ai-status--sub">
                <span
                  class="admin-ai-status__dot"
                  :class="ragSettings.configured ? 'admin-ai-status__dot--ok' : 'admin-ai-status__dot--off'"
                />
                <span v-if="ragSettings.configured">
                  已配置
                  <template v-if="ragSettings.maskedKey">（{{ ragSettings.maskedKey }}）</template>
                </span>
                <span v-else>未配置 API Key</span>
              </div>
              <form class="admin-form admin-form--stack" @submit.prevent="saveRagSettings">
                <SlInput
                  v-model="siliconflowApiKey"
                  type="password"
                  placeholder="SiliconFlow API Key"
                  autocomplete="off"
                />
                <div class="admin-form__actions">
                  <SlButton type="submit" size="sm" :disabled="ragSaving || !siliconflowApiKey.trim()">
                    保存
                  </SlButton>
                  <SlButton
                    v-if="ragSettings.configured"
                    type="button"
                    size="sm"
                    variant="secondary"
                    :disabled="ragSaving"
                    @click="clearRagKey"
                  >
                    清除
                  </SlButton>
                </div>
              </form>
            </div>

            <div class="admin-card">
              <h3 class="admin-card__title">模型与索引</h3>
              <form class="admin-form admin-form--stack" @submit.prevent="saveRagSettings">
                <SlInput
                  v-model="embeddingModel"
                  label="Embedding 模型"
                  placeholder="BAAI/bge-m3"
                />
                <SlInput
                  v-model="rerankModel"
                  label="Rerank 模型"
                  placeholder="BAAI/bge-reranker-v2-m3"
                />
                <div class="admin-form__actions">
                  <SlButton type="submit" size="sm" :disabled="ragSaving">保存模型配置</SlButton>
                  <SlButton
                    type="button"
                    size="sm"
                    variant="secondary"
                    :disabled="ragReindexLoading || !ragSettings.configured"
                    @click="reindexRag"
                  >
                    {{ ragReindexLoading ? '重建中…' : '重建全部索引' }}
                  </SlButton>

                    <SlButton size="sm" variant="secondary" :disabled="fixNotesLoading" @click="fixAgentNotes">
                      {{ fixNotesLoading ? '重置中…' : '一键重置全站文档权限' }}
                    </SlButton>
                    <span v-if="fixNotesResult" class="admin-hint">{{ fixNotesResult }}</span>
                </div>
                <div v-if="ragReindexJob" class="admin-rag-progress">
                  <div class="admin-rag-progress__bar">
                    <span :style="{ width: `${ragReindexJob.percent}%` }" />
                  </div>
                  <p class="admin-hint admin-hint--tight">
                    {{ ragReindexJob.status }} · {{ ragReindexJob.donePages }}/{{ ragReindexJob.totalPages }} 篇
                    · {{ ragReindexJob.chunks }} 片段 · {{ ragReindexJob.percent }}%
                    <template v-if="ragReindexJob.currentTitle">
                      · 当前：{{ ragReindexJob.currentTitle }}
                    </template>
                    <template v-if="ragReindexJob.error"> · {{ ragReindexJob.error }}</template>
                  </p>
                </div>
              </form>
            </div>
          </div>
        </section>

        <section v-if="dingtalkSettings" v-show="activeSection === 'dingtalk'" class="admin-section iwiki-surface">
          <header class="admin-section__head">
            <h2 class="admin-section__title">钉钉机器人</h2>
            <p class="admin-section__desc">配置企业内部应用机器人的 Stream 接收凭证。Secret 加密传输和存储，不会回显。</p>
            <div class="admin-ai-status">
              <span class="admin-ai-status__dot" :class="dingtalkSettings.configured ? 'admin-ai-status__dot--ok' : 'admin-ai-status__dot--off'" />
              {{ dingtalkSettings.configured ? '已配置' : '未配置' }}
            </div>
          </header>
          <div class="admin-card">
            <form class="admin-form admin-form--stack" @submit.prevent="saveDingTalkSettings">
              <label class="admin-field">Client ID<SlInput v-model="dingtalkClientId" placeholder="钉钉应用 Client ID" autocomplete="off" /></label>
              <label class="admin-field">Client Secret<SlInput v-model="dingtalkClientSecret" type="password" :placeholder="dingtalkSettings.secretConfigured ? '留空保留现有 Secret' : '钉钉应用 Client Secret'" autocomplete="off" /></label>
              <p class="admin-hint admin-hint--tight">保存或清除后需要重启 API，才能重新建立 Stream 连接。</p>
              <div class="admin-form__actions">
                <SlButton type="submit" size="sm" :disabled="dingtalkSaving || !dingtalkClientId.trim()">{{ dingtalkSaving ? '保存中…' : '保存配置' }}</SlButton>
                <SlButton v-if="dingtalkSettings.configured" type="button" size="sm" :disabled="dingtalkSaving" @click="clearDingTalkSettings">清除配置</SlButton>
              </div>
            </form>
          </div>
        </section>

        <section v-if="concurrency" v-show="activeSection === 'concurrency'" class="admin-section iwiki-surface">
          <header class="admin-section__head">
            <h2 class="admin-section__title">API 并发</h2>
            <p class="admin-section__desc">
              限制 API 同时处理的请求数；超出的请求排队等待。当前进行中
              {{ concurrency.inFlight }}，排队 {{ concurrency.queued }}。
            </p>
          </header>
          <p v-if="concurrency.envLocked" class="admin-hint admin-hint--warn">
            已由环境变量 <code>API_MAX_CONCURRENT</code> 锁定。
          </p>
          <form v-else class="admin-form" @submit.prevent="saveConcurrency">
            <SlInput
              :model-value="String(concurrencyDraft)"
              label="最大并发"
              type="number"
              @update:model-value="concurrencyDraft = Number($event) || 1"
            />
            <SlButton type="submit" size="sm" :disabled="concurrencySaving">
              {{ concurrencySaving ? '保存中…' : '保存' }}
            </SlButton>
          </form>
        </section>

        <section v-show="activeSection === 'audit'" class="admin-section iwiki-surface">
          <header class="admin-section__head">
            <h2 class="admin-section__title">操作审计</h2>
            <p class="admin-section__desc">
              记录所有写操作（新建 / 修改 / 删除 / 发布 / 权限 / 收藏 / 登录等）：谁、何时、对什么、结果如何。
              浏览打点、自动暂存、AI 问答与通知已读不入库；最多保留最近 20000 条。
            </p>
          </header>

          <form class="admin-form admin-audit__filters" @submit.prevent="loadAuditLogs(1)">
            <select v-model="auditUserId" class="admin-audit__select" title="按操作人筛选">
              <option value="">全部操作人</option>
              <option v-for="u in auditUserOptions" :key="u.userId" :value="u.userId">
                {{ u.userName || u.userId }}（{{ u.count }}）
              </option>
            </select>
            <select v-model="auditAction" class="admin-audit__select" title="按动作筛选">
              <option value="">全部动作</option>
              <option v-for="a in auditActionOptions" :key="a.action" :value="a.action">
                {{ a.action }}（{{ a.count }}）
              </option>
            </select>
            <SlInput v-model="auditQuery" placeholder="搜索操作人 / 动作 / 路径 / 详情" />
            <input v-model="auditFrom" type="datetime-local" class="admin-audit__date" title="起始时间" />
            <span class="admin-audit__tilde">~</span>
            <input v-model="auditTo" type="datetime-local" class="admin-audit__date" title="结束时间" />
            <SlButton type="submit" size="sm" :disabled="auditLoading">查询</SlButton>
            <SlButton
              v-if="auditHasFilters"
              type="button"
              size="sm"
              variant="secondary"
              :disabled="auditLoading"
              @click="resetAuditFilters"
            >
              重置
            </SlButton>
          </form>

          <p v-if="auditError" class="admin-error">{{ auditError }}</p>
          <p v-else-if="auditLoading" class="iwiki-empty">加载中…</p>
          <p v-else-if="!auditLogs.length" class="iwiki-empty">暂无符合条件的操作记录</p>

          <div v-else class="admin-audit__wrap">
            <table class="admin-audit__table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作人</th>
                  <th>动作</th>
                  <th>对象</th>
                  <th>结果</th>
                  <th>来源 IP</th>
                  <th>详情</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="log in auditLogs" :key="log.id">
                  <td class="admin-audit__time">{{ formatAuditTime(log.createdAt) }}</td>
                  <td>{{ log.userName || '未登录 / 系统' }}</td>
                  <td>{{ log.action }}</td>
                  <td class="admin-audit__target">
                    <template v-if="log.targetId">
                      <span v-if="log.targetType">{{ log.targetType }}</span>
                      <code>{{ log.targetId }}</code>
                    </template>
                    <span v-else class="admin-audit__muted">{{ log.path }}</span>
                  </td>
                  <td>
                    <span
                      class="admin-audit__status"
                      :class="`admin-audit__status--${auditStatusTone(log.status)}`"
                    >
                      {{ auditStatusLabel(log.status) }} {{ log.status }}
                    </span>
                  </td>
                  <td class="admin-audit__time">{{ log.ip || '—' }}</td>
                  <td class="admin-audit__detail" :title="log.detail">{{ log.detail || '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-if="auditTotal > auditPageSize" class="admin-pager">
            <SlPagination
              :page="auditPage"
              :page-size="auditPageSize"
              :total="auditTotal"
              :disabled="auditLoading"
              @update:page="(p: number) => loadAuditLogs(p)"
            />
          </div>
          <p v-else-if="auditTotal" class="admin-hint admin-hint--tight">共 {{ auditTotal }} 条</p>
        </section>

        <section v-show="activeSection === 'codewiki-quota'" class="admin-section iwiki-surface">
          <header class="admin-section__head">
            <h2 class="admin-section__title">CodeWiki 配额</h2>
            <p class="admin-section__desc">
              普通用户默认上限如下；平台管理员不受限制。可为单个用户单独设置上限。
            </p>
          </header>
          <form class="admin-form" @submit.prevent="saveCodeWikiQuota">
            <SlInput
              :model-value="String(codeWikiQuota)"
              label="默认每用户上限"
              type="number"
              @update:model-value="codeWikiQuota = Number($event) || 1"
            />
            <SlButton type="submit" size="sm" :disabled="codeWikiQuotaSaving">
              {{ codeWikiQuotaSaving ? '保存中…' : '保存默认配额' }}
            </SlButton>
          </form>

          <div class="admin-cw-users">
            <div class="admin-cw-users__head">
              <h3 class="admin-card__title">按用户调整</h3>
              <SlInput v-model="codeWikiUserFilter" placeholder="搜索姓名 / 邮箱" />
            </div>
            <ul v-if="filteredCodeWikiUsers.length" class="admin-cw-users__list">
              <li v-for="u in filteredCodeWikiUsers" :key="u.userId" class="admin-cw-users__item">
                <div class="admin-cw-users__main">
                  <span class="admin-cw-users__name">
                    {{ u.name }}
                    <span v-if="u.isAdmin" class="admin-cw-users__badge">管理员</span>
                    <span v-else-if="u.hasOverride" class="admin-cw-users__badge admin-cw-users__badge--override">
                      专属
                    </span>
                  </span>
                  <span class="admin-cw-users__meta">
                    已用 {{ u.used }}
                    <template v-if="u.unlimited"> · 无限制</template>
                    <template v-else> · 上限 {{ u.quota }}</template>
                    <template v-if="u.email"> · {{ u.email }}</template>
                  </span>
                </div>
                <div v-if="!u.unlimited" class="admin-cw-users__edit">
                  <SlInput
                    :model-value="codeWikiUserDraft[u.userId] ?? ''"
                    type="number"
                    class="admin-cw-users__input"
                    @update:model-value="codeWikiUserDraft[u.userId] = String($event ?? '')"
                  />
                  <SlButton
                    size="sm"
                    :disabled="codeWikiUserSavingId === u.userId"
                    @click="saveCodeWikiUserQuota(u.userId)"
                  >
                    {{ codeWikiUserSavingId === u.userId ? '…' : '设为专属' }}
                  </SlButton>
                  <SlButton
                    v-if="u.hasOverride"
                    size="sm"
                    variant="secondary"
                    :disabled="codeWikiUserSavingId === u.userId"
                    @click="clearCodeWikiUserQuota(u.userId)"
                  >
                    恢复默认
                  </SlButton>
                </div>
                <span v-else class="admin-cw-users__unlimited">无需配额</span>
              </li>
            </ul>
            <p v-else class="iwiki-empty">没有匹配的用户</p>
          </div>
        </section>

        <section v-show="activeSection === 'codewiki-git'" class="admin-section iwiki-surface">
          <header class="admin-section__head">
            <h2 class="admin-section__title">CodeWiki 源码拉取账号</h2>
            <p class="admin-section__desc">
              公开仓一般无需配置（走 Git 协议匿名浅克隆）。配置后可用于私有仓、或匿名失败时的鉴权重试。
              推荐填写 Gitee「私人令牌」而非登录密码。
            </p>
            <div class="admin-ai-status admin-ai-status--sub">
              <span
                class="admin-ai-status__dot"
                :class="codeWikiGitCred?.configured ? 'admin-ai-status__dot--ok' : 'admin-ai-status__dot--off'"
              />
              <span v-if="codeWikiGitCred?.configured">
                已配置 · {{ codeWikiGitCred.username }}
                <template v-if="codeWikiGitCred.maskedSecret">
                  （{{ codeWikiGitCred.maskedSecret }}）
                </template>
              </span>
              <span v-else>未配置</span>
            </div>
          </header>
          <form class="admin-form admin-form--stack" @submit.prevent="saveCodeWikiGitCredentials">
            <SlInput
              v-model="codeWikiGiteeUsername"
              placeholder="Gitee 用户名"
              autocomplete="off"
            />
            <SlInput
              v-model="codeWikiGiteeSecret"
              type="password"
              placeholder="密码或私人令牌"
              autocomplete="off"
            />
            <div class="admin-form__actions">
              <SlButton
                type="submit"
                size="sm"
                :disabled="
                  codeWikiGitCredSaving ||
                  !codeWikiGiteeUsername.trim() ||
                  !codeWikiGiteeSecret.trim()
                "
              >
                {{ codeWikiGitCredSaving ? '保存中…' : '保存 Gitee 账号' }}
              </SlButton>
              <SlButton
                v-if="codeWikiGitCred?.configured"
                type="button"
                size="sm"
                variant="secondary"
                :disabled="codeWikiGitCredSaving"
                @click="clearCodeWikiGitCredentials"
              >
                清除
              </SlButton>
            </div>
          </form>
        </section>

        <section v-show="activeSection === 'pages'" class="admin-section iwiki-surface">
          <header class="admin-section__head">
            <h2 class="admin-section__title">删除文档</h2>
            <p class="admin-section__desc">
              输入文档 ID（如 <code>page-xxxxxxxx</code>）查询后删除。若存在子文档，将一并删除。
            </p>
          </header>

          <form class="admin-form" @submit.prevent="lookupPage">
            <SlInput v-model="pageLookupId" placeholder="文档 ID，如 page-abc12345" />
            <SlButton type="submit" size="sm" :disabled="pageLookupLoading || !pageLookupId.trim()">
              {{ pageLookupLoading ? '查询中…' : '查询' }}
            </SlButton>
          </form>

          <div v-if="pageLookup" class="admin-page-preview">
            <div class="admin-page-preview__main">
              <span class="admin-page-preview__title">{{ pageLookup.page.title }}</span>
              <span class="admin-page-preview__meta">
                ID：{{ pageLookup.page.id }} · 空间：{{ pageLookup.space.name }}
              </span>
              <span v-if="pageLookup.childCount" class="admin-page-preview__warn">
                含 {{ pageLookup.childCount }} 篇子文档，删除时将一并移除
              </span>
            </div>
            <SlButton
              size="sm"
              variant="secondary"
              :disabled="pageDeleteLoading"
              @click="deletePageById"
            >
              {{ pageDeleteLoading ? '删除中…' : '删除文档' }}
            </SlButton>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 管理后台：左侧分组导航 + 宽内容区，一屏内切换（高信息密度） */
.admin-page {
  width: 100%;
  max-width: var(--iwiki-content-wide);
  margin: 0 auto;
  padding: 1.25rem 1.75rem 2.5rem;
}
.admin-head { margin-bottom: 1rem; }
.admin-head__title {
  font-family: var(--iwiki-font-display);
  font-size: 1.25rem;
  font-weight: 700;
  font-style: italic;
  font-synthesis: style;
  letter-spacing: -0.02em;
  margin: 0 0 0.2rem;
}
.admin-head__desc {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.admin-error {
  padding: 0.625rem 0.875rem;
  margin-bottom: 0.875rem;
  border-radius: var(--iwiki-radius);
  background: #fef2f2;
  color: #dc2626;
  font-size: 0.8125rem;
}

.admin-body {
  display: grid;
  grid-template-columns: 11rem minmax(0, 1fr);
  gap: 1.25rem;
  align-items: start;
}
.admin-nav {
  position: sticky;
  top: calc(var(--iwiki-header-h) + 1rem);
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.admin-nav__group {
  margin: 0.875rem 0 0.375rem;
  padding: 0.625rem 0.5rem 0;
  border-top: 1px solid var(--iwiki-border);
  font-size: 0.9375rem;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--iwiki-fg);
}
.admin-nav__group:first-child { margin-top: 0; padding-top: 0; border-top: none; }
.admin-nav__item {
  padding: 0.375rem 0.5rem;
  border: none;
  border-radius: var(--iwiki-radius);
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  text-align: left;
  text-decoration: none;
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease);
}
.admin-nav__item:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }
.admin-nav__item--active {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
  font-weight: 600;
}

.admin-content { min-width: 0; }
.admin-section {
  padding: 1rem 1.25rem 1.25rem;
}
.admin-section__head { margin-bottom: 0.875rem; }
.admin-section__title {
  margin: 0 0 0.25rem;
  font-size: 0.9375rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--iwiki-fg);
}
.admin-section__desc {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: var(--iwiki-muted-fg);
}
.admin-section__head .admin-ai-status { margin-top: 0.625rem; margin-bottom: 0; }

/* 卡片网格：并列的配置块 */
.admin-grid {
  display: grid;
  gap: 0.875rem;
  margin-bottom: 0.875rem;
}
.admin-grid--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.admin-card {
  padding: 0.875rem 1rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
}
.admin-card--wide { margin-top: 0.875rem; }
.admin-card__title {
  margin: 0 0 0.625rem;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--iwiki-fg);
}

.admin-hint {
  margin: 0 0 0.75rem;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: var(--iwiki-muted-fg);
}
.admin-hint--tight { margin-bottom: 0.5rem; }
.admin-hint--warn {
  color: #b45309;
  background: #fffbeb;
  padding: 0.5rem 0.625rem;
  border-radius: var(--iwiki-radius);
}
.admin-hint--warn code { font-size: 0.75rem; }
.admin-ai-status {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
  font-size: 0.8125rem;
}
.admin-ai-status__dot {
  width: 0.4375rem;
  height: 0.4375rem;
  border-radius: 50%;
  flex-shrink: 0;
}
.admin-ai-status__dot--ok { background: #059669; }
.admin-ai-status__dot--off { background: #d1d5db; }
.admin-ai-status__tag {
  margin-left: 0.375rem;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
.admin-ai-status--sub { margin-bottom: 0.5rem; }

.admin-custom-ep {
  list-style: none;
  margin: 0 0 0.75rem;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}
.admin-custom-ep__item {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.625rem;
  padding: 0.5rem 0.625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
}
.admin-custom-ep__main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
.admin-custom-ep__title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
}
.admin-custom-ep__name {
  font-size: 0.8125rem;
  font-weight: 600;
}
.admin-custom-ep__meta {
  font-size: 0.75rem;
  color: var(--iwiki-text-muted);
  word-break: break-all;
}
.admin-custom-ep__form { margin-top: 0.25rem; }
.admin-custom-ep__format {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  font-size: 0.8125rem;
}
.admin-custom-ep__radio {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  cursor: pointer;
  user-select: none;
}
.admin-model-access {
  list-style: none;
  margin: 0.625rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}
.admin-model-access__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.625rem;
  padding: 0.5rem 0.625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
}
.admin-model-access__main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}
.admin-model-access__name {
  font-size: 0.8125rem;
  font-weight: 600;
}
.admin-model-access__meta {
  font-size: 0.75rem;
  color: var(--iwiki-text-muted);
}
.admin-model-access__switch {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.8125rem;
  cursor: pointer;
  user-select: none;
}
/* Wiki Agent 工具模式卡片 */
.admin-agent__toggle {
  margin: 0.25rem 0 0.875rem;
  font-weight: 600;
}
.admin-agent__web {
  border-top: 1px solid var(--iwiki-border-subtle);
  padding-top: 0.875rem;
  max-width: 560px;
}
.admin-agent__cw-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.35rem;
}
.admin-agent__cw-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
}
.admin-agent__cw-input {
  flex: none;
  width: 9.5rem;
  padding: 0.3rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 6px;
  font: inherit;
  font-size: 0.8125rem;
}
.admin-agent__sub {
  margin: 0 0 0.25rem;
  font-size: 0.875rem;
  font-weight: 700;
}
.admin-list {
  list-style: none;
  margin: 0 0 0.75rem;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
}
.admin-list__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.5rem 0;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.admin-list__main {
  display: flex;
  align-items: center;
  gap: 0.625rem;
}
.admin-list__name {
  display: block;
  font-size: 0.8125rem;
  font-weight: 600;
}
.admin-list__meta {
  display: block;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.admin-users {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr));
  gap: 0.375rem;
}
.admin-users__item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem 0.625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
}
.admin-users__main { min-width: 0; }
.admin-users__name {
  display: block;
  font-size: 0.8125rem;
  font-weight: 600;
}
.admin-users__meta {
  display: block;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.admin-pager { display: flex; justify-content: flex-end; margin-top: 0.625rem; }

.admin-form {
  display: flex;
  align-items: flex-end;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-bottom: 0.75rem;
}
.admin-form--stack {
  flex-direction: column;
  align-items: stretch;
  margin-bottom: 0;
}
.admin-form--stack > * { width: 100%; }
.admin-form__actions {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.admin-form__actions > * { width: auto; }

.admin-cw-users { margin-top: 1rem; }
.admin-cw-users__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-bottom: 0.625rem;
}
.admin-cw-users__head .admin-card__title { margin: 0; }
.admin-cw-users__head :deep(.sl-input) { width: 16rem; }
.admin-cw-users__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(20rem, 1fr));
  gap: 0.375rem;
}
.admin-cw-users__item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.5rem 0.625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
}
.admin-cw-users__main { min-width: 0; }
.admin-cw-users__name {
  display: block;
  font-size: 0.8125rem;
  font-weight: 600;
}
.admin-cw-users__meta {
  display: block;
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
.admin-cw-users__badge {
  margin-left: 0.25rem;
  padding: 0.0625rem 0.375rem;
  border-radius: 999px;
  background: var(--iwiki-muted);
  font-size: 0.625rem;
  font-weight: 600;
  color: #6b7280;
}
.admin-cw-users__badge--override {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
.admin-cw-users__edit { display: flex; align-items: center; gap: 0.375rem; }
.admin-cw-users__input { width: 5rem; }
.admin-cw-users__unlimited { font-size: 0.75rem; color: var(--iwiki-muted-fg); }

.admin-page-preview {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-top: 0.75rem;
  padding: 0.625rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
}
.admin-page-preview__main { min-width: 0; }
.admin-page-preview__title {
  display: block;
  font-size: 0.8125rem;
  font-weight: 600;
}
.admin-page-preview__meta {
  display: block;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.admin-page-preview__warn {
  display: block;
  font-size: 0.75rem;
  color: #b45309;
}

.admin-rag-progress { margin-top: 0.625rem; }
.admin-rag-progress__bar {
  height: 0.375rem;
  border-radius: 999px;
  background: var(--iwiki-muted);
  overflow: hidden;
  margin-bottom: 0.375rem;
}
.admin-rag-progress__bar span {
  display: block;
  height: 100%;
  background: var(--iwiki-primary);
  transition: width var(--iwiki-duration) var(--iwiki-ease);
}

/* ---- 操作审计 ---- */
.admin-audit__filters {
  flex-wrap: wrap;
  align-items: center;
}
.admin-audit__select,
.admin-audit__date {
  padding: 0.35rem 0.5rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius-sm, 6px);
  background: var(--iwiki-card);
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.78rem;
}
.admin-audit__tilde { color: var(--iwiki-muted-fg); font-size: 0.78rem; }
.admin-audit__wrap {
  overflow-x: auto;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius-sm, 6px);
}
.admin-audit__table {
  width: 100%;
  min-width: 880px;
  border-collapse: collapse;
  font-size: 0.78rem;
}
.admin-audit__table th,
.admin-audit__table td {
  padding: 0.5rem 0.65rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  text-align: left;
  vertical-align: top;
}
.admin-audit__table th {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-muted-fg);
  font-weight: 600;
  white-space: nowrap;
}
.admin-audit__table tbody tr:last-child td { border-bottom: 0; }
.admin-audit__time {
  white-space: nowrap;
  color: var(--iwiki-muted-fg);
  font-variant-numeric: tabular-nums;
}
.admin-audit__target {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  max-width: 16rem;
  overflow-wrap: anywhere;
}
.admin-audit__target code { font-size: 0.72rem; }
.admin-audit__muted { color: var(--iwiki-muted-fg); }
.admin-audit__detail {
  max-width: 20rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.admin-audit__status {
  display: inline-block;
  padding: 0.05rem 0.4rem;
  border-radius: 999px;
  border: 1px solid var(--iwiki-border-subtle);
  font-size: 0.72rem;
  white-space: nowrap;
}
.admin-audit__status--ok { color: var(--iwiki-primary); border-color: var(--iwiki-primary-border); }
.admin-audit__status--warn { color: var(--iwiki-warning, #b45309); border-color: var(--iwiki-warning, #b45309); }
.admin-audit__status--bad { color: var(--iwiki-danger, #b91c1c); border-color: var(--iwiki-danger, #b91c1c); }

@media (max-width: 900px) {
  .admin-page { padding: 1rem 1rem 2rem; }
  .admin-body { grid-template-columns: 1fr; gap: 1rem; }
  .admin-nav {
    position: static;
    flex-direction: row;
    flex-wrap: wrap;
    gap: 0.375rem;
  }
  .admin-nav__group { display: none; }
  .admin-grid--2 { grid-template-columns: 1fr; }
  .admin-users { grid-template-columns: 1fr; }
  .admin-cw-users__list { grid-template-columns: 1fr; }
}
</style>
