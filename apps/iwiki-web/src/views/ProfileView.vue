<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import AddDocButton from '@/components/AddDocButton.vue';
import RecycleBin from '@/components/RecycleBin.vue';
import CodeWikiRegisterModal from '@/components/CodeWikiRegisterModal.vue';
import CodeWikiQuotaRequestModal from '@/components/CodeWikiQuotaRequestModal.vue';
import { useProfilePage, type ProfileTab } from '@/composables/wiki/useProfilePage';
import { useApiTokens } from '@/composables/wiki/useApiTokens';
import {
  useSessions,
  summarizeUserAgent,
  formatSessionDate,
  formatSessionActivity,
  formatSessionExpiry,
} from '@/composables/wiki/useSessions';
import { useUserAvatar } from '@/composables/useUserAvatar';
import { useLocalPassword } from '@/composables/auth/useLocalPassword';
import { api, type CodeWikiItem } from '@/services/api';
import {
  computeCodeWikiDisplayProgress,
  computeCodeWikiStageLabel,
} from '@/utils/code-wiki-progress';
import { FONT_PREFS, loadFontPref, saveFontPref, type FontPref } from '@/services/font-pref';
import { getApiBase } from '@/config/app-base';

const router = useRouter();
const auth = useAuthStore();
const switchingOrgId = ref('');
const orgSwitchError = ref('');

function orgRoleLabel(role?: string) {
  return role === 'owner' ? '所有者' : role === 'admin' ? '管理员' : '成员';
}

const canManageActiveOrg = computed(
  () =>
    Boolean(auth.user?.isPlatformAdmin) ||
    auth.activeOrganization?.role === 'owner' ||
    auth.activeOrganization?.role === 'admin'
);

function openOrgSettings() {
  const orgId = auth.user?.organizationId || auth.activeOrganization?.id;
  if (orgId) void router.push({ name: 'org-settings', params: { orgId } });
}

async function changeOrganization(event: Event) {
  const select = event.target as HTMLSelectElement;
  const orgId = select.value;
  if (!orgId || orgId === auth.user?.organizationId) return;
  switchingOrgId.value = orgId;
  orgSwitchError.value = '';
  try {
    await auth.switchOrganization(orgId);
    // 整页重载，确保所有按组织缓存的数据都按新组织重新拉取
    window.location.reload();
  } catch (e) {
    orgSwitchError.value = e instanceof Error ? e.message : '切换组织失败';
    select.value = auth.user?.organizationId || '';
  } finally {
    switchingOrgId.value = '';
  }
}

const {
  wiki,
  activeTab,
  actionLoading,
  remindLoading,
  remindDone,
  remindError,
  handleRemind,
  handleRemindQuota,
  requestTypeLabel,
  myDocuments,
  myRequests,
  myQuotaRequests,
  pendingApprovals,
  pendingQuotaApprovals,
  pendingRequestCount,
  pendingApprovalCount,
  loadQuotaRequests,
  excerpt,
  openDoc,
  logout,
  startNewDocument,
  statusLabel,
  statusClass,
  approvalUrl,
  copyText,
  handleApprove,
  handleReject,
  handleApproveQuota,
  handleRejectQuota,
  switchTab,
} = useProfilePage();

const {
  sessions,
  sessionsLoading,
  sessionsError,
  revokeSessionLoading,
  logoutAllLoading,
  handleRevokeSession,
  handleLogoutAll,
} = useSessions();

const {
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
} = useApiTokens();

const {
  enabled: localPasswordEnabled,
  loading: localPasswordLoading,
  saving: localPasswordSaving,
  error: localPasswordError,
  saved: localPasswordSaved,
  password: localPassword,
  confirm: localPasswordConfirm,
  save: saveLocalPassword,
} = useLocalPassword();

/*
 * MCP 接入说明的数据：地址跟随当前环境（getApiBase 已含 origin，见 app-base.ts:41，
 * 返回形如 https://iwiki.ssemarket.cn/iwiki-api 的绝对地址），让用户复制到 AI
 * 客户端里就能用，不用关心部署在哪个域名下。
 */
const mcpEndpoint = `${getApiBase().replace(/\/$/, '')}/mcp`;
const mcpConfigSample = JSON.stringify(
  {
    mcpServers: {
      iwiki: {
        url: mcpEndpoint,
        headers: { Authorization: 'Bearer iwk_你的令牌' },
      },
    },
  },
  null,
  2
);

/*
 * 全端下线后当前浏览器的会话也一起没了：吊销完直接走登出流程（清本地凭证 + 回登录页），
 * 否则界面还挂着已失效的 token，接下来每个请求都 401。
 */
async function onLogoutAll() {
  const revoked = await handleLogoutAll();
  if (revoked > 0) logout();
}

const avatarUrl = useUserAvatar();
const showCodeWikiModal = ref(false);
const showQuotaRequestModal = ref(false);

/** 个人主页 tab */
type ProfileTabDef = { key: ProfileTab; label: string; badge?: number; warn?: boolean };
const profileTabs = computed<ProfileTabDef[]>(() => [
  { key: 'documents', label: '我的文档' },
  { key: 'trash', label: '回收站' },
  { key: 'requests', label: '我的申请', badge: pendingRequestCount.value },
  { key: 'approvals', label: '待我审批', badge: pendingApprovalCount.value, warn: true },
  { key: 'codewiki', label: 'CodeWiki' },
  { key: 'tokens', label: 'MCP 接入' },
  { key: 'sessions', label: '登录设备' },
  { key: 'security', label: '账号安全' },
  { key: 'appearance', label: '外观设置' },
]);

/** 我的文档分页：默认只渲染一页，避免文档多时整屏铺满 */
const docPage = ref(1);
const DOC_PAGE_SIZE = 10;
const pagedDocuments = computed(() =>
  myDocuments.value.slice(
    (docPage.value - 1) * DOC_PAGE_SIZE,
    docPage.value * DOC_PAGE_SIZE
  )
);

/* ---- 外观：字体偏好 ---- */
const fontPref = ref<FontPref>(loadFontPref());
function setFontPref(pref: FontPref) {
  fontPref.value = pref;
  saveFontPref(pref);
}

