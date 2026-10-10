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
          <p class="iwiki-eyebrow">GROWTH &amp; STORIES</p>
          <h1 class="iwiki-page-title">{{ activeTab === 'guides' ? '成长经验' : '精华帖子' }}</h1>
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
.experience-view { background: #fff; font-family: var(--course-topic-font); color: var(--course-topic-ink); }
.experience-view__inner { box-sizing: border-box; width: 100%; max-width: 1080px; margin: 0 auto; padding: 48px clamp(24px,5vw,68px) 64px; }
.experience-hero { margin-bottom: 30px; }
.experience-hero .iwiki-eyebrow { margin: 0; color: #8399ba; font-size: 10px; letter-spacing: .15em; font-style: normal; }
.experience-hero .iwiki-page-title { margin: 12px 0; color: var(--course-topic-ink); font-size: 32px; line-height: 1.5; font-weight: 750; letter-spacing: -.03em; font-style: normal; }
.experience-hero__desc { margin: 0; color: #7b8aa0; font-size: 13px; line-height: 1.8; }
.experience-section__head { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; margin-bottom: 18px; }
.experience-section__head h2 { font-size: 16px; font-weight: 600; margin: 0; color: #314563; }
.experience-section__head p { margin: 6px 0 0; color: #73839a; font-size: 12px; line-height: 1.75; }
.experience-section__head > span { white-space: nowrap; color: #8490a3; font-size: 11px; }
.guide-grid { display: flex; flex-direction: column; gap: 12px; }
.guide-card { display: grid; grid-template-columns: 48px minmax(0,1fr) 20px; column-gap: 18px; padding: 22px; border: 1px solid #e2e9f2; border-radius: 12px; background: #fff; text-align: left; font: inherit; text-decoration: none; transition: border-color .16s, box-shadow .16s; }
.guide-card:hover:not(.guide-card--pending) { border-color: #9eb9e0; box-shadow: 0 5px 18px rgb(47 77 119 / 6%); }
.guide-card--pending { color: #8490a3; }
.guide-card__icon { display: grid; place-items: center; grid-row: 1/4; align-self: center; width: 48px; height: 48px; border-radius: 11px; color: var(--course-topic-blue); background: #edf3fd; }
.guide-card__icon svg { width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.guide-card__title { grid-column: 2; color: #314563; font-size: 16px; font-weight: 650; line-height: 1.5; }
.guide-card__desc { grid-column: 2; margin: 8px 0; color: #73839a; font-size: 12px; line-height: 1.75; }
.guide-card__topics { grid-column: 2; color: #91a0b4; font-size: 10px; line-height: 1.7; }
.guide-card__action { grid-column: 3; grid-row: 1/4; align-self: center; color: #7e9dc8; font-size: 0; }
.guide-card__action > span { font-size: 20px; }
.guide-card--pending .guide-card__action { grid-column: 2; grid-row: auto; font-size: 10px; margin-top: 6px; }
.guide-card__additional { display: grid; gap: 8px; padding: 12px 4px 0; }
.guide-card__additional a { color: var(--course-topic-blue); font-size: 12px; }
.experience-note { display: flex; flex-direction: column; gap: 6px; margin-top: 24px; padding: 18px 22px; border: 1px solid var(--course-topic-line); border-radius: 12px; background: var(--course-topic-wash); font-size: 12px; line-height: 1.8; }
.experience-note strong { color: #314563; font-weight: 600; }
.experience-note span, .experience-view__hint { color: #8490a3; font-size: 12px; line-height: 1.8; }
.experience-view__error { color: #a24825; font-size: 13px; line-height: 1.6; }
.experience-view__error button { color: var(--course-topic-blue); border: 0; background: transparent; text-decoration: underline; cursor: pointer; font: inherit; }
.featured-tools { display: flex; flex-direction: column; gap: 14px; margin-bottom: 18px; }
.featured-search { display: flex; align-items: center; gap: 10px; width: min(410px,100%); box-sizing: border-box; padding: 11px 14px; border: 1px solid #e0e7f1; border-radius: 9px; background: #fff; color: #8a9bb3; }
.featured-search input { width: 100%; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--course-topic-ink); font: inherit; font-size: 12px; }
.featured-filters { display: flex; flex-wrap: wrap; gap: 6px; }
.featured-filters button { padding: 6px 12px; border: 0; border-radius: 6px; background: var(--course-topic-wash); color: #8490a3; font: inherit; font-size: 12px; cursor: pointer; }
.featured-filters button.active { background: #edf3fd; color: var(--course-topic-blue); }
.featured-list { display: flex; flex-direction: column; gap: 12px; }
.featured-list button { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 22px; border: 1px solid #e2e9f2; border-radius: 12px; background: #fff; text-align: left; font: inherit; cursor: pointer; }
.featured-list button:hover { border-color: #9eb9e0; }
.featured-list button > span:first-child { display: flex; min-width: 0; flex-direction: column; gap: 8px; }
.featured-list strong { color: #314563; font-size: 16px; line-height: 1.5; overflow-wrap: anywhere; }
.featured-list small { color: #91a0b4; font-size: 10px; }
.featured-list__target { display: inline-flex; gap: 8px; flex-shrink: 0; color: #7e9dc8; font-size: 11px; }
.featured-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 48px 20px; border: 1px solid var(--course-topic-line); border-radius: 12px; background: var(--course-topic-wash); color: #314563; text-align: center; font-size: 14px; }
.featured-empty span { max-width: 28rem; color: #8490a3; font-size: 12px; line-height: 1.8; }
.experience-view :focus-visible { outline: 2px solid var(--course-topic-blue); outline-offset: 3px; }
@media(max-width:680px) { .experience-view__inner { padding: 26px 18px 40px; } .experience-hero .iwiki-page-title { font-size: 27px; } .guide-card { padding: 16px 13px; gap: 0 12px; grid-template-columns: 38px minmax(0,1fr); } .guide-card__icon { width: 38px; height: 38px; } .guide-card__icon svg { width: 20px; height: 20px; } .guide-card__title,.featured-list strong { font-size: 14px; } .guide-card__action { display: none; } .guide-card--pending .guide-card__action { display: block; } .featured-list button { padding: 16px 13px; } .featured-list__target { font-size: 0; } .featured-list__target span { font-size: 18px; } }
@media(prefers-reduced-motion:reduce) { .guide-card { transition: none; } }
</style>
