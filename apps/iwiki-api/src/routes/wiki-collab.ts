import { Router } from 'express';
import { db } from '../db/init.js';
import { authMiddleware } from '../middleware/auth.js';
import { ensureSpaceQuota } from '../services/space-quota.js';
import {
  getConflictDraft,
  getPageEditInfo,
  resolveConflictSave,
  savePageWithMerge,
} from '../services/collab/collab-service.js';
import type { SpaceAccessRole, Visibility } from '../types.js';

const router = Router();

function handleError(res: import('express').Response, e: unknown) {
  const err = e as Error & { status?: number };
  const status = err.status ?? 500;
  res.status(status).json({ code: status, msg: err.message || '操作失败' });
}

/** GET /api/wiki/page/:pageId — 编辑页信息 + 编辑锁 */
router.get('/:pageId', authMiddleware, (req, res) => {
  try {
    const info = getPageEditInfo(req.params.pageId, req.user!.id, req.user!.role);
    res.json({
      code: 0,
      data: {
        title: info.title,
        latestRevNo: info.latestRevNo,
        baseRevNo: info.baseRevNo,
        content: info.content,
        pageType: info.pageType,
        pageConfig: info.pageConfig,
        lock: info.lock,
      },
    });
  } catch (e) {
    handleError(res, e);
  }
});

/** POST /api/wiki/page/:pageId/save — 保存（三路合并） */
router.post('/:pageId/save', authMiddleware, async (req, res) => {
  try {
    const body = req.body as {
      baseRevNo?: number;
      draftContent?: string;
      title?: string;
      visibility?: Visibility;
      allowAllEdit?: boolean;
      allowedUserIds?: string[];
      allowedTeams?: { teamId: string; role: SpaceAccessRole }[];
      editorUserIds?: string[];
      editorMode?: 'rich' | 'markdown' | 'block';
      pageType?: import('../types.js').PageType;
      pageConfig?: Record<string, unknown>;
    };

    /*
     * baseRevNo = 0 是「基线未知」哨兵（草稿没记基线等）：放行并交给 savePageWithMerge
     * 走「需人工确认」的冲突流程，绝不能当成最新版直接追加——那会静默覆盖别人的改动。
     */
    if (
      !Number.isSafeInteger(body.baseRevNo) ||
      (body.baseRevNo ?? -1) < 0 ||
      typeof body.draftContent !== 'string'
    ) {
      res.status(400).json({ code: 400, msg: '缺少 baseRevNo 或 draftContent' });
      return;
    }

    // 空间配额：按「本次提交正文 vs 当前正文」的增量估算（三路合并结果可能略有出入）
    const currentRow = db
      .prepare('SELECT space_id, content FROM pages WHERE id = ?')
      .get(req.params.pageId) as { space_id: string; content: string } | undefined;
    if (currentRow) {
      const sizeDelta = Math.max(
        0,
        Buffer.byteLength(body.draftContent, 'utf8') -
          Buffer.byteLength(currentRow.content, 'utf8')
      );
      if (!ensureSpaceQuota(res, currentRow.space_id, { bytes: sizeDelta })) return;
    }

    const result = await savePageWithMerge({
      pageId: req.params.pageId,
      userId: req.user!.id,
      userRole: req.user!.role,
      baseRevNo: body.baseRevNo!,
      draftContent: body.draftContent,
      title: body.title,
      visibility: body.visibility,
      allowAllEdit: body.allowAllEdit,
      allowedUserIds: body.allowedUserIds,
      allowedTeams: body.allowedTeams,
      editorUserIds: body.editorUserIds,
      editorMode: body.editorMode,
      pageType: body.pageType,
      pageConfig: body.pageConfig,
    });

    if (result.code === 409) {
      res.status(409).json(result);
      return;
    }

    res.json({
      code: 0,
      msg: result.msg,
      newRevNo: result.newRevNo,
      page: result.page,
    });
  } catch (e) {
    handleError(res, e);
  }
});

/** POST /api/wiki/page/:pageId/resolve-conflict */
router.post('/:pageId/resolve-conflict', authMiddleware, async (req, res) => {
  try {
    const body = req.body as {
      finalContent?: string;
      title?: string;
      visibility?: Visibility;
      allowedUserIds?: string[];
      allowedTeams?: { teamId: string; role: SpaceAccessRole }[];
    };
    if (typeof body.finalContent !== 'string') {
      res.status(400).json({ code: 400, msg: '缺少 finalContent' });
      return;
    }

    // 空间配额：解决冲突同样会写入正文，按增量字节校验
    const conflictRow = db
      .prepare('SELECT space_id, content FROM pages WHERE id = ?')
      .get(req.params.pageId) as { space_id: string; content: string } | undefined;
    if (conflictRow) {
      const sizeDelta = Math.max(
        0,
        Buffer.byteLength(body.finalContent, 'utf8') - Buffer.byteLength(conflictRow.content, 'utf8')
      );
      if (!ensureSpaceQuota(res, conflictRow.space_id, { bytes: sizeDelta })) return;
    }

    const result = await resolveConflictSave(
      req.params.pageId,
      req.user!.id,
      req.user!.role,
      body.finalContent,
      {
        title: body.title,
        visibility: body.visibility,
        allowedUserIds: body.allowedUserIds,
        allowedTeams: body.allowedTeams,
      }
    );

    res.json({
      code: 0,
      msg: result.msg,
      newRevNo: result.newRevNo,
      page: result.page,
    });
  } catch (e) {
    handleError(res, e);
  }
});

/** GET /api/wiki/page/:pageId/draft — 恢复未处理冲突草稿 */
router.get('/:pageId/draft', authMiddleware, (req, res) => {
  try {
    const draft = getConflictDraft(req.params.pageId, req.user!.id);
    if (!draft) {
      res.json({ code: 0, data: null });
      return;
    }
    res.json({
      code: 0,
      data: {
        baseRevNo: draft.baseRevNo,
        mergedDraft: draft.mergedDraft,
        conflictList: draft.conflictList,
        expireTs: draft.expireTs,
      },
    });
  } catch (e) {
    handleError(res, e);
  }
});

export default router;
