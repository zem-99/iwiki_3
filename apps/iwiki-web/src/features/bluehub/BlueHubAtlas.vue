<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { HeritageApiError, heritageApi, formatDate, nameColor } from './api';
import { useHeritageSession } from './store';
import { ROLE_LABEL } from './types';
import ArchiveAccountBinding from './ArchiveAccountBinding.vue';
import type { Application, ArchivedPerson, Department, OrganizationDetail, OrganizationMember } from './types';

const session = useHeritageSession();
const route = useRoute();
const router = useRouter();

/** 图谱查看的组织：优先路由参数，其次当前组织上下文。 */
const orgId = computed(() => {
  const param = typeof route.params.orgId === 'string' ? route.params.orgId : '';
  if (param) return param;
  return session.state.currentOrganizationId
    || session.state.memberships.find(item => !item.endedAt)?.organizationId
    || session.state.organizations[0]?.id
    || '';
});

const detail = ref<OrganizationDetail>();
const loading = ref(false);
const error = ref('');
const errorStatus = ref(0);
const search = ref('');
const archivedPeople = ref<ArchivedPerson[]>([]);
const archiveError = ref('');
type AtlasMember = OrganizationMember & { profile?: ArchivedPerson; accountMembership?: OrganizationMember };
const selectedMember = ref<AtlasMember>();
const term = ref('');
const terms = computed(() => [...new Set(archivedPeople.value.map(p => p.termLabel).filter((x): x is string => !!x))].sort().reverse());
function memberRole(member: AtlasMember) { return member.profile?.roleTitle || member.profile?.contextLabel || ROLE_LABEL[member.role]; }
function memberMatches(member: AtlasMember, keyword: string) { return `${member.name} ${memberRole(member)} ${member.profile?.termLabel || ''}`.includes(keyword); }
function profileBound(profile: ArchivedPerson) {
  archivedPeople.value = archivedPeople.value.map(p => p.id===profile.id ? {...p,...profile} : p);
  selectedMember.value = members.value.find(m => m.profile?.id===profile.id);
  void session.loadSession();
}

const applications = ref<Application[]>([]);
const inboxError = ref('');
const decisionBusy = ref('');
const inboxMessage = ref('');

interface DialogState {
  mode: '' | 'org-desc' | 'add-root' | 'add-child' | 'rename' | 'move' | 'delete';
  departmentId: string;
  parentId: string;
  name: string;
  description: string;
  targetId: string;
  busy: boolean;
  error: string;
}
const dialog = reactive<DialogState>({ mode: '', departmentId: '', parentId: '', name: '', description: '', targetId: '', busy: false, error: '' });
const dialogEl = ref<HTMLDialogElement>();

const departments = computed(() => detail.value?.departments ?? []);
const members = computed<AtlasMember[]>(() => {
  const profiles = archivedPeople.value.filter(p => !term.value || p.termLabel===term.value);
  const live = (detail.value?.members ?? []).filter(m => !term.value && !profiles.some(p=>p.linkedUserId===m.userId && p.departmentId===m.departmentId));
  return [...live, ...profiles.map(p => ({
    id:p.id,userId:p.linkedUserId || '',name:p.name,displayName:p.name,organizationId:p.organizationId,
    departmentId:p.departmentId,role:'member' as const,startedAt:'',endedAt:null,
    canViewTimeline:p.canViewTimeline===true,profile:p,
    accountMembership:(detail.value?.members ?? []).find(m=>m.userId===p.linkedUserId && m.departmentId===p.departmentId),
  }))].sort((a,b) => Number(!/主席|负责人|部长/.test(memberRole(a)))-Number(!/主席|负责人|部长/.test(memberRole(b))) || a.name.localeCompare(b.name,'zh-CN'));
});
const departmentName = (departmentId: string | null) =>
  departmentId ? departments.value.find(item => item.id === departmentId)?.name ?? '原部门已删除' : '组织级';

const activeMembershipsInOrg = computed(() =>
  session.state.memberships.filter(item => item.organizationId === orgId.value && !item.endedAt));
const isOrgLeader = computed(() => activeMembershipsInOrg.value.some(item => item.role === 'organization_leader'));
/** 服务端判权：组织负责人管全局结构，部门负责人只能在自己部门内动作。 */
const canEditOrg = computed(() => isOrgLeader.value);
const canRenameDept = (department: Department) =>
  isOrgLeader.value || activeMembershipsInOrg.value.some(item => item.role === 'department_leader' && item.departmentId === department.id);
