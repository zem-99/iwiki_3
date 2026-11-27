<script setup lang="ts">
import { ref, watch, nextTick } from 'vue';
import { onBeforeUnmount } from 'vue';
import {searchCoursePages,type CourseSearchPage} from '@/services/course-search';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { useWikiUiStore } from '@/stores/wiki-ui';
import { api } from '@/services/api';
import {
  buildSnippet,
  highlightSegments,
  type HighlightSegment,
} from '@/utils/search-highlight';

const props=defineProps<{courseRootSpaceId?:string}>();
const route=useRoute();
const router = useRouter();
const wiki = useWikiStore();
const ui = useWikiUiStore();
const inputRef = ref<HTMLInputElement | null>(null);
const results = ref<CourseSearchPage[]>([]);
/** 空关键词时展示的最近更新文档 */
const recent = ref<CourseSearchPage[]>([]);
/** 当前结果对应的关键词（用于高亮，避免加载中把新词高亮到旧结果上） */
const activeQuery = ref('');
let timer: ReturnType<typeof setTimeout> | null = null;
/** 请求序号：丢弃过期响应，避免快速输入时旧结果覆盖新结果 */
let requestSeq = 0;

watch(
  () => ui.searchOpen,
  async (open) => {
    if (open) {
      await nextTick();
      inputRef.value?.focus();
      if (!recent.value.length) void loadRecent();
    } else {
      requestSeq++;if(timer)clearTimeout(timer);
      results.value = [];
      activeQuery.value = '';
    }
  },
  { immediate: true }
);

async function loadRecent() {
  try {
    if(props.courseRootSpaceId){recent.value=await searchCoursePages(api,props.courseRootSpaceId,String(route.params.spaceId??''),'');return;}
    const data = await api.searchPages('');
    recent.value = data.pages.slice(0, 8);
  } catch {
    recent.value = [];
  }
}

watch(
  () => ui.searchQuery,
  (q) => {
    if (timer) clearTimeout(timer);
    const seq = ++requestSeq;
    const text = q.trim();
    if (!text) {
      results.value = [];
      activeQuery.value = '';
      return;
    }
    timer = setTimeout(async () => {
      try {
        const pages = props.courseRootSpaceId
          ? await searchCoursePages(api,props.courseRootSpaceId,String(route.params.spaceId??''),text)
          : await wiki.searchPages(text);
        if (seq !== requestSeq) return;
        results.value = pages;
        activeQuery.value = text;
      } catch {
        if (seq !== requestSeq) return;
        results.value = [];
        activeQuery.value = text;
      }
    }, 280);
  }
);

function openPage(spaceId: string, pageId: string) {
  ui.closeSearch();
  router.push({ name: 'page', params: { spaceId, pageId } });
}

/** 携带当前关键词跳到带筛选的高级搜索页 */
function openAdvancedSearch() {
  const q = ui.searchQuery.trim();
  if(props.courseRootSpaceId){if(results.value[0])openPage(results.value[0].spaceId,results.value[0].id);return;}
  ui.closeSearch();
  router.push({ name: 'search', query: q ? { q } : {} });
}

/** 回车：优先打开首条命中，无结果时进入高级搜索 */
function onEnter() {
  const first = results.value[0];
  if (first) openPage(first.spaceId, first.id);
  else openAdvancedSearch();
}

function titleParts(page: CourseSearchPage, query: string): HighlightSegment[] {
  return highlightSegments(page.title, query);
}

function snippetParts(page: CourseSearchPage): HighlightSegment[] {
  if (!activeQuery.value) return [];
  const parts = buildSnippet(page.content ?? '', activeQuery.value, 110);
  return parts.some((seg) => seg.hit) ? parts : [];
}
onBeforeUnmount(()=>{requestSeq++;if(timer)clearTimeout(timer);});
</script>

