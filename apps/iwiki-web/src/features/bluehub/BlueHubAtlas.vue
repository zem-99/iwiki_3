<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { HeritageApiError, heritageApi, formatDate, nameColor } from './api';
import { useHeritageSession } from './store';
import { ROLE_LABEL } from './types';
import ArchiveAccountBinding from './ArchiveAccountBinding.vue';
import CreateActivityDialog from './CreateActivityDialog.vue';
import AtlasTreeBranch from './AtlasTreeBranch.vue';
import { archiveLabel } from './archive-display';
import type { AtlasMember, AtlasNode } from './atlas-tree';
import type { Activity, Application, ArchivedPerson, Department, OrganizationDetail } from './types';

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
const selectedMember = ref<AtlasMember>();
const term = ref('');
const terms = computed(() => [...new Set(archivedPeople.value.map(p => p.termLabel).filter((x): x is string => !!x))].sort().reverse());
function memberRole(member: AtlasMember) { return archiveLabel(member.profile?.roleTitle || member.profile?.contextLabel || ROLE_LABEL[member.role]); }
/** 负责人判定：排序置前 + 名片高亮共用。 */
const isLeaderMember = (member: AtlasMember) => /主席|负责人|部长|队长/.test(memberRole(member));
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
  mode: '' | 'member-department' | 'org-desc' | 'add-root' | 'add-child' | 'rename' | 'move' | 'delete';
  departmentId: string;
  parentId: string;
  name: string;
  description: string;
  targetId: string;
  memberId: string;
  busy: boolean;
  error: string;
}
const dialog = reactive<DialogState>({ mode: '', departmentId: '', parentId: '', name: '', description: '', targetId: '', memberId: '', busy: false, error: '' });
const dialogEl = ref<HTMLDialogElement>();
const editing = ref(false);
const editFeedback = ref('');
const activityDialogOpen = ref(false);
const createdActivity = ref<Activity>();
const placementMembers = ref<AtlasMember[]>([]);
const placementMember = computed(() => placementMembers.value.find(item => item.id === dialog.memberId));

const departments = computed(() => detail.value?.departments ?? []);
const members = computed<AtlasMember[]>(() => {
  const profiles = archivedPeople.value.filter(p => !term.value || p.termLabel===term.value);
  const live = (detail.value?.members ?? []).filter(m => !term.value && !profiles.some(p=>p.linkedUserId===m.userId && p.departmentId===m.departmentId));
  return [...live, ...profiles.map(p => ({
    id:p.id,userId:p.linkedUserId || '',name:p.name,displayName:p.name,organizationId:p.organizationId,
    departmentId:p.departmentId,role:'member' as const,startedAt:'',endedAt:null,
    canViewTimeline:p.canViewTimeline===true,profile:p,
    accountMembership:(detail.value?.members ?? []).find(m=>m.userId===p.linkedUserId && m.departmentId===p.departmentId),
  }))].sort((a,b) => Number(isLeaderMember(b))-Number(isLeaderMember(a)) || a.name.localeCompare(b.name,'zh-CN'));
});
const departmentName = (departmentId: string | null) =>
  departmentId ? departments.value.find(item => item.id === departmentId)?.name ?? '原部门已删除' : '组织级';

const activeMembershipsInOrg = computed(() =>
  session.state.memberships.filter(item => item.organizationId === orgId.value && !item.endedAt));
const isOrgLeader = computed(() => activeMembershipsInOrg.value.some(item => item.role === 'organization_leader'));
/** 服务端判权：组织负责人管全局结构，部门负责人只能在自己部门内动作。 */
const canEditOrg = computed(() => isOrgLeader.value);
const canEditStructure = computed(() => isOrgLeader.value || activeMembershipsInOrg.value.some(item => item.role === 'department_leader'));
const activityDepartments = computed(() => departments.value.filter(department =>
  isOrgLeader.value || activeMembershipsInOrg.value.some(membership =>
    membership.role === 'department_leader' && membership.departmentId === department.id)));
