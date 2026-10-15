<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  api,
  ApiError,
  type JoinableTeam,
  type TeamInvite,
  type TeamJoinMode,
  type TeamJoinRequest,
  type TeamMember,
  type TeamRole,
  type WikiTeam,
} from '@/services/api';
import type { WikiSpace } from '@/stores/wiki';
import { useWikiStore } from '@/stores/wiki';
import { getAppBasePath } from '@/config/app-base';

const wiki = useWikiStore();
const router = useRouter();
const route = useRoute();

const teams = ref<WikiTeam[]>([]);
const selected = ref<WikiTeam | null>(null);
const members = ref<TeamMember[]>([]);
const loading = ref(true);
const saving = ref(false);
const error = ref('');
const notice = ref('');

const newName = ref('');
const newDescription = ref('');
const searchQuery = ref('');
const searchResults = ref<{ id: string; name: string; avatarUrl?: string }[]>([]);

type TabKey = 'spaces' | 'members' | 'access' | 'requests';
const tab = ref<TabKey>('spaces');

// 团队空间
const teamSpaces = ref<WikiSpace[]>([]);
const spaceName = ref('');
const newSpaceMemberAccess = ref<'viewer' | 'editor'>('editor');
const extraTeamId = ref('');
const extraTeamRole = ref<'viewer' | 'editor'>('viewer');
const spaceAllowedTeams = ref<{ teamId: string; role: 'viewer' | 'editor' }[]>([]);
const spaceAllowedUserIds = ref('');
const spacePending = ref(false);

// 加入设置：模式 + 邀请码
const joinModeDraft = ref<TeamJoinMode>('approval');
const invites = ref<TeamInvite[]>([]);
const inviteRole = ref<TeamRole>('member');
const inviteExpires = ref<number>(7);
const inviteMaxUses = ref<number>(0);
const lastInviteCode = ref('');

// 入组申请
const pendingRequests = ref<TeamJoinRequest[]>([]);
const decidingId = ref('');

// 发现 / 我的申请
const discoverQuery = ref('');
const discoverResults = ref<JoinableTeam[]>([]);
const discoverLoaded = ref(false);
const myRequests = ref<TeamJoinRequest[]>([]);
const joiningId = ref('');
const showCreateTeam = ref(false);

const canManage = computed(
  () => wiki.isPlatformAdmin || selected.value?.myRole === 'owner' || selected.value?.myRole === 'admin'
);
const isOwner = computed(() => wiki.isPlatformAdmin || selected.value?.myRole === 'owner');

const JOIN_MODE_LABEL: Record<TeamJoinMode, string> = {
  open: '免审批加入',
  approval: '需审批加入',
  closed: '仅管理员添加',
};

const ROLE_LABEL: Record<TeamRole, string> = {
  owner: '所有者',
  admin: '管理员',
  member: '普通成员',
};

function message(e: unknown) {
  return e instanceof ApiError || e instanceof Error ? e.message : '操作失败';
}

function flash(text: string) {
  notice.value = text;
  window.setTimeout(() => {
    if (notice.value === text) notice.value = '';
  }, 3200);
}

function inviteLink(code: string) {
  const base = getAppBasePath().replace(/\/$/, '');
  return `${window.location.origin}${base}/join/${code}`;
}

async function loadTeams(selectId?: string) {
  loading.value = true;
  error.value = '';
  try {
    teams.value = (await api.listTeams()).teams;
    const id = selectId ?? selected.value?.id;
    const next = teams.value.find((team) => team.id === id) ?? teams.value[0] ?? null;
    selected.value = next;
    await loadTeamDetail();
  } catch (e) {
    error.value = message(e);
  } finally {
    loading.value = false;
  }
}

async function loadTeamDetail() {
  const team = selected.value;
  if (!team) {
    members.value = [];
    teamSpaces.value = [];
    invites.value = [];
    pendingRequests.value = [];
    return;
  }
  joinModeDraft.value = team.joinMode ?? 'approval';
  const tasks: Promise<unknown>[] = [
    api.listTeamMembers(team.id).then((r) => { members.value = r.members; }),
    api.listTeamSpaces(team.id).then((r) => { teamSpaces.value = r.spaces; }).catch(() => { teamSpaces.value = []; }),
  ];
  if (canManage.value) {
    tasks.push(
      api.listTeamInvites(team.id).then((r) => { invites.value = r.invites; }).catch(() => { invites.value = []; }),
      api.listTeamJoinRequests(team.id, 'pending').then((r) => { pendingRequests.value = r.requests; }).catch(() => { pendingRequests.value = []; })
    );
  } else {
    invites.value = [];
    pendingRequests.value = [];
  }
  await Promise.all(tasks);
}

async function choose(team: WikiTeam) {
  selected.value = team;
  searchResults.value = [];
  searchQuery.value = '';
  tab.value = 'spaces';
  await loadTeamDetail();
}

async function createTeam() {
  if (!newName.value.trim()) return;
  saving.value = true;
  try {
    const { team } = await api.createTeam({ name: newName.value.trim(), description: newDescription.value.trim() });
    newName.value = '';
    newDescription.value = '';
    showCreateTeam.value = false;
    await loadTeams(team.id);
  } catch (e) {
    error.value = message(e);
  } finally {
    saving.value = false;
  }
}

