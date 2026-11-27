<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { useWikiUiStore } from '@/stores/wiki-ui';
import { useAuthStore } from '@/stores/auth';
import { useOnboardingStore } from '@/stores/onboarding';
import NotificationBell from '@/components/NotificationBell.vue';
import EditRequestButton from '@/components/EditRequestButton.vue';
import { useStartNewDocument } from '@/composables/wiki/useStartNewDocument';
import { useUserAvatar } from '@/composables/useUserAvatar';
import CourseBrand from '@/components/course-resources/CourseBrand.vue';

const props = defineProps<{ showSidebarToggle?: boolean; courseRootSpaceId?: string; businessShell?: boolean; organizationShell?: boolean; militaryShell?: boolean; topicTitle?: string; topicNavigation?: { id: string; label: string } }>();
const emit = defineEmits<{ askAi: [] }>();

const route = useRoute();
const router = useRouter();
const wiki = useWikiStore();
const ui = useWikiUiStore();
const auth = useAuthStore();
const onboarding = useOnboardingStore();
const { startNewDocument } = useStartNewDocument();
const avatarUrl = useUserAvatar();

const userMenuOpen = ref(false);

const space = computed(() => {
  const id = route.params.spaceId as string | undefined;
  return id ? wiki.getSpace(id) : undefined;
});
const page = computed(() => {
  const id = route.params.pageId as string | undefined;
  return id ? wiki.getPage(id) : undefined;
});

/** 私人空间/私密文档不显示无效的协作身份分组 */
const showCollaborationRole = computed(
  () => Boolean(space.value) && !space.value?.isPersonal && page.value?.visibility !== 'private'
);

/** 当前 wiki 的根空间（面包屑第一段用根目录名标识） */
const rootSpace = computed(() => {
  let cur = space.value;
  let guard = 0;
  while (cur?.parentId && guard++ < 50) {
    const parent = wiki.getSpace(cur.parentId);
    if (!parent) break;
    cur = parent;
  }
  return cur;
});

/** 祖先链（含当前页），已加载则直接从缓存回溯，避免整树加载 */
const crumbPages = computed(() => {
  const id = route.params.pageId as string | undefined;
  if (!id) return [];
  const cached = wiki.getPageAncestorsFromCache(id);
  if (cached) return cached;
  const p = wiki.getPage(id);
  return p ? [p] : [];
});

type Crumb =
  | { kind: 'space'; id: string; name: string }
  | { kind: 'page'; id: string; title: string; spaceId: string }
  | { kind: 'ellipsis' };

/**
 * 统一面包屑：空间段（根空间 + 当前空间）+ 文档祖先链。
 * 用真实实体类型区分「空间 / 文档」样式（空间=书本图标，文档=文档图标）。
 * CodeWiki 生成物常出现「空间名 = 其根文档名」，连续同名时只保留空间段，
 * 避免同一层级看起来像重复出现两次。
 */
const crumbs = computed((): Crumb[] => {
  const list: Crumb[] = [];
  const root = rootSpace.value;
  if (root) list.push({ kind: 'space', id: root.id, name: root.name });
  const cur = space.value;
  if (cur && root && cur.id !== root.id) {
    list.push({ kind: 'space', id: cur.id, name: cur.name });
  }
  for (const p of crumbPages.value) {
    list.push({ kind: 'page', id: p.id, title: p.title, spaceId: p.spaceId });
  }

  const deduped: Crumb[] = [];
  for (const item of list) {
    const prev = deduped[deduped.length - 1];
    const label = item.kind === 'space' ? item.name : item.kind === 'page' ? item.title : '';
    const prevLabel =
      prev?.kind === 'space' ? prev.name : prev?.kind === 'page' ? prev.title : null;
    // 仅去除「空间段 → 紧邻同名文档段」的重复（保留文档段是不同名的情况）
    if (item.kind === 'page' && prev?.kind === 'space' && label && label === prevLabel) continue;
    deduped.push(item);
  }
  return deduped;
});

