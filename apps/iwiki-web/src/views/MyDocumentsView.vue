<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { useFavoriteStore, type FavoriteEntry } from '@/stores/wiki/useFavoriteStore';
import { useStartNewDocument } from '@/composables/wiki/useStartNewDocument';
import { onCatalogChange } from '@/services/websocket-client';
import WikiTreeContextMenu from '@/components/WikiTreeContextMenu.vue';
import type { TreeContextMenuItem } from '@/composables/wiki/tree-context-types';
import { NAV_ICON_DOCUMENTS, NAV_ICON_STROKE_WIDTH } from '@/constants/nav-icons';

const wiki = useWikiStore();
/** 与左侧导航「我的文档」用同一套矢量图标，避免各页面文档图标不一致 */
const DOC_ICON = NAV_ICON_DOCUMENTS;
const favoriteStore = useFavoriteStore();
const router = useRouter();
const { startNewDocument, starting } = useStartNewDocument();
const loading = ref(false);

const personalSpace = computed(() => wiki.getPersonalSpace());
const documents = computed(() => {
  const space = personalSpace.value;
  if (!space) return [];
  return wiki
    .getChildPages(space.id, null)
    .slice()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
});

/** 个人文档分页：默认只渲染一页，避免文档很多时整屏铺满 */
const docPage = ref(1);
const DOC_PAGE_SIZE = 10;
const pagedDocuments = computed(() =>
  documents.value.slice((docPage.value - 1) * DOC_PAGE_SIZE, docPage.value * DOC_PAGE_SIZE)
);

const recentDocuments = computed(() => documents.value.slice(0, 6));

/** 我的收藏：置顶的排在最前（store 内已按服务端规则排序） */
const favoriteEntries = computed(() => favoriteStore.favorites);

async function toggleFavoritePin(entry: FavoriteEntry) {
  try {
    await favoriteStore.setPinned(entry.page, entry.space, !entry.record.pinned);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '操作失败');
  }
}

async function removeFavorite(entry: FavoriteEntry) {
  try {
    await favoriteStore.unfavorite(entry.page.id);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '取消收藏失败');
  }
}

function spaceLabel(spaceId: string) {
  const space = wiki.getSpace(spaceId);
  if (!space || space.id === personalSpace.value?.id) return '我的文档';
  return space.name;
}

function openPage(spaceId: string, pageId: string) {
  router.push({ name: 'page', params: { spaceId, pageId } });
}

/* ---- 文档条目右键：打开 / 删除（无需先点进文档） ---- */
const ctxOpen = ref(false);
const ctxX = ref(0);
const ctxY = ref(0);
const ctxItems = ref<TreeContextMenuItem[]>([]);
const ctxTarget = ref<{ id: string; spaceId: string; title: string } | null>(null);

function onPageContextMenu(e: MouseEvent, page: { id: string; spaceId: string; title: string }) {
  const p = wiki.getPage(page.id);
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
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '删除失败');
    }
  }
}

async function createDocument(mode: 'rich' | 'markdown') {
  const space = personalSpace.value;
  if (!space) return;
  await startNewDocument(space.id, null, mode);
}

onMounted(async () => {
  // 收藏已由 bootstrap 拉过一次；这里只做兜底（未加载时才发请求）
  void favoriteStore.refreshFavorites();
  const space = personalSpace.value;
  if (!space) return;
  loading.value = true;
  try {
    await wiki.ensureCatalog(space.id, null);
  } finally {
    loading.value = false;
  }
});

/* ---- 自动刷新：个人文档增删时实时刷新；tab 切回时兜底刷新 ---- */
function refreshCatalog() {
  const space = personalSpace.value;
  if (space) void wiki.ensureCatalog(space.id, null, { force: true });
}
function onVisibilityChange() {
  if (document.visibilityState === 'visible') refreshCatalog();
}
let unsubCatalog: (() => void) | null = null;
onMounted(() => {
  unsubCatalog = onCatalogChange((changedSpaceId) => {
    if (changedSpaceId === personalSpace.value?.id) refreshCatalog();
  });
  document.addEventListener('visibilitychange', onVisibilityChange);
});
onBeforeUnmount(() => {
  unsubCatalog?.();
  document.removeEventListener('visibilitychange', onVisibilityChange);
});
</script>

