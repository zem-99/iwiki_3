<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { HOME_SECTIONS, resolveHomeDestination, type HomeSection } from '@/constants/home-sections';
import { useStartNewDocument } from '@/composables/wiki/useStartNewDocument';
import heroCampusScene from '@/assets/portal/hero-campus-scene.webp';

const router = useRouter();
const wiki = useWikiStore();
const { startNewDocument, starting } = useStartNewDocument();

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

function secondaryEntriesFor(key: HomeSection['key']) {
  if (key === 'research') {
    return [
      { label: '教师与方向', to: '/research' },
      { label: '项目成果', to: '/research' },
    ];
  }
  if (key === 'growth') {
    return [
      { label: '升学经验', to: '/growth/postgraduate' },
      { label: '职业发展', to: '/growth/career' },
    ];
  }
  if (key === 'student-work') {
    return [
      { label: '活动策划', to: '/student-work?section=plans' },
      { label: '工作方法', to: '/student-work?section=methods' },
    ];
  }
  const courseDestination = sectionDestinations.value.courses;
  if (!courseDestination) return [];
  return [
    { label: '课程资料', to: courseDestination },
    { label: '资料广场', to: `${courseDestination}?panel=plaza` },
  ];
}

function toggleSection(key: HomeSection['key']) {
  expandedSection.value = expandedSection.value === key ? null : key;
}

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
  try {
    const pages = await wiki.loadMyDocuments();
    personalDocuments.value = pages.slice(0, 3);
  } catch {
    personalDocuments.value = [];
  }
});
</script>

<template>
  <div class="portal" data-portal-home>
    <section class="portal-hero" aria-labelledby="portal-hero-title">
      <span class="portal-hero__grid" aria-hidden="true"></span>
      <span class="portal-hero__scene" data-hero-scene :style="{ backgroundImage: `url(${heroCampusScene})` }" aria-hidden="true"></span>
      <div class="portal-hero__content">
        <p class="portal-hero__eyebrow"><span aria-hidden="true"></span>iWiki / 学院知识</p>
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
          <RouterLink to="/search?q=课程">课程资料</RouterLink>
          <RouterLink to="/search?q=导师">导师</RouterLink>
          <RouterLink to="/search?q=科研方向">科研方向</RouterLink>
          <RouterLink to="/search?q=保研经验">保研经验</RouterLink>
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
        <div class="portal-spaces">
          <article
            v-for="section in sectionEntries"
            :key="section.key"
            class="portal-space"
            :class="[`portal-space--${section.key}`, { 'is-expanded': expandedSection === section.key }]"
            data-section-entry
          >
            <span class="portal-space__serial" aria-hidden="true">{{ section.title.slice(0, 1) }}</span>
            <p class="portal-space__caption"><span aria-hidden="true"></span>{{ section.description }}</p>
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
                <span aria-hidden="true">＋</span><span class="portal-sr-only">展开{{ section.title }}</span>
              </button>
            </header>
            <ul class="portal-space__tags" :aria-label="`${section.title}二级入口`">
              <li v-for="entry in section.secondaryEntries" :key="entry.label">
                <RouterLink :to="entry.to">{{ entry.label }}</RouterLink>
              </li>
              <li v-if="!section.secondaryEntries.length">
                <span class="portal-space__pending">空间入口待配置</span>
              </li>
            </ul>
            <div :id="`portal-space-panel-${section.key}`" class="portal-space__panel">
              <RouterLink
                v-if="section.destination"
                data-section-link
                class="portal-space__enter"
                :to="section.destination"
              >进入板块 →</RouterLink>
              <span v-else class="portal-space__enter is-disabled">入口确认后开放</span>
            </div>
          </article>
        </div>
      </section>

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

    <div class="portal-secondary">
      <section aria-labelledby="portal-qa-title">
        <header class="portal-section-head">
          <h2 id="portal-qa-title">知识问答</h2>
          <RouterLink class="portal-text-link" to="/qa">进入问答广场 →</RouterLink>
        </header>
        <div class="portal-qa-card">
          <p>从阅读中的疑问开始，把课堂、项目和经验里的答案留下来。</p>
          <RouterLink to="/qa">提问或回答</RouterLink>
        </div>
      </section>
      <section aria-labelledby="portal-space-title">
        <header class="portal-section-head">
          <h2 id="portal-spaces-title">全部知识库</h2>
          <RouterLink class="portal-text-link" to="/spaces">管理空间 →</RouterLink>
        </header>
        <div class="portal-qa-card">
          <p>浏览公开知识库、检查共享进度，或进入自己的个人空间继续创作。</p>
          <RouterLink to="/spaces">查看空间</RouterLink>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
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
.portal-hero__scene {
  position: absolute;
  inset: 0 0 0 auto;
  z-index: 0;
  width: 47%;
  background-position: right center;
  background-size: cover;
  background-repeat: no-repeat;
  opacity: .82;
  mask-image: linear-gradient(to right, transparent, #000 42%);
  -webkit-mask-image: linear-gradient(to right, transparent, #000 42%);
  pointer-events: none;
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
.portal-space__panel {
  display: grid;
  min-height: 38px;
  align-items: center;
  margin: 0 13px;
}
.portal-space__enter {
  color: #7c8ca4;
  font-size: 11px;
  text-decoration: none;
}
.portal-space__enter:hover {
  color: var(--iwiki-primary);
}
.portal-space__enter.is-disabled {
  color: #a1adbe;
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
  .portal-hero__scene { width: 65%; opacity: .28; }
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
</style>
