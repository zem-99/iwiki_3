<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, type RouteLocationRaw } from 'vue-router';
import { useWikiUiStore } from '@/stores/wiki-ui';
import AppRail from '@/components/AppRail.vue';
import MobileTabBar from '@/components/MobileTabBar.vue';
import WikiHeader from '@/components/WikiHeader.vue';
import WikiTreeSidebar from '@/components/WikiTreeSidebar.vue';
import WikiInlineSearch from '@/components/WikiInlineSearch.vue';
import AiChatPanel from '@/components/AiChatPanel.vue';
import OnboardingGuide from '@/components/OnboardingGuide.vue';
import ProductRulesDialog from '@/components/ProductRulesDialog.vue';
import { useProductRules } from '@/composables/useProductRules';
import PageCreateMenu from '@/components/PageCreateMenu.vue';
import DraftResumeModal from '@/components/DraftResumeModal.vue';
import { useOnboardingStore } from '@/stores/onboarding';
import { useBuildWatcher } from '@/composables/useBuildWatcher';
import GrowthNavigation from '@/components/growth/GrowthNavigation.vue';
import OrganizationNavigation from '@/components/organization-work/OrganizationNavigation.vue';
import MilitaryNavigation from '@/components/military/MilitaryNavigation.vue';
import CourseNavigation from '@/components/course-resources/CourseNavigation.vue';
import ModuleReturnBar from '@/components/ModuleReturnBar.vue';
import { useCourseNavigationContext } from '@/composables/course-resources/useCourseNavigationContext';
import { loadCourseContext, prefetchCourseContext } from '@/composables/course-resources/course-context-cache';
import { prefetchCoursePlaza } from '@/composables/course-resources/course-plaza-cache';
import { api } from '@/services/api';
import '@/styles/course-topic.css';
import '@/styles/topic-navigation.css';

const route = useRoute();
const ui = useWikiUiStore();
const aiPanel = ref<InstanceType<typeof AiChatPanel>>();
const onboarding = useOnboardingStore();
const { open: rulesOpen } = useProductRules();
watch(rulesOpen, visible => { if (!visible) onboarding.maybeAutoStart(String(route.name ?? '')); });
const navigationRoute = computed(() => ({ name: String(route.name), spaceId: route.params.spaceId as string | undefined, pageId: route.params.pageId as string | undefined }));
/** 与页面视图共享同一份上下文缓存：同一次导航只请求一次，重复进入直接命中 */
const { rootSpaceId: courseRootSpaceId, shellActive: showBusinessShell } = useCourseNavigationContext(navigationRoute, loadCourseContext);

/**
 * 悬停左侧课程导航即预热目标页（侧栏只上报意图，预取逻辑留在这里）：
 * - 课程资料：根空间 `/context`，点击后不再出现「正在确认空间内容」。
 * - 资料广场：等 `/context` 拿到资料库后，再预热广场首屏列表 —— 广场列表要按全部
 *   资料逐条鉴权，是最慢的一次读，必须提前发。
 * 两级都幂等 + 请求合并，重复悬停不会放大请求量。
 */
function warmCourseTarget(target: 'courses' | 'plaza') {
  const rootSpaceId = courseRootSpaceId.value;
  if (!rootSpaceId) return;
  if (target === 'courses') { void prefetchCourseContext(rootSpaceId); return; }
  void prefetchCourseContext(rootSpaceId).then(context => {
    const libraryId = context?.library?.id;
    if (libraryId) prefetchCoursePlaza(api, libraryId);
  });
}
/** 部署了新版本时提示刷新，避免用户一直跑着旧代码以为改动没生效 */
const { outdated: buildOutdated, reload: reloadBuild } = useBuildWatcher();
const showOnboardingAi = computed(
  () => onboarding.open && onboarding.step === 4 && !ui.aiFloating
);

watch(
  () => [route.name, route.params.pageId, route.params.spaceId] as const,
  ([name, pageId, spaceId]) => {
    ui.syncRoute(name, pageId as string | undefined, spaceId as string | undefined);
    ui.closeSidebarMobile();
    void onboarding.load().then(() => { if (!rulesOpen.value) onboarding.maybeAutoStart(String(name ?? '')); });
  },
  { immediate: true }
);

/** 文档场景才带上下文侧栏；设置类页面用整幅画布 */
const showSidebar = computed(() =>
  !showBusinessShell.value &&
  ['spaces', 'my-documents', 'team-templates', 'page', 'page-edit', 'space', 'space-catalog'].includes(
    String(route.name)
  )
);

