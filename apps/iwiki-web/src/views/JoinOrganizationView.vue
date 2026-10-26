<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { getToken } from '@/services/auth-token';
import {
  api,
  type JoinableOrganization,
  type OrganizationJoinRequest,
  type OrganizationJoinStatus,
} from '@/services/api';

const router = useRouter();
const auth = useAuthStore();

const keyword = ref('');
const organizations = ref<JoinableOrganization[]>([]);
const myRequests = ref<OrganizationJoinRequest[]>([]);
const loading = ref(true);
const searching = ref(false);
const error = ref('');
const notice = ref('');
const applyingOrgId = ref('');
const applyMessage = ref('');
const submittingOrgId = ref('');
const actingRequestId = ref('');
const enteringOrgId = ref('');

let searchTimer: ReturnType<typeof setTimeout> | undefined;
let pollTimer: ReturnType<typeof setInterval> | undefined;

const hasOrganization = computed(() => (auth.user?.organizations ?? []).length > 0);
const pendingRequests = computed(() =>
  myRequests.value.filter((request) => request.status === 'pending')
);

const statusLabel: Record<OrganizationJoinStatus, string> = {
  pending: '等待审批',
  approved: '已通过',
  rejected: '已拒绝',
  cancelled: '已撤销',
};

function roleLabel(org: JoinableOrganization) {
  return org.role === 'owner' ? '所有者' : org.role === 'admin' ? '管理员' : '成员';
}

async function loadOrganizations() {
  searching.value = true;
  try {
    organizations.value = (await api.searchJoinableOrganizations(keyword.value)).organizations;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '搜索组织失败';
  } finally {
    searching.value = false;
  }
}

async function loadMyRequests() {
  try {
    myRequests.value = (await api.getMyJoinRequests()).requests;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '读取申请状态失败';
  }
}

function scheduleSearch() {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void loadOrganizations(), 300);
}

function startApply(org: JoinableOrganization) {
  applyingOrgId.value = org.id;
  applyMessage.value = '';
  error.value = '';
  notice.value = '';
}

function cancelApply() {
  applyingOrgId.value = '';
  applyMessage.value = '';
}

async function submitApply(org: JoinableOrganization) {
  if (submittingOrgId.value) return;
  submittingOrgId.value = org.id;
  error.value = '';
  notice.value = '';
  try {
    await api.applyToOrganization(org.id, applyMessage.value);
    notice.value = `已向「${org.name}」提交加入申请，等待管理员审批。`;
    applyingOrgId.value = '';
    applyMessage.value = '';
    await Promise.all([loadOrganizations(), loadMyRequests()]);
    startPolling();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '提交申请失败';
  } finally {
    submittingOrgId.value = '';
  }
}

async function withdraw(request: OrganizationJoinRequest) {
  if (actingRequestId.value) return;
  actingRequestId.value = request.id;
  error.value = '';
  try {
    await api.cancelJoinRequest(request.id);
    notice.value = `已撤销对「${request.orgName}」的申请。`;
    await Promise.all([loadOrganizations(), loadMyRequests()]);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '撤销申请失败';
  } finally {
    actingRequestId.value = '';
  }
}

async function enterOrganization(orgId: string) {
  if (enteringOrgId.value) return;
  enteringOrgId.value = orgId;
  error.value = '';
  try {
    await auth.switchOrganization(orgId);
    await router.replace({ name: 'home' });
  } catch (e) {
    error.value = e instanceof Error ? e.message : '进入组织失败';
  } finally {
    enteringOrgId.value = '';
  }
}

async function enterApproved(request: OrganizationJoinRequest) {
  await enterOrganization(request.orgId);
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    if (!pendingRequests.value.length) {
      stopPolling();
      return;
    }
    void loadMyRequests();
  }, 15000);
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = undefined;
}

async function logout() {
  auth.logout();
  await router.replace({ name: 'login' });
}

onMounted(async () => {
  if (!getToken()) {
    await router.replace({ name: 'login' });
    return;
  }
  if (!auth.user) {
    const ok = await auth.restoreSession();
    if (!ok) {
      await router.replace({ name: 'login' });
      return;
    }
  }
  loading.value = true;
  await Promise.all([loadOrganizations(), loadMyRequests()]);
  loading.value = false;
  startPolling();
});

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer);
  stopPolling();
});
</script>

