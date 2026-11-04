<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { usePartySession } from './store';
import PartyIcon from './PartyIcon.vue';
import ModuleReturnBar from '@/components/ModuleReturnBar.vue';
import AiChatPanel from '@/components/AiChatPanel.vue';
import '@/styles/course-topic.css';
import '@/styles/topic-navigation.css';
import './party.css';

const session = usePartySession();
const route = useRoute();
const main = ref<HTMLElement>();
const active = computed(() => String(route.name || ''));

interface NavLink { name: string; label: string; icon: string }

/** 按角色出导航：老师无个人足迹；访客只有申请入口（PRD 权限分层）。 */
const links = computed<NavLink[]>(() => {
  const all: NavLink[] = [{ name: 'party-organization', label: '党团组织', icon: 'people' }];
  if (session.isActiveMember.value) {
    all.push({ name: 'party-atlas', label: '活动图谱', icon: 'atlas' });
    if (session.state.role !== 'teacher') {
      all.push({ name: 'party-me', label: '我的足迹', icon: 'trail' });
    }
  }
  if (session.isReviewer.value) all.push({ name: 'party-review', label: '审批中心', icon: 'check' });
  all.push({ name: 'party-messages', label: '消息', icon: 'mail' });
  if (session.state.role === 'guest') all.push({ name: 'party-apply', label: '申请加入', icon: 'flag' });
  return all;
});

/** “我的足迹”需要自己的 userId，其余按名称跳转。 */
const linkTo = (link: NavLink) => (link.name === 'party-me'
  ? { name: 'party-member', params: { userId: session.state.user.id } }
  : { name: link.name });

const activeFor = (link: NavLink) => {
  if (active.value === link.name) return true;
  if (link.name === 'party-organization' && active.value === 'party-home') return true;
  if (link.name === 'party-me' && ['party-member', 'party-apply'].includes(active.value)) return true;
  return false;
};

// 路由切换后刷新未读角标与申请状态（轻量 session 调用）。
watch(() => route.path, async () => {
  await nextTick();
  main.value?.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (session.state.loaded) void session.refreshCounters();
});

onMounted(() => {
  void session.loadSession();
});
</script>

<template>
  <div class="pa-app">
    <a class="pa-skip" href="#pa-main">跳到主要内容</a>
    <header class="pa-header">
      <span class="pa-module-title">党务板块</span>
      <div class="pa-session">
        <span class="pa-semester"><i/>{{ new Date().getFullYear() }} 学年</span>
        <span class="pa-avatar pa-avatar--small">{{ session.state.user.name.slice(-2, -1) || '党' }}</span>
        <span class="pa-identity"><strong>{{ session.state.user.name }}</strong><small>{{ session.roleLabel.value }}</small></span>
      </div>
    </header>
    <ModuleReturnBar />
    <div class="pa-shell">
      <aside class="pa-sidebar" aria-label="党务板块">
        <div class="topic-navigation__heading">
          <span class="topic-navigation__icon"><PartyIcon name="flag" :size="18" /></span>
          <div><strong>党务板块</strong><small>党团事务 · 活动图谱</small></div>
        </div>
        <nav class="pa-rail" aria-label="党务导航">
          <RouterLink v-for="link in links" :key="link.name" :to="linkTo(link)" :class="{ 'is-active': activeFor(link) }" :aria-current="activeFor(link) ? 'page' : undefined">
            <PartyIcon :name="link.icon" :size="17"/><span>{{ link.label }}</span>
            <span v-if="link.name === 'party-messages' && session.state.unreadMessages > 0" class="pa-badge">{{ session.state.unreadMessages > 99 ? '99+' : session.state.unreadMessages }}</span>
          </RouterLink>
        </nav>
      </aside>
      <main id="pa-main" ref="main" tabindex="-1" class="pa-main">
        <div v-if="session.state.loading && !session.state.loaded" class="pa-empty" role="status"><h2>正在载入党务板块…</h2><p>正在确认你的组织身份与权限。</p></div>
        <p v-else-if="session.state.error && !session.state.loaded" class="pa-error" role="alert">{{ session.state.error }} <button class="pa-button is-soft" @click="session.loadSession()">重试</button></p>
        <RouterView v-else-if="session.state.loaded" v-slot="{ Component }">
          <Transition name="pa-page" mode="out-in"><component :is="Component" :key="route.path" /></Transition>
        </RouterView>
      </main>
    </div>
    <AiChatPanel placement="float" />
  </div>
</template>
