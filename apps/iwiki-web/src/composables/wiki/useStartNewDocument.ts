import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useWikiStore } from '@/stores/wiki';
import { usePageTypeChoice, type PageCreateAction } from '@/composables/wiki/usePageTypeChoice';
import { loadLocalDraft } from '@/services/local-draft';
import type { PageType } from '@/stores/wiki';

/**
 * 「新建未发布草稿」在 localStorage / 路由中使用的固定占位 pageId。
 * 真实 pageId 形如 page-xxxx，不会与之冲突。
 */
export const NEW_DRAFT_PAGE_ID = 'new';

export function useStartNewDocument() {
  const route = useRoute();
  const router = useRouter();
  const wiki = useWikiStore();
  const typeChoice = usePageTypeChoice();
  const starting = ref(false);

  function resolveSpaceId(): string | null {
    const fromRoute = route.params.spaceId as string | undefined;
    if (fromRoute) {
      const space = wiki.getSpace(fromRoute);
      if (space && wiki.canCreatePageInSpace(space)) return fromRoute;
    }
    const personal = wiki.getPersonalSpace();
    if (personal) return personal.id;
    return wiki.spaces.find((s) => wiki.canCreatePageInSpace(s))?.id ?? null;
  }

  /** 新建文档：
   *  - 普通（normal）文档：跳独立编辑页（本地草稿，发布才入库），回退为「编辑页 + 发布」体验；
   *  - 共享（collab）在线文档：立即落库（published=1）并进入阅读页直接编辑（合一）。 */
  async function openNewDraftEditor(
    spaceId: string,
    parentId: string | null,
    editorMode: 'rich' | 'markdown' | 'block',
    collabMode: 'collab' | 'normal',
    pageType: PageType = editorMode === 'markdown' ? 'md' : 'doc'
  ) {
    // 灰度策略：所有新建富文本文档统一使用 block 编辑器并随文档持久化 editorMode；
    // 存量文档保持原 editorMode，仍走旧编辑器 fallback。
    const resolvedMode: 'rich' | 'markdown' | 'block' = editorMode === 'rich' ? 'block' : editorMode;

    if (collabMode === 'normal') {
      // 普通文档：独立编辑页 + 本地草稿（发布才落库）
      await router.push({
        name: 'page-edit',
        params: { spaceId, pageId: NEW_DRAFT_PAGE_ID },
        query: {
          new: '1',
          mode: resolvedMode,
          collab: 'normal',
          ...(parentId ? { parent: parentId } : {}),
          type: pageType,
        },
      });
      return;
    }

    // 共享在线文档：立即落库（默认仅我可见），进入阅读页直接编辑
    const pageId = await wiki.createPage(
      spaceId,
      '无标题文档',
      parentId,
      'private',
      [],
      '',
      [],
      resolvedMode,
      collabMode,
      pageType,
      {},
      false
    );
    await router.push({
      name: 'page',
      params: { spaceId, pageId },
    });
  }

  /**
   * 打开「新建文档」菜单。
   * options.actions 是菜单里除文档类型之外的操作（新建子空间 / 新建知识库），
   * 用户选了这类操作时本函数直接把它返回，具体动作交给调用方（侧栏）。
   */
  async function startNewDocument(
    spaceId?: string,
    parentId: string | null = null,
    editorMode: 'rich' | 'markdown' | 'block' = 'rich',
    options: { anchor?: HTMLElement | null; actions?: PageCreateAction[] } = {}
  ): Promise<string | null> {
    if (starting.value) return null;
    const resolved = spaceId ?? resolveSpaceId();
    if (!resolved) return null;

    starting.value = true;
    try {
      // 未发布草稿恢复（对标朋友圈「保留内容」）：有可恢复的草稿时跳过类型菜单，
      // 直接回到上次的编辑页，标题/正文/类型/所在空间全部沿用草稿里的上下文。
      const pendingDraft = loadLocalDraft(NEW_DRAFT_PAGE_ID, wiki.currentUser.id);
      const draftRecoverable = Boolean(pendingDraft) && (
        Boolean((pendingDraft?.content ?? '').trim()) ||
        Object.keys(pendingDraft?.pageConfig ?? {}).length > 0 ||
        Boolean(
          (pendingDraft?.title ?? '').trim() &&
          pendingDraft!.title.trim() !== '未命名文档' &&
          pendingDraft!.title.trim() !== '无标题文档'
        )
      );
      if (draftRecoverable && pendingDraft) {
        const draftMode: 'rich' | 'markdown' | 'block' =
          pendingDraft.editorMode === 'markdown'
            ? 'markdown'
            : pendingDraft.editorMode === 'rich'
              ? 'rich'
              : 'block';
        const draftType = (pendingDraft.pageType ?? 'doc') as PageType;
        await openNewDraftEditor(
          pendingDraft.spaceId ?? resolved,
          pendingDraft.parentId ?? parentId,
          draftMode,
          'normal',
          draftType
        );
        return null;
      }

      // 每次都让用户选类型：不能再让「上次遗留的本地草稿」静默决定类型，
      // 否则选了富文档却被带进上次的表格草稿，且菜单不再出现。
      const selected = await typeChoice.choose(
        Boolean(wiki.getSpace(resolved)?.isPersonal),
        options.anchor,
        options.actions ?? []
      );
      if (!selected) return null;
      if ('action' in selected) return selected.action;

      const mode = selected.type === 'md' ? 'markdown' : 'block';
      await openNewDraftEditor(resolved, parentId, mode, selected.collabMode, selected.type);
      return null;
    } finally {
      starting.value = false;
    }
  }

  return { startNewDocument, starting, NEW_DRAFT_PAGE_ID };
}