/** 卡片示例字的渲染栈（与 CSS 档位一致，仅用于预览） */
const FONT_PREVIEW_STACKS: Record<FontPref, string> = {
  system:
    "'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif",
  yahei: "'Microsoft YaHei', 'PingFang SC', sans-serif",
  kai: "'Kaiti SC', 'STKaiti', KaiTi, '楷体', serif",
  song: "'Songti SC', 'STSong', SimSun, '宋体', serif",
  hei: "'Noto Sans SC', 'Source Han Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif",
  tencent: "'Tencent Sans W7', 'Inter', 'PingFang SC', 'Microsoft YaHei', sans-serif",
};
function fontStackFor(pref: FontPref) {
  return FONT_PREVIEW_STACKS[pref];
}
const codeWikis = ref<CodeWikiItem[]>([]);
const codeWikiQuota = ref<number | null>(10);
const codeWikiUnlimited = ref(false);
const codeWikiProLabel = ref('');
const codeWikiLoading = ref(false);
const codeWikiBusy = ref<string | null>(null);
let codeWikiPollTimer: ReturnType<typeof setInterval> | null = null;

const codeWikiQuotaLabel = computed(() => {
  const base = codeWikiUnlimited.value
    ? `${codeWikis.value.length} / 无限制`
    : `${codeWikis.value.length} / ${codeWikiQuota.value ?? '—'}`;
  return codeWikiProLabel.value ? `${base} · ${codeWikiProLabel.value}` : base;
});

const hasActiveCodeWiki = computed(() =>
  codeWikis.value.some((w) => w.status !== 'ready' && w.status !== 'failed')
);

function codeWikiDisplayProgress(item: CodeWikiItem) {
  return computeCodeWikiDisplayProgress({
    status: item.status,
    storedProgress: item.progress,
    progressDetail: item.progressDetail,
  });
}

function codeWikiStageText(item: CodeWikiItem) {
  return computeCodeWikiStageLabel({
    status: item.status,
    stageMessage: item.stageMessage,
    progressDetail: item.progressDetail,
    queue: item.queue,
  });
}

const pendingQuotaRequest = computed(() =>
  myQuotaRequests.value.find((r) => r.status === 'pending') ?? null
);

function syncCodeWikiPoll() {
  if (hasActiveCodeWiki.value) {
    if (!codeWikiPollTimer) {
      codeWikiPollTimer = setInterval(() => {
        void loadCodeWikis();
      }, 2000);
    }
  } else if (codeWikiPollTimer) {
    clearInterval(codeWikiPollTimer);
    codeWikiPollTimer = null;
  }
}

async function loadCodeWikis() {
  codeWikiLoading.value = true;
  try {
    const res = await api.listMyCodeWikis();
    codeWikis.value = res.items;
    codeWikiQuota.value = res.quota;
    codeWikiUnlimited.value = !!res.unlimited;
    const pq = res.proModelQuota;
    if (!pq) {
      codeWikiProLabel.value = '';
    } else if (pq.unlimited) {
      codeWikiProLabel.value = 'Pro 不限';
    } else {
      codeWikiProLabel.value = `Pro ${pq.used}/${pq.limit}`;
    }
  } catch {
    /* ignore */
  } finally {
    codeWikiLoading.value = false;
    syncCodeWikiPoll();
  }
}

async function onQuotaRequestSubmitted() {
  await loadQuotaRequests();
  await loadCodeWikis();
}

async function refreshCodeWiki(id: string) {
  codeWikiBusy.value = id;
  try {
    await api.updateCodeWiki(id);
    await loadCodeWikis();
    await router.push({ name: 'code-wiki-progress', params: { id } });
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '更新失败');
  } finally {
    codeWikiBusy.value = null;
  }
}

async function removeCodeWiki(id: string) {
  if (!window.confirm('删除后将同时删除该仓库生成的全部 Wiki 文档，并停止排队/进行中的生成任务，确认？')) return;
  codeWikiBusy.value = id;
  try {
    const res = await api.deleteCodeWiki(id);
    await loadCodeWikis();
    // 同步清掉侧栏/缓存中的文档树，避免「登记删了文档还在」
    if (res.deletedSpaceIds?.length) {
      // 删了子空间，需要刷新空间树
      await wiki.bootstrap();
    } else if (res.deletedPageIds?.length) {
      wiki.removePagesLocal(res.deletedPageIds);
    } else {
      await wiki.bootstrap();
    }
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '删除失败');
  } finally {
    codeWikiBusy.value = null;
  }
}

function openCodeWikiPage(item: CodeWikiItem) {
  if (item.status === 'ready' && item.rootPageId) {
    openDoc(item.wikiSpaceId || item.spaceId, item.rootPageId);
    return;
  }
  router.push({ name: 'code-wiki-progress', params: { id: item.id } });
}

function statusText(s: string) {
  const map: Record<string, string> = {
    pending: '排队中',
    cloning: '克隆中',
    analyzing: '分析中',
    writing: '撰写中',
    indexing: '索引中',
    ready: '已完成',
    failed: '失败',
    updating: '更新中',
  };
  return map[s] || s;
}

onMounted(loadCodeWikis);
onBeforeUnmount(() => {
  if (codeWikiPollTimer) {
    clearInterval(codeWikiPollTimer);
    codeWikiPollTimer = null;
  }
});
</script>