const isOrganizationWork = computed(() => route.name === 'student-work');
const isMilitary = computed(() => route.name === 'military');
const isHackathonArchive = computed(() => ['hackathon', 'hackathon-project'].includes(String(route.name)));
const isHackathonRoute = computed(() => isHackathonArchive.value || route.name === 'hackathon-manage');
const parentReturnTo = computed<RouteLocationRaw>(() => {
  if (route.name === 'hackathon-project') return {
    name: 'hackathon',
    query: Object.fromEntries(['q', 'edition', 'category'].flatMap(key =>
      typeof route.query[key] === 'string' ? [[key, route.query[key]]] : [])),
  };
  if (route.name === 'hackathon-manage') return { name: 'hackathon' };
  return '/home';
});
const parentReturnLabel = computed(() => ['hackathon-project', 'hackathon-manage'].includes(String(route.name)) ? '返回作品展厅' : '返回首页');
const isGrowthHome = computed(() => route.name === 'growth');
const hasTopicCanvas = computed(() => showBusinessShell.value || isOrganizationWork.value || isGrowthHome.value);
const showModuleShell = computed(() => hasTopicCanvas.value || isMilitary.value);
const topicNavigation = computed(() => isGrowthHome.value ? { id: 'growth-navigation', label: '打开成长经验导航' } : isOrganizationWork.value ? { id: 'organization-navigation', label: '打开组织工作导航' } : showBusinessShell.value ? { id: 'course-navigation', label: '打开课程导航' } : undefined);

const isDocPage = computed(() => route.name === 'page' || route.name === 'page-edit');
const isKnowledgeTopic = computed(() => ['research', 'postgraduate', 'career'].includes(String(route.name)));
/**
 * 移动端底部标签栏：只在「浏览型」页面出现。
 * 阅读/编辑文档时让位给正文（沉浸阅读，对齐飞书文档手机版），
 * 此时靠顶栏的返回键回到上一级。
 */
const showMobileTabBar = computed(
  () =>
    !showModuleShell.value &&
    !isHackathonRoute.value &&
    !ui.searchOpen &&
    !['page', 'page-edit', 'page-conflict', 'research', 'postgraduate', 'career'].includes(String(route.name))
);
</script>

<template>
  <div class="iwiki-app" :class="{ 'iwiki-app--tabbar': showMobileTabBar, 'iwiki-app--course': showModuleShell, 'iwiki-app--course-library': showBusinessShell }">
    <div class="iwiki-shell">
      <MilitaryNavigation v-if="isMilitary" :open="ui.sidebarMobileOpen" @close="ui.closeSidebarMobile()" />
      <AppRail v-else-if="!showBusinessShell" />
      <WikiTreeSidebar v-if="showSidebar" />
      <div
        v-if="(showSidebar || showModuleShell) && ui.sidebarMobileOpen"
        class="iwiki-sidebar-backdrop"
        :data-organization-dismiss-backdrop="isOrganizationWork ? '' : undefined"
        :data-military-dismiss-backdrop="isMilitary ? '' : undefined"
        aria-hidden="true"
        @click="ui.closeSidebarMobile()"
      />
      <div class="iwiki-column">
        <WikiHeader :show-sidebar-toggle="showSidebar || showModuleShell" :business-shell="isMilitary" :topic-title="showBusinessShell ? '课程教学资源库' : undefined" :topic-navigation="topicNavigation" :organization-shell="isOrganizationWork" :military-shell="isMilitary" :course-root-space-id="courseRootSpaceId ?? undefined" @ask-ai="aiPanel?.open()" />
        <ModuleReturnBar v-if="route.name !== 'home'" :to="parentReturnTo" :label="parentReturnLabel" :class="{ 'iwiki-archive-return': isHackathonRoute }" />
        <main
          class="iwiki-main"
          :class="{
            'iwiki-main--flush': isGrowthHome || ['flows', 'flow-section', 'flow-activity', 'flow-series'].includes(String(route.name)),
            'iwiki-main--archive': isHackathonArchive,
            'iwiki-main--home': route.name === 'home',
            'iwiki-main--topic': isKnowledgeTopic,
            'iwiki-main--doc': isDocPage,
            'iwiki-main--with-sidebar': showSidebar || showModuleShell,
            'iwiki-main--course': showModuleShell,
            'iwiki-main--search': ui.searchOpen,
            'iwiki-main--tabbar': showMobileTabBar,
          }"
        >
          <WikiInlineSearch v-if="ui.searchOpen" :course-root-space-id="showBusinessShell ? courseRootSpaceId ?? undefined : undefined" />
          <div v-else class="iwiki-main__view" :class="{ 'topic-canvas': hasTopicCanvas }" :data-topic-canvas="hasTopicCanvas ? '' : undefined">
            <GrowthNavigation v-if="isGrowthHome" :open="ui.sidebarMobileOpen" @close="ui.closeSidebarMobile()" />
            <OrganizationNavigation v-else-if="isOrganizationWork" :open="ui.sidebarMobileOpen" @close="ui.closeSidebarMobile()" />
            <CourseNavigation v-else-if="showBusinessShell" :root-space-id="courseRootSpaceId ?? undefined" :open="ui.sidebarMobileOpen" :warm="warmCourseTarget" @close="ui.closeSidebarMobile()" />
            <div class="iwiki-route-view"><RouterView /></div>
          </div>
        </main>
      </div>
    </div>

    <div v-if="buildOutdated" class="iwiki-build-banner" role="status">
      iWiki 已更新到新版本
      <button type="button" @click="reloadBuild">立即刷新</button>
    </div>

    <AiChatPanel v-if="ui.aiFloating || showOnboardingAi" ref="aiPanel" placement="float" hide-trigger />
    <MobileTabBar v-if="showMobileTabBar" />
    <OnboardingGuide v-if="!rulesOpen" />
    <ProductRulesDialog />
    <PageCreateMenu />
    <DraftResumeModal />
  </div>
