<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { currentSemester } from './api';
import { useHeritageSession } from './store';
import BlueHubIcon from './BlueHubIcon.vue';
import ModuleReturnBar from '@/components/ModuleReturnBar.vue';
import '@/styles/course-topic.css';
import '@/styles/topic-navigation.css';
import './bluehub.css';

const session = useHeritageSession();
const route = useRoute();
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
    return teacherLinks;
  }
  const memberLinks: NavLink[] = [{ name: 'bluehub-library', label: '传承书房', icon: 'book' }];
  if (hasMembership.value) {
    memberLinks.push({ name: 'bluehub-atlas', label: '组织图谱', icon: 'graph' });
    memberLinks.push({ name: 'bluehub-person', label: '个人足迹', icon: 'people' });
  } else {
    memberLinks.push({ name: 'bluehub-join', label: '申请加入组织', icon: 'people' });
  }
  if (session.state.isPlatformAdmin) memberLinks.push({ name: 'bluehub-admin-roles', label: '角色引导', icon: 'graph' });
  return memberLinks;
});

/** “个人足迹”需要 userId 参数，其余链接按名称跳转。 */
const linkTo = (link: NavLink) => (link.name === 'bluehub-person'
  ? { name: 'bluehub-person', params: { userId: session.state.user.id } }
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
  if (role === 'department_leader') return '部门负责人';
  if (role === 'member') return '成员';
  return session.state.isPlatformAdmin ? '平台管理员' : '未加入组织';
});

watch(() => route.path, async () => {
  await nextTick();
  main.value?.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
});

onMounted(() => {
  void session.loadSession();
});
</script>

<template>
  <div class="bh-app">
    <a class="bh-skip" href="#bh-main">跳到主要内容</a>
    <header class="bh-header">
      <span class="bh-module-title">学生组织传承库</span>
      <div class="bh-session">
        <span class="bh-semester"><i/>{{ currentSemester() }}</span>
        <label v-if="session.state.memberships.length || session.state.isTeacher" class="bh-org">
          <span class="bh-sr-only">当前组织</span>
          <select :value="session.state.currentOrganizationId" @change="session.setCurrentOrganization((($event.target) as HTMLSelectElement).value)">
            <option v-for="org in session.state.organizations" :key="org.id" :value="org.id">{{ org.name }}</option>
          </select>
        </label>
        <span class="bh-avatar bh-avatar--small">{{ session.state.user.name.slice(-2, -1) || '同' }}</span>
        <span class="bh-identity"><strong>{{ session.state.user.name }}</strong><small>{{ roleLabel }}</small></span>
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
          <RouterLink v-for="link in links" :key="link.name" :to="linkTo(link)" :class="{ 'is-active': activeFor(link) }" :aria-current="activeFor(link) ? 'page' : undefined"><BlueHubIcon :name="link.icon" :size="17"/><span>{{ link.label }}</span></RouterLink>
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
  </div>
</template>
