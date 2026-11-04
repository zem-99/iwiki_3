<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { useWikiUiStore } from '@/stores/wiki-ui';
import { SlActionSheet } from '@sse/ui';
import { useSidebarResize } from '@/composables/useSidebarResize';
import { useLongPress, type LongPressPoint } from '@/composables/useLongPress';
import { onCatalogChange } from '@/services/websocket-client';
import WikiTreeBranch, { type BranchNode } from '@/components/WikiTreeBranch.vue';
import WikiTreeContextMenu from '@/components/WikiTreeContextMenu.vue';
import DocOutlinePanel, { type OutlineItem } from '@/components/DocOutlinePanel.vue';
import { useMobileOutline } from '@/composables/wiki/mobile-outline';
import SpaceQuotaDialog from '@/components/SpaceQuotaDialog.vue';
import SpaceSettingsModal from '@/components/SpaceSettingsModal.vue';
import { useWikiTreeContextMenu } from '@/composables/wiki/useWikiTreeContextMenu';
import type { PageCreateAction } from '@/composables/wiki/usePageTypeChoice';
import type { TreeContextTarget } from '@/composables/wiki/tree-context-types';
import {
  EXPERIENCE_GUIDE_CONFIG_KEY,
  isGrowthExperienceSpace,
} from '@/constants/growth-experience';
import {
  HOME_SECTIONS,
  MILITARY_MODULE,
  PARTY_MODULE,
  COMPETITION_MODULE,
  isModuleSpace,
  resolveHomeDestination,
} from '@/constants/home-sections';

const route = useRoute();
const router = useRouter();
const wiki = useWikiStore();
const ui = useWikiUiStore();
const { resizing, startResize } = useSidebarResize();

const {
  menuOpen,
  menuX,
  menuY,
  menuItems,
  openMenu,
  closeMenu,
  handleMenuSelect,
  sheetOpen,
  sheetItems,
  openSheet,
  handleSheetSelect,
  showCreateSpace,
  openCreateSubSpace,
  openCreateRootSpace,
  newSpaceName,
  submitCreateSpace,
  createSpaceParentLabel,
  createSpaceAsRoot,
  showRenameSpace,
  renameSpaceName,
  submitRenameSpace,
  showSpaceSettings,
  settingsSpaceId,
  showMoveSpace,
  moveSpaceName,
  moveTargetSpaceId,
  movableSpaces,
  submitMoveSpace,
  showRenamePage,
  renamePageTitle,
  submitRenamePage,
  showSpaceQuota,
  quotaSpaceId,
  quotaSpaceName,
  showPublish,
  publishTargetSpaceId,
  publishVisibility,
  sharedSpaces,
  submitPublish,
  startNewDocument,
} = useWikiTreeContextMenu({
  onPageCreated: (spaceId, _pageId, parentId) => {
    const next = new Set(expanded.value);
    next.add(spaceId);
    if (parentId) next.add(`page-${parentId}`);
    expanded.value = next;
    void wiki.ensureCatalog(spaceId, parentId);
  },
});

const EXPANDED_STORAGE_KEY = 'iwiki.tree.expanded';

function loadExpanded(): Set<string> {
  try {
    const raw = localStorage.getItem(EXPANDED_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return new Set(arr.filter((x): x is string => typeof x === 'string'));
      }
    }
  } catch {
    /* ignore */
  }
  return new Set();
}

const expanded = ref<Set<string>>(loadExpanded());
/** 折叠状态由 wiki-ui store 持有（PPT 等全宽页面会主动收起它） */
const collapsed = computed({
  get: () => ui.treeCollapsed,
  set: (value: boolean) => ui.setTreeCollapsed(value),
});

watch(
  expanded,
  () => {
    try {
      localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify([...expanded.value]));
    } catch {
      /* ignore */
    }
  },
  { deep: true }
);

const activePageId = computed(() => route.params.pageId as string | undefined);
const activeExperienceGuidePage = computed(() => {
  const pageId = activePageId.value;
  if (!pageId) return undefined;
  const page = wiki.getPage(pageId);
  const space = page ? wiki.getSpace(page.spaceId) : undefined;
  const guideKey = page?.pageConfig?.[EXPERIENCE_GUIDE_CONFIG_KEY];
  return isGrowthExperienceSpace(space) && typeof guideKey === 'string' ? page : undefined;
});
const activeSpaceId = computed(() => {
  const fromParams = route.params.spaceId as string | undefined;
  if (fromParams) return fromParams;
  return route.name === 'team-templates' && typeof route.query.spaceId === 'string'
    ? route.query.spaceId
    : undefined;
});

/** 首页：侧栏退化为「知识库列表」，不展开任何文档树 */
const isHome = computed(() => route.name === 'spaces');
/** 个人文档页：侧栏聚焦个人空间 */
const isMyDocuments = computed(() => {
  if (route.name === 'my-documents') return true;
  const id = activeSpaceId.value;
  const space = id ? wiki.getSpace(id) : undefined;
  return Boolean(space?.isPersonal && space.ownerId === wiki.currentUser.id);
});

/** 沿 parentId 上溯到根空间（用于「以根目录标识当前 wiki」） */
function resolveRootSpaceId(spaceId: string | undefined): string | null {
  if (!spaceId) return null;
  let cur = wiki.getSpace(spaceId);
  let guard = 0;
  while (cur?.parentId && guard++ < 50) {
    const parent = wiki.getSpace(cur.parentId);
    if (!parent) break;
    cur = parent;
  }
  return cur?.id ?? spaceId;
}

/** 当前聚焦的根空间：进入 wiki 后侧栏只显示它这一棵树 */
const scopedRootId = computed(() => {
  if (isHome.value) return null;
  if (isMyDocuments.value) return wiki.getPersonalSpace()?.id ?? null;
  return resolveRootSpaceId(activeSpaceId.value);
});

const scopedRoot = computed(() => {
  const id = scopedRootId.value;
  return id ? wiki.getSpace(id) : undefined;
});

