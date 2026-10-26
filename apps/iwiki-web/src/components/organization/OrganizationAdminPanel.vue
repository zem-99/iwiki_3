<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  api,
  type OrganizationHome,
  type OrganizationHomeMode,
  type OrganizationJoinRequestForAdmin,
  type OrganizationRole,
  type OrganizationSummary,
} from '@/services/api';
import { useAuthStore } from '@/stores/auth';

const props = defineProps<{ orgId: string }>();
const emit = defineEmits<{ deleted: [] }>();

type Member = {
  id: string;
  name: string;
  email?: string;
  oauthId?: string;
  role: OrganizationRole;
  joinedAt: string;
};

const auth = useAuthStore();

const org = ref<OrganizationSummary | null>(null);
const home = ref<OrganizationHome | null>(null);
const canManage = ref(false);
const members = ref<Member[]>([]);
const joinRequests = ref<OrganizationJoinRequestForAdmin[]>([]);
const joinRequestsLoading = ref(false);
const joinRequestBusyId = ref('');
const loading = ref(true);
const error = ref('');
const notice = ref('');
const saving = ref(false);
const membersLoading = ref(false);
const memberBusyId = ref('');
const addingMember = ref(false);
const newMemberId = ref('');
const newMemberRole = ref<OrganizationRole>('member');
const creatingRootSpace = ref(false);
const deleting = ref(false);

const form = ref({
  name: '',
  description: '',
  themeColor: '#2f6fed',
  homeMode: 'portal' as OrganizationHomeMode,
  homePageId: '',
  rootPageId: '',
  rootSpaceId: '',
});

const roleOptions: { value: OrganizationRole; label: string }[] = [
  { value: 'owner', label: '所有者' },
  { value: 'admin', label: '管理员' },
  { value: 'member', label: '成员' },
];

const canDelete = computed(
  () => Boolean(auth.user?.isPlatformAdmin) && org.value != null && !org.value.isDefault
);

function roleLabel(role?: OrganizationRole) {
  return roleOptions.find((r) => r.value === role)?.label ?? '成员';
}

function resetForm() {
  if (!org.value) return;
  form.value = {
    name: org.value.name,
    description: org.value.description ?? '',
    themeColor: org.value.themeColor || '#2f6fed',
    homeMode: org.value.homeMode,
    homePageId: org.value.homePageId ?? '',
    rootPageId: org.value.rootPageId ?? '',
    rootSpaceId: org.value.rootSpaceId ?? '',
  };
}

async function load() {
  loading.value = true;
  error.value = '';
  notice.value = '';
  try {
    const detail = await api.getOrganization(props.orgId);
    org.value = detail.organization;
    home.value = detail.home;
    canManage.value = detail.canManage;
    resetForm();
    if (detail.canManage) await Promise.all([loadMembers(), loadJoinRequests()]);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载组织信息失败';
  } finally {
    loading.value = false;
  }
}

async function loadMembers() {
  if (!canManage.value) return;
  membersLoading.value = true;
  try {
    members.value = (await api.listOrganizationMembers(props.orgId)).members;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载成员失败';
  } finally {
    membersLoading.value = false;
  }
}

async function loadJoinRequests() {
  if (!canManage.value) return;
  joinRequestsLoading.value = true;
  try {
    joinRequests.value = (await api.listOrganizationJoinRequests(props.orgId)).requests;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载加入申请失败';
  } finally {
    joinRequestsLoading.value = false;
  }
}

async function decideJoinRequest(request: OrganizationJoinRequestForAdmin, approve: boolean) {
  if (joinRequestBusyId.value) return;
  joinRequestBusyId.value = request.id;
  error.value = '';
  notice.value = '';
  try {
    if (approve) {
      await api.approveOrganizationJoinRequest(props.orgId, request.id);
      notice.value = `已同意 ${request.userName} 加入组织。`;
    } else {
      await api.rejectOrganizationJoinRequest(props.orgId, request.id);
      notice.value = `已拒绝 ${request.userName} 的加入申请。`;
    }
    await Promise.all([loadJoinRequests(), loadMembers()]);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '处理申请失败';
  } finally {
    joinRequestBusyId.value = '';
  }
}