<template>
  <div class="my-docs iwiki-animate-in">
    <div class="my-docs__inner">
      <header class="my-docs__head">
        <div>
          <p class="iwiki-eyebrow">个人空间</p>
          <h1 class="iwiki-page-title">我的文档</h1>
          <p class="my-docs__subtitle">这里只显示你的私人文档，不会混入团队空间内容。</p>
        </div>
        <div class="my-docs__actions">
          <SlButton size="sm" :disabled="starting" @click="createDocument('rich')">
            + 新建文档
          </SlButton>
        </div>
      </header>

      <p v-if="loading" class="my-docs__loading">正在加载个人文档…</p>

      <template v-else-if="personalSpace">
        <section v-if="favoriteEntries.length" class="my-docs__section">
          <div class="my-docs__section-head">
            <h2 class="iwiki-section-label">我的收藏</h2>
            <span class="my-docs__count">{{ favoriteEntries.length }} 篇</span>
          </div>
          <ul class="my-docs__fav-list iwiki-surface">
            <li v-for="entry in favoriteEntries" :key="entry.page.id" class="my-docs__fav-row">
              <button
                type="button"
                class="my-docs__fav-main"
                @click="openPage(entry.page.spaceId, entry.page.id)"
                v-long-press
      @contextmenu="onPageContextMenu($event, { id: entry.page.id, spaceId: entry.page.spaceId, title: entry.page.title || '无标题文档' })"
              >
                <span class="my-docs__doc-icon" aria-hidden="true">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    :stroke-width="NAV_ICON_STROKE_WIDTH"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path v-for="(d, i) in DOC_ICON.paths" :key="`doc-${i}`" :d="d" />
                  </svg>
                </span>
                <span class="my-docs__row-main">
                  <strong>
                    {{ entry.page.title || '无标题文档' }}
                    <span v-if="entry.record.pinned" class="my-docs__fav-tag">已置顶</span>
                  </strong>
                  <small>{{ entry.space.name || spaceLabel(entry.page.spaceId) }}</small>
                </span>
              </button>
              <button type="button" class="touch-action-button" :aria-label="`操作：${entry.page.title || '无标题文档'}`" @click.stop="onPageContextMenu($event, { id: entry.page.id, spaceId: entry.page.spaceId, title: entry.page.title || '无标题文档' })">⋯</button>
              <button
                type="button"
                class="my-docs__fav-btn"
                :aria-pressed="entry.record.pinned"
                @click="toggleFavoritePin(entry)"
              >
                {{ entry.record.pinned ? '取消置顶' : '置顶' }}
              </button>
              <button type="button" class="my-docs__fav-btn" @click="removeFavorite(entry)">
                取消收藏
              </button>
            </li>
          </ul>
        </section>

        <section v-if="recentDocuments.length" class="my-docs__section">
          <h2 class="iwiki-section-label">最近编辑</h2>
          <div class="my-docs__recent-grid">
            <div
              v-for="page in recentDocuments"
              :key="page.id"
              role="button" tabindex="0" @keydown.enter.prevent="openPage(page.spaceId, page.id)" @keydown.space.prevent="openPage(page.spaceId, page.id)"
              class="my-docs__recent-card iwiki-surface"
              @click="openPage(page.spaceId, page.id)"
              v-long-press
      @contextmenu="onPageContextMenu($event, { id: page.id, spaceId: page.spaceId, title: page.title || '无标题文档' })"
            >
              <span class="my-docs__doc-icon" aria-hidden="true">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  :stroke-width="NAV_ICON_STROKE_WIDTH"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path v-for="(d, i) in DOC_ICON.paths" :key="`doc-${i}`" :d="d" />
                </svg>
              </span>
              <span class="my-docs__recent-title">{{ page.title || '无标题文档' }}</span>
              <span class="my-docs__recent-meta">{{ spaceLabel(page.spaceId) }} · {{ page.updatedAt }}</span>
            <button type="button" class="touch-action-button" data-long-press-ignore :aria-label="`操作：${page.title || '无标题文档'}`" @keydown.stop @click.stop="onPageContextMenu($event, { id: page.id, spaceId: page.spaceId, title: page.title || '无标题文档' })">⋯</button></div>
          </div>
        </section>

        <section class="my-docs__section">
          <div class="my-docs__section-head">
            <h2 class="iwiki-section-label">全部文档</h2>
            <span class="my-docs__count">{{ documents.length }} 篇</span>
          </div>

          <div v-if="documents.length" class="my-docs__list iwiki-surface">
            <div
              v-for="page in pagedDocuments"
              :key="page.id"
              role="button" tabindex="0" @keydown.enter.prevent="openPage(page.spaceId, page.id)" @keydown.space.prevent="openPage(page.spaceId, page.id)"
              class="my-docs__row"
              @click="openPage(page.spaceId, page.id)"
              v-long-press
      @contextmenu="onPageContextMenu($event, { id: page.id, spaceId: page.spaceId, title: page.title || '无标题文档' })"
            >
              <span class="my-docs__doc-icon" aria-hidden="true">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  :stroke-width="NAV_ICON_STROKE_WIDTH"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path v-for="(d, i) in DOC_ICON.paths" :key="`doc-${i}`" :d="d" />
                </svg>
              </span>
              <span class="my-docs__row-main">
                <strong>{{ page.title || '无标题文档' }}</strong>
                <small>{{ spaceLabel(page.spaceId) }}</small>
              </span>
              <span class="my-docs__mode">{{ page.editorMode === 'markdown' ? 'Markdown' : '富文本' }}</span>
              <span class="my-docs__time">{{ page.updatedAt }}</span>
              <span class="my-docs__arrow" aria-hidden="true">→</span>
            <button type="button" class="touch-action-button" data-long-press-ignore :aria-label="`操作：${page.title || '无标题文档'}`" @keydown.stop @click.stop="onPageContextMenu($event, { id: page.id, spaceId: page.spaceId, title: page.title || '无标题文档' })">⋯</button></div>
          </div>

          <div v-else class="my-docs__empty iwiki-surface">
            <p>你的个人空间还没有文档。</p>
            <SlButton size="sm" @click="createDocument('rich')">创建第一篇文档</SlButton>
          </div>

          <div v-if="documents.length > DOC_PAGE_SIZE" class="my-docs__pager">
            <SlPagination
              :page="docPage"
              :page-size="DOC_PAGE_SIZE"
              :total="documents.length"
              @update:page="(p: number) => (docPage = p)"
            />
          </div>
        </section>
      </template>

      <div v-else class="my-docs__empty iwiki-surface">
        <p>暂未找到个人空间，请刷新后重试。</p>
      </div>
    </div>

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
.my-docs {
  flex: 1;
  min-height: calc(100vh - var(--iwiki-header-h));
  background: var(--iwiki-card);
}
.my-docs__inner {
  width: 100%;
  max-width: var(--iwiki-content-wide);
  margin: 0 auto;
  padding: 1.5rem 1.75rem 2.5rem;
}
.my-docs__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1.5rem;
}
.my-docs__subtitle {
  margin: 0.45rem 0 0;
  font-size: 0.85rem;
  color: var(--iwiki-muted-fg);
}
.my-docs__actions {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.my-docs__loading {
  color: var(--iwiki-muted-fg);
}
.my-docs__section {
  margin-bottom: 1.75rem;
}
.my-docs__section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.625rem;
}
.my-docs__section-head .iwiki-section-label {
  margin: 0;
}
.my-docs__count {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.my-docs__recent-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0.75rem;
}
.my-docs__recent-card {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.35rem 0.65rem;
  padding: 0.9rem;
  border: 1px solid var(--iwiki-border-subtle);
  text-align: left;
  cursor: pointer;
  font: inherit;
  background: var(--iwiki-card);
}
.my-docs__recent-card:hover,
.my-docs__row:hover {
  border-color: var(--iwiki-primary-border);
  background: var(--iwiki-primary-soft);
}
.my-docs__doc-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 1.6rem;
  height: 1.6rem;
  border: 1px solid var(--iwiki-primary-border);
  border-radius: 7px;
  /* 浅蓝底衬托 + 深蓝描边图标：颜色比原来的 #3370ff 更深，层次也更清楚 */
  background: linear-gradient(150deg, #e9f0ff 0%, #d5e2ff 100%);
  color: var(--iwiki-primary-active);
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease,
    box-shadow 0.15s ease;
}
.my-docs__doc-icon svg { display: block; }
/* 悬停时图标反白填充，强化「这一行可点」的反馈 */
.my-docs__row:hover .my-docs__doc-icon,
.my-docs__fav-main:hover .my-docs__doc-icon,
.my-docs__recent-card:hover .my-docs__doc-icon {
  border-color: transparent;
  background: linear-gradient(150deg, var(--iwiki-primary) 0%, var(--iwiki-primary-active) 100%);
  color: var(--iwiki-primary-fg);
  box-shadow: 0 2px 8px var(--iwiki-primary-shadow);
}
.my-docs__recent-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.9rem;
  font-weight: 650;
  color: var(--iwiki-fg);
}
.my-docs__recent-meta {
  grid-column: 2;
  font-size: 0.72rem;
  color: var(--iwiki-muted-fg);
}
.my-docs__list {
  overflow: hidden;
}
.my-docs__row {
  width: 100%;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) 5.5rem 7rem auto;
  gap: 0.75rem;
  align-items: center;
  padding: 0.8rem 1rem;
  border: 0;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.my-docs__row:last-child { border-bottom: 0; }