/** 层级过深时折叠中间项，保留「前 1 + … + 后 2」，与飞书一致 */
const visibleCrumbs = computed((): Crumb[] => {
  const list = crumbs.value;
  if (list.length <= 3) return list;
  return [list[0], { kind: 'ellipsis' }, ...list.slice(-2)];
});

const ROUTE_TITLES: Record<string, string> = {
  research: '科研与项目',
  growth: '学生成长经验库',
  'student-work': '组织工作传承库',
  military: '军理学习',
  hackathon: '黑客松优秀作品',
  'hackathon-manage': '管理黑客松作品',
  'hackathon-project': '黑客松作品',
  postgraduate: '保研专题',
  career: '实习与求职',
  home: '首页',
  counselor: '听导员的话',
  qa: 'QA 广场',
  spaces: '知识库',
  'my-documents': '我的文档',
  teams: '用户组',
  profile: '个人设置',
  notifications: '通知',
  admin: '平台设置',
  'team-templates': '团队模板',
};

const plainTitle = computed(() => ROUTE_TITLES[String(route.name)] ?? 'iWiki');

/** 文档页 / 空间页显示面包屑，其余显示页面标题 */
const showCrumbs = computed(() => Boolean(space.value));

const canCreateHere = computed(() => {
  const name = String(route.name);
  // 共享（collab）文档的阅读/编辑页：新建按钮常驻，方便随时再开新文档
  if (name === 'page') {
    const p = page.value;
    const s = space.value;
    return Boolean(p && s && p.collabMode !== 'normal' && wiki.canCreatePageInSpace(s));
  }
  // 普通文档的独立编辑页/冲突页不放新建，避免与草稿恢复流程打架
  if (name === 'page-edit' || name === 'page-conflict') {
    return false;
  }
  const s = space.value;
  if (!s) return false;
  return wiki.canCreatePageInSpace(s);
});

/** 文档页的编辑入口收敛到顶栏（搜索右侧，对标生产站），正文操作行不再重复 */
const canEditCurrent = computed(() => {
  if(props.courseRootSpaceId)return false;
  const p = page.value;
  if (!p) return false;
  // 文档阅读页：仅普通文档提供顶栏编辑入口（进独立编辑页）；
  // 共享在线文档的查看页即编辑态，无需编辑按钮
  if (route.name === 'page') return wiki.canEditPage(p) && p.collabMode === 'normal';
  return wiki.canEditPage(p);
});

function goEdit() {
  const p = page.value;
  if (!p) return;
  // 普通文档进独立编辑页（发布/暂存）；共享在线文档进文档页（查看页即编辑态）
  if (p.collabMode === 'normal') {
    router.push({ name: 'page-edit', params: { spaceId: p.spaceId, pageId: p.id } });
  } else {
    router.push({ name: 'page', params: { spaceId: p.spaceId, pageId: p.id } });
  }
}

function goProfile() {
  userMenuOpen.value = false;
  router.push({ name: 'profile' });
}

async function restartOnboarding() {
  userMenuOpen.value = false;
  if (route.name !== 'spaces') await router.push({ name: 'spaces' });
  await onboarding.startManual();
}

/**
 * 移动端返回目标（对齐飞书文档：编辑页返回阅读页，文档返回父文档/空间）。
 * 面包屑在窄屏被隐藏，若没有返回键，手机上将无法回到上一级。
 */
const backTarget = computed(() => {
  const name = String(route.name);
  const p = page.value;
  // 编辑/冲突页 → 回到该文档的阅读页
  if (p && (name === 'page-edit' || name === 'page-conflict')) {
    return { name: 'page', params: { spaceId: p.spaceId, pageId: p.id } };
  }
  // 文档 → 父文档，否则所在空间
  if (p) {
    if (p.parentId) {
      const parent = wiki.getPage(p.parentId);
      if (parent) return { name: 'page', params: { spaceId: parent.spaceId, pageId: parent.id } };
    }
    return { name: 'space', params: { spaceId: p.spaceId } };
  }
  const s = space.value;
  // 空间页 → 父空间，顶级空间则回空间列表（不能指向自身，否则点击无反应）
  if (s && (name === 'space' || name === 'space-catalog')) {
    const parent = s.parentId ? wiki.getSpace(s.parentId) : undefined;
    return parent
      ? { name: 'space', params: { spaceId: parent.id } }
      : { name: 'spaces' };
  }
  if (s) return { name: 'space', params: { spaceId: s.id } };
  return { name: 'spaces' };
});

