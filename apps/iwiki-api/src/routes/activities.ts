import { Router, type RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { DEFAULT_ORG_ID } from '../constants/organization.js';
import type { ActivityProcessor } from '../services/activities/processor.js';
import {
  addComment,
  getActivity,
  getSeries,
  listActivities,
  listComments,
  listFavorites,
  listSeries,
  setFavorite,
  setReminder,
} from '../services/activities/service.js';
import type { ActivityTargetType } from '../services/activities/contracts.js';
import { listActivityEditHistory, updateActivity } from '../services/activities/editor.js';

function page(req: { query: Record<string, unknown> }) {
  return { offset: Math.max(0, Number(req.query.offset) || 0), limit: Math.min(50, Math.max(1, Number(req.query.limit) || 20)) };
}

function targetType(value: unknown): ActivityTargetType | null {
  return value === 'activity' || value === 'series' ? value : null;
}

export function createActivitiesRouter(options: {
  db: Database.Database;
  authMiddleware: RequestHandler;
  isAdmin: (userId: string) => boolean;
  processor: ActivityProcessor;
}): Router {
  const { db, processor } = options;
  const router = Router();
  router.use(options.authMiddleware);
  const org = (req: { organizationId?: string }) => req.organizationId ?? DEFAULT_ORG_ID;
  const handle = (handler: (req: Parameters<RequestHandler>[0], res: Parameters<RequestHandler>[1]) => void): RequestHandler => (req, res) => {
    try { handler(req, res); } catch (error) {
      const status = typeof error === 'object' && error && 'status' in error ? Number(error.status) : 500;
      res.status(status).json({ error: error instanceof Error ? error.message : '操作失败' });
    }
  };

  router.get('/', handle((req, res) => {
    res.json(listActivities(db, { organizationId: org(req), userId: req.user!.id, q: String(req.query.q ?? ''), state: String(req.query.state ?? 'all'), ...page(req) }));
  }));
  router.get('/series', handle((req, res) => {
    res.json(listSeries(db, { organizationId: org(req), userId: req.user!.id, q: String(req.query.q ?? ''), ...page(req) }));
  }));
  router.get('/favorites', handle((req, res) => {
    res.json(listFavorites(db, org(req), req.user!.id, String(req.query.q ?? '')));
  }));
  router.get('/series/:id', handle((req, res) => {
    const item = getSeries(db, org(req), req.user!.id, req.params.id);
    if (!item) { res.status(404).json({ error: '合集不存在' }); return; }
    res.json(item);
  }));
  router.get('/:id', handle((req, res) => {
    const item = getActivity(db, org(req), req.user!.id, req.params.id);
    if (!item) { res.status(404).json({ error: '活动不存在' }); return; }
    res.json(item);
  }));
  router.put('/:type/:id/favorite', handle((req, res) => {
    const type = targetType(req.params.type);
    if (!type) { res.status(400).json({ error: '收藏类型无效' }); return; }
    res.json(setFavorite(db, { organizationId: org(req), userId: req.user!.id, targetType: type, targetId: req.params.id, favorite: req.body?.favorite !== false }));
  }));
  router.get('/:type/:id/comments', handle((req, res) => {
    const type = targetType(req.params.type);
    if (!type) { res.status(400).json({ error: '评论类型无效' }); return; }
    res.json({ items: listComments(db, org(req), type, req.params.id) });
  }));
  router.post('/:type/:id/comments', handle((req, res) => {
    const type = targetType(req.params.type);
    if (!type) { res.status(400).json({ error: '评论类型无效' }); return; }
    const comment = addComment(db, { organizationId: org(req), userId: req.user!.id, targetType: type, targetId: req.params.id, parentId: typeof req.body?.parentId === 'string' ? req.body.parentId : null, content: String(req.body?.content ?? '') });
    res.status(201).json(comment);
  }));
  router.put('/:id/reminder', handle((req, res) => {
    res.json(setReminder(db, org(req), req.user!.id, req.params.id, req.body?.subscribed !== false));
  }));

  router.patch('/admin/activities/:id', handle((req, res) => {
    if (!options.isAdmin(req.user!.id)) { res.status(403).json({ error: '仅平台管理员可以编辑活动' }); return; }
    res.json(updateActivity(db, { organizationId: org(req), editorId: req.user!.id, activityId: req.params.id, input: req.body }));
  }));
  router.get('/admin/activities/:id/history', handle((req, res) => {
    if (!options.isAdmin(req.user!.id)) { res.status(403).json({ error: '仅平台管理员可以查看修改历史' }); return; }
    res.json({ items: listActivityEditHistory(db, org(req), req.params.id) });
  }));

  router.get('/admin/messages', handle((req, res) => {
    if (!options.isAdmin(req.user!.id)) { res.status(403).json({ error: '仅平台管理员可以查看处理记录' }); return; }
    const items = db.prepare(`SELECT m.message_id,m.sender_nick,m.text_content,m.received_at,p.status,p.activity_id,p.error,p.updated_at
      FROM dingtalk_robot_messages m LEFT JOIN activity_processing p ON p.message_id=m.message_id
      ORDER BY m.received_at DESC LIMIT 100`).all().map((row) => {
      const item = row as { message_id: string; sender_nick: string; text_content: string; received_at: string; status: string | null; activity_id: string | null; error: string; updated_at: string | null };
      return { messageId: item.message_id, senderNick: item.sender_nick, text: item.text_content, receivedAt: item.received_at, status: item.status ?? 'pending', activityId: item.activity_id, error: item.error, updatedAt: item.updated_at };
    });
    res.json({ items });
  }));
  router.post('/admin/messages/:id/retry', handle((req, res) => {
    if (!options.isAdmin(req.user!.id)) { res.status(403).json({ error: '仅平台管理员可以重试' }); return; }
    if (!processor.retry(req.params.id)) { res.status(404).json({ error: '消息不存在' }); return; }
    res.status(202).json({ ok: true });
  }));
  return router;
}
