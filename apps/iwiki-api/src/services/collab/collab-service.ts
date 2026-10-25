import { assertManagedPageMutation, runHostPageAccessMutation } from '../course-resources/managed-page-policy.js';
import { db } from '../../db/init.js';
import {
  addPageEditor,
  canEditPage,
  getSpaceRow,
  mapPage,
  mapSpace,
  normalizeTeamGrants,
  recordPageEditors,
  setAllowedPageTeams,
  setAllowedUsers,
  withCreatorAllowed,
} from '../permission.js';
import { emitRagEvent } from '../rag-outbox.js';
import type { SpaceAccessRole, Visibility } from '../../types.js';
import { deleteConflictDraft, getConflictDraft, saveConflictDraft } from './conflict-draft.js';
import { acquireEditLock, refreshEditLock, type LockInfo } from './edit-lock.js';
import { hasConflictMarkers, threeWayMerge } from './merge-service.js';
import { syncRoomAfterExternalWrite } from '../../collab/room-bridge.js';
import { normalizeMarkdownContent, parseEditorMode } from '../markdown-normalize.js';
import { ensureInitialRevision, appendRevision } from './revision-writer.js';
import { getLatestRevNo, getLatestPageText, loadRevisionText } from './revision-loader.js';
import { enqueueWrite } from './write-queue.js';
import { setPublished } from '../page-state.js';
import { MAX_LINES } from './types.js';
import { hasStructuredConfig, normalizePageConfig, PAGE_TYPES, type PageType } from '../page-types.js';
import { broadcastCatalogChange, broadcastPageContentChange, broadcastPageMetaChange } from '../../websocket-server-new.js';

function assertEditable(pageId: string, userId: string, userRole?: string) {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) throw Object.assign(new Error('页面不存在'), { status: 404 });
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) throw Object.assign(new Error('空间不存在'), { status: 404 });
  const space = mapSpace(spaceRow);
  if (!canEditPage(page, space, userId, userRole)) {
    throw Object.assign(new Error('无权编辑'), { status: 403 });
  }
  return page;
}

function assertLineLimit(text: string) {
  const lines = text.split('\n').length;
  if (lines > MAX_LINES) {
    throw Object.assign(new Error(`文档超过 ${MAX_LINES} 行，请拆分后重试`), { status: 400 });
  }
}

export function getPageEditInfo(pageId: string, userId: string, userRole?: string) {
  const page = assertEditable(pageId, userId, userRole);
  assertManagedPageMutation(pageId,'collab');
  ensureInitialRevision(pageId, userId);
  const latestRevNo = getLatestRevNo(pageId);
  const content = getLatestPageText(pageId);
  const lock = acquireEditLock(pageId, userId);

  return {
    title: page.title,
    latestRevNo,
    baseRevNo: latestRevNo,
    content,
    pageType: page.pageType ?? 'doc',
    pageConfig: page.pageConfig ?? {},
    lock,
  };
}

/**
 * 读某个版本的正文；读不到（增量链被维护任务清理过等）返回 null，
 * 由调用方按「不知道服务端内容」处理，而不是直接抛「基线过期」。
 */
function tryLoadRevisionText(pageId: string, revNo: number): string | null {
  try {
    return loadRevisionText(pageId, revNo);
  } catch {
    return null;
  }
}

export type SavePageInput = {
  pageId: string;
  userId: string;
  userRole?: string;
  baseRevNo: number;
  draftContent: string;
  title?: string;
  visibility?: Visibility;
  allowAllEdit?: boolean;
  allowedUserIds?: string[];
  allowedTeams?: { teamId: string; role: SpaceAccessRole }[];
  editorUserIds?: string[];
  editorMode?: 'rich' | 'markdown' | 'block';
  pageType?: PageType;
  pageConfig?: Record<string, unknown>;
};

