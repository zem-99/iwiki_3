import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { FormError, fail } from '../services/forms/contracts.js';
import { FormService, type FormSubmittedEvent } from '../services/forms/service.js';
import { FormFiles } from '../services/forms/files.js';
import { initFormSchema } from '../services/forms/schema.js';

export function createFormsRouter(options: {
  db: Database.Database;
  privateRoot: string;
  authMiddleware: RequestHandler;
  optionalAuth: RequestHandler;
  /** 表单提交成功后的业务钩子（竞赛组队：自动登记入队申请）。 */
  onSubmitted?: (event: FormSubmittedEvent) => void;
}) {
  initFormSchema(options.db);
  const service = new FormService(options.db, { onSubmitted: options.onSubmitted });
  const files = new FormFiles(options.db, service, options.privateRoot);
  const router = express.Router();
  const limits = new Map<string, number[]>();
  const rateLimit = (max: number): RequestHandler => (req, res, next) => {
    const timestamp = Date.now();
    const key = `${req.ip}:${req.path}`;
    const recent = (limits.get(key) ?? []).filter((value) => timestamp - value < 60_000);
    if (recent.length >= max) { res.status(429).json({ error: '操作过于频繁，请一分钟后再试' }); return; }
    recent.push(timestamp);
    limits.set(key, recent);
    if (limits.size > 10000) for (const [entry, values] of limits) if (!values.some((value) => timestamp - value < 60_000)) limits.delete(entry);
    next();
  };
  const run = (fn: (req: express.Request, res: express.Response) => unknown): RequestHandler => (req, res, next) => { Promise.resolve().then(() => fn(req, res)).catch(next); };
  const actor = (req: express.Request) => {
    if (!req.user?.id) fail(401, '未登录');
    return { id: req.user.id, organizationId: req.organizationId };
  };
  const filename = (value: string | undefined) => {
    try { return decodeURIComponent(value || ''); } catch { fail(400, '文件名编码无效'); }
  };
  const sendFile = (res: express.Response, file: { bytes: Buffer; name: string; type: string }, preview: boolean) => {
    res.set({
      'Content-Type': file.type,
      'Content-Length': String(file.bytes.length),
      'Content-Disposition': `${preview ? 'inline' : 'attachment'}; filename="download"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'",
    }).send(file.bytes);
  };
  const sendXlsx = (res: express.Response, bytes: Buffer, name: string) => {
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="export.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
    }).send(bytes);
  };

  router.get('/public/:token', run((req, res) => res.json(service.publicDetail(req.params.token!))));
  router.post('/public/:token/uploads', rateLimit(20), express.raw({ type: () => true, limit: 20 * 1024 * 1024 }), run((req, res) => {
    const result = files.upload(req.params.token!, String(req.query.questionId ?? ''), filename(req.header('X-Filename')), req.body, req.query.responseId ? String(req.query.responseId) : undefined, req.query.receiptToken ? String(req.query.receiptToken) : undefined);
    res.status(201).json(result);
  }));
  router.post('/public/:token/submissions', rateLimit(8), options.optionalAuth, run((req, res) => {
    const result = service.submit(req.params.token!, req.body, req.user?.id);
    res.status(result.duplicate ? 200 : 201).json(result);
  }));
  router.post('/receipt/query', rateLimit(8), run((req, res) => res.json(service.queryReceipt(req.body))));
  router.get('/receipt/:responseId', run((req, res) => res.json(service.receipt(req.params.responseId!, String(req.query.token ?? '')))));
  router.put('/receipt/:responseId', rateLimit(8), run((req, res) => res.json(service.updateReceipt(req.params.responseId!, String(req.query.token ?? ''), req.body))));
  router.get('/receipt/:responseId/attachments/:attachmentId', run((req, res) => sendFile(res, files.receiptFile(req.params.responseId!, req.params.attachmentId!, String(req.query.token ?? '')), req.query.mode === 'preview')));

  router.use(options.authMiddleware);
  router.get('/templates', run((_req, res) => res.json(service.templates())));
  router.get('/users', run((req, res) => res.json(service.users(actor(req), String(req.query.q ?? '')))));
  router.get('/approvals', run((req, res) => res.json(service.approvals(actor(req).id, String(req.query.box ?? 'todo')))));
  router.get('/approvals/:responseId', run((req, res) => res.json(service.approvalDetail(actor(req).id, req.params.responseId!))));
  router.post('/approvals/:responseId', run((req, res) => res.json(service.processApproval(actor(req).id, req.params.responseId!, req.body))));
  router.get('/applications', run((req, res) => res.json(service.applications(actor(req).id))));
  router.get('/attachments/:attachmentId', run((req, res) => sendFile(res, files.managerFile(actor(req).id, req.params.attachmentId!), req.query.mode === 'preview')));
  router.get('/', run((req, res) => res.json(service.list(actor(req)))));
  router.post('/', run((req, res) => res.status(201).json(service.create(actor(req), req.body))));
  router.get('/:id', run((req, res) => res.json(service.detail(req.params.id!, actor(req).id))));
  router.put('/:id', run((req, res) => res.json(service.update(actor(req), req.params.id!, req.body))));
  router.post('/:id/publish', run((req, res) => res.json(service.publish(actor(req).id, req.params.id!))));
  router.post('/:id/status', run((req, res) => res.json(service.setStatus(actor(req).id, req.params.id!, req.body?.status))));
  router.post('/:id/duplicate', run((req, res) => res.status(201).json(service.duplicate(actor(req), req.params.id!))));
  router.post('/:id/archive', run((req, res) => res.json(service.archive(actor(req).id, req.params.id!))));
  router.post('/:id/collaborators', run((req, res) => res.json(service.addCollaborator(actor(req), req.params.id!, req.body?.userId))));
  router.put('/:id/collaborators/:userId', run((req, res) => res.json(service.updateCollaborator(actor(req).id, req.params.id!, req.params.userId!, req.body))));
  router.delete('/:id/collaborators/:userId', run((req, res) => res.json(service.removeCollaborator(actor(req).id, req.params.id!, req.params.userId!))));
  router.get('/applications/:responseId/receipt', run((req, res) => res.json(service.applicationReceipt(actor(req).id, req.params.responseId!))));
  router.get('/:id/responses', run((req, res) => res.json(service.responses(actor(req).id, req.params.id!, req.query))));
  router.get('/:id/responses/:responseId', run((req, res) => res.json(service.responseDetail(actor(req).id, req.params.id!, req.params.responseId!))));
  router.post('/:id/responses/batch', run((req, res) => res.json(service.updateManagement(actor(req).id, req.params.id!, req.body?.responseIds, req.body?.fieldId, req.body?.value))));
  router.patch('/:id/responses/:responseId/management', run((req, res) => res.json(service.updateManagement(actor(req).id, req.params.id!, [req.params.responseId!], req.body?.fieldId, req.body?.value))));
  router.get('/:id/statistics', run((req, res) => res.json(service.statistics(actor(req).id, req.params.id!))));
  router.post('/:id/fields', run((req, res) => res.status(201).json(service.addField(actor(req).id, req.params.id!, req.body))));
  router.get('/:id/export', run((req, res) => sendXlsx(res, service.exportResponses(actor(req).id, req.params.id!, req.query), `${service.detail(req.params.id!, actor(req).id).title}-答卷.xlsx`)));
  router.get('/:id/targets', run((req, res) => res.json(service.targets(actor(req).id, req.params.id!, String(req.query.status ?? '')))));
  router.post('/:id/targets/import', express.raw({ type: () => true, limit: 5 * 1024 * 1024 }), run((req, res) => res.json(service.importTargets(actor(req).id, req.params.id!, req.body, filename(req.header('X-Filename'))))));
  router.get('/:id/targets/export', run((req, res) => sendXlsx(res, service.exportTargets(actor(req).id, req.params.id!), '未填名单.xlsx')));
  router.use((_req, res) => res.status(404).json({ error: '接口不存在' }));

  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof FormError) { res.status(error.status).json({ error: error.message }); return; }
    if (error?.type === 'entity.too.large') { res.status(413).json({ error: '上传内容过大' }); return; }
    if (error instanceof SyntaxError || error instanceof URIError) { res.status(400).json({ error: '请求格式无效' }); return; }
    console.error('[forms] 未处理请求错误:', error);
    res.status(500).json({ error: '操作失败，请稍后重试' });
  };
  router.use(errors);
  return router;
}