async function saveSettings() {
  if (!org.value || saving.value) return;
  saving.value = true;
  error.value = '';
  notice.value = '';
  try {
    const res = await api.updateOrganization(props.orgId, {
      name: form.value.name.trim() || undefined,
      description: form.value.description,
      themeColor: form.value.themeColor,
      homeMode: form.value.homeMode,
      homePageId: form.value.homePageId.trim() || null,
      rootPageId: form.value.rootPageId.trim() || null,
      rootSpaceId: form.value.rootSpaceId.trim() || null,
    });
    org.value = res.organization;
    home.value = res.home;
    resetForm();
    notice.value = '组织配置已保存，成员刷新页面后即可看到新的主页。';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存失败';
  } finally {
    saving.value = false;
  }
}

async function createRootSpace() {
  if (creatingRootSpace.value) return;
  creatingRootSpace.value = true;
  error.value = '';
  notice.value = '';
  try {
    const res = await api.updateOrganization(props.orgId, { createRootSpace: true });
    org.value = res.organization;
    home.value = res.home;
    resetForm();
    notice.value = '已创建组织根空间与首页文档。';
  } catch (e) {
    error.value = e instanceof Error ? e.message : '创建根空间失败';
  } finally {
    creatingRootSpace.value = false;
  }
}

async function addMember() {
  const userId = newMemberId.value.trim();
  if (!userId || addingMember.value) return;
  addingMember.value = true;
  error.value = '';
  notice.value = '';
  try {
    await api.addOrganizationMember(props.orgId, userId, newMemberRole.value);
    newMemberId.value = '';
    notice.value = '成员已加入组织，下次登录即可选择该组织。';
    await loadMembers();
  } catch (e) {
    error.value = e instanceof Error ? e.message : '添加成员失败';
  } finally {
    addingMember.value = false;
  }
}

async function changeRole(member: Member, event: Event) {
  const role = (event.target as HTMLSelectElement).value as OrganizationRole;
  if (role === member.role) return;
  memberBusyId.value = member.id;
  error.value = '';
  try {
    await api.setOrganizationMemberRole(props.orgId, member.id, role);
    member.role = role;
    notice.value = `已把 ${member.name} 设为${roleLabel(role)}。`;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '调整角色失败';
    (event.target as HTMLSelectElement).value = member.role;
  } finally {
    memberBusyId.value = '';
  }
}

async function removeMember(member: Member) {
  if (memberBusyId.value) return;
  if (!window.confirm(`确定把 ${member.name} 移出组织吗？`)) return;
  memberBusyId.value = member.id;
  error.value = '';
  try {
    await api.removeOrganizationMember(props.orgId, member.id);
    members.value = members.value.filter((m) => m.id !== member.id);
    notice.value = `已移除 ${member.name}。`;
  } catch (e) {
    error.value = e instanceof Error ? e.message : '移除成员失败';
  } finally {
    memberBusyId.value = '';
  }
}

async function deleteOrg() {
  if (!org.value || deleting.value) return;
  if (!window.confirm(`删除组织「${org.value.name}」？此操作不可恢复。`)) return;
  deleting.value = true;
  error.value = '';
  try {
    await api.deleteOrganization(props.orgId);
    emit('deleted');
  } catch (e) {
    error.value = e instanceof Error ? e.message : '删除组织失败';
  } finally {
    deleting.value = false;
  }
}

watch(() => props.orgId, () => void load());
onMounted(load);
</script>