const canAddChild = canRenameDept;
const canDeleteDept = canRenameDept;
const canMoveDept = () => isOrgLeader.value;

function childrenOf(departmentId: string): Department[] {
  return departments.value.filter(item => item.parentId === departmentId);
}
const rootDepartments = computed(() => departments.value.filter(item => !item.parentId));
function deptMembers(departmentId: string): AtlasMember[] {
  const keyword = search.value.trim();
  const list = members.value.filter(item => item.departmentId === departmentId);
  if (!keyword || departmentName(departmentId).includes(keyword)) return list;
  return list.filter(item => memberMatches(item,keyword));
}
const unassignedMembers = computed(() => {
  const known = new Set(departments.value.map(item => item.id));
  const keyword = search.value.trim();
  return members.value
    .filter(item => !item.departmentId || !known.has(item.departmentId))
    .filter(item => !keyword || memberMatches(item,keyword));
});

const collapsedIds = ref<string[]>([]);
interface TreeRow { department: Department; depth: number; memberList: AtlasMember[]; hasChildren: boolean }
const rows = computed<TreeRow[]>(() => {
  const keyword = search.value.trim();
  const list: TreeRow[] = [];
  const subtreeHit = (department: Department): boolean => {
    const own = [department.name, ...deptMembers(department.id).map(item => `${item.name} ${memberRole(item)} ${item.profile?.termLabel || ""}`)].join(' ');
    if (keyword && own.includes(keyword)) return true;
    return childrenOf(department.id).some(subtreeHit);
  };
  const walk = (department: Department, depth: number) => {
    if (keyword && !subtreeHit(department)) return;
    list.push({ department, depth, memberList: deptMembers(department.id), hasChildren: childrenOf(department.id).length > 0 });
    if (!collapsedIds.value.includes(department.id)) {
      for (const child of childrenOf(department.id)) walk(child, depth + 1);
    }
  };
  for (const root of rootDepartments.value) walk(root, 0);
  return list;
});

function toggleCollapse(departmentId: string) {
  collapsedIds.value = collapsedIds.value.includes(departmentId)
    ? collapsedIds.value.filter(item => item !== departmentId)
    : [...collapsedIds.value, departmentId];
}

function switchOrg(id: string) {
  if (id === orgId.value) return;
  void router.replace({ name: 'bluehub-atlas', params: { orgId: id } });
}

async function loadApplications() {
  inboxError.value = '';
  try {
    applications.value = await heritageApi.listApplications(orgId.value);
  } catch {
    applications.value = [];
  }
}

async function load() {
  const id = orgId.value;
  if (!id) return;
  loading.value = true;
  error.value = '';
  errorStatus.value = 0;
  detail.value = undefined;
  archivedPeople.value = [];
  archiveError.value = '';
  selectedMember.value = undefined;
  term.value = '';
  collapsedIds.value = [];
  // 保留审批成功的提示：只由 decide() 在新动作开始时清除，避免刷新即吞掉反馈。
  try {
    const result = await heritageApi.getOrganization(id);
    if (orgId.value !== id) return;
    detail.value = result;
    try {
      const people = await heritageApi.archivedPeople(id);
      if (orgId.value === id) archivedPeople.value = people;
    } catch {
      if (orgId.value === id) archiveError.value = '历史档案暂时无法载入，可重试。';
    }
    void loadApplications();
  } catch (cause) {
    if (orgId.value !== id) return;
    errorStatus.value = cause instanceof HeritageApiError ? cause.status : 0;
    error.value = cause instanceof Error ? cause.message : '组织图谱载入失败。';
  } finally {
    if (orgId.value === id) loading.value = false;
  }
}
watch(orgId, load, { immediate: true });

/** 服务端会过滤出“我可以审批”的申请；这里只做呈现与提交。 */
const canSeeInbox = computed(() => isOrgLeader.value || session.state.isTeacher || applications.value.length > 0);

async function decide(application: Application, decision: 'approved' | 'rejected') {
  if (decisionBusy.value) return;
  decisionBusy.value = application.id;
  inboxError.value = '';
  inboxMessage.value = '';
  try {
    await heritageApi.decideApplication(application.id, { decision, expectedVersion: application.version });
    inboxMessage.value = decision === 'approved' ? `已通过 ${application.applicantName || application.name || '申请人'} 的申请。` : '已驳回该申请。';
    await Promise.all([load(), session.loadSession()]);
  } catch (cause) {
    if (cause instanceof HeritageApiError && cause.status === 409) {
      inboxError.value = '该申请状态已发生变化，列表已刷新，请重新确认。';
      await loadApplications();
    } else {
      inboxError.value = cause instanceof Error ? cause.message : '审批失败，请重试。';
    }
  } finally {
    decisionBusy.value = '';
  }
}