const canCreateActivity = computed(() => isOrgLeader.value || activityDepartments.value.length > 0);
function activityCreated(activity: Activity) {
  activityDialogOpen.value = false;
  if (activity.organizationId === orgId.value) createdActivity.value = activity;
}

const memberAppointments = (member: AtlasMember) => member.profile
  ? (detail.value?.members ?? []).filter(item => item.userId === member.profile?.linkedUserId && item.departmentId === member.departmentId)
  : [member];
const canPlaceMember = (member: AtlasMember) => isOrgLeader.value && !memberAppointments(member).some(item => item.role === 'organization_leader');
const canPlaceAtRoot = (member: AtlasMember) => !memberAppointments(member).some(item => item.role === 'department_leader');
function toggleEditing() {
  if (dialog.busy || !canEditStructure.value) return;
  closeDialog();
  editing.value = !editing.value;
  editFeedback.value = '';
}
function openMemberPlacement(list: AtlasMember[]) {
  if (!editing.value || !isOrgLeader.value) return;
  placementMembers.value = list.filter(canPlaceMember);
  const member = placementMembers.value[0];
  if (!member) return;
  openDialog('member-department');
  dialog.memberId = member.id;
  dialog.targetId = member.departmentId || '';
}
function selectPlacementMember() {
  dialog.targetId = placementMember.value?.departmentId || '';
}
const placementChanged = computed(() => dialog.mode !== 'member-department' || (!!placementMember.value && (dialog.targetId || null) !== placementMember.value.departmentId));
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
const treeViewport = ref<HTMLElement>();
/** 树比视口宽时才显示两侧渐隐，提示可横向滚动。 */
const treeOverflows = ref(false);
const treeNodes = computed<AtlasNode[]>(() => {
  const keyword = search.value.trim();
  const buildNode = (department: Department): AtlasNode | undefined => {
    const memberList = deptMembers(department.id);
    const children = childrenOf(department.id).map(buildNode).filter((node): node is AtlasNode => !!node);
    if (keyword && !department.name.includes(keyword) && !memberList.length && !children.length) return;
    return { id: department.id, name: department.name, department, memberList, children,
      expanded: !!keyword || !collapsedIds.value.includes(department.id) };
  };
  const nodes = rootDepartments.value.map(buildNode).filter((node): node is AtlasNode => !!node);
  if (unassignedMembers.value.length) nodes.push({
    id: 'organization-members', name: departments.value.length ? '组织及协作成员' : '组织成员',
    memberList: unassignedMembers.value, children: [], expanded: true,
  });
  return nodes;
});
watch(treeNodes, async () => {
  await nextTick();
  const viewport = treeViewport.value;
  if (!viewport) return;
  treeOverflows.value = viewport.scrollWidth > viewport.clientWidth + 1;
  viewport.scrollLeft = Math.max(0, (viewport.scrollWidth - viewport.clientWidth) / 2);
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
watch(orgId, () => {
  activityDialogOpen.value = false;
  createdActivity.value = undefined;
  editing.value = false;
  editFeedback.value = '';
  dialog.mode = '';
  dialogEl.value?.close();
  void load();
}, { immediate: true });
watch(canEditStructure, allowed => {
  if (!allowed) { editing.value = false; dialog.mode = ''; dialogEl.value?.close(); }
});
watch(() => activeMembershipsInOrg.value.map(item => `${item.id}:${item.role}:${item.departmentId}`).sort().join('|'), () => {
  activityDialogOpen.value = false;
  editing.value = false;
  dialog.mode = '';
  dialogEl.value?.close();
});
onBeforeUnmount(() => dialogEl.value?.close());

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
  if (!editing.value || !canEditStructure.value || dialog.busy) return;
  dialog.mode = mode;
  dialog.error = '';
  dialog.departmentId = department?.id ?? '';
  dialog.parentId = '';
  dialog.targetId = mode === 'move' ? department?.parentId || '' : '';
  dialog.memberId = '';
  dialog.name = mode === 'rename' ? department?.name ?? '' : '';
  dialog.description = mode === 'org-desc' ? detail.value?.organization.description ?? '' : '';
  dialogEl.value?.showModal();
}
function closeDialog() {
  if (dialog.busy) return;
  dialog.mode = '';
  dialogEl.value?.close();
}

/** 移动候选：自身与子树不能成为自己的上级，也可选择直属当前组织。 */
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
    { id: '', name: detail.value?.organization.name ?? '' },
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
  if (dialog.busy || !detail.value || !editing.value || !canEditStructure.value) return;
  dialog.busy = true;
  dialog.error = '';
  try {
    if (dialog.mode === 'member-department') {
      const member = placementMember.value;
      if (!member || !placementChanged.value) return;
      await heritageApi.moveOrganizationMember(orgId.value, member.id, {
        kind: member.profile ? 'archive' : 'membership',
        departmentId: dialog.targetId || null,
        expectedDepartmentId: member.departmentId,
        ...(member.profile ? { expectedVersion: member.profile.version } : {}),
      });
    } else if (dialog.mode === 'org-desc') {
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
      // 改名不移动：显式回传原 parentId，避免被解释成“移为一级部门”。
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
    editFeedback.value = dialog.mode === 'member-department' ? '已调整成员部门。' : '已保存组织结构。';
    dialog.mode = '';
    dialogEl.value?.close();
    await Promise.all([load(), session.loadSession()]);
  } catch (cause) {
    if (cause instanceof HeritageApiError && cause.status === 409) {
      editFeedback.value = '资料已变化，已刷新最新数据，请重新选择后操作。';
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
  `${member.name} · ${memberRole(member)} · ${departmentName(member.departmentId)} · ${archiveLabel(member.profile?.termLabel) || ""}`;
</script>

<template>
  <div class="atlas-page">
    <header class="atlas-heading">
      <div>
        <h1 class="bh-heading">组织图谱</h1>
        <p v-if="detail?.organization.description" class="bh-lead">{{ detail.organization.description }}</p>
      </div>
      <div v-if="canEditStructure && detail" class="atlas-heading-actions">
        <button v-if="canCreateActivity" class="bh-button" :disabled="dialog.busy" @click="activityDialogOpen = true">新建活动</button>
        <button v-if="editing && canEditOrg" class="bh-button" @click="openDialog('org-desc')">编辑组织介绍</button>
        <button class="bh-button" :class="{ 'is-primary': !editing }" :aria-pressed="editing" :disabled="dialog.busy" @click="toggleEditing">{{ editing ? '退出编辑模式' : '进入编辑模式' }}</button>
      </div>
    </header>

    <nav class="org-tabs" aria-label="切换组织">
      <button
        v-for="org in session.state.organizations" :key="org.id"
        :class="{ active: org.id === orgId }" :aria-pressed="org.id === orgId"
        :disabled="dialog.busy" @click="switchOrg(org.id)"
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
      <div v-if="editing" class="edit-mode-banner" role="status"><strong>正在编辑组织架构</strong><span>{{ isOrgLeader ? '修改后立即保存；点击成员可调整所属部门。' : '可维护自己负责的部门，修改后立即保存。' }}</span></div>
      <p v-if="editFeedback" class="bh-toast edit-feedback" role="status">{{ editFeedback }}</p>
      <p v-if="createdActivity" class="bh-toast activity-created" role="status">
        活动「{{ createdActivity.title }}」已创建。
        <RouterLink :to="{ name: 'bluehub-activity', params: { activityId: createdActivity.id } }">查看活动 →</RouterLink>
      </p>
      <div class="atlas-toolbar">
        <label class="atlas-search">
          <span aria-hidden="true">⌕</span>
          <input v-model="search" type="search" aria-label="搜索成员或部门" placeholder="搜索成员或部门">
        </label>
        <label v-if="terms.length" class="term-filter">任期<select v-model="term" aria-label="筛选任期" @change="selectedMember=undefined"><option value="">全部任期</option><!-- 筛选值保留原文以匹配数据，展示文字经过清洗。 -->
<option v-for="value in terms" :key="value" :value="value">{{ archiveLabel(value) }}</option></select></label>
        <div class="graph-legend"><i></i>{{ members.length }} 位成员 · {{ departments.length }} 个部门</div>
      </div>

      <div class="atlas-layout" :class="{ 'has-selection': selectedMember }">
        <section class="graph-frame" aria-label="组织架构树">

          <div ref="treeViewport" class="tree-scroll" :class="{ 'is-overflow': treeOverflows }" tabindex="0" aria-label="组织树形图，可横向滚动">
            <div class="tree-canvas">
              <div class="tree-root">
                <div class="tree-root-heading">
                  <span class="tree-root-mark" aria-hidden="true">组</span>
                  <div><strong>{{ detail.organization.name }}</strong><small>{{ members.length }} 名成员</small></div>
                </div>
                <div v-if="editing && isOrgLeader" class="dept-tools organization-tools">
                  <button :aria-label="'在 ' + detail.organization.name + ' 下新增子部门'" @click="openDialog('add-root')">＋ 新增子部门</button>
                </div>
              </div>
              <p v-if="!treeNodes.length" class="tree-empty">{{ search ? '没有匹配的成员或部门。' : '暂无成员和部门。' }}</p>
              <AtlasTreeBranch v-else :nodes="treeNodes">
                <template #default="{ node }">
                  <section class="department-card">
                    <div class="dept-line">
                      <button v-if="node.children.length" class="tree-caret" :aria-label="node.name + ' 折叠/展开'" @click="toggleCollapse(node.id)">{{ node.expanded ? '−' : '+' }}</button>
                      <span v-else class="department-dot" aria-hidden="true"></span>
                      <strong>{{ node.name }}</strong>
                      <span v-if="node.memberList.length" class="dept-count">{{ node.memberList.length }}</span>
                    </div>
                    <div v-if="editing && node.department && (canEditOrg || canRenameDept(node.department))" class="dept-tools">
                      <button v-if="canAddChild(node.department)" :aria-label="'在 ' + node.name + ' 下新增子部门'" @click="openDialog('add-child', node.department)">＋ 新增子部门</button>
                      <button v-if="canRenameDept(node.department)" :aria-label="'重命名 ' + node.name" @click="openDialog('rename', node.department)">改名</button>
                      <button v-if="canMoveDept()" :aria-label="'移动 ' + node.name" @click="openDialog('move', node.department)">移动</button>
                      <button v-if="canDeleteDept(node.department)" class="is-danger" :aria-label="'删除 ' + node.name" @click="openDialog('delete', node.department)">删除</button>
                      <button v-if="isOrgLeader" :disabled="!node.memberList.some(canPlaceMember)" :aria-label="'调整 ' + node.name + ' 的成员部门'" @click="openMemberPlacement(node.memberList)">调整成员部门</button>
                    </div>
                    <div v-else-if="editing && !node.department && isOrgLeader" class="dept-tools">
                      <button :disabled="!node.memberList.some(canPlaceMember)" @click="openMemberPlacement(node.memberList)">调整成员部门</button>
                    </div>
                    <div v-if="node.memberList.length" class="member-chips" :class="{ 'leadership-chips': node.children.length }">
                      <button v-for="member in node.memberList" :key="member.id"
                        class="member-chip" :class="{ selected: selectedMember?.id === member.id, leader: isLeaderMember(member) }"
                        :title="memberChipTitle(member)" :aria-pressed="selectedMember?.id === member.id"
                        @click="selectedMember = member">
                        <span class="member-avatar" :style="{ background: nameColor(member.name) }">{{ member.name.slice(-2) }}</span>
                        <b>{{ member.name }}</b>
                      </button>
                    </div>
                    <p v-else class="dept-empty">暂无成员</p>
                  </section>
                </template>
              </AtlasTreeBranch>
            </div>
          </div>
        </section>

        <aside v-if="selectedMember" class="graph-inspector" aria-live="polite">
          <template v-if="selectedMember">
            <div class="inspector-avatar" :style="{ background: nameColor(selectedMember.name) }">{{ selectedMember.name.slice(-2) }}</div>
            <h2>{{ selectedMember.name }}</h2>
            <p class="inspector-role">{{ memberRole(selectedMember) }} · {{ departmentName(selectedMember.departmentId) }}</p>
            <dl class="member-meta">
              <div><dt>组织</dt><dd>{{ detail.organization.name }}</dd></div>
              <div v-if="selectedMember.profile?.termLabel"><dt>任期</dt><dd>{{ archiveLabel(selectedMember.profile.termLabel) }}</dd></div>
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
            <button v-if="editing && canPlaceMember(selectedMember)" class="bh-button inspector-cta" @click="openMemberPlacement([selectedMember])">调整所属部门</button>
            <p v-if="editing && isOrgLeader && !canPlaceMember(selectedMember)" class="inspector-note">组织负责人保留在组织级。</p>
            <ArchiveAccountBinding v-if="selectedMember.profile" :person="selectedMember.profile" @bound="profileBound" />
            <p v-if="!selectedMember.canViewTimeline" class="inspector-note">普通成员仅能浏览组织共享的资料；负责人与教师可以查看这位成员的完整时间轴。</p>
          </template>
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

      </section>
    </template>

    <CreateActivityDialog v-if="activityDialogOpen && canCreateActivity && detail"
      :organization="detail.organization" :departments="activityDepartments" :allow-organization="isOrgLeader"
      @close="activityDialogOpen = false" @created="activityCreated" />

    <dialog ref="dialogEl" class="structure-dialog" aria-modal="true" aria-labelledby="structure-dialog-title" @cancel.prevent="closeDialog">
      <form v-if="dialog.mode" class="dialog-form" @submit.prevent="submitDialog">
        <h2 id="structure-dialog-title">{{ { 'member-department': '调整成员部门', 'org-desc': '编辑组织介绍', 'add-root': '新增子部门', 'add-child': '新增子部门', rename: '部门改名', move: '移动部门', delete: '删除部门' }[dialog.mode] }}</h2>
        <template v-if="dialog.mode === 'member-department'">
          <label class="bh-field">成员
            <select v-model="dialog.memberId" class="bh-input" aria-label="选择成员" @change="selectPlacementMember">
              <option v-for="member in placementMembers" :key="member.id" :value="member.id">{{ member.name }} · {{ memberRole(member) }}</option>
            </select>
          </label>
          <label class="bh-field">所属部门
            <select v-model="dialog.targetId" class="bh-input" aria-label="目标部门">
              <option value="" :disabled="placementMember && !canPlaceAtRoot(placementMember)">组织级（不归属部门）</option>
              <option v-for="department in departments" :key="department.id" :value="department.id">{{ department.name }}</option>
            </select>
          </label>
          <p class="dialog-hint">调整后保留原有足迹和评价，成员身份不变。</p>
        </template>
        <label v-if="dialog.mode === 'org-desc'" class="bh-field">
          组织介绍
          <textarea v-model="dialog.description" required maxlength="2000" rows="5" placeholder="用几句话介绍这个组织的定位与传统。"></textarea>
        </label>
        <label v-if="dialog.mode === 'add-root' || dialog.mode === 'add-child' || dialog.mode === 'rename'" class="bh-field">
          部门名称
          <input v-model="dialog.name" required maxlength="200" class="bh-input" placeholder="例如：技术部">
        </label>
        <p v-if="dialog.mode === 'add-root'" class="dialog-hint">将在「{{ detail?.organization.name }}」下创建子部门。</p>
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
          <button type="submit" class="bh-button is-primary" :disabled="dialog.busy || !placementChanged || (dialog.mode === 'move' && !moveCandidates.length)">
            {{ dialog.busy ? '保存中…' : dialog.mode === 'delete' ? '确认删除' : '保存' }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.term-filter{font-size:12px;color:var(--bh-muted);display:flex;align-items:center;gap:8px}.term-filter select{font:inherit;color:var(--bh-ink);padding:7px;border:1px solid var(--bh-line);border-radius:7px;background:white}

.activity-created a{margin-left:8px;text-decoration:underline;text-underline-offset:3px}
.atlas-heading-actions{display:flex;gap:10px;flex-wrap:wrap}.edit-mode-banner{display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:18px;padding:12px 16px;border:1px solid #c4d7fa;border-radius:10px;background:#edf4ff;font-size:13px;color:var(--bh-blue)}.edit-mode-banner span{color:var(--bh-muted);font-size:12px}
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
.atlas-layout{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;align-items:start}
.atlas-layout.has-selection{grid-template-columns:minmax(0,1fr) 270px}
.graph-frame{min-width:0;border:1px solid #dbe5f2;border-radius:16px;background:#f6f9fd;overflow:hidden}
.tree-scroll{padding:22px 16px;overflow:auto;max-height:78vh;scrollbar-width:auto;scrollbar-color:#bdcde3 #f0f4fa}
.tree-scroll.is-overflow{-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 22px,#000 calc(100% - 22px),transparent 100%);mask-image:linear-gradient(90deg,transparent 0,#000 22px,#000 calc(100% - 22px),transparent 100%)}
.tree-scroll:focus-visible{outline:3px solid #7ca4ed;outline-offset:-3px}
.tree-canvas{width:max-content;min-width:100%;display:flex;flex-direction:column;align-items:center}
.tree-root{display:flex;flex-direction:column;align-items:stretch;gap:8px;background:#fff;border:1.5px solid #9fbce8;border-radius:10px;padding:10px 16px;box-shadow:0 4px 14px #3157810b;min-width:180px;box-sizing:border-box}
.tree-root-heading{display:flex;align-items:center;gap:10px}
.tree-root-mark{background:var(--bh-blue);color:#fff;border-radius:8px;width:32px;height:32px;display:grid;place-items:center;font-size:15px;font-weight:700}
.tree-root strong{font-size:15px;display:block}
.tree-root small{display:block;font-size:11px;color:#65758c;margin-top:2px}
.department-card{border:1px solid #d7e2ef;border-top:3px solid var(--branch-accent);border-radius:10px;background:#fff;overflow:hidden;box-shadow:0 3px 10px #253d6410}
.dept-line{display:flex;align-items:center;gap:8px;padding:9px 11px;background:var(--branch-tint);font-size:13px;min-height:20px}
.dept-line strong{flex:1}
.tree-caret{width:20px;height:20px;flex-shrink:0;border:1px solid #b7c9e2;background:#fff;color:var(--branch-accent);cursor:pointer;font-size:14px;border-radius:5px;line-height:1}
.department-dot{width:8px;height:8px;border-radius:50%;background:var(--branch-accent);flex-shrink:0}
.dept-count{font-size:11px;color:var(--branch-accent);border-radius:12px;background:#fff;padding:1px 6px}
.dept-tools{display:flex;gap:5px;flex-wrap:wrap;padding:6px}
.dept-tools button{border:1px solid var(--bh-line);background:#fff;border-radius:5px;padding:2px 5px;font-size:10px;color:var(--bh-muted);cursor:pointer}
.dept-tools button:hover{color:var(--bh-blue);border-color:#a8bcd6}
.dept-tools button.is-danger:hover{color:#9e3a30;border-color:#e0b3aa}
.member-chips{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;padding:7px}
.member-chips.leadership-chips{display:flex;flex-direction:row;flex-wrap:wrap;justify-content:center;max-width:520px}
.member-chip{display:flex;align-items:center;gap:6px;border:1px solid #e2e9f3;background:#fff;border-radius:7px;padding:5px 8px;text-align:left;color:var(--bh-ink);cursor:pointer;min-width:0;box-sizing:border-box;overflow:hidden}
.member-chip b{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.member-chip.leader{border-color:#c8d9f2;background:#f7faff}
.member-chip.leader b{color:var(--branch-accent)}
.member-avatar{width:18px;height:18px;border-radius:5px;display:grid;place-items:center;color:#fff;font-size:9px;flex-shrink:0}
.member-chip:hover{background:#f7faff;border-color:#a2bde7}
.member-chip.selected{border-color:var(--bh-blue);box-shadow:0 0 0 2px #2864df16;background:#f4f8ff}
.dept-empty{margin:0;padding:11px;font-size:11px;color:#8b9cb3;text-align:center;border-top:1px dashed #e4ebf5}
.organization-tools{padding:6px 0 0;border-top:1px solid #e4ebf5}
.tree-empty{color:var(--bh-muted);font-size:14px;padding:20px}
.graph-inspector{border:1px solid var(--bh-line);background:#fff;border-radius:16px;padding:24px 20px;position:sticky;top:20px}
.inspector-avatar{width:74px;height:74px;display:grid;place-items:center;color:#fff;border-radius:20px;font-size:23px;margin:8px 0 18px}
.graph-inspector h2{font-size:26px;margin:0 0 7px}
.inspector-role{font-size:12px;color:var(--bh-muted);margin-bottom:16px}
.member-meta{display:grid;gap:12px;margin:0 0 23px;padding:18px 0;border-block:1px solid #eef2f6}
.member-meta div{display:flex;font-size:11px;gap:16px;justify-content:space-between}
.member-meta dt{color:var(--bh-muted);flex-shrink:0}
.member-meta dd{margin:0;text-align:right;line-height:1.6}
.inspector-note{font-size:12px;color:var(--bh-muted);line-height:1.9}
.inspector-cta{width:100%;justify-content:space-between;font-size:12px}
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
.structure-dialog{position:fixed;inset:0;margin:auto;width:min(500px,calc(100vw - 32px));max-width:calc(100vw - 32px);max-height:calc(100dvh - 32px);overflow-y:auto;padding:24px;box-sizing:border-box}.dialog-form{display:grid;gap:14px;min-width:0;width:100%;padding:0}.structure-dialog select{max-width:100%}:global(body:has(.structure-dialog[open])){overflow:hidden}
.dialog-form h2{font-size:18px;margin:0}
.dialog-hint{font-size:12px;color:var(--bh-muted);line-height:1.8}
.dialog-hint.is-danger{color:#9e3a30}
.dialog-actions{display:flex;justify-content:end;gap:10px;margin-top:4px}
button:focus-visible,a:focus-visible{outline:3px solid #2864df77;outline-offset:3px}
@media(max-width:1100px){.atlas-layout.has-selection{grid-template-columns:minmax(0,1fr) 240px}.graph-inspector{padding:20px 16px}}
@media(max-width:760px){.atlas-heading{align-items:start;flex-direction:column;gap:16px}.atlas-toolbar{flex-wrap:wrap;gap:10px}.atlas-search{max-width:none;min-width:180px}.atlas-layout.has-selection{grid-template-columns:minmax(0,1fr)}.graph-inspector{position:static;min-height:0}.tree-scroll{padding:20px 16px;max-height:none}.tree-canvas{width:100%;display:block}.tree-root{width:fit-content;margin-left:0}.member-chips,.member-chips.leadership-chips{display:grid;grid-template-columns:1fr}.leadership-chips .member-chip{width:auto}.inbox-list li{align-items:start}.inbox-actions{width:100%}.inbox-actions .bh-button{flex:1}}
@media(prefers-reduced-motion:reduce){.member-chip{transition:none}}
</style>