<template>
  <div class="join-org">
    <div class="join-org__card iwiki-surface iwiki-animate-in">
      <header class="join-org__head">
        <h1 class="join-org__title">加入组织</h1>
        <p class="join-org__desc">
          知识库按组织相互隔离。搜索你要加入的组织并提交申请，管理员审批通过后即可进入。
        </p>
        <p v-if="auth.user" class="join-org__profile">
          当前账号：<strong>{{ auth.user.name }}</strong>
          <span v-if="auth.user.email"> · {{ auth.user.email }}</span>
        </p>
      </header>

      <div v-if="hasOrganization" class="join-org__bar">
        你已加入组织，可继续申请其他组织。
        <button type="button" class="join-org__link" @click="router.push({ name: 'home' })">
          返回工作台
        </button>
      </div>

      <SlAlert v-if="error" variant="error">{{ error }}</SlAlert>
      <p v-if="notice" class="join-org__notice">{{ notice }}</p>

      <section class="join-org__section">
        <h2 class="join-org__section-title">搜索组织</h2>
        <input
          v-model="keyword"
          class="join-org__search"
          type="search"
          placeholder="按组织名称 / 标识 / 简介搜索"
          @input="scheduleSearch"
        />

        <p v-if="loading || searching" class="join-org__muted">正在加载组织…</p>
        <p v-else-if="!organizations.length" class="join-org__muted">
          没有找到匹配的组织，换个关键词试试。
        </p>

        <ul v-else class="join-org__list">
          <li v-for="org in organizations" :key="org.id" class="join-org__item">
            <span class="join-org__dot" :style="{ background: org.themeColor }" aria-hidden="true" />
            <div class="join-org__main">
              <p class="join-org__name">
                {{ org.name }}
                <span v-if="org.isDefault" class="join-org__tag">默认组织</span>
                <span v-if="org.isMember" class="join-org__tag join-org__tag--ok">{{ roleLabel(org) }}</span>
              </p>
              <p class="join-org__meta">
                {{ org.memberCount }} 名成员<template v-if="org.description"> · {{ org.description }}</template>
              </p>

              <div v-if="applyingOrgId === org.id" class="join-org__apply">
                <textarea
                  v-model="applyMessage"
                  rows="2"
                  maxlength="500"
                  placeholder="简单说明加入原因（可选）"
                />
                <div class="join-org__actions">
                  <button
                    type="button"
                    class="join-org__btn join-org__btn--primary"
                    :disabled="submittingOrgId === org.id"
                    @click="submitApply(org)"
                  >
                    {{ submittingOrgId === org.id ? '提交中…' : '提交申请' }}
                  </button>
                  <button type="button" class="join-org__btn" @click="cancelApply">取消</button>
                </div>
              </div>
            </div>

            <div class="join-org__side">
              <button
                v-if="org.isMember"
                type="button"
                class="join-org__btn join-org__btn--primary"
                :disabled="Boolean(enteringOrgId)"
                @click="enterOrganization(org.id)"
              >
                {{ enteringOrgId === org.id ? '进入中…' : '进入' }}
              </button>
              <button
                v-else-if="org.pendingRequestId"
                type="button"
                class="join-org__btn"
                disabled
              >
                等待审批
              </button>
              <button
                v-else
                type="button"
                class="join-org__btn"
                :disabled="Boolean(applyingOrgId)"
                @click="startApply(org)"
              >
                申请加入
              </button>
            </div>
          </li>
        </ul>
      </section>

      <section class="join-org__section">
        <h2 class="join-org__section-title">我的申请</h2>
        <p v-if="!myRequests.length" class="join-org__muted">还没有提交过申请。</p>
        <ul v-else class="join-org__requests">
          <li v-for="request in myRequests" :key="request.id" class="join-org__request">
            <span class="join-org__dot" :style="{ background: request.orgThemeColor }" aria-hidden="true" />
            <div class="join-org__main">
              <p class="join-org__name">{{ request.orgName }}</p>
              <p class="join-org__meta">
                {{ new Date(request.createdAt).toLocaleString() }}
                <template v-if="request.message"> · {{ request.message }}</template>
              </p>
            </div>
            <span class="join-org__status" :data-status="request.status">
              {{ statusLabel[request.status] }}
            </span>
            <button
              v-if="request.status === 'pending'"
              type="button"
              class="join-org__btn"
              :disabled="actingRequestId === request.id"
              @click="withdraw(request)"
            >
              撤销
            </button>
            <button
              v-else-if="request.status === 'approved'"
              type="button"
              class="join-org__btn join-org__btn--primary"
              :disabled="Boolean(enteringOrgId)"
              @click="enterApproved(request)"
            >
              {{ enteringOrgId === request.orgId ? '进入中…' : '进入组织' }}
            </button>
          </li>
        </ul>
      </section>

      <footer class="join-org__foot">
        <button type="button" class="join-org__link" @click="logout">退出登录</button>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.join-org {
  min-height: 100vh;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 2.5rem 1.25rem;
  background: var(--iwiki-bg);
}
.join-org__card {
  width: 100%;
  max-width: 52rem;
  padding: 2rem 1.75rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.join-org__title { margin: 0 0 0.5rem; font-size: 1.375rem; font-weight: 700; }
.join-org__desc { margin: 0; font-size: 0.875rem; line-height: 1.6; color: var(--iwiki-muted-fg); }
.join-org__profile { margin: 0.5rem 0 0; font-size: 0.8125rem; color: var(--iwiki-muted-fg); }
.join-org__bar {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.625rem 0.75rem;
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-muted);
  font-size: 0.8125rem;
}
.join-org__section { display: flex; flex-direction: column; gap: 0.75rem; }
.join-org__section-title { margin: 0.25rem 0 0; font-size: 1rem; font-weight: 650; }
.join-org__search {
  font: inherit;
  font-size: 0.875rem;
  padding: 0.5625rem 0.75rem;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-surface);
  color: var(--iwiki-fg);
}
.join-org__list, .join-org__requests {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}
.join-org__item, .join-org__request {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.875rem 1rem;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-surface);
}
.join-org__dot { width: 0.75rem; height: 0.75rem; border-radius: 50%; flex-shrink: 0; }
.join-org__main { flex: 1; min-width: 0; }
.join-org__name { margin: 0; font-weight: 600; display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; }
.join-org__meta { margin: 0.1875rem 0 0; font-size: 0.75rem; color: var(--iwiki-muted-fg); word-break: break-word; }
.join-org__tag { font-size: 0.6875rem; font-weight: 500; padding: 0.0625rem 0.375rem; border-radius: 5px; background: var(--iwiki-muted); color: var(--iwiki-muted-fg); }
.join-org__tag--ok { background: color-mix(in srgb, var(--iwiki-primary) 14%, transparent); color: var(--iwiki-primary); }
.join-org__side { flex-shrink: 0; }
.join-org__apply { margin-top: 0.5rem; display: flex; flex-direction: column; gap: 0.5rem; }
.join-org__apply textarea {
  font: inherit;
  font-size: 0.8125rem;
  padding: 0.4375rem 0.5625rem;
  border: 1px solid var(--iwiki-border);
  border-radius: 7px;
  background: var(--iwiki-surface);
  color: var(--iwiki-fg);
  resize: vertical;
}
.join-org__actions { display: flex; gap: 0.5rem; }
.join-org__btn {
  font: inherit;
  font-size: 0.8125rem;
  padding: 0.4375rem 0.75rem;
  border-radius: 7px;
  border: 1px solid var(--iwiki-border);
  background: var(--iwiki-surface);
  color: var(--iwiki-fg);
  cursor: pointer;
}
.join-org__btn:disabled { opacity: 0.55; cursor: progress; }
.join-org__btn--primary { background: var(--iwiki-primary); border-color: var(--iwiki-primary); color: #fff; }
.join-org__link { border: 0; background: none; padding: 0; color: var(--iwiki-primary); font-size: 0.8125rem; cursor: pointer; text-decoration: underline; }
.join-org__notice { margin: 0; padding: 0.5rem 0.75rem; border-radius: 7px; background: color-mix(in srgb, var(--iwiki-primary) 10%, transparent); font-size: 0.8125rem; }
.join-org__muted { margin: 0; font-size: 0.8125rem; color: var(--iwiki-muted-fg); }
.join-org__status { font-size: 0.75rem; flex-shrink: 0; padding: 0.125rem 0.5rem; border-radius: 999px; background: var(--iwiki-muted); }
.join-org__status[data-status='approved'] { color: #047857; background: #d1fae5; }
.join-org__status[data-status='rejected'] { color: #b91c1c; background: #fee2e2; }
.join-org__status[data-status='pending'] { color: #92400e; background: #fef3c7; }
.join-org__foot { margin-top: 0.5rem; }
@media (max-width: 640px) {
  .join-org__item, .join-org__request { flex-wrap: wrap; }
  .join-org__side { width: 100%; }
  .join-org__side .join-org__btn { width: 100%; }
}
</style>
