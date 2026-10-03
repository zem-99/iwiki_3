import { Router } from 'express';
import { db } from '../db/init.js';
import { authMiddleware } from '../middleware/auth.js';
import { randomUUID } from 'crypto';

const router = Router();

function asyncHandler(fn: (req: any, res: any, next: any) => Promise<any> | any) {
  return (req: any, res: any, next: any) => {
    Promise.resolve(fn(req, res, next)).catch((err) => {
      console.error('[heritage] API error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : '服务器内部错误（可能是传承库数据表未创建，请重启后端）',
      });
    });
  };
}

router.get('/plans', asyncHandler((_req, res) => {
  const rows = db
    .prepare(
      `SELECT p.*, u.username as author_name
       FROM heritage_plans p
       LEFT JOIN users u ON p.author_id = u.id
       ORDER BY p.updated_at DESC`
    )
    .all() as any[];
  res.json({ items: rows });
}));

router.get('/plans/by-activity/:activityType', asyncHandler((req, res) => {
  const rows = db
    .prepare(
      `SELECT p.*, u.username as author_name
       FROM heritage_plans p
       LEFT JOIN users u ON p.author_id = u.id
       WHERE p.activity_type = ?
       ORDER BY p.updated_at DESC`
    )
    .all(req.params.activityType) as any[];
  res.json({ items: rows });
}));

router.get('/plans/by-dept/:dept', asyncHandler((req, res) => {
  const rows = db
    .prepare(
      `SELECT p.*, u.username as author_name
       FROM heritage_plans p
       LEFT JOIN users u ON p.author_id = u.id
       WHERE p.host_dept = ?
       ORDER BY p.updated_at DESC`
    )
    .all(req.params.dept) as any[];
  res.json({ items: rows });
}));

router.get('/plans/:id', asyncHandler((req, res) => {
  const row = db
    .prepare(
      `SELECT p.*, u.username as author_name
       FROM heritage_plans p
       LEFT JOIN users u ON p.author_id = u.id
       WHERE p.id = ?`
    )
    .get(req.params.id) as any;
  if (!row) {
    res.status(404).json({ error: '不存在' });
    return;
  }
  res.json({ item: row });
}));

router.post('/plans', authMiddleware, asyncHandler((req, res) => {
  const { title, activity_type, host_dept, file_id, package_id } = req.body;
  if (!title || !activity_type || !host_dept || !file_id) {
    res.status(400).json({ error: '缺少必填字段' });
    return;
  }
  const id = `plan-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO heritage_plans (id, title, activity_type, host_dept, file_id, package_id, author_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, title, activity_type, host_dept, file_id, package_id || null, req.user!.id, now, now);
  const row = db.prepare('SELECT * FROM heritage_plans WHERE id = ?').get(id);
  res.status(201).json({ item: row });
}));

router.delete('/plans/:id', authMiddleware, asyncHandler((req, res) => {
  const plan = db.prepare('SELECT * FROM heritage_plans WHERE id = ?').get(req.params.id) as any;
  if (!plan) {
    res.status(404).json({ error: '不存在' });
    return;
  }
  if (plan.author_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: '无权限' });
    return;
  }
  db.prepare('DELETE FROM heritage_plans WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
}));

router.get('/methods/types', asyncHandler((_req, res) => {
  const rows = db
    .prepare('SELECT * FROM heritage_method_types ORDER BY sort_order ASC, created_at ASC')
    .all() as any[];
  res.json({ items: rows });
}));

router.post('/methods/types', authMiddleware, asyncHandler((req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) {
    res.status(400).json({ error: '请填写类型名称' });
    return;
  }
  const id = `mt-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO heritage_method_types (id, name, sort_order, created_at)
     VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM heritage_method_types), ?)`
  ).run(id, name.trim(), now);
  const row = db.prepare('SELECT * FROM heritage_method_types WHERE id = ?').get(id);
  res.status(201).json({ item: row });
}));

router.delete('/methods/types/:id', authMiddleware, asyncHandler((req, res) => {
  const type = db.prepare('SELECT * FROM heritage_method_types WHERE id = ?').get(req.params.id) as any;
  if (!type) {
    res.status(404).json({ error: '不存在' });
    return;
  }
  const methodCount = (db.prepare('SELECT COUNT(*) as c FROM heritage_methods WHERE type_id = ?').get(req.params.id) as any).c;
  if (methodCount > 0) {
    db.prepare('DELETE FROM heritage_methods WHERE type_id = ?').run(req.params.id);
  }
  db.prepare('DELETE FROM heritage_method_types WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
}));

router.get('/methods', asyncHandler((_req, res) => {
  const rows = db
    .prepare(
      `SELECT m.*, u.username as author_name
       FROM heritage_methods m
       LEFT JOIN users u ON m.author_id = u.id
       ORDER BY m.updated_at DESC`
    )
    .all() as any[];
  res.json({ items: rows });
}));

router.get('/methods/by-type/:typeId', asyncHandler((req, res) => {
  const rows = db
    .prepare(
      `SELECT m.*, u.username as author_name
       FROM heritage_methods m
       LEFT JOIN users u ON m.author_id = u.id
       WHERE m.type_id = ?
       ORDER BY m.updated_at DESC`
    )
    .all(req.params.typeId) as any[];
  res.json({ items: rows });
}));

router.post('/methods', authMiddleware, asyncHandler((req, res) => {
  const { title, type_id, file_id, package_id } = req.body;
  if (!title || !type_id || !file_id) {
    res.status(400).json({ error: '缺少必填字段' });
    return;
  }
  const id = `m-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO heritage_methods (id, title, type_id, file_id, package_id, author_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, title, type_id, file_id, package_id || null, req.user!.id, now, now);
  const row = db.prepare('SELECT * FROM heritage_methods WHERE id = ?').get(id);
  res.status(201).json({ item: row });
}));

