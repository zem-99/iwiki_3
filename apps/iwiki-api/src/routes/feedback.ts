import express from 'express';
import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import type Database from 'better-sqlite3';

const ALLOWED_MODULE = new Set(['military_practice']);

export function initFeedbackSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS module_feedback(
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      module TEXT NOT NULL,
      context TEXT NOT NULL DEFAULT '{}',
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_module_feedback_module_time
      ON module_feedback(module, created_at DESC);
  `);
}

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

function text(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== 'string') fail(400, `${field}无效`);
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) fail(400, `${field}无效`);
  return trimmed;
}

function context(value: unknown): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) fail(400, '反馈上下文无效');
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,40}$/.test(key) || typeof entry !== 'string' || entry.length > 200) {
      fail(400, '反馈上下文无效');
    }
    result[key] = entry;
  }
  return result;
}

export function createFeedbackRouter(options: {
  db: Database.Database;
  authMiddleware: RequestHandler;
}) {
  initFeedbackSchema(options.db);
  const insert = options.db.prepare(`
    INSERT INTO module_feedback(id,user_id,module,context,message,created_at)
    VALUES (?,?,?,?,?,?)
  `);
  const router = express.Router();
  router.use(options.authMiddleware);
  router.post('/', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, '请求格式无效');
    if (body.module !== 'military_practice' || !ALLOWED_MODULE.has(String(body.module))) fail(400, '反馈模块无效');
    const message = text(body.message, '反馈内容', 10, 1000);
    const metadata = context(body.context);
    const id = randomUUID();
    insert.run(id, req.user?.id ?? fail(401, '未登录'), 'military_practice', JSON.stringify(metadata), message, new Date().toISOString());
    res.status(201).json({ id });
  });
  router.use((_req, res) => res.status(404).json({ error: '接口不存在' }));
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = typeof error?.status === 'number' ? error.status
      : error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large' ? 400 : 500;
    res.status(status).json({ error: status < 500 ? error.message || '请求无效' : '反馈提交失败，请稍后重试' });
  };
  router.use(errors);
  return router;
}
