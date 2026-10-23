/** 传承库会话状态：全部来自 /api/heritage/bootstrap，浏览器只保存服务器发的角色。 */
import { reactive, computed } from 'vue';
import { heritageApi } from './api';
import { isWithinDepartment } from './department-path';
import type {
  Application,
  ArchivedPerson,
  BootstrapPayload,
  Department,
  Membership,
  Organization,
  ViewerRole,
} from './types';

interface HeritageSessionState {
  loaded: boolean;
  loading: boolean;
  error: string;
  user: { id: string; name: string };
  realName: string;
  admissionYear: number | null;
  isTeacher: boolean;
  isPlatformAdmin: boolean;
  /** 测试账号：右上角头像出现「测试身份切换」菜单。 */
  testAccount: boolean;
  organizations: Organization[];
  departments: Department[];
  memberships: Membership[];
  applications: Application[];
  pendingApprovalCount: number;
  linkedProfiles: ArchivedPerson[];
  /** 当前组织上下文：默认取第一个任职组织，可切换（PRD：多任职要选当前组织）。 */
  currentOrganizationId: string;
}

const state = reactive<HeritageSessionState>({
  loaded: false,
  loading: false,
  error: '',
  user: { id: '', name: '' },
  realName: '',
  admissionYear: null as number | null,
  isTeacher: false,
  isPlatformAdmin: false,
  testAccount: false,
  organizations: [],
  departments: [],
  memberships: [],
  applications: [],
  pendingApprovalCount: 0,
  linkedProfiles: [],
  currentOrganizationId: '',
});

let approvalCountGeneration = 0;
function setPendingApprovalCount(count: number) {
  approvalCountGeneration++;
  state.pendingApprovalCount = Number.isSafeInteger(count) && count > 0 ? count : 0;
}
async function refreshPendingApprovalCount() {
  if (!state.loaded) return;
  const current = ++approvalCountGeneration;
  try {
    const result = await heritageApi.pendingApprovalCount();
    if (current === approvalCountGeneration) setPendingApprovalCount(result.count);
  } catch { /* 角标刷新失败时保留上次有效数量，不阻断当前页面。 */ }
}
function applyBootstrap(payload: BootstrapPayload) {
  setPendingApprovalCount(payload.pendingApprovalCount ?? 0);
  state.user = payload.user;
  state.realName = payload.realName ?? payload.memberships.find(item => item.displayName)?.displayName ?? '';
  state.admissionYear = payload.admissionYear ?? null;
  state.isTeacher = payload.permissions.isTeacher;
  state.isPlatformAdmin = payload.permissions.isPlatformAdmin;
  state.testAccount = payload.permissions.testAccount === true;
  state.organizations = payload.organizations;
  state.departments = payload.departments;
  state.memberships = payload.memberships;
  state.applications = payload.applications;
  state.linkedProfiles = payload.linkedProfiles ?? [];
  if (!state.organizations.some(item => item.id === state.currentOrganizationId)) {
    state.currentOrganizationId = state.memberships.find(item => !item.endedAt)?.organizationId
      ?? state.linkedProfiles[0]?.organizationId ?? state.organizations[0]?.id ?? '';
  }
  state.loaded = true;
  state.error = '';
}

async function loadSession(): Promise<void> {
  if (state.loading) return;
  state.loading = true;
  state.error = '';
  try {
    applyBootstrap(await heritageApi.bootstrap());
  } catch (cause) {
    state.error = cause instanceof Error ? cause.message : '传承库载入失败，请稍后重试。';
  } finally {
    state.loading = false;
  }
}

/** 我的当前组织内的有效任职（多任职取其一）。 */
const activeMemberships = computed(() =>
  state.memberships.filter(item => !item.endedAt && item.organizationId === state.currentOrganizationId),
);

/** 界面角色：教师优先（可看全部组织），否则按本组织最高任职。 */
const viewerRole = computed<ViewerRole>(() => {
  if (state.isTeacher) return 'teacher';
  const roles = activeMemberships.value.map(item => item.role);
  if (roles.includes('organization_leader')) return 'organization_leader';
  if (roles.includes('department_leader')) return 'department_leader';
  if (roles.length) return 'member';
  return state.isPlatformAdmin ? 'member' : 'guest';
});

const organizationName = (organizationId: string) =>
  state.organizations.find(item => item.id === organizationId)?.name ?? '';

const departmentName = (departmentId: string | null) =>
  departmentId ? state.departments.find(item => item.id === departmentId)?.name ?? '' : '';

const departmentsOf = (organizationId: string) =>
  state.departments.filter(item => item.organizationId === organizationId);

function setCurrentOrganization(organizationId: string) {
  state.currentOrganizationId = organizationId;
}

function canManageDepartment(organizationId: string, departmentId: string | null): boolean {
  return state.memberships.some(item => !item.endedAt && item.organizationId === organizationId
    && (item.role === 'organization_leader' || (item.role === 'department_leader' && Boolean(item.departmentId)
      && isWithinDepartment(state.departments, item.departmentId!, departmentId))));
}

export function useHeritageSession() {
  return {
    state,
    loadSession,
    refreshPendingApprovalCount,
    activeMemberships,
    viewerRole,
    organizationName,
    departmentName,
    departmentsOf,
    setCurrentOrganization,
    canManageDepartment,
  };
}