const headTitle = computed(() => {
  if (isHome.value) return 'iWiki';
  if (scopedRoot.value) return scopedRoot.value.name;
  return '目录';
});

const headSub = computed(() => {
  if (isHome.value) return '';
  return scopedRoot.value?.description || '';
});

/**
 * 三层知识库模型：公共知识库（全员可见，可开放共建）/ 团队知识库（visibility=team，
 * 面向团队与小群体）/ 我的知识库（个人私密）。板块空间归「知识板块」区，不在此列。
 */
const publicKnowledgeBases = computed(() =>
  wiki
    .getRootSharedSpaces()
    .filter((s) => !isModuleSpace(s) && s.visibility === 'public')
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
);

const teamKnowledgeBases = computed(() =>
  wiki
    .getRootSharedSpaces()
    .filter((s) => !isModuleSpace(s) && s.visibility === 'team')
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
);

/**
 * 知识板块区（侧栏首页态顶部）：四大知识分区 + 军理学习。
 * 与下方「共享空间 / 我的知识库」（用户自建）从视觉与结构上区分开。
 */
interface ModuleEntry {
  key: string;
  title: string;
  icon: (typeof HOME_SECTIONS)[number]['icon'];
  route: string;
  /** 命中该板块的空间 id（课程板块深入某空间时仍高亮入口） */
  spaceId: string | null;
}

const moduleEntries = computed<ModuleEntry[]>(() => {
  const spaces = wiki.getRootSharedSpaces();
  const courseRoute = resolveHomeDestination('courses', spaces);
  const courseId = courseRoute?.startsWith('/space/')
    ? decodeURIComponent(courseRoute.slice('/space/'.length))
    : null;
  const entries: ModuleEntry[] = HOME_SECTIONS.map((section) => ({
    key: section.key,
    title: section.title,
    icon: section.icon,
    route: resolveHomeDestination(section.key, spaces) ?? '',
    spaceId: section.key === 'courses' ? courseId : null,
  }));
  entries.push({
    key: MILITARY_MODULE.key,
    title: MILITARY_MODULE.title,
    icon: MILITARY_MODULE.icon,
    route: MILITARY_MODULE.route,
    spaceId: null,
  });
  entries.push({
    key: PARTY_MODULE.key,
    title: PARTY_MODULE.title,
    icon: PARTY_MODULE.icon,
    route: PARTY_MODULE.route,
    spaceId: null,
  });
  entries.push({
    key: COMPETITION_MODULE.key,
    title: COMPETITION_MODULE.title,
    icon: COMPETITION_MODULE.icon,
    route: COMPETITION_MODULE.route,
    spaceId: null,
  });
  return entries.filter((entry) => entry.route);
});

function isActiveModule(entry: ModuleEntry): boolean {
  if (entry.spaceId) {
    const rootId = activeSpaceId.value ? resolveRootSpaceId(activeSpaceId.value) : null;
    if (rootId && rootId === entry.spaceId) return true;
  }
  if (entry.key === 'growth') {
    return ['growth', 'growth-experience', 'postgraduate', 'career'].includes(String(route.name));
  }
  const routeNames: Record<string, string[]> = {
    research: ['research'],
    'student-work': ['student-work'],
    military: ['military'],
    party: ['party-home', 'party-organization', 'party-atlas', 'party-member', 'party-review', 'party-messages', 'party-apply'],
    competition: ['competition-games', 'competition-square', 'competition-me', 'competition-post', 'competition-signups'],
    courses: [],
  };
  return (routeNames[entry.key] ?? []).includes(String(route.name));
}

function openModule(entry: ModuleEntry) {
  ui.closeSidebarMobile();
  if (entry.spaceId) {
    router.push({ name: 'space', params: { spaceId: entry.spaceId } });
    return;
  }
  router.push(entry.route);
}

/** 我创建/拥有的个人知识库（多根空间：普通用户也能建私有根空间） */
const myKnowledgeBases = computed(() =>
  wiki.spaces
    .filter(
      (s) =>
        !s.isPersonal &&
        !isGrowthExperienceSpace(s) &&
        (s.isRoot ?? !s.parentId) &&
        s.ownerId === wiki.currentUser.id &&
        wiki.canViewSpace(s)
    )
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
);

function rootSpaceIds(): string[] {
  return [
    wiki.getPersonalSpace()?.id,
    ...wiki.getRootSharedSpaces().map((s) => s.id),
  ].filter(Boolean) as string[];
}

watch(
  () => wiki.spaces.map((s) => s.id).join(','),
  () => {
    // 首页只列知识库，不预拉各根空间目录；进入具体 wiki 时再由 scopedRoot 整树加载
    if (isHome.value) return;
    const roots = rootSpaceIds();
    for (const id of roots) expanded.value.add(id);
  },
  { immediate: true }
);

// 进入某个 wiki：加载整棵目录树（文档页刷新时也能拿全，不再残缺）
// 依赖 initialized：深链场景下侧栏可能在 bootstrap 之前就解析出根空间，
// bootstrap 会清空 pages/整树缓存，需在初始化完成后再确保整树加载。
watch(
  [scopedRootId, isHome, () => wiki.initialized],
  async ([id, home, ready]) => {
    if (home || !id || !ready) return;
    /*
     * 别人分享给我的文档：正文可见，但它所在的空间（如对方的个人空间）对我不可见，
     * 拿整棵树会被后端 403「无权查看该空间」，冒成未捕获的报错。这里先判一次
     * 可见性，不可见就不拉树——侧栏仍能显示当前这篇文档。
     */
    const space = wiki.getSpace(id);
    if (space && !wiki.canViewSpace(space)) return;
    try {
      await wiki.loadSpaceTree(id);
      expanded.value = new Set([...expanded.value, id]);
    } catch {
      /* 拿不到目录树不影响正文阅读（分享文档场景），静默降级 */
    }
  },
  { immediate: true }
);

/**
 * 展开到当前文档：把它的整条祖先路径打开，保证选中项在侧栏可见。
 * 依赖 pages 版本号，等祖先链数据到位后再展开（刷新时 usePageReader 异步补链）。
 */