function openDialog(mode: DialogState['mode'], department?: Department) {
  dialog.mode = mode;
  dialog.error = '';
  dialog.departmentId = department?.id ?? '';
  dialog.parentId = '';
  dialog.targetId = '';
  dialog.name = mode === 'rename' ? department?.name ?? '' : '';
  dialog.description = mode === 'org-desc' ? detail.value?.organization.description ?? '' : '';
  dialogEl.value?.showModal();
}
function closeDialog() {
  if (dialog.busy) return;
  dialog.mode = '';
  dialogEl.value?.close();
}

/** 移动候选：自身与子树不能成为自己的上级，其余（含根）都可选。 */
const moveCandidates = computed(() => {
  if (dialog.mode !== 'move') return [];
  const forbidden = new Set<string>([dialog.departmentId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const item of departments.value) {
      if (item.parentId && forbidden.has(item.parentId) && !forbidden.has(item.id)) {
        forbidden.add(item.id);
        grew = true;
      }
    }
  }
  return [
    { id: '', name: '提升为根部门' },
    ...departments.value.filter(item => !forbidden.has(item.id)).map(item => ({ id: item.id, name: item.name })),
  ];
});

const deleteSummary = computed(() => {
  if (dialog.mode !== 'delete') return '';
  const department = departments.value.find(item => item.id === dialog.departmentId);
  if (!department) return '';
  const childCount = childrenOf(department.id).length;
  const memberCount = members.value.filter(item => item.departmentId === department.id).length;
  return `「${department.name}」当前有 ${childCount} 个子部门、${memberCount} 名直属成员。有子节点、任职、申请、活动或历史记录的部门无法删除。`;
});

async function submitDialog() {
  if (dialog.busy || !detail.value) return;
  dialog.busy = true;
  dialog.error = '';
  try {
    if (dialog.mode === 'org-desc') {
      await heritageApi.updateOrganization(orgId.value, {
        name: detail.value.organization.name,
        description: dialog.description.trim(),
        expectedVersion: detail.value.organization.version,
      });
    } else if (dialog.mode === 'add-root' || dialog.mode === 'add-child') {
      await heritageApi.createDepartment({
        organizationId: orgId.value,
        parentId: dialog.mode === 'add-child' ? dialog.departmentId : null,
        name: dialog.name.trim(),
      });
    } else if (dialog.mode === 'rename') {
      const department = departments.value.find(item => item.id === dialog.departmentId);
      // 改名不移动：显式回传原 parentId，避免被解释成“移到根级”。
      await heritageApi.updateDepartment(dialog.departmentId, {
        name: dialog.name.trim(),
        parentId: department?.parentId ?? null,
        expectedVersion: department?.version ?? 0,
      });
    } else if (dialog.mode === 'move') {
      const department = departments.value.find(item => item.id === dialog.departmentId);
      await heritageApi.updateDepartment(dialog.departmentId, {
        parentId: dialog.targetId || null,
        expectedVersion: department?.version ?? 0,
      });
    } else if (dialog.mode === 'delete') {
      const department = departments.value.find(item => item.id === dialog.departmentId);
      await heritageApi.deleteDepartment(dialog.departmentId, department?.version ?? 0);
    }
    dialog.mode = '';
    dialogEl.value?.close();
    await Promise.all([load(), session.loadSession()]);
  } catch (cause) {
    if (cause instanceof HeritageApiError && cause.status === 409) {
      dialog.error = '组织结构已被其他人修改，已为你刷新最新数据，请重试。';
      await Promise.all([load(), session.loadSession()]);
      dialog.mode = '';
      dialogEl.value?.close();
    } else {
      dialog.error = cause instanceof Error ? cause.message : '操作失败，请重试。';
    }
  } finally {
    dialog.busy = false;
  }
}

const memberChipTitle = (member: AtlasMember) =>
  `${member.name} · ${memberRole(member)} · ${departmentName(member.departmentId)} · ${member.profile?.termLabel || ""}`;
</script>

