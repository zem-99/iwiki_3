<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  NAV_ICON_DOCUMENTS,
  NAV_ICON_PROFILE,
  NAV_ICON_RESEARCH,
  NAV_ICON_RESEARCH_DIRECTIONS,
  NAV_ICON_RESEARCH_MEETINGS,
  NAV_ICON_RESEARCH_PROFESSORS,
  NAV_ICON_RESEARCH_PROJECTS,
  NAV_ICON_SPACES,
  NAV_ICON_STROKE_WIDTH,
  NAV_ICON_TEAMS,
  type NavIcon,
} from '@/constants/nav-icons';

/**
 * 移动端一级导航（对标飞书文档的底部标签栏）。
 * 桌面端的 AppRail 在 ≤900px 被隐藏，若不提供替代入口，手机上就无法在
 * 知识库 / 我的文档 / 用户组 / 个人设置 之间切换——只能看到当前空间的目录树。
 */
const route = useRoute();
const router = useRouter();

interface TabItem {
  key: string;
  label: string;
  to: string;
  icon: NavIcon;
}

const DOC_ROUTES = ['spaces', 'space', 'space-catalog', 'page', 'page-edit', 'page-conflict'];
const RESEARCH_TABS: TabItem[] = [
  { key: 'research-professors', label: '导师库', to: 'research-professors', icon: NAV_ICON_RESEARCH_PROFESSORS },
  { key: 'research-directions', label: '研究方向', to: 'research-directions', icon: NAV_ICON_RESEARCH_DIRECTIONS },
  { key: 'research-meetings', label: '组会橱窗', to: 'research-meetings', icon: NAV_ICON_RESEARCH_MEETINGS },
  { key: 'research-projects', label: '竞赛与项目', to: 'research-projects', icon: NAV_ICON_RESEARCH_PROJECTS },
];

const RESEARCH_ROUTE_NAMES = new Set(RESEARCH_TABS.map((item) => item.to));
const items = computed<TabItem[]>(() =>
  RESEARCH_ROUTE_NAMES.has(String(route.name))
    ? RESEARCH_TABS
    : [
        { key: 'spaces', label: '知识库', to: 'spaces', icon: NAV_ICON_SPACES },
        { key: 'my-documents', label: '我的文档', to: 'my-documents', icon: NAV_ICON_DOCUMENTS },
        { key: 'teams', label: '用户组', to: 'teams', icon: NAV_ICON_TEAMS },
        { key: 'profile', label: '我的', to: 'profile', icon: NAV_ICON_PROFILE },
        { key: 'research-space', label: '科研空间', to: 'research-professors', icon: NAV_ICON_RESEARCH },
      ]
);

function isActive(item: TabItem) {
  if (item.key === 'spaces') return DOC_ROUTES.includes(String(route.name));
  if (item.key === 'research-space') return RESEARCH_ROUTE_NAMES.has(String(route.name));
  if (item.key.startsWith('research-')) return route.name === item.to;
  return route.name === item.to;
}

function go(item: TabItem) {
  if (isActive(item)) return;
  router.push({ name: item.to });
}
</script>

<template>
  <nav class="mobile-tabbar" aria-label="主导航">
    <button
      v-for="item in items"
      :key="item.key"
      type="button"
      class="mobile-tabbar__item"
      :class="{ 'mobile-tabbar__item--active': isActive(item) }"
      :aria-label="item.label"
      :aria-current="isActive(item) ? 'page' : undefined"
      @click="go(item)"
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        :stroke-width="NAV_ICON_STROKE_WIDTH"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path v-for="(d, i) in item.icon.paths" :key="`p${i}`" :d="d" />
        <circle
          v-for="(c, i) in item.icon.circles ?? []"
          :key="`c${i}`"
          :cx="c.cx"
          :cy="c.cy"
          :r="c.r"
        />
      </svg>
      <span class="mobile-tabbar__label">{{ item.label }}</span>
    </button>
  </nav>
</template>

<style scoped>
.mobile-tabbar {
  display: none;
}

@media (max-width: 900px) {
  .mobile-tabbar {
    display: flex;
    align-items: stretch;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 42;
    background: var(--iwiki-card);
    border-top: 1px solid var(--iwiki-border-subtle);
    /* 触底留白：iOS 上让标签栏位于 Home 指示条之上 */
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
  .mobile-tabbar__item {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.125rem;
    height: 3rem;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--iwiki-muted-fg);
    font-family: inherit;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: color var(--iwiki-duration) var(--iwiki-ease);
  }
  .mobile-tabbar__item--active {
    color: var(--iwiki-primary);
  }
  .mobile-tabbar__label {
    font-size: 0.625rem;
    line-height: 1.2;
    letter-spacing: 0.01em;
  }
}
</style>