watch(
  [activePageId, () => wiki.pagesVersion],
  ([pageId]) => {
    if (!pageId) return;
    const ancestors = wiki.getPageAncestorsFromCache(pageId);
    if (!ancestors?.length) return;
    const next = new Set(expanded.value);
    for (const a of ancestors) {
      // 文档所在空间的根层要先展开（子空间嵌套时逐级打开）
      next.add(a.spaceId);
      // 祖先空间链也要展开
      let space = wiki.getSpace(a.spaceId);
      let guard = 0;
      while (space?.parentId && guard++ < 50) {
        next.add(space.parentId);
        space = wiki.getSpace(space.parentId);
      }
      if (a.id !== pageId) next.add(`page-${a.id}`);
    }
    const rootId = scopedRootId.value;
    if (rootId) next.add(rootId);
    expanded.value = next;
  },
  { immediate: true }
);

// 其他人在当前 wiki 增删文档/空间时，重新拉整棵目录树，实现侧栏自动刷新
let unsubCatalog: (() => void) | null = null;
onMounted(() => {
  unsubCatalog = onCatalogChange(() => {
    const rootId = scopedRootId.value;
    // force：loadSpaceTree 命中缓存会直接 return，不强制就永远不会刷新
    if (!rootId || isHome.value) return;
    // 分享文档场景：空间对我不可见，拉树会被 403，直接跳过（同上）
    const space = wiki.getSpace(rootId);
    if (space && !wiki.canViewSpace(space)) return;
    void wiki.loadSpaceTree(rootId, { force: true }).catch(() => {});
  });
});
onBeforeUnmount(() => {
  unsubCatalog?.();
});

/** 确保某层目录已加载（空间根层或某文档的子级） */
async function ensureLevel(spaceId: string, parentPageId: string | null) {
  await wiki.ensureCatalog(spaceId, parentPageId);
}

function toPageNode(
  spaceId: string,
  isPersonal: boolean,
  p: {
    id: string;
    title: string;
    editorId: string;
    parentId: string | null;
    locked?: boolean;
    hasChildren?: boolean;
    collabMode?: 'collab' | 'normal';
    pageType?: 'doc' | 'md' | 'diagram' | 'table' | 'slides' | 'canvas' | 'resume' | 'universal';
  }
): BranchNode {
  const loadedChildren = wiki.getChildPages(spaceId, p.id);
  // 已加载的子文档优先：服务端的 hasChildren 可能是创建子文档之前的旧值，
  // 用它（false）压住内存里的真实子节点，新建的子文档就不会出现在目录里。
  const hasChildren = loadedChildren.length > 0 || p.hasChildren === true;
  return {
    kind: hasChildren ? 'folder' : 'file',
    id: `page-${p.id}`,
    label: p.title,
    spaceId,
    pageId: p.id,
    parentId: p.parentId ?? null,
    editorId: p.editorId,
    isPersonal,
    hasChildren,
    collabMode: p.collabMode,
    pageType: p.pageType,
    children: hasChildren ? buildPageNodes(spaceId, isPersonal, p.id) : undefined,
  };
}

function buildPageNodes(spaceId: string, isPersonal: boolean, parentId: string | null): BranchNode[] {
  const nodes = wiki
    .getChildPages(spaceId, parentId)
    .sort((a, b) => a.title.localeCompare(b.title, 'zh'))
    .map((p) => toPageNode(spaceId, isPersonal, p));
  if (hasMoreAt(spaceId, parentId)) nodes.push(moreNode(spaceId, parentId, isPersonal));
  return nodes;
}

function buildSpaceNode(space: ReturnType<typeof wiki.getSpace>): BranchNode | null {
  if (!space || !wiki.canViewSpace(space)) return null;

  const childSpaceNodes = wiki
    .getChildSpaces(space.id)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    .map((child) => buildSpaceNode(child))
    .filter((n): n is BranchNode => Boolean(n));

  // 只渲染「已加载」的根层文档；未展开过的子级不在内存里
  const rootPageNodes = buildPageNodes(space.id, Boolean(space.isPersonal), null);

  const children = [...childSpaceNodes, ...rootPageNodes];

  return {
    kind: 'space',
    id: space.id,
    label: space.name,
    spaceId: space.id,
    parentId: space.parentId ?? null,
    isPersonal: space.isPersonal,
    children: children.length ? children : undefined,
  };
}

/** 某层目录是否有更多未加载的兄弟节点 */
function hasMoreAt(spaceId: string, parentPageId: string | null) {
  return wiki.catalogHasMoreEntries(spaceId, parentPageId);
}

function moreNode(spaceId: string, parentPageId: string | null, isPersonal: boolean): BranchNode {
  return {
    kind: 'more',
    id: `more-${spaceId}-${parentPageId ?? 'root'}`,
    label: '加载更多',
    spaceId,
    parentPageId,
    isPersonal,
  };
}

/**
 * 当前 wiki 的目录树（只含这一个根空间）。
 * 根空间本身已由侧栏头部标识，这里直接铺开它的子空间与根层文档，
 * 避免出现「研发知识库 › 研发知识库」这样的重复层级。
 */
const scopedTreeNodes = computed((): BranchNode[] => {
  const space = scopedRoot.value;
  if (!space) return [];
  const guidePage = activeExperienceGuidePage.value;
  if (guidePage) {
    return [toPageNode(guidePage.spaceId, Boolean(space.isPersonal), guidePage)];
  }
  const childSpaceNodes = wiki
    .getChildSpaces(space.id)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    .map((child) => buildSpaceNode(child))
    .filter((n): n is BranchNode => Boolean(n));
  const rootPageNodes = buildPageNodes(space.id, Boolean(space.isPersonal), null);
  return [...childSpaceNodes, ...rootPageNodes];
});