<template>
  <div class="iwiki-container iwiki-container--narrow profile-page iwiki-animate-in">
    <header class="profile-head iwiki-surface">
      <SlAvatar :name="wiki.currentUser.name" :src="avatarUrl" size="lg" />
      <div class="profile-head__info">
        <h1 class="profile-head__name">{{ wiki.currentUser.name }}</h1>
        <p v-if="wiki.currentUser.email" class="profile-head__email">{{ wiki.currentUser.email }}</p>
        <div class="profile-org">
          <span
            class="profile-org__dot"
            :style="{ background: auth.activeOrganization?.themeColor || 'var(--iwiki-primary)' }"
            aria-hidden="true"
          />
          <span class="profile-org__label">
            当前组织：<strong>{{ auth.activeOrganization?.name || '未加入组织' }}</strong>
          </span>
          <label v-if="auth.organizations.length > 1" class="profile-org__switch">
            <span class="profile-org__switch-text">切换</span>
            <select
              :value="auth.user?.organizationId || ''"
              :disabled="Boolean(switchingOrgId)"
              @change="changeOrganization"
            >
              <option v-for="org in auth.organizations" :key="org.id" :value="org.id">
                {{ org.name }}（{{ orgRoleLabel(org.role) }}）
              </option>
            </select>
          </label>
          <span v-if="switchingOrgId" class="profile-org__hint">正在切换…</span>
          <span v-else-if="orgSwitchError" class="profile-org__error">{{ orgSwitchError }}</span>
        </div>
      </div>
      <button
        type="button"
        class="profile-head__admin"
        @click="router.push({ name: 'join-org' })"
      >
        申请加入组织
      </button>
      <button
        v-if="canManageActiveOrg"
        type="button"
        class="profile-head__admin"
        @click="openOrgSettings"
      >
        管理组织
      </button>
      <button
        v-if="wiki.isPlatformAdmin"
        type="button"
        class="profile-head__admin"
        @click="router.push({ name: 'admin' })"
      >
        平台管理
      </button>
      <AddDocButton @click="startNewDocument" />
      <button type="button" class="profile-head__logout" @click="logout">退出</button>
    </header>

    <div class="profile-tabs iwiki-surface" role="tablist" aria-label="个人主页">
      <button
        v-for="t in profileTabs"
        :key="t.key"
        type="button"
        role="tab"
        class="profile-tab"
        :class="{ 'profile-tab--active': activeTab === t.key }"
        :aria-selected="activeTab === t.key"
        @click="switchTab(t.key)"
      >
        {{ t.label }}
        <span
          v-if="t.badge"
          class="profile-tab__badge"
          :class="{ 'profile-tab__badge--warn': t.warn }"
        >
          {{ t.badge }}
        </span>
      </button>
    </div>

    <!-- 我的文档 -->
    <div v-if="activeTab === 'documents'">
      <section class="profile-section">
        <div class="my-docs__section-head">
          <h2 class="iwiki-section-label">全部文档</h2>
          <span class="my-docs__count">{{ myDocuments.length }} 篇</span>
        </div>
        <ul v-if="pagedDocuments.length" class="profile-docs iwiki-surface">
          <li
            v-for="doc in pagedDocuments"
            :key="doc.id"
            class="profile-doc"
            @click="openDoc(doc.spaceId, doc.id)"
          >
            <div class="profile-doc__body">
              <h3 class="profile-doc__title">{{ doc.title }}</h3>
              <p class="profile-doc__content">{{ excerpt(doc.content) }}</p>
              <span class="profile-doc__meta">
                {{ wiki.getSpace(doc.spaceId)?.name }} · {{ wiki.visibilityLabel(doc.visibility) }} · {{ doc.updatedAt }}
              </span>
            </div>
            <svg class="profile-doc__arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M9 18l6-6-6-6"/>
            </svg>
          </li>
        </ul>
        <p v-else class="iwiki-empty">还没有文档，点击右上角 + 添加</p>
        <div v-if="myDocuments.length > DOC_PAGE_SIZE" class="my-docs__pager">
          <SlPagination
            :page="docPage"
            :page-size="DOC_PAGE_SIZE"
            :total="myDocuments.length"
            @update:page="(p: number) => (docPage = p)"
          />
        </div>
      </section>
    </div>

    <RecycleBin v-else-if="activeTab === 'trash'" />

    <!-- 我的申请 -->
    <div v-else-if="activeTab === 'requests'">
        <ul v-if="myRequests.length || myQuotaRequests.length" class="profile-access">
          <li v-for="req in myQuotaRequests" :key="req.id" class="profile-access__item iwiki-surface">
            <div class="profile-access__main">
              <div class="profile-access__head">
                <h3 class="profile-access__title">
                  CodeWiki 配额 → {{ req.requestedQuota }}
                </h3>
                <span class="profile-access__type profile-access__type--edit">配额</span>
                <span class="profile-access__status" :class="statusClass(req.status)">
                  {{ statusLabel(req.status) }}
                </span>
              </div>
              <p class="profile-access__meta">
                当时已用 {{ req.used }}
                <template v-if="req.currentQuota != null"> / 上限 {{ req.currentQuota }}</template>
              </p>
              <p v-if="req.message" class="profile-access__message">留言：{{ req.message }}</p>
              <p class="profile-access__approver">
                <span class="profile-access__time">{{ req.createdAt }}</span>
              </p>
              <p v-if="remindError?.id === req.id" class="profile-access__error">
                {{ remindError.message }}
              </p>
            </div>
            <div class="profile-access__actions">
              <template v-if="req.status === 'pending'">
                <SlButton
                  size="sm"
                  :disabled="remindLoading === req.id"
                  @click="handleRemindQuota(req.id)"
                >
                  {{
                    remindLoading === req.id
                      ? '发送中…'
                      : remindDone === req.id
                        ? '已发送提醒'
                        : '发送邮件提醒'
                  }}
                </SlButton>
                <SlButton size="sm" variant="secondary" @click="copyText(approvalUrl(req))">
                  复制审批链接
                </SlButton>
              </template>
            </div>
          </li>
          <li v-for="req in myRequests" :key="req.id" class="profile-access__item iwiki-surface">
            <div class="profile-access__main">
              <div class="profile-access__head">
                <h3 class="profile-access__title">{{ req.pageTitle }}</h3>
                <span
                  class="profile-access__type"
                  :class="{ 'profile-access__type--edit': req.type === 'edit' }"
                >
                  {{ requestTypeLabel(req.type) }}
                </span>
                <span class="profile-access__status" :class="statusClass(req.status)">
                  {{ statusLabel(req.status) }}
                </span>
              </div>
              <p class="profile-access__meta">
                {{ req.spaceName }} · {{ wiki.visibilityLabel(req.pageVisibility) }}
              </p>
              <p class="profile-access__approver">
                审批人：<strong>{{ req.approverName }}</strong>
                <span class="profile-access__time"> · {{ req.createdAt }}</span>
              </p>
              <p v-if="remindError?.id === req.id" class="profile-access__error">
                {{ remindError.message }}
              </p>
            </div>
            <div class="profile-access__actions">
              <SlButton
                v-if="req.status === 'approved'"
                size="sm"
                @click="openDoc(req.spaceId, req.pageId)"
              >
                查看文档
              </SlButton>
              <template v-else-if="req.status === 'pending'">
                <SlButton
                  size="sm"
                  :disabled="remindLoading === req.id"
                  @click="handleRemind(req.id)"
                >
                  {{
                    remindLoading === req.id
                      ? '发送中…'
                      : remindDone === req.id
                        ? '已发送提醒'
                        : '发送提醒'
                  }}
                </SlButton>
                <SlButton size="sm" variant="secondary" @click="copyText(approvalUrl(req))">
                  复制审批链接
                </SlButton>
              </template>
            </div>
          </li>
        </ul>
        <p v-else class="iwiki-empty">暂无申请记录</p>
      </div>

      <!-- 待我审批 -->
    <div v-else-if="activeTab === 'approvals'">
        <ul
          v-if="pendingApprovals.length || pendingQuotaApprovals.length"
          class="profile-access"
        >
          <li
            v-for="req in pendingQuotaApprovals"
            :key="req.id"
            class="profile-access__item iwiki-surface"
          >
            <div class="profile-access__main">
              <div class="profile-access__head">
                <h3 class="profile-access__title">
                  CodeWiki 配额 → {{ req.requestedQuota }}
                </h3>
                <span class="profile-access__type profile-access__type--edit">配额</span>
                <span class="profile-access__status profile-access__status--pending">待处理</span>
              </div>
              <p class="profile-access__meta">
                当前已用 {{ req.used }}
                <template v-if="req.currentQuota != null"> / 上限 {{ req.currentQuota }}</template>
              </p>
              <p class="profile-access__approver">
                申请人：<strong>{{ req.userName }}</strong>
                <span class="profile-access__time"> · {{ req.createdAt }}</span>
              </p>
              <p v-if="req.message" class="profile-access__message">留言：{{ req.message }}</p>
            </div>
            <div class="profile-access__actions">
              <SlButton
                size="sm"
                :disabled="actionLoading === req.id"
                @click="handleApproveQuota(req.id)"
              >
                批准
              </SlButton>
              <SlButton
                size="sm"
                variant="secondary"
                :disabled="actionLoading === req.id"
                @click="handleRejectQuota(req.id)"
              >
                拒绝
              </SlButton>
            </div>
          </li>
          <li v-for="req in pendingApprovals" :key="req.id" class="profile-access__item iwiki-surface">
            <div class="profile-access__main">
              <div class="profile-access__head">
                <h3 class="profile-access__title">{{ req.pageTitle }}</h3>
                <span
                  class="profile-access__type"
                  :class="{ 'profile-access__type--edit': req.type === 'edit' }"
                >
                  {{ requestTypeLabel(req.type) }}
                </span>
                <span class="profile-access__status profile-access__status--pending">待处理</span>
              </div>
              <p class="profile-access__meta">{{ req.spaceName }} · {{ wiki.visibilityLabel(req.pageVisibility) }}</p>
              <p class="profile-access__approver">
                申请人：<strong>{{ req.userName }}</strong>
                <span class="profile-access__time"> · {{ req.createdAt }}</span>
              </p>
              <p v-if="req.message" class="profile-access__message">留言：{{ req.message }}</p>
            </div>
            <div class="profile-access__actions">
              <SlButton
                size="sm"
                :disabled="actionLoading === req.id"
                @click="handleApprove(req.id)"
              >
                批准
              </SlButton>
              <SlButton
                size="sm"
                variant="secondary"
                :disabled="actionLoading === req.id"
                @click="handleReject(req.id)"
              >
                拒绝
              </SlButton>
            </div>
          </li>
        </ul>
        <p v-else class="iwiki-empty">暂无待审批申请</p>
      </div>

    <!-- CodeWiki -->
    <div v-else-if="activeTab === 'codewiki'">
    <section class="profile-section">
      <div class="profile-cw__head">
        <h2 class="iwiki-section-label">我的 CodeWiki</h2>
        <div class="profile-cw__actions">
          <span class="profile-cw__quota">{{ codeWikiQuotaLabel }}</span>
          <SlButton
            v-if="!codeWikiUnlimited"
            size="sm"
            variant="secondary"
            :disabled="!!pendingQuotaRequest"
            @click="showQuotaRequestModal = true"
          >
            {{ pendingQuotaRequest ? '配额审批中' : '申请提高配额' }}
          </SlButton>
          <SlButton size="sm" @click="showCodeWikiModal = true">新建</SlButton>
        </div>
      </div>
      <ul v-if="codeWikis.length" class="profile-cw-list">
        <li v-for="item in codeWikis" :key="item.id" class="profile-cw iwiki-surface">
          <button type="button" class="profile-cw__main" @click="openCodeWikiPage(item)">
            <span class="profile-cw__title">{{ item.repoName || item.repoUrl }}</span>
            <span class="profile-cw__meta">
              {{ statusText(item.status) }}
              <template v-if="item.status !== 'ready' && item.status !== 'failed'">
                · {{ codeWikiDisplayProgress(item) }}% · {{ codeWikiStageText(item) }}
              </template>
              <template v-else-if="item.status === 'ready' && item.updatedAt">
                · {{ item.updatedAt.slice(0, 10) }}
              </template>
              <template v-else-if="item.errorMessage"> · {{ item.errorMessage.slice(0, 80) }}</template>
            </span>
          </button>
          <div class="profile-cw__btns">
            <SlButton
              size="sm"
              variant="secondary"
              :disabled="codeWikiBusy === item.id || (item.status !== 'ready' && item.status !== 'failed')"
              @click="refreshCodeWiki(item.id)"
            >
              更新
            </SlButton>
            <SlButton
              size="sm"
              variant="secondary"
              :disabled="codeWikiBusy === item.id"
              @click="removeCodeWiki(item.id)"
            >
              删除
            </SlButton>
          </div>
        </li>
      </ul>
      <p v-else-if="!codeWikiLoading" class="iwiki-empty">还没有 CodeWiki，点击「新建」粘贴 Git 地址开始生成</p>
    </section>
    </div>

    <!-- 账号安全 -->
    <div v-else-if="activeTab === 'security'">
    <section class="profile-section">
      <h2 class="iwiki-section-label">账号安全</h2>
      <div class="profile-security iwiki-surface">
        <p class="profile-security__desc">
          日常登录使用 UniSSO 统一身份认证。这里的「故障备用密码」只在 UniSSO 不可用时
          用于临时登录，平时不参与任何登录流程。
        </p>
        <p class="profile-security__status">
          当前状态：
          <strong>{{ localPasswordLoading ? '读取中…' : localPasswordEnabled ? '已设置' : '未设置' }}</strong>
        </p>
        <form class="profile-security__form" @submit.prevent="saveLocalPassword">
          <label class="profile-security__field">
            <span>新密码</span>
            <input
              v-model="localPassword"
              type="password"
              autocomplete="new-password"
              placeholder="至少 8 位"
            />
          </label>
          <label class="profile-security__field">
            <span>确认密码</span>
            <input
              v-model="localPasswordConfirm"
              type="password"
              autocomplete="new-password"
              placeholder="再次输入"
            />
          </label>
          <SlButton size="sm" :disabled="localPasswordSaving" @click="saveLocalPassword">
            {{ localPasswordSaving ? '保存中…' : localPasswordEnabled ? '更新备用密码' : '设置备用密码' }}
          </SlButton>
        </form>
        <p v-if="localPasswordError" class="profile-security__error">{{ localPasswordError }}</p>
        <p v-else-if="localPasswordSaved" class="profile-security__ok">备用密码已保存</p>
      </div>
    </section>
    </div>

    <!-- 外观设置 -->
    <div v-else-if="activeTab === 'appearance'">
    <section class="profile-section">
      <h2 class="iwiki-section-label">外观设置</h2>
      <div class="profile-appearance iwiki-surface">
        <p class="profile-appearance__desc">选择界面与正文使用的字体，仅对本浏览器生效。</p>
        <div class="font-grid" role="radiogroup" aria-label="字体偏好">
          <button
            v-for="p in FONT_PREFS"
            :key="p.value"
            type="button"
            class="font-card"
            :class="{ 'font-card--active': fontPref === p.value }"
            :style="{ fontFamily: fontStackFor(p.value) }"
            role="radio"
            :aria-checked="fontPref === p.value"
            @click="setFontPref(p.value)"
          >
            <span class="font-card__sample">{{ p.sample }}</span>
            <span class="font-card__name">{{ p.label }}</span>
            <span class="font-card__desc">{{ p.desc }}</span>
          </button>
        </div>
      </div>
    </section>
    </div>

    <!-- API Token -->
    <div v-else-if="activeTab === 'tokens'">
    <section class="profile-section">
      <h2 class="iwiki-section-label">MCP / API Token</h2>
      <div class="profile-tokens iwiki-surface">
        <p class="profile-tokens__desc">
          用于脚本或 AI 助手调用 iWiki 开放 API（请求头 <code>Authorization: Bearer iwk_...</code>），
          与你本人拥有相同的文档权限。使用说明见
          <code>docs/skills/iwiki-api/SKILL.md</code>。
        </p>
        <form class="profile-tokens__form" @submit.prevent="handleCreateToken">
          <SlInput
            v-model="tokenName"
            placeholder="Token 名称，如：Cursor 助手"
            class="profile-tokens__input"
          />
          <select v-model="tokenScope" class="profile-tokens__scope" aria-label="Token 权限">
            <option value="read-write">可读写（发布/编辑，默认）</option>
            <option value="read">只读（仅查阅/检索/导出）</option>
          </select>
          <SlButton size="sm" :disabled="createLoading || !tokenName.trim()" @click="handleCreateToken">
            {{ createLoading ? '创建中…' : '创建 Token' }}
          </SlButton>
        </form>
        <p v-if="createError" class="profile-tokens__error">{{ createError }}</p>
        <ul v-if="tokens.length" class="profile-tokens__list">
          <li v-for="t in tokens" :key="t.id" class="profile-tokens__item">
            <div class="profile-tokens__info">
              <span class="profile-tokens__name">{{ t.name }}</span>
              <span class="profile-tokens__meta">
                {{ t.scope === 'read-write' ? '可写' : '只读' }} ·
                创建于 {{ t.createdAt.slice(0, 10) }} ·
                {{ t.lastUsedAt ? `最近使用 ${t.lastUsedAt.slice(0, 10)}` : '从未使用' }}
              </span>
            </div>
            <SlButton
              size="sm"
              variant="secondary"
              :disabled="revokeLoading === t.id"
              @click="handleRevokeToken(t.id)"
            >
              {{ revokeLoading === t.id ? '吊销中…' : '吊销' }}
            </SlButton>
          </li>
        </ul>
        <p v-else-if="!tokensLoading" class="profile-tokens__empty">暂无 Token</p>

        <!--
          使用说明：做了功能但用户不知道怎么用等于没做。折叠面板默认收起，
          不干扰只想拿个 Token 的用户；点开就是可直接复制的接入配置。
        -->
        <details class="profile-tokens__usage">
          <summary>怎么用？—— 把 iWiki 接入 Claude Desktop / Cursor 等 AI 客户端</summary>
          <div class="profile-tokens__usage-body">
            <p>
              iWiki 内置 MCP Server：创建一个 Token，AI 客户端就能搜索你的知识库、读取文档、
              写 AI 笔记、追加 / 改写富文档正文，甚至直接编辑简历、PPT、表格、流程图的
              内容（走三路合并、可在历史版本回滚）。
              <strong>用谁的 Token，AI 就只能读写谁有权限的内容</strong>，
              与你在网页端的权限完全一致。
            </p>

            <h4>Token 权限怎么选</h4>
            <ul class="profile-tokens__usage-list">
              <li><strong>可读写（默认）</strong>：发布笔记、编辑你有权限的文档、传附件、检索导出——Obsidian「一键开源」开箱即用。</li>
              <li><strong>只读</strong>：只保留搜索、读文档、导出、AI 问答——发给不受信任的脚本时用。</li>
            </ul>
            <p class="profile-tokens__usage-hint">
              删除类操作任何 Token 都不能做（只能登录网页操作）；写操作全程留版本记录，可随时回滚；Token 可随时吊销。
            </p>

            <h4>内容该发到哪个空间？</h4>
            <p class="profile-tokens__usage-hint">
              每个空间都有「空间介绍」，AI 会先读它判断内容去向：
              <strong>公共知识库</strong>全员可读、可开放共建（AI 可直接发布）；
              <strong>团队知识库</strong>面向团队与小群体；
              <strong>我的知识库</strong>默认私密，AI 笔记默认落在这里。
              五大知识板块（科研 / 课程 / 成长 / 学生工作 / 军理）由管理员从公共内容中汇聚维护，课件可在课程板块自由贡献。
            </p>

            <h4>Obsidian 用户四式（AI 客户端里的斜杠命令）</h4>
            <ul class="profile-tokens__usage-list">
              <li><code>publish-current-note</code> 一键开源：本地笔记（含图片）发布到知识库；frontmatter 里的 iwiki-id 让下次发布自动对齐更新，冲突如实报告、绝不静默覆盖。</li>
              <li><code>pull-space</code> 一键补充：把空间文档拉成本地笔记（保留同步凭证）。</li>
              <li><code>enrich-note</code> 对照完善：检索知识库，指出你笔记与公共内容的出入，给可粘贴的双链引用。</li>
              <li><code>final-review</code> 期末合集：课件 + 笔记 + 知识库内容合成复习文档，确认后一键开源。</li>
            </ul>

            <h4>方式一：远程接入（推荐，无需本地代码）</h4>
            <p class="profile-tokens__usage-hint">MCP 服务地址（复制进客户端配置）：</p>
            <SlCopyField label="MCP 端点" :value="mcpEndpoint" />
            <p class="profile-tokens__usage-hint">
              Claude Desktop / Cursor 的 <code>mcpServers</code> 配置示例（把令牌换成你刚创建的）：
            </p>
            <pre class="profile-tokens__usage-code">{{ mcpConfigSample }}</pre>

            <h4>方式二：本机直连（开发者，与后端同机时）</h4>
            <p class="profile-tokens__usage-hint">
              本机 clone 仓库后运行 <code>apps/iwiki-mcp/bin/iwiki-mcp</code>（stdio 直读同一数据库），
              配置方法见仓库 <code>apps/iwiki-mcp/README.md</code>。
            </p>

            <h4>方式三：HTTP API 直调（写脚本 / 自动化）</h4>
            <p class="profile-tokens__usage-hint">
              请求头携带 <code>Authorization: Bearer iwk_...</code> 即可调用 REST API
              与 <code>POST {{ mcpEndpoint }}</code>（JSON-RPC）。
            </p>

            <p class="profile-tokens__usage-warn">
              注意：Token 等同于你的账号操作权限，请勿分享给不受信任的人；一旦泄露，立即在上方吊销并重建。
            </p>
          </div>
        </details>
      </div>
    </section>
    </div>

    <!-- 登录设备 -->
    <div v-else-if="activeTab === 'sessions'">
    <section class="profile-section">
      <h2 class="iwiki-section-label">登录设备</h2>
      <div class="profile-sessions iwiki-surface">
        <p class="profile-sessions__desc">
          登录状态由服务端签发并保存（30 天未使用自动失效）。这里列出仍然有效的登录，
          认出不是自己的设备就下线它；怀疑凭证泄露时「全端下线」，然后重新登录。
        </p>
        <p v-if="sessionsError" class="profile-sessions__error">{{ sessionsError }}</p>
        <ul v-if="sessions.length" class="profile-sessions__list">
          <li v-for="s in sessions" :key="s.id" class="profile-sessions__item">
            <div class="profile-sessions__info">
              <span class="profile-sessions__device">{{ summarizeUserAgent(s.userAgent) }}</span>
              <span class="profile-sessions__meta">
                登录于 {{ formatSessionDate(s.createdAt) }} ·
                {{ formatSessionActivity(s.lastUsedAt) }} ·
                {{ formatSessionExpiry(s.expiresAt) }}
                <template v-if="s.ip"> · 来源 {{ s.ip }}</template>
              </span>
            </div>
            <SlButton
              size="sm"
              variant="secondary"
              :disabled="revokeSessionLoading === s.id"
              @click="handleRevokeSession(s.id)"
            >
              {{ revokeSessionLoading === s.id ? '下线中…' : '下线' }}
            </SlButton>
          </li>
        </ul>
        <p v-else-if="!sessionsLoading" class="profile-sessions__empty">暂无其它有效登录</p>
        <div class="profile-sessions__actions">
          <SlButton variant="secondary" :disabled="logoutAllLoading" @click="handleLogoutAll">
            {{ logoutAllLoading ? '下线中…' : '全端下线' }}
          </SlButton>
        </div>
      </div>
    </section>
    </div>

    <SlModal :model-value="showTokenModal" title="Token 创建成功" width="480px" @update:model-value="closeTokenModal">
      <template v-if="createdToken">
        <p class="profile-tokens__modal-warn">
          请立即复制并妥善保存，<strong>该 Token 只显示这一次</strong>，关闭后无法再次查看。
        </p>
        <SlCopyField :label="createdToken.name" :value="createdToken.token" @copy="markTokenCopied" />
        <p v-if="tokenCopied" class="profile-tokens__modal-copied">已复制到剪贴板</p>
        <p class="profile-tokens__modal-next">
          下一步：把它填进 AI 客户端的 MCP 配置即可让 AI 使用你的知识库——具体配置见
          「API Token」区块下方的使用说明。
        </p>
      </template>
      <template #footer>
        <SlButton @click="closeTokenModal">我已保存</SlButton>
      </template>
    </SlModal>

    <CodeWikiRegisterModal v-model="showCodeWikiModal" @registered="loadCodeWikis" />
    <CodeWikiQuotaRequestModal
      v-model="showQuotaRequestModal"
      :current-quota="codeWikiQuota"
      :used="codeWikis.length"
      @submitted="onQuotaRequestSubmitted"
    />
  </div>
