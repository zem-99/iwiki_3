import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '@/services/api';
import type { ReadRecord, WikiPage, WikiSpace } from '../wiki';

/** 最近阅读（独立 store，不依赖其他 wiki 状态） */
export const useRecentReadStore = defineStore('recentRead', () => {
  const recentReadCache = ref<{ record: ReadRecord; page: WikiPage; space: WikiSpace }[]>([]);
  /** 并发去重：进站期间 bootstrap 与页面逻辑可能同时触发刷新，避免重复拉取整表 */
  let inflight: Promise<void> | null = null;

  async function refreshRecentRead() {
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const { records } = await api.getRecentRead();
        recentReadCache.value = records;
      } catch {
        recentReadCache.value = [];
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  /**
   * 本地记录一次阅读：把该文档前插/更新时间即可。
   * 阅读正文后再整表拉一次 /pages/recent 属于纯浪费（单次 ~200KB），
   * 手机端尤其明显，因此这里只做本地更新。
   */
  function markRead(entry: { record: ReadRecord; page: WikiPage; space: WikiSpace }) {
    const rest = recentReadCache.value.filter((e) => e.page.id !== entry.page.id);
    recentReadCache.value = [entry, ...rest].slice(0, 20);
  }

  function getRecentRead(limit = 10) {
    return recentReadCache.value.slice(0, limit);
  }

  /** 本地移除一篇文档的阅读记录（如主页删除文档后即时从「最近访问」消失） */
  function forgetPage(pageId: string) {
    recentReadCache.value = recentReadCache.value.filter((e) => e.page.id !== pageId);
  }

  function reset() {
    recentReadCache.value = [];
  }

  return { recentReadCache, refreshRecentRead, markRead, getRecentRead, forgetPage, reset };
});
