<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { HeritageApiError, heritageApi, formatDate, nameColor } from './api';
import { useHeritageSession } from './store';
import { ROLE_LABEL } from './types';
import CreateActivityDialog from './CreateActivityDialog.vue';
import AtlasTreeBranch from './AtlasTreeBranch.vue';
import { archiveLabel } from './archive-display';
import { departmentPath, isWithinDepartment, departmentLeaderLabel } from './department-path';
import type { AtlasMember, AtlasNode } from './atlas-tree';
import type { Activity, Application, ArchivedPerson, Department, OrganizationDetail } from './types';

const session = useHeritageSession();
const route = useRoute();
const router = useRouter();
const orgId = computed(() => typeof route.params.orgId === 'string' && route.params.orgId
  || session.state.currentOrganizationId || session.state.memberships.find(item => !item.endedAt)?.organizationId || session.state.organizations[0]?.id || '');
const detail = ref<OrganizationDetail>();
const departments = computed(() => detail.value?.departments ?? []);
const scopeId = computed(() => typeof route.query.department === 'string' ? route.query.department : '');
const currentDepartment = computed(() => departments.value.find(item => item.id === scopeId.value));
const invalidDepartment = computed(() => !!scopeId.value && !currentDepartment.value);
const scopeName = computed(() => currentDepartment.value?.name ?? detail.value?.organization.name ?? '');
const breadcrumbs = computed(() => {
  const path: Department[] = [];
  const visited = new Set<string>();
  let current = currentDepartment.value;
  while (current && !visited.has(current.id)) {
    visited.add(current.id); path.unshift(current);
    current = departments.value.find(item => item.id === current?.parentId);
  }
  return path;
});
const view = computed(() => route.query.view === 'activities' ? 'activities' : 'organization');
const academicYear = ref(typeof route.query.academicYear === 'string' ? route.query.academicYear : '');
const currentYear = new Date().getFullYear() - (new Date().getMonth() < 8 ? 1 : 0);
const years = computed(() => {
  const starts = (detail.value?.members ?? []).map(item => Number(item.startedAt.slice(0, 4))).filter(Number.isFinite);
  const firstYear = Math.min(currentYear - 8, ...starts);
  return Array.from({ length: Math.min(100, currentYear - firstYear + 1) }, (_, i) => currentYear - i);
});
const yearLabel = (year: number) => `${year}—${year + 1} 学年`;
const loading = ref(false);
const error = ref('');
const errorStatus = ref(0);
const search = ref('');
const archivedPeople = ref<ArchivedPerson[]>([]);
const archiveError = ref('');
const selectedMember = ref<AtlasMember>();
const term = ref('');
const terms = computed(() => [...new Set(archivedPeople.value.map(item => item.termLabel).filter((x): x is string => !!x))].sort().reverse());
function memberRole(member: AtlasMember) {
  if (member.profile) return archiveLabel(member.profile.roleTitle || member.profile.contextLabel || '成员');
  return member.role === 'department_leader' ? departmentLeaderLabel(departments.value, member.departmentId) : ROLE_LABEL[member.role];
}
const isLeaderMember = (member: AtlasMember) => member.role === 'organization_leader' || member.role === 'department_leader'
  || (!!member.profile && /主席|负责人|部长|队长/.test(memberRole(member)));
const members = computed<AtlasMember[]>(() => {
  // Archives without dated appointments cannot be included in a dated roster snapshot.
  const profiles = academicYear.value ? [] : archivedPeople.value.filter(item => !term.value || item.termLabel === term.value);
  const live = term.value ? [] : (detail.value?.members ?? []);
  return [...live, ...profiles.map(profile => ({
    id: profile.id, userId: profile.linkedUserId || '', name: profile.name, displayName: profile.name, organizationId: profile.organizationId,
    departmentId: profile.departmentId, role: 'member' as const, startedAt: '', endedAt: null,
    canViewTimeline: profile.canViewTimeline === true, profile,
  }))].sort((a, b) => Number(isLeaderMember(b)) - Number(isLeaderMember(a)) || a.name.localeCompare(b.name, 'zh-CN'));
});
const departmentName = (id: string | null) => id ? departments.value.find(item => item.id === id)?.name ?? '原部门已删除' : '组织直属';
const matches = (member: AtlasMember) => !search.value.trim() || `${member.name} ${memberRole(member)} ${member.profile?.termLabel || ''}`.includes(search.value.trim());
const directMembers = computed(() => members.value.filter(item => {
  if (scopeId.value) return item.departmentId === scopeId.value;
  return !item.departmentId || !departments.value.some(department => department.id === item.departmentId);
}).filter(matches));
const leaders = computed(() => directMembers.value.filter(isLeaderMember));
const ordinaryMembers = computed(() => directMembers.value.filter(item => !isLeaderMember(item)));
const treeNodes = computed<AtlasNode[]>(() => departments.value.filter(item => (item.parentId || '') === scopeId.value)
  .filter(item => !search.value.trim() || item.name.includes(search.value.trim()))
  .map(department => ({ id: department.id, name: department.name, department,
    memberList: members.value.filter(member => member.departmentId === department.id),
    childCount: departments.value.filter(item => item.parentId === department.id).length })));