router.delete('/methods/:id', authMiddleware, asyncHandler((req, res) => {
  const m = db.prepare('SELECT * FROM heritage_methods WHERE id = ?').get(req.params.id) as any;
  if (!m) {
    res.status(404).json({ error: '不存在' });
    return;
  }
  if (m.author_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: '无权限' });
    return;
  }
  db.prepare('DELETE FROM heritage_methods WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
}));

router.get('/notes', asyncHandler((_req, res) => {
  const rows = db
    .prepare(
      `SELECT n.*, u.username as author_name
       FROM heritage_notes n
       LEFT JOIN users u ON n.author_id = u.id
       ORDER BY n.created_at DESC`
    )
    .all() as any[];
  res.json({ items: rows });
}));

router.get('/notes/:id', asyncHandler((req, res) => {
  const row = db
    .prepare(
      `SELECT n.*, u.username as author_name
       FROM heritage_notes n
       LEFT JOIN users u ON n.author_id = u.id
       WHERE n.id = ?`
    )
    .get(req.params.id) as any;
  if (!row) {
    res.status(404).json({ error: '不存在' });
    return;
  }
  res.json({ item: row });
}));

router.post('/notes', authMiddleware, asyncHandler((req, res) => {
  const { title, content } = req.body;
  if (!title || !title.trim()) {
    res.status(400).json({ error: '请填写标题' });
    return;
  }
  const id = `n-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO heritage_notes (id, title, content, author_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, title.trim(), content || '', req.user!.id, now, now);
  const row = db
    .prepare(
      `SELECT n.*, u.username as author_name
       FROM heritage_notes n
       LEFT JOIN users u ON n.author_id = u.id
       WHERE n.id = ?`
    )
    .get(id);
  res.status(201).json({ item: row });
}));

router.put('/notes/:id', authMiddleware, asyncHandler((req, res) => {
  const note = db.prepare('SELECT * FROM heritage_notes WHERE id = ?').get(req.params.id) as any;
  if (!note) {
    res.status(404).json({ error: '不存在' });
    return;
  }
  if (note.author_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: '无权限' });
    return;
  }
  const { title, content } = req.body;
  const now = new Date().toISOString();
  if (title !== undefined || content !== undefined) {
    db.prepare(
      `UPDATE heritage_notes SET title = COALESCE(?, title), content = COALESCE(?, content), updated_at = ? WHERE id = ?`
    ).run(title !== undefined ? title.trim() : null, content !== undefined ? content : null, now, req.params.id);
  }
  const row = db
    .prepare(
      `SELECT n.*, u.username as author_name
       FROM heritage_notes n
       LEFT JOIN users u ON n.author_id = u.id
       WHERE n.id = ?`
    )
    .get(req.params.id);
  res.json({ item: row });
}));

router.delete('/notes/:id', authMiddleware, asyncHandler((req, res) => {
  const note = db.prepare('SELECT * FROM heritage_notes WHERE id = ?').get(req.params.id) as any;
  if (!note) {
    res.status(404).json({ error: '不存在' });
    return;
  }
  if (note.author_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: '无权限' });
    return;
  }
  db.prepare('DELETE FROM heritage_notes WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
}));

router.get('/media', asyncHandler((_req, res) => {
  const rows = db
    .prepare(
      `SELECT m.*, u.username as author_name
       FROM heritage_media m
       LEFT JOIN users u ON m.author_id = u.id
       ORDER BY m.activity_name ASC, m.created_at DESC`
    )
    .all() as any[];
  res.json({ items: rows });
}));

router.get('/media/by-activity/:activityType', asyncHandler((req, res) => {
  const rows = db
    .prepare(
      `SELECT m.*, u.username as author_name
       FROM heritage_media m
       LEFT JOIN users u ON m.author_id = u.id
       WHERE m.activity_type = ?
       ORDER BY m.activity_name ASC, m.created_at DESC`
    )
    .all(req.params.activityType) as any[];
  res.json({ items: rows });
}));

router.get('/media/by-dept/:dept', asyncHandler((req, res) => {
  const rows = db
    .prepare(
      `SELECT m.*, u.username as author_name
       FROM heritage_media m
       LEFT JOIN users u ON m.author_id = u.id
       WHERE m.host_dept = ?
       ORDER BY m.activity_name ASC, m.created_at DESC`
    )
    .all(req.params.dept) as any[];
  res.json({ items: rows });
}));

router.post('/media', authMiddleware, asyncHandler((req, res) => {
  const { activity_type, host_dept, activity_name, media_type, file_id, package_id } = req.body;
  if (!activity_type || !host_dept || !activity_name || !media_type || !file_id) {
    res.status(400).json({ error: '缺少必填字段' });
    return;
  }
  if (media_type !== 'image' && media_type !== 'video') {
    res.status(400).json({ error: 'media_type 必须是 image 或 video' });
    return;
  }
  const id = `med-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO heritage_media (id, activity_type, host_dept, activity_name, media_type, file_id, package_id, author_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, activity_type, host_dept, activity_name, media_type, file_id, package_id || null, req.user!.id, now, now);
  const row = db.prepare('SELECT * FROM heritage_media WHERE id = ?').get(id);
  res.status(201).json({ item: row });
}));

router.delete('/media/:id', authMiddleware, asyncHandler((req, res) => {
  const m = db.prepare('SELECT * FROM heritage_media WHERE id = ?').get(req.params.id) as any;
  if (!m) {
    res.status(404).json({ error: '不存在' });
    return;
  }
  if (m.author_id !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: '无权限' });
    return;
  }
  db.prepare('DELETE FROM heritage_media WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
}));

export default router;