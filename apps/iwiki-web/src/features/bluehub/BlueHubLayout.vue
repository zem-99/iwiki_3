<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { currentSemester, heritageApi } from './api';
import { useHeritageSession } from './store';
import BlueHubIcon from './BlueHubIcon.vue';
import ModuleReturnBar from '@/components/ModuleReturnBar.vue';
import AiChatPanel from '@/components/AiChatPanel.vue';
import '@/styles/course-topic.css';
import '@/styles/topic-navigation.css';
import './bluehub.css';
import type { TestRolesState } from './types';
import { departmentPath, departmentLeaderLabel } from './department-path';

const session = useHeritageSession();
const route = useRoute();
const router = useRouter();
const main = ref<HTMLElement>();
const active = computed(() => String(route.name || ''));

const hasMembership = computed(() => session.state.memberships.some(item => !item.endedAt));

interface NavLink { name: string; label: string; icon: string }
const links = computed<NavLink[]>(() => {
  if (session.state.isTeacher) {
    const teacherLinks: NavLink[] = [
      { name: 'bluehub-organizations', label: '所有组织', icon: 'graph' },
      { name: 'bluehub-library', label: '传承书房', icon: 'book' },
      { name: 'bluehub-evaluations', label: '评测记录', icon: 'people' },
    ];
    if (session.state.isPlatformAdmin) teacherLinks.push({ name: 'bluehub-admin-roles', label: '角色引导', icon: 'people' });
    teacherLinks.push({ name: 'bluehub-profile', label: '个人主页', icon: 'people' });
    return teacherLinks;
  }
  const memberLinks: NavLink[] = [
    { name: 'bluehub-library', label: '传承书房', icon: 'book' },
  ];
  if (hasMembership.value) {
    memberLinks.push({ name: 'bluehub-atlas', label: '组织图谱', icon: 'graph' });
    memberLinks.push({ name: 'bluehub-person', label: '个人足迹', icon: 'people' });
  } else {
    memberLinks.push({ name: 'bluehub-join', label: '申请加入组织', icon: 'people' });
  }
  if (session.state.isPlatformAdmin) memberLinks.push({ name: 'bluehub-admin-roles', label: '角色引导', icon: 'graph' });
  memberLinks.push({ name: 'bluehub-profile', label: '个人主页', icon: 'people' });
  return memberLinks;
});

/** “个人足迹”需要 userId 参数，其余链接按名称跳转。 */
const ownOrganization = computed(() => {
  const active = session.state.memberships.filter(item => !item.endedAt);
  return active.find(item => item.organizationId === session.state.currentOrganizationId)?.organizationId
    || active[0]?.organizationId || session.state.memberships[0]?.organizationId || '';
});
const linkTo = (link: NavLink) => (link.name === 'bluehub-person'
  ? { name: 'bluehub-person', params: { userId: session.state.user.id }, query: { org: ownOrganization.value || undefined } }
  : { name: link.name });

const activeFor = (link: NavLink) => {
  if (active.value === link.name) return true;
  if (link.name === 'bluehub-library' && active.value === 'bluehub-document') return true;
  if (link.name === 'bluehub-atlas' && active.value === 'bluehub-activity') return true;
  if (link.name === 'bluehub-person' && ['bluehub-person', 'bluehub-join'].includes(active.value)) return true;
  if (link.name === 'bluehub-organizations' && active.value === 'bluehub-atlas') return session.state.isTeacher;
  return false;
};

const roleLabel = computed(() => {
  if (session.state.isTeacher) return '指导教师';
  const role = session.viewerRole.value;
  if (role === 'organization_leader') return '组织负责人';
  if (role === 'department_leader') {
    const leadership = session.activeMemberships.value.find(item => item.role === 'department_leader');
    return departmentLeaderLabel(session.state.departments, leadership?.departmentId ?? null);
  }
  if (role === 'member') return '成员';
  return session.state.isPlatformAdmin ? '平台管理员' : '未加入组织';
});

