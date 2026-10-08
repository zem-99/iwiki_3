<script setup lang="ts">
import { computed, ref } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import type { WikiPage } from '@/stores/wiki';
import {
  EXPERIENCE_FEATURED_CONFIG_KEY, EXPERIENCE_GUIDE_CONFIG_KEY, EXPERIENCE_GUIDES,
  EXPERIENCE_SOURCE_AUTHOR_CONFIG_KEY, EXPERIENCE_SOURCE_URL_CONFIG_KEY,
  EXPERIENCE_SOURCE_YEAR_CONFIG_KEY, EXPERIENCE_TOPIC_CONFIG_KEY,
  type ExperienceGuideDefinition, type ExperienceGuideKey,
} from '@/constants/growth-experience';
import { GROWTH_DOCUMENTS, growthGuideLocation } from '@/utils/growth-home';
import { warmDocument } from '@/utils/document-prefetch';
import { getAppBasePath } from '@/config/app-base';

const props = withDefaults(defineProps<{ pages?: WikiPage[]; loading?: boolean; error?: string }>(), { pages: () => [], loading: false, error: '' });
defineEmits<{ retry: [] }>();
const route = useRoute();
const router = useRouter();
const query = ref('');
const selectedTopic = ref<ExperienceGuideKey | 'all'>('all');
const activeTab = computed(() => route.query.tab === 'featured' ? 'featured' : 'guides');
const guideTarget = (guide: ExperienceGuideDefinition) => growthGuideLocation(guide.key, props.pages);
/**
 * 保研 / 实习求职是 iframe 静态应用（`knowledge/<topic>/index.html`），冷加载有明显延迟。
 * 悬停或键盘聚焦入口时先预热文档本体，点击后首屏更快。
 */
