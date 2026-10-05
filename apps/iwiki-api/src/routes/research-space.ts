import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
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

const router = Router();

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
router.put('/professors/:professorId/document', authMiddleware, (req, res) => {
  try {
    requireResearchAdmin(req.user!.id);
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

router.post('/professors/:professorId/document:get-or-create', authMiddleware, (req, res) => {
  try {
    requireResearchAdmin(req.user!.id);
    const result = getOrCreateProfessorDocument(req.params.professorId, req.user!.id);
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