/** 移动端顶栏需要返回键的场景：文档/编辑/冲突/空间目录 */
const showBack = computed(() =>
  ['page', 'page-edit', 'page-conflict', 'space', 'space-catalog'].includes(String(route.name))
);

function goBack() {
  router.push(backTarget.value);
}

/** 移动端把面包屑替换为当前文档标题，避免窄屏没有任何位置信息 */
const mobileTitle = computed(() => {
  const name = String(route.name);
  if (name === 'page-edit') return page.value ? `编辑：${page.value.title}` : '编辑文档';
  if (name === 'page-conflict') return '解决编辑冲突';
  if (page.value) return page.value.title;
  if (space.value) return space.value.name;
  return plainTitle.value;
});

function logout() {
  userMenuOpen.value = false;
  auth.logout();
  router.replace({ name: 'login' });
}
</script>

<template>
  <header class="wiki-header" :data-course-library="topicTitle === '课程教学资源库' ? '' : undefined" :class="{ 'wiki-header--course': businessShell }">
    <div class="wiki-header__inner">
      <div class="wiki-header__location">
      <button
        v-if="props.showSidebarToggle"
        type="button"
        class="wiki-header__icon-btn wiki-header__sidebar-btn"
        :aria-label="topicNavigation?.label || (militaryShell ? '打开军理导航' : organizationShell ? '打开组织工作导航' : businessShell ? '打开课程导航' : '打开文档目录')"
        :aria-controls="topicNavigation?.id || (militaryShell ? 'military-navigation' : organizationShell ? 'organization-navigation' : businessShell ? 'course-navigation' : undefined)"
        :aria-expanded="ui.sidebarMobileOpen"
        @click="ui.toggleSidebarMobile()"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>

      <template v-if="businessShell">
        <CourseBrand :root-space-id="courseRootSpaceId" class="wiki-header__course-brand" />
        <nav class="wiki-header__course-crumbs"  :aria-label="militaryShell ? '军理位置' : organizationShell ? '组织工作位置' : '课程位置'">
          <span class="wiki-header__course-context">知识空间</span><span class="wiki-header__course-context wiki-header__course-sep">/</span>
          <RouterLink :to="militaryShell ? { name: 'military' } : organizationShell ? { name: 'student-work' } : { name: 'space', params: { spaceId: courseRootSpaceId } }" class="wiki-header__course-root">{{ militaryShell ? '军理学习' : organizationShell ? '组织工作传承库' : '课程教学资源库' }}</RouterLink><span class="wiki-header__course-sep">/</span>
          <strong v-if="militaryShell">{{ route.query.section==='resources' ? '资料广场' : route.query.scope==='wrong' ? '错题复习' : '选择题刷题' }}</strong>
          <strong v-else-if="organizationShell">{{ { plans: '策划案', methods: '工作方法', notices: '注意事项', media: '影像记录' }[String(route.query.section) as 'plans'] || '策划案' }}</strong>
          <strong v-else>{{ route.name === 'space' && route.params.spaceId === courseRootSpaceId && route.query.view === 'plaza' ? '资料广场' : route.name==='space'&&route.query.view==='mine'?'我的':route.name === 'space' && route.params.spaceId === courseRootSpaceId ? '课程资料' : mobileTitle }}</strong>
        </nav>
      </template>
      <template v-else>

      <!-- 移动端返回键：窄屏隐藏了面包屑，必须给出回到上一级的入口 -->
      <button
        v-if="showBack"
        type="button"
        class="wiki-header__icon-btn wiki-header__back"
        aria-label="返回上一级"
        @click="goBack"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="m15 18-6-6 6-6" />
        </svg>
      </button>

      <!-- 移动端标题：替代桌面端面包屑 -->
      <h1 v-if="showBack" class="wiki-header__mobile-title" :title="mobileTitle">{{ mobileTitle }}</h1>

      <!-- 面包屑：空间段用书本图标、文档段用文档图标，避免同名空间/文档混淆 -->
      <nav v-if="showCrumbs && !topicTitle" class="wiki-header__crumbs" aria-label="位置">
        <template v-for="(crumb, idx) in visibleCrumbs" :key="`${crumb.kind}-${idx}`">
          <span v-if="idx > 0" class="wiki-header__crumb-sep">/</span>
          <span v-if="crumb.kind === 'ellipsis'" class="wiki-header__crumb-ellipsis">…</span>
          <span
            v-else-if="crumb.kind === 'space' && idx === visibleCrumbs.length - 1"
            class="wiki-header__crumb wiki-header__crumb--space wiki-header__crumb--current"
            :title="crumb.name"
          >
            <span class="wiki-header__crumb-icon" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
              </svg>
            </span>
            <span class="wiki-header__crumb-text">{{ crumb.name }}</span>
          </span>
          <button
            v-else-if="crumb.kind === 'space'"
            type="button"
            class="wiki-header__crumb wiki-header__crumb--space"
            :title="crumb.name"
            @click="router.push({ name: 'space', params: { spaceId: crumb.id } })"
          >
            <span class="wiki-header__crumb-icon" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
              </svg>
            </span>
            <span class="wiki-header__crumb-text">{{ crumb.name }}</span>
          </button>
          <button
            v-else-if="crumb.id !== page?.id"
            type="button"
            class="wiki-header__crumb wiki-header__crumb--page"
            :title="crumb.title"
            @click="router.push({ name: 'page', params: { spaceId: crumb.spaceId, pageId: crumb.id } })"
          >
            <span class="wiki-header__crumb-icon" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <path d="M14 2v6h6" />
              </svg>
            </span>
            <span class="wiki-header__crumb-text">{{ crumb.title }}</span>
          </button>
          <span
            v-else
            class="wiki-header__crumb wiki-header__crumb--page wiki-header__crumb--current"
            :title="crumb.title"
          >
            <span class="wiki-header__crumb-icon" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <path d="M14 2v6h6" />
              </svg>
            </span>
            <span class="wiki-header__crumb-text">{{ crumb.title }}</span>
          </span>
        </template>
      </nav>
      <h1 v-else class="wiki-header__plain-title">{{ topicTitle || plainTitle }}</h1>
      </template>

      </div>
        <!-- 居中搜索入口，继续打开现有搜索面板 -->
        <button
          type="button"
          class="wiki-header__search"
          :class="{ 'wiki-header__search--open': ui.searchOpen }"
          aria-label="搜索文档"
          data-onboarding-target="search"
          @click="ui.openSearch()"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
            <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
          </svg>
          <span class="wiki-header__search-text">{{ ui.searchQuery || (topicTitle ? '搜索课程、资料标题…' : '搜索文档') }}</span>
          <kbd class="wiki-header__kbd">/</kbd>
        </button>

      <div class="wiki-header__actions">
        <button
          type="button"
          class="wiki-header__ai"
          :class="{ 'wiki-header__ai--open': ui.aiExpanded }"
          aria-label="问问wiki酱，打开 AI 助手"
          :aria-expanded="ui.aiExpanded"
          data-onboarding-target="ai-float"
          title="问问wiki酱（⌘/Ctrl+J）"
          @click="emit('askAi')"
        >
          <span class="wiki-header__ai-icon" aria-hidden="true">AI</span>
          <span class="wiki-header__ai-label">问问wiki酱</span>
        </button>

        <button
          v-if="canEditCurrent"
          type="button"
          class="wiki-header__edit"
          @click="goEdit"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
          </svg>
          <span class="wiki-header__btn-label">编辑</span>
        </button>
        <EditRequestButton v-else-if="page && route.name !== 'page'" :page="page" />

        <button
          v-if="canCreateHere && !businessShell && !topicNavigation"
          type="button"
          class="wiki-header__new"
          @click="startNewDocument()"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 5v14M5 12h14" />
          </svg>
          新建
        </button>

        <NotificationBell />

        <div class="wiki-header__user-wrap">
          <button
            type="button"
            class="wiki-header__user"
            :class="{ 'wiki-header__user--open': userMenuOpen }"
            aria-label="账号"
            data-onboarding-target="avatar"
            :aria-expanded="userMenuOpen"
            @click="userMenuOpen = !userMenuOpen"
          >
            <SlAvatar :name="wiki.currentUser.name" :src="avatarUrl" size="sm" />
          </button>
          <Transition name="user-menu">
            <div v-if="userMenuOpen" class="wiki-header__user-menu">
              <div class="wiki-header__user-card">
                <SlAvatar :name="wiki.currentUser.name" :src="avatarUrl" size="md" />
                <div class="wiki-header__user-info">
                  <span class="wiki-header__user-name">{{ wiki.currentUser.name }}</span>
                  <span v-if="showCollaborationRole" class="wiki-header__user-role">文档成员</span>
                </div>
              </div>
              <button type="button" class="wiki-header__menu-item" @click="goProfile">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
                </svg>
                个人设置
              </button>
              <button type="button" class="wiki-header__menu-item" @click="router.push({ name: 'my-documents' }); userMenuOpen = false">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" />
                </svg>
                我的文档
              </button>
              <button type="button" class="wiki-header__menu-item" @click="restartOnboarding">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" />
                </svg>
                重新查看新手引导
              </button>
              <div class="wiki-header__menu-divider" />
              <button type="button" class="wiki-header__menu-item wiki-header__menu-item--danger" @click="logout">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" />
                </svg>
                退出登录
              </button>
            </div>
          </Transition>
        </div>
      </div>
    </div>
  </header>
