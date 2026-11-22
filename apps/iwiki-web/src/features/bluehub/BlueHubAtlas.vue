<script setup lang="ts">
import { nextTick, computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { HeritageApiError, heritageApi, formatDate, nameColor } from './api';
import { useHeritageSession } from './store';
import { ROLE_LABEL } from './types';
import CreateActivityDialog from './CreateActivityDialog.vue';
import AtlasTreeBranch from './AtlasTreeBranch.vue';
import { archiveLabel } from './archive-display';
import { academicYearOptions } from './academic-year';
import { departmentPath, isWithinDepartment, departmentLeaderLabel } from './department-path';
import { isScopeLeader, personCount, groupAtlasMembers } from './atlas-tree';
import type { AtlasMember, AtlasNode, AtlasBranch } from './atlas-tree';
import ActivityFlow from './ActivityFlow.vue';
import type { Activity, ActivityOverviewItem, ArchivedPerson, Department, OrganizationDetail, Role, MemberRevocationPreview } from './types';

const session = useHeritageSession();
const route = useRoute();
const router = useRouter();
const orgId = computed(() => typeof route.params.orgId === 'string' && route.params.orgId
  || session.state.currentOrganizationId || session.state.memberships.find(item => !item.endedAt)?.organizationId || session.state.organizations[0]?.id || '');
const detail = ref<OrganizationDetail>();
const departments = computed(() => detail.value?.departments ?? []);
/** 学生会主席团并入图谱顶部负责人：不再作为独立部门展示，其负责人并入组织根节点。 */
const leadershipDepartmentIds = computed(() => {
  const organization = detail.value?.organization;
  if (!organization || !(organization.id === 'student-union' || organization.name === '院学生会')) return new Set<string>();
  return new Set(departments.value.filter(item => item.id === 'union-presidium' || item.name === '主席团').map(item => item.id));
});
const displayParentId = (department: Department) => leadershipDepartmentIds.value.has(department.parentId ?? '') ? null : department.parentId;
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
  return path.filter(item => !leadershipDepartmentIds.value.has(item.id));
});
const view = computed(() => route.query.view === 'activities' ? 'activities' : 'organization');
const academicYear = ref(typeof route.query.academicYear === 'string' ? route.query.academicYear : '');
const currentYear = new Date().getFullYear() - (new Date().getMonth() < 8 ? 1 : 0);
/** 活动总览独立按学年浏览；默认当前学年，跨 9 月后自动出现新学年。 */
const activityYear = ref(typeof route.query.activityYear === 'string' ? route.query.activityYear : String(currentYear));
const activityYearValue = computed(() => {
  const parsed = Number(activityYear.value);
  return Number.isInteger(parsed) && parsed >= 1900 && parsed < 9999 ? parsed : currentYear;
});
const structureYear = computed(() => detail.value?.structureAcademicYear ?? (academicYear.value ? Number(academicYear.value) : currentYear));
const isCurrentYear = computed(() => structureYear.value === currentYear);
const admissionYears = computed(() => Array.from({ length: currentYear - 1899 }, (_, index) => currentYear - index));
const years = computed(() => {
  const starts = [...(detail.value?.members ?? []).map(item => Number(item.startedAt.slice(0, 4))), ...archivedPeople.value.flatMap(item => item.academicYears || []), ...activities.value.map(item => item.academicYear || currentYear)].filter(Number.isFinite);
  return academicYearOptions([...starts, ...(detail.value?.structureYears ?? [])]);
});
const yearLabel = (year: number) => `${year}—${year + 1} 学年`;
const activityYearLabel = (year: number) => `${year}.9~${year + 1}.9`;
const loading = ref(false);
const error = ref('');
const errorStatus = ref(0);
const search = ref('');
const archivedPeople = ref<ArchivedPerson[]>([]);
const archiveError = ref('');
const selectedMember = ref<AtlasMember>();
const inspectorEl = ref<HTMLElement>();
let previousFocus: HTMLElement | null = null;
watch(selectedMember, async member => {
  if (member) { previousFocus = document.activeElement as HTMLElement | null; await nextTick(); inspectorEl.value?.focus(); }
  else previousFocus?.focus();
});
function inspectorKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') { selectedMember.value = undefined; return; }
  if (event.key !== 'Tab') return;
  const links = [...(inspectorEl.value?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href]') || [])];
  if (!links.length) return;
  if (event.shiftKey && (document.activeElement === links[0] || document.activeElement === inspectorEl.value)) { event.preventDefault(); links.at(-1)?.focus(); }
  else if (!event.shiftKey && document.activeElement === links.at(-1)) { event.preventDefault(); links[0]?.focus(); }
}

const term = ref('');
const terms = computed(() => [...new Set(archivedPeople.value.map(item => item.termLabel).filter((x): x is string => !!x))].sort().reverse());
function memberRole(member: AtlasMember) {
  if (member.profile) return archiveLabel(member.profile.roleTitle || member.profile.contextLabel || '成员');
  if (member.positionTitle) return member.positionTitle;
  return member.role === 'department_leader' ? departmentLeaderLabel(departments.value, member.departmentId) : ROLE_LABEL[member.role];
}
const isLeaderMember = (member: AtlasMember) => isScopeLeader(member, scopeId.value)
  || (!scopeId.value && !member.profile && member.role === 'department_leader' && leadershipDepartmentIds.value.has(member.departmentId || ''));
const members = computed<AtlasMember[]>(() => {
  const profiles = archivedPeople.value.filter(item => !term.value || item.termLabel === term.value);
  const live = term.value ? [] : (detail.value?.members ?? []);
  return [...live, ...profiles.map(profile => ({
    id: profile.id, userId: profile.linkedUserId || '', name: profile.name, displayName: profile.name, organizationId: profile.organizationId,
    departmentId: profile.departmentId, role: 'member' as const, startedAt: '', endedAt: null, admissionYear: profile.admissionYear ?? null,
    canViewTimeline: profile.canViewTimeline === true, canManage: profile.canManage, personKey: profile.personKey, profile,
  }))].sort((a, b) => Number(isLeaderMember(b)) - Number(isLeaderMember(a)) || a.name.localeCompare(b.name, 'zh-CN'));
});
const departmentName = (id: string | null) => id ? departments.value.find(item => item.id === id)?.name ?? '原部门已删除' : '组织直属';
const matches = (member: AtlasMember) => !search.value.trim() || `${member.name} ${memberRole(member)} ${member.profile?.termLabel || ''}`.includes(search.value.trim());
const directMembers = computed(() => members.value.filter(item => {
  if (scopeId.value) return item.departmentId === scopeId.value;
  if (!item.profile && item.role === 'department_leader' && leadershipDepartmentIds.value.has(item.departmentId || '')) return true;
  return !item.departmentId || !departments.value.some(department => department.id === item.departmentId);
}).filter(matches));
const leaders = computed(() => directMembers.value.filter(isLeaderMember));
const ordinaryMembers = computed(() => directMembers.value.filter(item => !isLeaderMember(item)));
const treeNodes = computed<AtlasNode[]>(() => departments.value
  .filter(item => !leadershipDepartmentIds.value.has(item.id) && (displayParentId(item) || '') === scopeId.value)
  .filter(item => !search.value.trim() || item.name.includes(search.value.trim()))
  .map(department => ({ id: department.id, name: department.name, department,
    memberList: members.value.filter(member => member.departmentId === department.id),
    childCount: departments.value.filter(item => displayParentId(item) === department.id).length })));

