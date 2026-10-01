import { Router } from 'express';
import { db } from '../db/init.js';
import { ACTIVITY_TYPES, DEPARTMENTS } from '../db/heritage.js';
import { authMiddleware } from '../middleware/auth.js';

const router = Router();

router.get('/categories', (_req, res) => {
  const methodTypes = db
    .prepare('SELECT id, name, sort_order FROM heritage_method_types ORDER BY sort_order ASC, id ASC')
    .all();
  res.json({
    activityTypes: ACTIVITY_TYPES,
    departments: DEPARTMENTS,
    methodTypes
  });
});

router.get('/method-types', (_req, res) => {
  const rows = db
    .prepare('SELECT id, name FROM heritage_method_types ORDER BY sort_order ASC, id ASC')
    .all();
  res.json(rows);
});

router.post('/method-types', authMiddleware, (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: '缺少类型名称' });
  const existing = db.prepare('SELECT id FROM heritage_method_types WHERE name = ?').get(name);
  if (existing) return res.status(409).json({ error: '类型名称已存在' });
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM heritage_method_types').get() as { m: number };
  const now = Date.now();
  const info = db
    .prepare('INSERT INTO heritage_method_types (name, sort_order, created_at) VALUES (?, ?, ?)')
    .run(name, maxOrder.m + 1, now);
  res.json({ id: info.lastInsertRowid, name });
});

router.get('/plans', (req, res) => {
  const { activity_type, department } = req.query as { activity_type?: string; department?: string };
  let sql = 'SELECT * FROM heritage_plans WHERE 1=1';
  const params: any[] = [];
  if (activity_type) { sql += ' AND activity_type = ?'; params.push(activity_type); }
  if (department) { sql += ' AND department = ?'; params.push(department); }
  sql += ' ORDER BY created_at DESC';
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.post('/plans', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const { title, activity_type, department, file_url, file_name, file_ext, file_size, cover_url, archive_url, archive_name } = req.body;
  if (!title || !activity_type || !department || !file_url || !file_name || !file_ext) {
    return res.status(400).json({ error: '缺少必填字段' });
  }
  const now = Date.now();
  const info = db
    .prepare(
      `INSERT INTO heritage_plans (title, activity_type, department, file_url, file_name, file_ext, file_size, cover_url, archive_url, archive_name, uploader_id, uploader_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(title, activity_type, department, file_url, file_name, file_ext, file_size || 0, cover_url || null, archive_url || null, archive_name || null, user.id, user.name, now);
  res.json({ id: info.lastInsertRowid });
});

router.get('/methods', (req, res) => {
  const { type_id } = req.query as { type_id?: string };
  let sql = `SELECT m.* FROM heritage_methods m WHERE 1=1`;
  const params: any[] = [];
  if (type_id) { sql += ' AND m.type_id = ?'; params.push(Number(type_id)); }
  sql += ' ORDER BY m.created_at DESC';
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.post('/methods', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const { title, type_id, file_url, file_name, file_ext, file_size, cover_url, archive_url, archive_name } = req.body;
  if (!title || !type_id || !file_url || !file_name || !file_ext) {
    return res.status(400).json({ error: '缺少必填字段' });
  }
  const now = Date.now();
  const info = db
    .prepare(
      `INSERT INTO heritage_methods (title, type_id, file_url, file_name, file_ext, file_size, cover_url, archive_url, archive_name, uploader_id, uploader_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(title, Number(type_id), file_url, file_name, file_ext, file_size || 0, cover_url || null, archive_url || null, archive_name || null, user.id, user.name, now);
  res.json({ id: info.lastInsertRowid });
});

router.get('/events', (req, res) => {
  const { activity_type, department } = req.query as { activity_type?: string; department?: string };
  let sql = 'SELECT * FROM heritage_events WHERE 1=1';
  const params: any[] = [];
  if (activity_type) { sql += ' AND activity_type = ?'; params.push(activity_type); }
  if (department) { sql += ' AND department = ?'; params.push(department); }
  sql += ' ORDER BY created_at DESC';
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

router.post('/events', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const { name, activity_type = '', department = '' } = req.body;
  if (!name) return res.status(400).json({ error: '活动名称必填' });
  const now = Date.now();
  const info = db
    .prepare('INSERT INTO heritage_events (name, activity_type, department, created_at) VALUES (?, ?, ?, ?)')
    .run(name, activity_type, department, now);
  res.json({ id: info.lastInsertRowid, name });
});

router.put('/events/:id/archive', authMiddleware, (req, res) => {
  const id = Number(req.params.id);
  const { archive_url } = req.body;
  db.prepare('UPDATE heritage_events SET archive_url = ? WHERE id = ?').run(archive_url || null, id);
  res.json({ ok: true });
});

router.get('/media', (req, res) => {
  const { event_id } = req.query as { event_id?: string };
  if (!event_id) return res.json([]);
  const rows = db
    .prepare('SELECT * FROM heritage_media WHERE event_id = ? ORDER BY created_at DESC')
    .all(Number(event_id));
  res.json(rows);
});

router.post('/media', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const { event_id, name, file_url, file_ext, file_size, cover_url, is_video } = req.body;
  if (!event_id || !file_url || !name) {
    return res.status(400).json({ error: '缺少必填字段' });
  }
  const now = Date.now();
  const media_type = Number(is_video) === 1 ? 'video' : 'image';
  const info = db
    .prepare(
      `INSERT INTO heritage_media (event_id, media_type, file_url, file_name, file_ext, file_size, thumbnail_url, archive_url, archive_name, uploader_id, uploader_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`
    )
    .run(Number(event_id), media_type, file_url, name, file_ext || '', file_size || 0, cover_url || null, user.id, user.name, now);
  res.json({ id: info.lastInsertRowid });
});

router.get('/notes', (_req, res) => {
  const rows = db
    .prepare('SELECT * FROM heritage_notes ORDER BY updated_at DESC')
    .all();
  res.json(rows);
});

router.post('/notes', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const { title, content } = req.body;
  if (!title || !content) return res.status(400).json({ error: '标题和正文必填' });
  const now = Date.now();
  const info = db
    .prepare('INSERT INTO heritage_notes (title, content, author_id, author_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(title, content, user.id, user.name, now, now);
  res.json({ id: info.lastInsertRowid });
});

router.put('/notes/:id', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM heritage_notes WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '帖子不存在' });
  if (existing.author_id !== user.id) return res.status(403).json({ error: '仅作者可编辑' });
  const { title, content } = req.body;
  if (!title || !content) return res.status(400).json({ error: '标题和正文必填' });
  const now = Date.now();
  db.prepare('UPDATE heritage_notes SET title = ?, content = ?, updated_at = ? WHERE id = ?')
    .run(title, content, now, id);
  res.json({ ok: true });
});

router.delete('/notes/:id', authMiddleware, (req, res) => {
  const user = (req as any).user;
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM heritage_notes WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '帖子不存在' });
  if (existing.author_id !== user.id && !user.is_admin) {
    return res.status(403).json({ error: '仅作者或管理员可删除' });
  }
  db.prepare('DELETE FROM heritage_notes WHERE id = ?').run(id);
  res.json({ ok: true });
});

export default router;