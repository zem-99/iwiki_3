import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

export type AiContext = 'global' | 'search' | 'document' | 'space';

export const useWikiUiStore = defineStore('wikiUi', () => {
  const searchOpen = ref(false);
  const searchQuery = ref('');
  const aiExpanded = ref(false);
  const aiInlineFocused = ref(false);
  // 默认模型由后端 GET /models 的 default 决定（面板 refreshAiStatus 会回填）；
  // 初始留空，避免把某个写死的模型 id 当成可用值
  /**
   * 当前模型：持久化到 localStorage。
   * 原来只在内存里，打开新标签页（比如浮窗「整页打开」）就丢了，
   * 整页对话只能退回平台默认模型 —— 用起来像「模型没继承」。
   */
  const AI_MODEL_KEY = 'iwiki-ai-model';
  const aiModel = ref(localStorage.getItem(AI_MODEL_KEY) ?? '');
  function setAiModel(id: string) {
    aiModel.value = id;
    try {
      if (id) localStorage.setItem(AI_MODEL_KEY, id);
      else localStorage.removeItem(AI_MODEL_KEY);
    } catch { /* 隐私模式等忽略 */ }
  }
  const aiPromptSeed = ref(0);
  const aiPromptText = ref('');
  const routeName = ref<string>('spaces');
  const routePageId = ref<string | undefined>();
  const routeSpaceId = ref<string | undefined>();
  /** 最近一次展开时间戳：syncRoute 折叠竞态护栏用 */
  let aiExpandedAt = 0;

  /** ---- Agent 模式 / 浮窗形态偏好（localStorage 持久化） ---- */
  function loadBool(key: string, fallback: boolean): boolean {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v === '1';
    } catch {
      return fallback;
    }
  }
  function saveItem(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* 忽略隐私模式等存储失败 */
    }
  }

  /**
   * Agent 工具模式（后端总开关关闭时面板自动隐藏该入口）。
   * 默认开：每一步工具调用都以卡片列在正文上方（可点开看结果），
   * 关闭时走旧协议——工具调用被折叠进「思考中」，过程不可见。
   */
  const agentMode = ref(loadBool('iwiki-ai-agent-mode', true));
  function setAgentMode(v: boolean) {
    agentMode.value = v;
    saveItem('iwiki-ai-agent-mode', v ? '1' : '0');
  }

  /** 浮窗收起时右缘 24px 图钉形态 */
  const aiPinned = ref(loadBool('iwiki-ai-pinned', false));
  function setAiPinned(v: boolean) {
    aiPinned.value = v;
    saveItem('iwiki-ai-pinned', v ? '1' : '0');
  }

  /** 浮窗宽度（可拖拽调整） */
  const aiFloatWidth = ref((() => {
    try {
      const n = Number(localStorage.getItem('iwiki-ai-float-width'));
      if (Number.isFinite(n) && n >= 320 && n <= 760) return Math.round(n);
    } catch {
      /* ignore */
    }
    return 480;
  })());
  function setAiFloatWidth(px: number) {
    aiFloatWidth.value = Math.min(760, Math.max(320, Math.round(px)));
    saveItem('iwiki-ai-float-width', String(aiFloatWidth.value));
  }
  /** 浮窗高度（px）：底缘 / 右下角手柄拖拽调整 */
  const aiFloatHeight = ref((() => {
    try {
      const n = Number(localStorage.getItem('iwiki-ai-float-height'));
      if (Number.isFinite(n) && n >= 420 && n <= 920) return Math.round(n);
    } catch {
      /* ignore */
    }
    return 560;
  })());
  function setAiFloatHeight(px: number) {
    aiFloatHeight.value = Math.min(920, Math.max(420, Math.round(px)));
    saveItem('iwiki-ai-float-height', String(aiFloatHeight.value));
  }

  /** 浮窗自由定位：拖动头部后记忆（null = 默认右下角） */
  /**
   * 浮窗位置：**相对视口右下角的偏移**（px），null = CSS 默认右下角。
   * 不用绝对 left/top —— 那会在不同视口/分辨率下把面板「丢到」屏幕中上部。
   */
  const aiFloatPos = ref<{ br: number; bb: number } | null>((() => {
    try {
      const raw = localStorage.getItem('iwiki-ai-float-pos-v2');
      if (raw) {
        const obj = JSON.parse(raw) as { br?: unknown; bb?: unknown };
        if (obj && typeof obj.br === 'number' && typeof obj.bb === 'number') {
          return { br: obj.br, bb: obj.bb };
        }
      }
    } catch {
      /* ignore */
    }
    return null;
  })());
  function setAiFloatPos(pos: { br: number; bb: number } | null) {
    aiFloatPos.value = pos;
    try {
      if (pos) localStorage.setItem('iwiki-ai-float-pos-v2', JSON.stringify(pos));
      else localStorage.removeItem('iwiki-ai-float-pos-v2');
    } catch {
      /* ignore */
    }
  }

  const isReadingDoc = computed(
    () => routeName.value === 'page' || routeName.value === 'page-edit'
  );

  const isSpaceBrowse = computed(() => routeName.value === 'space');

  const currentPageId = computed(() =>
    isReadingDoc.value ? routePageId.value : undefined
  );

  const currentSpaceId = computed(() => {
    if (isReadingDoc.value || isSpaceBrowse.value) return routeSpaceId.value;
    return undefined;
  });

  /** AI 助手统一使用右下角浮窗（含主页）：不再区分内嵌/浮动两种形态 */
  const aiFloating = computed(() => true);

  const aiContext = computed((): AiContext => {
    if (searchOpen.value) return 'search';
    if (isReadingDoc.value) return 'document';
    if (isSpaceBrowse.value) return 'space';
    return 'global';
  });

  const aiPlacement = computed(() => (aiFloating.value ? 'float' : 'inline'));

  function syncRoute(
    name: string | symbol | undefined,
    pageId?: string,
    spaceId?: string
  ) {
    const prevFloating =
      searchOpen.value ||
      routeName.value === 'page' ||
      routeName.value === 'page-edit' ||
      routeName.value === 'space';

    routeName.value = String(name ?? '');
    routePageId.value = pageId;
    routeSpaceId.value = spaceId;
    searchOpen.value = false;
    searchQuery.value = '';

    const nextFloating =
      routeName.value === 'page' ||
      routeName.value === 'page-edit' ||
      routeName.value === 'space';

    // 离开浮窗场景时收起面板，避免残留；刚展开的 400ms 内不折叠（防路由 watcher 竞态把刚打开的面板立刻收起）
    if (prevFloating && !nextFloating) {
      if (aiExpanded.value && Date.now() - aiExpandedAt < 400) return;
      aiExpanded.value = false;
    }
  }

  function openSearch() {
    searchOpen.value = true;
    aiExpanded.value = false;
  }

  /** 顶部搜索框：聚焦即打开全屏搜索面板（不打断输入） */
  function focusSearchInput() {
    searchOpen.value = true;
    aiExpanded.value = false;
  }

  function closeSearch() {
    searchOpen.value = false;
    searchQuery.value = '';
  }

  function toggleSearch() {
    if (searchOpen.value) closeSearch();
    else openSearch();
  }

  function toggleAi() {
    aiExpanded.value = !aiExpanded.value;
    if (aiExpanded.value) aiExpandedAt = Date.now();
  }

  /** 明确「打开」语义：触发按钮/外部按钮一律走这里，避免 toggle 双击反向关闭 */
  function openAi() {
    aiExpanded.value = true;
    aiExpandedAt = Date.now();
  }

  function focusAiInline() {
    aiInlineFocused.value = true;
  }

  function blurAiInline() {
    /* 发送后保持展开以显示历史 */
  }

  function suggestAiPrompt(text: string) {
    aiPromptText.value = text;
    aiPromptSeed.value += 1;
    aiInlineFocused.value = true;
  }

  const sidebarMobileOpen = ref(false);

  function openSidebarMobile() {
    sidebarMobileOpen.value = true;
  }

  function closeSidebarMobile() {
    sidebarMobileOpen.value = false;
  }

  function toggleSidebarMobile() {
    sidebarMobileOpen.value = !sidebarMobileOpen.value;
  }

  /* ---- 文档目录栏（左侧全局侧栏）折叠：状态放 store，
   *      这样 PPT 这类需要整幅宽度的页面能自动收起、离开时还原 ---- */
  const TREE_COLLAPSED_KEY = 'iwiki.tree.collapsed';
  function readTreeCollapsed(): boolean {
    try {
      return localStorage.getItem(TREE_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  }
  const treeCollapsed = ref(readTreeCollapsed());
  function setTreeCollapsed(next: boolean) {
    treeCollapsed.value = next;
    try {
      localStorage.setItem(TREE_COLLAPSED_KEY, next ? '1' : '0');
    } catch {
      /* ignore */
    }
  }
  /** 进入全宽内容页前记住用户原来的状态（重复调用只记第一次） */
  let treeCollapsedBackup: boolean | null = null;
  function collapseTreeForWideView() {
    if (treeCollapsedBackup !== null) return;
    treeCollapsedBackup = treeCollapsed.value;
    if (!treeCollapsed.value) setTreeCollapsed(true);
  }
  /** 离开全宽内容页：只还原「本页自动收起」的那次，用户在页内手动展开过就尊重用户 */
  function restoreTreeAfterWideView() {
    if (treeCollapsedBackup === null) return;
    const backup = treeCollapsedBackup;
    treeCollapsedBackup = null;
    if (backup === false && treeCollapsed.value === true) setTreeCollapsed(false);
  }

  return {
    searchOpen,
    searchQuery,
    aiExpanded,
    aiInlineFocused,
    aiModel,
    setAiModel,
    aiPromptSeed,
    aiPromptText,
    agentMode,
    setAgentMode,
    aiPinned,
    setAiPinned,
    aiFloatWidth,
    setAiFloatWidth,
    aiFloatHeight,
    setAiFloatHeight,
    aiFloatPos,
    setAiFloatPos,
    aiFloating,
    aiContext,
    aiPlacement,
    currentPageId,
    currentSpaceId,
    isReadingDoc,
    isSpaceBrowse,
    sidebarMobileOpen,
    treeCollapsed,
    setTreeCollapsed,
    collapseTreeForWideView,
    restoreTreeAfterWideView,
    syncRoute,
    openSearch,
    focusSearchInput,
    closeSearch,
    toggleSearch,
    toggleAi,
    openAi,
    focusAiInline,
    blurAiInline,
    suggestAiPrompt,
    openSidebarMobile,
    closeSidebarMobile,
    toggleSidebarMobile,
  };
});
