<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useWikiStore, type WikiPage } from '@/stores/wiki';
import { useWikiUiStore } from '@/stores/wiki-ui';
import { useSpacesHome } from '@/composables/wiki/useSpacesHome';
import { api } from '@/services/api';
import { useCreateSpace } from '@/composables/wiki/useCreateSpace';
import { useStartNewDocument } from '@/composables/wiki/useStartNewDocument';
import WikiTreeContextMenu from '@/components/WikiTreeContextMenu.vue';
import type { TreeContextMenuItem } from '@/composables/wiki/tree-context-types';
import { useFavoriteStore } from '@/stores/wiki/useFavoriteStore';
import { useRecentReadStore } from '@/stores/wiki/useRecentReadStore';

type TabKey = 'recent' | 'latest' | 'owned' | 'shared';

const ui = useWikiUiStore();
const router = useRouter();
const { wiki, recentRead, formatReadTime, openPage } = useSpacesHome();
const { showModal: showCreate, name: newName, openModal, closeModal, submit: createSpace } =
  useCreateSpace();
const { startNewDocument, starting } = useStartNewDocument();
const favoriteStore = useFavoriteStore();
const recentReadStore = useRecentReadStore();
const tab = ref<TabKey>('recent');
const RECENT_PAGE_SIZE = 8;
const recentPage = ref(1);
/** 最近上新：全库近期文档（检索接口按更新时间返回，独立于 store 的目录缓存） */
const latestPages = ref<WikiPage[]>([]);
const latestLoaded = ref(false);
watch(tab, async (value) => {
  if (value !== 'latest' || latestLoaded.value) return;
  latestLoaded.value = true;
  try {
    const data = await api.searchPages('');
    latestPages.value = data.pages.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch { latestPages.value = []; }
});

const tabs: { key: TabKey; label: string }[] = [
  { key: 'recent', label: '最近访问' },
  { key: 'latest', label: '最近上新' },
  { key: 'owned', label: '归我所有' },
  { key: 'shared', label: '与我共享' },
];

/** 归我所有：我是创建者的可见文档 */
const ownedDocs = computed(() => wiki.getMyDocuments());

/** 与我共享：非我创建、但当前可见的文档 */
const sharedDocs = computed(() =>
  wiki
    .getAccessiblePages()
    .filter((p) => p.editorId !== wiki.currentUser.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
);

interface DocRow {
  key: string;
  pageId: string;
  spaceId: string;
  title: string;
  location: string;
  editor: string;
  updatedAt: string;
  readAt?: string;
  viewCount: number;
}

function locationOf(spaceId: string) {
  const space = wiki.getSpace(spaceId);
  if (!space) return '—';
  if (space.isPersonal) return '我的文档';
  let cur = space;
  let guard = 0;
  while (cur.parentId && guard++ < 50) {
    const parent = wiki.getSpace(cur.parentId);
    if (!parent) break;
    cur = parent;
  }
  return cur.name;
}

const rows = computed<DocRow[]>(() => {
  if (tab.value === 'latest') {
    return latestPages.value.map((p) => ({
      key: p.id,
      pageId: p.id,
      spaceId: p.spaceId,
      title: p.title,
      location: locationOf(p.spaceId),
      editor: p.editor ?? '—',
      updatedAt: p.updatedAt,
      viewCount: p.viewCount ?? 0,
    }));
  }
  if (tab.value === 'recent') {
    return recentRead.value
      .filter((r) => r.page && r.space)
      .map((r) => ({
        key: r.record.pageId,
        pageId: r.record.pageId,
        spaceId: r.page!.spaceId,
        title: r.page!.title,
        location: locationOf(r.page!.spaceId),
        editor: r.page!.editor,
        updatedAt: r.page!.updatedAt,
        readAt: r.record.readAt,
        viewCount: r.page!.viewCount,
      }));
  }
  const list = tab.value === 'owned' ? ownedDocs.value : sharedDocs.value;
  return list.map((p) => ({
    key: p.id,
    pageId: p.id,
    spaceId: p.spaceId,
    title: p.title,
    location: locationOf(p.spaceId),
    editor: p.editor,
    updatedAt: p.updatedAt,
    viewCount: p.viewCount,
  }));
});

const pagedRows = computed(() =>
  tab.value === 'recent' || tab.value === 'latest'
    ? rows.value.slice((recentPage.value - 1) * RECENT_PAGE_SIZE, recentPage.value * RECENT_PAGE_SIZE)
    : rows.value
);

const showPager = computed(() => (tab.value === 'recent' || tab.value === 'latest') && rows.value.length > RECENT_PAGE_SIZE);

function switchTab(key: TabKey) {
  tab.value = key;
  recentPage.value = 1;
}

function openRow(row: DocRow) {
  openPage(row.spaceId, row.pageId);
}

/* ---- 删除：右键菜单与 hover 图标共用同一入口（权限允许时） ---- */
function canDeleteRow(row: DocRow) {
  const page = wiki.getPage(row.pageId);
  return Boolean(page && wiki.canDeletePage(page));
}

async function confirmAndDelete(row: DocRow) {
  const page = wiki.getPage(row.pageId);
  if (!page || !wiki.canDeletePage(page)) return;
  const hasChildren = wiki.getPagesBySpace(page.spaceId).some((p) => p.parentId === page.id);
  const suffix = hasChildren ? '（含子文档）' : '';
  if (!confirm(`确定删除「${page.title}」${suffix}？`)) return;
  try {
    await wiki.deletePage(row.pageId);
    // 最近访问是独立快照：本地立即移除，再后台刷新兜底同步服务端
    recentReadStore.forgetPage(row.pageId);
    void recentReadStore.refreshRecentRead();
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '删除失败');
  }
}

/* ---- 右键菜单：打开 / 收藏 / 置顶 / 删除 ---- */
const ctxOpen = ref(false);
const ctxX = ref(0);
const ctxY = ref(0);
const ctxItems = ref<TreeContextMenuItem[]>([]);
const ctxTarget = ref<{ id: string; spaceId: string; title: string } | null>(null);

function onRowContextMenu(e: MouseEvent, row: DocRow) {
  const p = wiki.getPage(row.pageId);
  if (!p) return;
  e.preventDefault();
  e.stopPropagation();
  const items: TreeContextMenuItem[] = [{ id: 'open-page', label: '打开' }];
  // 收藏 / 置顶与文档权限无关，只要看得见就能收藏
  const favorited = favoriteStore.isFavorited(p.id);
  items.push(
    favorited ? { id: 'unfavorite-page', label: '取消收藏' } : { id: 'favorite-page', label: '收藏' }
  );
  if (favorited) {
    items.push(
      favoriteStore.isPinned(p.id)
        ? { id: 'unpin-page', label: '取消置顶' }
        : { id: 'pin-page', label: '置顶' }
    );
  }
  if (wiki.canDeletePage(p)) {
    items.push({ id: 'delete-page', label: '删除', danger: true, dividerBefore: true });
  }
  ctxTarget.value = { id: p.id, spaceId: p.spaceId, title: p.title };
  ctxItems.value = items;
  ctxX.value = e.clientX;
  ctxY.value = e.clientY;
  ctxOpen.value = true;
}

function closeCtx() {
  ctxOpen.value = false;
}

async function handleCtxSelect(id: string) {
  closeCtx();
  const target = ctxTarget.value;
  if (!target) return;
  if (id === 'open-page') {
    openPage(target.spaceId, target.id);
    return;
  }
  if (
    id === 'favorite-page' ||
    id === 'unfavorite-page' ||
    id === 'pin-page' ||
    id === 'unpin-page'
  ) {
    const page = wiki.getPage(target.id);
    const space = page ? wiki.getSpace(page.spaceId) : undefined;
    if (!page || !space) return;
    try {
      if (id === 'favorite-page') await favoriteStore.favorite(page, space);
      else if (id === 'unfavorite-page') await favoriteStore.unfavorite(page.id);
      else await favoriteStore.setPinned(page, space, id === 'pin-page');
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '操作失败');
    }
    return;
  }
  if (id === 'delete-page') {
    const page = wiki.getPage(target.id);
    if (!page || !wiki.canDeletePage(page)) return;
    const hasChildren = wiki.getPagesBySpace(page.spaceId).some((p) => p.parentId === page.id);
    const suffix = hasChildren ? '（含子文档）' : '';
    if (!confirm(`确定删除「${page.title}」${suffix}？`)) return;
    try {
      await wiki.deletePage(target.id);
      recentReadStore.forgetPage(target.id);
      void recentReadStore.refreshRecentRead();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '删除失败');
    }
  }
}

