import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';

export function usePageReader() {
  const route = useRoute();
  const router = useRouter();
  const wiki = useWikiStore();

  const spaceId = computed(() => route.params.spaceId as string);
  const pageId = computed(() => route.params.pageId as string);
  const space = computed(() => wiki.getSpace(spaceId.value));
  const page = computed(() => wiki.getPage(pageId.value));
  const canView = computed(() => (page.value ? wiki.canViewPage(page.value) : false));
  const canEdit = computed(() => (page.value ? wiki.canEditPage(page.value) : false));
  const resolving = ref(false);
  const notFound = ref(false);
  const staleUpdate = ref(false);
  /** 非 404 的加载失败（网络中断/超时/5xx）：可重试，不能与「页面不存在」混为一谈 */
  const loadError = ref('');
  /**
   * 403：文档存在但你没权限。这既不是「页面不存在」也不是「加载失败」，
   * 重试一万次也一样，所以要单独给出口（联系负责人 / 申请访问），
   * 而不是甩一个「文档加载失败 + 重试」按钮。
   */
  const permissionDenied = ref(false);

  let versionTimer: ReturnType<typeof setInterval> | null = null;

  function markNotFound() {
    notFound.value = true;
  }

  function describeError(e: unknown): string {
    const msg = e instanceof Error ? e.message : String(e ?? '');
    if (/无法连接后端|Failed to fetch|NetworkError|network/i.test(msg)) {
      return '网络连接失败，请检查网络后重试';
    }
    return msg || '文档加载失败，请稍后重试';
  }

  async function refreshContent(force = false) {
    const id = pageId.value;
    const sid = spaceId.value;
    if (!id || !sid) {
      markNotFound();
      return;
    }

    resolving.value = true;
    staleUpdate.value = false;
    notFound.value = false;
    loadError.value = '';
    permissionDenied.value = false;

    try {
      const loaded = await wiki.loadPageContent(id, { force });
      if (!loaded) {
        markNotFound();
        return;
      }
      if (loaded.spaceId !== sid) {
        // 迁移残留：spaceId 过期但页面真实存在时，校验权限后重定向到真实空间，避免误 404
        const real = wiki.getPage(id);
        if (real && wiki.getSpace(loaded.spaceId) && wiki.canViewPage(real)) {
          router.replace({ name: 'page', params: { spaceId: loaded.spaceId, pageId: id } });
          return;
        }
        markNotFound();
        return;
      }

      // 不整树加载：只补齐空间信息与该文档的祖先路径（用于面包屑/目录定位）
      // 面包屑属于增强信息，失败不应把整篇文档拖进错误态。
      try {
        await wiki.loadPagePath(id);
      } catch {
        /* 忽略：缺少祖先路径仅影响面包屑显示 */
      }

      const p = wiki.getPage(id);
      if (p && wiki.canViewPage(p)) {
        wiki.recordPageView(id);
      }
    } catch (e) {
      // 403 = 文档存在但没权限：单独成态，别混进「加载失败」让用户反复重试
      const { ApiError } = await import('@/services/api');
      if (e instanceof ApiError && e.status === 403) {
        permissionDenied.value = true;
        return;
      }
      // 只有真正的 404 才是「页面不存在」，其余走可重试的错误态
      loadError.value = describeError(e);
    } finally {
      resolving.value = false;
    }
  }

  /** 错误态下的重试：强制重新拉取正文 */
  async function retryLoad() {
    await refreshContent(true);
  }


  async function checkVersion() {
    const id = pageId.value;
    if (!id || resolving.value || notFound.value) return;
    // 版本探测是后台轮询：失败（网络抖动）不应冒泡成未处理的 Promise 异常
    try {
      const result = await wiki.checkPageVersion(id);
      if (result.stale) staleUpdate.value = true;
    } catch {
      /* 忽略：下一轮轮询会重试 */
    }
  }

  watch(
    [pageId, spaceId],
    async () => {
      staleUpdate.value = false;
      if (!pageId.value || !spaceId.value) {
        markNotFound();
        return;
      }
      await refreshContent(false);
      // 进页面立即做一次元数据校验（不等 45s 轮询）：权限变更秒级自愈，无需手动刷新
      void checkVersion();
    },
    { immediate: true }
  );

  function onVisibility() {
    if (document.visibilityState === 'visible') void checkVersion();
  }

  onMounted(() => {
    versionTimer = setInterval(() => void checkVersion(), 45_000);
    document.addEventListener('visibilitychange', onVisibility);
  });

  onUnmounted(() => {
    if (versionTimer) clearInterval(versionTimer);
    document.removeEventListener('visibilitychange', onVisibility);
  });

  function goSpaces() {
    router.push({ name: 'spaces' });
  }

  function goEdit() {
    // 普通文档进入独立编辑页（发布/暂存）；共享在线文档在阅读页直接编辑
    router.push({ name: 'page-edit', params: { spaceId: spaceId.value, pageId: pageId.value } });
  }

  async function reloadForUpdate() {
    await refreshContent(true);
    window.location.reload();
  }

  return {
    wiki,
    spaceId,
    pageId,
    space,
    page,
    canView,
    canEdit,
    resolving,
    notFound,
    loadError,
    permissionDenied,
    staleUpdate,
    reloadForUpdate,
    retryLoad,
    goSpaces,
    goEdit,
  };
}
