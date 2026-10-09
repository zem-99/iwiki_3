import express from 'express';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { MilitaryError, fail, object, version } from '../services/military-resources/contracts.js';
import { MilitaryFiles, MAX_UPLOAD, type OfficeConverter } from '../services/military-resources/files.js';
import { initMilitarySchema } from '../services/military-resources/schema.js';
import { MilitaryService } from '../services/military-resources/service.js';
export function createMilitaryResourcesRouter(options: {
  db: Database.Database; privateRoot: string; authMiddleware: RequestHandler;
  isAdmin?: (id: string) => boolean; forbiddenRoots?: string[]; convertOffice?: OfficeConverter;
}) {
  initMilitarySchema(options.db);
  const service = new MilitaryService(options.db, options.isAdmin);
  const files = new MilitaryFiles(service, options.privateRoot, options.forbiddenRoots, options.convertOffice);
  const router = express.Router();
  const actor = (req: express.Request) => { const id = req.user?.id; if (!id) fail(401, '未登录'); service.requireActor(id); return id; };
  const run = (fn: (req: express.Request, res: express.Response) => unknown): RequestHandler => (req, res, next) => { Promise.resolve().then(() => { actor(req); return fn(req, res); }).catch(next); };
  router.use(options.authMiddleware);
  router.use((req, _res, next) => { try { actor(req); next(); } catch (e) { next(e); } });
  router.post('/uploads', express.raw({ type: () => true, limit: MAX_UPLOAD }), run(async (req, res) => {
    let name: string; try { name = decodeURIComponent(req.header('X-Filename') ?? ''); } catch { fail(400, '文件名编码无效'); }
    res.status(201).json(await files.upload(actor(req), name, req.body));
  }));
  for (const preview of [false, true]) {
    router.get(`/resources/:id/${preview ? 'preview' : 'file'}`, run(async (req, res) => {
      const result = await files.response(actor(req), req.params.id, preview);
      const encoded = encodeURIComponent(result.name).replace(/[!'()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
      res.set({ 'Content-Type': result.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
        'Content-Disposition': `${preview ? 'inline' : 'attachment'}; filename="download"; filename*=UTF-8''${encoded}`,
        'Content-Security-Policy': "sandbox; default-src 'none'" });
      res.send(result.bytes);
    }));
  }
  router.use(express.json({ limit: '32kb' }));
  router.get('/resources', run((req, res) => res.json(service.list(actor(req), req.query))));
  router.post('/resources', run((req, res) => res.status(201).json(service.register(actor(req), req.body))));
  router.put('/resources/:id', run((req, res) => res.json(service.update(actor(req), req.params.id, req.body))));
  router.delete('/resources/:id', run((req, res) => {
    const query = object(req.query, ['expectedVersion']);
    if (typeof query.expectedVersion !== 'string' || !/^[1-9]\d*$/.test(query.expectedVersion)) fail(400, '需要有效的 expectedVersion');
    res.json(service.remove(actor(req), req.params.id, version(Number(query.expectedVersion))));
  }));
  router.use((_req, res) => res.status(404).json({ error: '接口不存在' }));
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof MilitaryError) { res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) }); return; }
    if (error?.type === 'entity.too.large') { res.status(413).json({ error: '请求内容过大' }); return; }
    if (error instanceof SyntaxError || error instanceof URIError) { res.status(400).json({ error: '请求格式无效' }); return; }
    res.status(500).json({ error: '操作失败，请稍后重试' });
  };
  router.use(errors);
  return router;
}
