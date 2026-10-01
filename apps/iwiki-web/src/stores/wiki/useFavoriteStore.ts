import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '@/services/api';
import type { WikiPage, WikiSpace } from '../wiki';

/** 收藏记录 + 命中的文档/空间；空间用于展示归属，权限失效时服务端会过滤掉该条 */
export interface FavoriteEntry {
  record: {
    pageId: string;
    spaceId: string;
    pinned: boolean;
    favoritedAt: string;
    pinnedAt: string | null;
  };
  page: WikiPage;
  space: WikiSpace;
}

/** 排序与服务端一致：置顶优先，同组内按时间倒序 */
function sortFavorites(list: FavoriteEntry[]) {
  return [...list].sort((a, b) => {
    if (a.record.pinned !== b.record.pinned) return a.record.pinned ? -1 : 1;
    const at = (a.record.pinned ? a.record.pinnedAt : null) ?? a.record.favoritedAt;
    const bt = (b.record.pinned ? b.record.pinnedAt : null) ?? b.record.favoritedAt;
    return bt.localeCompare(at);
  });
}

/** 文档收藏（独立 store，不依赖其他 wiki 状态；收藏与权限解耦，列表由服务端过滤） */
export const useFavoriteStore = defineStore('favorite', () => {
  const favorites = ref<FavoriteEntry[]>([]);
  const loading = ref(false);
  const loaded = ref(false);
  /** 并发去重：侧栏、个人文档页、文档页可能同时触发刷新 */
  let inflight: Promise<void> | null = null;

  const favoriteIds = computed(() => new Set(favorites.value.map((f) => f.record.pageId)));
  const pinnedIds = computed(
    () => new Set(favorites.value.filter((f) => f.record.pinned).map((f) => f.record.pageId))
  );
  const pinnedFavorites = computed(() => favorites.value.filter((f) => f.record.pinned));

  async function refreshFavorites(force = false) {
    if (inflight) return inflight;
    if (loaded.value && !force) return;
    loading.value = true;
    inflight = (async () => {
      try {
        const { favorites: rows } = await api.getFavorites();
        favorites.value = sortFavorites(rows);
        loaded.value = true;
      } catch {
        // 拉取失败保留旧值，避免把收藏区整块清空
      } finally {
        loading.value = false;
        inflight = null;
      }
    })();
    return inflight;
  }

  function isFavorited(pageId: string) {
    return favoriteIds.value.has(pageId);
  }

  function isPinned(pageId: string) {
    return pinnedIds.value.has(pageId);
  }

  function getFavorites(limit = 20) {
    return favorites.value.slice(0, limit);
  }

  /** 本地插入/更新一条：接口只回收藏记录，页面与空间由调用方传入，省掉一次整表拉取 */
  function upsertLocal(
    page: WikiPage,
    space: WikiSpace,
    patch: { pinned: boolean; favoritedAt?: string; pinnedAt: string | null }
  ) {
    const existing = favorites.value.find((f) => f.record.pageId === page.id);
    const rest = favorites.value.filter((f) => f.record.pageId !== page.id);
    const entry: FavoriteEntry = {
      record: {
        pageId: page.id,
        spaceId: page.spaceId,
        pinned: patch.pinned,
        favoritedAt: patch.favoritedAt ?? existing?.record.favoritedAt ?? new Date().toISOString(),
        pinnedAt: patch.pinnedAt,
      },
      page,
      space,
    };
    favorites.value = sortFavorites([entry, ...rest]);
  }

  async function favorite(page: WikiPage, space: WikiSpace, options: { pinned?: boolean } = {}) {
    const { favorite: record } = await api.addFavorite(page.id, options.pinned === true);
    upsertLocal(page, space, {
      pinned: record.pinned,
      favoritedAt: record.favoritedAt,
      pinnedAt: record.pinnedAt,
    });
  }

  async function unfavorite(pageId: string) {
    await api.removeFavorite(pageId);
    favorites.value = favorites.value.filter((f) => f.record.pageId !== pageId);
  }

  async function setPinned(page: WikiPage, space: WikiSpace, pinned: boolean) {
    const { favorite: record } = await api.setFavoritePinned(page.id, pinned);
    upsertLocal(page, space, { pinned: record.pinned, pinnedAt: record.pinnedAt });
  }

  async function toggleFavorite(page: WikiPage, space: WikiSpace) {
    if (isFavorited(page.id)) await unfavorite(page.id);
    else await favorite(page, space);
  }

  /** 置顶开关：未收藏时直接「收藏并置顶」，符合右键菜单单次操作的预期 */
  async function togglePinned(page: WikiPage, space: WikiSpace) {
    const next = !isPinned(page.id);
    if (!isFavorited(page.id)) await favorite(page, space, { pinned: next });
    else await setPinned(page, space, next);
  }

  /** 文档被删除 / 退出登录后清理本地缓存 */
  function forget(pageId: string) {
    favorites.value = favorites.value.filter((f) => f.record.pageId !== pageId);
  }

  function reset() {
    favorites.value = [];
    loaded.value = false;
    inflight = null;
  }

  return {
    favorites,
    loading,
    favoriteIds,
    pinnedIds,
    pinnedFavorites,
    refreshFavorites,
    isFavorited,
    isPinned,
    getFavorites,
    favorite,
    unfavorite,
    setPinned,
    toggleFavorite,
    togglePinned,
    forget,
    reset,
  };
});