<template>
  <div class="org-admin">
    <p v-if="loading" class="org-admin__muted">加载中…</p>
    <p v-else-if="!org" class="org-admin__error">{{ error || '组织不存在或无权查看' }}</p>

    <template v-else>
      <header class="org-admin__head">
        <span class="org-admin__dot" :style="{ background: org.themeColor }" aria-hidden="true" />
        <div>
          <h2 class="org-admin__title">{{ org.name }}</h2>
          <p class="org-admin__meta">
            ID：{{ org.id }} · slug：{{ org.slug }}
            <span v-if="org.isDefault"> · 默认组织</span>
            <span v-if="!canManage"> · 只读（你不是该组织管理员）</span>
          </p>
        </div>
      </header>

      <p v-if="error" class="org-admin__error">{{ error }}</p>
      <p v-if="notice" class="org-admin__notice">{{ notice }}</p>

      <div class="org-admin__grid">
        <section class="org-admin__card">
          <h3 class="org-admin__card-title">基本信息</h3>
          <label class="org-admin__field">
            <span>组织名称</span>
            <input v-model="form.name" type="text" :disabled="!canManage" maxlength="60" />
          </label>
          <label class="org-admin__field">
            <span>组织简介</span>
            <textarea v-model="form.description" rows="3" :disabled="!canManage" />
          </label>
          <label class="org-admin__field">
            <span>主题色</span>
            <span class="org-admin__color">
              <input v-model="form.themeColor" type="color" :disabled="!canManage" />
              <code>{{ form.themeColor }}</code>
            </span>
          </label>
        </section>

        <section class="org-admin__card">
          <h3 class="org-admin__card-title">主页面与根页面</h3>
          <p class="org-admin__hint">
            主页面模式选「自定义文档」后，组织成员登录会看到下方「主页面 ID」对应的文档；
            SSE 等默认组织始终显示原门户页。文档 ID 可从文档链接
            <code>/space/&lt;空间ID&gt;/page/&lt;文档ID&gt;</code> 中获取。
          </p>
          <label class="org-admin__field">
            <span>首页模式</span>
            <select v-model="form.homeMode" :disabled="!canManage">
              <option value="portal">门户页（默认）</option>
              <option value="page">自定义文档</option>
            </select>
          </label>
          <label class="org-admin__field">
            <span>主页面 ID</span>
            <input v-model="form.homePageId" type="text" :disabled="!canManage" placeholder="page-…" />
          </label>
          <div class="org-admin__current">
            当前主页面：
            <strong v-if="home?.homePage">{{ home.homePage.title }}</strong>
            <span v-else>未配置</span>
          </div>
          <label class="org-admin__field">
            <span>根页面 ID</span>
            <input v-model="form.rootPageId" type="text" :disabled="!canManage" placeholder="page-…" />
          </label>
          <div class="org-admin__current">
            当前根页面：
            <strong v-if="home?.rootPage">{{ home.rootPage.title }}</strong>
            <span v-else>未配置</span>
          </div>
          <label class="org-admin__field">
            <span>根空间</span>
            <select v-model="form.rootSpaceId" :disabled="!canManage">
              <option value="">未配置</option>
              <option v-for="space in home?.rootSpaces ?? []" :key="space.id" :value="space.id">
                {{ space.name }}（{{ space.id }}）
              </option>
              <option
                v-if="form.rootSpaceId && !(home?.rootSpaces ?? []).some((s) => s.id === form.rootSpaceId)"
                :value="form.rootSpaceId"
              >
                {{ form.rootSpaceId }}
              </option>
            </select>
          </label>
          <div class="org-admin__actions">
            <button type="button" class="org-admin__btn org-admin__btn--primary" :disabled="!canManage || saving" @click="saveSettings">
              {{ saving ? '保存中…' : '保存配置' }}
            </button>
            <button type="button" class="org-admin__btn" :disabled="!canManage || creatingRootSpace" @click="createRootSpace">
              {{ creatingRootSpace ? '创建中…' : '自动创建根空间' }}
            </button>
          </div>
        </section>
      </div>

      <section v-if="canManage" class="org-admin__card org-admin__members">
        <h3 class="org-admin__card-title">加入申请（{{ joinRequests.length }}）</h3>
        <p class="org-admin__hint">
          新用户登录后不会自动进入任何组织。同意后对方立即成为成员，其当前设备会自动进入本组织。
        </p>
        <p v-if="joinRequestsLoading" class="org-admin__muted">加载申请…</p>
        <p v-else-if="!joinRequests.length" class="org-admin__muted">暂无待审批的申请。</p>
        <ul v-else class="org-admin__member-list">
          <li v-for="request in joinRequests" :key="request.id" class="org-admin__member">
            <div class="org-admin__member-main">
              <strong>{{ request.userName }}</strong>
              <span>
                {{ request.userEmail || request.userId }}
                · {{ new Date(request.createdAt).toLocaleString() }}
              </span>
              <span v-if="request.message">申请说明：{{ request.message }}</span>
            </div>
            <button
              type="button"
              class="org-admin__btn org-admin__btn--primary"
              :disabled="Boolean(joinRequestBusyId)"
              @click="decideJoinRequest(request, true)"
            >
              同意
            </button>
            <button
              type="button"
              class="org-admin__btn org-admin__btn--danger"
              :disabled="Boolean(joinRequestBusyId)"
              @click="decideJoinRequest(request, false)"
            >
              拒绝
            </button>
          </li>
        </ul>
      </section>

      <section v-if="canManage" class="org-admin__card org-admin__members">
        <h3 class="org-admin__card-title">组织成员（{{ members.length }}）</h3>
        <p class="org-admin__hint">
          成员必须先在本站登录过一次，才能按用户 ID 加入组织。属于多个组织的用户下次登录时会被要求选择组织。
        </p>
        <div class="org-admin__add">
          <input v-model="newMemberId" type="text" placeholder="用户 ID（如 user-…）" />
          <select v-model="newMemberRole">
            <option v-for="role in roleOptions" :key="role.value" :value="role.value">{{ role.label }}</option>
          </select>
          <button type="button" class="org-admin__btn org-admin__btn--primary" :disabled="addingMember || !newMemberId.trim()" @click="addMember">
            {{ addingMember ? '添加中…' : '添加成员' }}
          </button>
        </div>
        <p v-if="membersLoading" class="org-admin__muted">加载成员…</p>
        <ul v-else class="org-admin__member-list">
          <li v-for="member in members" :key="member.id" class="org-admin__member">
            <div class="org-admin__member-main">
              <strong>{{ member.name }}</strong>
              <span>{{ member.email || member.oauthId || member.id }}</span>
            </div>
            <select
              :value="member.role"
              :disabled="Boolean(memberBusyId)"
              @change="changeRole(member, $event)"
            >
              <option v-for="role in roleOptions" :key="role.value" :value="role.value">{{ role.label }}</option>
            </select>
            <button
              type="button"
              class="org-admin__btn org-admin__btn--danger"
              :disabled="Boolean(memberBusyId)"
              @click="removeMember(member)"
            >
              移除
            </button>
          </li>
        </ul>
      </section>

      <section v-if="canDelete" class="org-admin__card org-admin__danger">
        <h3 class="org-admin__card-title">危险操作</h3>
        <p class="org-admin__hint">删除组织不可恢复；组织内仍有共享空间时会被拒绝。</p>
        <button type="button" class="org-admin__btn org-admin__btn--danger" :disabled="deleting" @click="deleteOrg">
          {{ deleting ? '删除中…' : '删除组织' }}
        </button>
      </section>
    </template>
  </div>