const activeMemberships = computed(() => session.state.memberships.filter(item => item.organizationId === orgId.value && !item.endedAt));
const isOrgLeader = computed(() => activeMemberships.value.some(item => item.role === 'organization_leader'));
const canManageScope = (id: string | null) => isOrgLeader.value || (!!id && activeMemberships.value.some(item => item.role === 'department_leader' && !!item.departmentId && isWithinDepartment(departments.value, item.departmentId, id)));
const canEditStructure = computed(() => !academicYear.value && (isOrgLeader.value || activeMemberships.value.some(item => item.role === 'department_leader')));
const canManageMember = (member: AtlasMember) => canEditStructure.value && canManageScope(member.departmentId) && member.canManage !== false;
const canPlaceMember = (member: AtlasMember) => canManageMember(member) && member.role !== 'organization_leader';
const canPlaceAtRoot = (member: AtlasMember) => isOrgLeader.value && member.role !== 'department_leader';
const manageableDepartments = computed(() => departments.value.filter(item => canManageScope(item.id)));
const activityDepartments = computed(() => manageableDepartments.value.filter(item => !scopeId.value || isWithinDepartment(departments.value, scopeId.value, item.id)));
const canCreateActivity = computed(() => !academicYear.value && !invalidDepartment.value && (isOrgLeader.value || activityDepartments.value.length > 0));
const activities = ref<Activity[]>([]);
const activityError = ref('');
const visibleActivities = computed(() => activities.value.filter(item => !scopeId.value || (!!item.departmentId && isWithinDepartment(departments.value, scopeId.value, item.departmentId)))
  .filter(item => !academicYear.value || (item.date >= `${academicYear.value}-09-01` && item.date < `${Number(academicYear.value) + 1}-09-01`))
  .filter(item => !search.value.trim() || item.title.includes(search.value.trim()))
  .sort((a, b) => b.date.localeCompare(a.date)));
const activityDialogOpen = ref(false);
const createdActivity = ref<Activity>();
function activityCreated(activity: Activity) {
  activityDialogOpen.value = false;
  if (activity.organizationId === orgId.value) {
    createdActivity.value = activity;
    activities.value = [activity, ...activities.value.filter(item => item.id !== activity.id)];
  }
}

