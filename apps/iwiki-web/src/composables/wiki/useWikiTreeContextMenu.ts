import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import type { PageVisibility } from '@/stores/wiki';
import { useStartNewDocument } from '@/composables/wiki/useStartNewDocument';
import { useFavoriteStore } from '@/stores/wiki/useFavoriteStore';
import { useDocumentMove } from '@/composables/wiki/useDocumentMove';
import type { TreeContextMenuItem, TreeContextTarget } from '@/composables/wiki/tree-context-types';

export function useWikiTreeContextMenu(options: {
  /** 文档创建成功后回调（侧栏用于展开父级、显示新节点） */
  onPageCreated?: (spaceId: string, pageId: string, parentId: string | null) => void;
} = {}) {
  const router = useRouter();
  const { openDocumentMove } = useDocumentMove();
  const wiki = useWikiStore();
  const favoriteStore = useFavoriteStore();
  const { startNewDocument } = useStartNewDocument();

  const menuOpen = ref(false);
  const menuX = ref(0);
  /** 右键命中的那一行：作为「新建文档」类型菜单的锚点 */
  const anchorEl = ref<HTMLElement | null>(null);
  const menuY = ref(0);
  const menuItems = ref<TreeContextMenuItem[]>([]);
  const target = ref<TreeContextTarget | null>(null);

  const showCreateSpace = ref(false);
  const newSpaceName = ref('');
  const createSpaceParentId = ref<string | null>(null);
  /** 无 parent = 管理员新建顶级共享空间 */
  const createSpaceAsRoot = ref(false);

  /** 打开「新建子空间」弹窗（侧栏「+」菜单也会用） */
  function openCreateSubSpace(parentId: string) {
    createSpaceAsRoot.value = false;
    createSpaceParentId.value = parentId;
    newSpaceName.value = '';
    showCreateSpace.value = true;
  }

  /** 打开「新建顶级知识库」弹窗 */
  function openCreateRootSpace() {
    createSpaceAsRoot.value = true;
    createSpaceParentId.value = null;
    newSpaceName.value = '';
    showCreateSpace.value = true;
  }

  const showRenameSpace = ref(false);
  const renameSpaceId = ref('');
  const renameSpaceName = ref('');

  /* ---- 空间设置（名称/介绍/全员可编辑）：弹窗本体是 SpaceSettingsModal ---- */
  const showSpaceSettings = ref(false);
  const settingsSpaceId = ref('');

  /* ---- 空间配额：弹窗本体在 SpaceQuotaDialog，这里只负责打开 ---- */
  const showSpaceQuota = ref(false);
  const quotaSpaceId = ref('');
  const quotaSpaceName = ref('');
  /** 迁移至空间 */
  const showMoveSpace = ref(false);
  const moveSpaceId = ref('');
  const moveSpaceName = ref('');
  const moveTargetSpaceId = ref('');

  const showRenamePage = ref(false);
  const renamePageId = ref('');
  const renamePageTitle = ref('');

  const showPublish = ref(false);
  const publishPageId = ref('');
  const publishFromSpaceId = ref('');
  const publishTargetSpaceId = ref('');
  const publishVisibility = ref<PageVisibility>('public');

  const sharedSpaces = computed(() => wiki.getSharedSpaces());

  /** 「迁移至空间」的目标候选：我能管理的空间（排除自己） */
  const movableSpaces = computed(() =>
    wiki.getSharedSpaces().filter((s) => wiki.canManageSpace(s))
  );

  const createSpaceParentLabel = computed(() => {
    if (createSpaceAsRoot.value) return '';
    if (!createSpaceParentId.value) return '';
    return wiki.getSpace(createSpaceParentId.value)?.name ?? '';
  });

  function buildMenuItems(t: TreeContextTarget): TreeContextMenuItem[] {
    const items: TreeContextMenuItem[] = [];

    if (t.kind === 'root') {
      // 在某个 wiki 内的空白处右键：等同于在该根空间上右键，可直接新建文档/子空间
      const scoped = t.spaceId ? wiki.getSpace(t.spaceId) : undefined;
      if (scoped && wiki.canViewSpace(scoped)) {
        if (wiki.canCreatePageInSpace(scoped)) {
          items.push({ id: 'create-page', label: '新建文档' });
        }
        if (wiki.canCreateSubSpace(scoped)) {
          items.push({ id: 'create-sub-space', label: '新建子空间' });
        }
      }
      items.push({
        id: 'create-root-space',
        label: wiki.isPlatformAdmin ? '新建共享空间' : '新建我的知识库',
        dividerBefore: items.length > 0,
      });
      return items;
    }

    if (t.kind === 'space' && t.spaceId) {
      const space = wiki.getSpace(t.spaceId);
      if (!space) return items;

      if (wiki.canViewSpace(space)) {
        items.push({ id: 'create-page', label: '新建文档' });
      }

      if (wiki.canCreateSubSpace(space)) {
        items.push({ id: 'create-sub-space', label: '新建子空间' });
      }

      if (wiki.canManageSpace(space)) {
        items.push({ id: 'space-settings', label: '空间设置…', dividerBefore: items.length > 0 });
        items.push({ id: 'rename-space', label: '重命名' });
        items.push({ id: 'space-quota', label: '空间配额…' });
        // 臃肿根空间的拆分动作只给管理员：整棵子空间树随迁，成为独立知识库
        if (wiki.isPlatformAdmin && space.parentId) {
          items.push({ id: 'make-root-space', label: '迁移成根空间' });
        }
        items.push({ id: 'move-space', label: '迁移至空间…' });
        // 管理员/创建者可手动配置是否作为根空间展示（仅顶级空间可配）
        if (!space.parentId) {
          items.push({
            id: 'toggle-root-flag',
            label: space.isRoot === false ? '设为根空间' : '从知识库列表移除根标记',
          });
        }
      }

      if (wiki.canDeleteSpace(space)) {
        items.push({
          id: 'delete-space',
          label: '删除空间（含全部内容）',
          danger: true,
          dividerBefore: items.length > 0,
        });
      }
      return items;
    }

    if (t.kind === 'page' && t.spaceId && t.pageId) {
      const page = wiki.getPage(t.pageId);
      if (!page) return items;

      items.push({ id: 'open-page', label: '打开' });

      // 收藏 / 置顶：两者解耦于文档权限，任何可见文档都能收进「我的收藏」
      const favorited = favoriteStore.isFavorited(page.id);
      items.push(
        favorited
          ? { id: 'unfavorite-page', label: '取消收藏' }
          : { id: 'favorite-page', label: '收藏' }
      );
      if (favorited) {
        items.push(
          favoriteStore.isPinned(page.id)
            ? { id: 'unpin-page', label: '取消置顶' }
            : { id: 'pin-page', label: '置顶' }
        );
      }

      if (wiki.canEditPage(page)) {
        // 只有富文档 / Markdown 能挂子文档（表格、PPT、流程图等是结构化内容，不做层级）
        if (!page.pageType || page.pageType === 'doc' || page.pageType === 'md') {
          items.push({ id: 'create-sub-page', label: '新建子文档', dividerBefore: true });
        }
        items.push({ id: 'rename-page', label: '重命名', dividerBefore: true });
        items.push({ id: 'move-page', label: '移动到…' });
      }

      if (t.isPersonal && page.editorId === wiki.currentUser.id) {
        items.push({ id: 'publish-page', label: '发布到空间…', dividerBefore: items.length > 0 });
      }

      if (wiki.canDeletePage(page)) {
        items.push({ id: 'delete-page', label: '删除', danger: true, dividerBefore: true });
      }
    }

    return items;
  }

  function openMenu(e: MouseEvent, t: TreeContextTarget) {
    e.preventDefault();
    e.stopPropagation();
    const items = buildMenuItems(t);
    if (!items.length) return;
    // 记住右键点到的那一行：稍后「新建文档」的类型菜单贴它弹出
    anchorEl.value = ((e.target as Element | null)?.closest?.('.tree-branch__row') as HTMLElement | null) ?? null;
    target.value = t;
    menuItems.value = items;
    menuX.value = e.clientX;
    menuY.value = e.clientY;
    menuOpen.value = true;
  }

  /* ---- 触屏长按：同一份菜单数据，改弹底部动作面板（SlActionSheet） ---- */
  const sheetOpen = ref(false);
  const sheetItems = ref<TreeContextMenuItem[]>([]);

  function openSheet(t: TreeContextTarget, anchor: HTMLElement | null = null) {
    const items = buildMenuItems(t);
    if (!items.length) return;
    anchorEl.value = anchor;
    target.value = t;
    sheetItems.value = items;
    sheetOpen.value = true;
  }

  /** 长按入口的菜单项选择：与右键 handleMenuSelect 完全同一条处理链路 */
  async function handleSheetSelect(id: string) {
    await handleMenuSelect(id);
  }

  function closeMenu() {
    menuOpen.value = false;
    target.value = null;
  }

  async function createPageInSpace(
    spaceId: string,
    parentId: string | null = null,
    editorMode: 'rich' | 'markdown' = 'rich'
  ) {
    // 走统一的「新建草稿」流程：不立即入库，发布时才创建页面
    await startNewDocument(spaceId, parentId, editorMode);
  }

  async function handleMenuSelect(id: string) {
    const t = target.value;

    if (
      t?.pageId &&
      (id === 'favorite-page' ||
        id === 'unfavorite-page' ||
        id === 'pin-page' ||
        id === 'unpin-page')
    ) {
      const page = wiki.getPage(t.pageId);
      const space = page ? wiki.getSpace(page.spaceId) : undefined;
      closeMenu();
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

    if (id === 'publish-page' && t?.pageId) {
      publishPageId.value = t.pageId;
      publishFromSpaceId.value = t.spaceId ?? '';
      publishTargetSpaceId.value = sharedSpaces.value[0]?.id ?? '';
      publishVisibility.value = 'public';
      closeMenu();
      showPublish.value = true;
      return;
    }

    if (id === 'space-settings' && t?.spaceId) {
      const space = wiki.getSpace(t.spaceId);
      if (!space || !wiki.canManageSpace(space)) return;
      closeMenu();
      settingsSpaceId.value = space.id;
      showSpaceSettings.value = true;
      return;
    }

    if (id === 'rename-space' && t?.spaceId) {
      const space = wiki.getSpace(t.spaceId);
      if (!space || !wiki.canManageSpace(space)) return;
      renameSpaceId.value = space.id;
      renameSpaceName.value = space.name;
      closeMenu();
      showRenameSpace.value = true;
      return;
    }

    if (id === 'space-quota' && t?.spaceId) {
      const space = wiki.getSpace(t.spaceId);
      if (!space || !wiki.canManageSpace(space)) return;
      closeMenu();
      quotaSpaceId.value = space.id;
      quotaSpaceName.value = space.name;
      showSpaceQuota.value = true;
      return;
    }

    if (id === 'make-root-space' && t?.spaceId) {
      const space = wiki.getSpace(t.spaceId);
      if (!wiki.isPlatformAdmin || !space || !wiki.canManageSpace(space) || !space.parentId) return;
      closeMenu();
      if (!confirm(`把「${space.name}」（含其子空间与文档）迁移为独立知识库？`)) return;
      try {
        await wiki.makeSpaceRoot(space.id);
      } catch (e) {
        window.alert(e instanceof Error ? e.message : '迁移失败');
      }
      return;
    }

    if (id === 'move-space' && t?.spaceId) {
      const space = wiki.getSpace(t.spaceId);
      if (!space || !wiki.canManageSpace(space)) return;
      moveSpaceId.value = space.id;
      moveSpaceName.value = space.name;
      // 默认目标：第一个可选的其他空间
      moveTargetSpaceId.value = movableSpaces.value.find((s) => s.id !== space.id)?.id ?? '';
      closeMenu();
      showMoveSpace.value = true;
      return;
    }

    if (id === 'toggle-root-flag' && t?.spaceId) {
      const space = wiki.getSpace(t.spaceId);
      if (!space || !wiki.canManageSpace(space) || space.parentId) return;
      closeMenu();
      try {
        await wiki.updateSpace(space.id, { isRoot: space.isRoot === false });
      } catch (e) {
        window.alert(e instanceof Error ? e.message : '操作失败');
      }
      return;
    }

    if (id === 'move-page' && t?.pageId) {
      const page = wiki.getPage(t.pageId);
      if (!page || !wiki.canEditPage(page)) return;
      closeMenu(); openDocumentMove(page.id); return;
    }

    if (id === 'rename-page' && t?.pageId) {
      const page = wiki.getPage(t.pageId);
      if (!page || !wiki.canEditPage(page)) return;
      renamePageId.value = page.id;
      renamePageTitle.value = page.title;
      closeMenu();
      showRenamePage.value = true;
      return;
    }

    closeMenu();
    if (!t) return;

    if (id === 'create-root-space') {
      createSpaceAsRoot.value = true;
      createSpaceParentId.value = null;
      newSpaceName.value = '';
      showCreateSpace.value = true;
      return;
    }

    if (id === 'create-sub-space' && t.spaceId) {
      createSpaceAsRoot.value = false;
      createSpaceParentId.value = t.spaceId;
      newSpaceName.value = '';
      showCreateSpace.value = true;
      return;
    }

    if (id === 'create-page' && t.spaceId) {
      closeMenu();
      await startNewDocument(t.spaceId, null, 'rich', { anchor: anchorEl.value });
      return;
    }

    if (id === 'create-sub-page' && t.spaceId && t.pageId) {
      const parent = wiki.getPage(t.pageId);
      if (parent?.pageType && parent.pageType !== 'doc' && parent.pageType !== 'md') {
        window.alert('只有富文档和 Markdown 文档才能包含子文档。');
        closeMenu();
        return;
      }
      closeMenu();
      await startNewDocument(t.spaceId, t.pageId, 'rich', { anchor: anchorEl.value });
      return;
    }

    if (id === 'open-page' && t.spaceId && t.pageId) {
      await router.push({ name: 'page', params: { spaceId: t.spaceId, pageId: t.pageId } });
      return;
    }

    if (id === 'delete-space' && t.spaceId) {
      const space = wiki.getSpace(t.spaceId);
      if (!space || !wiki.canDeleteSpace(space)) return;
      if (
        !confirm(
          `确定删除空间「${space.name}」？\n其下全部子空间与文档（含子文档）将一并删除，不可恢复。`
        )
      )
        return;
      const parentId = space.parentId ?? null;
      try {
        await wiki.deleteSpace(t.spaceId);
      } catch (e) {
        window.alert(e instanceof Error ? e.message : '删除失败');
        return;
      }
      const route = router.currentRoute.value;
      if (route.params.spaceId === t.spaceId || insideDeletedSpace(t.spaceId)) {
        // 退回上一级空间，而不是直接甩回首页；没有上级才回知识库列表
        await router.push(
          parentId
            ? { name: 'space', params: { spaceId: parentId } }
            : { name: 'spaces' }
        );
      }
      return;
    }

    if (id === 'delete-page' && t.pageId) {
      const page = wiki.getPage(t.pageId);
      if (!page || !wiki.canDeletePage(page)) return;
      const hasChildren = wiki.getPagesBySpace(page.spaceId).some((p) => p.parentId === page.id);
      const suffix = hasChildren ? '（含子文档）' : '';
      if (!confirm(`确定将「${page.title}」${suffix}移入回收站？可在个人主页的「回收站」中恢复。`)) return;
      const parentPageId = page.parentId ?? null;
      const pageSpaceId = page.spaceId;
      try {
        await wiki.deletePage(t.pageId);
      } catch (e) {
        window.alert(e instanceof Error ? e.message : '删除失败');
        return;
      }
      if (routeIsCurrentPage(t.spaceId, t.pageId)) {
        // 退回父文档或所在空间，而不是甩回首页
        await router.push(
          parentPageId
            ? { name: 'page', params: { spaceId: pageSpaceId, pageId: parentPageId } }
            : { name: 'space', params: { spaceId: pageSpaceId } }
        );
      }
    }
  }

  function routeIsCurrentPage(spaceId?: string, pageId?: string) {
    const route = router.currentRoute.value;
    return route.params.spaceId === spaceId && route.params.pageId === pageId;
  }

  /** 当前路由是否在被删空间的子树内（删除后需要离开该区域） */
  function insideDeletedSpace(spaceId: string): boolean {
    const route = router.currentRoute.value;
    const currentSpaceId = route.params.spaceId as string | undefined;
    if (!currentSpaceId) return false;
    const subtree = wiki.collectDescendantSpaceIds(spaceId);
    return subtree.includes(currentSpaceId);
  }

  async function submitCreateSpace() {
    const name = newSpaceName.value.trim();
    if (!name) return;

    if (createSpaceAsRoot.value) {
      // 管理员建共享根空间；普通用户建私密个人知识库
      const visibility = wiki.isPlatformAdmin ? 'public' : 'private';
      await wiki.createSpace(name, '', null, { visibility, isRoot: true });
    } else {
      if (!createSpaceParentId.value) return;
      const parent = wiki.getSpace(createSpaceParentId.value);
      if (!parent || !wiki.canCreateSubSpace(parent)) return;
      await wiki.createSpace(name, '', createSpaceParentId.value);
    }

    showCreateSpace.value = false;
    newSpaceName.value = '';
    createSpaceParentId.value = null;
    createSpaceAsRoot.value = false;
  }

  async function submitRenameSpace() {
    const name = renameSpaceName.value.trim();
    if (!name || !renameSpaceId.value) return;
    try {
      await wiki.updateSpace(renameSpaceId.value, { name });
      showRenameSpace.value = false;
      renameSpaceId.value = '';
      renameSpaceName.value = '';
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '重命名失败');
    }
  }

  async function submitMoveSpace() {
    if (!moveSpaceId.value || !moveTargetSpaceId.value) return;
    if (moveTargetSpaceId.value === moveSpaceId.value) return;
    try {
      await wiki.moveSpace(moveSpaceId.value, moveTargetSpaceId.value);
      showMoveSpace.value = false;
      moveSpaceId.value = '';
      moveSpaceName.value = '';
      moveTargetSpaceId.value = '';
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '迁移失败');
    }
  }

  async function submitRenamePage() {
    const title = renamePageTitle.value.trim();
    if (!title || !renamePageId.value) return;
    try {
      await wiki.renamePage(renamePageId.value, title);
      showRenamePage.value = false;
      renamePageId.value = '';
      renamePageTitle.value = '';
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '重命名失败');
    }
  }

  async function submitPublish() {
    if (!publishPageId.value || !publishTargetSpaceId.value) return;
    await wiki.publishPageToSpace(
      publishPageId.value,
      publishTargetSpaceId.value,
      publishVisibility.value
    );
    showPublish.value = false;
    if (routeIsCurrentPage(publishFromSpaceId.value, publishPageId.value)) {
      await router.push({
        name: 'page',
        params: { spaceId: publishTargetSpaceId.value, pageId: publishPageId.value },
      });
    }
    publishPageId.value = '';
    publishFromSpaceId.value = '';
  }

  return {
    /** 供侧栏「+」直接开建文档流程（创建文档只有一层菜单） */
    startNewDocument,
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
    createSpaceParentLabel,
    createSpaceAsRoot,
    submitCreateSpace,
    showSpaceSettings,
    settingsSpaceId,
    showRenameSpace,
    renameSpaceName,
    submitRenameSpace,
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
  };
}