async function toggle(id: string) {
  if (expanded.value.has(id)) {
    expanded.value.delete(id);
    expanded.value = new Set(expanded.value);
    return;
  }
  expanded.value.add(id);
  expanded.value = new Set(expanded.value);

  // 展开空间：拉该空间的根层目录；展开文档：拉它的直接子级（按层懒加载）
  if (id.startsWith('page-')) {
    const pageId = id.slice('page-'.length);
    const page = wiki.getPage(pageId);
    if (page) await ensureLevel(page.spaceId, pageId);
    return;
  }
  const space = wiki.getSpace(id);
  if (space) await ensureLevel(space.id, null);
}

async function onSelect(node: BranchNode) {
  ui.closeSidebarMobile();

  // 「加载更多」→ 续拉当前层的下一页，不跳转
  if (node.kind === 'more' && node.spaceId) {
    await wiki.loadMoreSpaceCatalog(node.spaceId, node.parentPageId ?? null);
    return;
  }

  if (node.id.startsWith('pending-')) return;

  if ((node.kind === 'file' || node.kind === 'folder') && node.spaceId && node.pageId) {
    router.push({ name: 'page', params: { spaceId: node.spaceId, pageId: node.pageId } });
    return;
  }

  if (node.kind === 'space' && node.spaceId) {
    const target = wiki.getSpace(node.spaceId);
    router.push({
      name: isGrowthExperienceSpace(target) ? 'growth-experience' : 'space',
      params: { spaceId: node.spaceId },
    });
  }
}

function openKnowledgeBase(spaceId: string) {
  ui.closeSidebarMobile();
  const target = wiki.getSpace(spaceId);
  router.push({
    name: isGrowthExperienceSpace(target) ? 'growth-experience' : 'space',
    params: { spaceId },
  });
}

function nodeToTarget(node: BranchNode): TreeContextTarget {
  if (node.kind === 'space' || node.kind === 'more') {
    return {
      kind: 'space',
      spaceId: node.spaceId!,
      isPersonal: node.isPersonal,
      label: node.label,
    };
  }
  return {
    kind: 'page',
    spaceId: node.spaceId!,
    pageId: node.pageId!,
    isPersonal: node.isPersonal,
    label: node.label,
  };
}

function onNodeContextMenu(node: BranchNode, e: MouseEvent) {
  if (node.kind === 'more' || node.id.startsWith('pending-')) return;
  openMenu(e, nodeToTarget(node));
}

/** 拖拽放置：空间→空间（移动为子空间）；文档→空间/文档（移动目录位置） */
async function onDrop(dragged: BranchNode, target: BranchNode) {
  if (!target) return;

  // ---- 空间节点拖拽：只能放到另一个空间下（迁移成独立根空间走右键菜单）----
  if (dragged.kind === 'space') {
    if (!dragged.spaceId || target.kind !== 'space' || !target.spaceId) return;
    if (target.spaceId === dragged.spaceId) return;
    const space = wiki.getSpace(dragged.spaceId);
    if (!space || !wiki.canManageSpace(space)) return;

    // 已经是目标空间的子级：无变化，不弹确认也不发请求
    if (space.parentId === target.spaceId) return;

    // 防环：目标不能是拖动空间自己的后代（前端先挡一层，后端仍会校验）
    const descendantIds = wiki
      .getChildSpaces(dragged.spaceId)
      .flatMap((c) => wiki.collectDescendantSpaceIds(c.id));
    if (descendantIds.includes(target.spaceId)) {
      window.alert('不能移动到自己的子空间下');
      return;
    }
    const targetSpace = wiki.getSpace(target.spaceId);
    if (!targetSpace || !wiki.canManageSpace(targetSpace)) {
      window.alert('无权管理目标空间');
      return;
    }
    if (
      !confirm(
        `把「${space.name}」移动到「${targetSpace.name}」之下？（其子空间与文档一并迁移）`
      )
    )
      return;
    try {
      await wiki.moveSpace(dragged.spaceId, target.spaceId);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '移动失败');
    }
    return;
  }

  // ---- 文档节点拖拽（folder/file）：放到空间下 = 移到该空间根层；放到文档下 = 变其子文档 ----
  if (dragged.kind !== 'folder' && dragged.kind !== 'file') return;
  if (!dragged.pageId) return;
  const page = wiki.getPage(dragged.pageId);
  if (!page) return;

  // 放到自己名下无意义；放回自己所在位置也无意义
  if (target.pageId && target.pageId === dragged.pageId) return;

  let targetSpaceId: string | null = null;
  let targetParentPageId: string | null = null;
  let targetLabel = '';

  if (target.kind === 'space') {
    if (!target.spaceId) return;
    targetSpaceId = target.spaceId;
    targetParentPageId = null;
    targetLabel = wiki.getSpace(target.spaceId)?.name ?? '目标空间';
  } else {
    // folder/file：目标文档所在空间 + 目标文档为父
    const tid = target.pageId;
    if (!tid) return;
    const targetPage = wiki.getPage(tid);
    if (!targetPage) return;
    // 只有富文档 / Markdown 能挂子文档（表格、PPT、流程图等结构化内容不做层级）
    if (targetPage.pageType && targetPage.pageType !== 'doc' && targetPage.pageType !== 'md') {
      window.alert('只有富文档和 Markdown 文档才能包含子文档。');
      return;
    }
    targetSpaceId = targetPage.spaceId;
    targetParentPageId = targetPage.id;
    targetLabel = targetPage.title;
  }

  // 无变化：位置相同
  if (page.spaceId === targetSpaceId && (page.parentId ?? null) === targetParentPageId) return;

  // 防环：目标文档不能是自己或自己的后代（后端也校验）
  let cursor = targetParentPageId ? wiki.getPage(targetParentPageId) : null;
  let guard = 0;
  while (cursor && guard++ < 100) {
    if (cursor.id === page.id) {
      window.alert('不能移动到自己的子文档下');
      return;
    }
    cursor = cursor.parentId ? wiki.getPage(cursor.parentId) : null;
  }

  if (!confirm(`把「${page.title}」移动到「${targetLabel}」之下？`)) return;
  try {
    await wiki.movePage(page.id, {
      targetSpaceId,
      targetParentPageId,
    });
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '移动失败');
  }
}