</template>

<style scoped>
.wiki-header {
  container-type: inline-size;
  position: sticky;
  top: 0;
  z-index: 40;
  background: var(--iwiki-card);
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.wiki-header__inner {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(200px, 480px) minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr) minmax(160px, min(480px, calc(100cqw - 680px))) minmax(0, 1fr);
  align-items: center;
  height: var(--iwiki-header-h);
  gap: 0.75rem;
  padding: 0 1rem;
}
.wiki-header__location { display: flex; align-items: center; gap: 0.75rem; min-width: 0; overflow: hidden; }
.wiki-header__plain-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.wiki-header__plain-title {
  margin: 0;
  font-family: var(--iwiki-font-display);
  font-size: 0.9375rem;
  font-weight: 700;
  font-style: italic;
  font-synthesis: style;
  letter-spacing: -0.015em;
  color: var(--iwiki-fg);
  flex: 1;
  min-width: 0;
}

/* 面包屑 */
.wiki-header__crumbs {
  display: flex;
  align-items: center;
  gap: 0.125rem;
  min-width: 0;
  flex: 1;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
}
.wiki-header__crumb {
  /* 飞书面包屑规范：单层级宽度 162px（约 10 个中文字符），超出省略 */
  display: inline-flex;
  align-items: center;
  gap: 0.3125rem;
  max-width: 11.5rem;
  padding: 0.25rem 0.375rem;
  border: none;
  background: transparent;
  border-radius: var(--iwiki-radius-sm);
  font-family: inherit;
  font-size: inherit;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  overflow: hidden;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease);
}
/* 空间：蓝色文件夹图标；文档：灰色文档图标 —— 用真实实体类型区分样式 */
.wiki-header__crumb-icon {
  display: inline-flex;
  flex-shrink: 0;
  color: var(--iwiki-primary);
}
.wiki-header__crumb--page .wiki-header__crumb-icon { color: var(--iwiki-muted-fg); }
.wiki-header__crumb-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wiki-header__crumb:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }
/* 空间段：书本图标 + 主色；首段与当前段加粗 */
.wiki-header__crumb--space { color: var(--iwiki-fg-secondary); }
.wiki-header__crumb--space .wiki-header__crumb-icon { color: var(--iwiki-primary); }
.wiki-header__crumbs > .wiki-header__crumb--space:first-child { font-weight: 500; color: var(--iwiki-fg); }
.wiki-header__crumb--current {
  color: var(--iwiki-fg);
  font-weight: 500;
  cursor: default;
}
.wiki-header__crumb--current:hover { background: transparent; }
.wiki-header__crumb-sep {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 0.875rem;
  flex-shrink: 0;
  color: var(--iwiki-muted-fg);
  font-size: 0.75rem;
  line-height: 1;
}
.wiki-header__crumb-ellipsis {
  display: inline-flex;
  align-items: center;
  padding: 0 0.25rem;
  color: var(--iwiki-muted-fg);
  font-size: 0.8125rem;
}