</template>

<style scoped>
.profile-page { padding-bottom: 2rem; }
.profile-cw__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 0.75rem;
}
.profile-cw__head .iwiki-section-label { margin: 0; }
.profile-cw__actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
.profile-cw__quota {
  font-size: 12px;
  color: var(--iwiki-muted-fg, #64748b);
}
.profile-cw-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.profile-cw {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
}
.profile-cw__main {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  padding: 0;
}
.profile-cw__title {
  display: block;
  font-size: 14px;
  font-weight: 600;
  color: var(--iwiki-fg, #0f172a);
}
.profile-cw__meta {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  color: var(--iwiki-muted-fg, #64748b);
}
.profile-cw__btns {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.profile-head {
  display: flex;
  align-items: center;
  gap: 0.875rem;
  padding: 0.875rem 1.125rem;
  margin-bottom: 1rem;
}
.profile-head__info { flex: 1; min-width: 0; }
.profile-head__name {
  font-size: 1.125rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  margin: 0 0 0.125rem;
}
.profile-head__email {
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
  margin: 0;
}
.profile-org {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.375rem 0.5rem;
  margin-top: 0.375rem;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.profile-org__dot {
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 50%;
  flex-shrink: 0;
}
.profile-org__label strong { color: var(--iwiki-fg); font-weight: 600; }
.profile-org__switch {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}
.profile-org__switch-text { color: var(--iwiki-muted-fg); }
.profile-org__switch select {
  font: inherit;
  padding: 0.1rem 0.3rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 6px;
  background: var(--iwiki-surface);
  color: var(--iwiki-fg);
  cursor: pointer;
}
.profile-org__switch select:disabled { cursor: progress; opacity: 0.6; }
.profile-org__hint { color: var(--iwiki-muted-fg); }
.profile-org__error { color: var(--iwiki-danger, #dc2626); }
.profile-head__admin {
  border: 1px solid var(--iwiki-border-subtle);
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  padding: 0.3125rem 0.625rem;
  border-radius: var(--iwiki-radius);
}
.profile-head__admin:hover {
  background: var(--iwiki-muted);
  color: var(--iwiki-fg);
}
.profile-head__logout {
  border: none;
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
  cursor: pointer;
  padding: 0.3125rem 0.5rem;
  border-radius: var(--iwiki-radius);
}
.profile-head__logout:hover {
  color: var(--iwiki-fg);
  background: var(--iwiki-muted);
}
.profile-section { margin-bottom: 2rem; }
.profile-section__tabs {
  display: flex;
  gap: 0.375rem;
  margin-bottom: 1rem;
}
/*
 * tab 条：允许换行（chips 式）。桌面宽度放得下自然单行；手机上换行铺开，
 * 七个入口全部可见——横滑 + 隐藏滚动条曾让「外观设置/MCP 接入」完全不可发现。
 */
.profile-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  padding: 0.375rem;
  margin-bottom: 1rem;
}
.my-docs__section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.625rem;
}
.my-docs__section-head .iwiki-section-label { margin: 0; }
.my-docs__count {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.my-docs__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 0.75rem;
}
.profile-tab {
  display: inline-flex;
  align-items: center;
  gap: 0.3125rem;
  flex-shrink: 0;
  padding: 0.3125rem 0.75rem;
  border: 1px solid transparent;
  border-radius: var(--iwiki-radius);
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease;
}
.profile-tab:hover {
  background: var(--iwiki-muted);
  color: var(--iwiki-fg);
}
.profile-tab:focus-visible {
  outline: 2px solid var(--iwiki-primary);
  outline-offset: 2px;
}
.profile-tab--active {
  /* 选中态：主色浅底 + 主色字（对标飞书 tab，不搞渐变和投影） */
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
  font-weight: 600;
}
.profile-tab__badge {
  min-width: 1.125rem;
  height: 1.125rem;
  padding: 0 0.3125rem;
  border-radius: 999px;
  background: var(--iwiki-primary);
  color: #fff;
  font-size: 0.625rem;
  line-height: 1.125rem;
  text-align: center;
}
.profile-tab__badge--warn { background: #d97706; }
/* 实心蓝底上的角标改为白底，保证数字依然清晰 */
.profile-tab--active .profile-tab__badge {
  background: #fff;
  color: var(--iwiki-primary-active);
}
.profile-tab--active .profile-tab__badge--warn {
  background: #fff;
  color: #b45309;
}
.profile-access {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}
.profile-access__item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding: 1rem 1.125rem;
}
.profile-access__head {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  margin-bottom: 0.375rem;
}
.profile-access__title {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 600;
}
.profile-access__status {
  font-size: 0.6875rem;
  font-weight: 600;
  padding: 0.125rem 0.5rem;
  border-radius: 999px;
}
.profile-access__status--pending { background: #fef3c7; color: #b45309; }
.profile-access__status--approved { background: #ecfdf5; color: #059669; }
.profile-access__status--rejected { background: #fef2f2; color: #dc2626; }
.profile-access__type {
  font-size: 0.6875rem;
  font-weight: 600;
  padding: 0.125rem 0.5rem;
  border-radius: 999px;
  background: var(--iwiki-muted);
  color: var(--iwiki-muted-fg);
}
.profile-access__type--edit {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
.profile-access__message {
  margin: 0.375rem 0 0;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  background: var(--iwiki-muted);
  padding: 0.375rem 0.625rem;
  border-radius: var(--iwiki-radius);
}
.profile-access__error {
  margin: 0.375rem 0 0;
  font-size: 0.75rem;
  color: #dc2626;
}
.profile-access__meta {
  margin: 0 0 0.25rem;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.profile-access__approver {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
}
.profile-access__time { color: var(--iwiki-muted-fg); }
.profile-access__actions {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 0.375rem;
}
.profile-docs {
  list-style: none;
  margin: 0;
  padding: 0;
  overflow: hidden;
}
.profile-doc {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.5625rem 1rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease);
}
.profile-doc:last-child { border-bottom: none; }
.profile-doc:hover { background: var(--iwiki-muted); }
.profile-doc:active { background: var(--iwiki-muted); }
.profile-doc:hover .profile-doc__arrow {
  opacity: 1;
  transform: translateX(2px);
}
.profile-doc__body { flex: 1; min-width: 0; }
.profile-doc__title {
  font-size: 0.875rem;
  font-weight: 600;
  margin: 0 0 0.125rem;
  color: var(--iwiki-fg);
}
.profile-doc__content {
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  margin: 0 0 0.125rem;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.profile-doc__meta {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.profile-doc__arrow {
  flex-shrink: 0;
  color: var(--iwiki-muted-fg);
  opacity: 0;
  transition: opacity var(--iwiki-duration) var(--iwiki-ease),
              transform var(--iwiki-duration) var(--iwiki-ease);
}
/* 触屏无 hover：箭头常显，保留「可点进」的视觉提示 */
@media (hover: none) {
  .profile-doc__arrow { opacity: 1; }
}
/* ---- 外观：字体偏好 ---- */
.profile-appearance { padding: 1rem 1.125rem; }
.profile-appearance__desc {
  margin: 0 0 0.75rem;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
}
.font-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 0.625rem;
}
.font-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.125rem;
  padding: 0.75rem 0.875rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius-lg);
  background: var(--iwiki-card);
  text-align: left;
  cursor: pointer;
  transition: border-color var(--iwiki-duration) var(--iwiki-ease),
              background var(--iwiki-duration) var(--iwiki-ease);
}
.font-card:hover { border-color: var(--iwiki-primary-border); }
.font-card--active {
  border-color: var(--iwiki-primary);
  background: var(--iwiki-primary-soft);
  box-shadow: 0 0 0 1px var(--iwiki-primary) inset;
}
.font-card__sample {
  font-size: 1.25rem;
  line-height: 1.4;
  color: var(--iwiki-fg);
}
.font-card__name {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--iwiki-fg);
}
.font-card--active .font-card__name { color: var(--iwiki-primary); }
.font-card__desc {
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
}
.profile-tokens { padding: 1rem 1.125rem; }
.profile-tokens__desc {
  margin: 0 0 0.75rem;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  line-height: 1.6;
}
.profile-tokens__desc code {
  font-size: 0.75rem;
  background: var(--iwiki-muted);
  padding: 0.0625rem 0.3125rem;
  border-radius: 4px;
}
.profile-tokens__form {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.profile-tokens__input { flex: 1; min-width: 0; }
.profile-tokens__scope {
  height: 2.25rem;
  padding: 0 0.5rem;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius);
  background: #fff;
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.8125rem;
  flex: none;
}
.profile-tokens__usage-list {
  margin: 0.375rem 0;
  padding-left: 1.25rem;
  font-size: 0.8125rem;
  line-height: 1.8;
  color: var(--iwiki-fg-secondary);
}
.profile-tokens__error {
  margin: 0.5rem 0 0;
  font-size: 0.75rem;
  color: #dc2626;
}
.profile-tokens__list {
  list-style: none;
  margin: 0.875rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.profile-tokens__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.625rem 0;
  border-top: 1px solid var(--iwiki-border-subtle);
}
.profile-tokens__info {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}
.profile-tokens__name {
  font-size: 0.875rem;
  font-weight: 600;
}
.profile-tokens__meta {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.profile-tokens__empty {
  margin: 0.875rem 0 0;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
/* 登录设备：结构与 Token 列表一致，只多了「即将失效」的强调色 */
.profile-sessions__desc {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  line-height: 1.7;
}
.profile-sessions__list {
  list-style: none;
  margin: 0.875rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.profile-sessions__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.625rem 0;
  border-top: 1px solid var(--iwiki-border-subtle);
}
.profile-sessions__info {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  min-width: 0;
}
.profile-sessions__device {
  font-size: 0.875rem;
  font-weight: 600;
}
.profile-sessions__meta {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.profile-sessions__empty {
  margin: 0.875rem 0 0;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.profile-sessions__error {
  margin: 0.75rem 0 0;
  font-size: 0.8125rem;
  color: #dc2626;
}
.profile-sessions__actions {
  margin: 1rem 0 0;
}
.profile-tokens__modal-warn {
  margin: 0 0 0.75rem;
  font-size: 0.8125rem;
  color: #b45309;
  background: #fef3c7;
  padding: 0.5rem 0.75rem;
  border-radius: var(--iwiki-radius);
  line-height: 1.6;
}
.profile-tokens__modal-copied {
  margin: 0.5rem 0 0;
  font-size: 0.75rem;
  color: #059669;
}
.profile-tokens__modal-next {
  margin: 0.75rem 0 0;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  line-height: 1.6;
}
/* ---- Token 使用说明（折叠面板）---- */
.profile-tokens__usage {
  margin-top: 1rem;
  padding-top: 0.85rem;
  border-top: 1px solid var(--iwiki-border-subtle);
}
.profile-tokens__usage summary {
  cursor: pointer;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--iwiki-primary);
  user-select: none;
}
.profile-tokens__usage summary:hover { text-decoration: underline; }
.profile-tokens__usage-body {
  margin-top: 0.75rem;
  display: grid;
  gap: 0.55rem;
  font-size: 0.8125rem;
  line-height: 1.65;
  color: var(--iwiki-fg-secondary);
}
.profile-tokens__usage-body p { margin: 0; }
.profile-tokens__usage-body h4 {
  margin: 0.4rem 0 0;
  font-size: 0.8125rem;
  color: var(--iwiki-fg);
}
.profile-tokens__usage-body code {
  padding: 0 3px;
  border-radius: 4px;
  background: var(--iwiki-muted, #f1f5f9);
  font-size: 0.75rem;
}
.profile-tokens__usage-hint { margin: 0; }
.profile-tokens__usage-code {
  margin: 0.35rem 0 0;
  padding: 0.6rem 0.75rem;
  border-radius: 6px;
  background: #0f172a;
  color: #e2e8f0;
  font-family: var(--sl-font-mono, 'JetBrains Mono', Consolas, monospace);
  font-size: 0.75rem;
  line-height: 1.55;
  overflow-x: auto;
  white-space: pre;
}
.profile-tokens__usage-warn {
  margin: 0.35rem 0 0;
  color: #b45309;
}
/* ---- 手机端（≤640）---- */
@media (max-width: 640px) {
  .profile-head { gap: 0.5rem; padding: 0.75rem 0.875rem; }
  .profile-head__name { font-size: 1rem; }
  .profile-head__email {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .profile-tab { min-height: 2.25rem; }
  .profile-tokens__form { flex-wrap: wrap; }
  .profile-tokens__input { flex: 1 1 100%; }
  .profile-tokens__scope { flex: 1; min-width: 0; }
  .profile-access__item { flex-direction: column; gap: 0.625rem; }
  .profile-access__actions { width: 100%; }
  .profile-cw__head { flex-wrap: wrap; }
  .profile-cw__actions { flex-wrap: wrap; }
}
/* ---- 账号安全：故障备用密码 ---- */
.profile-security__desc { margin: 0 0 0.75rem; font-size: 0.875rem; color: var(--iwiki-muted-fg); }
.profile-security__status { margin: 0 0 1rem; font-size: 0.875rem; }
.profile-security__form { display: flex; flex-direction: column; gap: 0.75rem; max-width: 24rem; }
.profile-security__field { display: flex; flex-direction: column; gap: 0.375rem; font-size: 0.875rem; }
.profile-security__field input {
  padding: 0.55rem 0.75rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-surface-raised, var(--iwiki-bg));
  color: var(--iwiki-fg);
  font-size: 0.9rem;
}
.profile-security__field input:focus { outline: 2px solid var(--iwiki-primary); outline-offset: 1px; }
.profile-security__form .sl-button { align-self: flex-start; }
.profile-security__error { margin: 0.5rem 0 0; color: var(--iwiki-danger, #d92d20); font-size: 0.875rem; }
.profile-security__ok { margin: 0.5rem 0 0; color: var(--iwiki-success, #12805c); font-size: 0.875rem; }
</style>