/**
 * 拖到树根层空白处：
 * - 空间 → 上提到当前知识库根层（成为根空间的直接子空间）
 * - 文档 → 移到当前根空间的最外层
 */
async function onDropRoot(dragged: BranchNode) {
  const root = scopedRoot.value;
  if (!root) return;
  const rootSpaceId = root.id;

  if (dragged.kind === 'space') {
    if (!dragged.spaceId || dragged.spaceId === rootSpaceId) return;
    const space = wiki.getSpace(dragged.spaceId);
    if (!space || !wiki.canManageSpace(space)) return;
    // 已经是根层的直接子级：无变化
    if (space.parentId === rootSpaceId) return;
    if (!confirm(`把「${space.name}」移动到「${root.name}」根层？`)) return;
    try {
      await wiki.moveSpace(dragged.spaceId, rootSpaceId);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '移动失败');
    }
    return;
  }

  if (dragged.kind !== 'folder' && dragged.kind !== 'file') return;
  if (!dragged.pageId) return;
  const page = wiki.getPage(dragged.pageId);
  if (!page) return;
  if (page.spaceId === rootSpaceId && (page.parentId ?? null) === null) return;
  if (!confirm(`把「${page.title}」移动到「${root.name}」的根层？`)) return;
  try {
    await wiki.movePage(page.id, { targetSpaceId: rootSpaceId, targetParentPageId: null });
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '移动失败');
  }
}

/** 根空间右键目标：首页=新建知识库；wiki 内=在该根空间内新建文档/子空间 */
function rootContextTarget(): TreeContextTarget {
  const space = isHome.value ? undefined : scopedRoot.value;
  return { kind: 'root', spaceId: space?.id, label: space?.name };
}

function onRootContextMenu(e: MouseEvent) {
  e.preventDefault();
  e.stopPropagation();
  openMenu(e, rootContextTarget());
}

/** 首页知识库列表项右键：按空间处理（新建文档/子空间、重命名、迁移、删除） */
function onKnowledgeBaseContextMenu(spaceId: string, e: MouseEvent) {
  e.preventDefault();
  e.stopPropagation();
  openMenu(e, { kind: 'space', spaceId, label: wiki.getSpace(spaceId)?.name });
}

/* ---- 触屏长按（手机的「右键」）：树节点与知识库列表项均弹底部动作面板 ---- */
function onNodeLongPress(node: BranchNode, point: LongPressPoint) {
  openSheet(nodeToTarget(node), point.target.closest('.tree-branch__row') as HTMLElement | null);
}

const kbLongPress = useLongPress<string>((_point, spaceId) => {
  if (!spaceId) return;
  openSheet({ kind: 'space', spaceId, label: wiki.getSpace(spaceId)?.name });
});

/**
 * 大纲并入目录侧栏：阅读页发布当前文档大纲（mobile-outline 桥），
 * 侧栏以「目录 / 大纲」双 Tab 承载 —— 桌面与移动同一形态，大纲不再单独成列。
 */
const mobileOutline = useMobileOutline();
const outlineTabActive = ref(false);
watch(() => ui.sidebarMobileOpen, (open) => { if (!open) outlineTabActive.value = false; });
function onOutlineJump(item: OutlineItem) {
  mobileOutline.value?.jump?.(item);
  ui.closeSidebarMobile();
}

/** 侧栏头部「+」：首页=新建知识库；wiki 内=在根空间新建 */
const showHeadAdd = computed(() => {
  if (isHome.value) return wiki.isPlatformAdmin || !myKnowledgeBases.value.length;
  const space = scopedRoot.value;
  if (!space) return false;
  return wiki.canCreateSubSpace(space) || wiki.canCreatePageInSpace(space);
});

/**
 * 侧栏头部「+」：
 * - 首页：弹菜单（新建知识库等）
 * - 空间内：直接开「选择文档类型」，创建文档只有这一层；
 *   新建子空间 / 共享空间仍在空间名称的右键菜单里，功能不丢。
 */
/** 返回知识库主页：logo 也能点，但很多人不知道，所以这里给一个明确的入口 */
function goKnowledgeHome() {
  if (isHome.value) return;
  void router.push({ name: 'spaces' });
}

async function onHeadAdd(e: MouseEvent) {
  const space = scopedRoot.value;
  if (isHome.value) {
    // 主页的「+」直接开建顶级知识库（原来只有一个单项菜单，点了还要再点一次）
    openCreateRootSpace();
    return;
  }
  if (space && wiki.canCreatePageInSpace(space)) {
    // 「+」菜单里只放「新建子空间」：顶级知识库在知识库主页（/spaces）创建即可
    const actions: PageCreateAction[] = [];
    if (wiki.canCreateSubSpace(space)) {
      actions.push({ id: 'sub-space', label: '新建子空间', description: '在当前知识库里再分一层目录' });
    }
    // 菜单贴着「+」弹出（右键那条路径用的是被点的那一行）
    const action = await startNewDocument(space.id, null, 'rich', {
      anchor: e.currentTarget as HTMLElement,
      actions,
    });
    if (action === 'sub-space') openCreateSubSpace(space.id);
    return;
  }
  openMenu(e, rootContextTarget());
}
</script>