.my-docs__row-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}
.my-docs__row-main strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
  color: var(--iwiki-fg);
}
.my-docs__row-main small,
.my-docs__mode,
.my-docs__time,
.my-docs__arrow {
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
}
.my-docs__mode { text-align: center; }
.my-docs__fav-list {
  list-style: none;
  margin: 0;
  padding: 0;
  overflow: hidden;
}
.my-docs__fav-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 0.5rem;
  padding-right: 0.875rem;
  border-bottom: 1px solid var(--iwiki-border-subtle);
}
.my-docs__fav-row:last-child { border-bottom: 0; }
.my-docs__fav-main {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 0.35rem 0.65rem;
  align-items: center;
  padding: 0.75rem 1rem;
  border: 0;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.my-docs__fav-main:hover strong { color: var(--iwiki-primary); }
.my-docs__fav-tag {
  margin-left: 0.35rem;
  padding: 0.05rem 0.35rem;
  border: 1px solid var(--iwiki-primary-border);
  border-radius: 999px;
  font-size: 0.68rem;
  font-weight: 500;
  color: var(--iwiki-primary);
}
.my-docs__fav-btn {
  padding: 0.25rem 0.6rem;
  border: 1px solid var(--iwiki-border-subtle);
  background: var(--iwiki-card);
  color: var(--iwiki-muted-fg);
  font: inherit;
  font-size: 0.72rem;
  cursor: pointer;
}
.my-docs__fav-btn:hover {
  border-color: var(--iwiki-primary-border);
  color: var(--iwiki-primary);
}
.my-docs__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 0.75rem;
}
.my-docs__empty {
  padding: 2rem;
  text-align: center;
  color: var(--iwiki-muted-fg);
  border: 1px solid var(--iwiki-border-subtle);
}
@media (max-width: 760px) {
  .my-docs__head { flex-direction: column; }
  .my-docs__recent-grid { grid-template-columns: 1fr; }
  .my-docs__row { grid-template-columns: auto minmax(0, 1fr) auto; }
  .my-docs__mode, .my-docs__time { display: none; }
}

@media(max-width:640px){
  /* 收藏行触屏多出 ⋯ 按钮成 4 个子元素，grid 三列装不下：改 flex 显式两行——标题整行、按钮一行 */
  .my-docs__fav-row{display:flex;flex-wrap:wrap;align-items:center;gap:0.375rem}
  .my-docs__fav-main{min-width:0;flex:1 1 100%}
  .my-docs__recent-card{position:relative;padding-right:48px}
  .my-docs__recent-card .touch-action-button{position:absolute;right:2px;top:4px}
  .my-docs__row{cursor:pointer}
  .my-docs__row-main{min-width:0}
  .my-docs__row .touch-action-button{margin-left:auto}
  .my-docs__fav-btn{min-height:44px}
  .my-docs__inner{padding-left:1rem;padding-right:1rem}
}
</style>