.wiki-header__icon-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.875rem;
  height: 1.875rem;
  border: none;
  background: transparent;
  border-radius: var(--iwiki-radius);
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  flex-shrink: 0;
}
.wiki-header__icon-btn:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }
.wiki-header__sidebar-btn { display: none; }
/* 返回键与移动端标题：仅窄屏出现 */
.wiki-header__back { display: none; }
.wiki-header__mobile-title {
  display: none;
  margin: 0;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--iwiki-font-display);
  font-size: 0.9375rem;
  font-weight: 700;
  font-style: italic;
  font-synthesis: style;
  letter-spacing: -0.015em;
  color: var(--iwiki-fg);
}

.wiki-header__actions {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  margin-left: auto;
  flex-shrink: 0;
}
.wiki-header__ai { display: inline-flex; align-items: center; gap: 7px; min-height: 44px; padding: 0 8px; border: 0; border-radius: 10px; background: transparent; color: var(--iwiki-primary); font: inherit; font-size: 13px; white-space: nowrap; cursor: pointer; }
.wiki-header__ai:hover, .wiki-header__ai--open { background: var(--iwiki-primary-soft); }
.wiki-header__ai-icon { display: grid; place-items: center; width: 30px; height: 30px; flex: none; border: 1px solid #c8d9ff; border-radius: 50%; background: #edf3ff; font-size: 11px; font-weight: 750; letter-spacing: .02em; }
.wiki-header__ai-label { font-weight: 600; }
.wiki-header__ai:focus-visible, .wiki-header__search:focus-visible { outline: 2px solid var(--iwiki-primary); outline-offset: 2px; }

/* 顶部搜索 */
.wiki-header__search {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  width: 100%;
  min-width: 0;
  height: 2.25rem;
  box-sizing: border-box;
  padding: 0 0.875rem;
  background: var(--iwiki-muted);
  border: 1px solid transparent;
  border-radius: var(--iwiki-radius);
  color: var(--iwiki-muted-fg);
  font-family: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              border-color var(--iwiki-duration) var(--iwiki-ease);
}
.wiki-header__search:hover { background: var(--iwiki-border-subtle); }
.wiki-header__search--open {
  background: var(--iwiki-card);
  border-color: var(--iwiki-primary);
  box-shadow: 0 0 0 3px var(--iwiki-ring);
  color: var(--iwiki-primary);
}
.wiki-header__search svg { flex-shrink: 0; }
.wiki-header__search-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
  color: var(--iwiki-muted-fg);
}
.wiki-header__kbd {
  flex-shrink: 0;
  padding: 0 0.25rem;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius-sm);
  background: var(--iwiki-card);
  font-family: var(--iwiki-mono);
  font-size: 0.6875rem;
  line-height: 1.2;
  color: var(--iwiki-muted-fg);
}

