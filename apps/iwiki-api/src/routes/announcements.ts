import { Router, type RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import {
  createAnnouncement,
  initAnnouncementSchema,
  listActiveAnnouncements,
  listAllAnnouncements,
  updateAnnouncement,
} from '../services/announcements.js';

export function createAnnouncementsRouter(options: {
  db: Database.Database;
  authMiddleware: RequestHandler;
  isAdmin: (userId: string) => boolean;
}): Router {
  const { db } = options;
  initAnnouncementSchema(db);
  const router = Router();
  router.use(options.authMiddleware);
  const handle = (handler: (req: Parameters<RequestHandler>[0], res: Parameters<RequestHandler>[1]) => void): RequestHandler => (req, res) => {
    try { handler(req, res); } catch (error) {
      const status = typeof error === 'object' && error && 'status' in error ? Number(error.status) : 500;
      res.status(status).json({ error: error instanceof Error ? error.message : '操作失败' });
    }
  };
  const admin: RequestHandler = (req, res, next) => {
    if (!options.isAdmin(req.user!.id)) { res.status(403).json({ error: '仅平台管理员可以管理开屏公告' }); return; }
    next();
  };

  router.get('/active', handle((_req, res) => {
    res.json({ items: listActiveAnnouncements(db) });
  }));
  router.get('/admin', admin, handle((_req, res) => {
    res.json({ items: listAllAnnouncements(db) });
  }));
  router.post('/admin', admin, handle((req, res) => {
    res.status(201).json(createAnnouncement(db, req.user!.id, req.body));
  }));
  router.patch('/admin/:id', admin, handle((req, res) => {
    res.json(updateAnnouncement(db, req.params.id, req.body));
  }));
  return router;
}
