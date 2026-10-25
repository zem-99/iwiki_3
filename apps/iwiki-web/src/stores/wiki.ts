import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { TreeNode } from '@sse/ui';
import { api } from '@/services/api';
import { getToken } from '@/services/auth-token';
import { MARKDOWN_TEMPLATES } from '@/constants/markdown-templates';
import {
  canViewSpace as canViewSpaceImpl,
  canViewPage as canViewPageImpl,
  canEditPage as canEditPageImpl,
  canDeletePage as canDeletePageImpl,
  canViewReaders as canViewReadersImpl,
  canCreateSubSpace as canCreateSubSpaceImpl,
  canCreatePageInSpace as canCreatePageInSpaceImpl,
  canManageSpace as canManageSpaceImpl,
  canDeleteSpace as canDeleteSpaceImpl,
  isPersonalSpace as isPersonalSpaceImpl,
  type PermissionContext,
} from '@/composables/wiki/permission';
import { useAccessRequestStore } from './wiki/useAccessRequestStore';
import { useRecentReadStore } from './wiki/useRecentReadStore';
import { useFavoriteStore } from './wiki/useFavoriteStore';
import { useCollabStore } from './wiki/useCollabStore';

export type PageVisibility = 'public' | 'private' | 'restricted' | 'team';
export type EditorMode = 'rich' | 'markdown' | 'block';
export type PageType = 'doc' | 'md' | 'diagram' | 'table' | 'slides' | 'canvas' | 'resume' | 'universal';
/** collab=共享在线文档（多人实时协作，最后发布者为准）；normal=普通文档（单人编辑，三路合并） */
export type CollabMode = 'collab' | 'normal';

export interface WikiPage {
  id: string;
  spaceId: string;
  parentId: string | null;
  title: string;
  content: string;
  updatedAt: string;
  editor: string;
  editorId: string;
  visibility: PageVisibility;
  allowedUserIds: string[];
  /** 文档级用户组授权（组成员动态生效） */
  allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
  editorUserIds?: string[];
  editors?: { id: string; name: string }[];
  viewCount: number;
  locked?: boolean;
  /** 目录元数据：是否有子文档（懒加载时未必已拉取子级） */
  hasChildren?: boolean;
  /** 0=未发布草稿（仅创建者/编辑者可见），1=已发布。旧数据缺省视为已发布 */
  published?: boolean;
  /** 「所有人可编辑」：visibility=public 时置 1 = 能进入该空间的人皆可编辑 */
  allowAllEdit?: boolean;
  /** rich=所见即所得；markdown=源码双栏 */
  editorMode?: EditorMode;
  /** 协作模式，缺省视为 collab（兼容历史数据） */
  collabMode?: CollabMode;
  pageType?: PageType;
  pageConfig?: Record<string, unknown>;
  /** 正文版本号：每次正文写入 +1。本地正文缓存按它判断是否过期
   *  （updatedAt 只到天，同一天多次改正文它不变） */
  latestRevNo?: number;
}

export interface WikiSpace {
  id: string;
  name: string;
  description: string;
  updatedAt: string;
  visibility: PageVisibility;
  allowedUserIds: string[];
  allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
  canManage?: boolean;
  canEdit?: boolean;
  ownerId?: string;
  isPersonal?: boolean;
  /** 根知识库：出现在知识库列表/首页；子空间只在其父树内出现 */
  isRoot?: boolean;
  /** 当前用户可见文档数（空间列表接口返回，避免前端拉整树统计） */
  pageCount?: number;
  parentId?: string | null;
  /** 团队成员（role=member）在该空间的写权限；缺省 editor */
  memberAccess?: 'viewer' | 'editor';
  /** 空间级「全员可编辑」（开放共建）：任何登录用户可编辑空间内 public 文档 */
  openEdit?: boolean;
  /** @deprecated 内部字段 */
  teamId?: string;
}