/* 新建文档：空间/目录页唯一入口 */
.wiki-header__new {
  display: inline-flex;
  align-items: center;
  gap: 0.3125rem;
  height: 1.875rem;
  padding: 0 0.6875rem;
  border: none;
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-primary);
  color: var(--iwiki-primary-fg);
  font-family: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
  transition: background var(--iwiki-duration) var(--iwiki-ease);
}
.wiki-header__new:hover { background: var(--iwiki-primary-hover); }

/* 编辑文档：顶栏次级按钮，与正文区操作去重 */
.wiki-header__edit {
  display: inline-flex;
  align-items: center;
  gap: 0.3125rem;
  height: 1.875rem;
  padding: 0 0.625rem;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-card);
  color: var(--iwiki-fg);
  font-family: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
  flex-shrink: 0;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              border-color var(--iwiki-duration) var(--iwiki-ease);
}
.wiki-header__edit:hover {
  background: var(--iwiki-muted);
  border-color: var(--iwiki-border-strong);
}

/* 用户菜单 */
.wiki-header__user-wrap { position: relative; }
.wiki-header__user {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.875rem;
  height: 1.875rem;
  padding: 0;
  border: none;
  background: transparent;
  border-radius: 50%;
  cursor: pointer;
  transition: box-shadow var(--iwiki-duration) var(--iwiki-ease);
}
.wiki-header__user:hover,
.wiki-header__user--open { box-shadow: 0 0 0 2px var(--iwiki-primary-soft); }