// ---- 测试身份切换（仅测试账号显示）：切换是服务端真实角色行变更，界面与真实角色完全一致。 ----
const testMenuOpen = ref(false);
const testState = ref<TestRolesState>();
const testBusy = ref('');
const testError = ref('');
const testOptions = computed(() => {
  const orgs = testState.value?.organizations ?? session.state.organizations;
  return [
    { key: 'teacher', label: '指导教师（全部组织）', group: '全局身份' },
    ...orgs.flatMap(org => [
      { key: `leader:${org.id}`, label: `${org.name} · 组织负责人`, group: org.name },
      { key: `member:${org.id}`, label: `${org.name} · 成员`, group: org.name },
      ...(testState.value?.departments ?? session.state.departments).filter(dept => dept.organizationId === org.id)
        .map(dept => ({ key: `department:${dept.id}`, label: `${org.name} · ${departmentPath(session.state.departments, dept.id)} · ${departmentLeaderLabel(session.state.departments, dept.id)}`, group: org.name })),
    ]),
    { key: 'clear', label: '恢复真实身份', group: '原有身份' },
  ];
});
const testActiveKey = computed(() => {
  const current = testState.value?.current ?? 'clear';
  if (current === 'clear') return session.state.isTeacher ? 'teacher' : 'clear';
  return current;
});
async function toggleTestMenu() {
  testMenuOpen.value = !testMenuOpen.value;
  if (!testMenuOpen.value) return;
  testError.value = '';
  try {
    testState.value = await heritageApi.testRoles();
  } catch (cause) {
    testError.value = cause instanceof Error ? cause.message : '身份列表载入失败，请重试。';
  }
}
async function pickTestRole(key: string) {
  if (testBusy.value) return;
  testBusy.value = key;
  testError.value = '';
  try {
    testState.value = await heritageApi.switchTestRole(key);
    await session.loadSession();
    testMenuOpen.value = false;
    if (key.startsWith('department:')) {
      const department = session.state.departments.find(item => item.id === key.slice('department:'.length));
      if (department) {
        session.setCurrentOrganization(department.organizationId);
        void router.push({ name: 'bluehub-atlas', params: { orgId: department.organizationId }, query: { department: department.id } });
      }
    } else if (key.startsWith('leader:') || key.startsWith('member:')) {
      const organizationId = key.slice(key.indexOf(':') + 1);
      session.setCurrentOrganization(organizationId);
      void router.push({ name: 'bluehub-atlas', params: { orgId: organizationId } });
    } else if (session.state.isTeacher) {
      void router.push({ name: 'bluehub-organizations' });
    } else if (session.state.memberships.some(item => !item.endedAt)) {
      void router.push({ name: 'bluehub-atlas' });
    } else {
      void router.push({ name: 'bluehub-join' });
    }
  } catch (cause) {
    testError.value = cause instanceof Error ? cause.message : '切换失败，请重试。';
  } finally {
    testBusy.value = '';
  }
}

// 页面决定组织上下文；页头不再提供另一个组织选择器。
watch(() => [route.params.orgId, route.query.org, session.state.loaded], () => {
  const organizationId = typeof route.params.orgId === 'string' ? route.params.orgId
    : typeof route.query.org === 'string' ? route.query.org : '';
  if (session.state.organizations.some(item => item.id === organizationId)) session.setCurrentOrganization(organizationId);
}, { immediate: true });

watch(() => route.path, async () => {
  await nextTick();
  main.value?.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
});

function refreshApprovals() {
  if (document.visibilityState !== 'hidden') void session.refreshPendingApprovalCount();
}
let approvalTimer: ReturnType<typeof setInterval>;
watch(() => route.fullPath, refreshApprovals);
onMounted(() => {
  void session.loadSession();
  approvalTimer = setInterval(refreshApprovals, 60_000);
  window.addEventListener('focus', refreshApprovals);
  document.addEventListener('visibilitychange', refreshApprovals);
});
onBeforeUnmount(() => {
  clearInterval(approvalTimer);
  window.removeEventListener('focus', refreshApprovals);
  document.removeEventListener('visibilitychange', refreshApprovals);
});
</script>