<template>
  <aside
    class="wiki-tree"
    data-onboarding-target="space-list"
    :class="{
      'wiki-tree--resizing': resizing,
      'wiki-tree--mobile-open': ui.sidebarMobileOpen,
      'wiki-tree--collapsed': collapsed,
    }"
  >
    <!-- 折叠态：只留一个展开把手 -->
    <button
      v-if="collapsed"
      type="button"
      class="wiki-tree__expand"
      aria-label="展开目录"
      @click="collapsed = false"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <path d="M9 18l6-6-6-6" />
      </svg>
    </button>

    <template v-else>
      <header class="wiki-tree__head" @contextmenu="onRootContextMenu">
        <div class="wiki-tree__head-text">
          <span class="wiki-tree__head-title">{{ headTitle }}</span>
          <span class="wiki-tree__head-sub">{{ headSub }}</span>
        </div>
        <button
          v-if="!isHome"
          type="button"
          class="wiki-tree__head-btn"
          title="返回知识库主页"
          aria-label="返回知识库主页"
          @click="goKnowledgeHome"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3.5 10.5 12 3.5l8.5 7" />
            <path d="M5.5 9.8V20h13V9.8" />
            <path d="M9.8 20v-5.4h4.4V20" />
          </svg>
        </button>
        <button
          v-if="showHeadAdd"
          type="button"
          class="wiki-tree__head-btn"
          :title="isHome ? '新建知识库' : '新建文档 / 子空间'"
          :aria-label="isHome ? '新建知识库' : '新建文档 / 子空间'"
          @click="onHeadAdd"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <button
          type="button"
          class="wiki-tree__head-btn"
          title="隐藏目录"
          aria-label="隐藏目录"
          @click="collapsed = true"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
      </header>

      <!-- 目录 / 大纲 双 Tab：有大纲发布时出现（桌面与移动一致） -->
      <div v-if="mobileOutline" class="wiki-tree__scope-tabs" role="tablist" aria-label="目录切换">
        <button type="button" class="wiki-tree__scope-tab" :class="{ 'wiki-tree__scope-tab--active': !outlineTabActive }" @click="outlineTabActive = false">目录</button>
        <button type="button" class="wiki-tree__scope-tab" :class="{ 'wiki-tree__scope-tab--active': outlineTabActive }" @click="outlineTabActive = true">
          大纲<span class="wiki-tree__scope-count">{{ mobileOutline.items.length }}</span>
        </button>
      </div>
      <div v-if="mobileOutline && outlineTabActive" class="wiki-tree__outline-panel">
        <DocOutlinePanel
          :items="mobileOutline.items"
          :active-key="mobileOutline.activeKey"
          @jump="onOutlineJump"
          @collapse="outlineTabActive = false"
        />
      </div>
      <nav v-show="!(mobileOutline && outlineTabActive)" class="wiki-tree__nav" aria-label="文档目录" @contextmenu="onRootContextMenu">
        <!-- 首页：知识库列表（不展示任何文件内容/目录树） -->
        <ul v-if="isHome" class="kb-list">
          <!-- 知识板块：官方知识分区（科研/课程/成长/学生工作/军理），与下方自建知识库分区展示 -->
          <li class="kb-section">知识板块</li>
          <li v-for="entry in moduleEntries" :key="entry.key">
            <button
              type="button"
              class="kb-item kb-module"
              :class="{ 'kb-item--active': isActiveModule(entry) }"
              :title="entry.title"
              @click="openModule(entry)"
            >
              <span class="kb-item__icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                  <path v-for="(d, i) in entry.icon.paths" :key="`mp${i}`" :d="d" />
                  <circle v-for="(c, i) in entry.icon.circles ?? []" :key="`mc${i}`" :cx="c.cx" :cy="c.cy" :r="c.r" />
                </svg>
              </span>
              <span class="kb-item__label">{{ entry.title }}</span>
              <span class="kb-item__chevron" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </span>
            </button>
          </li>
          <template v-if="publicKnowledgeBases.length">
            <li class="kb-section">公共知识库</li>
            <li v-for="s in publicKnowledgeBases" :key="s.id">
            <button
              type="button"
              class="kb-item"
              :class="{ 'kb-item--active': activeSpaceId === s.id }"
              :title="s.description ? `${s.name}——${s.description}` : s.name"
              @click="openKnowledgeBase(s.id)"
              @contextmenu="onKnowledgeBaseContextMenu(s.id, $event)"
              @touchstart="kbLongPress.handlers.onTouchstart($event, s.id)"
              @touchmove="kbLongPress.handlers.onTouchmove"
              @touchend="kbLongPress.handlers.onTouchend"
              @touchcancel="kbLongPress.handlers.onTouchcancel"
            >
              <span class="kb-item__icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                  <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                </svg>
              </span>
              <span class="kb-item__label">{{ s.name }}</span>
              <span class="kb-item__chevron" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </span>
            </button>
          </li>
          </template>
          <template v-if="teamKnowledgeBases.length">
            <li class="kb-section">团队知识库</li>
            <li v-for="s in teamKnowledgeBases" :key="s.id">
            <button
              type="button"
              class="kb-item"
              :class="{ 'kb-item--active': activeSpaceId === s.id }"
              :title="s.description ? `${s.name}——${s.description}` : s.name"
              @click="openKnowledgeBase(s.id)"
              @contextmenu="onKnowledgeBaseContextMenu(s.id, $event)"
              @touchstart="kbLongPress.handlers.onTouchstart($event, s.id)"
              @touchmove="kbLongPress.handlers.onTouchmove"
              @touchend="kbLongPress.handlers.onTouchend"
              @touchcancel="kbLongPress.handlers.onTouchcancel"
            >
              <span class="kb-item__icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </span>
              <span class="kb-item__label">{{ s.name }}</span>
              <span class="kb-item__chevron" aria-hidden="true">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </span>
            </button>
          </li>
          </template>
          <template v-if="myKnowledgeBases.length">
            <li class="kb-section">我的知识库</li>
            <li v-for="s in myKnowledgeBases" :key="s.id">
              <button
                type="button"
                class="kb-item"
                :class="{ 'kb-item--active': activeSpaceId === s.id }"
                :title="s.name"
                @click="openKnowledgeBase(s.id)"
                @contextmenu="onKnowledgeBaseContextMenu(s.id, $event)"
                @touchstart="kbLongPress.handlers.onTouchstart($event, s.id)"
                @touchmove="kbLongPress.handlers.onTouchmove"
                @touchend="kbLongPress.handlers.onTouchend"
                @touchcancel="kbLongPress.handlers.onTouchcancel"
              >
                <span class="kb-item__icon" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
                    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                  </svg>
                </span>
                <span class="kb-item__label">{{ s.name }}</span>
                <span class="kb-item__chevron" aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                    <path d="M9 18l6-6-6-6" />
                  </svg>
                </span>
              </button>
            </li>
          </template>
          <li v-if="!publicKnowledgeBases.length && !teamKnowledgeBases.length && !myKnowledgeBases.length" class="kb-empty">
            暂无知识库，点右上角 + 新建
          </li>
        </ul>

        <!-- 进入 wiki：只显示该根目录下的目录树 -->
        <template v-else>
          <WikiTreeBranch
            v-if="scopedTreeNodes.length"
            :nodes="scopedTreeNodes"
            :expanded="expanded"
            :active-page-id="activePageId"
            :active-space-id="activeSpaceId"
            :root-space-id="scopedRoot?.id"
            @toggle="toggle"
            @select="onSelect"
            @contextmenu="onNodeContextMenu"
            @longpress="onNodeLongPress"
            @drop="onDrop"
            @drop-root="onDropRoot"
          />
          <p v-else class="wiki-tree__empty">此知识库暂无内容</p>
        </template>
      </nav>
    </template>

    <WikiTreeContextMenu
      v-if="menuOpen"
      :x="menuX"
      :y="menuY"
      :items="menuItems"
      @select="handleMenuSelect"
      @close="closeMenu"
    />

    <!-- 触屏长按菜单：与右键同一份菜单数据，改弹底部动作面板 -->
    <SlActionSheet
      v-model="sheetOpen"
      :items="sheetItems"
      title="操作"
      @select="handleSheetSelect"
    />

    <SlModal
      v-model="showCreateSpace"
      :title="createSpaceAsRoot ? '新建知识库' : '新建子空间'"
      width="400px"
    >
      <p v-if="createSpaceParentLabel" class="wiki-tree__subspace-hint">
        将在「{{ createSpaceParentLabel }}」下创建
      </p>
      <SlInput
        v-model="newSpaceName"
        :label="createSpaceAsRoot ? '知识库名称' : '子空间名称'"
        placeholder="例如：研发知识库"
      />
      <template #footer>
        <SlButton variant="secondary" @click="showCreateSpace = false">取消</SlButton>
        <SlButton :disabled="!newSpaceName.trim()" @click="submitCreateSpace">创建</SlButton>
      </template>
    </SlModal>

    <SlModal v-model="showRenameSpace" title="重命名空间" width="400px">
      <SlInput v-model="renameSpaceName" label="空间名称" placeholder="新的空间名称" />
      <template #footer>
        <SlButton variant="secondary" @click="showRenameSpace = false">取消</SlButton>
        <SlButton :disabled="!renameSpaceName.trim()" @click="submitRenameSpace">保存</SlButton>
      </template>
    </SlModal>

    <SlModal v-model="showMoveSpace" title="迁移至空间" width="420px">
      <p class="wiki-tree__subspace-hint">
        将「{{ moveSpaceName }}」连同其子空间与文档一起迁移到所选空间之下。
      </p>
      <label class="wiki-tree__publish-label">目标空间</label>
      <select v-model="moveTargetSpaceId" class="wiki-tree__publish-select">
        <option v-if="!movableSpaces.length" value="" disabled>暂无可选空间</option>
        <option v-for="s in movableSpaces" :key="s.id" :value="s.id">{{ s.name }}</option>
      </select>
      <template #footer>
        <SlButton variant="secondary" @click="showMoveSpace = false">取消</SlButton>
        <SlButton :disabled="!moveTargetSpaceId" @click="submitMoveSpace">迁移</SlButton>
      </template>
    </SlModal>

    <SlModal v-model="showRenamePage" title="重命名文档" width="400px">
      <SlInput v-model="renamePageTitle" label="文档标题" placeholder="新的文档标题" />
      <template #footer>
        <SlButton variant="secondary" @click="showRenamePage = false">取消</SlButton>
        <SlButton :disabled="!renamePageTitle.trim()" @click="submitRenamePage">保存</SlButton>
      </template>
    </SlModal>

    <SpaceQuotaDialog
      v-model="showSpaceQuota"
      :space-id="quotaSpaceId"
      :space-name="quotaSpaceName"
    />

    <SpaceSettingsModal
      v-if="showSpaceSettings && settingsSpaceId && wiki.getSpace(settingsSpaceId)"
      :space="wiki.getSpace(settingsSpaceId)!"
      @close="showSpaceSettings = false"
    />

    <SlModal v-model="showPublish" title="发布到空间" width="420px">
      <p class="wiki-tree__publish-hint">将文档从个人空间移动到所选共享空间，并设置可见性。</p>
      <label class="wiki-tree__publish-label">目标空间</label>
      <select v-model="publishTargetSpaceId" class="wiki-tree__publish-select">
        <option v-if="!sharedSpaces.length" value="" disabled>暂无共享空间</option>
        <option v-for="s in sharedSpaces" :key="s.id" :value="s.id">{{ s.name }}</option>
      </select>
      <label class="wiki-tree__publish-label">可见性</label>
      <select v-model="publishVisibility" class="wiki-tree__publish-select">
        <option value="public">公开</option>
        <option value="private">私密</option>
        <option value="restricted">指定人</option>
      </select>
      <template #footer>
        <SlButton variant="secondary" @click="showPublish = false">取消</SlButton>
        <SlButton :disabled="!publishTargetSpaceId" @click="submitPublish">发布</SlButton>
      </template>
    </SlModal>

    <div
      class="wiki-tree__resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整侧边栏宽度"
      @pointerdown="startResize"
    />
  </aside>