const editing = ref(false);
const editFeedback = ref('');
const applications = ref<Application[]>([]);
const inboxError = ref('');
const inboxMessage = ref('');
const decisionBusy = ref('');
const canSeeInbox = computed(() => !academicYear.value && (isOrgLeader.value || session.state.isTeacher || applications.value.length > 0));
interface DialogState {
  mode: '' | 'member-department' | 'remove-member' | 'org-desc' | 'add-root' | 'add-child' | 'rename' | 'move' | 'delete';
  departmentId: string; name: string; description: string; targetId: string; memberId: string; busy: boolean; error: string;
}
const dialog = reactive<DialogState>({ mode: '', departmentId: '', name: '', description: '', targetId: '', memberId: '', busy: false, error: '' });
const dialogEl = ref<HTMLDialogElement>();
const placementMembers = ref<AtlasMember[]>([]);
const placementMember = computed(() => placementMembers.value.find(item => item.id === dialog.memberId));
const placementChanged = computed(() => dialog.mode !== 'member-department' || (!!placementMember.value && (dialog.targetId || null) !== placementMember.value.departmentId));
const dialogTitle = computed(() => ({ 'member-department': '调整成员部门', 'remove-member': '确认移除此任职', 'org-desc': '编辑组织介绍', 'add-root': '新增子部门', 'add-child': '新增子部门', rename: '部门改名', move: '移动部门', delete: '删除部门' }[dialog.mode || 'rename']));
const moveCandidates = computed(() => departments.value.filter(item => canManageScope(item.id) && !isWithinDepartment(departments.value, dialog.departmentId, item.id)));
const deleteSummary = computed(() => {
  const department = departments.value.find(item => item.id === dialog.departmentId);
  return department ? `「${department.name}」有 ${departments.value.filter(item => item.parentId === department.id).length} 个子部门、${members.value.filter(item => item.departmentId === department.id).length} 位直属成员。有子部门、任职、申请、活动或历史记录的部门无法删除。` : '';
});
function closeDialog() { if (!dialog.busy) { dialog.mode = ''; dialogEl.value?.close(); } }
function toggleEditing() { if (!dialog.busy && canEditStructure.value) { closeDialog(); editing.value = !editing.value; } }
function openDialog(mode: DialogState['mode'], department?: Department) {
  if (!editing.value || !canEditStructure.value || dialog.busy) return;
  Object.assign(dialog, { mode, departmentId: department?.id ?? '', name: mode === 'rename' ? department?.name ?? '' : '',
    description: mode === 'org-desc' ? detail.value?.organization.description ?? '' : '', targetId: mode === 'move' ? department?.parentId ?? '' : '', memberId: '', error: '' });
  dialogEl.value?.showModal();
}
function openMemberPlacement(member: AtlasMember) {
  if (!canPlaceMember(member)) return;
  placementMembers.value = [member];
  openDialog('member-department');
  dialog.memberId = member.id;
  dialog.targetId = member.departmentId || '';
}
function openMemberRemoval(member: AtlasMember) {
  if (!canManageMember(member)) return;
  placementMembers.value = [member];
  openDialog('remove-member');
  dialog.memberId = member.id;
}
function departmentLocation(id: string) { return departmentPath(departments.value, id); }
function enterDepartment(id: string) {
  if (dialog.busy) return;
  void router.push({ name: 'bluehub-atlas', params: { orgId: orgId.value }, query: { ...route.query, department: id || undefined } });
}
function switchView(next: string) { void router.replace({ query: { ...route.query, view: next === 'activities' ? next : undefined } }); }
function switchOrg(id: string) { if (!dialog.busy && id !== orgId.value) void router.replace({ name: 'bluehub-atlas', params: { orgId: id }, query: academicYear.value ? { academicYear: academicYear.value } : {} }); }
function changeYear() { void router.replace({ query: { ...route.query, academicYear: academicYear.value || undefined } }); }
async function loadApplications() {
  // 与 load() 共用版本号并核对当前组织：切换身份或组织后，迟到的待审列表不得写回视图。
  const version = requestVersion;
  const org = orgId.value;
  try {
    const result = await heritageApi.listApplications(org);
    if (version === requestVersion && org === orgId.value) applications.value = result;
  } catch {
    if (version === requestVersion && org === orgId.value) applications.value = [];
  }
}
let requestVersion = 0;
async function load() {
  const id = orgId.value;
  if (!id) return;
  const version = ++requestVersion;
  loading.value = true; error.value = ''; errorStatus.value = 0; archiveError.value = ''; activityError.value = '';
  detail.value = undefined; archivedPeople.value = []; activities.value = []; selectedMember.value = undefined; applications.value = [];
  try {
    const result = await heritageApi.getOrganization(id, academicYear.value ? Number(academicYear.value) : undefined);
    if (version !== requestVersion) return;
    detail.value = result;
    const [people, events] = await Promise.allSettled([heritageApi.archivedPeople(id), heritageApi.listActivities(id)]);
    if (version !== requestVersion) return;
    if (people.status === 'fulfilled') archivedPeople.value = people.value;
    else archiveError.value = '历史档案暂时无法载入，可重试。';
    if (events.status === 'fulfilled') activities.value = events.value;
    else activityError.value = '活动暂时无法载入，请重试。';
    if (!academicYear.value) void loadApplications();
  } catch (cause) {
    if (version !== requestVersion) return;
    errorStatus.value = cause instanceof HeritageApiError ? cause.status : 0;
    error.value = cause instanceof Error ? cause.message : '组织图谱载入失败。';
  } finally { if (version === requestVersion) loading.value = false; }
}
const accessContext = computed(() => `${session.state.user.id}:${session.state.isTeacher}:${session.state.isPlatformAdmin}:` + activeMemberships.value.map(item => `${item.id}:${item.role}:${item.departmentId}`).sort().join('|'));
watch([orgId, academicYear, () => session.state.loaded, accessContext], () => {
  editing.value = false; term.value = ''; activityDialogOpen.value = false; createdActivity.value = undefined; closeDialog(); if (session.state.loaded) void load();
}, { immediate: true });
watch(() => route.query.academicYear, value => { academicYear.value = typeof value === 'string' ? value : ''; });
watch(scopeId, () => { selectedMember.value = undefined; search.value = ''; activityDialogOpen.value = false; closeDialog(); });
onBeforeUnmount(() => { requestVersion++; dialogEl.value?.close(); });
async function decide(application: Application, decision: 'approved' | 'rejected') {
  if (decisionBusy.value) return;
  decisionBusy.value = application.id; inboxError.value = ''; inboxMessage.value = '';
  try {
    await heritageApi.decideApplication(application.id, { decision, expectedVersion: application.version });
    inboxMessage.value = decision === 'approved' ? `已通过 ${application.applicantName || application.name || '申请人'} 的申请。` : '已驳回该申请。';
    await Promise.all([load(), session.loadSession()]);
  } catch (cause) {
    inboxError.value = cause instanceof Error ? cause.message : '审批失败，请重试。';
    if (cause instanceof HeritageApiError && cause.status === 409) await loadApplications();
  } finally { decisionBusy.value = ''; }
}
async function submitDialog() {
  if (dialog.busy || !detail.value || !editing.value || !canEditStructure.value) return;
  dialog.busy = true; dialog.error = '';
  try {
    const mode = dialog.mode;
    if (mode === 'member-department' || mode === 'remove-member') {
      const member = placementMember.value;
      if (!member || !canManageMember(member)) throw new Error('你已无权管理此任职，请刷新后重试。');
      const body = { kind: member.profile ? 'archive' as const : 'membership' as const, expectedDepartmentId: member.departmentId,
        ...(member.profile?.version !== undefined ? { expectedVersion: member.profile.version } : {}) };
      if (mode === 'remove-member') await heritageApi.removeOrganizationMember(orgId.value, member.id, body);
      else {
        if (!canPlaceMember(member) || !placementChanged.value || (dialog.targetId ? !canManageScope(dialog.targetId) : !canPlaceAtRoot(member))) throw new Error('请选择你有权管理的目标部门。');
        await heritageApi.moveOrganizationMember(orgId.value, member.id, { ...body, departmentId: dialog.targetId || null });
      }
    } else if (mode === 'org-desc') {
      await heritageApi.updateOrganization(orgId.value, { name: detail.value.organization.name, description: dialog.description.trim(), expectedVersion: detail.value.organization.version });
    } else if (mode === 'add-root' || mode === 'add-child') {
      await heritageApi.createDepartment({ organizationId: orgId.value, parentId: mode === 'add-child' ? dialog.departmentId : null, name: dialog.name.trim() });
    } else {
      const department = departments.value.find(item => item.id === dialog.departmentId);
      if (!department || !canManageScope(department.id)) throw new Error('你已无权管理此部门，请刷新后重试。');
      if (mode === 'rename') await heritageApi.updateDepartment(department.id, { name: dialog.name.trim(), parentId: department.parentId, expectedVersion: department.version });
      if (mode === 'move') await heritageApi.updateDepartment(department.id, { parentId: dialog.targetId || null, expectedVersion: department.version });
      if (mode === 'delete') await heritageApi.deleteDepartment(department.id, department.version);
    }
    editFeedback.value = mode === 'remove-member' ? '已移除此任职，历史记录与其他任职已保留。' : mode === 'member-department' ? '已调整成员部门。' : '已保存组织结构。';
    dialog.mode = ''; dialogEl.value?.close();
    await Promise.all([load(), session.loadSession()]);
  } catch (cause) {
    if (cause instanceof HeritageApiError && [403, 409].includes(cause.status)) {
      editFeedback.value = '任职或权限已变化，已刷新最新数据，请重新选择后操作。';
      dialog.mode = ''; dialogEl.value?.close(); await Promise.all([load(), session.loadSession()]);
    } else dialog.error = cause instanceof Error ? cause.message : '操作失败，请重试。';
  } finally { dialog.busy = false; }
}
</script>