export type SavePageResult =
  | { code: 0; msg: string; newRevNo: number; page: ReturnType<typeof mapPage> }
  | {
      code: 409;
      msg: string;
      data: {
        mergedDraft: string;
        conflictList: import('./types.js').ConflictItem[];
      };
    };

export function savePageWithMerge(input: SavePageInput): Promise<SavePageResult> {
  return enqueueWrite(() => {
    const result = runHostPageAccessMutation<SavePageResult>({userId:input.userId},[input.pageId],() => {
    const page = assertEditable(input.pageId, input.userId, input.userRole);
    assertManagedPageMutation(input.pageId,'content');
    if (input.title != null && input.title !== page.title) assertManagedPageMutation(input.pageId,'title');
    assertLineLimit(input.draftContent);
    ensureInitialRevision(input.pageId, input.userId);
    refreshEditLock(input.pageId, input.userId);

    const latestRevNo = getLatestRevNo(input.pageId);
    if (!Number.isSafeInteger(input.baseRevNo) || input.baseRevNo < 0) {
      throw Object.assign(new Error('缺少有效的基线版本，请重新打开编辑页'), { status: 409 });
    }
    /*
     * baseRevNo = 0：基线未知（历史草稿没记基线）。此时**不能**当成「最新版直接追加」——
     * 基线与草稿内容错配会让服务端以为无需合并，于是旧草稿静默覆盖线上别人的改动。
     * 按「需人工确认」处理：用 base=线上最新 的 diff3 逐处标出草稿与线上的差异，返回 409 + 冲突草稿。
     */
    if (input.baseRevNo === 0) {
      const latestText = tryLoadRevisionText(input.pageId, latestRevNo);
      if (latestText === null) {
        throw Object.assign(
          new Error('该文档的历史版本已不可读，无法确认草稿基线；请刷新页面核对后再试'),
          { status: 409 }
        );
      }
      const normalizedLatest = normalizeMarkdownContent(latestText);
      const normalizedDraft = normalizeMarkdownContent(input.draftContent);
      if (normalizedLatest === normalizedDraft) {
        // 内容本来就一致：不产生新版本，直接返回当前版本
        return { code: 0, msg: '保存成功', newRevNo: latestRevNo, page };
      }
      const merge = threeWayMerge(latestText, input.draftContent, latestText);
      saveConflictDraft(input.pageId, input.userId, latestRevNo, merge.mergedText, merge.conflictList);
      return {
        code: 409,
        msg: '本地草稿的基线已不可知（可能是很久以前的草稿），请逐处确认差异后再提交',
        data: { mergedDraft: merge.mergedText, conflictList: merge.conflictList },
      };
    }
    if (input.pageType !== undefined && !PAGE_TYPES.includes(input.pageType)) {
      throw Object.assign(new Error('无效的页面类型'), { status: 400 });
    }
    if (input.pageConfig !== undefined && (!input.pageConfig || typeof input.pageConfig !== 'object' || Array.isArray(input.pageConfig))) {
      throw Object.assign(new Error('pageConfig 必须是对象'), { status: 400 });
    }
    const type = input.pageType ?? page.pageType ?? 'doc';
    const config = input.pageConfig === undefined ? (page.pageConfig ?? {}) : normalizePageConfig(type, input.pageConfig);
    // Structured state cannot be reconciled by the Markdown merge or Yjs.
    // 注意用 hasStructuredConfig：只有「字体」这类纯呈现配置的文档仍然走正文合并，
    // 否则选过字体的富文档/Markdown 会永远报「结构化配置无法自动合并」。
    const structured = !['doc', 'md'].includes(type) || !['doc', 'md'].includes(page.pageType ?? 'doc')
      || hasStructuredConfig(config) || hasStructuredConfig(page.pageConfig)
      || (input.pageType !== undefined && input.pageType !== page.pageType);
    if (structured && input.baseRevNo !== latestRevNo) {
      /*
       * 在线协同每 2 秒落一次盘（yjs-server 的 SAVE_DEBOUNCE_MS），会把服务端版本号
       * 一路推高，而客户端基线只在「发布成功」时才推进——单人编辑必然命中这里的
       * 「我的基线落后」。但那通常不是冲突：服务端最新正文就是我刚敲进去、
       * 被 Yjs 顺手写进版本链的那一版。
       * 所以只在「服务端正文和我这次要提交的确实不一样」时才算真冲突，
       * 否则单人编辑会永远卡在这个 409 上，刷新也没用。
       */
      const latestText = tryLoadRevisionText(input.pageId, latestRevNo);
      const serverText = latestText === null ? null : normalizeMarkdownContent(latestText);
      const draftText = normalizeMarkdownContent(input.draftContent);
      if (serverText === null || serverText !== draftText) {
        throw Object.assign(new Error('页面已有新版本，结构化配置无法自动合并；本地草稿已保留，请刷新后核对再发布'), { status: 409 });
      }
    }

    if (input.baseRevNo > latestRevNo) {
      throw Object.assign(new Error('基线版本已过期，请刷新页面获取最新文档'), { status: 409 });
    }

    let finalText = input.draftContent;

    // 共享在线文档（collab）：多端正文已由 Yjs 实时同步，发布直接以当前内容为准（最后发布者胜出），不做三路合并；
    // 普通文档（normal）：沿用三路合并，冲突时返回 409 交给用户处理。
    if (page.collabMode !== 'collab' && input.baseRevNo < latestRevNo) {
      let baseText: string;
      let theirsText: string;
      try {
        baseText = loadRevisionText(input.pageId, input.baseRevNo);
        theirsText = loadRevisionText(input.pageId, latestRevNo);
      } catch {
        throw Object.assign(new Error('基线版本已过期，请刷新页面获取最新文档'), { status: 409 });
      }

      const merge = threeWayMerge(baseText, input.draftContent, theirsText);
      if (merge.hasConflict) {
        saveConflictDraft(
          input.pageId,
          input.userId,
          latestRevNo,
          merge.mergedText,
          merge.conflictList
        );
        return {
          code: 409,
          msg: '多人并发修改，请处理冲突后重新提交',
          data: {
            mergedDraft: merge.mergedText,
            conflictList: merge.conflictList,
          },
        };
      }
      finalText = merge.mergedText;
    }

    const { newRevNo } = db.transaction(() => {
      // 结构化页面的配置与正文同版本落库，历史面板才能按版本还原配置
      const revision = appendRevision(
        input.pageId,
        input.userId,
        normalizeMarkdownContent(finalText),
        type === 'doc' || type === 'md' ? undefined : config
      );
      if (input.pageType !== undefined || input.pageConfig !== undefined) {
        db.prepare('UPDATE pages SET page_type = ?, page_config = ? WHERE id = ?')
          .run(type, JSON.stringify(config), input.pageId);
      }
      return revision;
    })();
    /*
     * 版本链已提交 → 让活跃协同房间就地收敛到这份正文。
     * 否则房间会把它的旧正文当成新版本写回版本链，静默回退刚发布的内容（线上事故根因）。
     * 只在写队列临界区内同步调用，见 room-bridge 的契约。
     */


    if (input.title !== undefined || input.visibility !== undefined || input.allowedUserIds) {
      const title = input.title ?? page.title;
      const vis = input.visibility ?? page.visibility;
      const allowed =
        vis === 'public'
          ? []
          : withCreatorAllowed(page.editorId, input.allowedUserIds ?? page.allowedUserIds);
      // 不传即不动：缺省 allowAllEdit 时保留原值
      const nextAllowAllEdit =
        input.allowAllEdit === undefined
          ? Boolean(page.allowAllEdit)
          : Boolean(input.allowAllEdit);
      db.prepare(
        'UPDATE pages SET title = ?, visibility = ?, allow_all_edit = CASE WHEN ? = ? THEN ? ELSE 0 END WHERE id = ?'
      ).run(title, vis, vis, 'public', nextAllowAllEdit ? 1 : 0, input.pageId);
      setAllowedUsers('page', input.pageId, allowed);
    }

    // 文档级用户组授权：显式传入才覆盖（保持「不传即不动」的语义）
    if (input.allowedTeams !== undefined) {
      setAllowedPageTeams(input.pageId, normalizeTeamGrants(input.allowedTeams));
    }

    if (parseEditorMode(input.editorMode)) {
      db.prepare('UPDATE pages SET editor_mode = ? WHERE id = ?').run(
        input.editorMode,
        input.pageId
      );
    }

    // 发布路径的编辑者只增不删：携带的编辑者仅做新增，绝不移除既有协同者。
    // 原因：发布者本地快照可能不含「打开编辑器后被审批加入」的协同者，覆盖式写入会误删他们。
    // 成员移除/管理走专门的 PUT /pages/:pageId/members 接口。
    recordPageEditors(input.pageId, page.editorId, input.userId);
    for (const uid of input.editorUserIds ?? []) addPageEditor(input.pageId, uid);
    // 编辑人可能新增 → 打开该文档的其他客户端重拉 meta 保持「编辑人」一致
    broadcastPageMetaChange(input.pageId);
    db.prepare('DELETE FROM page_drafts WHERE page_id = ? AND user_id = ?').run(
      input.pageId,
      input.userId
    );
    // 协同保存即正式发布：新建的未发布草稿在第一次保存后对可见性允许的用户可见
    setPublished(input.pageId, true);

    const updated = mapPage(
      db.prepare('SELECT * FROM pages WHERE id = ?').get(input.pageId) as Parameters<
        typeof mapPage
      >[0]
    );
    emitRagEvent('page', updated.id);

    // 标题/可见性随保存可能变化 → 目录实时刷新；pageConfig 变化 → 打开端实时应用（字体等）
    if (
      (input.title !== undefined || input.visibility !== undefined || input.allowedUserIds) &&
      (updated.title !== page.title || updated.visibility !== page.visibility)
    ) {
      broadcastCatalogChange(updated.spaceId, updated.parentId ?? null);
    }
    if (input.pageType !== undefined || input.pageConfig !== undefined) {
      broadcastPageMetaChange(input.pageId);
    }
    // 正文已变更：打开该文档的其他端重拉正文。meta 广播里不含正文，
    // 普通文档（不走协同通道）的阅读页只认这条，缺了它会一直渲染旧缓存。
    broadcastPageContentChange(updated.id, newRevNo, 'collab-save');

    return { code: 0, msg: '保存成功', newRevNo, page: updated };
    });
    if ('newRevNo' in result && result.newRevNo !== undefined && result.page) {
      syncRoomAfterExternalWrite(input.pageId, result.page.content, result.newRevNo, 'rest-publish');
    }
    return result;
  });
}

