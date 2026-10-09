import { db } from '../db/init.js';
import { getResearchDocumentConfig } from '../services/research-space/config.js';
import { canCreateInSpace, canViewPage, getGrantedPageIds, getSpaceRow, mapPage, mapSpace } from '../services/permission.js';
import express, { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { requireProfessorManager as requireProfessorManagerMiddleware } from '../middleware/research-space.js';
import {
  addResearchSpaceAdmin,
  bindProfessorDocument,
  getOrCreateProfessorDocument,
  getProfessorDocument,
  isResearchSpaceAdmin,
  listResearchSpaceAdmins,
  removeResearchSpaceAdmin,
  unbindProfessorDocument,
} from '../services/research-space/universal-document-adapter.js';
import {
  ResearchSpaceError,
  toResearchApiError,
  validationError,
} from '../services/research-space/errors.js';
import { professorsRouter } from './research-space/professors.js';
import { directionsRouter } from './research-space/directions.js';
import { adminMeetingsRouter, groupsRouter, meetingsRouter } from './research-space/meetings.js';
import { knowledgeRefsRouter } from './research-space/knowledge-refs.js';
import { researchSyncAdminRouter } from './research-space/sync.js';
import researchSpaceProjectsRouter from './research-space-projects.js';
import { csvToEnvelope, getImportRun, importEnvelope } from '../services/research-space/imports.js';
import { initializeProfessorManualBody } from '../services/research-space/professor-manual-body.js';
import { getShowcaseDocument } from '../services/research-space/showcase.js';

const router = Router();
router.get('/configuration', authMiddleware, (_req, res) => {
  const config = getResearchDocumentConfig();
  const missing = [
    !config.professorSpaceId && 'RESEARCH_PROFESSOR_SPACE_ID',
    !config.syncActorUserId && 'RESEARCH_SYNC_ACTOR_USER_ID',
  ].filter(Boolean);
  if (missing.length) { res.json({state:'unconfigured',missing}); return; }
  const row = getSpaceRow(config.professorSpaceId!);
  const actor = db.prepare('SELECT 1 FROM users WHERE id=?').get(config.syncActorUserId);
  const ready = row && !row.is_personal && row.visibility === 'public' && actor &&
    canCreateInSpace(mapSpace(row),config.syncActorUserId!);
  res.json({state:ready?'ready':'unavailable',missing:[]});
});


router.get('/showcase/pages/:pageId', authMiddleware, (req, res) => {
  try {
    const config = getResearchDocumentConfig();
    if (!config.professorSpaceId) {
      throw new ResearchSpaceError('DOCUMENT_PERMISSION_SYNC_FAILED','缺少 RESEARCH_PROFESSOR_SPACE_ID 配置');
    }
    const pageRow = db.prepare('SELECT * FROM pages WHERE id=? AND space_id=? AND deleted_at IS NULL')
      .get(req.params.pageId,config.professorSpaceId) as Parameters<typeof mapPage>[0] | undefined;
    const spaceRow = pageRow && getSpaceRow(pageRow.space_id);
    if (!pageRow || !spaceRow || !canViewPage(mapPage(pageRow),mapSpace(spaceRow),req.user!.id,getGrantedPageIds(req.user!.id))) {
      res.status(404).json({error:'该文档没有科研空间增强视图',code:'SHOWCASE_NOT_FOUND'}); return;
    }
    const document = getShowcaseDocument(req.params.pageId);
    if (!document) {
      res.status(404).json({ error: '该文档没有科研空间增强视图', code: 'SHOWCASE_NOT_FOUND' });
      return;
    }
    res.json(document);
  } catch (error) {
    sendError(res, error);
  }
});

function sendError(res: import('express').Response, error: unknown): void {
  if (error instanceof ResearchSpaceError) {
    res.status(error.status).json(toResearchApiError(error));
    return;
  }
  console.error('[research-space]', error);
  const internal = new ResearchSpaceError('INTERNAL_ERROR', '科研空间服务暂时不可用');
  res.status(internal.status).json(toResearchApiError(internal));
}

function requireResearchAdmin(userId: string): void {
  if (!isResearchSpaceAdmin(userId)) {
    throw new ResearchSpaceError('FORBIDDEN', '需要科研空间管理员权限');
  }
}

router.get('/professors/:professorId/document', authMiddleware, (req, res) => {
  try {
    res.json(getProfessorDocument(req.params.professorId, req.user!.id));
  } catch (error) {
    sendError(res, error);
  }
});

/** Bind an existing universal Page; the binding persists pageId only, never a URL. */
router.put('/professors/:professorId/document', authMiddleware, requireProfessorManagerMiddleware, (req, res) => {
  try {
    const documentId = typeof req.body?.documentId === 'string'
      ? req.body.documentId.trim()
      : '';
    if (!documentId) throw validationError('documentId 不能为空');
    res.json(bindProfessorDocument(req.params.professorId, documentId, req.user!.id));
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/professors/:professorId/document', authMiddleware, (req, res) => {
  try {
    requireResearchAdmin(req.user!.id);
    unbindProfessorDocument(req.params.professorId, req.user!.id);
    res.status(204).end();
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/professors/:professorId/document:get-or-create', authMiddleware, requireProfessorManagerMiddleware, (req, res) => {
  try {
    const result = getOrCreateProfessorDocument(req.params.professorId, req.user!.id);
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
});

/**
 * C16 admin-only, initialize-only seeding of a professor document's manual
 * body. Fails closed when any human content already exists outside the two
 * C14 managed sections; never writes managed content itself.
 */
router.post('/professors/:professorId/document/initialize-manual-body', express.json({ limit: '1mb' }), authMiddleware, async (req, res) => {
  try {
    requireResearchAdmin(req.user!.id);
    const markdown = (req.body && typeof req.body === 'object' && !Array.isArray(req.body))
      ? (req.body as Record<string, unknown>).markdown
      : undefined;
    const result = await initializeProfessorManualBody(req.params.professorId, markdown, req.user!.id);
    res.status(200).json(result);
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/admins', authMiddleware, (req, res) => {
  try {
    requireResearchAdmin(req.user!.id);
    res.json({ admins: listResearchSpaceAdmins() });
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/admins/:userId', authMiddleware, (req, res) => {
  try {
    requireResearchAdmin(req.user!.id);
    addResearchSpaceAdmin(req.params.userId, req.user!.id);
    res.status(204).end();
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/admins/:userId', authMiddleware, (req, res) => {
  try {
    requireResearchAdmin(req.user!.id);
    removeResearchSpaceAdmin(req.params.userId, req.user!.id);
    res.status(204).end();
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/admin/imports', express.text({ type: 'text/csv', limit: '2mb' }), authMiddleware, (req, res) => {
  try {
    requireResearchAdmin(req.user!.id);
    const dryRun = req.query.dryRun === undefined || req.query.dryRun === 'true';
    if (req.query.dryRun !== undefined && req.query.dryRun !== 'true' && req.query.dryRun !== 'false') {
      throw validationError('dryRun 必须为 true 或 false');
    }
    let envelope: unknown = req.body;
    if (req.is('text/csv')) {
      const sourceSystem = req.get('x-research-source-system') ?? req.query.sourceSystem;
      if (typeof sourceSystem !== 'string' || !sourceSystem.trim()) throw validationError('CSV 导入必须提供 X-Research-Source-System');
      envelope = csvToEnvelope(String(req.body ?? ''), sourceSystem);
    }
    const result = importEnvelope(envelope, req.user!.id, dryRun);
    res.status(result.status === 'failed' ? 422 : 200).json(result.status === 'failed'
      ? { ...result, error: '导入校验失败', code: 'IMPORT_INVALID' }
      : result);
  } catch (error) { sendError(res, error); }
});

router.get('/admin/imports/:runId', authMiddleware, (req, res) => {
  try { requireResearchAdmin(req.user!.id); res.json(getImportRun(req.params.runId)); }
  catch (error) { sendError(res, error); }
});

// Mount module routers after document/admin routes so the adapter remains the
// sole owner of professor-document ACL and response semantics.
router.use('/professors', professorsRouter);
router.use('/directions', directionsRouter);
router.use('/groups', groupsRouter);
router.use('/meetings', meetingsRouter);
router.use('/admin/meetings', adminMeetingsRouter);
router.use('/admin', researchSyncAdminRouter);
router.use('/knowledge-refs', knowledgeRefsRouter);
router.use('/', researchSpaceProjectsRouter);

export default router;