</template>

<style scoped>
.wiki-tree {
  width: var(--iwiki-sidebar-w);
  flex-shrink: 0;
  background: var(--iwiki-card);
  border-right: 1px solid var(--iwiki-border-subtle);
  display: flex;
  flex-direction: column;
  height: 100vh;
  max-height: 100vh;
  overflow: hidden;
  position: sticky;
  top: 0;
  align-self: flex-start;
  font-family: var(--iwiki-font-sidebar);
  transition: width var(--iwiki-duration) var(--iwiki-ease);
}
.wiki-tree--collapsed {
  width: 2.75rem;
}
.wiki-tree--resizing { user-select: none; }
.wiki-tree__resize {
  position: absolute; top: 0; right: -3px; width: 6px; height: 100%;
  cursor: col-resize; z-index: 2; touch-action: none;
}
.wiki-tree__resize:hover { background: var(--iwiki-ring); }

.wiki-tree__expand {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  margin: 0.75rem auto 0;
  border: none;
  border-radius: var(--iwiki-radius);
  background: transparent;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  flex-shrink: 0;
}
.wiki-tree__expand:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }

.wiki-tree__head {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.875rem 0.75rem 0.625rem;
  flex-shrink: 0;
}
.wiki-tree__head-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
}
.wiki-tree__head-title {
  font-family: var(--iwiki-font-display);
  font-size: 0.9375rem;
  font-weight: 700;
  font-style: italic;
  font-synthesis: style;
  letter-spacing: -0.015em;
  color: var(--iwiki-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wiki-tree__head-sub {
  font-size: 0.6875rem;
  color: var(--iwiki-muted-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wiki-tree__head-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.625rem;
  height: 1.625rem;
  flex-shrink: 0;
  border: none;
  border-radius: var(--iwiki-radius-sm);
  background: transparent;
  color: var(--iwiki-muted-fg);
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease);
}
.wiki-tree__head-btn:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }

.wiki-tree__scope-tabs { display: flex; gap: 4px; margin: 0.375rem 0.5rem 0.5rem; }
.wiki-tree__scope-tab { flex: 1; min-height: 1.9rem; border: 1px solid var(--iwiki-border-subtle); border-radius: var(--iwiki-radius-sm); background: transparent; color: var(--iwiki-muted-fg); font: inherit; font-size: 0.8125rem; cursor: pointer; transition: background var(--iwiki-duration) var(--iwiki-ease), color var(--iwiki-duration) var(--iwiki-ease); }
.wiki-tree__scope-tab--active { background: var(--iwiki-primary-soft); border-color: transparent; color: var(--iwiki-primary); font-weight: 500; }
.wiki-tree__scope-count { margin-left: 0.3rem; font-size: 0.6875rem; opacity: 0.75; }
.wiki-tree__outline-panel { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0.25rem 0.5rem 1rem; }
.wiki-tree__nav {
  flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden;
  overscroll-behavior: contain; padding: 0.25rem 0.5rem 1.5rem;
  -webkit-overflow-scrolling: touch;
}

/* 首页知识库列表 */
.kb-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.kb-item {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  width: 100%;
  min-height: 2rem;
  padding: 0.3125rem 0.375rem;
  border: none;
  border-radius: var(--iwiki-radius);
  background: transparent;
  font-family: inherit;
  font-size: 0.8125rem;
  color: var(--iwiki-fg);
  text-align: left;
  cursor: pointer;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease);
}
.kb-item:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }
.kb-item--active { background: var(--iwiki-primary-soft); color: var(--iwiki-primary); font-weight: 500; }
.kb-item__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.25rem;
  height: 1.25rem;
  flex-shrink: 0;
  border-radius: var(--iwiki-radius-sm);
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
.kb-item__icon svg { width: 12px; height: 12px; }
.kb-item--active .kb-item__icon {
  background: var(--iwiki-primary);
  color: var(--iwiki-primary-fg);
}
.kb-item__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.kb-item__count {
  flex-shrink: 0;
  font-size: 0.6875rem;
  font-variant-numeric: tabular-nums;
  color: var(--iwiki-muted-fg);
}
.kb-item__chevron {
  flex-shrink: 0;
  display: flex;
  color: var(--iwiki-muted-fg);
  opacity: 0.55;
  transition: opacity var(--iwiki-duration) var(--iwiki-ease);
}
.kb-item:hover .kb-item__chevron { opacity: 1; }
.kb-section {
  margin: 0.75rem 0 0.375rem;
  padding: 0.5rem 0.5rem 0;
  border-top: 1px solid var(--iwiki-border);
  font-size: 0.875rem;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--iwiki-fg);
}
.kb-empty {
  padding: 0.5rem;
  font-size: 0.75rem;
  line-height: 1.6;
  color: var(--iwiki-muted-fg);
}

