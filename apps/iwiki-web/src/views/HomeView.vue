<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { useAuthStore } from '@/stores/auth';
import { api, type OrganizationHome } from '@/services/api';
import { HOME_SECTIONS, resolveHomeDestination, type HomeSection } from '@/constants/home-sections';
import { useStartNewDocument } from '@/composables/wiki/useStartNewDocument';
import { emptyPortalFeed, loadPortalFeeds, portalEntries, type PortalFeed, type PortalRow } from '@/services/home-portal';
import type { HomeSectionKey } from '@/constants/home-sections';
import { qaSearchText } from '@/utils/qa-search';
import type { QaQuestion } from '@/types/qa';
import CounselorPortalCard from '@/components/CounselorPortalCard.vue';
import ProductRulesBanner from '@/components/ProductRulesBanner.vue';

const router = useRouter();
const wiki = useWikiStore();
const auth = useAuthStore();
const { startNewDocument, starting } = useStartNewDocument();

/**
 * 组织首页：非默认组织显示管理员配置的「主页面」。
 * 默认组织 SSE 保持原门户页不变。
 */
const orgHome = ref<OrganizationHome | null>(null);
const activeOrg = computed(() => auth.activeOrganization);
const showOrgHome = computed(
  () =>
    Boolean(activeOrg.value && !activeOrg.value.isDefault) &&
    activeOrg.value?.homeMode === 'page' &&
    Boolean(orgHome.value?.homePage)
);

const searchQuery = ref('');
const expandedSection = ref<HomeSection['key'] | null>(null);
const personalDocuments = ref(wiki.getMyDocuments().slice(0, 3));

const personalSpace = computed(() => wiki.getPersonalSpace());
const canCreatePersonalDocument = computed(() =>
  personalSpace.value ? wiki.canCreatePageInSpace(personalSpace.value) : false
);

const sectionDestinations = computed(() => Object.fromEntries(
  HOME_SECTIONS.map(section => [
    section.key,
    resolveHomeDestination(section.key, wiki.getRootSharedSpaces()),
  ])
) as Record<HomeSection['key'], string | null>);

const sectionEntries = computed(() => HOME_SECTIONS.map(section => ({
  ...section,
  destination: sectionDestinations.value[section.key],
  secondaryEntries: secondaryEntriesFor(section.key),
})));

const courseGrades = ref<Partial<Record<string, string>>>({});
const feeds = ref<Record<HomeSectionKey, PortalFeed>>({ research: emptyPortalFeed(), courses: emptyPortalFeed(), growth: emptyPortalFeed(), 'student-work': emptyPortalFeed() });
const questions = ref<QaQuestion[]>([]);
const questionError = ref('');
const maintenance = ref<PortalRow[]>([]);
const loadingContent = ref(true);
const contentError = computed(() => questionError.value || Object.values(feeds.value).find(feed => feed.error)?.error || '');
let alive = true;
let enterTimer: ReturnType<typeof setTimeout> | undefined;
let leaveTimer: ReturnType<typeof setTimeout> | undefined;
const expandRight = ref(false);
const serials = ['RESEARCH / PROJECTS', 'COURSES / RESOURCES', 'GROWTH / STORIES', 'CAMPUS / ORGANIZATIONS'];
function secondaryEntriesFor(key: HomeSectionKey) { return portalEntries(key, courseGrades.value); }
function cancelEnter() { clearTimeout(enterTimer); }
function cancelLeave() { clearTimeout(leaveTimer); }
function clearTimers() { clearTimeout(enterTimer); clearTimeout(leaveTimer); }
function slotStyle(index: number) {
  const expandedIndex = HOME_SECTIONS.findIndex(s => s.key === expandedSection.value);
  const slot = expandedIndex < 0
    ? { left: (index % 2) * 50.75, top: Math.floor(index / 2) * 50.75, width: 49.25, height: 49.25 }
    : index === expandedIndex
      ? { left: expandRight.value ? 42 : 0, top: 0, width: 58, height: 100 }
      : { left: expandRight.value ? 0 : 59.5, top: [0, 1, 2, 3].filter(i => i !== expandedIndex).indexOf(index) * 34, width: 40.5, height: 32 };
  return Object.fromEntries(Object.entries(slot).map(([key, value]) => ['--slot-' + key, value + '%']));
}
function expand(key: HomeSectionKey) {
  if (expandedSection.value === key) return;
  const index = HOME_SECTIONS.findIndex(s => s.key === key);
  // Use the card's current side so the selected card stays beneath the pointer.
  expandRight.value = parseFloat(slotStyle(index)['--slot-left']!) > 25;
  expandedSection.value = key;
}
function hoverSection(key: HomeSectionKey, event: PointerEvent) {
  if (event.pointerType === 'touch') return;
  clearTimers(); enterTimer = setTimeout(() => expand(key), 120);
}
function leaveBoard(event: PointerEvent) {
  if (event.pointerType === 'touch') return;
  clearTimers(); leaveTimer = setTimeout(() => { expandedSection.value = null; }, 180);
}
function toggleSection(key: HomeSectionKey) {
  clearTimers();
  if (expandedSection.value === key) expandedSection.value = null;
  else expand(key);
}
/** 触屏没有悬停预览，「点一下先展开放大、再点才进入」的两段式在手机上只有干扰 */
const coarsePointer = typeof window !== 'undefined' && Boolean(window.matchMedia?.('(hover: none) and (pointer: coarse)').matches);

function activateSection(section: typeof sectionEntries.value[number], event: MouseEvent) {
  if ((event.target as Element).closest('a, button, input, select, textarea, [aria-disabled]')) return;
  if (window.getSelection()?.isCollapsed === false) return;
  if (coarsePointer) { if (section.destination) void router.push(section.destination); return; }
  if (expandedSection.value !== section.key) { clearTimers(); expand(section.key); return; }
  if (section.destination) void router.push(section.destination);
}
function focusSection(key: HomeSectionKey, event: FocusEvent) {
  if ((event.target as Element).closest('.portal-space__expand')) return;
  clearTimers(); expand(key);
}
function blurBoard(event: FocusEvent) {
  // A blank-area pointer click blurs the toggle before the card's click runs.
  // Pointer leave handles that case; only a real focus target outside collapses here.
  if (event.relatedTarget && !(event.currentTarget as Element).contains(event.relatedTarget as Node)) {
    clearTimers(); expandedSection.value = null;
  }
}
function collapseBoard() { clearTimers(); expandedSection.value = null; }
async function loadContent() {
  loadingContent.value = true;
  const result = await loadPortalFeeds(wiki.getRootSharedSpaces());
  if (!alive) return;
  feeds.value = result.feeds; courseGrades.value = result.courseGrades;
  questions.value = result.questions; questionError.value = result.questionError; maintenance.value = result.maintenance;
  loadingContent.value = false;
}
onBeforeUnmount(() => { alive = false; clearTimers(); });

function submitSearch() {
  const query = searchQuery.value.trim();
  if (query) void router.push({ name: 'search', query: { q: query } });
}

function openPage(spaceId: string, pageId: string) {
  void router.push({ name: 'page', params: { spaceId, pageId } });
}