const activeMemberships = computed(() => session.state.memberships.filter(item => item.organizationId === orgId.value && !item.endedAt));
const isOrgLeader = computed(() => activeMemberships.value.some(item => item.role === 'organization_leader'));
const canManageScope = (id: string | null) => isOrgLeader.value || (!!id && activeMemberships.value.some(item => item.role === 'department_leader' && !!item.departmentId && isWithinDepartment(departments.value, item.departmentId, id)));
const canEditStructure = computed(() => !!detail.value && detail.value.structureCanManage !== false
  && (isCurrentYear.value || isOrgLeader.value) && canManageScope(scopeId.value || null));
const canManageMember = (member: AtlasMember) => canEditStructure.value && isCurrentYear.value && canManageScope(member.departmentId) && member.canManage !== false;
const canEditPerson = (member: AtlasMember) => !!member.profile && canEditStructure.value && canManageScope(member.departmentId) && member.canManage !== false;
const canPlaceMember = (member: AtlasMember) => canManageMember(member) && member.role !== 'organization_leader';
const canPlaceAtRoot = (member: AtlasMember) => isOrgLeader.value && member.role !== 'department_leader';
const manageableDepartments = computed(() => departments.value.filter(item => canManageScope(item.id)));
const activityDepartments = computed(() => manageableDepartments.value.filter(item => !scopeId.value || isWithinDepartment(departments.value, scopeId.value, item.id)));
const canCreateActivity = computed(() => !academicYear.value && !invalidDepartment.value && (isOrgLeader.value || activityDepartments.value.length > 0));
const activities = ref<ActivityOverviewItem[]>([]);
const activityError = ref('');
const visibleActivities = computed(() => activities.value.filter(item => !search.value.trim() || item.title.includes(search.value.trim())));
const activityYears = computed(() => {
  const values = new Set<number>([currentYear, activityYearValue.value, ...(detail.value?.structureYears ?? [])]);
  for (const item of activities.value) if (item.academicYear) values.add(item.academicYear);
  for (const person of archivedPeople.value) for (const year of person.academicYears ?? []) values.add(year);
  return [...values].filter(year => Number.isInteger(year) && year >= 1900 && year < 9999).sort((a, b) => b - a);
});
const branches = computed<AtlasBranch[]>(() => [...treeNodes.value.map(node => ({ ...node, id: `department:${node.id}`, kind: 'department' as const })), ...groupAtlasMembers(ordinaryMembers.value)]);
const activityDialogOpen = ref(false);
const createdActivity = ref<Activity>();
function activityCreated(activity: Activity) {
  activityDialogOpen.value = false;
  if (activity.organizationId === orgId.value) {
    createdActivity.value = activity;
    void load();
  }
}