<template>
  <div class="bh-app">
    <a class="bh-skip" href="#bh-main">跳到主要内容</a>
    <header class="bh-header">
      <span class="bh-module-title">学生组织传承库</span>
      <div class="bh-session">
        <span class="bh-semester"><i/>{{ currentSemester() }}</span>
        <template v-if="session.state.testAccount">
          <button class="bh-test-trigger" :aria-expanded="testMenuOpen" aria-haspopup="menu" @click="toggleTestMenu" @keydown.escape="testMenuOpen = false">
            <span class="bh-avatar bh-avatar--small">{{ session.state.user.name.slice(-2, -1) || '同' }}</span>
            <span class="bh-identity"><strong>{{ session.state.user.name }}</strong><small>{{ roleLabel }}</small></span>
            <span aria-hidden="true">▾</span>
          </button>
          <div v-if="testMenuOpen" class="bh-test-layer" @click.self="testMenuOpen = false" @keydown.escape="testMenuOpen = false">
            <div class="bh-test-menu" role="menu" aria-label="测试身份切换">
              <p class="bh-test-heading">测试身份切换</p>
              <p v-if="testError" class="bh-test-note is-error" role="alert">{{ testError }}</p>
              <p v-else-if="!testState" class="bh-test-note" role="status">正在载入身份列表…</p>
              <template v-for="(option, index) in testOptions" :key="option.key">
              <p v-if="index === 0 || option.group !== testOptions[index - 1]?.group" class="bh-test-heading bh-test-group">{{ option.group }}</p>
              <button role="menuitemradio" :aria-checked="option.key === testActiveKey"
                class="bh-test-option" :class="{ 'is-active': option.key === testActiveKey }" :disabled="Boolean(testBusy)" @click="pickTestRole(option.key)">
                <span aria-hidden="true">{{ option.key === testActiveKey ? '✓' : '' }}</span>{{ option.label }}
              </button>
              </template>
            </div>
          </div>
        </template>
        <template v-else>
          <span class="bh-avatar bh-avatar--small">{{ session.state.user.name.slice(-2, -1) || '同' }}</span>
          <span class="bh-identity"><strong>{{ session.state.user.name }}</strong><small>{{ roleLabel }}</small></span>
        </template>
      </div>
    </header>
    <ModuleReturnBar />
    <div class="bh-shell">
      <aside class="bh-sidebar" aria-label="学生组织传承库">
        <div class="topic-navigation__heading">
          <span class="topic-navigation__icon"><BlueHubIcon name="people" :size="18" /></span>
          <div><strong>学生组织传承库</strong><small>软件工程学院</small></div>
        </div>
        <nav class="bh-rail" aria-label="传承库导航">
          <RouterLink v-for="link in links" :key="link.name" :to="linkTo(link)" :class="{ 'is-active': activeFor(link) }" :aria-current="activeFor(link) ? 'page' : undefined"><BlueHubIcon :name="link.icon" :size="17"/><span>{{ link.label }}</span><span v-if="link.name==='bluehub-profile' && session.state.pendingApprovalCount" class="bh-notification-badge" :aria-label="`${session.state.pendingApprovalCount} 条待审批`">{{session.state.pendingApprovalCount}}</span></RouterLink>
        </nav>
      </aside>
      <main id="bh-main" ref="main" tabindex="-1" class="bh-main">
        <div v-if="session.state.loading && !session.state.loaded" class="bh-empty" role="status"><h2>正在载入传承库…</h2><p>正在确认你的组织身份与权限。</p></div>
        <p v-else-if="session.state.error && !session.state.loaded" class="bh-error" role="alert">{{ session.state.error }} <button class="bh-button is-soft" @click="session.loadSession()">重试</button></p>
        <RouterView v-else-if="session.state.loaded" v-slot="{ Component }">
          <Transition name="bh-page" mode="out-in"><component :is="Component" :key="route.path" /></Transition>
        </RouterView>
      </main>
    </div>
    <AiChatPanel placement="float" />
  </div>
</template>

<style scoped>
.bh-test-group{padding-top:12px;margin-top:5px;border-top:1px solid var(--bh-line);font-weight:600}.bh-test-group:first-of-type{border-top:0}
</style>
