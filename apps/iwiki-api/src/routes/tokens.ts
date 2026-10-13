import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { createApiToken, listApiTokens, revokeApiToken, normalizeScope } from '../services/api-token.js';

const router = Router();

/** POST /api/tokens — 创建 API Token，明文只返回这一次；scope=read-write|read（缺省 read-write） */
router.post('/', authMiddleware, (req, res) => {
  const { name, scope } = req.body as { name?: string; scope?: string };
  if (!name?.trim()) {
    res.status(400).json({ error: '缺少 Token 名称' });
    return;
  }
  try {
    const { id, token, createdAt } = createApiToken(req.user!.id, name.trim(), normalizeScope(scope));
    res.status(201).json({ token: { id, name: name.trim(), scope: normalizeScope(scope), createdAt, token } });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '创建失败' });
  }
});

/** GET /api/tokens — 我的有效 Token 列表（不含明文） */
router.get('/', authMiddleware, (req, res) => {
  res.json({ tokens: listApiTokens(req.user!.id) });
});

/** DELETE /api/tokens/:id — 吊销本人 Token */
router.delete('/:id', authMiddleware, (req, res) => {
  const ok = revokeApiToken(req.user!.id, req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Token 不存在或已吊销' });
    return;
  }
  res.json({ ok: true });
});

export default router;