async function newDocument() {
  const personal = wiki.getPersonalSpace();
  await startNewDocument(personal?.id, null, 'rich');
}

const greetingHint = computed(() => {
  const n = wiki.getAccessiblePages().length;
  return n ? `共 ${n} 篇可访问文档，继续上次的阅读或开始新的协作` : '从一个知识库开始，或新建你的第一篇文档';
});
</script>

<template>
  <div class="home iwiki-animate-in">
    <div class="home__inner">
      <header class="home__head">
        <div class="home__head-main">
          <h1 class="home__title">你好，{{ wiki.currentUser.name }}</h1>
          <p class="home__subtitle">{{ greetingHint }}</p>
        </div>
        <div class="home__head-actions">
          <SlButton variant="secondary" size="sm" data-onboarding-target="ai-float" @click="ui.aiExpanded = true">
            问 AI
          </SlButton>
          <SlButton variant="secondary" size="sm" @click="router.push({ name: 'my-documents' })">
            我的文档
          </SlButton>
          <SlButton variant="secondary" size="sm" @click="openModal">
            {{ wiki.isPlatformAdmin ? '新建知识库' : '新建我的知识库' }}
          </SlButton>
          <SlButton size="sm" :disabled="starting" data-onboarding-target="new-doc" @click="newDocument">新建文档</SlButton>
        </div>
      </header>

      <!-- AI 助手已统一为右下角浮窗（wiki-ui.aiFloating 恒真），主页不再内嵌对话面板 -->

      <!-- 文档列表：主体区域，横向铺满 -->
      <section class="home__list iwiki-surface">
        <header class="home__list-head">
          <nav class="home__tabs" aria-label="文档分类">
            <button
              v-for="t in tabs"
              :key="t.key"
              type="button"
              class="home__tab"
              :class="{ 'home__tab--active': tab === t.key }"
              @click="switchTab(t.key)"
            >
              {{ t.label }}
            </button>
          </nav>
          <span class="home__list-count">{{ rows.length }} 篇</span>
        </header>

        <div class="home__table-head" aria-hidden="true">
          <span>标题</span>
          <span>位置</span>
          <span>所有者</span>
          <span>{{ tab === 'recent' ? '最近访问' : '更新时间' }}</span>
        </div>

        <ul v-if="pagedRows.length" class="home__rows">
          <li
            v-for="row in pagedRows"
            :key="row.key"
            class="home__row"
            @click="openRow(row)"
            v-long-press
      @contextmenu="onRowContextMenu($event, row)"
          >
            <span class="home__cell home__cell--title">
              <span class="home__doc-icon" aria-hidden="true">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <path d="M14 2v6h6" />
                </svg>
              </span>
              <span class="home__title-text">{{ row.title }}</span>
            </span>
            <span class="home__cell home__cell--loc">{{ row.location }}</span>
            <span class="home__cell home__cell--editor">{{ row.editor }}</span>
            <span class="home__cell home__cell--time">
              {{ row.readAt ? formatReadTime(row.readAt) : row.updatedAt }}
            </span>
            <button
              v-if="canDeleteRow(row)"
              type="button"
              class="home__row-del"
              title="删除文档"
              aria-label="删除文档"
              @click.stop="confirmAndDelete(row)"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
            </button>
          </li>
        </ul>

        <p v-else class="home__empty">
          {{ tab === 'recent' ? '还没有访问记录，从左侧知识库进入后即可看到' : '暂无文档' }}
        </p>

        <div v-if="showPager" class="home__pager">
          <SlPagination
            :page="recentPage"
            :page-size="RECENT_PAGE_SIZE"
            :total="rows.length"
            @update:page="(p: number) => (recentPage = p)"
          />
        </div>
      </section>
    </div>

    <SlModal v-model="showCreate" :title="wiki.isPlatformAdmin ? '新建知识库' : '新建我的知识库'" width="440px">
      <p v-if="!wiki.isPlatformAdmin" class="home__create-hint">
        个人知识库默认仅自己可见，可在创建后添加协作者。
      </p>
      <SlInput v-model="newName" label="知识库名称" placeholder="例如：研发知识库" />
      <template #footer>
        <SlButton variant="secondary" @click="closeModal">取消</SlButton>
        <SlButton @click="createSpace">创建</SlButton>
      </template>
    </SlModal>

    <WikiTreeContextMenu
      v-if="ctxOpen"
      :x="ctxX"
      :y="ctxY"
      :items="ctxItems"
      @select="handleCtxSelect"
      @close="closeCtx"
    />
  </div>