<template>
  <div class="atlas-page">
    <header class="atlas-heading">
      <div><h1 class="bh-heading">组织图谱</h1><p v-if="detail?.organization.description" class="bh-lead">{{ detail.organization.description }}</p></div>
      <div v-if="detail" class="atlas-heading-actions">
        <button v-if="canCreateActivity" class="bh-button" @click="activityDialogOpen = true">新建活动</button>
        <button v-if="editing && isOrgLeader" class="bh-button" @click="openDialog('org-desc')">编辑组织介绍</button>
        <button v-if="canEditStructure" class="bh-button" :class="{ 'is-primary': !editing }" :aria-pressed="editing" :disabled="dialog.busy" @click="toggleEditing">{{ editing ? '退出编辑模式' : '进入编辑模式' }}</button>
      </div>
    </header>
    <nav class="org-tabs" aria-label="切换组织"><button v-for="org in session.state.organizations" :key="org.id" :class="{ active: org.id === orgId }" :aria-pressed="org.id === orgId" :disabled="dialog.busy" @click="switchOrg(org.id)">{{ org.name }}</button></nav>
    <div class="atlas-toolbar">
      <div class="view-switch" aria-label="查看内容"><button :aria-pressed="view === 'organization'" @click="switchView('organization')">组织架构</button><button :aria-pressed="view === 'activities'" @click="switchView('activities')">活动总览</button></div>
      <label class="term-filter">学年<select v-model="academicYear" aria-label="筛选学年" :disabled="dialog.busy" @change="changeYear"><option value="">当前任职</option><option v-for="year in years" :key="year" :value="String(year)">{{ yearLabel(year) }}</option></select></label>
    </div>
    <div v-if="loading" class="bh-empty" role="status"><h2>正在载入组织…</h2></div>
    <section v-else-if="error" class="bh-empty"><h2>{{ errorStatus === 403 ? '这份图谱暂不对你开放' : '图谱暂时无法载入' }}</h2><p>{{ error }}</p><RouterLink v-if="errorStatus === 403" class="bh-button is-primary" :to="{name:'bluehub-join'}">申请加入组织</RouterLink><button v-else class="bh-button" @click="load">重试</button></section>
    <template v-else-if="detail">
      <nav class="scope-breadcrumbs" aria-label="组织层级路径">
        <RouterLink v-if="scopeId" :to="{name:'bluehub-atlas',params:{orgId},query:{...route.query,department:undefined}}">{{ detail.organization.name }}</RouterLink><span v-else aria-current="page">{{ detail.organization.name }}</span>
        <template v-for="(department, index) in breadcrumbs" :key="department.id"><span aria-hidden="true">/</span><RouterLink v-if="index < breadcrumbs.length - 1" :to="{name:'bluehub-atlas',params:{orgId},query:{...route.query,department:department.id}}">{{ department.name }}</RouterLink><span v-else aria-current="page">{{ department.name }}</span></template>
      </nav>
      <p v-if="editing" class="edit-mode-banner" role="status">正在编辑组织架构 · {{ isOrgLeader ? '可管理整个组织。' : '可管理自己负责的部门及其下级部门。' }}</p>
      <p v-if="academicYear" class="snapshot-note">{{ yearLabel(Number(academicYear)) }}任职快照。历史档案仍可从当前任职视图按任期查看。</p>
      <p v-if="editFeedback" class="bh-toast" role="status">{{ editFeedback }}</p>
      <p v-if="createdActivity" class="bh-toast" role="status">活动「{{ createdActivity.title }}」已创建。<RouterLink :to="{name:'bluehub-activity',params:{activityId:createdActivity.id}}">查看活动 →</RouterLink></p>
      <section v-if="invalidDepartment" class="bh-empty"><h2>此部门已不存在</h2><button class="bh-button" @click="enterDepartment('')">返回组织</button></section>
      <template v-else>
        <div class="atlas-toolbar"><label class="atlas-search"><span aria-hidden="true">⌕</span><input v-model="search" type="search" :aria-label="view === 'activities' ? '搜索本分支活动' : '搜索直属成员或部门'" :placeholder="view === 'activities' ? '搜索本分支活动' : '搜索直属成员或部门'"></label><label v-if="view === 'organization' && !academicYear && terms.length" class="term-filter">档案任期<select v-model="term" aria-label="筛选任期" @change="selectedMember=undefined"><option value="">当前成员及全部档案</option><option v-for="value in terms" :key="value" :value="value">{{ archiveLabel(value) }}</option></select></label></div>
        <div v-if="view === 'organization'" class="atlas-layout" :class="{'has-selection':selectedMember}">
          <section class="scope-panel" aria-label="当前组织架构">
            <header class="scope-heading"><div><p class="scope-eyebrow">{{ scopeId ? '部门' : '组织' }}</p><h2>{{ scopeName }}</h2><p>{{ directMembers.length }} 位直属成员 · {{ treeNodes.length }} 个直属子部门</p></div><div v-if="editing" class="dept-tools"><button v-if="!scopeId && isOrgLeader" class="bh-button" :aria-label="'在 ' + scopeName + ' 下新增子部门'" @click="openDialog('add-root')">＋ 新增子部门</button><template v-if="currentDepartment && canManageScope(currentDepartment.id)"><button :aria-label="'在 ' + scopeName + ' 下新增子部门'" @click="openDialog('add-child',currentDepartment)">＋ 新增子部门</button><button :aria-label="'重命名 ' + scopeName" @click="openDialog('rename',currentDepartment)">改名</button><button :aria-label="'移动 ' + scopeName" @click="openDialog('move',currentDepartment)">移动</button><button class="is-danger" :aria-label="'删除 ' + scopeName" @click="openDialog('delete',currentDepartment)">删除</button></template></div></header>
            <section class="scope-section" aria-label="当前范围负责人"><h3>负责人 <span>{{ leaders.length }}</span></h3><div v-if="leaders.length" class="member-grid"><button v-for="member in leaders" :key="member.id" class="member-chip leader-card" :data-member-id="member.id" :class="{selected:selectedMember?.id===member.id}" :aria-pressed="selectedMember?.id===member.id" @click="selectedMember=member"><span class="member-avatar" :style="{background:nameColor(member.name)}">{{ member.name.slice(-2) }}</span><span><b>{{ member.name }}</b><small>{{ memberRole(member) }}</small></span><span class="leader-badge">负责人</span></button></div><p v-else class="scope-empty">暂无负责人</p></section>
            <section class="scope-section" aria-label="直属成员"><h3>{{ scopeId ? '直属成员' : '组织直属成员' }} <span>{{ ordinaryMembers.length }}</span></h3><div v-if="ordinaryMembers.length" class="member-grid"><button v-for="member in ordinaryMembers" :key="member.id" :data-member-id="member.id" class="member-chip" :class="{selected:selectedMember?.id===member.id}" :aria-pressed="selectedMember?.id===member.id" @click="selectedMember=member"><span class="member-avatar" :style="{background:nameColor(member.name)}">{{ member.name.slice(-2) }}</span><span><b>{{ member.name }}</b><small>{{ memberRole(member) }}<template v-if="member.profile?.termLabel"> · {{ archiveLabel(member.profile.termLabel) }}</template></small></span></button></div><p v-else class="scope-empty">暂无直属成员</p></section>
            <section class="scope-section" aria-label="下一级部门"><h3>直属子部门 <span>{{ treeNodes.length }}</span></h3><AtlasTreeBranch v-if="treeNodes.length" :nodes="treeNodes"><template #default="{node}"><article class="department-card"><button class="department-entry" :aria-label="'进入 ' + node.name" @click="enterDepartment(node.id)"><span class="department-mark" aria-hidden="true">部</span><span><strong>{{ node.name }}</strong><small>{{ node.memberList.length }} 位直属成员 · {{ node.childCount }} 个子部门</small></span><span aria-hidden="true">→</span></button><div v-if="editing && canManageScope(node.id)" class="dept-tools"><button :aria-label="'在 ' + node.name + ' 下新增子部门'" @click="openDialog('add-child',node.department)">＋ 新增子部门</button><button :aria-label="'重命名 ' + node.name" @click="openDialog('rename',node.department)">改名</button><button :aria-label="'移动 ' + node.name" @click="openDialog('move',node.department)">移动</button><button class="is-danger" :aria-label="'删除 ' + node.name" @click="openDialog('delete',node.department)">删除</button></div></article></template></AtlasTreeBranch><p v-else class="scope-empty">{{ search ? '没有匹配的直属子部门。' : '暂无下一级部门。' }}</p></section>
          </section>
          <aside v-if="selectedMember" class="graph-inspector" aria-label="成员详情" aria-live="polite"><button class="inspector-close" aria-label="关闭成员详情" @click="selectedMember=undefined">×</button><div class="inspector-avatar" :style="{background:nameColor(selectedMember.name)}">{{ selectedMember.name.slice(-2) }}</div><h2>{{ selectedMember.name }}</h2><p class="inspector-role">{{ memberRole(selectedMember) }} · {{ departmentName(selectedMember.departmentId) }}</p><dl class="member-meta"><div><dt>组织</dt><dd>{{ detail.organization.name }}</dd></div><div v-if="selectedMember.profile?.termLabel"><dt>任期</dt><dd>{{ archiveLabel(selectedMember.profile.termLabel) }}</dd></div><div v-if="selectedMember.startedAt"><dt>加入时间</dt><dd>{{ formatDate(selectedMember.startedAt) }}</dd></div><div v-if="selectedMember.endedAt"><dt>结束时间</dt><dd>{{ formatDate(selectedMember.endedAt) }}</dd></div><div v-if="selectedMember.profile"><dt>工作记录</dt><dd>{{ selectedMember.profile.recordCount || 0 }} 条</dd></div></dl><RouterLink v-if="selectedMember.canViewTimeline" class="bh-button is-primary inspector-cta" :to="selectedMember.profile ? {name:'bluehub-archive-person',params:{personId:selectedMember.profile.id}} : {name:'bluehub-person',params:{userId:selectedMember.userId},query:{org:orgId,membership:selectedMember.id}}">查看个人足迹 →</RouterLink><button v-if="editing && canPlaceMember(selectedMember)" class="bh-button inspector-cta" @click="openMemberPlacement(selectedMember)">调整所属部门</button><button v-if="editing && canManageMember(selectedMember)" class="bh-button inspector-cta is-danger" @click="openMemberRemoval(selectedMember)">移除此任职</button><p v-if="!selectedMember.canViewTimeline" class="inspector-note">你可以浏览组织共享资料；完整个人足迹需要相应查看权限。</p></aside>
        </div>
        <section v-else class="activity-overview" aria-label="当前分支活动总览"><header class="scope-heading"><div><p class="scope-eyebrow">活动总览</p><h2>{{ scopeName }}</h2><p>包含当前范围及所有下级部门的活动，按日期由新到旧排列。</p></div></header><p v-if="activityError" class="bh-error" role="alert">{{ activityError }} <button class="bh-button" @click="load">重试</button></p><ol v-else-if="visibleActivities.length" class="activity-timeline"><li v-for="activity in visibleActivities" :key="activity.id"><time :datetime="activity.date">{{ formatDate(activity.date) }}</time><RouterLink class="activity-card" :to="{name:'bluehub-activity',params:{activityId:activity.id}}"><small>{{ departmentName(activity.departmentId) }}</small><h3>{{ activity.title }}</h3><span>查看活动与工作记录 →</span></RouterLink></li></ol><p v-else class="scope-empty">此范围暂无活动。<template v-if="canCreateActivity">可点击“新建活动”记录第一次协作。</template></p></section>
      </template>
      <p v-if="archiveError && view === 'organization'" class="bh-error" role="alert">{{ archiveError }} <button class="bh-button" @click="load">重试</button></p>
      <section v-if="canSeeInbox" class="approval-inbox" aria-label="待我审批的申请"><header class="inbox-head"><h2>审批台</h2><span>{{ applications.length ? `${applications.length} 条待审批` : '暂无待你审批的申请' }}</span></header><p v-if="inboxMessage" class="bh-toast" role="status">{{ inboxMessage }}</p><p v-if="inboxError" class="bh-error" role="alert">{{ inboxError }}</p><ul v-if="applications.length" class="inbox-list"><li v-for="application in applications" :key="application.id"><div class="inbox-info"><strong>{{ application.applicantName || application.name || '申请人' }}</strong><span>{{ application.kind === 'leave' ? '申请退出' : '申请加入' }} · {{ departmentName(application.departmentId) }} · {{ ROLE_LABEL[application.role] }}</span><small>提交于 {{ formatDate(application.createdAt) }}</small></div><div class="inbox-actions"><button class="bh-button is-primary" :disabled="Boolean(decisionBusy)" @click="decide(application,'approved')">通过</button><button class="bh-button" :disabled="Boolean(decisionBusy)" @click="decide(application,'rejected')">驳回</button></div></li></ul></section>
    </template>
    <CreateActivityDialog v-if="activityDialogOpen && canCreateActivity && detail" :organization="detail.organization" :departments="activityDepartments" :allow-organization="isOrgLeader && !scopeId" @close="activityDialogOpen=false" @created="activityCreated" />
    <dialog ref="dialogEl" class="structure-dialog" aria-modal="true" aria-labelledby="structure-dialog-title" @cancel.prevent="closeDialog"><form v-if="dialog.mode" class="dialog-form" @submit.prevent="submitDialog"><h2 id="structure-dialog-title">{{ dialogTitle }}</h2>
      <template v-if="dialog.mode === 'member-department' || dialog.mode === 'remove-member'"><p><strong>{{ placementMember?.name }}</strong> · {{ placementMember ? memberRole(placementMember) : '' }} · {{ departmentName(placementMember?.departmentId ?? null) }}</p><label v-if="dialog.mode === 'member-department'" class="bh-field">目标部门<select v-model="dialog.targetId" class="bh-input" aria-label="目标部门" :disabled="dialog.busy"><option v-if="placementMember && canPlaceAtRoot(placementMember)" value="">组织直属</option><option v-for="department in manageableDepartments" :key="department.id" :value="department.id">{{ departmentLocation(department.id) }}</option></select></label><p class="dialog-hint" :class="{'is-danger':dialog.mode==='remove-member'}">{{ dialog.mode === 'remove-member' ? '移除后将立即撤销此任职对应的组织访问和管理权限。历史记录和其他任职继续保留。确认移除？' : '仅调整当前选中的任职；原部门对应权限将立即撤销，并按目标部门重新确定。历史记录、评价和其他任职继续保留。确认调整？' }}</p></template>
      <label v-if="dialog.mode === 'org-desc'" class="bh-field">组织介绍<textarea v-model="dialog.description" required maxlength="2000" rows="5" :disabled="dialog.busy"></textarea></label>
      <label v-if="['add-root','add-child','rename'].includes(dialog.mode)" class="bh-field">部门名称<input v-model="dialog.name" class="bh-input" required maxlength="200" :disabled="dialog.busy"></label>
      <p v-if="dialog.mode === 'add-root' || dialog.mode === 'add-child'" class="dialog-hint">将在「{{ dialog.mode === 'add-root' ? detail?.organization.name : departmentName(dialog.departmentId) }}」下新增子部门。</p>
      <label v-if="dialog.mode === 'move'" class="bh-field">新的上级部门<select v-model="dialog.targetId" class="bh-input" :disabled="dialog.busy"><option v-if="isOrgLeader" value="">{{ detail?.organization.name }}（组织直属）</option><option v-for="candidate in moveCandidates" :key="candidate.id" :value="candidate.id">{{ departmentLocation(candidate.id) }}</option></select></label>
      <p v-if="dialog.mode === 'delete'" class="dialog-hint is-danger">{{ deleteSummary }}</p><p v-if="dialog.error" class="bh-error" role="alert">{{ dialog.error }}</p><div class="dialog-actions"><button type="button" class="bh-button" :disabled="dialog.busy" @click="closeDialog">取消</button><button type="submit" class="bh-button is-primary" :disabled="dialog.busy || !placementChanged">{{ dialog.busy ? '保存中…' : dialog.mode === 'remove-member' ? '确认移除' : dialog.mode === 'delete' ? '确认删除' : dialog.mode === 'member-department' ? '确认调整' : '保存' }}</button></div>
    </form></dialog>
  </div>
