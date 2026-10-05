<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import ResearchState from '@/components/research-space/ResearchState.vue';
import { researchSpaceApi } from '@/services/research-space-api';
import type { ResearchCapabilitiesDto, ResearchPermissionUserDto, ResearchRole } from '@/types/research-space';

const ROLES: Array<{ key: ResearchRole; label: string; hint: string }> = [
  { key: 'research_admin', label: '科研管理员', hint: '管理科研空间全部内容与权限' },
  { key: 'content_publisher', label: '内容发布者', hint: '发布并维护自己的竞赛 / 活动和导师项目' },
  { key: 'meeting_publisher', label: '组会发布者', hint: '发布并维护自己的组会' },
  { key: 'professor_manager', label: '导师资料管理员', hint: '维护导师结构化信息与方向关联' },
];

const capabilities = ref<ResearchCapabilitiesDto | null>(null);
const capabilitiesReady = ref(false);
const searchInput = ref('');
const query = ref('');
const users = ref<ResearchPermissionUserDto[]>([]);
const loading = ref(false);
const loadError = ref('');
const busyKey = ref('');
const actionError = ref('');
const actionNotice = ref('');
let searchTimer: ReturnType<typeof setTimeout> | undefined;

let searchSequence = 0;

async function loadUsers(term: string) {
  const sequence = ++searchSequence;
  loading.value = true;
  loadError.value = '';
  try {
    const result = await researchSpaceApi.searchPermissionUsers(term);
    if (sequence === searchSequence) users.value = result;
  } catch (error) {
    if (sequence === searchSequence) {
      loadError.value = error instanceof Error ? error.message : '用户搜索失败，请稍后重试。';
      users.value = [];
    }
  } finally {
    if (sequence === searchSequence) loading.value = false;
  }
}

function runSearch() {
  void loadUsers(query.value.trim());
}

async function toggleRole(user: ResearchPermissionUserDto, role: ResearchRole) {
  if (busyKey.value) return;
  const enabled = user.roles.includes(role);
  busyKey.value = `${user.id}:${role}`;
  actionError.value = '';
  actionNotice.value = '';
  try {
    if (enabled) await researchSpaceApi.revokeResearchRole(user.id, role);
    else await researchSpaceApi.grantResearchRole(user.id, role);
    actionNotice.value = `${user.name} 的“${ROLES.find((item) => item.key === role)?.label}”已${enabled ? '撤销' : '授予'}。`;
    // Re-read the authoritative backend state after every mutation.
    await loadUsers(query.value.trim());
  } catch (error) {
    actionError.value = error instanceof Error ? error.message : '权限更新失败，请稍后重试。';
    await loadUsers(query.value.trim());
  } finally {
    busyKey.value = '';
  }
}

onMounted(() => {
  void (async () => {
    try {
      capabilities.value = await researchSpaceApi.getCapabilities();
      if (capabilities.value.isResearchAdmin) await loadUsers('');
    } catch {
      capabilities.value = null;
    } finally {
      capabilitiesReady.value = true;
    }
  })();
});
onUnmounted(() => {
  if (searchTimer) clearTimeout(searchTimer);
});

function onSearchInput(value: string) {
  searchInput.value = value;
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { query.value = value.trim(); runSearch(); }, 300);
}
</script>