</template>

<style scoped>
/* 首页：列表型页面，横向铺满（对标飞书的宽表格） */
.home {
  flex: 1;
  min-height: calc(100vh - var(--iwiki-header-h));
  background: var(--iwiki-card);
}
.home__inner {
  width: 100%;
  max-width: var(--iwiki-content-wide);
  margin: 0 auto;
  padding: 1.5rem 1.75rem 3rem;
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}
.home__head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}
.home__head-main { min-width: 0; }
.home__title {
  font-family: var(--iwiki-font-display);
  font-size: 1.375rem;
  font-weight: 700;
  font-style: italic;
  font-synthesis: style;
  letter-spacing: -0.025em;
  color: var(--iwiki-fg);
  margin: 0 0 0.25rem;
}
.home__subtitle {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.home__head-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-shrink: 0;
}

/* AI 助手：主页不再内嵌面板，统一右下角浮窗（WikiLayout 常驻） */
.home__create-hint {
  margin: 0 0 0.875rem;
  font-size: 0.8125rem;
  line-height: 1.6;
  color: var(--iwiki-muted-fg);
}

/* 文档列表：页面主体 */
.home__list { overflow: hidden; }
.home__list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.5rem 1rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.home__tabs { display: flex; align-items: center; gap: 0.25rem; }
.home__tab {
  padding: 0.3125rem 0.625rem;
  border: none;
  border-radius: var(--iwiki-radius);
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease);
}
.home__tab:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }
.home__tab--active { background: var(--iwiki-primary-soft); color: var(--iwiki-primary); font-weight: 600; }
.home__list-count { font-size: 0.75rem; color: var(--iwiki-muted-fg); }