async function loadDiscover() {
  discoverLoaded.value = true;
  try {
    discoverResults.value = (await api.discoverTeams(discoverQuery.value)).teams;
  } catch (e) {
    error.value = message(e);
  }
}

async function loadMyRequests() {
  try {
    myRequests.value = (await api.listMyTeamJoinRequests()).requests;
  } catch {
    myRequests.value = [];
  }
}

async function joinTeam(team: JoinableTeam) {
  joiningId.value = team.id;
  error.value = '';
  try {
    const result = await api.joinTeam(team.id);
    if (result.status === 'joined') {
      flash(`已加入「${team.name}」`);
      // 入组后立即刷新，否则文档级「用户组授权」要等重新进站才生效
      void wiki.refreshMyTeamIds();
      await loadTeams(team.id);
    } else {
      flash(`已提交加入「${team.name}」的申请，等待管理员审批`);
    }
    await Promise.all([loadDiscover(), loadMyRequests()]);
  } catch (e) {
    error.value = message(e);
  } finally {
    joiningId.value = '';
  }
}

async function setJoinMode(mode: TeamJoinMode) {
  if (!selected.value) return;
  const previous = joinModeDraft.value;
  joinModeDraft.value = mode;
  try {
    await api.updateTeam(selected.value.id, { joinMode: mode });
    selected.value.joinMode = mode;
    flash(`加入模式已改为「${JOIN_MODE_LABEL[mode]}」`);
  } catch (e) {
    joinModeDraft.value = previous;
    error.value = message(e);
  }
}

async function createInvite() {
  if (!selected.value) return;
  saving.value = true;
  try {
    const { invite } = await api.createTeamInvite(selected.value.id, {
      role: inviteRole.value,
      expiresInDays: inviteExpires.value > 0 ? inviteExpires.value : null,
      maxUses: inviteMaxUses.value > 0 ? inviteMaxUses.value : null,
    });
    lastInviteCode.value = invite.code;
    invites.value = (await api.listTeamInvites(selected.value.id)).invites;
  } catch (e) {
    error.value = message(e);
  } finally {
    saving.value = false;
  }
}

async function copyInvite(code: string) {
  try {
    await navigator.clipboard.writeText(inviteLink(code));
    flash('邀请链接已复制');
  } catch {
    error.value = '复制失败，请手动复制';
  }
}

async function revokeInvite(code: string) {
  if (!selected.value || !confirm('撤销后该邀请链接立即失效，确定撤销吗？')) return;
  try {
    await api.revokeTeamInvite(selected.value.id, code);
    invites.value = (await api.listTeamInvites(selected.value.id)).invites;
  } catch (e) {
    error.value = message(e);
  }
}

async function decideRequest(request: TeamJoinRequest, action: 'approve' | 'reject') {
  if (!selected.value) return;
  decidingId.value = request.id;
  try {
    await api.decideTeamJoinRequest(selected.value.id, request.id, action);
    pendingRequests.value = pendingRequests.value.filter((item) => item.id !== request.id);
    await Promise.all([loadTeams(selected.value.id), loadMyRequests()]);
    flash(action === 'approve' ? `已通过「${request.userName ?? '该用户'}」的入组申请` : '已拒绝该申请');
  } catch (e) {
    error.value = message(e);
  } finally {
    decidingId.value = '';
  }
}

async function createTeamSpace() {
  if (!selected.value || !spaceName.value.trim()) return;
  spacePending.value = true;
  try {
    const allowedUserIds = [...new Set(spaceAllowedUserIds.value.split(/[,，\s]+/).map((id) => id.trim()).filter(Boolean))];
    await api.createSpace({
      name: spaceName.value.trim(),
      teamId: selected.value.id,
      visibility: 'team',
      allowedTeams: spaceAllowedTeams.value,
      allowedUserIds,
      memberAccess: newSpaceMemberAccess.value,
    });
    spaceName.value = '';
    spaceAllowedTeams.value = [];
    spaceAllowedUserIds.value = '';
    await wiki.bootstrap();
    await loadTeams(selected.value.id);
    flash('团队空间已创建');
  } catch (e) {
    error.value = message(e);
  } finally {
    spacePending.value = false;
  }
}

async function setSpaceMemberAccess(space: WikiSpace, value: 'viewer' | 'editor') {
  if (space.memberAccess === value) return;
  const previous = space.memberAccess;
  space.memberAccess = value;
  try {
    await api.updateSpace(space.id, { memberAccess: value });
    await wiki.bootstrap();
    flash(`「${space.name}」成员权限已改为${value === 'editor' ? '可编辑' : '只读'}`);
  } catch (e) {
    space.memberAccess = previous;
    error.value = message(e);
  }
}

function addAllowedTeam() {
  if (!extraTeamId.value || extraTeamId.value === selected.value?.id) return;
  spaceAllowedTeams.value = [
    ...spaceAllowedTeams.value.filter((item) => item.teamId !== extraTeamId.value),
    { teamId: extraTeamId.value, role: extraTeamRole.value },
  ];
  extraTeamId.value = '';
}