<template>
  <div class="atlas-page">
    <header class="atlas-heading">
      <div>
        <p class="bh-eyebrow">Organization Atlas</p>
        <h1 class="bh-heading">组织图谱</h1>
        <p class="bh-lead">{{ detail?.organization.description || '五个学生组织平级并列：查看架构、认识成员、了解传承脉络。' }}</p>
      </div>
      <button v-if="canEditOrg" class="bh-button" @click="openDialog('org-desc')">编辑组织介绍</button>
    </header>

    <nav class="org-tabs" aria-label="切换组织">
      <button
        v-for="org in session.state.organizations" :key="org.id"
        :class="{ active: org.id === orgId }" :aria-pressed="org.id === orgId"
        @click="switchOrg(org.id)"
      >{{ org.name }}</button>
    </nav>

    <div v-if="loading" class="bh-empty" role="status"><h2>正在绘制图谱…</h2><p>正在取回组织架构与成员简介。</p></div>
    <section v-else-if="error" class="bh-empty">
      <h2>{{ errorStatus === 403 ? '这份图谱暂不对你开放' : '图谱暂时无法载入' }}</h2>
      <p>{{ errorStatus === 403 ? '组织图谱仅对本组织成员、指导教师与平台管理员开放。可以先申请加入组织，或到传承书房浏览公开资料。' : error }}</p>
      <RouterLink v-if="errorStatus === 403" class="bh-button is-primary" :to="{ name: 'bluehub-join' }">申请加入组织</RouterLink>
      <button v-else class="bh-button is-soft" @click="load">重试</button>
    </section>

    <template v-else-if="detail">
      <div class="atlas-toolbar">
        <label class="atlas-search">
          <span aria-hidden="true">⌕</span>
          <input v-model="search" type="search" aria-label="搜索成员或部门" placeholder="搜索成员或部门">
        </label>
        <label v-if="terms.length" class="term-filter">任期<select v-model="term" aria-label="筛选任期" @change="selectedMember=undefined"><option value="">全部任期</option><option v-for="value in terms" :key="value" :value="value">{{ value }}</option></select></label>
        <div class="graph-legend"><i></i>{{ members.length }} 位成员 · {{ departments.length }} 个部门</div>
      </div>

      <div class="atlas-layout">
        <section class="graph-frame" aria-label="组织架构树">
          <div class="graph-caption"><span class="live-dot"></span>{{ detail.organization.name }}<small>点击成员查看简介与足迹入口</small></div>
          <div class="tree-scroll">
            <div class="tree-root">
              <span class="tree-root-mark">传<br>承</span>
              <strong>{{ detail.organization.name }}</strong>
              <small>{{ members.length }} 名成员</small>
            </div>
            <p v-if="!rows.length && !unassignedMembers.length" class="tree-empty">
              {{ search ? '没有匹配的成员或部门。' : '这个组织还没有部门结构。' }}
            </p>
            <ul class="tree-list" role="tree">
              <li
                v-for="row in rows" :key="row.department.id"
                class="tree-row" :style="{ '--depth': row.depth }"
                role="treeitem" :aria-expanded="row.hasChildren ? !collapsedIds.includes(row.department.id) : undefined"
              >
                <div class="dept-line">
                  <button v-if="row.hasChildren" class="tree-caret" :aria-label="`${row.department.name} 折叠/展开`" @click="toggleCollapse(row.department.id)">{{ collapsedIds.includes(row.department.id) ? '▸' : '▾' }}</button>
                  <span v-else class="tree-caret is-leaf" aria-hidden="true"></span>
                  <span class="department-dot" aria-hidden="true"></span>
                  <strong>{{ row.department.name }}</strong>
                  <small class="dept-count">{{ row.memberList.length ? `${row.memberList.length} 人` : '' }}</small>
                  <span v-if="canEditOrg || canRenameDept(row.department)" class="dept-tools">
                    <button v-if="canAddChild(row.department)" :aria-label="`在 ${row.department.name} 下新增子部门`" @click="openDialog('add-child', row.department)">＋子部门</button>
                    <button v-if="canRenameDept(row.department)" :aria-label="`重命名 ${row.department.name}`" @click="openDialog('rename', row.department)">改名</button>
                    <button v-if="canMoveDept()" :aria-label="`移动 ${row.department.name}`" @click="openDialog('move', row.department)">移动</button>
                    <button v-if="canDeleteDept(row.department)" class="is-danger" :aria-label="`删除 ${row.department.name}`" @click="openDialog('delete', row.department)">删除</button>
                  </span>
                </div>
                <div v-if="row.memberList.length" class="member-chips">
                  <button
                    v-for="member in row.memberList" :key="member.id"
                    class="member-chip" :class="{ selected: selectedMember?.id === member.id }"
                    :title="memberChipTitle(member)" :aria-pressed="selectedMember?.id === member.id"
                    @click="selectedMember = member"
                  >
                    <span :style="{ background: nameColor(member.name) }">{{ member.name.slice(-2) }}</span>
                    <b>{{ member.name }}</b>
                    <small>{{ memberRole(member) }}</small><small v-if="member.profile?.termLabel" class="member-term">{{ member.profile.termLabel }}</small><em v-if="member.profile && !member.profile.linkedUserId" class="pending-account">待绑定账号</em>
                  </button>
                </div>
              </li>
            </ul>
            <div v-if="unassignedMembers.length" class="tree-row unassigned">
              <div class="dept-line"><span class="tree-caret is-leaf" aria-hidden="true"></span><span class="department-dot" aria-hidden="true"></span><strong>组织及协作成员</strong><small class="dept-count">{{ unassignedMembers.length }} 人</small></div>
              <div class="member-chips">
                <button
                  v-for="member in unassignedMembers" :key="member.id"
                  class="member-chip" :class="{ selected: selectedMember?.id === member.id }"
                  :title="memberChipTitle(member)" @click="selectedMember = member"
                ><span :style="{ background: nameColor(member.name) }">{{ member.name.slice(-2) }}</span><b>{{ member.name }}</b><small>{{ memberRole(member) }}</small><small v-if="member.profile?.termLabel" class="member-term">{{ member.profile.termLabel }}</small><em v-if="member.profile && !member.profile.linkedUserId" class="pending-account">待绑定账号</em></button>
              </div>
            </div>
            <button v-if="isOrgLeader" class="tree-add-root" @click="openDialog('add-root')">＋ 新增根部门</button>
          </div>
        </section>

        <aside class="graph-inspector" aria-live="polite">
          <template v-if="selectedMember">
            <div class="inspector-avatar" :style="{ background: nameColor(selectedMember.name) }">{{ selectedMember.name.slice(-2) }}</div>
            <h2>{{ selectedMember.name }}</h2>
            <p class="inspector-role">{{ memberRole(selectedMember) }} · {{ departmentName(selectedMember.departmentId) }}</p>
            <dl class="member-meta">
              <div><dt>组织</dt><dd>{{ detail.organization.name }}</dd></div>
              <div v-if="selectedMember.profile?.termLabel"><dt>任期</dt><dd>{{ selectedMember.profile.termLabel }}</dd></div>
              <div v-else-if="selectedMember.startedAt"><dt>加入时间</dt><dd>{{ formatDate(selectedMember.startedAt) }}</dd></div>
              <div v-if="selectedMember.profile"><dt>账号</dt><dd>{{ selectedMember.profile.linkedUserName || '待绑定账号' }}</dd></div>
              <div v-if="selectedMember.profile"><dt>工作记录</dt><dd>{{ selectedMember.profile.recordCount || 0 }} 条</dd></div>
            </dl>
            <RouterLink
              v-if="selectedMember.canViewTimeline"
              class="bh-button is-primary inspector-cta"
              :to="selectedMember.profile ? { name: 'bluehub-archive-person', params: { personId: selectedMember.profile.id } } : { name: 'bluehub-person', params: { userId: selectedMember.userId }, query: { org: orgId } }"
            >查看个人足迹 <span aria-hidden="true">→</span></RouterLink>
            <RouterLink v-if="selectedMember.profile && selectedMember.accountMembership?.canViewTimeline" class="bh-button inspector-cta" :to="{name:'bluehub-person',params:{userId:selectedMember.userId},query:{org:orgId}}">查看账号工作记录 →</RouterLink>
            <ArchiveAccountBinding v-if="selectedMember.profile" :person="selectedMember.profile" @bound="profileBound" />
            <p v-if="!selectedMember.canViewTimeline" class="inspector-note">普通成员仅能浏览组织共享的资料；负责人与教师可以查看这位成员的完整时间轴。</p>
          </template>
          <div v-else class="bh-empty inspector-empty">
            <span aria-hidden="true">↗</span>
            <h2>从一个成员开始</h2>
            <p>点击图中的成员，查看任职简介，并按权限进入其个人足迹。</p>
          </div>
        </aside>
      </div>

      <p v-if="archiveError" class="bh-error" role="alert">{{ archiveError }} <button class="bh-button" @click="load">重试</button></p>

      <section v-if="canSeeInbox" class="approval-inbox" aria-label="待我审批的申请">
        <header class="inbox-head">
          <h2>审批台</h2>
          <span>{{ applications.length ? `${applications.length} 条待审批` : '暂无待你审批的申请' }}</span>
        </header>
        <p v-if="inboxMessage" class="bh-toast" role="status">{{ inboxMessage }}</p>
        <p v-if="inboxError" class="bh-error" role="alert">{{ inboxError }}</p>
        <ul v-if="applications.length" class="inbox-list">
          <li v-for="application in applications" :key="application.id">
            <div class="inbox-info">
              <strong>{{ application.applicantName || application.name || '申请人' }}</strong>
              <span>申请成为「{{ detail.organization.name }} · {{ application.role === 'organization_leader' ? '组织负责人' : departmentName(application.departmentId) }}」的{{ ROLE_LABEL[application.role] }}</span>
              <small>提交于 {{ formatDate(application.createdAt) }}</small>
            </div>
            <div class="inbox-actions">
              <button class="bh-button is-primary" :disabled="Boolean(decisionBusy)" @click="decide(application, 'approved')">通过</button>
              <button class="bh-button" :disabled="Boolean(decisionBusy)" @click="decide(application, 'rejected')">驳回</button>
            </div>
          </li>
        </ul>
        <p class="inbox-note">审批通过后任职立即生效，同一事务内完成；状态过期会提示刷新。</p>
      </section>
    </template>

    <dialog ref="dialogEl" @cancel.prevent="closeDialog">
      <form v-if="dialog.mode" class="dialog-form" @submit.prevent="submitDialog">
        <h2>{{ { 'org-desc': '编辑组织介绍', 'add-root': '新增根部门', 'add-child': '新增子部门', rename: '部门改名', move: '移动部门', delete: '删除部门' }[dialog.mode] }}</h2>
        <label v-if="dialog.mode === 'org-desc'" class="bh-field">
          组织介绍
          <textarea v-model="dialog.description" required maxlength="2000" rows="5" placeholder="用几句话介绍这个组织的定位与传统。"></textarea>
        </label>
        <label v-if="dialog.mode === 'add-root' || dialog.mode === 'add-child' || dialog.mode === 'rename'" class="bh-field">
          部门名称
          <input v-model="dialog.name" required maxlength="200" class="bh-input" placeholder="例如：技术部">
        </label>
        <p v-if="dialog.mode === 'add-child'" class="dialog-hint">将在「{{ departments.find(item => item.id === dialog.departmentId)?.name }}」下创建子部门。</p>
        <label v-if="dialog.mode === 'move'" class="bh-field">
          新的上级部门
          <select v-model="dialog.targetId" class="bh-input">
            <option v-for="candidate in moveCandidates" :key="candidate.id" :value="candidate.id">{{ candidate.name }}</option>
          </select>
        </label>
        <p v-if="dialog.mode === 'move'" class="dialog-hint">移位仅组织总负责人可操作，系统会自动检查层级循环。</p>
        <p v-if="dialog.mode === 'delete'" class="dialog-hint is-danger">{{ deleteSummary }}</p>
        <p v-if="dialog.error" class="bh-error" role="alert">{{ dialog.error }}</p>
        <div class="dialog-actions">
          <button type="button" class="bh-button" @click="closeDialog">取消</button>
          <button type="submit" class="bh-button is-primary" :disabled="dialog.busy || (dialog.mode === 'move' && !moveCandidates.length)">
            {{ dialog.mode === 'delete' ? '确认删除' : '保存' }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.term-filter{font-size:12px;color:var(--bh-muted);display:flex;align-items:center;gap:8px}.term-filter select{font:inherit;color:var(--bh-ink);padding:7px;border:1px solid var(--bh-line);border-radius:7px;background:white}

.atlas-heading{display:flex;justify-content:space-between;align-items:end;gap:24px;margin-bottom:24px}
.org-tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px}
.org-tabs button{border:1px solid var(--bh-line);background:#fff;border-radius:20px;padding:9px 16px;font-size:13px;color:var(--bh-muted);cursor:pointer}
.org-tabs button.active{background:var(--bh-ink);border-color:var(--bh-ink);color:#fff;font-weight:600}
.atlas-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:20px;margin:0 0 18px}
.atlas-search{display:flex;align-items:center;gap:10px;max-width:310px;flex:1;border-bottom:1px solid var(--bh-line);padding:9px 2px}
.atlas-search>span{font-size:25px;color:var(--bh-muted)}
.atlas-search input{background:none;border:0;outline:0;min-width:0;width:100%;color:var(--bh-ink);font:inherit;font-size:13px}
.atlas-search:focus-within{border-color:var(--bh-blue)}
.graph-legend{margin-left:auto;display:flex;align-items:center;gap:8px;color:var(--bh-muted);font-size:12px}
.graph-legend i,.live-dot{width:6px;height:6px;border-radius:50%;background:var(--bh-teal);display:inline-block}
.atlas-layout{display:grid;grid-template-columns:minmax(0,1fr) 292px;gap:20px;align-items:start}
.graph-frame{position:relative;min-width:0;border:1px solid var(--bh-line);border-radius:16px;background:#f4f8fc;overflow:hidden}
.graph-caption{display:flex;align-items:center;gap:9px;padding:20px 24px 0;font-size:13px;font-weight:600}
.graph-caption small{margin-left:auto;font-size:10px;font-weight:400;color:var(--bh-muted)}
.tree-scroll{padding:18px 20px 24px}
.tree-root{display:inline-flex;align-items:center;gap:12px;background:#fff;border:1px solid #c6d6e7;border-radius:12px;padding:12px 16px;box-shadow:0 7px 20px #254f7410;margin-bottom:16px}
.tree-root-mark{background:var(--bh-blue);color:#fff;border-radius:9px;width:44px;height:44px;display:grid;place-items:center;font-size:13px;line-height:1.2;font-weight:700}
.tree-root strong{font-size:17px;display:block}
.tree-root small{display:block;font-size:10px;color:var(--bh-muted)}
.tree-list{list-style:none;margin:0;padding:0}
.tree-row{position:relative;padding-left:calc(var(--depth, 0) * 26px)}
.tree-row::before{content:'';position:absolute;left:calc(var(--depth, 0) * 26px - 14px);top:0;bottom:0;width:1px;background:#c5d5e5}
.dept-line{display:flex;align-items:center;gap:9px;background:#fff;border:1px solid var(--bh-line);border-radius:9px;padding:10px 12px;font-size:13px}
.tree-caret{width:22px;height:22px;flex-shrink:0;border:0;background:transparent;color:var(--bh-muted);cursor:pointer;font-size:12px;border-radius:5px}
.tree-caret.is-leaf{width:8px}
.department-dot{width:7px;height:7px;border-radius:50%;background:var(--bh-blue);flex-shrink:0}
.dept-count{color:var(--bh-muted);font-size:11px}
.dept-tools{margin-left:auto;display:flex;gap:5px;flex-wrap:wrap}
.dept-tools button{border:1px solid var(--bh-line);background:#f8fafc;border-radius:6px;padding:3px 8px;font-size:11px;color:var(--bh-muted);cursor:pointer}
.dept-tools button:hover{color:var(--bh-blue);border-color:#a8bcd6}
.dept-tools button.is-danger:hover{color:#9e3a30;border-color:#e0b3aa}
.member-chips{display:flex;flex-wrap:wrap;gap:9px;padding:9px 0 13px 31px}
.member-chip{display:inline-flex;align-items:center;gap:7px;border:1px solid var(--bh-line);background:#fff;border-radius:9px;padding:10px 12px;min-width:155px;flex-wrap:wrap;max-width:100%;text-align:left;font-size:12px;color:var(--bh-ink);cursor:pointer}
.member-chip span{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;color:#fff;font-size:9px}
.member-chip small{flex-basis:100%;padding-left:29px;max-width:240px;line-height:1.5;color:var(--bh-muted);font-size:10px}
.pending-account{font-size:9px;font-style:normal;color:var(--bh-muted);padding-left:29px;flex-basis:100%}
.member-chip.selected{border-color:var(--bh-blue);box-shadow:0 0 0 3px #2864df0e}
.tree-row.unassigned{margin-top:14px}
.tree-add-root{margin-top:14px;border:1px dashed #b7c8da;background:#fff;border-radius:9px;padding:10px 14px;font-size:12px;color:var(--bh-muted);cursor:pointer;width:100%}
.tree-add-root:hover{color:var(--bh-blue);border-color:var(--bh-blue)}
.tree-empty{color:var(--bh-muted);font-size:13px;padding:10px 2px}
.graph-inspector{border:1px solid var(--bh-line);background:#fff;border-radius:16px;padding:26px 24px;min-height:420px}
.inspector-avatar{width:74px;height:74px;display:grid;place-items:center;color:#fff;border-radius:20px;font-size:23px;margin:8px 0 18px}
.graph-inspector h2{font-family:'Songti SC','STSong',serif;font-size:27px;margin:0 0 7px}
.inspector-role{font-size:12px;color:var(--bh-muted);margin-bottom:16px}
.member-meta{display:grid;gap:12px;margin:0 0 23px;padding:18px 0;border-block:1px solid #eef2f6}
.member-meta div{display:flex;font-size:11px;gap:16px;justify-content:space-between}
.member-meta dt{color:var(--bh-muted);flex-shrink:0}
.member-meta dd{margin:0;text-align:right;line-height:1.6}
.inspector-note{font-size:12px;color:var(--bh-muted);line-height:1.9}
.inspector-cta{width:100%;justify-content:space-between;font-size:12px}
.inspector-empty{text-align:center}
.inspector-empty span{font-size:34px;color:var(--bh-blue)}
.inspector-empty h2{font-size:20px;font-family:inherit}
.approval-inbox{margin-top:26px;border:1px solid var(--bh-line);background:#fff;border-radius:16px;padding:24px}
.inbox-head{display:flex;align-items:baseline;justify-content:space-between;gap:14px;margin-bottom:16px}
.inbox-head h2{font-size:19px}
.inbox-head span{font-size:12px;color:var(--bh-muted)}
.inbox-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.inbox-list li{display:flex;align-items:center;gap:16px;justify-content:space-between;border:1px solid var(--bh-line);border-radius:10px;padding:14px 16px;flex-wrap:wrap}
.inbox-info{display:grid;gap:4px;font-size:13px}
.inbox-info span{font-size:12px;color:var(--bh-muted)}
.inbox-info small{font-size:10px;color:#92a1af}
.inbox-actions{display:flex;gap:8px;flex-shrink:0}
.inbox-note{margin:14px 0 0;font-size:11px;color:#92a1af}
.dialog-form{display:grid;gap:14px;min-width:300px;max-width:460px;padding:8px}
.dialog-form h2{font-size:18px;margin:0}
.dialog-hint{font-size:12px;color:var(--bh-muted);line-height:1.8}
.dialog-hint.is-danger{color:#9e3a30}
.dialog-actions{display:flex;justify-content:end;gap:10px;margin-top:4px}
button:focus-visible,a:focus-visible{outline:3px solid #2864df77;outline-offset:3px}
@media(max-width:1100px){.atlas-layout{grid-template-columns:minmax(0,1fr) 260px}.graph-inspector{padding:24px 20px}.graph-caption small{display:none}}
@media(max-width:760px){.atlas-heading{align-items:start;flex-direction:column;gap:16px}.atlas-toolbar{flex-wrap:wrap;gap:10px}.atlas-search{max-width:none;min-width:180px}.graph-legend{font-size:10px}.atlas-layout{grid-template-columns:minmax(0,1fr)}.graph-inspector{min-height:0}.tree-scroll{padding:14px 12px 18px}.tree-row{padding-left:calc(var(--depth,0) * 16px)}.tree-row::before{left:calc(var(--depth,0) * 16px - 10px)}.dept-tools{margin-left:0;width:100%}.inbox-list li{align-items:start}.inbox-actions{width:100%}.inbox-actions .bh-button{flex:1}}
.archive-directory{padding:26px;margin-top:24px}.archive-directory h2{font-size:21px}.archive-directory h2 small{font-size:12px;color:var(--bh-muted);margin-left:12px}.archive-directory>p{color:var(--bh-muted);line-height:1.8;font-size:13px}.archive-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-top:20px}.archive-person{display:grid;gap:8px;padding:18px;border:1px solid var(--bh-line,#dce5f3);border-radius:12px;text-decoration:none;color:inherit}.archive-person:hover{border-color:#4679df;background:#f5f8ff}.archive-person span,.archive-person small{color:var(--bh-muted);font-size:12px;line-height:1.6}
@media(prefers-reduced-motion:reduce){.member-chip,.graph-caption{transition:none}}
</style>