<template>
  <section class="wiki-inline-search" aria-label="文档搜索">
    <div class="wiki-inline-search__panel">
      <div class="wiki-inline-search__bar iwiki-search">
        <svg class="iwiki-search__icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
        </svg>
        <input
          ref="inputRef"
          v-model="ui.searchQuery"
          class="iwiki-search__input wiki-inline-search__input"
          placeholder="搜索文档标题与内容…"
          type="search"
          @keydown.esc="ui.closeSearch()"
          @keydown.enter="onEnter()"
        />
        <button type="button" class="wiki-inline-search__close" aria-label="关闭搜索" @click="ui.closeSearch()">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M6 6l12 12M18 6L6 18"/>
          </svg>
        </button>
      </div>

      <div v-if="ui.searchQuery.trim() && results.length" class="wiki-inline-search__results iwiki-surface">
        <button
          v-for="page in results"
          :key="page.id"
          type="button"
          class="wiki-inline-search__hit"
          @click="openPage(page.spaceId, page.id)"
        >
          <span class="wiki-inline-search__hit-main">
            <span class="wiki-inline-search__hit-title">
              <span
                v-for="(seg, i) in titleParts(page, activeQuery)"
                :key="i"
                :class="{ 'wiki-inline-search__mark': seg.hit }"
              >{{ seg.text }}</span>
            </span>
            <span v-if="snippetParts(page).length" class="wiki-inline-search__hit-snippet">
              <span
                v-for="(seg, i) in snippetParts(page)"
                :key="i"
                :class="{ 'wiki-inline-search__mark': seg.hit }"
              >{{ seg.text }}</span>
            </span>
          </span>
          <span class="wiki-inline-search__hit-meta">{{ wiki.getSpace(page.spaceId)?.name }}</span>
        </button>
      </div>

      <div
        v-else-if="ui.searchQuery.trim()"
        class="wiki-inline-search__empty"
      >
        <p class="wiki-inline-search__hint">未找到匹配文档</p>
        <button v-if="!courseRootSpaceId" type="button" class="wiki-inline-search__advanced" @click="openAdvancedSearch()">
          用高级筛选（空间 / 作者 / 时间）再找找
        </button>
      </div>

      <template v-else>
        <div v-if="recent.length" class="wiki-inline-search__results iwiki-surface">
          <div class="wiki-inline-search__section">最近更新</div>
          <button
            v-for="page in recent"
            :key="page.id"
            type="button"
            class="wiki-inline-search__hit"
            @click="openPage(page.spaceId, page.id)"
          >
            <span class="wiki-inline-search__hit-main">
              <span class="wiki-inline-search__hit-title">{{ page.title }}</span>
            </span>
            <span class="wiki-inline-search__hit-meta">{{ wiki.getSpace(page.spaceId)?.name }}</span>
          </button>
        </div>
        <p v-else class="wiki-inline-search__hint">输入关键词搜索 · AI 将侧重全库检索</p>

        <div class="wiki-inline-search__footer">
          <button v-if="!courseRootSpaceId" type="button" class="wiki-inline-search__advanced" @click="openAdvancedSearch()">
            高级搜索：按空间 / 作者 / 更新时间筛选
          </button>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.wiki-inline-search {
  flex: 1;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  min-height: calc(100vh - var(--iwiki-header-h));
  padding: min(12vh, 5rem) 1.5rem 2rem;
  background: var(--iwiki-card);
  animation: wiki-search-in 0.18s var(--iwiki-ease);
}
@keyframes wiki-search-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
.wiki-inline-search__panel {
  width: 100%;
  max-width: 40rem;
}
.wiki-inline-search__bar {
  height: 2.75rem;
  padding: 0 0.875rem;
  background: var(--iwiki-card);
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius-lg);
  box-shadow: var(--iwiki-shadow-sm);
}
.wiki-inline-search__input {
  font-size: 0.9375rem;
}
.wiki-inline-search__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  border: none;
  background: transparent;
  border-radius: var(--iwiki-radius);
  color: var(--iwiki-muted-fg);
  cursor: pointer;
  flex-shrink: 0;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease);
}
.wiki-inline-search__close:hover {
  background: var(--iwiki-muted);
  color: var(--iwiki-fg);
}
.wiki-inline-search__results {
  margin-top: 0.75rem;
  overflow: hidden;
  max-height: min(50vh, 24rem);
  overflow-y: auto;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: var(--iwiki-radius-lg);
  box-shadow: var(--iwiki-shadow-sm);
}
.wiki-inline-search__section {
  padding: 0.5rem 1rem;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  background: var(--iwiki-muted);
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.wiki-inline-search__hit {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  width: 100%;
  padding: 0.75rem 1rem;
  border: none;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  background: transparent;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease);
}
.wiki-inline-search__hit:last-child { border-bottom: none; }
.wiki-inline-search__hit:hover { background: var(--iwiki-muted-hover); }
.wiki-inline-search__hit-main {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  min-width: 0;
}
.wiki-inline-search__hit-title {
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--iwiki-fg);
}
.wiki-inline-search__hit-snippet {
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--iwiki-muted-fg);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.wiki-inline-search__mark {
  background: rgba(250, 204, 21, 0.35);
  border-radius: 2px;
  color: inherit;
}
.wiki-inline-search__hit-meta {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  flex-shrink: 0;
}
.wiki-inline-search__empty {
  margin-top: 1rem;
  text-align: center;
}
.wiki-inline-search__hint {
  margin: 1rem 0 0;
  text-align: center;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.wiki-inline-search__footer {
  margin-top: 1rem;
  text-align: center;
}
.wiki-inline-search__advanced {
  border: none;
  background: transparent;
  color: var(--iwiki-primary);
  font-family: inherit;
  font-size: 0.8125rem;
  cursor: pointer;
  padding: 0.25rem 0.5rem;
  border-radius: var(--iwiki-radius);
}
.wiki-inline-search__advanced:hover { text-decoration: underline; }

/* ---- 移动端：占满屏宽、输入≥16px 防 iOS 缩放、命中行加大触点 ---- */
@media (max-width: 640px) {
  .wiki-inline-search {
    padding: 1.5rem 0.875rem 2rem;
    min-height: calc(100dvh - var(--iwiki-header-h));
  }
  .wiki-inline-search__input { font-size: 1rem; }
  .wiki-inline-search__bar { height: 3rem; }
  .wiki-inline-search__close { width: 2.4rem; height: 2.4rem; }
  .wiki-inline-search__hit { padding: 0.8rem 0.875rem; }
  .wiki-inline-search__hit-meta { max-width: 8rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wiki-inline-search__results { max-height: min(62vh, 30rem); }
}

/* 移动端适配（保留自 release 线） */
@media(max-width:900px){.wiki-inline-search{min-height:calc(100dvh - var(--iwiki-header-h));padding:24px 16px}.wiki-inline-search__results{max-height:60dvh}.wiki-inline-search__close{width:44px;height:44px}}
@media(max-width:640px){.wiki-inline-search__bar{height:auto;min-height:48px;padding-inline:10px}.wiki-inline-search__input{font-size:16px;min-width:0}.wiki-inline-search__hit{align-items:flex-start;gap:8px;flex-direction:column}.wiki-inline-search__hit-title{overflow-wrap:anywhere}.wiki-inline-search__hit-meta{white-space:normal}.wiki-inline-search__advanced{min-height:44px}}
</style>