function teamName(id: string) {
  return teams.value.find((team) => team.id === id)?.name ?? id;
}

async function searchUsers() {
  if (!searchQuery.value.trim()) return;
  try {
    const memberIds = new Set(members.value.map((member) => member.id));
    searchResults.value = (await api.searchUsers(searchQuery.value.trim())).users.filter((user) => !memberIds.has(user.id));
  } catch (e) {
    error.value = message(e);
  }
}

async function addMember(userId: string) {
  if (!selected.value) return;
  try {
    await api.addTeamMembers(selected.value.id, [userId]);
    await loadTeams(selected.value.id);
    searchResults.value = searchResults.value.filter((user) => user.id !== userId);
    flash('已添加成员，并发送了入组通知');
  } catch (e) {
    error.value = message(e);
  }
}

async function changeRole(member: TeamMember, event: Event) {
  if (!selected.value) return;
  const role = (event.target as HTMLSelectElement).value as TeamRole;
  try {
    await api.updateTeamMember(selected.value.id, member.id, role);
    member.role = role;
  } catch (e) {
    error.value = message(e);
    await loadTeamDetail();
  }
}

async function removeMember(member: TeamMember) {
  if (!selected.value || !confirm(`确定移除“${member.name}”吗？`)) return;
  try {
    await api.removeTeamMember(selected.value.id, member.id);
    members.value = members.value.filter((item) => item.id !== member.id);
    await loadTeams(selected.value.id);
  } catch (e) {
    error.value = message(e);
  }
}

function openTemplateLibrary() {
  if (!selected.value) return;
  router.push({ name: 'team-templates', params: { teamId: selected.value.id } });
}

/*
 * 删除（解散）用户组：所有者 / 组管理员 / 平台管理员。
 * 成员、邀请码、入组申请与各处的用户组授权随外键级联清理；
 * 用户组名下还有团队空间时后端返回 409，提示先删除或转移空间。
 */
const deletingTeam = ref(false);
async function onDeleteTeam() {
  const team = selected.value;
  if (!team || deletingTeam.value) return;
  if (
    !window.confirm(
      `确定删除用户组「${team.name}」吗？\n成员、邀请码与入组申请将一并清除；若名下还有团队空间，请先删除或转移。`
    )
  )
    return;
  deletingTeam.value = true;
  try {
    await api.deleteTeam(team.id);
    selected.value = null;
    await loadTeams();
  } catch (e) {
    error.value = message(e);
  } finally {
    deletingTeam.value = false;
  }
}

/*
 * 重命名用户组：所有者 / 组管理员 / 平台管理员。
 * 只改名字与简介，成员、空间、授权都不受影响。
 */
const showRenameTeam = ref(false);
const renameName = ref('');
const renameDescription = ref('');
const renamingTeam = ref(false);

function openRenameTeam() {
  const team = selected.value;
  if (!team) return;
  renameName.value = team.name;
  renameDescription.value = team.description ?? '';
  showRenameTeam.value = true;
  error.value = '';
}

async function onRenameTeam() {
  const team = selected.value;
  if (!team || renamingTeam.value) return;
  const name = renameName.value.trim();
  if (!name) {
    error.value = '用户组名称不能为空';
    return;
  }
  if (name === team.name && renameDescription.value.trim() === (team.description ?? '')) {
    showRenameTeam.value = false;
    return;
  }
  renamingTeam.value = true;
  try {
    const { team: updated } = await api.updateTeam(team.id, {
      name,
      description: renameDescription.value.trim(),
    });
    // 左栏列表与右栏标题同步改名，不用整页重载
    selected.value = { ...team, ...updated, description: renameDescription.value.trim() };
    teams.value = teams.value.map((item) =>
      item.id === team.id ? { ...item, ...updated, description: renameDescription.value.trim() } : item
    );
    showRenameTeam.value = false;
    flash(`已改名为「${name}」`);
  } catch (e) {
    error.value = message(e);
  } finally {
    renamingTeam.value = false;
  }
}

onMounted(async () => {
  const focusTeam = typeof route.query.team === 'string' ? route.query.team : undefined;
  await loadTeams(focusTeam);
  await Promise.all([loadDiscover(), loadMyRequests()]);
});
</script>

