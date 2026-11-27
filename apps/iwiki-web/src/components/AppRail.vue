<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { isPersonalSpace } from '@/composables/wiki/permission';
import { IWIKI_LOGO_URL } from '@/config/brand';
import {
  NAV_ICON_ASSIGNMENTS,
  NAV_ICON_DOCUMENTS,
  NAV_ICON_FORMS,
  NAV_ICON_HOME,
  NAV_ICON_SETTINGS,
  NAV_ICON_SPACES,
  NAV_ICON_STROKE_WIDTH,
  NAV_ICON_TEAMS,
  type NavIcon,
} from '@/constants/nav-icons';

const route = useRoute();
const router = useRouter();
const wiki = useWikiStore();

interface RailItem {
  key: string;
  label: string;
  to: string;
  icon: NavIcon;
  /** 平台设置与常规入口之间加一条分隔线 */
  dividerBefore?: boolean;
}

/** 一级导航：只放「去哪」，搜索/通知/账号都收敛到顶栏，避免重复入口 */
const items = computed<RailItem[]>(() => {
  const list: RailItem[] = [
    { key: 'home', label: '首页', to: 'home', icon: NAV_ICON_HOME },
    { key: 'spaces', label: '知识库', to: 'spaces', icon: NAV_ICON_SPACES },
    { key: 'my-documents', label: '我的文档', to: 'my-documents', icon: NAV_ICON_DOCUMENTS },
    { key: 'assignments', label: '收集', to: 'my-assignments', icon: NAV_ICON_ASSIGNMENTS },
    { key: 'forms', label: '表单', to: 'forms', icon: NAV_ICON_FORMS },
    { key: 'teams', label: '用户组', to: 'teams', icon: NAV_ICON_TEAMS },
  ];
  if (wiki.isPlatformAdmin) {
    list.push({
      key: 'admin',
      label: '平台设置',
      to: 'admin',
      icon: NAV_ICON_SETTINGS,
      dividerBefore: true,
    });
  }
  return list;
});

/** 文档相关路由都算「知识库」的激活态 */
const DOC_ROUTES = ['spaces', 'space', 'space-catalog', 'growth-experience', 'page', 'page-edit', 'page-conflict'];
/** 作业相关路由（全局入口与空间内作业页）都算「作业」的激活态 */
const ASSIGNMENT_ROUTES = ['my-assignments', 'space-assignments'];

/** 当前文档路由是否落在个人私密空间：是则高亮「我的文档」，避免被误读成文档归到了知识库 */
const routeInPersonalSpace = computed(() => {
  if (!DOC_ROUTES.includes(String(route.name))) return false;
  const spaceId = route.params.spaceId;
  if (typeof spaceId !== 'string') return false;
  const space = wiki.spaces.find((s) => s.id === spaceId);
  return Boolean(space && isPersonalSpace(space));
});

const isActive = (item: RailItem) => {
  if (item.key === 'spaces') return DOC_ROUTES.includes(String(route.name)) && !routeInPersonalSpace.value;
  if (item.key === 'my-documents') return route.name === 'my-documents' || routeInPersonalSpace.value;
  if (item.key === 'assignments') return ASSIGNMENT_ROUTES.includes(String(route.name));
  if (item.key === 'forms') return String(route.name).startsWith('form-') || route.name === 'forms';
  return route.name === item.to;
};

function go(item: RailItem) {
  router.push({ name: item.to });
}
</script>

<template>
  <nav class="app-rail" aria-label="主导航" data-onboarding-target="rail">
    <RouterLink to="/home" class="app-rail__brand" aria-label="iWiki 首页">
      <img :src="IWIKI_LOGO_URL" alt="iWiki" class="app-rail__logo" />
    </RouterLink>

    <div class="app-rail__group">
      <template v-for="item in items" :key="item.key">
        <span v-if="item.dividerBefore" class="app-rail__divider" aria-hidden="true" />

        <button
          type="button"
          class="app-rail__item"
          :class="{ 'app-rail__item--active': isActive(item) }"
          :aria-label="item.label"
          :aria-current="isActive(item) ? 'page' : undefined"
          @click="go(item)"
        >
          <svg
            width="20"
            height="20"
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
          <span class="app-rail__tip">{{ item.label }}</span>
        </button>
      </template>
    </div>
  </nav>
</template>

<style scoped>
.app-rail {
  width: var(--iwiki-rail-w);
  flex-shrink: 0;
  height: 100vh;
  max-height: 100vh;
  position: sticky;
  top: 0;
  align-self: flex-start;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  padding: 0.75rem 0 0.625rem;
  background: var(--iwiki-card);
  border-right: 1px solid var(--iwiki-border-subtle);
  z-index: 41;
}

.app-rail__brand {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: var(--iwiki-radius);
  margin-bottom: 0.5rem;
  flex-shrink: 0;
  transition: background var(--iwiki-duration) var(--iwiki-ease);
}
.app-rail__brand:hover { background: var(--iwiki-muted); }
.app-rail__logo { width: 1.5rem; height: 1.5rem; object-fit: contain; }

.app-rail__group {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.125rem;
  width: 100%;
}

.app-rail__divider {
  width: 1.5rem;
  height: 1px;
  margin: 0.375rem 0;
  background: var(--iwiki-border-subtle);
}

.app-rail__item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 2.5rem;
  height: 2.5rem;
  padding: 0;
  border: none;
  background: transparent;
  border-radius: var(--iwiki-radius);
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease);
}

.app-rail__item:hover {
  background: var(--iwiki-muted);
  color: var(--iwiki-fg);
}

.app-rail__item--active {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
.app-rail__item--active:hover {
  background: var(--iwiki-primary-soft-hover);
  color: var(--iwiki-primary);
}

/* 悬停浮出的名称提示 */
.app-rail__tip {
  position: absolute;
  left: calc(100% + 0.5rem);
  top: 50%;
  transform: translateY(-50%) scale(0.96);
  transform-origin: left center;
  padding: 0.25rem 0.5rem;
  background: rgba(31, 35, 41, 0.9);
  color: #fff;
  font-size: 0.75rem;
  line-height: 1.4;
  border-radius: var(--iwiki-radius-sm);
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--iwiki-duration) var(--iwiki-ease),
              transform var(--iwiki-duration) var(--iwiki-ease);
  z-index: 60;
}

.app-rail__item:hover .app-rail__tip,
.app-rail__item:focus-visible .app-rail__tip {
  opacity: 1;
  transform: translateY(-50%) scale(1);
}

.app-rail__item:focus-visible { outline: 2px solid var(--iwiki-primary); outline-offset: 2px; }

@media (max-width: 900px) {
  .app-rail { display: none; }
}
</style>