.wiki-header__user-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 0.5rem);
  width: 13.5rem;
  padding: 0.375rem;
  background: var(--iwiki-card);
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius-lg);
  box-shadow: var(--iwiki-shadow-md);
  z-index: 50;
}
.wiki-header__user-card {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  padding: 0.5rem 0.5rem 0.625rem;
}
.wiki-header__user-info { min-width: 0; display: flex; flex-direction: column; gap: 0.1rem; }
.wiki-header__user-name {
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--iwiki-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wiki-header__user-role { font-size: 0.75rem; color: var(--iwiki-muted-fg); }

.wiki-header__menu-item {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  padding: 0.4375rem 0.5rem;
  border: none;
  background: transparent;
  border-radius: var(--iwiki-radius);
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg);
  text-align: left;
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease);
}
.wiki-header__menu-item:hover { background: var(--iwiki-muted); }
.wiki-header__menu-item svg { color: var(--iwiki-fg-secondary); flex-shrink: 0; }
.wiki-header__menu-item--danger { color: var(--iwiki-danger); }
.wiki-header__menu-item--danger svg { color: var(--iwiki-danger); }
.wiki-header__menu-divider {
  height: 1px;
  margin: 0.25rem 0;
  background: var(--iwiki-border-subtle);
}

.user-menu-enter-active,
.user-menu-leave-active { transition: opacity 0.14s var(--iwiki-ease), transform 0.14s var(--iwiki-ease); }
.user-menu-enter-from,
.user-menu-leave-to { opacity: 0; transform: translateY(-4px); }