async function createPersonalDocument() {
  await startNewDocument(personalSpace.value?.id);
}

onMounted(async () => {
  const org = activeOrg.value;
  if (org && !org.isDefault) {
    try {
      const detail = await api.getOrganization(org.id);
      orgHome.value = detail.home;
    } catch {
      orgHome.value = null;
    }
  }
  void loadContent();
  try {
    const pages = await wiki.loadMyDocuments();
    personalDocuments.value = pages.slice(0, 3);
  } catch {
    personalDocuments.value = [];
  }
});

function openOrgPage(spaceId: string, pageId: string) {
  void router.push({ name: 'page', params: { spaceId, pageId } });
}
</script>

<template>
  <!-- 非默认组织：管理员配置的主页面 / 根页面 -->
  <div v-if="showOrgHome && activeOrg && orgHome?.homePage" class="org-home">
    <header class="org-home__hero" :style="{ '--org-accent': activeOrg.themeColor }">
      <p class="org-home__eyebrow">{{ activeOrg.name }} · 组织主页</p>
      <h1 class="org-home__title">{{ orgHome.homePage.title }}</h1>
      <p v-if="activeOrg.description" class="org-home__desc">{{ activeOrg.description }}</p>
    </header>
    <div class="org-home__body">
      <article class="org-home__doc iwiki-surface">
        <SlMarkdownView :content="orgHome.homePage.content" />
      </article>
      <aside class="org-home__side" aria-label="组织根页面与根空间">
        <button
          v-if="orgHome.rootPage"
          type="button"
          class="org-home__link"
          @click="openOrgPage(orgHome.rootPage.spaceId, orgHome.rootPage.id)"
        >
          <strong>根页面</strong>
          <span>{{ orgHome.rootPage.title }}</span>
        </button>
        <RouterLink
          v-if="orgHome.rootSpace"
          class="org-home__link"
          :to="{ name: 'space', params: { spaceId: orgHome.rootSpace.id } }"
        >
          <strong>根空间</strong>
          <span>{{ orgHome.rootSpace.name }}</span>
        </RouterLink>
        <RouterLink
          v-for="space in orgHome.rootSpaces"
          :key="space.id"
          class="org-home__link"
          :to="{ name: 'space', params: { spaceId: space.id } }"
        >
          <strong>知识空间</strong>
          <span>{{ space.name }}</span>
        </RouterLink>
      </aside>
    </div>
    <ProductRulesBanner />
  </div>

  <div v-else class="portal" data-portal-home>
    <ProductRulesBanner />
    <section class="portal-hero" aria-labelledby="portal-hero-title">
      <span class="portal-hero__grid" aria-hidden="true"></span>
      <span class="portal-glow portal-glow-a" aria-hidden="true"></span><span class="portal-glow portal-glow-b" aria-hidden="true"></span>
      <div class="portal-orbit" data-hero-orbit aria-hidden="true"><span class="portal-orbit-ring"></span><span class="portal-orbit-arc"></span></div>
      <div class="portal-hero__content">
        <div class="portal-hero__eyebrow"><span class="portal-hero-rule" aria-hidden="true"></span>iWiki / 学院知识</div>
        <h1 id="portal-hero-title">软件改变世界，<span>工程铸就未来</span></h1>
        <p class="portal-hero__lead">连接课程资源、科研项目、成长经验与学生工作，让有价值的知识持续留下。</p>
        <form class="portal-search" data-home-search role="search" @submit.prevent="submitSearch">
          <label class="portal-sr-only" for="home-search-input">搜索知识库</label>
          <svg class="portal-search__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <circle cx="10" cy="10" r="6" /><path d="m15 15 5 5" />
          </svg>
          <input
            id="home-search-input"
            v-model="searchQuery"
            data-home-search-input
            type="search"
          placeholder="搜索课程、老师、文档或问题…"
          >
          <button type="submit" aria-label="搜索知识库">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </button>
        </form>
        <nav class="portal-quick" aria-label="快速查找">
          <span>快速查找</span>
          <RouterLink  :to="sectionDestinations.courses || '/search?q=课程'">课程资料</RouterLink>
          <RouterLink to="/research#/teachers">导师</RouterLink>
          <RouterLink to="/research#/directions">科研方向</RouterLink>
          <RouterLink to="/growth/postgraduate">保研经验</RouterLink>
        </nav>
      </div>
    </section>

    <RouterLink class="military-banner" data-military-banner :to="{ name: 'military' }">
      <span class="military-banner__mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 3 20 6v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z" /><path d="m12 7 1.3 2.8 3.1.4-2.2 2.1.5 3-2.7-1.4-2.7 1.4.5-3-2.2-2.1 3.1-.4L12 7Z" />
        </svg>
      </span>
      <span class="military-banner__copy">
        <strong>军理学习</strong>
        <small>选择题刷题 · 历年真题 · 复习资料</small>
      </span>
      <span class="military-banner__cta" aria-hidden="true">进入模块<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M5 12h14M13 6l6 6-6 6" /></svg></span>
    </RouterLink>

    <div class="portal-main">
      <section class="portal-directory" data-knowledge-directory aria-labelledby="portal-directory-title">
        <header class="portal-section-head">
          <h2 id="portal-directory-title">探索知识空间</h2>
          <RouterLink class="portal-text-link" :to="{ name: 'search' }">查看全部知识 →</RouterLink>
        </header>
        <div class="portal-spaces" :class="{ 'has-expanded': expandedSection !== null }"
          @pointerenter="cancelLeave" @pointerleave="leaveBoard" @focusout="blurBoard" @keydown.esc="collapseBoard">
          <article
            v-for="(section, index) in sectionEntries"
            :key="section.key"
            class="portal-space"
            :class="[`portal-space--${section.key}`, { 'is-expanded': expandedSection === section.key, 'is-linked': Boolean(section.destination) }]"
            data-section-entry
            :style="slotStyle(index)"
            @click="activateSection(section, $event)" @pointerenter="hoverSection(section.key, $event)" @pointerleave="cancelEnter" @focusin="focusSection(section.key, $event)"
          >
            <span class="portal-space__serial" aria-hidden="true">0{{ index + 1 }}</span>
            <p class="portal-space__caption"><span aria-hidden="true"></span>{{ serials[index] }}</p>
            <header>
              <span class="portal-space__icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
                  <path v-for="(path, index) in section.icon.paths" :key="index" :d="path" />
                  <circle v-for="(circle, index) in section.icon.circles" :key="`circle-${index}`" :cx="circle.cx" :cy="circle.cy" :r="circle.r" />
                </svg>
              </span>
              <h3>
                <RouterLink v-if="section.destination" data-section-link :to="section.destination">{{ section.title }}</RouterLink>
                <span v-else>{{ section.title }}</span>
              </h3>
              <button
                type="button"
                class="portal-space__expand"
                :aria-expanded="expandedSection === section.key"
                :aria-controls="`portal-space-panel-${section.key}`"
                @click="toggleSection(section.key)"
              >
                <span aria-hidden="true">{{ expandedSection === section.key ? '⤡' : '⤢' }}</span><span class="portal-sr-only">{{ expandedSection === section.key ? '收起' : '展开' }}{{ section.title }}</span>
              </button>
            </header>
            <ul class="portal-space__tags" :aria-label="`${section.title}二级入口`">
              <li v-for="entry in section.secondaryEntries" :key="entry.label">
                <RouterLink v-if="entry.to" :to="entry.to">{{ entry.label }}</RouterLink>
                <span v-else class="portal-space__pending" aria-disabled="true">{{ entry.label }}<small>待接入</small></span>
              </li>
              <li v-if="!section.secondaryEntries.length">
                <span class="portal-space__pending">空间入口待配置</span>
              </li>
            </ul>
            <ul :id="`portal-space-panel-${section.key}`" class="portal-space__content">
              <li v-for="row in feeds[section.key].rows" :key="row.id">
                <RouterLink class="portal-content-link" :to="row.to"><span class="portal-row-kind">{{ row.kind }}</span><span class="portal-row-title">{{ row.title }}</span><time v-if="row.date">{{ row.date.slice(5, 10) }}</time></RouterLink>
              </li>
              <li v-if="!feeds[section.key].rows.length" class="portal-space__empty" role="status">{{ loadingContent ? '正在加载内容…' : feeds[section.key].error || feeds[section.key].notice || '还没有可展示的内容' }}</li>
            </ul>
            <footer class="portal-space__footer"><span><b>0{{ index + 1 }}</b> / 04</span><small>{{ expandedSection === section.key ? '点击空白进入' : '悬停或点击展开' }}</small>
              <RouterLink v-if="section.destination" data-section-link :to="section.destination">进入板块 →</RouterLink>
              <span v-else class="is-disabled">入口确认后开放</span>
            </footer>
          </article>
        </div>
      </section>

      <div class="portal-side">
      <CounselorPortalCard />
      <aside class="portal-personal" aria-labelledby="portal-personal-title">
        <header>
          <h2 id="portal-personal-title">我的知识空间</h2>
          <RouterLink class="portal-text-link" to="/spaces">进入工作台 →</RouterLink>
        </header>
        <p>管理个人文档、收藏与协作内容</p>
        <section class="portal-recent" aria-labelledby="portal-recent-title">
          <h3 id="portal-recent-title">最近编辑</h3>
          <button
            v-for="page in personalDocuments"
            :key="page.id"
            type="button"
            data-recent-document
            @click="openPage(page.spaceId, page.id)"
          >
            <b>{{ page.title || '无标题文档' }}</b>
            <small>{{ page.updatedAt.slice(0, 10) }} · 个人文档</small>
            <span aria-hidden="true">›</span>
          </button>
          <p v-if="!personalDocuments.length" class="portal-recent__empty">还没有最近编辑的文档</p>
        </section>
        <nav aria-label="个人知识空间入口">
          <RouterLink class="portal-personal__entry" data-personal-link to="/my-docs">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" /><path d="M14 3v5h5" /></svg>
            <span><b>我的文档</b><small>管理我创建的文档</small></span>
            <i aria-hidden="true">›</i>
          </RouterLink>
          <RouterLink class="portal-personal__entry" data-personal-link to="/my-docs">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9L12 3Z" /></svg>
            <span><b>我的收藏</b><small>找回收藏的知识与资料</small></span>
            <i aria-hidden="true">›</i>
          </RouterLink>
          <RouterLink class="portal-personal__entry" data-personal-link to="/teams">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1" /><circle cx="9.5" cy="7" r="3" /><path d="M17 11a3 3 0 1 0-2.4-5" /></svg>
            <span><b>协作文档</b><small>和同学一起创作</small></span>
            <i aria-hidden="true">›</i>
          </RouterLink>
          <button
            type="button"
            class="portal-create"
            data-new-personal-document
            :disabled="starting || !canCreatePersonalDocument"
            @click="createPersonalDocument"
          >
            <span aria-hidden="true">＋</span>
            <span><b>新建个人文档</b><small>记录新的想法与知识</small></span>
            <i aria-hidden="true">›</i>
          </button>
        </nav>
      </aside>
      </div>
    </div>

    <p v-if="contentError" class="portal-load-error" role="status">{{ contentError }} <button type="button" :disabled="loadingContent" @click="loadContent">重新加载</button></p>
    <div class="portal-secondary">
      <section aria-labelledby="portal-maintenance-title">
        <header class="portal-section-head"><h2 id="portal-maintenance-title">最近维护</h2></header>
        <ul v-if="maintenance.length" class="portal-updates"><li v-for="row in maintenance" :key="row.id"><RouterLink :to="row.to"><span>{{ row.title }}</span><small>{{ row.kind }}</small><time>{{ row.date.slice(0, 10) }}</time></RouterLink></li></ul>
        <p v-else class="portal-empty">{{ loadingContent ? '正在加载维护记录…' : '暂无维护记录' }}</p>
      </section>
      <section aria-labelledby="portal-qa-title">
        <header class="portal-section-head"><h2 id="portal-qa-title">知识问答</h2><RouterLink class="portal-text-link" to="/qa">进入问答广场 →</RouterLink></header>
        <ul v-if="questions.length" class="portal-updates"><li v-for="question in questions" :key="question.id"><RouterLink :to="{ path: '/qa', query: { q: qaSearchText(question.content), question: question.id } }"><span>{{ question.content }}</span><small>{{ question.replyCount ? '已有回答' : '等待回答' }}</small><time>{{ question.createdAt.slice(5, 10) }}</time></RouterLink></li></ul>
        <p v-else class="portal-empty">{{ loadingContent ? '正在加载问题…' : questionError || '暂无问题，阅读文档时可以发起提问。' }}</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.portal-space.is-linked { cursor: pointer; }