const editing = ref(false);
const editFeedback = ref('');
interface DialogState {
  mode: '' | 'edit-person' | 'edit-appointment' | 'revoke-access' | 'member-department' | 'remove-member' | 'org-desc' | 'add-root' | 'add-child' | 'rename' | 'move' | 'delete';
  departmentId: string; name: string; description: string; targetId: string; memberId: string; positionTitle: string; role: Role; termLabel: string; contextLabel: string; admissionYear: string; busy: boolean; error: string;
}
const dialog = reactive<DialogState>({ mode: '', departmentId: '', name: '', description: '', targetId: '', memberId: '', positionTitle: '', role: 'member', termLabel: '', contextLabel: '', admissionYear: '', busy: false, error: '' });
const dialogEl = ref<HTMLDialogElement>();
const placementMembers = ref<AtlasMember[]>([]);
const placementMember = computed(() => placementMembers.value.find(item => item.id === dialog.memberId));
const placementChanged = computed(() => dialog.mode !== 'member-department' || (!!placementMember.value && (dialog.targetId || null) !== placementMember.value.departmentId));
const dialogTitle = computed(() => ({ 'edit-person': '编辑实名名录', 'edit-appointment': '编辑岗位与权限', 'revoke-access': scopeId.value ? '移出当前部门分支' : '移出组织', 'member-department': '调整成员部门', 'remove-member': '结束此任职', 'org-desc': '编辑组织介绍', 'add-root': '新增子部门', 'add-child': '新增子部门', rename: '部门改名', move: '移动部门', delete: '删除部门' }[dialog.mode || 'rename']));
const moveCandidates = computed(() => departments.value.filter(item => canManageScope(item.id) && !isWithinDepartment(departments.value, dialog.departmentId, item.id)));
const deleteSummary = computed(() => {
  const department = departments.value.find(item => item.id === dialog.departmentId);
  return department ? `「${department.name}」有 ${departments.value.filter(item => item.parentId === department.id).length} 个子部门、${members.value.filter(item => item.departmentId === department.id).length} 位直属成员。有子部门、任职、申请、活动或历史记录的部门无法删除。` : '';
});
function closeDialog() { if (!dialog.busy) { dialog.mode = ''; dialogEl.value?.close(); } }
function toggleEditing() { if (!dialog.busy && canEditStructure.value) { closeDialog(); editing.value = !editing.value; } }
function openDialog(mode: DialogState['mode'], department?: Department) {
  if (!editing.value || !canEditStructure.value || dialog.busy) return;
  if (!isCurrentYear.value && ['edit-appointment', 'revoke-access', 'member-department', 'remove-member', 'org-desc'].includes(mode)) return;
  Object.assign(dialog, { mode, departmentId: department?.id ?? '', name: mode === 'rename' ? department?.name ?? '' : '',
    positionTitle: '', role: 'member', termLabel: '', contextLabel: '', admissionYear: '',
    description: mode === 'org-desc' ? detail.value?.organization.description ?? '' : '', targetId: mode === 'move' ? department?.parentId ?? '' : '', memberId: '', error: '' });
  dialogEl.value?.showModal();
}
const revocation = ref<MemberRevocationPreview>();
const previewBusy = ref(false);
function openPersonDialog(member: AtlasMember) {
  if (!canEditPerson(member)) return;
  placementMembers.value = [member];
  openDialog('edit-person');
  Object.assign(dialog, { memberId: member.id, name: member.name, targetId: member.departmentId || scopeId.value || '', positionTitle: member.profile?.roleTitle || '', termLabel: member.profile?.termLabel || '', contextLabel: member.profile?.contextLabel || '', admissionYear: String(member.admissionYear ?? member.profile?.admissionYear ?? '') });
}
function openAppointmentDialog(member: AtlasMember) {
  if (!canManageMember(member) || member.profile) return;
  placementMembers.value = [member]; openDialog('edit-appointment');
  Object.assign(dialog, { memberId: member.id, targetId: member.departmentId || '', positionTitle: member.positionTitle || '', role: member.role, admissionYear: String(member.admissionYear ?? '') });
}
async function openRevocation(member: AtlasMember) {
  if (!canManageMember(member) || previewBusy.value || (member.profile && !member.profile.canRevokeAccess)) return;
  previewBusy.value = true; editFeedback.value = '';
  const organization = orgId.value; const scope = scopeId.value; const context = accessContext.value;
  try {
    const preview = await heritageApi.previewMemberRevocation(organization, member.id, { kind: member.profile ? 'archive' : 'membership', departmentId: scope || null });
    if (organization !== orgId.value || scope !== scopeId.value || context !== accessContext.value || !editing.value || !canManageMember(member)) return;
    revocation.value = preview; placementMembers.value = [member]; openDialog('revoke-access'); dialog.memberId = member.id;
  } catch (cause) { editFeedback.value = cause instanceof Error ? cause.message : '无法读取待结束任职，请重试。'; }
  finally { previewBusy.value = false; }
}
function openMemberPlacement(member: AtlasMember) {
  if (!canPlaceMember(member)) return;
  placementMembers.value = [member];
  openDialog('member-department');
  dialog.memberId = member.id;
  dialog.targetId = member.departmentId || '';
}
function openMemberRemoval(member: AtlasMember) {
  if (!canManageMember(member) || member.profile) return;
  placementMembers.value = [member];
  openDialog('remove-member');
  dialog.memberId = member.id;
}
function departmentLocation(id: string) { return departmentPath(departments.value, id); }
function enterDepartment(id: string) {
  if (dialog.busy) return;
  void router.push({ name: 'bluehub-atlas', params: { orgId: orgId.value }, query: { ...route.query, department: id || undefined } });
}
function switchView(next: string) {
  void router.replace({ query: {
    ...route.query,
    view: next === 'activities' ? next : undefined,
    activityYear: next === 'activities' ? activityYear.value : undefined,
    // 组织架构的学年快照与活动学年互不复用，切换视图时不要互相串档。
    academicYear: next === 'activities' ? undefined : route.query.academicYear,
  } });
}
function switchOrg(id: string) {
  if (dialog.busy || id === orgId.value) return;
  const query = view.value === 'activities'
    ? { view: 'activities', activityYear: activityYear.value }
    : (academicYear.value ? { academicYear: academicYear.value } : {});
  void router.replace({ name: 'bluehub-atlas', params: { orgId: id }, query });
}
function changeYear() { void router.replace({ query: { ...route.query, academicYear: academicYear.value || undefined } }); }
function changeActivityYear() { void router.replace({ query: { ...route.query, activityYear: activityYear.value || undefined } }); }
let requestVersion = 0;
async function load() {
  const id = orgId.value;
  if (!id) return;
  const version = ++requestVersion;
  loading.value = true; error.value = ''; errorStatus.value = 0; archiveError.value = ''; activityError.value = '';
  detail.value = undefined; archivedPeople.value = []; activities.value = []; selectedMember.value = undefined;
  try {
    const result = await heritageApi.getOrganization(id, academicYear.value ? Number(academicYear.value) : undefined);
    if (version !== requestVersion) return;
    detail.value = result;
    const activityFilterYear = view.value === 'activities'
      ? activityYearValue.value
      : (academicYear.value ? Number(academicYear.value) : undefined);
    const [people, events] = await Promise.allSettled([heritageApi.archivedPeople(id, academicYear.value ? Number(academicYear.value) : undefined), heritageApi.activityOverview({ organizationId: id, departmentId: scopeId.value || undefined, academicYear: activityFilterYear })]);
    if (version !== requestVersion) return;
    if (people.status === 'fulfilled') archivedPeople.value = people.value;
    else archiveError.value = '历史档案暂时无法载入，可重试。';
    if (events.status === 'fulfilled') activities.value = events.value;
    else activityError.value = '活动暂时无法载入，请重试。';
  } catch (cause) {
    if (version !== requestVersion) return;
    errorStatus.value = cause instanceof HeritageApiError ? cause.status : 0;
    error.value = cause instanceof Error ? cause.message : '组织图谱载入失败。';
  } finally { if (version === requestVersion) loading.value = false; }
}
const accessContext = computed(() => `${session.state.user.id}:${session.state.isTeacher}:${session.state.isPlatformAdmin}:` + activeMemberships.value.map(item => `${item.id}:${item.role}:${item.departmentId}`).sort().join('|'));
watch([orgId, academicYear, view, activityYear, () => session.state.loaded, accessContext], () => {
  editing.value = false; term.value = ''; activityDialogOpen.value = false; createdActivity.value = undefined; closeDialog(); if (session.state.loaded) void load();
}, { immediate: true });
watch(() => route.query.academicYear, value => { academicYear.value = typeof value === 'string' ? value : ''; });
watch(() => route.query.activityYear, value => { activityYear.value = typeof value === 'string' ? value : String(currentYear); });
watch(orgId, id => { if (id) session.setCurrentOrganization(id); }, { immediate: true });
watch(scopeId, () => { if (!canManageScope(scopeId.value || null)) editing.value = false; selectedMember.value = undefined; search.value = ''; activityDialogOpen.value = false; closeDialog(); void load(); });
onBeforeUnmount(() => { requestVersion++; dialogEl.value?.close(); });
async function submitDialog() {
  if (dialog.busy || !detail.value || !editing.value || !canEditStructure.value) return;
  dialog.busy = true; dialog.error = '';
  try {
    const mode = dialog.mode;
    if (mode === 'edit-person') {
      const admissionYear = dialog.admissionYear ? Number(dialog.admissionYear) : null;
      if (admissionYear !== null && (!Number.isInteger(admissionYear) || admissionYear < 1900 || admissionYear > 2200)) throw new Error('请选择有效的四位入学年级。');
      const body = { admissionYear, departmentId: dialog.targetId || null, name: dialog.name.trim(), roleTitle: dialog.positionTitle.trim(), termLabel: dialog.termLabel.trim(), contextLabel: dialog.contextLabel.trim() };
      if (!body.name) throw new Error('请填写真实姓名。');
      const member = placementMember.value;
      if (!member?.profile || !canEditPerson(member)) throw new Error('当前名录已变化，请重新选择。');
      await heritageApi.updateArchivedPerson(member.id, isCurrentYear.value
        ? { ...body, organizationId: orgId.value, expectedVersion: member.profile.version! }
        : { admissionYear, expectedVersion: member.profile.version! });
    } else if (mode === 'edit-appointment') {
      const member = placementMember.value;
      if (!member || member.profile || !canManageMember(member)) throw new Error('当前任职已变化，请重新选择。');
      const admissionYear = dialog.admissionYear ? Number(dialog.admissionYear) : null;
      if (admissionYear !== null && (!Number.isInteger(admissionYear) || admissionYear < 1900 || admissionYear > 2200)) throw new Error('请选择有效的四位入学年级。');
      await heritageApi.updateAppointment(orgId.value, member.id, { admissionYear, departmentId: dialog.targetId || null, positionTitle: dialog.positionTitle.trim(), role: dialog.role, expectedVersion: member.version!, expectedDepartmentId: member.departmentId });
    } else if (mode === 'revoke-access') {
      const member = placementMember.value;
      if (!member || !revocation.value || !canManageMember(member)) throw new Error('当前任职已变化，请重新选择。');
      await heritageApi.revokeMemberAccess(orgId.value, member.id, { kind: member.profile ? 'archive' : 'membership', departmentId: revocation.value.departmentId, expectedMemberships: revocation.value.appointments.map(item => ({ id: item.id, version: item.version })) });
    } else if (mode === 'member-department' || mode === 'remove-member') {
      const member = placementMember.value;
      if (!member || !canManageMember(member)) throw new Error('你已无权管理此任职，请刷新后重试。');
      const body = { kind: member.profile ? 'archive' as const : 'membership' as const, expectedDepartmentId: member.departmentId,
        ...(member.profile?.version !== undefined || member.version !== undefined ? { expectedVersion: member.profile?.version ?? member.version } : {}) };
      if (mode === 'remove-member') await heritageApi.removeOrganizationMember(orgId.value, member.id, body);
      else {
        if (!canPlaceMember(member) || !placementChanged.value || (dialog.targetId ? !canManageScope(dialog.targetId) : !canPlaceAtRoot(member))) throw new Error('请选择你有权管理的目标部门。');
        await heritageApi.moveOrganizationMember(orgId.value, member.id, { ...body, departmentId: dialog.targetId || null });
      }
    } else if (mode === 'org-desc') {
      if (!isCurrentYear.value || !isOrgLeader.value) throw new Error('组织介绍请在当前学年维护。');
      await heritageApi.updateOrganization(orgId.value, { name: detail.value.organization.name, description: dialog.description.trim(), expectedVersion: detail.value.organization.version });
    } else if (mode === 'add-root' || mode === 'add-child') {
      await heritageApi.createDepartment({ organizationId: orgId.value, parentId: mode === 'add-child' ? dialog.departmentId : null, name: dialog.name.trim(), academicYear: structureYear.value });
    } else {
      const department = departments.value.find(item => item.id === dialog.departmentId);
      if (!department || !canManageScope(department.id)) throw new Error('你已无权管理此部门，请刷新后重试。');
      if (mode === 'rename') await heritageApi.updateDepartment(department.id, { name: dialog.name.trim(), parentId: department.parentId, expectedVersion: department.version, academicYear: structureYear.value });
      if (mode === 'move') await heritageApi.updateDepartment(department.id, { parentId: dialog.targetId || null, expectedVersion: department.version, academicYear: structureYear.value });
      if (mode === 'delete') await heritageApi.deleteDepartment(department.id, department.version, structureYear.value);
    }
    editFeedback.value = mode === 'revoke-access' ? '已结束确认范围内的任职，历史贡献已保留。' : mode === 'edit-person' ? '已保存实名名录。此操作不授予账号权限。' : mode === 'edit-appointment' ? '已更新岗位与权限，原任职贡献已保留。' : mode === 'remove-member' ? '已结束此任职，历史记录与其他任职已保留。' : mode === 'member-department' ? '已调整成员部门。' : '已保存组织结构。';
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
      <div v-if="detail" class="atlas-heading-actions"><button v-if="canCreateActivity" class="bh-button" @click="activityDialogOpen=true">新建活动</button><button v-if="editing && isOrgLeader && isCurrentYear" class="bh-button" @click="openDialog('org-desc')">编辑组织介绍</button><button v-if="canEditStructure" class="bh-button" :class="{'is-primary':!editing}" :aria-pressed="editing" :disabled="dialog.busy" @click="toggleEditing">{{ editing ? '完成编辑' : '进入编辑模式' }}</button></div>
    </header>
    <div class="atlas-toolbar primary-toolbar">
      <div class="scope-filters"><label class="term-filter">组织<select :value="orgId" aria-label="选择图谱组织" :disabled="dialog.busy" @change="switchOrg(($event.target as HTMLSelectElement).value)"><option v-for="org in session.state.organizations" :key="org.id" :value="org.id">{{ org.name }}</option></select></label><label v-if="view==='organization'" class="term-filter">学年<select v-model="academicYear" aria-label="筛选学年" :disabled="dialog.busy" @change="changeYear"><option value="">当前任职与名录</option><option v-for="year in years" :key="year" :value="String(year)">{{ yearLabel(year) }}</option></select></label></div>
      <div class="view-switch" aria-label="查看内容"><button :aria-pressed="view==='organization'" @click="switchView('organization')">组织架构</button><button :aria-pressed="view==='activities'" @click="switchView('activities')">活动总览</button></div>
    </div>
    <div v-if="loading" class="bh-empty" role="status"><h2>正在载入组织…</h2></div>
    <section v-else-if="error" class="bh-empty"><h2>{{ errorStatus===403 ? '这份图谱暂不对你开放' : '图谱暂时无法载入' }}</h2><p>{{ error }}</p><RouterLink v-if="errorStatus===403" class="bh-button is-primary" :to="{name:'bluehub-join'}">申请加入组织</RouterLink><button v-else class="bh-button" @click="load">重试</button></section>
    <template v-else-if="detail">
      <nav class="scope-breadcrumbs" aria-label="组织层级路径"><RouterLink v-if="scopeId" :to="{name:'bluehub-atlas',params:{orgId},query:{...route.query,department:undefined}}">{{ detail.organization.name }}</RouterLink><span v-else aria-current="page">{{ detail.organization.name }}</span><template v-for="(department,index) in breadcrumbs" :key="department.id"><span aria-hidden="true">/</span><RouterLink v-if="index<breadcrumbs.length-1" :to="{name:'bluehub-atlas',params:{orgId},query:{...route.query,department:department.id}}">{{ department.name }}</RouterLink><span v-else aria-current="page">{{ department.name }}</span></template></nav>
      <p v-if="editing" class="edit-mode-banner" role="status">编辑模式 · {{ !isCurrentYear ? '可维护本学年部门结构，并补录实名名录的入学年级。' : isOrgLeader ? '可维护整个组织的部门、实名名录与任职。' : '可维护负责部门及下级部门。' }} 点击人员查看可操作的具体任职。</p>
      <p v-if="academicYear" class="snapshot-note">{{ yearLabel(Number(academicYear)) }} · 显示该学年任职与历史名录。</p>
      <p v-if="editFeedback" class="bh-toast" role="status">{{ editFeedback }}</p>
      <p v-if="createdActivity" class="bh-toast" role="status">活动「{{ createdActivity.title }}」已创建。<RouterLink :to="{name:'bluehub-activity',params:{activityId:createdActivity.id}}">查看活动 →</RouterLink></p>
      <section v-if="invalidDepartment" class="bh-empty"><h2>此部门已不存在</h2><button class="bh-button" @click="enterDepartment('')">返回组织</button></section>
      <template v-else>
        <div class="atlas-toolbar search-toolbar"><label class="atlas-search"><span aria-hidden="true">⌕</span><input v-model="search" type="search" :aria-label="view==='activities' ? '搜索本分支活动' : '搜索直属成员或部门'" :placeholder="view==='activities' ? '搜索本分支活动' : '搜索直属成员或部门'"></label><label v-if="view==='organization' && !academicYear && terms.length" class="term-filter">名录任期<select v-model="term" aria-label="筛选任期" @change="selectedMember=undefined"><option value="">全部名录</option><option v-for="value in terms" :key="value" :value="value">{{ archiveLabel(value) }}</option></select></label></div>
        <div v-if="view==='organization'" class="atlas-layout">
          <section class="scope-panel" aria-label="当前组织架构">
            <AtlasTreeBranch :nodes="branches"><template #root><header class="scope-root"><span class="scope-kind">{{ scopeId ? '部门' : '组织' }}</span><h2>{{ scopeName }}</h2><div class="scope-leaders" aria-label="当前范围负责人"><button v-for="member in leaders" :key="member.id" class="leader-chip" :data-member-id="member.id" @click="selectedMember=member"><span class="node-tag">负责人</span><strong>{{ member.name }}</strong><small>{{ memberRole(member) }}</small></button><span v-if="!leaders.length" class="no-leader">暂无已确认负责人</span></div><p class="scope-count">{{ personCount(directMembers) }} 位直属人员 · {{ treeNodes.length }} 个直属子部门</p><div v-if="editing && canManageScope(scopeId || null)" class="dept-tools root-tools"><button v-if="!scopeId && isOrgLeader" :aria-label="'在 '+scopeName+' 下新增子部门'" @click="openDialog('add-root')">＋ 新增子部门</button><template v-if="currentDepartment"><button :aria-label="'在 '+scopeName+' 下新增子部门'" @click="openDialog('add-child',currentDepartment)">＋ 新增子部门</button><button :aria-label="'重命名 '+scopeName" @click="openDialog('rename',currentDepartment)">改名</button><button :aria-label="'移动 '+scopeName" @click="openDialog('move',currentDepartment)">移动</button><button class="is-danger" :aria-label="'删除 '+scopeName" @click="openDialog('delete',currentDepartment)">删除</button></template></div></header></template>
              <template #default="{node}">
                <article v-if="node.kind==='cohort'" class="cohort-card" :aria-label="node.admissionYear ? `${node.admissionYear}级直属人员` : '未填写年级直属人员'">
                  <header class="cohort-heading"><h3>{{ node.admissionYear ? `${node.admissionYear}级` : '未填写年级' }}</h3><span>{{ personCount(node.memberList) }} 人</span></header>
                  <ul class="cohort-members"><li v-for="member in node.memberList" :key="member.id"><button class="member-chip" :data-member-id="member.id" :class="{selected:selectedMember?.id===member.id}" @click="selectedMember=member"><span class="member-avatar" :style="{background:nameColor(member.name)}">{{ member.name.slice(-2) }}</span><span class="member-summary"><span class="node-tag">{{ member.profile ? '实名名录' : '成员' }}</span><b>{{ member.name }}</b><small>{{ memberRole(member) }}</small><small v-if="member.profile">{{ archiveLabel(member.profile.termLabel) || '未标任期' }}</small></span><span class="entry-arrow" aria-hidden="true">↗</span></button><div v-if="editing && canManageMember(member)" class="member-tools" :data-member-tools="member.id"><button v-if="canPlaceMember(member)" data-action="move" @click="openMemberPlacement(member)">调整部门</button><button v-if="!member.profile" data-action="remove" @click="openMemberRemoval(member)">结束任职</button><button v-else-if="member.profile.canRevokeAccess" data-action="remove" @click="openRevocation(member)">移出分支</button></div></li></ul>
                </article>
                <article v-else class="department-card"><button class="department-entry" :aria-label="'进入 '+node.name" @click="enterDepartment(node.department.id)"><span class="department-mark" aria-hidden="true">部</span><span><span class="node-tag">子部门</span><strong>{{ node.name }}</strong><small>{{ personCount(node.memberList) }} 位直属人员 · {{ node.childCount }} 个子部门</small></span><span class="entry-arrow" aria-hidden="true">→</span></button><div v-if="editing && canManageScope(node.department.id)" class="dept-tools"><button :aria-label="'在 '+node.name+' 下新增子部门'" @click="openDialog('add-child',node.department)">＋ 新增子部门</button><button :aria-label="'重命名 '+node.name" @click="openDialog('rename',node.department)">改名</button><button :aria-label="'移动 '+node.name" @click="openDialog('move',node.department)">移动</button><button class="is-danger" :aria-label="'删除 '+node.name" @click="openDialog('delete',node.department)">删除</button></div></article>
              </template>
            </AtlasTreeBranch>
          </section>
          <div v-if="selectedMember" class="inspector-backdrop" @click.self="selectedMember=undefined"><aside ref="inspectorEl" class="graph-inspector" role="dialog" aria-modal="true" aria-label="成员详情" tabindex="-1" @keydown="inspectorKeydown"><button class="inspector-close" aria-label="关闭成员详情" @click="selectedMember=undefined">×</button><span class="node-tag">{{ selectedMember.profile ? '实名名录' : '当前任职' }}</span><h2>{{ selectedMember.name }}</h2><p class="inspector-role">{{ memberRole(selectedMember) }}</p><dl class="member-meta"><div><dt>组织</dt><dd>{{ detail.organization.name }}</dd></div><div><dt>部门</dt><dd>{{ departmentLocation(selectedMember.departmentId || '') || detail.organization.name+'（直属）' }}</dd></div><div v-if="!selectedMember.profile"><dt>权限角色</dt><dd>{{ ROLE_LABEL[selectedMember.role] }}</dd></div><div v-if="selectedMember.profile"><dt>任期</dt><dd>{{ archiveLabel(selectedMember.profile.termLabel) || '未标任期' }}</dd></div><div><dt>入学年级</dt><dd>{{ (selectedMember.admissionYear ?? selectedMember.profile?.admissionYear) ? `${selectedMember.admissionYear ?? selectedMember.profile?.admissionYear}级` : '未填写年级' }}</dd></div><div v-if="selectedMember.startedAt"><dt>任职开始</dt><dd>{{ formatDate(selectedMember.startedAt) }}</dd></div><div v-if="selectedMember.endedAt"><dt>任职结束</dt><dd>{{ formatDate(selectedMember.endedAt) }}</dd></div><div v-if="selectedMember.profile"><dt>工作记录</dt><dd>{{ selectedMember.profile.recordCount || 0 }} 条</dd></div></dl><RouterLink v-if="selectedMember.canViewTimeline" class="bh-button is-primary inspector-cta" :to="selectedMember.profile ? {name:'bluehub-archive-person',params:{personId:selectedMember.profile.id}} : {name:'bluehub-person',params:{userId:selectedMember.userId},query:{org:orgId,membership:selectedMember.id}}">查看个人足迹 →</RouterLink><button v-if="editing && canEditPerson(selectedMember)" class="bh-button inspector-cta" @click="openPersonDialog(selectedMember)">编辑实名名录</button><template v-if="editing && canManageMember(selectedMember)"><button v-if="!selectedMember.profile" class="bh-button inspector-cta" @click="openAppointmentDialog(selectedMember)">编辑岗位与权限</button><button v-if="canPlaceMember(selectedMember)" class="bh-button inspector-cta" @click="openMemberPlacement(selectedMember)">调整所属部门</button><button v-if="!selectedMember.profile" class="bh-button inspector-cta is-danger" @click="openMemberRemoval(selectedMember)">结束此任职</button><button v-if="!selectedMember.profile || selectedMember.profile.canRevokeAccess" class="bh-button inspector-cta is-danger" :disabled="previewBusy" @click="openRevocation(selectedMember)">{{ scopeId ? '移出当前部门分支' : '移出组织' }}</button></template><p v-if="selectedMember.profile" class="inspector-note">名录记录实名、岗位和历史贡献；编辑名录不授予账号权限。</p><p v-if="!selectedMember.canViewTimeline" class="inspector-note">完整个人足迹需要相应查看权限。</p></aside></div>
        </div>
        <section v-else class="activity-overview" aria-label="当前分支活动总览">
          <header class="scope-heading">
            <div><h2>{{ scopeName }} · 活动总览</h2><p>{{ activityYearLabel(activityYearValue) }} · 当前范围及下级部门，由新到旧。历史策划案可直接查看原文。</p></div>
            <label class="term-filter activity-year-filter">学年<select v-model="activityYear" aria-label="筛选活动学年" :disabled="dialog.busy" @change="changeActivityYear"><option v-for="year in activityYears" :key="year" :value="String(year)">{{ activityYearLabel(year) }}</option></select></label>
          </header>
          <p v-if="activityError" class="bh-error" role="alert">{{ activityError }} <button class="bh-button" @click="load">重试</button></p>
          <ActivityFlow v-else-if="visibleActivities.length" :activities="visibleActivities" />
          <p v-else class="scope-empty">此范围在 {{ activityYearLabel(activityYearValue) }} 暂无活动。<template v-if="canCreateActivity">可点击“新建活动”记录第一次协作。</template></p>
        </section>
      </template>
      <p v-if="archiveError && view==='organization'" class="bh-error" role="alert">{{ archiveError }} <button class="bh-button" @click="load">重试</button></p>
    </template>
    <CreateActivityDialog v-if="activityDialogOpen && canCreateActivity && detail" :organization="detail.organization" :departments="activityDepartments" :allow-organization="isOrgLeader && !scopeId" @close="activityDialogOpen=false" @created="activityCreated" />
    <dialog ref="dialogEl" class="structure-dialog" aria-modal="true" aria-labelledby="structure-dialog-title" @cancel.prevent="closeDialog"><form v-if="dialog.mode" class="dialog-form" @submit.prevent="submitDialog"><h2 id="structure-dialog-title">{{ dialogTitle }}</h2>
      <template v-if="dialog.mode==='edit-person'">
        <p class="dialog-hint">{{ isCurrentYear ? '维护实名名录。不会创建账号、按姓名关联账号或授予管理权限。' : '补录历史实名名录的入学年级，不改变任职及账号权限。' }}</p>
        <template v-if="isCurrentYear"><label class="bh-field">真实姓名<input v-model="dialog.name" class="bh-input" required maxlength="80" :disabled="dialog.busy" aria-label="真实姓名"></label><label class="bh-field">岗位名称<input v-model="dialog.positionTitle" class="bh-input" maxlength="100" placeholder="例如：部长、干事、活动分工" aria-label="名录岗位"></label><label class="bh-field">任期<input v-model="dialog.termLabel" class="bh-input" maxlength="200" placeholder="例如：2024—2025 学年" aria-label="名录任期"></label><label class="bh-field">说明<input v-model="dialog.contextLabel" class="bh-input" maxlength="200" placeholder="可选" aria-label="名录说明"></label></template>
        <p v-else><strong>{{ dialog.name }}</strong> · {{ dialog.positionTitle || '成员' }} · {{ dialog.termLabel || '未标任期' }}</p>
        <label class="bh-field">入学年级<select v-model="dialog.admissionYear" class="bh-input" aria-label="入学年级" :disabled="dialog.busy"><option value="">未填写年级</option><option v-for="year in admissionYears" :key="year" :value="String(year)">{{ year }}级</option><option v-if="dialog.admissionYear && !admissionYears.includes(Number(dialog.admissionYear))" :value="dialog.admissionYear">{{ dialog.admissionYear }}级</option></select></label>
      </template>
      <template v-if="dialog.mode==='edit-appointment'"><p><strong>{{ placementMember?.name }}</strong> · {{ detail?.organization.name }} / {{ departmentName(placementMember?.departmentId ?? null) }}</p><label class="bh-field">岗位名称<input v-model="dialog.positionTitle" class="bh-input" required maxlength="100" placeholder="例如：会长、部长、干事" aria-label="岗位名称"></label><label class="bh-field">权限角色<select v-model="dialog.role" class="bh-input" aria-label="权限角色"><option value="member">成员</option><option v-if="isOrgLeader" value="organization_leader">组织负责人</option></select></label><label class="bh-field">入学年级<select v-model="dialog.admissionYear" class="bh-input" aria-label="入学年级" :disabled="dialog.busy"><option value="">未填写年级</option><option v-for="year in admissionYears" :key="year" :value="String(year)">{{ year }}级</option><option v-if="dialog.admissionYear && !admissionYears.includes(Number(dialog.admissionYear))" :value="dialog.admissionYear">{{ dialog.admissionYear }}级</option></select><small>补录入学年份，与任职学年分别记录。</small></label><p class="dialog-hint is-danger">权限角色决定可访问和管理的范围；岗位名称仅用于展示。只改岗位名称会保留当前任职；部门或权限角色变化时，原任职结束并保留贡献，新任职按所选范围生效。调整本人权限可能退出编辑模式。</p></template>
      <template v-if="dialog.mode==='member-department' || dialog.mode==='remove-member'"><p><strong>{{ placementMember?.name }}</strong> · {{ placementMember ? memberRole(placementMember) : '' }} · {{ detail?.organization.name }} / {{ departmentName(placementMember?.departmentId ?? null) }}</p><p class="dialog-hint" :class="{'is-danger':dialog.mode==='remove-member'}">{{ dialog.mode==='remove-member' ? '此操作仅结束上方这一份任职，并立即撤销它对应的访问和管理权限。历史贡献及其他任职继续保留。若这是最后一位组织负责人，将使组织暂时没有总负责人，请先安排继任或确认结束。结束本人任职后将重新确认访问权限。' : '仅调整当前选中的任职；原部门对应权限立即撤销，按目标部门重新确定。历史贡献、评价和其他任职继续保留。' }}</p></template>
      <label v-if="isCurrentYear && ['edit-person','edit-appointment','member-department'].includes(dialog.mode)" class="bh-field">{{ dialog.mode==='member-department' ? '目标部门' : '所属部门' }}<select v-model="dialog.targetId" class="bh-input" aria-label="目标部门" :disabled="dialog.busy"><option v-if="isOrgLeader" value="">{{ detail?.organization.name }}（组织直属）</option><option v-for="department in manageableDepartments" :key="department.id" :value="department.id">{{ departmentLocation(department.id) }}</option></select></label>
      <template v-if="dialog.mode==='revoke-access'"><p><strong>{{ placementMember?.name }}</strong> · {{ detail?.organization.name }}<template v-if="revocation?.departmentId"> / {{ departmentLocation(revocation.departmentId) }}</template></p><p class="dialog-hint is-danger">将结束以下 {{ revocation?.appointments.length || 0 }} 份有效任职，撤销此范围内的访问和管理权限。历史姓名、足迹、评价及附件保留，范围外的任职不受影响。</p><ul class="revocation-list"><li v-for="appointment in revocation?.appointments" :key="appointment.id"><strong>{{ appointment.positionTitle || ROLE_LABEL[appointment.role] }}</strong> · {{ departmentLocation(appointment.departmentId || '') || detail?.organization.name+'（直属）' }}<small>{{ ROLE_LABEL[appointment.role] }}</small></li></ul><p v-if="revocation?.endsOwnAccess" class="bh-error">这会结束你本人在此范围的任职，操作后将立即重新确认访问资格。</p><p v-if="revocation?.lastOrganizationLeader" class="bh-error">将使组织暂时没有总负责人，请先安排继任或确认移出。</p></template>
      <label v-if="dialog.mode==='org-desc'" class="bh-field">组织介绍<textarea v-model="dialog.description" required maxlength="2000" rows="5" :disabled="dialog.busy"></textarea></label><label v-if="['add-root','add-child','rename'].includes(dialog.mode)" class="bh-field">部门名称<input v-model="dialog.name" class="bh-input" required maxlength="200" :disabled="dialog.busy"></label><p v-if="dialog.mode==='add-root' || dialog.mode==='add-child'" class="dialog-hint">将在「{{ dialog.mode==='add-root' ? detail?.organization.name : departmentName(dialog.departmentId) }}」下新增子部门。</p><label v-if="dialog.mode==='move'" class="bh-field">新的上级部门<select v-model="dialog.targetId" class="bh-input" :disabled="dialog.busy"><option v-if="isOrgLeader" value="">{{ detail?.organization.name }}（组织直属）</option><option v-for="candidate in moveCandidates" :key="candidate.id" :value="candidate.id">{{ departmentLocation(candidate.id) }}</option></select></label><p v-if="dialog.mode==='delete'" class="dialog-hint is-danger">{{ deleteSummary }}</p><p v-if="dialog.error" class="bh-error" role="alert">{{ dialog.error }}</p><div class="dialog-actions"><button type="button" class="bh-button" :disabled="dialog.busy" @click="closeDialog">取消</button><button type="submit" class="bh-button is-primary" :disabled="dialog.busy || !placementChanged || (dialog.mode==='revoke-access' && !revocation?.appointments.length)">{{ dialog.busy ? '保存中…' : dialog.mode==='remove-member' ? '确认结束任职' : dialog.mode==='revoke-access' ? '确认移出' : dialog.mode==='delete' ? '确认删除' : dialog.mode==='member-department' || dialog.mode==='edit-appointment' ? '确认调整' : '保存' }}</button></div>
    </form></dialog>
  </div>
</template>

<style scoped>
.atlas-page{min-width:0;max-width:100%;overflow-wrap:anywhere}.atlas-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin-bottom:22px}.atlas-heading .bh-lead{max-width:700px;font-size:13px;margin-top:8px}.atlas-heading-actions,.atlas-toolbar,.scope-filters{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.atlas-heading-actions{justify-content:flex-end}.atlas-toolbar{justify-content:space-between;margin-bottom:18px}.primary-toolbar{padding:12px 0;border-bottom:1px solid var(--bh-line)}.scope-filters{gap:18px}.view-switch{display:flex;padding:4px;background:#edf3fb;border-radius:9px;gap:4px;margin-left:auto}.view-switch button{border:0;background:transparent;border-radius:6px;padding:8px 16px;color:var(--bh-muted);cursor:pointer;font:inherit;font-size:13px}.view-switch button[aria-pressed=true]{background:#fff;color:var(--bh-blue);box-shadow:0 1px 5px #20446a13;font-weight:600}.term-filter{font-size:12px;color:var(--bh-muted);display:flex;align-items:center;gap:8px;max-width:100%}.term-filter select{font:inherit;color:var(--bh-ink);padding:8px;border:1px solid var(--bh-line);border-radius:7px;background:#fff;max-width:100%;min-width:0}.scope-breadcrumbs{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin:8px 0 18px;font-size:13px;color:var(--bh-muted)}.scope-breadcrumbs a{color:var(--bh-blue);text-decoration:none}.scope-breadcrumbs [aria-current]{color:var(--bh-ink);font-weight:600}.edit-mode-banner,.snapshot-note{padding:10px 14px;border:1px solid #c4d7fa;background:#edf4ff;border-radius:9px;font-size:12px;color:var(--bh-blue);line-height:1.8}.atlas-search{display:flex;align-items:center;gap:10px;width:min(100%,330px);border-bottom:1px solid var(--bh-line);padding:7px 2px}.atlas-search>span{font-size:24px;color:var(--bh-muted)}.atlas-search input{background:none;border:0;outline:0;min-width:0;width:100%;color:var(--bh-ink);font:inherit;font-size:13px}.atlas-search:focus-within{border-color:var(--bh-blue)}.atlas-layout{min-width:0}.scope-panel,.activity-overview{min-width:0;border:1px solid var(--bh-line);border-radius:15px;background:#fff;padding:26px 22px 30px}.scope-root{min-width:min(290px,100%);max-width:620px;box-sizing:border-box;border:1px solid #a8c6ed;border-top:3px solid var(--bh-blue);border-radius:13px;padding:20px 24px 16px;background:#f5f9ff;text-align:center}.scope-kind{font-size:11px;color:var(--bh-blue)}.scope-root h2{font-size:24px;line-height:1.45;margin:6px 0 14px;color:var(--bh-ink)}.scope-leaders{display:flex;justify-content:center;gap:8px;flex-wrap:wrap}.leader-chip{display:flex;align-items:center;justify-content:center;gap:7px;border:1px solid #d2e1f6;border-radius:7px;background:#fff;color:var(--bh-ink);padding:8px 10px;cursor:pointer;font:inherit;font-size:13px;flex-wrap:wrap}.leader-chip small{font-size:11px;color:var(--bh-muted)}.node-tag{display:inline-block;color:var(--bh-blue);font-size:10px;line-height:1.5;letter-spacing:.3px}.leader-chip .node-tag{padding:2px 5px;border-radius:3px;background:#eaf2ff}.no-leader{font-size:12px;color:var(--bh-muted)}.scope-count{font-size:11px;color:var(--bh-muted);margin:14px 0 0}.cohort-card{min-width:0;border:1px solid #dce6f4;background:#fff;border-radius:10px;overflow:hidden}.cohort-heading{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px;background:#f2f7ff;border-bottom:1px solid #dce6f4}.cohort-heading h3{margin:0;font-size:14px;color:var(--bh-ink)}.cohort-heading span{font-size:11px;color:var(--bh-muted)}.cohort-members{display:flex;flex-direction:column;gap:0;list-style:none;margin:0;padding:0}.cohort-members>li+li{border-top:1px solid #edf1f7}.cohort-members .member-chip{border:0;border-radius:0}.member-chip{display:flex;width:100%;align-items:center;gap:12px;min-width:0;border:1px solid #dce6f4;background:#fff;border-radius:10px;padding:17px 14px;text-align:left;color:var(--bh-ink);cursor:pointer;box-sizing:border-box}.member-summary{min-width:0;flex:1}.member-chip b{display:block;font-size:14px;font-weight:600;margin-top:3px}.member-chip small{display:block;font-size:11px;line-height:1.6;color:var(--bh-muted);margin-top:4px}.member-chip:hover,.member-chip.selected{border-color:var(--bh-blue);background:#f5f9ff}.member-avatar{width:34px;height:34px;border-radius:10px;color:#fff;display:grid;place-items:center;font-size:11px;flex-shrink:0}.entry-arrow{color:var(--bh-blue);font-size:16px}.department-card{box-sizing:border-box;min-width:0;border:1px solid #dce6f4;background:#f9fbff;border-radius:10px;overflow:hidden}.department-entry{width:100%;display:flex;align-items:center;text-align:left;gap:12px;background:transparent;color:var(--bh-ink);padding:17px 14px;border:0;cursor:pointer}.department-entry>span:nth-child(2){flex:1;min-width:0}.department-entry strong{display:block;font-size:14px;margin-top:3px}.department-entry small{display:block;margin-top:7px;color:var(--bh-muted);font-size:11px;line-height:1.6}.department-mark{width:34px;height:34px;border:1px solid #d1e0f5;border-radius:8px;background:#fff;color:var(--bh-blue);font-size:13px;display:grid;place-items:center;flex-shrink:0}.dept-tools{display:flex;gap:6px;flex-wrap:wrap;padding:0 12px 12px}.dept-tools.root-tools{padding:14px 0 0;justify-content:center}.dept-tools button{border:1px solid var(--bh-line);background:#fff;border-radius:5px;padding:6px 8px;font-size:11px;color:var(--bh-muted);cursor:pointer}.dept-tools button:hover{border-color:var(--bh-blue);color:var(--bh-blue)}.is-danger{color:#a6463a!important}.member-tools{display:flex;gap:6px;flex-wrap:wrap;padding:8px 12px 10px;border-top:1px dashed #e4ebf5;background:#fbfdff}.member-tools button{border:1px solid var(--bh-line);background:#fff;border-radius:5px;padding:5px 9px;font-size:11px;color:var(--bh-muted);cursor:pointer}.member-tools button:hover{border-color:var(--bh-blue);color:var(--bh-blue)}.scope-empty{font-size:12px;color:var(--bh-muted);line-height:1.9;padding:15px;background:#fafbfd;border-radius:8px;margin:18px 0 0}.inspector-backdrop{position:fixed;inset:0;z-index:150;background:#10295040;display:flex;justify-content:flex-end;align-items:center;padding:20px;box-sizing:border-box}.graph-inspector{width:min(370px,100%);max-height:calc(100dvh - 40px);overflow-y:auto;box-sizing:border-box;border:1px solid var(--bh-line);background:#fff;border-radius:15px;padding:26px;box-shadow:0 15px 60px #10295033;outline:0}.inspector-close{float:right;border:0;background:none;font-size:25px;color:var(--bh-muted);cursor:pointer;padding:0 4px}.graph-inspector h2{font-size:25px;margin:15px 0 7px}.inspector-role,.inspector-note{font-size:12px;color:var(--bh-muted);line-height:1.8}.member-meta{display:grid;gap:12px;margin:18px 0;padding:18px 0;border-block:1px solid #edf1f7}.member-meta div{display:flex;font-size:12px;gap:12px;justify-content:space-between}.member-meta dt{color:var(--bh-muted);flex-shrink:0}.member-meta dd{margin:0;text-align:right;line-height:1.6}.inspector-cta{width:100%;margin-bottom:8px;font-size:12px;box-sizing:border-box}.scope-heading{display:flex;align-items:end;justify-content:space-between;gap:16px;flex-wrap:wrap}
.scope-heading h2{font-size:20px;margin:0 0 8px}.scope-heading p{font-size:12px;color:var(--bh-muted);line-height:1.7;margin:0}.structure-dialog{position:fixed;inset:0;margin:auto;width:min(520px,calc(100vw - 32px));max-width:calc(100vw - 32px);max-height:calc(100dvh - 32px);overflow-y:auto;padding:24px;border:1px solid var(--bh-line);border-radius:14px;box-sizing:border-box;color:var(--bh-ink)}.structure-dialog::backdrop{background:#10295060}.dialog-form{display:grid;gap:14px;min-width:0}.dialog-form h2{font-size:18px;margin:0}.dialog-form p{font-size:13px;line-height:1.8;margin:0}.dialog-form select,.dialog-form textarea{width:100%;max-width:100%;box-sizing:border-box}.dialog-hint{font-size:12px!important;color:var(--bh-muted)}.dialog-actions{display:flex;justify-content:flex-end;gap:10px}.revocation-list{margin:0;padding:12px 12px 12px 28px;border:1px solid var(--bh-line);border-radius:8px;font-size:12px;line-height:1.8}.revocation-list small{display:block;color:var(--bh-muted)}:global(body:has(.structure-dialog[open])),:global(body:has(.inspector-backdrop)){overflow:hidden}button:focus-visible,a:focus-visible{outline:3px solid #2864df77;outline-offset:3px}
@media(max-width:600px){.atlas-heading{align-items:flex-start;flex-direction:column;gap:14px}.atlas-heading-actions{justify-content:flex-start}.scope-panel,.activity-overview{padding:20px 12px}.scope-root{padding:17px 12px;min-width:0;width:100%}.scope-root h2{font-size:22px}.atlas-toolbar{gap:14px}.scope-filters{width:100%;gap:10px}.term-filter{flex:1;min-width:0}.term-filter select{width:100%;flex:1}.view-switch{margin-left:auto}.scope-breadcrumbs{gap:7px}.inspector-backdrop{padding:12px}.graph-inspector{max-height:calc(100dvh - 24px);padding:22px}.scope-filters .term-filter:first-child{flex-basis:100%}}
</style>