export interface DocumentTemplate {
  id: string;
  teamId: string;
  name: string;
  description: string;
  content: string;
  editorMode: EditorMode;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type AccessRequestType = 'view' | 'edit';

export interface AccessRequest {
  id: string;
  type: AccessRequestType;
  message: string;
  pageId: string;
  pageTitle: string;
  pageVisibility: PageVisibility;
  spaceId: string;
  spaceName: string;
  userId: string;
  userName: string;
  approverId: string;
  approverName: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  lastNotifiedAt?: string | null;
  approvalPath: string;
  pagePath: string;
}

export interface PageApprover {
  id: string;
  name: string;
  hasEmail: boolean;
  roles: ('creator' | 'admin')[];
}

export interface ReadRecord {
  pageId: string;
  spaceId: string;
  readAt: string;
}

export interface WikiUser {
  id: string;
  name: string;
  email?: string;
  avatarUrl?: string;
  oauthId?: string;
  isPlatformAdmin?: boolean;
}

export interface PageDraft {
  pageType?: PageType;
  pageConfig?: Record<string, unknown>;
  baseRevNo?: number;
  pageId: string;
  userId: string;
  title: string;
  content: string;
  visibility: PageVisibility;
  allowedUserIds: string[];
  /** 文档级用户组授权（云草稿一并保存） */
  allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
  updatedAt: string;
}

/** 目录每层默认拉取条数（飞书式懒加载：首屏只取少量，滚动/展开再续） */
export const CATALOG_PAGE_SIZE = 20;

function buildTree(pages: WikiPage[], parentId: string | null = null): TreeNode[] {
  return pages
    .filter((p) => p.parentId === parentId)
    .map((p) => ({
      id: p.id,
      label: p.title,
      children: buildTree(pages, p.id),
    }));
}

export const useWikiStore = defineStore('wiki', () => {
  const accessRequestStore = useAccessRequestStore();
  const recentReadStore = useRecentReadStore();
  const favoriteStore = useFavoriteStore();
  const collabStore = useCollabStore();

  const loading = ref(false);
  const error = ref<string | null>(null);
  const initialized = ref(false);
  let bootstrapPromise: Promise<void> | null = null;

  const isPlatformAdmin = ref(false);
  const currentUser = ref<WikiUser>({ id: '', name: '' });
  const spaces = ref<WikiSpace[]>([]);
  const pages = ref(new Map<string, WikiPage>());
  const allUsers = ref<WikiUser[]>([]);
  /** 服务端独立加载的「我的文档」列表，不受目录懒加载影响 */
  const myDocuments = ref<WikiPage[]>([]);
  const myDocumentsLoaded = ref(false);
  const grantedPageIds = ref<string[]>([]);
  /** 我所在的用户组 id（判断文档级用户组授权是否命中） */
  const myTeamIds = ref<string[]>([]);
  /**
   * 已加载过的目录键：`${spaceId}::${parentPageId ?? ''}`
   * 目录按层懒加载（飞书式）：进站只取根层，展开某节点才拉它的直接子级，
   * 不再一次性把整个空间的文档树拉下来。
   */
  const catalogLoaded = ref<Set<string>>(new Set());
  const catalogHasMore = ref<Record<string, boolean>>({});
  const catalogLoading = ref<Set<string>>(new Set());
  /** 目录已拉取的总条数（用于「加载更多」的 offset） */
  const catalogLoadedCount = ref<Record<string, number>>({});
  /** 目录的服务端总条数（用于「共 N 篇」） */
  const catalogTotal = ref<Record<string, number>>({});
  /** 已拉取过整棵树的根空间 id（区别于按层懒加载的 catalogLoaded） */
  const treeLoaded = ref<Set<string>>(new Set());
  /** 文档 Map 的版本号：Map 原地写入不会触发依赖，供 watch 感知数据到位 */
  const pagesVersion = ref(0);
  /** 已发起/已完成的正文预取集合，避免并发重复请求 */
  const prefetched = new Set<string>();

  /** 空间 → 文档 索引，避免目录树递归时反复 filter（O(n²) → O(n)） */
  const pagesBySpace = computed(() => {
    const m = new Map<string, WikiPage[]>();
    for (const p of pages.value.values()) {
      const list = m.get(p.spaceId);
      if (list) list.push(p);
      else m.set(p.spaceId, [p]);
    }
    return m;
  });

  /** 父空间 → 子空间 索引 */
  const spacesByParent = computed(() => {
    const m = new Map<string, WikiSpace[]>();
    for (const s of spaces.value) {
      const key = s.parentId ?? '';
      const list = m.get(key);
      if (list) list.push(s);
      else m.set(key, [s]);
    }
    return m;
  });

  /** 当前用户可见空间 id 集合（权限判断用，随 spaces 变化重算） */
  const permissionSpaceIds = computed(() => new Set(spaces.value.map((s) => s.id)));

  /** 构造权限判断上下文（供抽出的纯函数使用） */
  function permissionCtx(): PermissionContext {
    return {
      isPlatformAdmin: isPlatformAdmin.value,
      currentUserId: currentUser.value.id,
      grantedPageIds: grantedPageIds.value,
      myTeamIds: myTeamIds.value,
      spaceIds: permissionSpaceIds.value,
      getSpace: (id) => getSpace(id),
    };
  }

  function catalogKey(spaceId: string, parentPageId: string | null = null) {
    return `${spaceId}::${parentPageId ?? ''}`;
  }

  /** 重新拉取「我所在的用户组」：入组/退组后调用，保持前端判权与服务端一致 */
  async function refreshMyTeamIds() {
    try {
      const { teamIds } = await api.getMyTeamIds();
      myTeamIds.value = teamIds ?? [];
    } catch {
      /* 拉取失败保留旧值，服务端仍会兜底判定 */
    }
  }

  /** 重新拉取「我已获授权的文档」：审批通过 / 收到授权通知后调用，保证权限即时生效 */
  async function refreshGrantedPageIds() {
    try {
      const { grantedPageIds: ids } = await api.getMyGrants();
      grantedPageIds.value = ids ?? [];
    } catch {
      /* 拉取失败保留旧值，服务端仍会兜底判定 */
    }
  }

  /**
   * 权限变更后统一刷新：授权列表 + 指定文档元数据（含协作者）+ 我的申请 / 待审批。
   * 审批人或申请人处理完审批后调用，避免必须刷新页面才能看到新权限。
   */
  async function refreshPermissions(pageId?: string) {
    await Promise.allSettled([
      refreshGrantedPageIds(),
      pageId ? loadPageContent(pageId, { force: true }) : Promise.resolve(null),
      accessRequestStore.loadMyAccessRequests(),
      accessRequestStore.loadPendingApprovals(),
    ]);
  }

  function reset() {
    initialized.value = false;
    loading.value = false;
    error.value = null;
    currentUser.value = { id: '', name: '' };
    isPlatformAdmin.value = false;
    spaces.value = [];
    pages.value.clear();
    grantedPageIds.value = [];
    myTeamIds.value = [];
    allUsers.value = [];
    myDocuments.value = [];
    myDocumentsLoaded.value = false;
    catalogLoaded.value = new Set();
    catalogHasMore.value = {};
    catalogLoading.value = new Set();
    catalogLoadedCount.value = {};
    catalogTotal.value = {};
    treeLoaded.value = new Set();
    pagesVersion.value++;
    prefetched.clear();
    accessRequestStore.reset();
    recentReadStore.reset();
    favoriteStore.reset();
    bootstrapPromise = null;
  }

  async function bootstrap() {
    if (!getToken()) {
      initialized.value = false;
      // 不要静默返回：否则 App 会落到 RouterView 分支，渲染出一个
      // “没有知识库、用户名为空” 的残缺界面，用户不知道发生了什么。
      error.value = '登录状态已失效，请重新登录后重试';
      return;
    }
    // 并发调用（App 启动 + 页面 onMounted）复用同一个请求，避免重复拉取
    if (bootstrapPromise) return bootstrapPromise;
    bootstrapPromise = doBootstrap().finally(() => {
      bootstrapPromise = null;
    });
    return bootstrapPromise;
  }

  /** 确保 bootstrap 已完成（页面深链时 App 启动可能还没跑完） */
  async function ensureInitialized() {
    if (initialized.value) return;
    await bootstrap();
  }

  async function doBootstrap() {
    loading.value = true;
    error.value = null;
    try {
      const data = await api.bootstrap();
      currentUser.value = data.user;
      isPlatformAdmin.value = Boolean(data.user.isPlatformAdmin);
      spaces.value = data.spaces;
      // 进站不拉文档目录正文；侧栏/空间页按需 loadSpaceCatalog
      pages.value.clear();
      // bootstrap 会清空 pages，必须同步失效目录缓存，否则命中旧的 catalogLoaded
      // 导致空间目录不再加载（刷新后目录为空/不一致）
      catalogLoaded.value = new Set();
      catalogHasMore.value = {};
      catalogLoading.value = new Set();
      catalogLoadedCount.value = {};
      catalogTotal.value = {};
      // 侧栏可能在 bootstrap 完成前就先发起整树加载（深链路由里 scopedRootId 可直接由
      // URL 解析出来），此时上面刚清空 pages，必须一并失效整树标记，否则整树数据被清掉
      // 却因 treeLoaded 命中而不再重拉，侧栏只剩祖先链几个节点。
      treeLoaded.value = new Set();
      pagesVersion.value++;
      grantedPageIds.value = data.grantedPageIds;
      myTeamIds.value = data.myTeamIds ?? [];
      accessRequestStore.setPendingRequestPageIds(data.pendingRequestPageIds ?? []);
      initialized.value = true;
      // 三者互不依赖：并发拉取，避免串成三段等待
      await Promise.all([
        recentReadStore.refreshRecentRead(),
        accessRequestStore.loadMyAccessRequests(),
        favoriteStore.refreshFavorites(),
      ]);
    } catch (e) {
      const raw = e instanceof Error ? e.message : '加载失败';
      // 技术措辞（如「无法连接后端 API」）对用户无意义，统一换成可读文案
      error.value = /无法连接后端|Failed to fetch|NetworkError|network|timeout|超时/i.test(raw)
        ? '网络连接失败，请检查网络后重试'
        : raw;
      throw e;
    } finally {
      loading.value = false;
    }
  }

  function getSpace(id: string) {
    return spaces.value.find((s) => s.id === id);
  }

  function getPagesBySpace(spaceId: string) {
    return pagesBySpace.value.get(spaceId) ?? [];
  }

  /** 递归收集空间及其全部子空间 ID（仅含当前用户可见的子空间） */
  function collectDescendantSpaceIds(spaceId: string): string[] {
    const ids = [spaceId];
    for (const child of getChildSpaces(spaceId)) {
      ids.push(...collectDescendantSpaceIds(child.id));
    }
    return ids;
  }

  /**
   * 某层目录下的直接子文档（已加载的部分）。
   * 侧栏按层渲染：只读当前已加载的元数据，不依赖整棵树。
   */
  function getChildPages(spaceId: string, parentPageId: string | null = null) {
    return (pagesBySpace.value.get(spaceId) ?? []).filter(
      (p) => p.parentId === parentPageId && canViewPage(p)
    );
  }

  /** 空间及其子空间内的全部「已加载」文档（可能不完整，仅用于计数兜底） */
  function getPagesBySpaceRecursive(spaceId: string) {
    const spaceIds = new Set(collectDescendantSpaceIds(spaceId));
    return getAllPages().filter((p) => spaceIds.has(p.spaceId));
  }

  /** 可见文档数：优先用接口返回的统计值，避免为了计数拉取整棵树 */
  function countViewablePagesBySpaceRecursive(spaceId: string) {
    const known = getSpace(spaceId)?.pageCount;
    if (typeof known === 'number') return known;
    return getPagesBySpaceRecursive(spaceId).filter((p) => canViewPage(p)).length;
  }

  function getPage(pageId: string) {
    return pages.value.get(pageId);
  }

  /** 全部页面数组视图（底层为 Map，外部遍历统一走此 getter） */
  function getAllPages(): WikiPage[] {
    return [...pages.value.values()];
  }

  function getTree(spaceId: string) {
    return buildTree(getPagesBySpace(spaceId).filter((p) => canViewPage(p)));
  }

  /** 从已加载的元数据回溯祖先链（不完整时返回 null，由调用方补请求） */
  function getPageAncestorsFromCache(pageId: string): WikiPage[] | null {
    const chain: WikiPage[] = [];
    let cursor = getPage(pageId);
    if (!cursor) return null;
    let guard = 0;
    while (cursor && guard++ < 100) {
      chain.unshift(cursor);
      if (!cursor.parentId) break;
      const parent = getPage(cursor.parentId);
      if (!parent) return null; // 祖先未加载，视为缓存不完整
      cursor = parent;
    }
    return chain;
  }

  function isPersonalSpace(space: WikiSpace) {
    return isPersonalSpaceImpl(space);
  }

  function getPersonalSpace() {
    const mine = spaces.value.filter(
      (s) => isPersonalSpace(s) && s.ownerId === currentUser.value.id
    );
    if (!mine.length) return undefined;
    /*
     * 个人空间是整棵个人树的根：它的子空间同样带 isPersonal 标记（用于继承私密语义，
     * 见后端 backfillPersonalSubSpaces）。bootstrap 按 updated_at DESC 返回空间，
     * 子空间里改过文档就会排到根前面，直接取第一个会把「日常计划」这类子空间当成
     * 个人文档根目录，导致「我的文档」只显示该子空间的内容。这里固定取根空间。
     */
    const canonicalId = `space-personal-${currentUser.value.id}`;
    return mine.find((s) => s.id === canonicalId) ?? mine.find((s) => !s.parentId) ?? mine[0];
  }

  function getSharedSpaces() {
    return spaces.value.filter((s) => !isPersonalSpace(s) && wikiCanViewSpace(s));
  }

  /** 根知识库：显式 isRoot 标记优先，兼容旧数据回退到「无父空间」 */
  function getRootSharedSpaces() {
    return getSharedSpaces().filter((s) => s.isRoot ?? !s.parentId);
  }

  function getChildSpaces(parentId: string) {
    return (spacesByParent.value.get(parentId) ?? []).filter((s) => wikiCanViewSpace(s));
  }

  function canCreateSubSpace(space: WikiSpace, userId = currentUser.value.id): boolean {
    return canCreateSubSpaceImpl(space, permissionCtx(), userId);
  }

  function canCreatePageInSpace(space: WikiSpace, userId = currentUser.value.id): boolean {
    return canCreatePageInSpaceImpl(space, permissionCtx(), userId);
  }

  function canManageSpace(space: WikiSpace, userId = currentUser.value.id): boolean {
    return canManageSpaceImpl(space, permissionCtx(), userId);
  }

  function canDeleteSpace(space: WikiSpace, userId = currentUser.value.id): boolean {
    return canDeleteSpaceImpl(space, permissionCtx(), userId);
  }

  function wikiCanViewSpace(space: WikiSpace, userId = currentUser.value.id) {
    return canViewSpaceImpl(space, permissionCtx(), userId);
  }

  function canViewSpace(space: WikiSpace, userId = currentUser.value.id): boolean {
    return canViewSpaceImpl(space, permissionCtx(), userId);
  }

  function canViewPage(page: WikiPage, userId = currentUser.value.id): boolean {
    return canViewPageImpl(page, permissionCtx(), userId);
  }

  function canEditPage(page: WikiPage, userId = currentUser.value.id): boolean {
    return canEditPageImpl(page, permissionCtx(), userId);
  }

  function canDeletePage(page: WikiPage, userId = currentUser.value.id): boolean {
    return canDeletePageImpl(page, permissionCtx(), userId);
  }

  /** 判断当前用户是否可查看该文档的读者列表（owner / 空间 admin / 平台管理员） */
  function canViewReaders(page: WikiPage, userId = currentUser.value.id): boolean {
    return canViewReadersImpl(page, permissionCtx(), userId);
  }

  async function getPageReaders(pageId: string) {
    const { readers } = await api.getPageReaders(pageId);
    return readers;
  }

  function getMyDocuments(userId = currentUser.value.id) {
    if (userId === currentUser.value.id && myDocumentsLoaded.value) {
      return myDocuments.value;
    }
    return getAllPages()
      .filter((p) => p.editorId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async function loadMyDocuments() {
    const { pages: result } = await api.getMyDocuments();
    myDocuments.value = result
      .filter((p) => p.editorId === currentUser.value.id)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    myDocumentsLoaded.value = true;
    for (const page of myDocuments.value) upsertPage(page, { light: true });
    return myDocuments.value;
  }

  async function loadUsers() {
    if (!isPlatformAdmin.value) {
      allUsers.value = [];
      return [];
    }
    const { users } = await api.listUsers();
    allUsers.value = users;
    return users;
  }

  function getAccessiblePages(userId = currentUser.value.id) {
    return getAllPages().filter((p) => canViewPage(p, userId));
  }

  async function recordPageView(pageId: string) {
    const page = getPage(pageId);
    if (!page || !canViewPage(page)) return;
    try {
      const { viewCount } = await api.recordView(pageId);
      page.viewCount = viewCount;
      // 本地前插更新时间即可；原先这里整表重拉 /pages/recent（~200KB/次），
      // 而阅读页每次打开都会走到这里，手机端代价很高。
      const space = getSpace(page.spaceId);
      if (space) {
        recentReadStore.markRead({
          record: { pageId: page.id, spaceId: page.spaceId, readAt: new Date().toISOString() },
          page,
          space,
        });
      }
    } catch {
      /* ignore */
    }
  }

  const hotPages = computed(() =>
    [...getAccessiblePages()].sort((a, b) => b.viewCount - a.viewCount).slice(0, 8)
  );

  /** 权限类字段：缺字段的写入（轻量列表/合成对象）不得抹掉本地已有值，否则「可编辑」会被误判成「申请编辑」 */
  const PERMISSION_FIELDS: readonly (keyof WikiPage)[] = [
    'allowAllEdit',
    'visibility',
    'collabMode',
    'pageType',
    'editorMode',
    'editorId',
    'editorUserIds',
    'allowedUserIds',
    'allowedTeams',
  ];
  /** 轻量列表响应不携带成员授权（恒为空数组，服务端创建者恒在列表里）：视为「未知」，本地已有授权时不清空 */
  const MEMBER_FIELDS: readonly (keyof WikiPage)[] = [
    'editorUserIds',
    'allowedUserIds',
    'allowedTeams',
  ];

  function fillMissingFields(target: WikiPage, fallback: WikiPage, keys: readonly (keyof WikiPage)[]) {
    const t = target as unknown as Record<string, unknown>;
    const f = fallback as unknown as Record<string, unknown>;
    for (const key of keys) {
      if (t[key] === undefined) t[key] = f[key];
    }
  }

  function preserveUnknownMembers(target: WikiPage, fallback: WikiPage) {
    const t = target as unknown as Record<string, unknown>;
    const f = fallback as unknown as Record<string, unknown>;
    for (const key of MEMBER_FIELDS) {
      const incoming = t[key];
      const prev = f[key];
      if (Array.isArray(incoming) && incoming.length === 0 && Array.isArray(prev) && prev.length > 0) {
        t[key] = prev;
      }
    }
  }

  function upsertPage(page: WikiPage, opts?: { light?: boolean }) {
    const existing = pages.value.get(page.id);
    let next = page;
    if (existing) {
      // 合成占位对象（面包屑祖先链 updatedAt=''）不允许覆盖真实文档
      if (page.updatedAt === '' && existing.updatedAt !== '') {
        if (import.meta.env.DEV && existing.allowAllEdit && page.allowAllEdit !== true) {
          console.warn(`[wiki] upsertPage 忽略合成对象覆盖（保护 allowAllEdit）：${page.id}`, new Error('trace').stack);
        }
        return;
      }
      if (import.meta.env.DEV && existing.allowAllEdit && page.allowAllEdit === undefined) {
        console.warn(
          `[wiki] upsertPage 写入缺少 allowAllEdit 的对象（已保留本地值，请检查调用方）：${page.id}`,
          new Error('trace').stack
        );
      }
      // 合并语义：缺字段保留本地值；light 响应的空成员数组视为「未知」
      next = { ...existing, ...page };
      fillMissingFields(next, existing, PERMISSION_FIELDS);
      if (opts?.light) preserveUnknownMembers(next, existing);
    }
    pages.value.set(page.id, next);
    pagesVersion.value++;
    if (next.content) {
      void import('@/services/page-content-cache').then(({ putCachedPageContent }) =>
        putCachedPageContent({
          id: next.id,
          content: next.content,
          updatedAt: next.updatedAt,
        })
      );
    }
  }

  function upsertSpace(space: WikiSpace) {
    const idx = spaces.value.findIndex((s) => s.id === space.id);
    if (idx < 0) {
      spaces.value.push(space);
      return;
    }
    // catalog / page 接口返回的空间对象不含 pageCount（只有 bootstrap、/spaces 才有），
    // 直接整体覆盖会把已有的递归文档数冲成 undefined，侧栏因此显示 0。
    // 这里做合并：旧值兜底，避免统计值被局部响应抹掉。
    const prev = spaces.value[idx];
    spaces.value[idx] = {
      ...prev,
      ...space,
      pageCount: space.pageCount ?? prev.pageCount,
    };
  }

  /**
   * 按需加载某空间下一层目录（子空间 + 文档元数据，无正文）。
   * 飞书式懒加载：`parentPageId=null` 取空间根层，展开某文档时传它的 id 取直接子级。
   */
  async function loadSpaceCatalog(
    spaceId: string,
    opts?: {
      parentPageId?: string | null;
      limit?: number;
      offset?: number;
      force?: boolean;
      append?: boolean;
    }
  ) {
    const parentPageId = opts?.parentPageId ?? null;
    const key = catalogKey(spaceId, parentPageId);
    const offset = opts?.offset ?? 0;
    // 同 loadSpaceTree：空间对我不可见时不请求（分享单篇文档场景），返回空目录
    const guard = spaceId ? getSpace(spaceId) : undefined;
    if (guard && !canViewSpace(guard)) {
      return { hasMore: false, total: 0 };
    }
    if (!opts?.force && !opts?.append && catalogLoaded.value.has(key) && offset === 0) {
      return {
        hasMore: Boolean(catalogHasMore.value[key]),
        total: catalogLoadedCount.value[key] ?? 0,
      };
    }
    if (catalogLoading.value.has(key)) {
      return { hasMore: Boolean(catalogHasMore.value[key]), total: catalogLoadedCount.value[key] ?? 0 };
    }

    catalogLoading.value = new Set(catalogLoading.value).add(key);
    try {
      const res = await api.getSpaceCatalog(spaceId, {
        limit: opts?.limit ?? CATALOG_PAGE_SIZE,
        offset,
        parentPageId,
      });
      upsertSpace(res.space);
      for (const s of res.childSpaces) upsertSpace(s);
      for (const p of res.pages) {
        const existing = getPage(p.id);
        upsertPage(existing?.content ? { ...p, content: existing.content } : p, { light: true });
      }
      const nextLoaded = new Set(catalogLoaded.value);
      nextLoaded.add(key);
      catalogLoaded.value = nextLoaded;
      catalogHasMore.value = { ...catalogHasMore.value, [key]: res.hasMore };
      catalogTotal.value = { ...catalogTotal.value, [key]: res.total };
      catalogLoadedCount.value = {
        ...catalogLoadedCount.value,
        [key]: offset + res.pages.length + res.childSpaces.length,
      };
      return { hasMore: res.hasMore, total: res.total, limit: res.limit, offset: res.offset };
    } finally {
      const next = new Set(catalogLoading.value);
      next.delete(key);
      catalogLoading.value = next;
    }
  }

  /** 加载目录「下一页」：在已有节点后追加，供侧栏/空间页「加载更多」 */
  async function loadMoreSpaceCatalog(spaceId: string, parentPageId: string | null = null) {
    const key = catalogKey(spaceId, parentPageId);
    const offset = catalogLoadedCount.value[key] ?? 0;
    if (!catalogHasMore.value[key]) return { hasMore: false, total: offset };
    return loadSpaceCatalog(spaceId, {
      parentPageId,
      offset,
      append: true,
      force: true,
    });
  }

  /** 确保某层目录已加载（幂等，供侧栏渲染）；force=true 时跳过缓存强制重拉 */
  async function ensureCatalog(
    spaceId: string,
    parentPageId: string | null = null,
    opts?: { force?: boolean }
  ) {
    if (!spaceId) return false;
    if (!opts?.force && catalogLoaded.value.has(catalogKey(spaceId, parentPageId))) return true;
    await loadSpaceCatalog(spaceId, { parentPageId, force: opts?.force });
    return true;
  }

  /**
   * 一次性加载某根空间下的整棵目录树（含全部后代子空间与文档元数据）。
   * 用于「在某个文档页直接刷新」的场景：只补祖先链会导致侧栏目录残缺，
   * 这里用后端 /spaces/:id/tree 一次拉全，并把所有层级标记为已加载。
   */
  async function loadSpaceTree(spaceId: string, opts?: { force?: boolean }) {
    if (!spaceId) return false;
    /*
     * 别人分享给我的单篇文档：正文可见，但它所在的空间（例如对方的个人空间）对我不可见。
     * 这时候拉目录树/目录会被后端 403「无权查看该空间」，异步抛出还会冒成未捕获错误。
     * 空间不可见就别请求——侧栏照常显示当前这篇文档。
     */
    const guard = getSpace(spaceId);
    if (guard && !canViewSpace(guard)) return false;
    if (!opts?.force && treeLoaded.value.has(spaceId)) return true;
    if (catalogLoading.value.has(catalogKey(spaceId, null))) return false;

    const key = catalogKey(spaceId, null);
    catalogLoading.value = new Set(catalogLoading.value).add(key);
    try {
      const res = await api.getSpaceTree(spaceId);
      upsertSpace(res.space);
      for (const s of res.childSpaces) upsertSpace(s);

      // 按 parentId 分组，逐层写入并标记该层已加载
      const pagesByParent = new Map<string, WikiPage[]>();
      for (const p of res.pages) {
        const parentKey = p.parentId ?? '';
        const list = pagesByParent.get(parentKey);
        if (list) list.push(p);
        else pagesByParent.set(parentKey, [p]);
      }
      const spacesByParent = new Map<string, WikiSpace[]>();
      for (const s of res.childSpaces) {
        const parentKey = s.parentId ?? '';
        const list = spacesByParent.get(parentKey);
        if (list) list.push(s);
        else spacesByParent.set(parentKey, [s]);
      }

      // 需要标记已加载的「层」：每个空间根层 + 每个文档的子层
      const nextLoaded = new Set(catalogLoaded.value);
      const nextHasMore = { ...catalogHasMore.value };
      const nextTotal = { ...catalogTotal.value };
      const nextCount = { ...catalogLoadedCount.value };

      for (const p of res.pages) {
        const existing = getPage(p.id);
        const hasChildren = (pagesByParent.get(p.id)?.length ?? 0) > 0;
        upsertPage(
          {
            ...(existing?.content ? { ...p, content: existing.content } : p),
            hasChildren,
          },
          { light: true }
        );
      }

      const markLayer = (spaceId2: string, parentPageId: string | null, count: number) => {
        const k = catalogKey(spaceId2, parentPageId);
        nextLoaded.add(k);
        nextHasMore[k] = false;
        nextTotal[k] = count;
        nextCount[k] = count;
      };

      // 每个空间的根层：子空间数 + 该空间根层文档数
      const allSpaces = [res.space, ...res.childSpaces];
      for (const s of allSpaces) {
        const subSpaceCount = (spacesByParent.get(s.id) ?? []).length;
        const rootPageCount = (pagesByParent.get('') ?? []).filter((p) => p.spaceId === s.id).length;
        markLayer(s.id, null, subSpaceCount + rootPageCount);
      }
      // 每个文档的子层
      for (const p of res.pages) {
        const childCount = (pagesByParent.get(p.id) ?? []).length;
        if (childCount > 0) markLayer(p.spaceId, p.id, childCount);
      }

      catalogLoaded.value = nextLoaded;
      catalogHasMore.value = nextHasMore;
      catalogTotal.value = nextTotal;
      catalogLoadedCount.value = nextCount;
      treeLoaded.value = new Set(treeLoaded.value).add(spaceId);
      return true;
    } finally {
      const next = new Set(catalogLoading.value);
      next.delete(key);
      catalogLoading.value = next;
    }
  }

  function isCatalogLoaded(spaceId: string, parentPageId: string | null = null) {
    return catalogLoaded.value.has(catalogKey(spaceId, parentPageId));
  }

  function catalogHasMoreEntries(spaceId: string, parentPageId: string | null = null) {
    return Boolean(catalogHasMore.value[catalogKey(spaceId, parentPageId)]);
  }

  /** 某层目录的服务端总条数（未加载过时回退到已加载数量） */
  function catalogTotalOf(spaceId: string, parentPageId: string | null = null) {
    const key = catalogKey(spaceId, parentPageId);
    return catalogTotal.value[key] ?? catalogLoadedCount.value[key] ?? 0;
  }

  function isCatalogLoading(spaceId: string, parentPageId: string | null = null) {
    return catalogLoading.value.has(catalogKey(spaceId, parentPageId));
  }

  /** 本地缓存没有时，按 id 拉取并写入 store（CodeWiki 刚生成等场景） */
  async function ensurePage(pageId: string) {
    return loadPageContent(pageId);
  }

  /** 按需加载正文：优先 IndexedDB 缓存（版本=updatedAt），否则请求接口；404 返回 null */
  async function loadPageContent(pageId: string, opts?: { force?: boolean }) {
    const { getCachedPageContent, putCachedPageContent } = await import(
      '@/services/page-content-cache'
    );

    const existing = getPage(pageId);
    // 元数据不完整（旧缓存/列表对象缺权限字段）时不能走快路径，否则 allowAllEdit 丢失
    const metaIncomplete =
      existing !== undefined &&
      (existing.allowAllEdit === undefined || existing.collabMode === undefined);
    if (!opts?.force && existing && !metaIncomplete) {
      const cached = await getCachedPageContent(pageId, existing.updatedAt, existing.latestRevNo);
      if (cached != null) {
        if (cached !== existing.content) upsertPage({ ...existing, content: cached });
        return getPage(pageId);
      }
      // 本地已有正文直接复用，避免重复请求；但服务端版本号对不上时宁可重拉
      if (existing.content && existing.latestRevNo === undefined) return existing;
    }

    try {
      const { page, space } = await api.getPage(pageId);
      upsertSpace(space);
      upsertPage(page);
      await putCachedPageContent({
        id: page.id,
        content: page.content,
        updatedAt: page.updatedAt,
        revNo: page.latestRevNo,
      });
      return page;
    } catch (e) {
      const { ApiError } = await import('@/services/api');
      if (e instanceof ApiError && e.status === 404) return null;
      // 非 404（网络中断、超时、5xx）不能伪装成「页面不存在」：
      // 手机端在 WiFi/4G 之间切换时请求极易失败，一旦被当成 404，
      // 真实存在的文档就会永久显示「页面不存在」且没有任何重试入口。
      // 有本地缓存正文则先用缓存兜底，否则向上抛出，由调用方渲染「加载失败 + 重试」。
      if (existing?.content) return existing;
      throw e;
    }
  }

  /** 后台预取正文：目录加载后批量拉取缺失正文，命中 store/IndexedDB，打开时即时显示 */
  async function prefetchPageContent(pageIds: string[]) {
    const missing = [
      ...new Set(pageIds.filter((id) => !prefetched.has(id) && getPage(id) && !getPage(id)!.content)),
    ];
    if (!missing.length) return;
    for (const id of missing) prefetched.add(id);
    try {
      const { pages: loaded } = await api.getPagesContent(missing);
      // 原地写 content，不替换数组引用：目录树只读 title/parentId/editorId 等元数据，
      // 不依赖 content，因此不会触发目录重建，预取回来不会让页面卡顿
      for (const l of loaded) {
        const p = getPage(l.id);
        if (p && l.content) {
          p.content = l.content;
          p.updatedAt = l.updatedAt;
        }
      }
      for (const l of loaded) {
        if (l.content) {
          void import('@/services/page-content-cache').then(({ putCachedPageContent }) =>
            putCachedPageContent({ id: l.id, content: l.content, updatedAt: l.updatedAt })
          );
        }
      }
    } catch {
      // 预取失败静默：移除标记，打开时仍会走单页拉取
      for (const id of missing) prefetched.delete(id);
    }
  }

  /**
   * 只加载「当前文档 → 根」的祖先链（含空间），供面包屑与目录定位。
   * 相比一次性拉整棵树，代价与文档深度成正比，不受空间体量影响。
   */
  async function loadPagePath(pageId: string) {
    try {
      const { space, ancestors, spaceAncestors } = await api.getPagePath(pageId);
      // 空间祖先链：让「根知识库」信息立即可用（无需拉整棵树）
      for (const s of spaceAncestors ?? []) upsertSpace(s);
      if (space) upsertSpace(space);
      for (const a of ancestors) {
        if (getPage(a.id)) continue;
        upsertPage({
          id: a.id,
          spaceId: a.spaceId,
          parentId: null,
          title: a.title,
          content: '',
          updatedAt: '',
          editor: '',
          editorId: '',
          visibility: 'public',
          allowedUserIds: [],
          viewCount: 0,
        });
      }
      // 用祖先链接好 parentId，保证 getPageAncestorsFromCache 可用
      for (let i = 1; i < ancestors.length; i++) {
        const p = getPage(ancestors[i].id);
        if (p && p.parentId !== ancestors[i - 1].id) {
          p.parentId = ancestors[i - 1].id;
        }
      }
      return ancestors;
    } catch {
      return [];
    }
  }

  /** 仅校验当前页版本；若服务端已更新返回新 updatedAt */
  async function checkPageVersion(pageId: string): Promise<{ stale: boolean; updatedAt?: string }> {
    const local = getPage(pageId);
    if (!local) return { stale: false };
    try {
      const { page } = await api.getPageMeta(pageId);
      // 权限类元数据变化（改可见性/全体可编辑不 bump updatedAt）：静默纠正 store，
      // 让 canEdit 自动生效，避免「申请编辑」一直卡到手动刷新。
      // 阅读数/编辑人变化同样不 bump updatedAt，一并兜底（推送链路 page_meta_change 的 45s 轮询保险）
      if (
        page.visibility !== local.visibility ||
        page.allowAllEdit !== local.allowAllEdit ||
        (page.collabMode !== undefined && page.collabMode !== local.collabMode) ||
        (page.title !== undefined && page.title !== local.title) ||
        (typeof page.viewCount === 'number' && page.viewCount !== local.viewCount) ||
        (Array.isArray(page.editors) &&
          local.editors !== undefined &&
          JSON.stringify(page.editors.map((e) => e.id)) !==
            JSON.stringify(local.editors.map((e) => e.id)))
      ) {
        upsertPage({ ...local, ...page });
      }
      if (page.updatedAt !== local.updatedAt) {
        return { stale: true, updatedAt: page.updatedAt };
      }
      return { stale: false, updatedAt: page.updatedAt };
    } catch {
      return { stale: false };
    }
  }

  async function updatePage(
    pageId: string,
    title: string,
    content: string,
    visibility?: PageVisibility,
    allowedUserIds?: string[]
  ) {
    const page = getPage(pageId);
    if (!page) return;
    const { page: updated } = await api.updatePage(pageId, {
      title,
      content,
      visibility: visibility ?? page.visibility,
      allowedUserIds: allowedUserIds ?? page.allowedUserIds,
    });
    upsertPage(updated);
  }

  /** 只切换可见性 / 「所有人可编辑」，不动正文与发布状态；结果回写 store */
  async function updatePageVisibility(
    pageId: string,
    visibility: 'public' | 'private' | 'restricted',
    allowAllEdit?: boolean
  ) {
    const page = getPage(pageId);
    if (!page) return page;
    const { page: updated } = await api.updatePageVisibility(pageId, visibility, allowAllEdit);
    upsertPage(updated);
    return updated;
  }

  /** 元数据自动保存（标题/可见性/所有人可编辑/pageConfig）；结果回写 store */
  async function updatePageMeta(
    pageId: string,
    body: { title?: string; visibility?: PageVisibility; allowAllEdit?: boolean; pageConfig?: Record<string, unknown> }
  ) {
    const { page: updated } = await api.updatePageMeta(pageId, {
      title: body.title,
      visibility: body.visibility,
      allowAllEdit: body.allowAllEdit,
      pageConfig: body.pageConfig,
    });
    upsertPage(updated);
    return updated;
  }

  async function publishPage(
    pageId: string,
    title: string,
    content: string,
    visibility: PageVisibility,
    allowedUserIds: string[],
    baseRevNo: number
  ) {
    const r = await collabStore.publishPage(pageId, title, content, visibility, allowedUserIds, baseRevNo);
    if (r.conflict) {
      return {
        conflict: true as const,
        mergedDraft: r.mergedDraft,
        conflictList: r.conflictList,
      };
    }
    if (r.page) upsertPage(r.page);
    return { conflict: false as const, newRevNo: r.newRevNo };
  }

  async function saveWikiPageCollab(
    pageId: string,
    baseRevNo: number,
    draftContent: string,
    meta?: {
      title?: string;
      visibility?: PageVisibility;
      allowAllEdit?: boolean;
      allowedUserIds?: string[];
      allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
      editorUserIds?: string[];
      editorMode?: EditorMode;
      pageType?: import('@/stores/wiki').PageType;
      pageConfig?: Record<string, unknown>;
    }
  ) {
    const r = await collabStore.saveWikiPageCollab(pageId, baseRevNo, draftContent, meta);
    if (r.conflict) {
      return {
        conflict: true as const,
        mergedDraft: r.mergedDraft,
        conflictList: r.conflictList,
      };
    }
    if (r.page) upsertPage(r.page);
    return { conflict: false as const, newRevNo: r.newRevNo };
  }

  /** 显式设置可编辑成员（成员管理 UI「完成」调用；覆盖式，允许移除） */
  async function setPageMembers(pageId: string, editorUserIds: string[]) {
    const { page: updated } = await api.setPageMembers(pageId, editorUserIds);
    if (updated) upsertPage(updated);
    return updated;
  }

  async function resolveWikiConflict(
    pageId: string,
    finalContent: string,
    meta?: {
      title?: string;
      visibility?: PageVisibility;
      allowedUserIds?: string[];
      allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
    }
  ) {
    const { page, newRevNo } = await collabStore.resolveWikiConflict(pageId, finalContent, meta);
    upsertPage(page);
    return newRevNo;
  }

  async function createSpace(name: string, description = '', parentId?: string | null, opts?: { visibility?: PageVisibility; isRoot?: boolean }) {
    const { space } = await api.createSpace({
      name,
      description,
      parentId: parentId ?? undefined,
      visibility: opts?.visibility,
      isRoot: opts?.isRoot,
    });
    upsertSpace(space);
    if (parentId) {
      const key = catalogKey(parentId, null);
      const next = new Set(catalogLoaded.value);
      next.delete(key);
      catalogLoaded.value = next;
    }
    return space.id;
  }

  /** 迁移成根空间：脱离父级成为独立根知识库（子树随迁） */
  async function makeSpaceRoot(spaceId: string) {
    const { space } = await api.makeSpaceRoot(spaceId);
    upsertSpace(space);
    return space;
  }

  /** 迁移至空间：整棵子树移动到目标空间之下（null=提为顶级空间） */
  async function moveSpace(spaceId: string, targetSpaceId: string | null) {
    const { space } = await api.moveSpace(spaceId, targetSpaceId);
    upsertSpace(space);
    return space;
  }

  /**
   * 移动文档（目录树拖拽）：改父文档 / 跨空间移动。
   * 成功后同步本地缓存（spaceId/parentId/hasChildren），并失效两端目录缓存
   * 让侧栏重新拉取真实层级。
   */
  async function movePage(
    pageId: string,
    target: { targetSpaceId?: string | null; targetParentPageId?: string | null }
  ) {
    const { page: updated } = await api.movePage(pageId, target);
    const prev = getPage(pageId);
    pages.value.set(pageId, { ...(prev ?? {}), ...updated } as WikiPage);
    // 父文档 hasChildren 状态可能变化，简单起见让新旧父级所在层重新加载
    if (prev && prev.parentId !== updated.parentId) {
      const keys = [prev.parentId, updated.parentId];
      const nextLoaded = new Set(catalogLoaded.value);
      const nextMore = { ...catalogHasMore.value };
      for (const key of Object.keys(nextMore)) {
        // catalogKey(spaceId, parentPageId) —— 粗粒度：含受影响 spaceId 的层全部失效
        if (keys.some((pid) => pid && key.includes(pid))) {
          nextMore[key] = true;
          nextLoaded.delete(key);
        }
      }
      catalogHasMore.value = nextMore;
      catalogLoaded.value = nextLoaded;
    }
    return updated;
  }

  async function updateSpace(spaceId: string, data: { name?: string; description?: string; isRoot?: boolean; openEdit?: boolean }) {
    const { space } = await api.updateSpace(spaceId, data);
    upsertSpace(space);
    return space;
  }

  async function deleteSpace(spaceId: string) {
    const space = getSpace(spaceId);
    await api.deleteSpace(spaceId);
    // 级联删除已发生后端完成；前端把整棵子树的空间与文档缓存清掉
    const doomed = new Set(collectDescendantSpaceIds(spaceId));
    spaces.value = spaces.value.filter((s) => !doomed.has(s.id));
    for (const p of getAllPages()) {
      if (doomed.has(p.spaceId)) pages.value.delete(p.id);
    }
    // 父空间目录缓存失效，子空间条目随下次加载消失
    if (space?.parentId) {
      const key = catalogKey(space.parentId, null);
      const next = new Set(catalogLoaded.value);
      next.delete(key);
      catalogLoaded.value = next;
    }
  }

  async function renamePage(pageId: string, title: string) {
    const page = getPage(pageId);
    if (!page) throw new Error('文档不存在');
    const { page: updated } = await api.updatePage(pageId, {
      title: title.trim(),
      visibility: page.visibility,
      allowAllEdit: page.allowAllEdit,
      allowedUserIds: page.allowedUserIds,
    });
    // 保留本地已加载正文，避免被空 content 覆盖
    upsertPage({
      ...updated,
      content: updated.content || page.content,
    });
    return updated;
  }

  async function createPage(
    spaceId: string,
    title: string,
    parentId: string | null = null,
    visibility?: PageVisibility,
    allowedUserIds?: string[],
    content = '',
    editorUserIds: string[] = [],
    editorMode?: EditorMode,
    collabMode?: CollabMode,
    pageType?: PageType,
    pageConfig?: Record<string, unknown>,
    allowAllEdit?: boolean
  ) {
    /*
     * 权限交给后端继承：不再强制 visibility ?? 'private'、也不再固定传
     * allowedUserIds=[]——那会让用户组空间的新建文档丢掉「仅用户组可见」的
     * 继承（组成员自己都看不了）。显式传了才覆盖。
     */
    const { page } = await api.createPage({
      spaceId,
      title,
      parentId,
      ...(visibility ? { visibility } : {}),
      allowAllEdit,
      ...(allowedUserIds?.length ? { allowedUserIds } : {}),
      editorUserIds,
      content,
      editorMode,
      collabMode,
      pageType,
      pageConfig,
    });
    pages.value.set(page.id, page);
    return page.id;
  }

  async function deletePage(pageId: string) {
    const page = getPage(pageId);
    const space = page ? getSpace(page.spaceId) : undefined;
    const othersPersonal =
      space &&
      isPersonalSpace(space) &&
      space.ownerId !== currentUser.value.id;

    if (isPlatformAdmin.value && !othersPersonal) {
      await api.deleteAdminPage(pageId);
    } else {
      await api.deletePage(pageId);
    }
    const removeIds = new Set<string>();
    const allPages = getAllPages();
    const stack = [pageId];
    while (stack.length) {
      const cur = stack.pop()!;
      if (removeIds.has(cur)) continue;
      removeIds.add(cur);
      for (const p of allPages) {
        if (p.parentId === cur) stack.push(p.id);
      }
    }
    for (const id of removeIds) {
      pages.value.delete(id);
      favoriteStore.forget(id);
    }
  }

  /** 本地移除一批页面（如 CodeWiki 删除后同步侧栏） */
  function removePagesLocal(pageIds: string[]) {
    if (!pageIds.length) return;
    for (const id of pageIds) {
      pages.value.delete(id);
      favoriteStore.forget(id);
    }
  }

  async function publishPageToSpace(
    pageId: string,
    targetSpaceId: string,
    visibility: PageVisibility = 'public',
    allowedUserIds: string[] = []
  ) {
    const { page } = await api.publishPageToSpace(pageId, {
      targetSpaceId,
      visibility,
      allowedUserIds,
    });
    upsertPage(page);
    return page;
  }

  async function searchPages(
    query: string,
    filters?: { spaceId?: string; authorId?: string; from?: string; to?: string }
  ) {
    const q = query.trim();
    const hasFilters = Boolean(
      filters?.spaceId || filters?.authorId || filters?.from || filters?.to
    );
    if (!q && !hasFilters) return [];
    const { pages: results } = await api.searchPages(q, filters);
    return results;
  }

  function visibilityLabel(v: PageVisibility) {
    return { public: '公开', private: '私密', restricted: '指定人', team: '团队成员' }[v];
  }

  return {
    loading,
    error,
    initialized,
    spaces,
    pages,
    currentUser,
    isPlatformAdmin,
    accessRequests: accessRequestStore.myAccessRequests,
    myAccessRequests: accessRequestStore.myAccessRequests,
    pendingApprovals: accessRequestStore.pendingApprovals,
    allUsers,
    hotPages,
    grantedPageIds,
    myTeamIds,
    refreshMyTeamIds,
    refreshGrantedPageIds,
    refreshPermissions,
    reset,
    bootstrap,
    ensureInitialized,
    getSpace,
    getPersonalSpace,
    getSharedSpaces,
    getRootSharedSpaces,
    getChildSpaces,
    collectDescendantSpaceIds,
    canCreateSubSpace,
    canManageSpace,
    canDeleteSpace,
    getPagesBySpace,
    getChildPages,
    getPagesBySpaceRecursive,
    countViewablePagesBySpaceRecursive,
    getPage,
    getAllPages,
    ensurePage,
    loadPageContent,
    loadPagePath,
    prefetchPageContent,
    checkPageVersion,
    loadSpaceCatalog,
    loadMoreSpaceCatalog,
    ensureCatalog,
    loadSpaceTree,
    isCatalogLoaded,
    catalogHasMoreEntries,
    catalogTotalOf,
    isCatalogLoading,
    upsertPage,
    upsertSpace,
    pagesVersion,
    getTree,
    getPageAncestorsFromCache,
    canViewSpace,
    canCreatePageInSpace,
    canViewPage,
    canEditPage,
    canDeletePage,
    canViewReaders,
    getPageReaders,
    /** 新建文档可选模板（供 PageEditView 渲染） */
    templates: MARKDOWN_TEMPLATES.map((t) => ({
      id: t.id,
      icon: { blank: '📄', guide: '📘', api: '🔌', meeting: '📝' }[t.id] ?? '📄',
      name: t.label,
      desc: t.description,
      content: t.content,
    })),
    getMyDocuments,
    loadMyDocuments,
    getAccessiblePages,
    hasPendingRequest: accessRequestStore.hasPendingRequest,
    requestAccess: accessRequestStore.requestAccess,
    remindAccessRequest: accessRequestStore.remindAccessRequest,
    loadPageApprovers: accessRequestStore.loadPageApprovers,
    loadMyAccessRequests: accessRequestStore.loadMyAccessRequests,
    loadPendingApprovals: accessRequestStore.loadPendingApprovals,
    approveAccessRequest: accessRequestStore.approveAccessRequest,
    rejectAccessRequest: accessRequestStore.rejectAccessRequest,
    getAccessRequestForPage: accessRequestStore.getAccessRequestForPage,
    getEditRequestForPage: accessRequestStore.getEditRequestForPage,
    recordPageView,
    getRecentRead: recentReadStore.getRecentRead,
    favorites: favoriteStore.favorites,
    getFavorites: favoriteStore.getFavorites,
    isFavorited: favoriteStore.isFavorited,
    isPinned: favoriteStore.isPinned,
    toggleFavorite: favoriteStore.toggleFavorite,
    togglePinned: favoriteStore.togglePinned,
    refreshFavorites: favoriteStore.refreshFavorites,
    updatePage,
    updatePageVisibility,
    updatePageMeta,
    publishPage,
    saveDraft: collabStore.saveDraft,
    loadDraft: collabStore.loadDraft,
    deleteDraft: collabStore.deleteDraft,
    loadWikiEditInfo: collabStore.loadWikiEditInfo,
    saveWikiPageCollab,
    setPageMembers,
    getWikiConflictDraft: collabStore.getWikiConflictDraft,
    resolveWikiConflict,
    createPage,
    createSpace,
    makeSpaceRoot,
    moveSpace,
    movePage,
    updateSpace,
    deleteSpace,
    renamePage,
    deletePage,
    removePagesLocal,
    publishPageToSpace,
    searchPages,
    visibilityLabel,
    loadUsers,
    refreshRecentRead: recentReadStore.refreshRecentRead,
  };
});
