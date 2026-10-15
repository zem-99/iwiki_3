<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { WikiPage } from '@/stores/wiki';
import TopicDirectory, { type TopicDirectoryItem } from '@/components/TopicDirectory.vue';
import { SlPageHeader } from '@sse/ui';
import {
  EXPERIENCE_FEATURED_CONFIG_KEY, EXPERIENCE_GUIDES,
  EXPERIENCE_SOURCE_AUTHOR_CONFIG_KEY, EXPERIENCE_SOURCE_URL_CONFIG_KEY,
  EXPERIENCE_SOURCE_YEAR_CONFIG_KEY, EXPERIENCE_TOPIC_CONFIG_KEY,
  type ExperienceGuideKey,
} from '@/constants/growth-experience';
import { growthGuideLocation } from '@/utils/growth-home';
import { warmDocument } from '@/utils/document-prefetch';
import { getAppBasePath } from '@/config/app-base';

const props = withDefaults(defineProps<{ pages?: WikiPage[]; loading?: boolean; error?: string }>(), { pages: () => [], loading: false, error: '' });
defineEmits<{ retry: [] }>();
const route = useRoute();
const router = useRouter();
const query = ref('');
const selectedTopic = ref<ExperienceGuideKey | 'all'>('all');
const activeTab = computed(() => route.query.tab === 'featured' ? 'featured' : 'guides');
/**
 * 保研 / 实习求职是 iframe 静态应用（`knowledge/<topic>/index.html`），冷加载有明显延迟。
 * 悬停或键盘聚焦入口时先预热文档本体，点击后首屏更快。
 */
function warmGuide(key: ExperienceGuideKey) {
  if (key === 'postgraduate' || key === 'career') warmDocument(`${getAppBasePath()}knowledge/${key}/index.html`);
}
const directoryItems = computed<TopicDirectoryItem[]>(() =>
  EXPERIENCE_GUIDES.map((guide) => {
    const to = growthGuideLocation(guide.key, props.pages);
    const pageParams = to && typeof to !== 'string' && 'name' in to && to.name === 'page'
      ? to.params as { pageId?: string }
      : undefined;
    const linkedPage = pageParams?.pageId
      ? props.pages.find(page => page.id === pageParams.pageId)
      : undefined;
    return {
      key: guide.key,
      title: guide.title,
      description: guide.description,
      icon: guide.icon,
      meta: linkedPage
        ? `${linkedPage.editor} · 更新于 ${linkedPage.updatedAt.slice(0, 10)}`
        : to
          ? guide.topics.join(' · ')
          : '欢迎在 QA 广场提问，帮专题起步',
      to,
      badge: to ? undefined : '共建中',
      warm: () => warmGuide(guide.key),
    };
  })
);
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
      <SlPageHeader
        :title="activeTab === 'guides' ? '成长经验' : '精华帖子'"
        description="按主题阅读持续维护的专题文档，原始经验帖在「精华帖子」中存档。"
      />

      <p v-if="error" class="experience-view__error" role="alert">{{ error }} <button type="button" @click="$emit('retry')">重新加载</button></p>
      <p v-if="loading" class="experience-view__hint" role="status">正在加载成长经验……</p>

      <TopicDirectory v-if="activeTab === 'guides'" :items="directoryItems" />

      <section v-else class="experience-section">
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
/* 页面骨架与知识库首页（SpacesView .home）完全同构：
   同一容器宽度、同一标题字阶、同一内边距 —— 板块首页不再有自己的样式体系 */
.experience-view {
  flex: 1;
  min-height: calc(100vh - var(--iwiki-header-h));
  background: var(--iwiki-card);
}
.experience-view__inner {
  width: 100%;
  max-width: var(--iwiki-content-wide);
  margin: 0 auto;
  padding: 1.5rem 1.75rem 3rem;
}
.experience-view__hint { color: var(--iwiki-muted-fg); font-size: 12px; line-height: 1.8; }
.experience-view__error { color: #a24825; font-size: 13px; line-height: 1.6; }
.experience-view__error button { color: var(--iwiki-primary); border: 0; background: transparent; text-decoration: underline; cursor: pointer; font: inherit; }
.featured-tools { display: flex; flex-direction: column; gap: 14px; margin-bottom: 18px; }
.featured-search { display: flex; align-items: center; gap: 10px; width: min(410px,100%); box-sizing: border-box; padding: 10px 14px; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: #fff; color: var(--iwiki-muted-fg); }
.featured-search input { width: 100%; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--iwiki-fg); font: inherit; font-size: 13px; }
.featured-filters { display: flex; flex-wrap: wrap; gap: 6px; }
.featured-filters button { padding: 6px 12px; border: 0; border-radius: var(--iwiki-radius-sm); background: var(--iwiki-muted); color: var(--iwiki-muted-fg); font: inherit; font-size: 12px; cursor: pointer; }
.featured-filters button.active { background: var(--iwiki-primary-soft); color: var(--iwiki-primary); }
.featured-list { display: flex; flex-direction: column; border: 1px solid var(--iwiki-border); border-radius: var(--iwiki-radius); background: #fff; overflow: hidden; }
.featured-list button { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 0.85rem 1rem; border: 0; background: #fff; text-align: left; font: inherit; cursor: pointer; transition: background var(--iwiki-duration) var(--iwiki-ease); }
.featured-list button + button { border-top: 1px solid var(--iwiki-border-subtle); }
.featured-list button:hover { background: var(--iwiki-muted-hover); }
.featured-list button > span:first-child { display: flex; min-width: 0; flex-direction: column; gap: 6px; }
.featured-list strong { color: var(--iwiki-fg); font-size: 0.875rem; font-weight: 500; line-height: 1.5; overflow-wrap: anywhere; }
.featured-list small { color: var(--iwiki-muted-fg); font-size: 0.75rem; }
.featured-list__target { display: inline-flex; align-items: center; gap: 8px; flex-shrink: 0; color: var(--iwiki-muted-fg); font-size: 0.75rem; }
.featured-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 48px 20px; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius); background: var(--iwiki-bg); color: var(--iwiki-fg-secondary); text-align: center; font-size: 14px; }
.featured-empty span { max-width: 28rem; color: var(--iwiki-muted-fg); font-size: 12px; line-height: 1.8; }
.experience-view :focus-visible { outline: 2px solid var(--iwiki-primary); outline-offset: 3px; }
@media(max-width:680px) { .experience-view__inner { padding: 1.25rem 1rem 2rem; } .featured-list button { padding: 0.75rem 0.875rem; } .featured-list__target { font-size: 0; } .featured-list__target span { font-size: 18px; } }
@media (hover: none) and (pointer: coarse) { .featured-filters button { padding: 9px 12px; min-height: 2.25rem; } }
</style>