export function resolveConflictSave(
  pageId: string,
  userId: string,
  userRole: string | undefined,
  finalContent: string,
  meta?: {
    title?: string;
    visibility?: Visibility;
    allowedUserIds?: string[];
    allowedTeams?: { teamId: string; role: SpaceAccessRole }[];
  }
): Promise<{ code: 0; msg: string; newRevNo: number; page: ReturnType<typeof mapPage> }> {
  return enqueueWrite(() => {
    const outcome = runHostPageAccessMutation({userId},[pageId],() => {
      const authorizedPage = assertEditable(pageId, userId, userRole);
      assertManagedPageMutation(pageId,'content');
      if (meta?.title != null && meta.title !== authorizedPage.title) assertManagedPageMutation(pageId,'title');
      assertLineLimit(finalContent);
      if (hasConflictMarkers(finalContent)) {
        throw Object.assign(new Error('仍存在冲突标记，请处理完所有冲突后再提交'), { status: 400 });
      }

      const page = assertEditable(pageId, userId, userRole);
      const latestRevNo = getLatestRevNo(pageId);
      const draft = getConflictDraft(pageId, userId);
      let finalText = normalizeMarkdownContent(finalContent);

      /*
       * 原先要求 draft.baseRevNo 严格等于最新版本号：只要用户逐块处理冲突期间
       * 服务端又多了一个版本（别人保存 / 自己另一个标签页 / 在线协同落盘），
       * 就直接 409——挑了半天的成果全部作废，回去重新保存，很可能再撞一次冲突。
       *
       * 用户在冲突页看到的「对方内容」就是 draft.baseRevNo 那一版，他的处理结果
       * 已经吸收过它，所以这里拿这份结果跟服务端最新内容再做一次三路合并：
       * 没冲突就直接通过，有冲突才重新生成冲突草稿让他再确认一遍。
       */
      if (draft && draft.baseRevNo !== latestRevNo) {
        const baseText = tryLoadRevisionText(pageId, draft.baseRevNo);
        const theirsText = tryLoadRevisionText(pageId, latestRevNo);
        // 版本链读不出来（增量被清理等）就退化为「以用户处理的结果为准」，
        // 总好过把人卡在这个页面上反复重来
        if (baseText !== null && theirsText !== null) {
          const merge = threeWayMerge(baseText, finalText, theirsText);
          if (merge.hasConflict) {
            saveConflictDraft(pageId, userId, latestRevNo, merge.mergedText, merge.conflictList);
            // This replacement draft is intentional recovery state; commit it before the public 409.
            return { kind: 'new-conflict' as const };
          }
          finalText = merge.mergedText;
        }
      }
      // draft 不存在（5 分钟过期等）：用户已经逐块处理完，直接以他的结果保存
      const { newRevNo } = appendRevision(pageId, userId, finalText);
      deleteConflictDraft(pageId, userId);

      if (meta?.title !== undefined || meta?.visibility !== undefined || meta?.allowedUserIds) {
        const title = meta.title ?? page.title;
        const vis = meta.visibility ?? page.visibility;
        const allowed =
          vis === 'public'
            ? []
            : withCreatorAllowed(page.editorId, meta.allowedUserIds ?? page.allowedUserIds);
        db.prepare('UPDATE pages SET title = ?, visibility = ? WHERE id = ?').run(title, vis, pageId);
        setAllowedUsers('page', pageId, allowed);
      }

      if (meta?.allowedTeams !== undefined) {
        setAllowedPageTeams(pageId, normalizeTeamGrants(meta.allowedTeams));
      }

      recordPageEditors(pageId, page.editorId, userId);
      broadcastPageMetaChange(pageId);
      db.prepare('DELETE FROM page_drafts WHERE page_id = ? AND user_id = ?').run(pageId, userId);
      setPublished(pageId, true);

      const updated = mapPage(
        db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as Parameters<typeof mapPage>[0]
      );
      emitRagEvent('page', updated.id);
      // 冲突处理可能改标题/可见性 → 目录实时刷新
      if (meta?.title !== undefined || meta?.visibility !== undefined || meta?.allowedUserIds) {
        if (updated.title !== page.title || updated.visibility !== page.visibility) {
          broadcastCatalogChange(updated.spaceId, updated.parentId ?? null);
        }
      }
      broadcastPageContentChange(updated.id, newRevNo, 'conflict-resolved');
      return { kind: 'saved' as const, result: { code: 0 as const, msg: '冲突处理完成，保存成功', newRevNo, page: updated } };
    });
    if (outcome.kind === 'new-conflict') {
      throw Object.assign(
        new Error('处理期间文档又有新改动，已重新生成冲突，请再确认一遍后提交'),
        { status: 409 }
      );
    }
    syncRoomAfterExternalWrite(pageId, outcome.result.page.content, outcome.result.newRevNo, 'conflict-resolve');
    return outcome.result;
  });
}

export { getConflictDraft, type LockInfo };