</template>

<style scoped>
.atlas-page{min-width:0;max-width:100%;overflow-wrap:anywhere}.atlas-heading{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;margin-bottom:24px}.atlas-heading-actions,.org-tabs,.atlas-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.atlas-heading-actions{justify-content:flex-end}.org-tabs{margin-bottom:20px}.org-tabs button{border:1px solid var(--bh-line);background:#fff;border-radius:20px;padding:8px 15px;font-size:13px;color:var(--bh-muted);cursor:pointer}.org-tabs button.active{background:var(--bh-blue);border-color:var(--bh-blue);color:#fff}.atlas-toolbar{margin-bottom:20px;justify-content:space-between}.view-switch{display:flex;padding:4px;background:#edf3fb;border-radius:9px;gap:4px}.view-switch button{border:0;background:transparent;border-radius:6px;padding:8px 16px;color:var(--bh-muted);cursor:pointer}.view-switch button[aria-pressed=true]{background:white;color:var(--bh-blue);box-shadow:0 1px 5px #20446a13;font-weight:600}.term-filter{font-size:12px;color:var(--bh-muted);display:flex;align-items:center;gap:8px;max-width:100%}.term-filter select{font:inherit;color:var(--bh-ink);padding:8px;border:1px solid var(--bh-line);border-radius:7px;background:white;max-width:100%;min-width:0}.scope-breadcrumbs{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin:8px 0 22px;font-size:13px;color:var(--bh-muted)}.scope-breadcrumbs a{color:var(--bh-blue);text-decoration:none}.scope-breadcrumbs [aria-current]{color:var(--bh-ink);font-weight:600}.edit-mode-banner,.snapshot-note{padding:12px 15px;border:1px solid #c4d7fa;background:#edf4ff;border-radius:9px;font-size:12px;color:var(--bh-blue);line-height:1.8}.atlas-search{display:flex;align-items:center;gap:10px;width:min(100%,340px);border-bottom:1px solid var(--bh-line);padding:9px 2px}.atlas-search>span{font-size:24px;color:var(--bh-muted)}.atlas-search input{background:none;border:0;outline:0;min-width:0;width:100%;color:var(--bh-ink);font:inherit;font-size:13px}.atlas-search:focus-within{border-color:var(--bh-blue)}.atlas-layout{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;align-items:start}.atlas-layout.has-selection{grid-template-columns:minmax(0,1fr) 270px}.scope-panel,.activity-overview{min-width:0;border:1px solid var(--bh-line);border-radius:15px;background:#fff;padding:25px}.scope-heading{display:flex;align-items:center;justify-content:space-between;gap:20px;padding-bottom:20px;border-bottom:1px solid #edf1f7;flex-wrap:wrap}.scope-heading h2{font-size:25px;line-height:1.4;margin:4px 0 7px;letter-spacing:-.5px}.scope-heading p{font-size:12px;color:var(--bh-muted);margin:0;line-height:1.7}.scope-heading .scope-eyebrow{color:var(--bh-blue);font-size:11px;font-weight:600;letter-spacing:2px}.scope-section{margin-top:25px}.scope-section h3{display:flex;align-items:center;gap:9px;font-size:14px;margin:0 0 13px}.scope-section h3>span{font-size:11px;color:var(--bh-muted);font-weight:400}.member-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:10px}.member-chip{display:flex;align-items:center;gap:10px;min-width:0;border:1px solid #e5eaf2;background:#fff;border-radius:10px;padding:13px;text-align:left;color:var(--bh-ink);cursor:pointer}.member-chip>span:nth-child(2){min-width:0;flex:1}.member-chip b{display:block;font-size:13px;font-weight:600}.member-chip small{display:block;font-size:11px;line-height:1.6;color:var(--bh-muted);margin-top:3px}.member-chip:hover,.member-chip.selected{border-color:var(--bh-blue);background:#f5f9ff}.leader-card{border-color:#cbdcf5;background:#f8fbff}.member-avatar{width:34px;height:34px;border-radius:10px;color:#fff;display:grid;place-items:center;font-size:11px;flex-shrink:0}.leader-badge{font-size:10px;color:var(--bh-blue);padding:3px 5px;background:#e9f1ff;border-radius:4px;flex-shrink:0}.department-card{height:100%;box-sizing:border-box;min-width:0;border:1px solid #dce6f4;background:#f9fbff;border-radius:10px;overflow:hidden}.department-entry{width:100%;display:flex;align-items:center;text-align:left;gap:12px;background:transparent;color:var(--bh-ink);padding:18px 15px;border:0;cursor:pointer}.department-entry>span:nth-child(2){flex:1;min-width:0}.department-entry strong{display:block;font-size:14px}.department-entry small{display:block;margin-top:7px;color:var(--bh-muted);font-size:11px;line-height:1.6}.department-entry>span:last-child{color:var(--bh-blue)}.department-mark{width:34px;height:34px;border:1px solid #d1e0f5;border-radius:8px;background:white;color:var(--bh-blue);font-size:13px;display:grid;place-items:center;flex-shrink:0}.dept-tools{display:flex;gap:6px;flex-wrap:wrap;padding:0 12px 12px}.scope-heading>.dept-tools{padding:0}.dept-tools button{border:1px solid var(--bh-line);background:white;border-radius:5px;padding:5px 8px;font-size:11px;color:var(--bh-muted);cursor:pointer}.dept-tools button:hover{border-color:var(--bh-blue);color:var(--bh-blue)}.is-danger{color:#a6463a!important}.scope-empty{font-size:12px;color:var(--bh-muted);line-height:1.9;padding:15px;background:#fafbfd;border-radius:8px;margin:0}.graph-inspector{min-width:0;position:sticky;top:20px;border:1px solid var(--bh-line);background:#fff;border-radius:15px;padding:23px 20px}.inspector-close{float:right;border:0;background:none;font-size:22px;color:var(--bh-muted);cursor:pointer}.inspector-avatar{width:64px;height:64px;display:grid;place-items:center;color:#fff;border-radius:18px;font-size:21px;margin:7px 0 18px}.graph-inspector h2{font-size:23px;margin:0 0 7px}.inspector-role,.inspector-note{font-size:12px;color:var(--bh-muted);line-height:1.8}.member-meta{display:grid;gap:12px;margin:18px 0;padding:18px 0;border-block:1px solid #edf1f7}.member-meta div{display:flex;font-size:11px;gap:12px;justify-content:space-between}.member-meta dt{color:var(--bh-muted);flex-shrink:0}.member-meta dd{margin:0;text-align:right;line-height:1.6}.inspector-cta{width:100%;margin-bottom:8px;font-size:12px;box-sizing:border-box}.activity-timeline{list-style:none;padding:24px 0 0;margin:0}.activity-timeline li{display:grid;grid-template-columns:100px minmax(0,1fr);gap:20px;padding:0 0 22px;position:relative}.activity-timeline time{font-size:12px;color:var(--bh-muted);padding-top:18px}.activity-card{display:block;min-width:0;text-decoration:none;border:1px solid #dce6f4;border-left:3px solid var(--bh-blue);border-radius:9px;padding:18px;background:#fbfdff;color:var(--bh-ink)}.activity-card small,.activity-card>span{font-size:11px;color:var(--bh-muted)}.activity-card h3{font-size:16px;line-height:1.6;margin:7px 0 12px}.activity-card>span{color:var(--bh-blue)}.approval-inbox{margin-top:26px;border:1px solid var(--bh-line);background:white;border-radius:15px;padding:23px}.inbox-head{display:flex;align-items:baseline;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-bottom:14px}.inbox-head h2{font-size:18px;margin:0}.inbox-head span{font-size:12px;color:var(--bh-muted)}.inbox-list{list-style:none;margin:0;padding:0;display:grid;gap:10px}.inbox-list li{display:flex;align-items:center;justify-content:space-between;gap:15px;border:1px solid var(--bh-line);border-radius:9px;padding:14px;flex-wrap:wrap}.inbox-info{display:grid;gap:5px;font-size:13px}.inbox-info span,.inbox-info small{font-size:11px;color:var(--bh-muted)}.inbox-actions{display:flex;gap:8px}.structure-dialog{position:fixed;inset:0;margin:auto;width:min(500px,calc(100vw - 32px));max-width:calc(100vw - 32px);max-height:calc(100dvh - 32px);overflow-y:auto;padding:24px;box-sizing:border-box}.dialog-form{display:grid;gap:14px;min-width:0}.dialog-form h2{font-size:18px;margin:0}.dialog-form p{font-size:13px;line-height:1.8}.dialog-form select,.dialog-form textarea{width:100%;max-width:100%;box-sizing:border-box}.dialog-hint{font-size:12px!important;color:var(--bh-muted)}.dialog-actions{display:flex;justify-content:flex-end;gap:10px}:global(body:has(.structure-dialog[open])){overflow:hidden}button:focus-visible,a:focus-visible{outline:3px solid #2864df77;outline-offset:3px}
@media(max-width:1000px){.atlas-layout.has-selection{grid-template-columns:minmax(0,1fr)}.graph-inspector{position:static}.member-grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))}}
@media(max-width:600px){.atlas-heading{align-items:flex-start;flex-direction:column}.atlas-heading-actions{justify-content:flex-start}.scope-panel,.activity-overview,.approval-inbox{padding:18px 15px}.scope-heading h2{font-size:22px}.atlas-toolbar{gap:14px}.activity-timeline li{grid-template-columns:minmax(0,1fr);gap:8px}.activity-timeline time{padding-top:0}.leader-badge{font-size:9px}.scope-breadcrumbs{gap:7px}.term-filter{flex-wrap:wrap}}
</style>