.portal {
  width: 100%;
  max-width: 1400px;
  margin: 0 auto;
  padding: 24px 36px 40px;
  box-sizing: border-box;
  color: #15223b;
  font-family: var(--iwiki-font);
}
.portal-sr-only,
.portal-hero__eyebrow span {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.portal h1,
.portal h2,
.portal h3,
.portal p {
  margin: 0;
}

.portal-hero {
  position: relative;
  min-height: 260px;
  padding: 34px 36px 30px;
  border: 1px solid #edf0f5;
  border-radius: 6px;
  background: #f7f9fc;
  overflow: hidden;
  isolation: isolate;
}
.portal-hero__grid {
  position: absolute;
  inset: 0;
  z-index: 0;
  background-image: linear-gradient(rgb(31 35 41 / 5%) 1px, transparent 1px), linear-gradient(90deg, rgb(31 35 41 / 5%) 1px, transparent 1px);
  background-size: 58px 58px;
  mask-image: radial-gradient(ellipse 80% 125% at 50% 0%, #000 8%, transparent 83%);
  -webkit-mask-image: radial-gradient(ellipse 80% 125% at 50% 0%, #000 8%, transparent 83%);
}
.portal-hero__content {
  position: relative;
  z-index: 1;
  max-width: min(970px, calc(100% - 190px));
}
.portal-hero__eyebrow {
  margin-bottom: 9px;
  color: #8591a3;
  font-size: 10px;
  letter-spacing: .055em;
}
.portal-hero h1 {
  font-family: var(--iwiki-font-display);
  font-size: clamp(27px, 2.32vw, 36px);
  font-weight: 650;
  line-height: 1.45;
  letter-spacing: -.055em;
}
.portal-hero h1 span {
  color: var(--iwiki-primary);
}
.portal-hero__lead {
  max-width: 780px;
  margin: 7px 0 22px;
  color: #63748b;
  font-size: 13px;
  line-height: 1.8;
}
.portal-search {
  display: flex;
  align-items: center;
  gap: 13px;
  width: min(740px, 100%);
  height: 53px;
  padding: 0 13px 0 18px;
  border: 1px solid #dce5ef;
  border-radius: 12px;
  background: rgb(255 255 255 / 97%);
  box-shadow: 0 4px 20px rgb(40 71 111 / 4%);
}
.portal-search:focus-within {
  border-color: #84a5e8;
  box-shadow: 0 0 0 3px var(--iwiki-ring);
}
.portal-search__icon {
  width: 19px;
  height: 19px;
  flex: none;
  color: #253e65;
}
.portal-search input {
  flex: 1;
  min-width: 0;
  padding: 8px 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 14px;
  outline: none;
}
.portal-search input::placeholder {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.portal-search button {
  display: grid;
  place-items: center;
  width: 31px;
  height: 31px;
  flex: none;
  border: 0;
  border-radius: 50%;
  background: #f1f5fa;
  color: #516888;
  cursor: pointer;
}
.portal-search button svg {
  width: 17px;
  height: 17px;
}
.portal-quick {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
  margin-top: 16px;
  color: #6f7f93;
  font-size: 11px;
}
.portal-quick a {
  padding: 4px 12px;
  border: 1px solid #e5ecf3;
  border-radius: 20px;
  background: rgb(249 251 253 / 80%);
  color: inherit;
  text-decoration: none;
}
.portal-quick a:hover {
  color: var(--iwiki-primary);
  background: #fff;
}

.military-banner {
  display: flex;
  align-items: center;
  gap: 20px;
  width: 100%;
  min-height: 104px;
  margin-top: 24px;
  padding: 22px 28px;
  border: 1px solid #cadcf8;
  border-radius: 6px;
  background: linear-gradient(112deg, #3567d5 0%, #4d7ee2 48%, #28549f 100%);
  color: #fff;
  text-decoration: none;
  box-shadow: 0 14px 32px rgb(40 84 159 / 16%);
  transition: transform .2s ease, box-shadow .2s ease;
}
.military-banner:hover {
  transform: translateY(-2px);
  box-shadow: 0 18px 42px rgb(40 84 159 / 21%);
}
.military-banner__mark {
  display: grid;
  place-items: center;
  width: 58px;
  height: 58px;
  flex: none;
  border: 1px solid rgb(255 255 255 / 32%);
  border-radius: 8px;
  background: rgb(255 255 255 / 14%);
}
.military-banner__mark svg {
  width: 32px;
  height: 32px;
}
.military-banner__copy {
  min-width: 0;
}
.military-banner__copy strong {
  display: block;
  font-family: var(--iwiki-font-display);
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -.03em;
}
.military-banner__copy small {
  display: block;
  margin-top: 5px;
  opacity: .88;
  font-size: 13px;
}
.military-banner__cta {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
  flex: none;
  padding: 10px 18px;
  border-radius: 5px;
  background: #fff;
  color: #28549f;
  font-size: 13px;
  font-weight: 600;
}
.military-banner__cta svg {
  width: 17px;
  height: 17px;
}

.portal-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 310px;
  gap: 32px;
  align-items: start;
  margin-top: 26px;
}
.portal-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 15px;
  margin-bottom: 17px;
}
.portal-section-head h2 {
  font-family: var(--iwiki-font-display);
  font-size: 22px;
  font-weight: 650;
  letter-spacing: -.025em;
}
.portal-text-link {
  flex: none;
  color: var(--iwiki-primary);
  font-size: 12px;
  white-space: nowrap;
  text-decoration: none;
}
.portal-text-link:hover {
  text-decoration: underline;
}
.portal-spaces {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 13px;
}
.portal-space {
  position: relative;
  min-width: 0;
  overflow: hidden;
  border: 1px solid #e0e7f0;
  border-top: 2px solid rgb(57 118 237 / 70%);
  border-radius: 3px;
  background: #fff;
  box-shadow: 0 1px 4px rgb(32 55 84 / 2%);
  transition: border-color .25s ease, box-shadow .3s ease;
}
.portal-space--courses { border-top-color: rgb(43 169 148 / 75%); }
.portal-space--growth { border-top-color: rgb(214 155 67 / 78%); }
.portal-space--student-work { border-top-color: rgb(142 115 196 / 72%); }
.portal-space.is-expanded {
  border-color: var(--iwiki-primary-border);
  box-shadow: 0 8px 24px rgb(36 57 87 / 5%);
}
.portal-space__serial {
  position: absolute;
  right: 20px;
  top: 2px;
  color: rgb(57 118 237 / 8%);
  font-family: Georgia, serif;
  font-size: 64px;
  line-height: 1;
  pointer-events: none;
}
.portal-space__caption {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 10px 14px 0;
  color: #8591a3;
  font-size: 8px;
  letter-spacing: .11em;
  white-space: nowrap;
}
.portal-space__caption span {
  width: 20px;
  height: 2px;
  background: var(--iwiki-primary);
}
.portal-space header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  padding: 3px 13px;
}
.portal-space__icon {
  display: flex;
  color: var(--iwiki-primary);
}
.portal-space--courses .portal-space__icon { color: #2ba994; }
.portal-space--growth .portal-space__icon { color: #d69b43; }
.portal-space--student-work .portal-space__icon { color: #8e73c4; }
.portal-space__icon svg {
  width: 18px;
  height: 18px;
}
.portal-space h3 {
  min-width: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -.025em;
  line-height: 1.5;
  white-space: nowrap;
}
.portal-space h3 a {
  color: inherit;
  text-decoration: none;
}
.portal-space h3 a:hover {
  color: var(--iwiki-primary);
}
/* 触屏设备没有悬停态：⤢ 展开按钮是桌面悬停交互的附属，直接隐藏 */
@media (hover: none) and (pointer: coarse) {
  .portal-space__expand { display: none; }
}
.portal-space__expand {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  margin-left: auto;
  flex: none;
  border: 0;
  border-radius: 3px;
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
  cursor: pointer;
}
.portal-space__tags {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  min-height: 32px;
  margin: 0;
  padding: 5px 12px 7px;
  border-top: 1px solid #e9edf3;
  border-bottom: 1px solid #e9edf3;
  list-style: none;
}
.portal-space__tags li {
  min-width: 0;
}
.portal-space__tags a,
.portal-space__pending {
  display: inline-flex;
  align-items: center;
  min-height: 22px;
  padding: 1px 7px;
  border-radius: 3px;
  color: #637187;
  font-size: 10px;
  text-decoration: none;
  white-space: nowrap;
}
.portal-space__tags a {
  background: var(--iwiki-primary-soft);
}
.portal-space__tags a:hover {
  color: var(--iwiki-primary);
}
.portal-space__pending {
  background: #f3f5f7;
  color: #929dab;
}
.portal-personal {
  padding: 20px;
  border: 1px solid #e8edf4;
  border-radius: 6px;
  background: linear-gradient(#f8fafdf2, #fff);
}
.portal-personal > header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 9px;
}
.portal-personal h2 {
  font-family: var(--iwiki-font-display);
  font-size: 20px;
  font-weight: 650;
  white-space: nowrap;
}
.portal-personal > p {
  margin-top: 6px;
  color: #8a97aa;
  font-size: 12px;
}
.portal-recent {
  padding: 17px 0 13px;
  border-bottom: 1px solid #e8edf4;
}
.portal-recent h3 {
  margin-bottom: 8px;
  color: #748299;
  font-size: 12px;
  font-weight: 500;
}
.portal-recent button {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 12px;
  width: 100%;
  padding: 6px 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.portal-recent button b {
  overflow: hidden;
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.portal-recent button small {
  grid-column: 1;
  margin-top: 3px;
  color: #94a0b2;
  font-size: 10px;
}
.portal-recent button span {
  grid-column: 2;
  grid-row: 1 / 3;
  color: #8d9cb3;
}
.portal-recent__empty {
  padding: 4px 0;
  color: #94a0b2;
  font-size: 12px;
}
.portal-personal__entry,
.portal-create {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 58px;
  border-bottom: 1px solid #e8edf4;
  color: inherit;
  text-decoration: none;
}
.portal-personal__entry svg {
  width: 20px;
  height: 20px;
  flex: none;
  color: #58779d;
}
.portal-personal__entry:nth-of-type(2) svg {
  color: #c59c55;
}
.portal-personal__entry span,
.portal-create span:nth-child(2) {
  flex: 1;
  min-width: 0;
}
.portal-personal__entry b,
.portal-create b {
  display: block;
  font-size: 13px;
  font-weight: 500;
}
.portal-personal__entry small,
.portal-create small {
  display: block;
  margin-top: 3px;
  color: #92a0b3;
  font-size: 11px;
}
.portal-personal__entry i,
.portal-create i {
  color: #7d92b0;
  font-size: 18px;
  font-style: normal;
}
.portal-personal__entry:hover b {
  color: var(--iwiki-primary);
}
.portal-create {
  margin-top: 13px;
  padding: 11px 12px;
  border: 0;
  border-bottom: 0;
  border-radius: 4px;
  background: #eef4ff;
  color: var(--iwiki-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.portal-create:hover {
  background: #e3edff;
}
.portal-create:disabled {
  cursor: not-allowed;
  opacity: .55;
}

.portal-secondary {
  display: grid;
  grid-template-columns: 1fr 1.1fr;
  gap: 28px;
  margin-top: 29px;
}
.portal-secondary > section + section {
  padding-left: 28px;
  border-left: 1px solid #e8edf4;
}
.portal-qa-card {
  padding: 16px 0 4px;
}
.portal-qa-card p {
  margin-bottom: 10px;
  color: #63748b;
  font-size: 13px;
  line-height: 1.8;
}
.portal-qa-card a {
  color: var(--iwiki-primary);
  font-size: 12px;
  text-decoration: none;
}
.portal-qa-card a:hover {
  text-decoration: underline;
}

.portal a:focus-visible,
.portal button:focus-visible,
.portal input:focus-visible {
  outline: 2px solid #81a2db;
  outline-offset: 3px;
}

@media (max-width: 1150px) {
  .portal { padding: 20px 26px 34px; }
  .portal-main { grid-template-columns: minmax(0, 1fr) 280px; gap: 24px; }
  .portal-hero__content { max-width: calc(100% - 160px); }
}
@media (max-width: 900px) {
  .portal-main { grid-template-columns: minmax(0, 1fr); }
  .portal-hero { min-height: 0; padding: 26px 24px; }
  .portal-hero__content { max-width: calc(100% - 145px); }
  .portal-spaces { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .portal-personal > nav { display: grid; grid-template-columns: 1fr 1fr; gap: 0 20px; }
  .portal-create { align-self: center; margin-top: 0; min-height: 55px; }
}
@media (max-width: 700px) {
  .portal { padding: 15px 15px 35px; }
  .portal-hero { padding: 23px 18px; }
  .portal-hero__content { max-width: 100%; }
  .portal-hero h1 { max-width: 350px; }
  .portal-search { height: 49px; padding-left: 12px; gap: 8px; }
  .portal-search input { font-size: 13px; }
  .portal-main { margin-top: 23px; }
  .portal-personal { padding: 16px; }
  .portal-personal > nav { grid-template-columns: 1fr; }
  .portal-create { margin-top: 13px; }
  .portal-secondary { grid-template-columns: 1fr; gap: 20px; }
  .portal-secondary > section + section { padding-left: 0; border-left: 0; }
}
@media (max-width: 430px) {
  .portal-spaces { grid-template-columns: minmax(0, 1fr); }
  .portal-space h3 { white-space: normal; }
  .military-banner { gap: 14px; min-height: 98px; padding: 18px; }
  .military-banner__mark { width: 46px; height: 46px; }
  .military-banner__mark svg { width: 25px; height: 25px; }
  .military-banner__copy strong { font-size: 22px; }
  .military-banner__cta { padding: 9px 12px; font-size: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .military-banner,
  .portal-space {
    transition: none;
  }
  .military-banner:hover {
    transform: none;
  }
}
/* Adapted from the supplied HomeView: grid light, metal orbit, editorial content. */
.portal-hero{min-height:248px;padding:27px 32px 25px;background:#f7f9fc;border:1px solid #edf0f5;border-radius:6px;isolation:isolate}
.portal-hero:after{content:none}.portal-hero__content{max-width:calc(100% - 208px);z-index:2}.portal-hero__lead{max-width:100%;margin:8px 0 17px;font-size:12px}.portal-hero h1{font-size:clamp(26px,2.3vw,35px);letter-spacing:-.045em;white-space:normal;transform:skew(-2deg);transform-origin:left center}.portal-search{max-width:720px;height:50px;box-shadow:0 4px 18px #233b5a07}.portal-quick{margin-top:13px}
.portal-hero__grid{position:absolute;inset:0;z-index:0;background-image:linear-gradient(#1f23290c 1px,transparent 1px),linear-gradient(90deg,#1f23290c 1px,transparent 1px);background-size:56px 56px;mask-image:radial-gradient(ellipse 80% 125% at 50% 0%,#000 8%,transparent 83%);-webkit-mask-image:radial-gradient(ellipse 80% 125% at 50% 0%,#000 8%,transparent 83%);pointer-events:none}
.portal-hero__grid:after{content:"";position:absolute;top:-60%;left:0;width:28%;height:220%;background:linear-gradient(90deg,transparent,#3370ff1e,transparent);animation:home-grid-sweep 9s linear infinite}
.portal-glow{position:absolute;z-index:0;pointer-events:none;border-radius:50%}.portal-glow-a{width:500px;height:500px;top:-280px;right:-100px;background:radial-gradient(closest-side,#3370ff23,transparent 72%);animation:portal-glow-a 18s ease-in-out infinite alternate}.portal-glow-b{width:420px;height:420px;top:40px;left:-190px;background:radial-gradient(closest-side,#3370ff18,transparent 72%);animation:portal-glow-b 24s ease-in-out infinite alternate}
.portal-orbit{position:absolute;right:26px;top:50%;width:178px;height:178px;z-index:1;pointer-events:none;filter:drop-shadow(0 10px 18px #141a2618);animation:portal-orbit-float 7s ease-in-out infinite}
.portal-orbit-ring{position:absolute;inset:19px;border-radius:50%;background:conic-gradient(from 200deg,#fff 0deg,#ccd2da 46deg,#f7f8fa 106deg,#a9b2bd 176deg,#fff 236deg,#d6dae0 300deg,#fff 360deg);mask:radial-gradient(closest-side,#0000 71%,#000 73.5%);-webkit-mask:radial-gradient(closest-side,#0000 71%,#000 73.5%);animation:home-ring-spin 9s linear infinite}
.portal-orbit-arc{position:absolute;inset:0;border-radius:50%;background:conic-gradient(from 0deg,#3370ff00 0deg,#3370ff8c 70deg,#3370ffd9 110deg,#3370ff00 165deg,#3370ff00 360deg);mask:radial-gradient(closest-side,#0000 93.5%,#000 95.5%);-webkit-mask:radial-gradient(closest-side,#0000 93.5%,#000 95.5%);animation:home-arc-spin 6s linear infinite}
.portal-hero__eyebrow{display:flex;align-items:center;gap:10px;font-size:10px;color:#8591a3;letter-spacing:.055em;margin-bottom:9px}.portal-hero-rule{position:relative;width:28px;height:1px;background:#b9c3d0;overflow:hidden}.portal-hero-rule:after{content:"";position:absolute;inset:0;background:#3370ff;animation:home-rule-pass 3.8s ease-in-out infinite}
@keyframes home-grid-sweep{0%{transform:rotate(16deg) translateX(-120%)}62%,100%{transform:rotate(16deg) translateX(520%)}}
@keyframes portal-glow-a{to{transform:translate3d(-180px,100px,0) scale(1.2)}}@keyframes portal-glow-b{to{transform:translate3d(200px,-90px,0)}}
@keyframes portal-orbit-float{0%,100%{transform:translateY(-50%)}50%{transform:translateY(calc(-50% - 16px))}}
@keyframes home-ring-spin{to{transform:rotate(360deg)}}@keyframes home-arc-spin{to{transform:rotate(-360deg)}}@keyframes home-rule-pass{0%,15%{transform:translateX(-110%)}65%,100%{transform:translateX(110%)}}

/* Four editorial panels: shared paper surface, individual topic signatures. */
.portal-spaces{position:relative;gap:13px}
.portal-spaces .portal-space:nth-child(2){--slot-left:50.75%}.portal-spaces .portal-space:nth-child(3){--slot-top:50.75%}.portal-spaces .portal-space:nth-child(4){--slot-left:50.75%;--slot-top:50.75%}
.portal-spaces .portal-space{--accent:57,118,237;display:flex;flex-direction:column;position:relative;min-width:0;padding:0;margin:0;border:1px solid #e0e7f0;border-top:2px solid rgba(var(--accent),.7);border-radius:3px;overflow:hidden;background:#fff;isolation:isolate;box-shadow:0 1px 4px #20375404}
.portal-spaces .portal-space--courses{--accent:34,154,139}.portal-spaces .portal-space--growth{--accent:189,132,44}.portal-spaces .portal-space--student-work{--accent:128,105,189}
.portal-spaces .portal-space:before,.portal-spaces .portal-space:after{content:"";position:absolute;inset:0;pointer-events:none;z-index:-1}
.portal-spaces .portal-space:before{background:linear-gradient(140deg,#fff 42%,rgba(var(--accent),.07));transition:opacity .4s;opacity:.6}
.portal-spaces .portal-space:after{left:54%;bottom:25%;opacity:.18;background-size:18px 18px;background-image:radial-gradient(rgba(var(--accent),.55) .8px,transparent 1px);mask-image:linear-gradient(135deg,transparent,#000);-webkit-mask-image:linear-gradient(135deg,transparent,#000);transition:opacity .5s,transform .7s}
.portal-spaces .portal-space--courses:after{background-image:repeating-linear-gradient(0deg,transparent 0 17px,rgba(var(--accent),.4) 17px 18px);transform:rotate(-18deg) scale(1.4)}
.portal-spaces .portal-space--growth:after{background-size:auto;background-image:repeating-linear-gradient(155deg,transparent 0 23px,rgba(var(--accent),.4) 23px 24px)}
.portal-spaces .portal-space--student-work:after{background-image:linear-gradient(rgba(var(--accent),.35) 1px,transparent 1px),linear-gradient(90deg,rgba(var(--accent),.35) 1px,transparent 1px);background-size:24px 24px}
.portal-spaces .portal-space.is-expanded{border-color:rgba(var(--accent),.45);box-shadow:0 8px 24px #2439570b}
.portal-spaces .portal-space.is-expanded:before{opacity:1}.portal-spaces .portal-space.is-expanded:after{opacity:.35;transform:translate(-12px,8px)}
.portal-space__serial{position:absolute;right:46px;top:0;color:rgba(var(--accent),.08);font-family:Georgia,serif;font-size:73px;line-height:1;letter-spacing:-.08em;pointer-events:none;transition:transform .6s}
.portal-space.is-expanded .portal-space__serial{transform:translate(-7px,5px) scale(1.2)}
.portal-space__caption{display:flex;align-items:center;gap:7px;margin:11px 14px 2px;font-size:8px;letter-spacing:.11em;color:rgba(var(--accent),.8);white-space:nowrap;position:relative}
.portal-space__caption>span{height:2px;width:20px;background:rgba(var(--accent),.75);transform-origin:left;transition:transform .55s}
.portal-space.is-expanded .portal-space__caption>span{transform:scaleX(1.4);margin-right:8px}
.portal-spaces .portal-space>header{padding:3px 13px 3px;gap:8px;min-height:33px;flex-shrink:0;position:relative}.portal-spaces .portal-space header:before{content:none}
.portal-spaces .portal-space__icon{margin:0;color:rgb(var(--accent))}.portal-spaces .portal-space__icon svg{width:17px;height:17px}
.portal-spaces .portal-space h3{font-size:15px;line-height:1.5;padding:0;font-weight:600;white-space:nowrap;letter-spacing:-.025em}
.portal-space__expand{display:grid;place-items:center;width:23px;height:23px;padding:0;border:0;border-radius:2px;background:rgba(var(--accent),.055);color:rgba(var(--accent),.7);font-size:17px!important;margin-left:auto;flex-shrink:0}
.portal-space__expand:hover,.portal-space__expand[aria-expanded=true]{background:rgba(var(--accent),.12);color:rgb(var(--accent))}
.portal-spaces .portal-space__tags{display:flex;align-items:center;flex-wrap:wrap;gap:4px;list-style:none;padding:5px 12px 7px;margin:0;border-bottom:1px solid #e9edf3;flex-shrink:0;min-height:32px}
.portal-space__tags li{display:block;margin:0;padding:0;min-width:0}
.portal-spaces .portal-space__tags li a,.portal-spaces .portal-space__tags .portal-space__pending{display:inline-flex;align-items:center;justify-content:flex-start;gap:3px;min-height:20px;font-size:10px;line-height:1.6;color:#637187;background:rgba(var(--accent),.055);border:1px solid transparent;border-radius:3px;padding:1px 6px;white-space:nowrap}
.portal-spaces .portal-space__tags li a:hover{color:rgb(var(--accent));border-color:rgba(var(--accent),.22);background:rgba(var(--accent),.11)}
.portal-spaces .portal-space__tags .portal-space__pending{color:#929dab;background:#f3f5f7}.portal-space__tags .portal-space__pending small{font-size:8px;color:#a6afbd}
.portal .portal-space-feature{display:none;margin:9px 15px 4px;padding-left:10px;border-left:2px solid rgba(var(--accent),.45);font-size:11px;line-height:1.7;color:#78859a}
.portal .portal-space.is-expanded .portal-space-feature{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;flex-shrink:0}
.portal-spaces .portal-space__content{list-style:none;margin:0;padding:4px 9px;flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column;justify-content:space-evenly;gap:0}
.portal-spaces .portal-space__content>li{min-width:0;flex-shrink:0}.portal-spaces .portal-space__content>li:nth-child(n+3){display:none}
.portal-spaces .portal-space.is-expanded .portal-space__content>li{display:block}
.portal-spaces .portal-content-link{display:flex;align-items:center;gap:7px;padding:6px 4px;min-height:29px;font-size:12px;color:#354764;border-radius:2px;transition:background .2s,color .2s}
.portal-spaces .portal-content-link:hover{color:rgb(var(--accent));background:rgba(var(--accent),.075)}
.portal-spaces .portal-content-link .portal-row-kind{font-size:8px;color:rgba(var(--accent),.75);margin-right:0;flex-shrink:0;min-width:22px;text-align:center}
.portal-spaces .portal-content-link .portal-row-title{font-size:inherit;color:inherit;margin-right:0;flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.portal-content-link time{font-size:10px;color:#99a5b8;white-space:nowrap;font-variant-numeric:tabular-nums;flex-shrink:0}
.portal-spaces .portal-space__footer{display:flex;align-items:center;gap:8px;border-top:1px solid #e8edf5;margin:0 13px;padding:7px 0;flex-shrink:0;font-size:9px;color:#99a4b5}
.portal-space__footer>span{letter-spacing:.04em}.portal-space__footer b{color:rgb(var(--accent));font-weight:500}.portal-space__footer small{font-size:9px}.portal-space__footer a{margin-left:auto;color:#7c8ca4;font-size:9px}.portal-space__footer a:hover{color:rgb(var(--accent))}
.portal-space__empty{font-size:12px;color:#a1adbe;padding:12px 8px}
@media(min-width:901px){
 .portal-spaces{height:432px;display:block}
 .portal-spaces .portal-space{position:absolute;left:var(--slot-left,0);top:var(--slot-top,0);width:var(--slot-width,49.25%);height:var(--slot-height,49.25%);transition:left .52s cubic-bezier(.22,1,.36,1),top .52s cubic-bezier(.22,1,.36,1),width .52s cubic-bezier(.22,1,.36,1),height .52s cubic-bezier(.22,1,.36,1),border-color .3s,box-shadow .4s}
 .portal-spaces.has-expanded .portal-space:not(.is-expanded) .portal-space__caption{display:none}
 .portal-spaces.has-expanded .portal-space:not(.is-expanded)>header{padding-top:6px;padding-bottom:0;min-height:31px}
 .portal-spaces.has-expanded .portal-space:not(.is-expanded) .portal-space__tags{padding-top:3px;padding-bottom:4px;min-height:27px}
 .portal-spaces.has-expanded .portal-space:not(.is-expanded) .portal-space__content>li:nth-child(n+2){display:none}
 .portal-spaces.has-expanded .portal-space:not(.is-expanded) .portal-space__content{padding-top:0;padding-bottom:0}
 .portal-spaces.has-expanded .portal-space:not(.is-expanded) .portal-space__footer{padding-top:4px;padding-bottom:4px}
 .portal-spaces.has-expanded .portal-space:not(.is-expanded) .portal-space__footer small{display:none}
 .portal-spaces .portal-space.is-expanded .portal-content-link{font-size:12px;min-height:28px;padding-top:5px;padding-bottom:5px}
}
@media(min-width:1550px){.portal-spaces{height:450px}.portal-spaces .portal-space h3{font-size:17px}.portal-hero__content{max-width:calc(100% - 224px)}}
@media(max-height:800px) and (min-width:901px){.portal-hero{min-height:222px;padding-top:21px;padding-bottom:20px}.portal-hero__eyebrow{margin-bottom:6px}.portal-hero__lead{margin-bottom:13px}.portal-orbit{width:155px;height:155px}.portal-search{height:47px}}
@media(max-width:1150px){.portal-hero__content{max-width:calc(100% - 170px)}.portal-orbit{width:150px;height:150px;right:17px}.portal-hero{padding-left:26px;padding-right:26px}.portal-hero h1{font-size:27px}.portal-spaces .portal-space h3{font-size:14px}}
@media(max-width:900px){.portal-spaces{display:grid;grid-template-columns:1fr 1fr;gap:11px}.portal-spaces .portal-space{min-height:207px}.portal-spaces .portal-space.is-expanded{grid-column:1/-1;min-height:380px}.portal-hero h1{font-size:25px}.portal-hero__lead{font-size:11px}.portal-orbit{width:132px;height:132px}.portal-hero__content{max-width:calc(100% - 150px)}}
@media(max-width:700px){.portal-hero{padding:23px 18px}.portal-hero__content{max-width:100%}.portal-hero h1{max-width:calc(100% - 85px);font-size:25px}.portal-hero__lead{max-width:calc(100% - 70px)}.portal-orbit{width:90px;height:90px;top:57px;right:13px;opacity:.8}.portal-orbit-ring{inset:10px}.portal-search{margin-top:14px;height:48px;background:#fff}.portal-hero__eyebrow{font-size:9px}.portal-spaces .portal-space>header{gap:6px;padding-left:10px;padding-right:10px}.portal-spaces .portal-space h3{font-size:13px;white-space:normal}.portal-spaces .portal-space__icon{display:none}.portal-content-link time{display:none}.portal-spaces .portal-content-link{font-size:11px}.portal-space__caption{margin-left:10px;letter-spacing:.04em;font-size:7px}.portal-space__footer small{display:none}.portal-space__serial{right:20px;font-size:60px}.portal-spaces .portal-space__tags{padding-left:9px;padding-right:9px}}
@media(max-width:380px){.portal-spaces{grid-template-columns:1fr}.portal-spaces .portal-space.is-expanded{grid-column:auto}.portal-hero h1{font-size:22px}.portal-orbit{width:72px;height:72px}}
@media(prefers-reduced-motion:reduce){.portal-hero__grid:after,.portal-glow,.portal-orbit,.portal-orbit-ring,.portal-orbit-arc,.portal-hero-rule:after{animation:none}.portal-orbit{transform:translateY(-50%)}.portal-hero__grid:after{opacity:0}.portal-spaces .portal-space,.portal-spaces .portal-space:before,.portal-spaces .portal-space:after,.portal-space__serial,.portal-space__caption>span{transition:none}}


.portal *, .portal *::before, .portal *::after { box-sizing: border-box; }
.portal-main > * { min-width: 0; }
.portal-hero__eyebrow { position:relative; }
.portal-hero__eyebrow span { position:relative; width:28px; height:1px; clip-path:none; }
.portal-space__content a, .portal-space__footer a { text-decoration:none; }
.portal-space__tags li { margin:0; padding:0; }
.portal-space__pending small { font-size:8px; margin-left:3px; }
.portal-space__footer .is-disabled { margin-left:auto; }
.portal-updates { padding:0; margin:0; list-style:none; }
.portal-updates a { display:flex; align-items:center; gap:12px; min-height:42px; padding:8px 0; border-bottom:1px solid #edf1f6; color:#354764; font-size:12px; text-decoration:none; }
.portal-updates a:hover { color:var(--iwiki-primary); }
.portal-updates a>span { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.portal-updates small, .portal-updates time { flex:none; font-size:10px; color:#99a5b8; }
.portal-empty { color:#8a97aa; padding:14px 0; font-size:12px; line-height:1.8; }
.portal-load-error { margin-top:18px; font-size:12px; color:#8a6e3c; }
.portal-load-error button { border:0; background:none; color:var(--iwiki-primary); cursor:pointer; }
@media(min-width:901px){ .portal-hero{min-height:222px} .portal-main{gap:26px;margin-top:23px} .portal-section-head h2{font-size:19px} .military-banner{min-height:76px;padding:14px 24px;margin-top:18px;gap:16px} .military-banner__mark{width:42px;height:42px}.military-banner__mark svg{width:26px;height:26px}.military-banner__copy strong{font-size:22px}.military-banner__copy small{font-size:11px} }
@media(max-width:1150px) and (min-width:901px){.portal-main{grid-template-columns:minmax(0,1fr) 250px;gap:20px}.portal-spaces .portal-space h3{font-size:13px}.portal-spaces.has-expanded .portal-space:not(.is-expanded) h3{font-size:12px;white-space:normal}.portal-personal{padding:16px}.portal-personal h2{font-size:17px}.portal-personal .portal-text-link{font-size:10px}}
@media(max-width:900px){.portal-spaces .portal-space{width:auto;height:auto;left:auto;top:auto}.portal-spaces .portal-space.is-expanded .portal-space__content{overflow:visible}.portal-spaces .portal-space{min-height:216px}}
@media(max-width:700px){.portal-updates small{display:none}.portal-hero h1{max-width:calc(100% - 75px)}.portal-hero__lead{max-width:calc(100% - 65px)}.portal-section-head h2{font-size:19px}.portal-secondary{margin-top:22px}}

.portal .portal-hero__lead { margin:8px 0 17px; }
.portal .portal-space__caption { margin:11px 14px 2px; }
.portal-secondary { grid-template-columns:minmax(0,1fr) minmax(0,1.1fr); }
.portal-secondary > section { min-width:0; }
@media(max-width:700px){ .portal-secondary { grid-template-columns:minmax(0,1fr); } .portal-hero h1 span { display:block; } }

/* Share the directory's total height so the personal card ends level with panels 03/04. */
.portal-main { --portal-board-height:432px; --portal-directory-heading:46px; }
.portal-side { display:grid; gap:14px; min-width:0; }
@media(min-width:901px){
  .portal-directory>.portal-section-head { min-height:29px; margin-bottom:17px; }
  .portal-spaces { height:var(--portal-board-height); }
  .portal-side { height:calc(var(--portal-board-height) + var(--portal-directory-heading)); grid-template-rows:106px minmax(0,1fr); }
  .portal-personal { display:flex; flex-direction:column; padding:15px 18px; min-height:0; }
  .portal-personal>header { align-items:center; }
  .portal-personal h2 { font-size:18px; }
  .portal-personal>p { margin-top:5px; font-size:11px; }
  .portal-recent { padding:12px 0 10px; max-height:91px; overflow:auto; flex:none; }
  .portal-recent h3 { margin-bottom:5px; font-size:11px; }
  .portal-recent__empty { font-size:11px; }
  .portal-personal>nav { margin-top:auto; }
  .portal-personal__entry { min-height:46px; gap:11px; }
  .portal-personal__entry b,.portal-create b { font-size:12px; }
  .portal-personal__entry small,.portal-create small { font-size:10px; }
  .portal-create { margin-top:10px; padding:9px 11px; min-height:53px; }
}
@media(min-width:1550px){ .portal-main { --portal-board-height:450px; } }
@media(max-width:1150px) and (min-width:901px){.portal-personal{padding:15px 14px}.portal-personal h2{font-size:16px}.portal-personal .portal-text-link{font-size:9px}}
@media(max-width:900px){.portal-side{height:auto;grid-template-rows:auto auto;gap:16px}}

/* 组织专属主页：非 SSE 组织按管理员配置的首页/根页面渲染 */
.org-home {
  --org-accent: var(--iwiki-primary);
  max-width: 1180px;
  margin: 0 auto;
  padding: 28px clamp(16px, 3vw, 32px) 48px;
}
.org-home__hero {
  padding: 26px 28px;
  border-radius: 18px;
  border: 1px solid var(--iwiki-border);
  border-left: 6px solid var(--org-accent);
  background:
    linear-gradient(135deg, color-mix(in srgb, var(--org-accent) 12%, transparent), transparent 62%),
    var(--iwiki-surface);
  margin-bottom: 20px;
}
.org-home__eyebrow {
  margin: 0 0 8px;
  font-size: 12px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--org-accent);
  font-weight: 600;
}
.org-home__title {
  margin: 0;
  font-size: clamp(22px, 3vw, 32px);
  line-height: 1.25;
  color: var(--iwiki-fg);
}
.org-home__desc {
  margin: 10px 0 0;
  color: var(--iwiki-muted-fg);
  font-size: 14px;
  line-height: 1.6;
}
.org-home__body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 20px;
  align-items: start;
}
.org-home__doc {
  padding: 28px clamp(18px, 3vw, 36px);
  border-radius: 18px;
  border: 1px solid var(--iwiki-border);
  min-height: 320px;
}
.org-home__side {
  display: flex;
  flex-direction: column;
  gap: 10px;
  position: sticky;
  top: 84px;
}
.org-home__link {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 13px 15px;
  border-radius: 12px;
  border: 1px solid var(--iwiki-border);
  background: var(--iwiki-surface);
  color: var(--iwiki-fg);
  text-align: left;
  text-decoration: none;
  font: inherit;
  cursor: pointer;
}
.org-home__link:hover {
  border-color: var(--org-accent);
}
.org-home__link strong {
  font-size: 11px;
  font-weight: 600;
  color: var(--org-accent);
}
.org-home__link span {
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 900px) {
  .org-home__body { grid-template-columns: minmax(0, 1fr); }
  .org-home__side { position: static; }
}
</style>