/* 列宽：标题占大头，其余紧凑，横向利用率最大化 */
.home__table-head,
.home__row {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 1.2fr) 7rem 8rem;
  gap: 1rem;
}
.home__table-head {
  padding: 0.4375rem 1rem;
  background: var(--iwiki-muted);
  border-bottom: 1px solid var(--iwiki-border-subtle);
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.home__rows { list-style: none; margin: 0; padding: 0; }
.home__row {
  position: relative;
  align-items: center;
  padding: 0.5rem 1rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease);
}
.home__row:last-child { border-bottom: none; }
.home__row:hover { background: var(--iwiki-muted-hover); }
/* hover 删除图标：默认隐藏，行悬停显示；仅权限允许时渲染 */
.home__row-del {
  position: absolute;
  right: 0.6rem;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.6rem;
  height: 1.6rem;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--iwiki-muted-fg);
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease),
              border-color var(--iwiki-duration) var(--iwiki-ease),
              background var(--iwiki-duration) var(--iwiki-ease);
}
.home__row:hover .home__row-del,
.home__row-del:focus-visible {
  opacity: 1;
}
/* 触屏设备没有 hover：删除按钮改为常显（低对比度由按钮自身颜色承担） */
@media (hover: none) and (pointer: coarse) {
  .home__row-del {
    opacity: 1;
  }
}
.home__row-del:hover {
  border-color: var(--iwiki-danger-border, var(--iwiki-border-subtle));
  background: var(--iwiki-danger-soft, #fef2f2);
  color: var(--iwiki-danger, #b91c1c);
}
.home__cell {
  min-width: 0;
  font-size: 0.8125rem;
  color: var(--iwiki-fg-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.home__cell--title { display: flex; align-items: center; gap: 0.5rem; }
.home__doc-icon { display: flex; flex-shrink: 0; color: var(--iwiki-primary); }
.home__title-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  color: var(--iwiki-fg);
}
.home__cell--time { color: var(--iwiki-muted-fg); font-size: 0.75rem; }
.home__empty {
  margin: 0;
  padding: 2rem 1rem;
  text-align: center;
  font-size: 0.8125rem;
  color: var(--iwiki-muted-fg);
}
.home__pager {
  display: flex;
  justify-content: flex-end;
  padding: 0.625rem 1rem;
  border-top: 1px solid var(--iwiki-border-subtle);
}

@media (max-width: 900px) {
  .home__table-head { display: none; }
  .home__row { grid-template-columns: 1fr; gap: 0.25rem; }
  .home__cell--loc,
  .home__cell--editor { display: none; }
}
@media (max-width: 560px) {
  .home__inner { padding: 1.25rem 1rem 2rem; gap: 1rem; }
  .home__head { align-items: flex-start; }
  .home__head-actions { width: 100%; }
  .home__head-actions > * { flex: 1; }
}

@media(hover:none) and (pointer:coarse){.home__row-del{opacity:1;pointer-events:auto;width:44px;height:44px;flex:none}}
</style>
