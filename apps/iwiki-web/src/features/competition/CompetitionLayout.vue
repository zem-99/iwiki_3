<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useCompetitionStore } from './store';
import CompetitionIcon from './CompetitionIcon.vue';
import ModuleReturnBar from '@/components/ModuleReturnBar.vue';
import '@/styles/course-topic.css';
import '@/styles/topic-navigation.css';
import './competition.css';

const store = useCompetitionStore();
const route = useRoute();
const main = ref<HTMLElement>();
const active = computed(() => String(route.name || ''));

/** 板块三栏（PRD）：竞赛活动 / 组队广场 / 我的。 */
const links = [
  { name: 'competition-games', label: '竞赛活动', icon: 'trophy' },
  { name: 'competition-square', label: '组队广场', icon: 'users' },
  { name: 'competition-me', label: '我的', icon: 'person' },
] as const;

const activeFor = (name: string) => {
  if (active.value === name) return true;
  // 详情/报名汇总归到“组队广场”；“我的”的子页面（编辑弹窗等）保持高亮。
  if (name === 'competition-square' && active.value === 'competition-post') return true;
  if (name === 'competition-square' && active.value === 'competition-signups') return true;
  if (name === 'competition-games' && active.value === 'competition-activity') return true;
  return false;
};

watch(() => route.path, async () => {
  await nextTick();
  main.value?.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (store.state.loaded) void store.refreshCounters();
});

onMounted(() => {
  void store.loadOverview();
});
</script>

<template>
  <div class="ct-app">
    <a class="ct-skip" href="#ct-main">跳到主要内容</a>
    <header class="ct-header">
      <span class="ct-module-title">竞赛与组队</span>
      <div class="ct-session">
        <span class="ct-semester"><i/>{{ new Date().getFullYear() }} 学年</span>
        <span class="ct-avatar">竞</span>
      </div>
    </header>
    <ModuleReturnBar />
    <div class="ct-shell">
      <aside class="ct-sidebar" aria-label="竞赛与组队板块">
        <div class="topic-navigation__heading">
          <span class="topic-navigation__icon"><CompetitionIcon name="trophy" :size="18" /></span>
          <div><strong>竞赛与组队</strong><small>赛事信息 · 组队招募</small></div>
        </div>
        <nav class="ct-rail" aria-label="竞赛与组队导航">
          <RouterLink v-for="link in links" :key="link.name" :to="{ name: link.name }" :class="{ 'is-active': activeFor(link.name) }" :aria-current="activeFor(link.name) ? 'page' : undefined">
            <CompetitionIcon :name="link.icon" :size="17" /><span>{{ link.label }}</span>
            <span v-if="link.name === 'competition-me' && store.state.unreadMessages > 0" class="ct-badge">{{ store.state.unreadMessages > 99 ? '99+' : store.state.unreadMessages }}</span>
          </RouterLink>
        </nav>
      </aside>
      <main id="ct-main" ref="main" tabindex="-1" class="ct-main">
        <p v-if="store.state.error && !store.state.loaded" class="ct-error" role="alert">{{ store.state.error }} <button class="ct-button is-soft" @click="store.loadOverview()">重试</button></p>
        <RouterView v-slot="{ Component }">
          <Transition name="ct-page" mode="out-in"><component :is="Component" :key="route.fullPath" /></Transition>
        </RouterView>
      </main>
    </div>
  </div>
</template>