.wiki-header__course-brand { display: none; }
.wiki-header--course { border-bottom-color: var(--course-topic-line); font-family: var(--course-topic-font); color: var(--course-topic-ink); background: #fffffff7; backdrop-filter: blur(14px); }
.wiki-header--course .wiki-header__inner { height: 62px; padding: 0 25px; gap: 20px; }
.wiki-header__course-crumbs { display: flex; align-items: center; gap: 13px; min-width: 0; color: #96a0ae; font-size: 12px; white-space: nowrap; }.wiki-header__course-crumbs strong { font-weight: 500; color: #5f6e85; overflow: hidden; text-overflow: ellipsis; }.wiki-header__course-root { color: inherit; text-decoration: none; }.wiki-header__course-root:hover { color: var(--course-topic-blue); }.wiki-header__course-sep { color: #c9d0da; }
.wiki-header--course .wiki-header__actions { gap: 8px; }
.wiki-header--course .wiki-header__search { display: flex; width: 100%; height: 36px; padding: 0 14px; gap: 8px; border-radius: 8px; background: var(--iwiki-muted); color: #94a0b1; font-size: 12px; }
.wiki-header--course .wiki-header__search svg { width: 15px; height: 15px; }
.wiki-header--course .wiki-header__search-text { display: inline; }.wiki-header--course .wiki-header__kbd { display: inline; border-color: #e6eaf0; color: #a5afbc; }
.wiki-header--course :deep(.bell-icon) { width: 34px; height: 34px; padding: 7px; color: #8692a4; }.wiki-header--course :deep(.bell-icon svg) { width: 18px; height: 18px; }
.wiki-header--course .wiki-header__user { width: 29px; height: 29px; border-radius: 50%; }.wiki-header--course .wiki-header__user :deep(.sl-avatar) { width: 29px; height: 29px; font-size: 11px; }

@container (max-width: 850px) {
  .wiki-header__inner { display: flex; }
  .wiki-header__location { flex: 1; }
  .wiki-header__search, .wiki-header--course .wiki-header__search { width: 160px; flex: none; }
}
@media (max-width: 1200px) {
  .wiki-header__inner { display: flex; }
  .wiki-header__location { flex: 1; }
  .wiki-header__search, .wiki-header--course .wiki-header__search { width: clamp(160px, 26vw, 280px); flex: none; }
}
@media (max-width: 900px) {
  .wiki-header__sidebar-btn { display: flex; }
  .wiki-header__crumbs { display: none; }

  /* 窄屏：面包屑让位给「返回 + 标题」，保证任何页面都有位置信息 */
  .wiki-header__back { display: flex; }
  .wiki-header__mobile-title { display: block; }
  .wiki-header__inner { gap: 0.375rem; }

  /* 顶栏按钮太多会挤掉标题：编辑按钮收成图标 */
  .wiki-header__btn-label { display: none; }
  .wiki-header__edit { padding: 0 0.5rem; }
  .wiki-header--course .wiki-header__inner { height: 53px; padding: 0 17px; gap: 12px; flex-wrap: nowrap; }
  .wiki-header__course-brand { display: flex; flex: none; margin: 0; font-size: 17px; }
  .wiki-header__course-brand :deep(.course-brand__mark) { width: 26px; height: 26px; }
  .wiki-header__course-context,.wiki-header__course-root { display: none; }
  .wiki-header__course-crumbs { flex: 1; font-size: 11px; gap: 0; }.wiki-header__course-crumbs>.wiki-header__course-sep { display: none; }
  .wiki-header--course .wiki-header__actions { gap: 8px; flex: none; }
  .wiki-header__search, .wiki-header--course .wiki-header__search { display: flex; justify-content: center; width: 38px; height: 44px; padding: 0; background: transparent; }
  .wiki-header__search-text, .wiki-header__kbd, .wiki-header--course .wiki-header__search-text, .wiki-header--course .wiki-header__kbd { display: none; }
  .wiki-header__location { gap: 6px; }
  .wiki-header__ai { gap: 5px; padding: 0 4px; font-size: 12px; }
  .wiki-header__ai-icon { width: 28px; height: 28px; }
  .wiki-header--course .wiki-header__icon-btn { color: #8692a4; }

}
@media (max-width: 768px) {
  .wiki-header__kbd { display: none; }
}
@media (max-width: 360px) {
  .wiki-header__ai-label { display: none; }
  .wiki-header--course .wiki-header__inner { gap: 6px; padding: 0 10px; }
}
@media (max-width: 640px) {
  .wiki-header__inner { gap: 0.5rem; padding: 0 0.625rem; }
  .wiki-header__new { padding: 0 0.5rem; }
}

.wiki-header[data-course-library]{background:#f7f9ff;border-bottom-color:#e8eefb}.wiki-header[data-course-library] .wiki-header__inner{gap:24px}.wiki-header[data-course-library] .wiki-header__plain-title{display:flex;align-items:center;gap:9px;font-family:var(--course-topic-font);font-style:normal;font-size:15px;font-weight:700;color:#18294d;white-space:nowrap}.wiki-header[data-course-library] .wiki-header__plain-title:before{content:'◇';color:#1556ff;font-size:26px;font-weight:500}.wiki-header[data-course-library] .wiki-header__search{background:#eaf0ff;color:#61759d;border-color:transparent}
@media(max-width:900px){.wiki-header[data-course-library] .wiki-header__mobile-title,.wiki-header[data-course-library] .wiki-header__back{display:none}.wiki-header[data-course-library] .wiki-header__inner{gap:10px}.wiki-header[data-course-library] .wiki-header__actions{gap:5px}.wiki-header[data-course-library] .wiki-header__ai-label{display:none}}
@media(max-width:600px){.wiki-header[data-course-library] .wiki-header__inner{gap:8px}.wiki-header[data-course-library] .wiki-header__plain-title{font-size:13px;gap:5px}.wiki-header[data-course-library] .wiki-header__plain-title:before{font-size:21px}}
</style>