<template>
  <div class="iwiki-container iwiki-container--wide teams-page iwiki-animate-in">
    <header class="teams-head">
      <div>
        <h1>团队与用户组</h1>
        <p>按班级、社团或项目组组织成员与知识空间。加入方式可由团队自行配置。</p>
      </div>
      <SlButton size="sm" @click="showCreateTeam = true">创建用户组</SlButton>
    </header>

    <p v-if="error" class="teams-error">{{ error }}</p>
    <p v-else-if="notice" class="teams-notice">{{ notice }}</p>

    <div class="teams-layout">
      <!-- 左栏：我的团队 + 发现 -->
      <aside class="teams-side">
        <section class="teams-panel iwiki-surface">
          <div class="teams-panel__head"><h2>我的团队</h2><span class="teams-count">{{ teams.length }}</span></div>
          <div class="teams-list">
            <button
              v-for="team in teams"
              :key="team.id"
              type="button"
              class="team-item"
              :class="{ active: selected?.id === team.id }"
              @click="choose(team)"
            >
              <strong>{{ team.name }}</strong>
              <span class="team-item__meta">
                {{ team.memberCount }} 人 · {{ team.spaceCount }} 空间
                <em v-if="canManage && (team.pendingCount ?? 0) > 0" class="team-item__badge">{{ team.pendingCount }} 待审</em>
              </span>
            </button>
            <p v-if="!loading && !teams.length" class="teams-muted">还没有加入任何团队</p>
          </div>
        </section>

        <section class="teams-panel iwiki-surface">
          <div class="teams-panel__head">
            <h2>发现团队</h2>
            <span class="teams-count">{{ discoverResults.length }}</span>
          </div>
          <form class="teams-inline" @submit.prevent="loadDiscover">
            <input v-model="discoverQuery" class="teams-input" placeholder="搜索团队名称 / 简介" />
            <SlButton type="submit" size="sm" variant="secondary">搜索</SlButton>
          </form>
          <div class="teams-list teams-list--scroll">
            <div v-for="team in discoverResults" :key="team.id" class="discover-item">
              <div class="discover-item__info">
                <strong>{{ team.name }}</strong>
                <span class="team-item__meta">{{ team.memberCount }} 人 · {{ JOIN_MODE_LABEL[team.joinMode] }}</span>
              </div>
              <span v-if="team.requestStatus === 'pending'" class="teams-tag teams-tag--muted">待审批</span>
              <SlButton
                v-else
                size="sm"
                :disabled="joiningId === team.id"
                @click="joinTeam(team)"
              >
                {{ team.joinMode === 'open' ? '加入' : '申请加入' }}
              </SlButton>
            </div>
            <p v-if="discoverLoaded && !discoverResults.length" class="teams-muted">暂无可加入的团队</p>
          </div>
        </section>

        <section v-if="myRequests.length" class="teams-panel iwiki-surface">
          <div class="teams-panel__head"><h2>我的申请</h2></div>
          <div class="teams-list">
            <div v-for="req in myRequests" :key="req.id" class="discover-item">
              <div class="discover-item__info">
                <strong>{{ req.teamName }}</strong>
                <span class="team-item__meta">{{ new Date(req.createdAt).toLocaleDateString() }}</span>
              </div>
              <span
                class="teams-tag"
                :class="{
                  'teams-tag--ok': req.status === 'approved',
                  'teams-tag--bad': req.status === 'rejected',
                  'teams-tag--muted': req.status === 'pending',
                }"
              >
                {{ req.status === 'approved' ? '已通过' : req.status === 'rejected' ? '已拒绝' : '待审批' }}
              </span>
            </div>
          </div>
        </section>
      </aside>

      <!-- 右栏：团队详情 -->
      <main v-if="selected" class="teams-panel iwiki-surface teams-main">
        <div class="team-title">
          <div>
            <h2 class="team-title__name">
              {{ selected.name }}
              <button
                v-if="canManage"
                type="button"
                class="team-title__rename"
                title="重命名用户组"
                aria-label="重命名用户组"
                @click="openRenameTeam"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                  <path d="M4 20h4L19 9l-4-4L4 16v4z" />
                  <path d="M14.5 5.5l4 4" />
                </svg>
              </button>
            </h2>
            <p>{{ selected.description || '暂无简介' }}</p>
          </div>
          <div class="team-title-actions">
            <SlButton size="sm" variant="secondary" @click="openTemplateLibrary">文档模板库</SlButton>
            <SlButton v-if="canManage" size="sm" variant="secondary" @click="openRenameTeam">重命名</SlButton>
            <SlTag>{{ selected.myRole ? ROLE_LABEL[selected.myRole] : '平台管理员' }}</SlTag>
            <!-- 所有者 / 组管理员可解散用户组；有团队空间时后端会拒绝并提示先处理空间 -->
            <SlButton
              v-if="canManage"
              size="sm"
              variant="secondary"
              class="team-delete-btn"
              :disabled="deletingTeam"
              @click="onDeleteTeam"
            >
              {{ deletingTeam ? '删除中…' : '删除用户组' }}
            </SlButton>
          </div>
        </div>

        <nav class="teams-tabs">
          <button type="button" :class="{ active: tab === 'spaces' }" @click="tab = 'spaces'">
            团队空间 <span class="teams-tabs__num">{{ teamSpaces.length }}</span>
          </button>
          <button type="button" :class="{ active: tab === 'members' }" @click="tab = 'members'">
            成员 <span class="teams-tabs__num">{{ members.length }}</span>
          </button>
          <button v-if="canManage" type="button" :class="{ active: tab === 'access' }" @click="tab = 'access'">
            加入设置
            <span v-if="lastInviteCode" class="teams-tabs__dot" />
          </button>
          <button v-if="canManage" type="button" :class="{ active: tab === 'requests' }" @click="tab = 'requests'">
            入组审批
            <span v-if="pendingRequests.length" class="teams-tabs__num teams-tabs__num--warn">{{ pendingRequests.length }}</span>
          </button>
        </nav>

        <!-- 团队空间 -->
        <section v-if="tab === 'spaces'" class="teams-section">
          <div v-if="canManage" class="teams-block">
            <h3>新建团队空间</h3>
            <div class="teams-row">
              <input v-model="spaceName" class="teams-input" placeholder="团队空间名称" />
              <select v-model="newSpaceMemberAccess" class="teams-select">
                <option value="editor">成员可编辑</option>
                <option value="viewer">成员只读</option>
              </select>
              <SlButton type="submit" size="sm" :disabled="spacePending || !spaceName.trim()" @click="createTeamSpace">创建</SlButton>
            </div>
            <details class="teams-advanced">
              <summary>高级：额外授权</summary>
              <div class="teams-row">
                <select v-model="extraTeamId" class="teams-select">
                  <option value="">选择其他用户组</option>
                  <option v-for="team in teams.filter((item) => item.id !== selected?.id)" :key="team.id" :value="team.id">{{ team.name }}</option>
                </select>
                <select v-model="extraTeamRole" class="teams-select">
                  <option value="viewer">只读</option>
                  <option value="editor">可编辑</option>
                </select>
                <SlButton size="sm" variant="secondary" :disabled="!extraTeamId" @click="addAllowedTeam">添加授权</SlButton>
              </div>
              <div v-if="spaceAllowedTeams.length" class="permission-tags">
                <button v-for="item in spaceAllowedTeams" :key="item.teamId" type="button" @click="spaceAllowedTeams = spaceAllowedTeams.filter((x) => x.teamId !== item.teamId)">
                  {{ teamName(item.teamId) }} · {{ item.role === 'editor' ? '可编辑' : '只读' }} ×
                </button>
              </div>
              <input v-model="spaceAllowedUserIds" class="teams-input" placeholder="额外授权用户 ID，逗号分隔" />
            </details>
          </div>

          <h3 v-if="canManage">已有空间</h3>
          <div v-if="teamSpaces.length" class="teams-table">
            <div v-for="space in teamSpaces" :key="space.id" class="teams-table__row">
              <button type="button" class="teams-link" @click="router.push({ name: 'space', params: { spaceId: space.id } })">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
                {{ space.name }}
              </button>
              <span class="teams-table__meta">{{ space.pageCount ?? 0 }} 篇</span>
              <label class="teams-switch" title="普通成员在该空间的写权限">
                <select
                  v-if="canManage"
                  class="teams-select teams-select--sm"
                  :value="space.memberAccess ?? 'editor'"
                  @change="setSpaceMemberAccess(space, ($event.target as HTMLSelectElement).value as 'viewer' | 'editor')"
                >
                  <option value="editor">成员可编辑</option>
                  <option value="viewer">成员只读</option>
                </select>
                <span v-else class="teams-tag teams-tag--muted">{{ (space.memberAccess ?? 'editor') === 'editor' ? '成员可编辑' : '成员只读' }}</span>
              </label>
            </div>
          </div>
          <p v-else class="teams-muted">该团队还没有空间{{ canManage ? '，可在上方创建' : '' }}。</p>
        </section>

        <!-- 成员 -->
        <section v-else-if="tab === 'members'" class="teams-section">
          <div v-if="canManage" class="teams-block">
            <h3>添加成员</h3>
            <form class="teams-inline" @submit.prevent="searchUsers">
              <input v-model="searchQuery" class="teams-input" placeholder="搜索姓名、邮箱或用户 ID" />
              <SlButton type="submit" size="sm" variant="secondary">搜索</SlButton>
            </form>
            <div v-if="searchResults.length" class="search-results">
              <div v-for="user in searchResults" :key="user.id" class="member-row">
                <div><strong>{{ user.name }}</strong><small>{{ user.id }}</small></div>
                <SlButton size="sm" @click="addMember(user.id)">加入</SlButton>
              </div>
            </div>
          </div>
          <div class="teams-table">
            <div v-for="member in members" :key="member.id" class="teams-table__row">
              <div class="teams-user">
                <SlAvatar :name="member.name" :src="member.avatarUrl" size="sm" />
                <div><strong>{{ member.name }}</strong><small>{{ member.email || member.id }}</small></div>
              </div>
              <div class="member-actions">
                <select v-if="canManage" class="teams-select teams-select--sm" :value="member.role" @change="changeRole(member, $event)">
                  <option value="owner">所有者</option>
                  <option value="admin">管理员</option>
                  <option value="member">普通成员</option>
                </select>
                <span v-else class="teams-tag teams-tag--muted">{{ ROLE_LABEL[member.role] }}</span>
                <SlButton v-if="canManage && member.role !== 'owner'" size="sm" variant="secondary" @click="removeMember(member)">移除</SlButton>
              </div>
            </div>
          </div>
        </section>

        <!-- 加入设置 -->
        <section v-else-if="tab === 'access'" class="teams-section">
          <div class="teams-block">
            <h3>加入模式</h3>
            <p class="teams-hint">控制他人如何进入该团队。邀请链接不受此限制。</p>
            <div class="teams-radios">
              <label v-for="mode in (['open', 'approval', 'closed'] as TeamJoinMode[])" :key="mode" class="teams-radio" :class="{ active: joinModeDraft === mode }">
                <input type="radio" :value="mode" :checked="joinModeDraft === mode" @change="setJoinMode(mode)" />
                <span>
                  <strong>{{ JOIN_MODE_LABEL[mode] }}</strong>
                  <small>
                    {{ mode === 'open' ? '任何人可直接加入，无需审批' : mode === 'approval' ? '用户提交申请，管理员审批后加入' : '关闭自助加入，只能由管理员添加' }}
                  </small>
                </span>
              </label>
            </div>
          </div>

          <div class="teams-block">
            <h3>邀请链接</h3>
            <p class="teams-hint">生成后把链接发给对方，点击即可直接加入（采用指定角色，无需审批）。</p>
            <div class="teams-row">
              <select v-model="inviteRole" class="teams-select">
                <option value="member">普通成员</option>
                <option value="admin">管理员</option>
                <option v-if="isOwner" value="owner">所有者</option>
              </select>
              <select v-model.number="inviteExpires" class="teams-select">
                <option :value="1">1 天有效</option>
                <option :value="7">7 天有效</option>
                <option :value="30">30 天有效</option>
                <option :value="0">长期有效</option>
              </select>
              <select v-model.number="inviteMaxUses" class="teams-select">
                <option :value="0">不限次数</option>
                <option :value="1">仅 1 次</option>
                <option :value="5">5 次</option>
                <option :value="20">20 次</option>
              </select>
              <SlButton size="sm" :disabled="saving" @click="createInvite">生成链接</SlButton>
            </div>
            <div v-if="lastInviteCode" class="invite-latest">
              <SlCopyField :value="inviteLink(lastInviteCode)" label="最新邀请链接" />
            </div>
            <div v-if="invites.length" class="teams-table">
              <div v-for="invite in invites" :key="invite.code" class="teams-table__row">
                <div class="invite-cell">
                  <code class="invite-code">{{ invite.code }}</code>
                  <span class="teams-tag teams-tag--muted">{{ ROLE_LABEL[invite.role] }}</span>
                  <span class="teams-table__meta">
                    {{ invite.usedCount }} 次使用<template v-if="invite.maxUses"> / {{ invite.maxUses }}</template>
                    · {{ invite.expiresAt ? new Date(invite.expiresAt).toLocaleDateString() + ' 到期' : '长期有效' }}
                  </span>
                  <span v-if="invite.expired" class="teams-tag teams-tag--bad">已失效</span>
                </div>
                <div class="member-actions">
                  <SlButton v-if="!invite.expired" size="sm" variant="secondary" @click="copyInvite(invite.code)">复制链接</SlButton>
                  <SlButton v-if="!invite.revoked" size="sm" variant="secondary" @click="revokeInvite(invite.code)">撤销</SlButton>
                </div>
              </div>
            </div>
            <p v-else class="teams-muted">还没有生成过邀请链接。</p>
          </div>
        </section>

        <!-- 入组审批 -->
        <section v-else-if="tab === 'requests'" class="teams-section">
          <h3>待审批申请</h3>
          <div v-if="pendingRequests.length" class="teams-table">
            <div v-for="req in pendingRequests" :key="req.id" class="teams-table__row">
              <div class="teams-user">
                <SlAvatar :name="req.userName" :src="req.userAvatarUrl" size="sm" />
                <div>
                  <strong>{{ req.userName }}</strong>
                  <small>{{ req.userEmail || req.userId }}</small>
                  <small v-if="req.message" class="req-message">“{{ req.message }}”</small>
                </div>
              </div>
              <div class="member-actions">
                <SlButton size="sm" :disabled="decidingId === req.id" @click="decideRequest(req, 'approve')">通过</SlButton>
                <SlButton size="sm" variant="secondary" :disabled="decidingId === req.id" @click="decideRequest(req, 'reject')">拒绝</SlButton>
              </div>
            </div>
          </div>
          <p v-else class="teams-muted">暂无待审批的入组申请。</p>
        </section>
      </main>

      <main v-else class="teams-panel iwiki-surface teams-empty">
        从左侧选择一个用户组，或在「发现团队」中申请加入。
      </main>
    </div>

    <SlModal v-model="showCreateTeam" title="创建用户组" width="420px">
      <div class="teams-form">
        <SlInput v-model="newName" label="用户组名称" placeholder="例如：2026级软工1班" />
        <SlInput v-model="newDescription" label="简介（可选）" placeholder="这个用户组的用途" />
      </div>
      <template #footer>
        <SlButton variant="secondary" size="sm" @click="showCreateTeam = false">取消</SlButton>
        <SlButton size="sm" :disabled="saving || !newName.trim()" @click="createTeam">创建</SlButton>
      </template>
    </SlModal>

    <!-- 重命名用户组：只改名字与简介，成员 / 团队空间 / 授权都不动 -->
    <SlModal v-model="showRenameTeam" title="重命名用户组" width="420px">
      <div class="teams-form">
        <SlInput v-model="renameName" label="用户组名称" placeholder="例如：2026级软工1班" />
        <SlInput v-model="renameDescription" label="简介（可选）" placeholder="这个用户组的用途" />
        <p class="teams-note">改名只影响显示名称，成员、团队空间与授权关系都不受影响。</p>
      </div>
      <template #footer>
        <SlButton variant="secondary" size="sm" @click="showRenameTeam = false">取消</SlButton>
        <SlButton size="sm" :disabled="renamingTeam || !renameName.trim()" @click="onRenameTeam">
          {{ renamingTeam ? '保存中…' : '保存' }}
        </SlButton>
      </template>
    </SlModal>
  </div>
