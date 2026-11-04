import express from 'express';
import type { RequestHandler, ErrorRequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { initOrganizationSchema } from '../services/organization-work/schema.js';
import { OrganizationService } from '../services/organization-work/service.js';
import { OrganizationFiles, MAX_UPLOAD, type OfficeConverter } from '../services/organization-work/files.js';
import { OrganizationError, fail } from '../services/organization-work/contracts.js';
import { OrganizationAccessRequests } from '../services/organization-work/access-requests.js';
export function createOrganizationWorkRouter(options: {
    db: Database.Database;
    privateRoot: string;
    authMiddleware: RequestHandler;
    isAdmin?: (id: string) => boolean;
    forbiddenRoots?: string[];
    convertOffice?: OfficeConverter;
}) {
    initOrganizationSchema(options.db);
    const service = new OrganizationService(options.db, options.isAdmin), files = new OrganizationFiles(service, options.privateRoot, options.forbiddenRoots, options.convertOffice);
    const requests = new OrganizationAccessRequests(options.db, service);
    const router = express.Router();
    router.use(options.authMiddleware);
    const actor = (req: express.Request) => { if (!req.user?.id)
        fail(401, '未登录'); return req.user.id; };
    const run = (fn: (req: express.Request, res: express.Response) => unknown): RequestHandler => (req, res, next) => { Promise.resolve().then(() => {
        const path = req.path.replace(/\/+$/, '') || '/';
        const applicantRoute = (path === '/access' && req.method === 'GET') || (path === '/access-request' && ['GET', 'POST'].includes(req.method));
        if (!applicantRoute) {
        if (/^\/(?:members|access-requests)(?:\/|$)/.test(path))
            service.requireAdmin(actor(req));
        else
            service.requireAccess(actor(req));
    } return fn(req, res); }).catch(next); };
    router.get('/access', run((req, res) => res.json(service.access(actor(req)))));
    router.post('/uploads', express.raw({ type: () => true, limit: MAX_UPLOAD }), run(async (req, res) => { let name: string; try {
        name = decodeURIComponent(req.header('X-Filename') ?? '');
    }
    catch {
        fail(400, '文件名编码无效');
    } res.status(201).json(await files.upload(actor(req), name, req.body)); }));
    router.get('/files/:id/:mode?', run(async (req, res) => {
        const mode = req.params.mode;
        if (mode && mode !== 'preview' && mode !== 'cover')
            fail(404, '文件接口不存在');
        const result = await files.response(actor(req), req.params.id, (mode ?? 'original') as 'original' | 'preview' | 'cover');
        res.set({ 'Content-Type': result.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Content-Disposition': `${mode ? 'inline' : 'attachment'}; filename="download"; filename*=UTF-8''${encodeURIComponent(result.name)}`, 'Accept-Ranges': 'bytes', 'Content-Security-Policy': "sandbox; default-src 'none'" });
        const range = req.header('range');
        if (range) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(range);
            let start = 0, end = result.bytes.length - 1;
            if (!match || (!match[1] && !match[2])) {
                res.status(416).set('Content-Range', `bytes */${result.bytes.length}`).end();
                return;
            }
            if (!match[1]) {
                start = Math.max(0, result.bytes.length - Number(match[2]));
            }
            else {
                start = Number(match[1]);
                if (match[2])
                    end = Number(match[2]);
            }
            end = Math.min(end, result.bytes.length - 1);
            if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= result.bytes.length) {
                res.status(416).set('Content-Range', `bytes */${result.bytes.length}`).end();
                return;
            }
            res.status(206).set('Content-Range', `bytes ${start}-${end}/${result.bytes.length}`).send(result.bytes.subarray(start, end + 1));
            return;
        }
        res.send(result.bytes);
    }));
    router.use(express.json({ limit: '2mb' }));
    router.get('/access-request', run((req, res) => res.json(requests.own(actor(req)))));
    router.post('/access-request', run((req, res) => {
        const result = requests.submit(actor(req), req.body);
        res.status(result.created ? 201 : 200).json(result.request);
    }));
    router.get('/access-requests', run((req, res) => res.json(requests.list(actor(req)))));
    router.post('/access-requests/:id/approve', run((req, res) => res.json(requests.decide(actor(req), req.params.id, 'approve', req.body))));
    router.post('/access-requests/:id/reject', run((req, res) => res.json(requests.decide(actor(req), req.params.id, 'reject', req.body))));
    router.get('/catalog', run((_req, res) => res.json(service.catalog())));
    router.post('/method-types', run((req, res) => res.status(201).json(service.createMethod(req.body))));
    router.get('/members', run((req, res) => res.json(service.members(actor(req)))));
    router.put('/members/:userId', run((req, res) => res.json(service.setMember(actor(req), req.params.userId, req.body))));
    router.get('/items', run((req, res) => res.json(service.items(req.query))));
    router.get('/items/:id', run((req, res) => res.json(service.item(req.params.id))));
    router.post('/items', run((req, res) => res.status(201).json(service.saveItem(actor(req), req.body))));
    router.put('/items/:id', run((req, res) => res.json(service.saveItem(actor(req), req.body, req.params.id))));
    router.delete('/items/:id', run((req, res) => { const value = req.query.expectedVersion; if (typeof value !== 'string' || !/^\d+$/.test(value) || Object.keys(req.query).some(k => k !== 'expectedVersion'))
        fail(400, '需要有效的 expectedVersion'); res.json(service.deleteItem(req.params.id, Number(value))); }));
    router.get('/activities', run((req, res) => res.json(service.activities(req.query))));
    router.get('/activities/:id', run((req, res) => res.json(service.activityDetail(req.params.id))));
    router.post('/activities', run((req, res) => res.status(201).json(service.saveActivity(req.body))));
    router.put('/activities/:id', run((req, res) => res.json(service.saveActivity(req.body, req.params.id))));
    router.get('/leaders', run((req, res) => res.json(service.leaders(req.query))));
    router.post('/leaders', run((req, res) => res.status(201).json(service.createLeader(req.body))));
    router.delete('/leaders/:id', run((req, res) => res.json(service.deleteLeader(req.params.id))));
    router.use((_req, res) => res.status(404).json({ error: '接口不存在' }));
    const errors: ErrorRequestHandler = (error, _req, res, _next) => {
        if (error instanceof OrganizationError) {
            res.status(error.status).json({ error: error.message });
            return;
        }
        if (error?.type === 'entity.too.large') {
            res.status(413).json({ error: '请求内容过大' });
            return;
        }
        if (error instanceof SyntaxError || error instanceof URIError) {
            res.status(400).json({ error: 'JSON 格式无效' });
            return;
        }
        res.status(500).json({ error: '操作失败，请稍后重试' });
    };
    router.use(errors);
    return router;
}