function warmGuide(key: ExperienceGuideKey) {
  if (key === 'postgraduate' || key === 'career') warmDocument(`${getAppBasePath()}knowledge/${key}/index.html`);
}
function additionalGuides(guide: ExperienceGuideDefinition) {
  const pages = props.pages.filter(page => page.pageConfig?.[EXPERIENCE_GUIDE_CONFIG_KEY] === guide.key);
  return guide.key in GROWTH_DOCUMENTS ? pages : pages.slice(1);
}
const featuredPages = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase('zh-CN');
  return props.pages
    .filter(page => page.pageConfig?.[EXPERIENCE_FEATURED_CONFIG_KEY] === true)
    .filter(page => selectedTopic.value === 'all' || page.pageConfig?.[EXPERIENCE_TOPIC_CONFIG_KEY] === selectedTopic.value)
    .filter(page => !keyword || `${page.title} ${sourceAuthor(page)}`.toLocaleLowerCase('zh-CN').includes(keyword))
    .slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
});
function openPage(page: WikiPage) {
  const sourceUrl = page.pageConfig?.[EXPERIENCE_SOURCE_URL_CONFIG_KEY];
  if (typeof sourceUrl === 'string' && /^https?:\/\//i.test(sourceUrl)) { window.open(sourceUrl, '_blank', 'noopener,noreferrer'); return; }
  void router.push({ name: 'page', params: { spaceId: page.spaceId, pageId: page.id } });
}
function sourceAuthor(page: WikiPage) {
  const value = page.pageConfig?.[EXPERIENCE_SOURCE_AUTHOR_CONFIG_KEY];
  return typeof value === 'string' && value.trim() ? value.trim() : page.editor;
}
function sourceYear(page: WikiPage) {
  const value = page.pageConfig?.[EXPERIENCE_SOURCE_YEAR_CONFIG_KEY];
  return typeof value === 'string' && /^\d{4}$/.test(value) ? value : page.updatedAt.slice(0, 4);
}
function hasExternalSource(page: WikiPage) {
  const value = page.pageConfig?.[EXPERIENCE_SOURCE_URL_CONFIG_KEY];
  return typeof value === 'string' && /^https?:\/\//i.test(value);
}
function topicLabel(page: WikiPage) {
  return EXPERIENCE_GUIDES.find(guide => guide.key === page.pageConfig?.[EXPERIENCE_TOPIC_CONFIG_KEY])?.title ?? '成长经验';
}
</script>

<template>
  <div class="experience-view">
    <div class="experience-view__inner">
      <header class="experience-hero">
        <div>
          <p class="iwiki-eyebrow">同学们走过的路</p>
          <h1 class="iwiki-page-title">学生成长经验库</h1>
          <p class="experience-hero__desc">按主题阅读整理后的指南，也可以回到精华帖子查看完整经验。</p>
        </div>
      </header>

      <p v-if="error" class="experience-view__error" role="alert">{{ error }} <button type="button" @click="$emit('retry')">重新加载</button></p>
      <p v-if="loading" class="experience-view__hint" role="status">正在加载成长经验……</p>

      <section v-if="activeTab === 'guides'" class="experience-section">
        <div class="experience-section__head">
          <div>
            <h2>专题指南</h2>
            <p>选择一个主题，阅读持续维护的经验文档。</p>
          </div>
          <span>共 4 个专题</span>
        </div>

        <div class="guide-grid">
          <div
            v-for="guide in EXPERIENCE_GUIDES"
            :key="guide.key"
            class="guide-card-wrap"
          >
            <component :is="guideTarget(guide) ? RouterLink : 'div'" class="guide-card"
              :class="[`guide-card--${guide.tone}`, { 'guide-card--pending': !guideTarget(guide) }]"
              :to="guideTarget(guide)" :aria-disabled="!guideTarget(guide) ? 'true' : undefined"
              @mouseenter="warmGuide(guide.key)" @focusin="warmGuide(guide.key)">
            <span class="guide-card__icon" aria-hidden="true">
              <svg v-if="guide.icon === 'study'" viewBox="0 0 24 24"><path d="m3 8 9-5 9 5-9 5-9-5Zm4 3.2V16c2.8 2.2 7.2 2.2 10 0v-4.8M21 9v6" /></svg>
              <svg v-else-if="guide.icon === 'document'" viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h4" /></svg>
              <svg v-else-if="guide.icon === 'career'" viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M9 7V5h6v2M3 12h18M10 12v2h4v-2" /></svg>
              <svg v-else viewBox="0 0 24 24"><path d="M12 21v-9M12 16c-5 0-8-3-8-8 5 0 8 3 8 8Zm0-4c0-5 3-8 8-8 0 5-3 8-8 8Z" /></svg>
            </span>
            <span class="guide-card__title">{{ guide.title }}</span>
            <span class="guide-card__desc">{{ guide.description }}</span>
            <span class="guide-card__topics">{{ guide.topics.join(' · ') }}</span>
            <span class="guide-card__action">
              {{ guideTarget(guide) ? '进入专题文档' : '专题文档待收录' }}
              <span v-if="guideTarget(guide)" aria-hidden="true">→</span>
            </span>
            </component>
            <div v-if="additionalGuides(guide).length" class="guide-card__additional">
              <RouterLink v-for="page in additionalGuides(guide)" :key="page.id" :to="{ name: 'page', params: { spaceId: page.spaceId, pageId: page.id } }">{{ page.title }} →</RouterLink>
            </div>
          </div>
        </div>

        <div class="experience-note">
          <strong>按主题整理，保留完整经历</strong>
          <span>保研专题与实习求职专题保留原有全文和讨论；已收录的经验帖可在“精华帖子”中浏览。</span>
        </div>
      </section>

      <section v-else class="experience-section">
        <div class="experience-section__head">
          <div>
            <h2>精华帖子</h2>
            <p>查看专题指南引用的完整经验和原始上下文。</p>
          </div>
          <span>共 {{ featuredPages.length }} 篇</span>
        </div>

        <div class="featured-tools">
          <label class="featured-search">
            <span aria-hidden="true">⌕</span>
            <input v-model="query" type="search" placeholder="搜索帖子与经验" />
          </label>
          <div class="featured-filters" aria-label="主题筛选">
            <button type="button" :class="{ active: selectedTopic === 'all' }" @click="selectedTopic = 'all'">全部</button>
            <button
              v-for="guide in EXPERIENCE_GUIDES"
              :key="guide.key"
              type="button"
              :class="{ active: selectedTopic === guide.key }"
              @click="selectedTopic = guide.key"
            >
              {{ guide.title }}
            </button>
          </div>
        </div>

        <div v-if="featuredPages.length" class="featured-list">
          <button v-for="page in featuredPages" :key="page.id" type="button" @click="openPage(page)">
            <span>
              <strong>{{ page.title }}</strong>
              <small>{{ sourceAuthor(page) }} · {{ sourceYear(page) }} · {{ topicLabel(page) }}</small>
            </span>
            <span class="featured-list__target">
              {{ hasExternalSource(page) ? '查看原帖' : '阅读全文' }}
              <span aria-hidden="true">→</span>
            </span>
          </button>
        </div>
        <div v-else-if="!loading && !error" class="featured-empty">
          <strong>暂时没有匹配的精华帖子</strong>
          <span>收录帖子后会在这里展示，专题指南中的摘录也会链接到对应原文。</span>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.experience-view { background: var(--iwiki-card); }
.experience-view__inner { width: 100%; max-width: 68rem; margin: 0 auto; padding: 2rem 2rem 4rem; }
.experience-view__hint { color: var(--iwiki-muted-fg); font-size: .875rem; }
.experience-hero { display: flex; justify-content: space-between; gap: 1rem; padding: .5rem 0 1.75rem; }
.experience-hero__desc { margin: .55rem 0 0; color: var(--iwiki-muted-fg); font-size: .9rem; line-height: 1.65; }
.experience-section__head { display: flex; align-items: flex-end; justify-content: space-between; gap: 1rem; margin-bottom: 1.25rem; }
.experience-section__head h2 { margin: 0; color: var(--iwiki-fg); font-size: 1.25rem; }
.experience-section__head p { margin: .4rem 0 0; color: var(--iwiki-muted-fg); font-size: .85rem; }
.experience-section__head > span { color: var(--iwiki-muted-fg); font-size: .75rem; }
.guide-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.35rem; width: min(100%, 52rem); }
.guide-card { --guide-color: #3370ff; --guide-bg: #eef5ff; display: flex; min-height: 18rem; flex-direction: column; align-items: flex-start; padding: 1.75rem 1.6rem 1.45rem; border: 1px solid color-mix(in srgb, var(--guide-color) 26%, #e4e9f0); border-radius: 1rem; background: var(--guide-bg); text-align: left; font: inherit; text-decoration: none; cursor: pointer; transition: transform .18s ease, box-shadow .18s ease, background-color .18s ease; }
.guide-card:hover:not(.guide-card--pending) { transform: translateY(-2px); box-shadow: 0 10px 25px rgb(15 23 42 / 8%); }
.guide-card--green { --guide-color: #00a87b; --guide-bg: #effbf7; }
.guide-card--orange { --guide-color: #ef6c2c; --guide-bg: #fff6ef; }
.guide-card--violet { --guide-color: #8658e8; --guide-bg: #f7f2ff; }
.guide-card--pending { cursor: default; opacity: .68; }
.guide-card:focus-visible, .guide-card__additional a:focus-visible, .featured-list button:focus-visible, .featured-filters button:focus-visible { outline: 2px solid var(--iwiki-primary); outline-offset: 4px; }
.guide-card__additional { display: grid; gap: 8px; padding: 12px 4px 0; }
.guide-card__additional a { color: var(--iwiki-primary); font-size: 13px; }
.experience-view__error { color: #a24825; font-size: 13px; line-height: 1.6; }
.experience-view__error button { color: var(--iwiki-primary); border: 0; background: transparent; text-decoration: underline; cursor: pointer; font: inherit; }
.guide-card__icon { display: grid; width: 3.75rem; height: 3.75rem; margin-bottom: 1.25rem; place-items: center; border-radius: 50%; color: var(--guide-color); background: #fff; }
.guide-card__icon svg { width: 2.15rem; height: 2.15rem; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; }
.guide-card__title { color: var(--iwiki-fg); font-size: 1.55rem; font-weight: 700; letter-spacing: -.02em; }
.guide-card__desc { margin-top: .75rem; color: var(--iwiki-fg-secondary); font-size: .96rem; line-height: 1.7; }
.guide-card__topics { margin-top: .35rem; color: var(--iwiki-muted-fg); font-size: .88rem; line-height: 1.6; }
.guide-card__action { display: flex; width: 100%; justify-content: space-between; margin-top: auto; padding-top: 1.25rem; color: var(--guide-color); font-size: .95rem; font-weight: 600; }
.experience-note { display: flex; width: min(100%, 52rem); flex-direction: column; gap: .3rem; margin-top: 1.35rem; padding: 1rem 1.35rem; border: 1px solid var(--iwiki-border-subtle); border-radius: .8rem; background: var(--iwiki-muted); color: var(--iwiki-fg); font-size: .9rem; }
.experience-note span { color: var(--iwiki-muted-fg); }
.featured-tools { display: flex; flex-direction: column; gap: .85rem; margin-bottom: 1rem; }
.featured-search { display: flex; align-items: center; gap: .55rem; padding: .65rem .8rem; border: 1px solid var(--iwiki-border); border-radius: .6rem; color: var(--iwiki-muted-fg); }
.featured-search:focus-within { border-color: var(--iwiki-primary); box-shadow: 0 0 0 2px var(--iwiki-primary-shadow); }
.featured-search input { width: 100%; border: 0; outline: 0; background: transparent; color: var(--iwiki-fg); font: inherit; font-size: .85rem; }
.featured-filters { display: flex; flex-wrap: wrap; gap: .4rem; }
.featured-filters button { padding: .35rem .75rem; border: 0; border-radius: 999px; background: var(--iwiki-muted); color: var(--iwiki-muted-fg); font: inherit; font-size: .75rem; cursor: pointer; }
.featured-filters button.active { background: color-mix(in srgb, var(--iwiki-primary) 12%, transparent); color: var(--iwiki-primary); font-weight: 600; }
.featured-list { display: flex; flex-direction: column; gap: .55rem; }
.featured-list button { display: flex; align-items: center; justify-content: space-between; padding: .95rem 1rem; border: 1px solid var(--iwiki-border-subtle); border-radius: .65rem; background: var(--iwiki-card); color: var(--iwiki-primary); text-align: left; font: inherit; cursor: pointer; }
.featured-list button:hover { border-color: var(--iwiki-primary); }
.featured-list button > span:first-child { display: flex; min-width: 0; flex-direction: column; gap: .3rem; }
.featured-list strong { overflow: hidden; color: var(--iwiki-fg); font-size: .88rem; text-overflow: ellipsis; white-space: nowrap; }
.featured-list small { color: var(--iwiki-muted-fg); font-size: .72rem; }
.featured-list__target { display: inline-flex; align-items: center; gap: .35rem; flex-shrink: 0; font-size: .75rem; }
.featured-empty { display: flex; min-height: 12rem; flex-direction: column; align-items: center; justify-content: center; gap: .4rem; border: 1px dashed var(--iwiki-border); border-radius: .75rem; color: var(--iwiki-fg); text-align: center; }
.featured-empty span { max-width: 28rem; color: var(--iwiki-muted-fg); font-size: .8rem; line-height: 1.6; }
@media (max-width: 700px) {
  .experience-view__inner { padding: 1.5rem 1rem 2.5rem; }
  .guide-grid { grid-template-columns: 1fr; }
  .guide-card { min-height: 18rem; padding: 1.4rem; }
}
</style>
