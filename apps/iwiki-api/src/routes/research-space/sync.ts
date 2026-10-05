import { Router } from 'express';
import { authMiddleware } from '../../middleware/auth.js';
import { ResearchSpaceError } from '../../services/research-space/errors.js';
import {
  listResearchSyncLogs,
  notifyResearchDocumentSyncWorker,
  retryResearchSyncEvent,
  type SyncLogDto,
} from '../../services/research-space/managed-section-sync.js';
import { isResearchSpaceAdmin } from '../../services/research-space/universal-document-adapter.js';
import { sendResearchError } from './http.js';

export const researchSyncAdminRouter = Router();
researchSyncAdminRouter.use(authMiddleware);

function requireResearchAdmin(userId: string): void {
  if (!isResearchSpaceAdmin(userId)) {
    throw new ResearchSpaceError('FORBIDDEN', '需要科研空间管理员权限');
  }
}

function one(value: unknown): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

function positiveInt(value: unknown, fallback: number, max: number): number {
  const raw = one(value);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new ResearchSpaceError('VALIDATION_ERROR', `分页参数必须在 1～${max} 之间`);
  }
  return parsed;
}

researchSyncAdminRouter.get('/sync-logs', (req, res) => {
  try {
    requireResearchAdmin(req.user!.id);
    const result = one(req.query.result);
    const allowed: SyncLogDto['result'][] = ['pending', 'succeeded', 'failed', 'skipped'];
    if (result && !allowed.includes(result as SyncLogDto['result'])) {
      throw new ResearchSpaceError('VALIDATION_ERROR', '无效的同步结果筛选');
    }
    res.json(listResearchSyncLogs({
      professorId: one(req.query.professorId),
      sourceType: one(req.query.sourceType),
      result: result as SyncLogDto['result'] | undefined,
      page: positiveInt(req.query.page, 1, 1_000_000),
      pageSize: positiveInt(req.query.pageSize, 20, 100),
    }));
  } catch (error) {
    sendResearchError(error, req, res);
  }
});

researchSyncAdminRouter.post('/sync-events/:eventId/retry', (req, res) => {
  try {
    requireResearchAdmin(req.user!.id);
    retryResearchSyncEvent(req.params.eventId);
    notifyResearchDocumentSyncWorker();
    res.status(202).json({ eventId: req.params.eventId, status: 'pending' });
  } catch (error) {
    sendResearchError(error, req, res);
  }
});