</template>

<style scoped>
.teams-page{padding:0 1rem 3rem}
.teams-head{display:flex;align-items:flex-start;justify-content:space-between;gap:1rem;margin-bottom:1rem}
.teams-head h1{margin:0 0 .3rem;font-size:1.35rem}
.teams-head p,.team-title p{margin:0;color:var(--iwiki-fg-secondary);font-size:.8125rem}
/* 标题旁的改名入口：不抢视线，悬停才浮出色块 */
.team-title__name{display:flex;align-items:center;gap:.35rem}
.team-title__rename{display:inline-flex;align-items:center;justify-content:center;width:1.5rem;height:1.5rem;padding:0;border:0;border-radius:6px;background:transparent;color:var(--iwiki-muted-fg);cursor:pointer;transition:background .15s ease,color .15s ease}
.team-title__rename:hover{background:var(--iwiki-muted);color:var(--iwiki-primary)}
.teams-note{margin:.25rem 0 0;color:var(--iwiki-muted-fg);font-size:.75rem}
.teams-layout{display:grid;grid-template-columns:minmax(260px,320px) minmax(0,1fr);gap:1rem;align-items:start}
.teams-side{display:flex;flex-direction:column;gap:.75rem}
.teams-panel{padding:1rem;border:1px solid var(--iwiki-border-subtle);border-radius:var(--iwiki-radius-lg)}
.teams-panel__head{display:flex;align-items:center;justify-content:space-between;margin-bottom:.5rem}
.teams-panel h2{margin:0;font-size:.9375rem}
.teams-panel h3{margin:0 0 .5rem;font-size:.875rem;color:var(--iwiki-fg-secondary);font-weight:600}
.teams-count{font-size:.75rem;color:var(--iwiki-fg-secondary);background:var(--iwiki-muted);border-radius:999px;padding:.1rem .45rem}
.teams-list{display:flex;flex-direction:column;gap:.25rem}
.teams-list--scroll{max-height:320px;overflow-y:auto}
.team-item{display:flex;flex-direction:column;gap:.15rem;text-align:left;padding:.5rem .6rem;border:1px solid transparent;border-radius:var(--iwiki-radius);background:transparent;cursor:pointer;transition:background .15s,border-color .15s}
.team-item:hover{background:var(--iwiki-muted)}
.team-item.active{background:var(--iwiki-primary-soft);border-color:var(--iwiki-primary-border)}
.team-item strong{font-size:.8125rem;font-weight:600}
.team-item__meta,.teams-muted,small{color:var(--iwiki-fg-secondary);font-size:.72rem;display:inline-flex;align-items:center;gap:.3rem}
.team-item__badge{font-style:normal;background:#fff3cd;color:#8a6d3b;border-radius:999px;padding:0 .35rem;font-size:.68rem}
.discover-item{display:flex;align-items:center;justify-content:space-between;gap:.5rem;padding:.45rem .6rem;border-radius:var(--iwiki-radius);border:1px solid var(--iwiki-border-subtle)}
.discover-item__info{display:flex;flex-direction:column;gap:.1rem;min-width:0}
.discover-item__info strong{font-size:.8125rem;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.teams-inline{display:flex;gap:.4rem;margin-bottom:.5rem}
.teams-input{flex:1;min-width:0;padding:.45rem .6rem;border:1px solid var(--iwiki-border-subtle);border-radius:var(--iwiki-radius);background:var(--iwiki-surface);font:inherit;font-size:.8125rem;color:inherit}
.teams-select{padding:.45rem .5rem;border:1px solid var(--iwiki-border-subtle);border-radius:var(--iwiki-radius);background:var(--iwiki-surface);font:inherit;font-size:.8125rem;color:inherit}
.teams-select--sm{padding:.3rem .4rem;font-size:.75rem}
.teams-tag{display:inline-flex;align-items:center;border-radius:999px;padding:.1rem .45rem;font-size:.68rem;background:var(--iwiki-muted);color:var(--iwiki-fg-secondary);white-space:nowrap}
.teams-tag--ok{background:#e7f6ec;color:#1a7f45}
.teams-tag--bad{background:#fdecea;color:#b42318}
.teams-tag--muted{background:var(--iwiki-muted)}
.teams-main{min-height:420px}
.team-title{display:flex;justify-content:space-between;align-items:flex-start;gap:1rem}
.team-title h2{margin:0 0 .2rem;font-size:1.1rem}
.team-title-actions{display:flex;align-items:center;gap:.5rem}
.teams-tabs{display:flex;gap:.15rem;margin:1rem 0 1.1rem;border-bottom:1px solid var(--iwiki-border-subtle)}
.teams-tabs button{position:relative;display:inline-flex;align-items:center;gap:.35rem;padding:.55rem .75rem;border:0;background:transparent;font:inherit;font-size:.8125rem;color:var(--iwiki-fg-secondary);cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px}
.teams-tabs button:hover{color:var(--iwiki-fg)}
.teams-tabs button.active{color:var(--iwiki-primary);border-bottom-color:var(--iwiki-primary);font-weight:600}
.teams-tabs__num{font-size:.7rem;background:var(--iwiki-muted);border-radius:999px;padding:.05rem .4rem}
.teams-tabs__num--warn{background:#fdecea;color:#b42318}
.teams-tabs__dot{width:6px;height:6px;border-radius:50%;background:var(--iwiki-primary)}
.teams-section{display:flex;flex-direction:column;gap:1.25rem}
.teams-block{display:flex;flex-direction:column;gap:.5rem}
.teams-hint{margin:0;font-size:.75rem;color:var(--iwiki-fg-secondary);line-height:1.5}
.teams-row{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
.teams-row>.teams-input{flex:1;min-width:160px}
.teams-advanced{font-size:.75rem;color:var(--iwiki-fg-secondary);display:flex;flex-direction:column;gap:.5rem}
.teams-advanced summary{cursor:pointer;user-select:none}
.teams-radios{display:flex;flex-direction:column;gap:.4rem}
.teams-radio{display:flex;align-items:flex-start;gap:.55rem;padding:.55rem .7rem;border:1px solid var(--iwiki-border-subtle);border-radius:var(--iwiki-radius);cursor:pointer;transition:border-color .15s,background .15s}
.teams-radio:hover{background:var(--iwiki-muted)}
.teams-radio.active{border-color:var(--iwiki-primary-border);background:var(--iwiki-primary-soft)}
.teams-radio input{margin-top:.15rem}
.teams-radio span{display:flex;flex-direction:column;gap:.1rem}
.teams-radio strong{font-size:.8125rem}
.teams-radio small{font-size:.72rem}
.teams-table{display:flex;flex-direction:column;border:1px solid var(--iwiki-border-subtle);border-radius:var(--iwiki-radius);overflow:hidden}
.teams-table__row{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.55rem .7rem;border-bottom:1px solid var(--iwiki-border-subtle)}
.teams-table__row:last-child{border-bottom:0}
.teams-table__row:hover{background:var(--iwiki-muted)}
.teams-table__meta{font-size:.72rem;color:var(--iwiki-fg-secondary);white-space:nowrap}
.teams-link{display:inline-flex;align-items:center;gap:.45rem;border:0;background:transparent;font:inherit;font-size:.8125rem;font-weight:600;color:var(--iwiki-fg);cursor:pointer;padding:0}
.teams-link:hover{color:var(--iwiki-primary)}
.teams-user{display:flex;align-items:center;gap:.55rem;min-width:0}
.teams-user>div{display:flex;flex-direction:column;gap:.05rem;min-width:0}
.teams-user strong{font-size:.8125rem}
.member-actions{display:flex;align-items:center;gap:.5rem}
.search-results{display:flex;flex-direction:column;border:1px solid var(--iwiki-border-subtle);border-radius:var(--iwiki-radius);margin-top:.5rem}
.member-row{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.5rem .7rem;border-bottom:1px solid var(--iwiki-border-subtle)}
.member-row:last-child{border-bottom:0}
.member-row>div{display:flex;flex-direction:column;gap:.05rem}
.invite-cell{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;min-width:0}
.invite-code{font-family:var(--sl-font-mono,monospace);font-size:.78rem;background:var(--iwiki-muted);border-radius:var(--iwiki-radius);padding:.15rem .45rem;letter-spacing:.04em}
.invite-latest{margin-top:.5rem}
.req-message{font-style:italic;color:var(--iwiki-fg-secondary)}
.permission-tags{display:flex;gap:.4rem;flex-wrap:wrap}
.permission-tags button{border:1px solid var(--iwiki-primary-border);border-radius:999px;background:var(--iwiki-primary-soft);color:var(--iwiki-primary);padding:.25rem .55rem;cursor:pointer;font-size:.72rem}
.teams-form{display:flex;flex-direction:column;gap:.75rem}
.teams-error{color:#b42318;font-size:.8125rem}
.teams-notice{color:#1a7f45;font-size:.8125rem}
.teams-empty{display:grid;place-items:center;color:var(--iwiki-fg-secondary);min-height:320px;text-align:center}
@media(max-width:820px){.teams-layout{grid-template-columns:1fr}.teams-row{align-items:stretch}.teams-table__row{flex-direction:column;align-items:flex-start}}
/* 手机端：tab 条与标题按钮区换行铺开——四个 tab 在 375px 会溢出视口（用户组是底部 TabBar 主入口） */
@media(max-width:640px){
  .teams-tabs{flex-wrap:wrap;row-gap:0}
  .teams-tabs button{min-height:2.25rem}
  .team-title-actions{flex-wrap:wrap}
}
</style>
