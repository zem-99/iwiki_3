import { Router } from 'express';
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { authMiddleware } from '../middleware/auth.js';

const router = Router();

type PostRow = {
  id: string;
  user_id: string;
  title: string;
  content: string;
  created_at: string;
};

function mapPost(r: PostRow) {
  return {
    id: r.id,
    userId: r.user_id,
    title: r.title,
    content: r.content,
    createdAt: r.created_at,
  };
}

router.get('/users/:userId/posts', authMiddleware, (req, res) => {
  const rows = db
    .prepare('SELECT * FROM user_posts WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.params.userId) as PostRow[];
  res.json({ posts: rows.map(mapPost) });
});

router.get('/:postId', authMiddleware, (req, res) => {
  const row = db
    .prepare('SELECT * FROM user_posts WHERE id = ?')
    .get(req.params.postId) as PostRow | undefined;

  if (!row) {
    res.status(404).json({ error: '帖子不存在' });
    return;
  }
  if (row.user_id !== req.user!.id) {
    res.status(403).json({ error: '无权查看该帖子' });
    return;
  }
  res.json({ post: mapPost(row) });
});

router.post('/', authMiddleware, (req, res) => {
  const { title, content } = req.body as { title?: string; content?: string };
  if (!title?.trim()) {
    res.status(400).json({ error: '缺少标题' });
    return;
  }
  const id = `post-${nanoid(8)}`;
  const now = new Date().toISOString().slice(0, 10);
  db.prepare(
    'INSERT INTO user_posts (id, user_id, title, content, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, req.user!.id, title.trim(), content?.trim() ?? '', now);
  res.status(201).json({
    post: { id, userId: req.user!.id, title: title.trim(), content: content?.trim() ?? '', createdAt: now },
  });
});

export default router;
