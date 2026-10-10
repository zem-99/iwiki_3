import { Router, type RequestHandler } from 'express';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { authMiddleware } from '../middleware/auth.js';

export function createCounselorGuideRouter(options: { auth: RequestHandler; dataPath: string }) {
  const router = Router();
  // All content, including historical internal statistics, stays behind the host's auth boundary.
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  router.use(options.auth);
  router.get('/', (req, res) => {
    if (!req.user) { res.status(401).json({ error: '未登录' }); return; }
    try {
      const data = JSON.parse(readFileSync(options.dataPath, 'utf8')) as { topics?: unknown; sources?: unknown };
      if (!Array.isArray(data.topics) || !Array.isArray(data.sources)) throw new Error('Invalid guide data');
      res.json(data);
    } catch {
      res.status(503).json({ error: '分享内容暂时不可用，请稍后重试' });
    }
  });
  return router;
}

export default createCounselorGuideRouter({
  auth: authMiddleware,
  dataPath: resolve(process.env.IWIKI_DATA_DIR ?? 'data', 'counselor-guide.json'),
});