</template>

<style scoped>
.iwiki-app {
  min-height: 100vh;
  background: var(--iwiki-bg);
}
.iwiki-build-banner {
  position: fixed;
  left: 50%;
  bottom: 1.25rem;
  transform: translateX(-50%);
  z-index: 1200;
  display: flex;
  align-items: center;
  gap: .6rem;
  padding: .5rem .9rem;
  border: 1px solid var(--iwiki-border);
  border-radius: 999px;
  background: var(--iwiki-card);
  box-shadow: 0 8px 24px rgb(15 23 42 / 14%);
  font-size: .8rem;
  color: var(--iwiki-fg);
}
.iwiki-build-banner button {
  padding: .2rem .6rem;
  border: 1px solid var(--iwiki-primary);
  border-radius: 999px;
  background: var(--iwiki-primary);
  color: #fff;
  font: inherit;
  font-size: .75rem;
  cursor: pointer;
}
.iwiki-app--course { font-family: var(--course-topic-font); background: #fff; }
.iwiki-shell {
  display: flex;
  min-height: 100vh;
}
.iwiki-column {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.iwiki-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 1.5rem 0 2.5rem;
}
.iwiki-main--with-sidebar {
  padding: 0;
  background: var(--iwiki-card);
}
.iwiki-main--flush {
  padding: 0;
  background: var(--iwiki-card);
}
.iwiki-main--archive { padding: 0; background: var(--iwiki-card); }
.iwiki-archive-return { position: sticky; top: var(--iwiki-header-h); z-index: 30; }
.iwiki-main--home {
  padding: 0;
  background: var(--iwiki-card);
}
.iwiki-main--topic { padding: 0; background: var(--iwiki-card); }
.iwiki-main--doc {
  padding: 0;
}
.iwiki-main--course :deep(.course-host-actions) {
  color: #718198;
  font-size: 13px;
  line-height: 1.8;
}
.iwiki-main--search {
  padding: 0;
  background: var(--iwiki-card);
}
.iwiki-main__view {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.iwiki-route-view { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.iwiki-main__view.topic-canvas { flex-direction: row; background: #fff; font-family: var(--course-topic-font); }
.iwiki-sidebar-backdrop {
  display: none;
}
@media (max-width: 900px) {
  .iwiki-sidebar-backdrop {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 45;
    background: rgba(31, 35, 41, 0.4);
  }

  /* 移动浏览器地址栏伸缩会改变 100vh，用 dvh 保证能滚到底部 */
  .iwiki-app,
  .iwiki-shell,
  .iwiki-column {
    min-height: 100dvh;
  }

  /* 给固定底部标签栏让出高度，避免最后一项被遮住（含 iOS 安全区） */
  .iwiki-main--tabbar {
    padding-bottom: calc(3rem + env(safe-area-inset-bottom, 0px));
  }
}

.iwiki-app--course-library .iwiki-main__view.topic-canvas{background:#f5f7ff}
</style>