<template>
  <div class="research-page permissions-page">
    <header class="research-page__header">
      <h1>科研空间权限管理</h1>
      <p>搜索已有 iWiki 用户，并授予或撤销科研空间角色。</p>
    </header>

    <ResearchState v-if="!capabilitiesReady" kind="loading" title="正在确认权限…" />
    <ResearchState
      v-else-if="!capabilities?.isResearchAdmin"
      kind="forbidden"
      title="暂无访问权限"
      description="只有科研管理员可以使用权限管理。"
    />

    <template v-else>
      <label class="permissions-search">
        <span class="permissions-search__icon" aria-hidden="true">⌕</span>
        <span class="sr-only">搜索用户姓名、邮箱或用户 ID</span>
        <input
          type="search"
          placeholder="搜索用户姓名 / 邮箱 / 用户 ID..."
          :value="searchInput"
          @input="onSearchInput(($event.target as HTMLInputElement).value)"
        />
      </label>

      <p v-if="actionNotice" class="permissions-note permissions-note--ok" role="status">{{ actionNotice }}</p>
      <p v-if="actionError" class="permissions-note permissions-note--error" role="alert">{{ actionError }}</p>

      <ResearchState v-if="loading && !users.length" kind="loading" title="正在搜索用户…" />
      <ResearchState v-else-if="loadError" kind="error" title="用户搜索失败" :description="loadError" @retry="runSearch" />
      <ResearchState v-else-if="!users.length" kind="empty" title="没有匹配的用户" :description="query ? '试试调整搜索词。' : '当前没有可管理的用户。'" />

      <ul v-else class="permissions-list" aria-label="用户权限列表">
        <li v-for="user in users" :key="user.id" class="permissions-user">
          <div class="permissions-user__identity">
            <strong>{{ user.name }}</strong>
            <span v-if="user.email">{{ user.email }}</span>
            <code>{{ user.id }}</code>
          </div>
          <div class="permissions-user__roles">
            <button
              v-for="role in ROLES"
              :key="role.key"
              type="button"
              class="role-toggle"
              :class="{ 'role-toggle--active': user.roles.includes(role.key) }"
              :aria-pressed="user.roles.includes(role.key)"
              :disabled="busyKey === `${user.id}:${role.key}`"
              :title="role.hint"
              @click="toggleRole(user, role.key)"
            >
              {{ role.label }}{{ user.roles.includes(role.key) ? ' ✓' : '' }}
            </button>
          </div>
        </li>
      </ul>

      <aside class="permissions-footnote">
        <p><strong>导师文档编辑权说明</strong>：导师万能文档的编辑权限不在此处全局授予。导师本人通过“导师 ↔ iWiki 用户”绑定获得且仅获得自己文档的编辑权；科研管理员始终可以维护全部导师文档。</p>
        <p>最后一名科研管理员不可被撤销；管理员也不能撤销自己的科研管理员角色。</p>
      </aside>
    </template>
  </div>
</template>

<style scoped>
.research-page { width: min(100%, 60rem); margin: 0 auto; }
.research-page__header { margin: 0 0 1.25rem; }
.research-page__header h1 { margin: 0; color: var(--iwiki-fg); font-size: 1.5rem; }
.research-page__header p { margin: 0.5rem 0 0; color: var(--iwiki-fg-secondary); }
.permissions-search { display: flex; min-width: 0; min-height: 3rem; align-items: center; gap: 0.65rem; padding: 0 0.9rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius-lg, var(--iwiki-radius)); background: var(--iwiki-card); }
.permissions-search:focus-within { border-color: var(--iwiki-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--iwiki-primary) 12%, transparent); }
.permissions-search__icon { color: var(--iwiki-fg-secondary); font-size: 1.4rem; line-height: 1; }
.permissions-search input { width: 100%; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--iwiki-fg); font: inherit; }
.permissions-list { display: grid; gap: 0.75rem; margin: 1rem 0 0; padding: 0; list-style: none; }
.permissions-user { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem 1rem; padding: 0.9rem 1rem; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius-lg, var(--iwiki-radius)); background: var(--iwiki-card); }
.permissions-user__identity { display: grid; min-width: 14rem; flex: 1; gap: 0.15rem; }
.permissions-user__identity strong { color: var(--iwiki-fg); }
.permissions-user__identity span { color: var(--iwiki-fg-secondary); font-size: 0.82rem; }
.permissions-user__identity code { color: var(--iwiki-fg-secondary); font-size: 0.75rem; }
.permissions-user__roles { display: flex; flex-wrap: wrap; gap: 0.45rem; }
.role-toggle { min-height: 2.35rem; padding: 0.35rem 0.75rem; border: 1px solid var(--iwiki-border); border-radius: 999px; background: var(--iwiki-card); color: var(--iwiki-fg-secondary); font: inherit; font-size: 0.82rem; cursor: pointer; }
.role-toggle:hover { border-color: var(--iwiki-primary); color: var(--iwiki-primary); }
.role-toggle--active { border-color: var(--iwiki-primary); background: var(--iwiki-primary); color: #fff; }
.role-toggle:disabled { opacity: 0.6; cursor: wait; }
.permissions-note { margin: 0.9rem 0 0; font-size: 0.85rem; }
.permissions-note--ok { color: #237447; }
.permissions-note--error { color: #b42318; }
.permissions-footnote { margin-top: 1.5rem; padding: 0.9rem 1rem; border: 1px dashed var(--iwiki-border); border-radius: var(--iwiki-radius); color: var(--iwiki-fg-secondary); font-size: 0.82rem; }
.permissions-footnote p { margin: 0.25rem 0; }
.permissions-footnote strong { color: var(--iwiki-fg); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; clip-path: inset(50%); }
@media (max-width: 720px) {
  .permissions-user { align-items: stretch; flex-direction: column; }
  .permissions-user__identity { min-width: 0; }
}
</style>
