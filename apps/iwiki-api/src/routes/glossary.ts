/** 公共词库：GET 所有登录用户可用，写操作仅平台管理员（见 index.ts 的 /api/glossary 挂载） */
import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { requirePlatformAdmin } from '../middleware/platform-admin.js';
import {
  createGlossaryTerm,
  deleteGlossaryTerm,
  listGlossaryTerms,
  updateGlossaryTerm,
  type GlossaryTermInput,
} from '../services/glossary.js';

const router = Router();

/** GET /api/glossary — 公共词库列表（所有登录用户可读；q 模糊搜索原词/别名） */
router.get('/', authMiddleware, (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  res.json({ terms: listGlossaryTerms({ q, userId: req.user!.id }) });
});

/** POST /api/glossary — 新增词条（仅平台管理员） */
router.post('/', authMiddleware, requirePlatformAdmin, (req, res) => {
  try {
    const term = createGlossaryTerm(req.body as GlossaryTermInput, req.user!.id);
    res.status(201).json({ term });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '新增词条失败' });
  }
});

/** PUT /api/glossary/:id — 修改词条（仅平台管理员） */
router.put('/:id', authMiddleware, requirePlatformAdmin, (req, res) => {
  try {
    const term = updateGlossaryTerm(req.params.id, req.body as GlossaryTermInput, req.user!.id);
    if (!term) {
      res.status(404).json({ error: '词条不存在' });
      return;
    }
    res.json({ term });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '保存词条失败' });
  }
});

/** DELETE /api/glossary/:id — 删除词条（仅平台管理员） */
router.delete('/:id', authMiddleware, requirePlatformAdmin, (req, res) => {
  if (!deleteGlossaryTerm(req.params.id)) {
    res.status(404).json({ error: '词条不存在' });
    return;
  }
  res.json({ ok: true });
});

export default router;