.wiki-tree__empty {
  margin: 0; padding: 0.375rem 0.5rem 0.75rem; font-size: 0.75rem;
  color: var(--iwiki-muted-fg); line-height: 1.5;
}
.wiki-tree__publish-hint, .wiki-tree__subspace-hint {
  margin: 0 0 0.875rem; font-size: 0.8125rem; color: var(--iwiki-muted-fg); line-height: 1.5;
}
.wiki-tree__publish-label {
  display: block; margin: 0.625rem 0 0.375rem; font-size: 0.8125rem; font-weight: 500;
}
.wiki-tree__publish-select {
  width: 100%; padding: 0.5rem 0.75rem; border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius); font-family: inherit; font-size: 0.875rem; background: #fff;
}
@media (max-width: 900px) {
  .wiki-tree {
    position: fixed; left: 0; top: 0; z-index: 50;
    width: min(var(--iwiki-sidebar-w), 85vw); height: 100vh; height: 100dvh;
    max-height: none; transform: translateX(-100%);
    transition: transform 0.25s var(--iwiki-ease); box-shadow: var(--iwiki-shadow-lg);
  }
  .wiki-tree--collapsed { width: min(var(--iwiki-sidebar-w), 85vw); }
  .wiki-tree--mobile-open { transform: translateX(0); }
  .wiki-tree__resize { display: none; }
}
/* 触屏设备：44px 触控目标、隐藏 chevron、侧栏只允许纵向滚动（保留自 release 线移动端适配） */
@media(hover:none) and (pointer:coarse){.kb-item{min-height:44px;padding-block:2px}.kb-item__chevron{display:none}.wiki-tree__head-btn{width:44px;height:44px;flex:none}.wiki-tree__head{gap:4px}.wiki-tree__head-text{min-width:0}.wiki-tree__nav{touch-action:pan-y}}
</style>