</template>

<style scoped>
.org-admin { display: flex; flex-direction: column; gap: 1rem; color: var(--iwiki-fg); }
.org-admin__head { display: flex; align-items: center; gap: 0.625rem; }
.org-admin__dot { width: 0.75rem; height: 0.75rem; border-radius: 50%; flex-shrink: 0; }
.org-admin__title { margin: 0; font-size: 1.125rem; font-weight: 700; }
.org-admin__meta { margin: 0.125rem 0 0; font-size: 0.75rem; color: var(--iwiki-muted-fg); }
.org-admin__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 1rem; }
.org-admin__card {
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius);
  padding: 1rem 1.125rem;
  background: var(--iwiki-surface);
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.org-admin__card-title { margin: 0; font-size: 0.9375rem; font-weight: 650; }
.org-admin__hint { margin: 0; font-size: 0.75rem; line-height: 1.6; color: var(--iwiki-muted-fg); }
.org-admin__field { display: flex; flex-direction: column; gap: 0.3125rem; font-size: 0.8125rem; }
.org-admin__field > span { color: var(--iwiki-muted-fg); }
.org-admin__field input[type='text'],
.org-admin__field textarea,
.org-admin__field select,
.org-admin__add input,
.org-admin__add select,
.org-admin__member select {
  font: inherit;
  font-size: 0.8125rem;
  padding: 0.4375rem 0.5625rem;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 7px;
  background: var(--iwiki-surface);
  color: var(--iwiki-fg);
  width: 100%;
}
.org-admin__field textarea { resize: vertical; }
.org-admin__color { display: flex; align-items: center; gap: 0.5rem; }
.org-admin__color input { width: 2.5rem; height: 1.75rem; padding: 0; border: 1px solid var(--iwiki-border-subtle); border-radius: 6px; background: none; }
.org-admin__current { font-size: 0.75rem; color: var(--iwiki-muted-fg); }
.org-admin__current strong { color: var(--iwiki-fg); }
.org-admin__actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.25rem; }
.org-admin__btn {
  font: inherit;
  font-size: 0.8125rem;
  padding: 0.4375rem 0.75rem;
  border-radius: 7px;
  border: 1px solid var(--iwiki-border-subtle);
  background: var(--iwiki-surface);
  color: var(--iwiki-fg);
  cursor: pointer;
}
.org-admin__btn:disabled { opacity: 0.55; cursor: progress; }
.org-admin__btn--primary { background: var(--iwiki-primary); border-color: var(--iwiki-primary); color: #fff; }
.org-admin__btn--danger { color: var(--iwiki-danger, #dc2626); border-color: color-mix(in srgb, var(--iwiki-danger, #dc2626) 35%, transparent); }
.org-admin__error { margin: 0; padding: 0.5rem 0.75rem; border-radius: 7px; background: color-mix(in srgb, var(--iwiki-danger, #dc2626) 10%, transparent); color: var(--iwiki-danger, #dc2626); font-size: 0.8125rem; }
.org-admin__notice { margin: 0; padding: 0.5rem 0.75rem; border-radius: 7px; background: color-mix(in srgb, var(--iwiki-primary) 10%, transparent); color: var(--iwiki-fg); font-size: 0.8125rem; }
.org-admin__muted { margin: 0; color: var(--iwiki-muted-fg); font-size: 0.8125rem; }
.org-admin__add { display: flex; gap: 0.5rem; flex-wrap: wrap; }
.org-admin__add input { flex: 1 1 12rem; width: auto; }
.org-admin__add select { flex: 0 0 7rem; width: auto; }
.org-admin__member-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.375rem; max-height: 22rem; overflow: auto; }
.org-admin__member { display: flex; align-items: center; gap: 0.5rem; padding: 0.4375rem 0.5rem; border-radius: 7px; background: var(--iwiki-muted); }
.org-admin__member-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.org-admin__member-main strong { font-size: 0.8125rem; }
.org-admin__member-main span { font-size: 0.6875rem; color: var(--iwiki-muted-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.org-admin__member select { width: 6rem; flex-shrink: 0; }
.org-admin__danger { border-color: color-mix(in srgb, var(--iwiki-danger, #dc2626) 35%, transparent); }
</style>