import type { CourseMembership } from '../services/course-resources/membership.js';
import type { CourseActivity } from '../services/course-resources/activity.js';
import express from 'express';
import type { Request, Response, NextFunction, RequestHandler, Router } from 'express';
import { GRADES } from '../services/course-resources/contracts.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { db } from '../db/init.js';
import { CourseAccess } from '../services/course-resources/access.js';
import type { Actor, CourseHost, CoursePatch, ResourcePatch, RegisterInput, ResourceInput, Grade, ModuleErrorCode } from '../services/course-resources/contracts.js';
import type { CourseQueryService } from '../services/course-resources/query.js';
import type { CourseMaintenanceService } from '../services/course-resources/maintenance.js';
import type { createCourseRegistrationService } from '../services/course-resources/registration.js';
import type { CourseSyncService } from '../services/course-resources/sync.js';
export type CourseRouteDependencies = {
    membership?: CourseMembership;
    activity?: CourseActivity;
    query: CourseQueryService;
    maintenance: CourseMaintenanceService;
    registration: ReturnType<typeof createCourseRegistrationService>;
    sync: Pick<CourseSyncService, 'syncCourseIndex'>;
    host: CourseHost;
    authMiddleware: RequestHandler;
    uploadHandler?: RequestHandler;
    fileHandler?: RequestHandler;
    zipHandler?: RequestHandler;
    ocrStatus?: (actor: Actor, upload: { filename: string; originalName: string; mime: string }, context: { courseId: string }) => Promise<'ok' | 'pending' | 'failed' | 'unavailable' | 'none'>;
    ocrAdmin?: { backfillStart(): void; backfillPause(): void; backfillStatus(): { running: boolean; processed: number; remaining: number; lastError: string | null } };
};
const errorStatus: Record<ModuleErrorCode, number> = { VALIDATION: 400, NOT_FOUND: 404, FORBIDDEN: 404, CONFLICT: 409, DUPLICATE_REVIEW_REQUIRED: 409, OCR_REVIEW_REQUIRED: 409, RATE_LIMITED: 429, LIMIT_EXCEEDED: 413, FILE_UNAVAILABLE: 404, PLATFORM_DEPENDENCY: 503, INDEX_PENDING: 409, INTERNAL: 500 };
const messages: Record<ModuleErrorCode, string> = { VALIDATION: '请求字段无效', NOT_FOUND: '课程资料不可用', FORBIDDEN: '课程资料不可用', CONFLICT: '数据已修改，请刷新后重试', DUPLICATE_REVIEW_REQUIRED: '疑似重复，请确认仍上传的原因', OCR_REVIEW_REQUIRED: '文字识别（OCR）评估未完成，请稍后重试或确认知情后继续', RATE_LIMITED: '请求过于频繁，请稍后重试', LIMIT_EXCEEDED: '请求超出资源限制', FILE_UNAVAILABLE: '文件不可用', PLATFORM_DEPENDENCY: '附件权限平台尚未验证', INDEX_PENDING: '索引待同步', INTERNAL: '课程资料请求失败' };
function reject(): never {
    throw Object.assign(new Error('请求字段无效'), { code: 'VALIDATION' });
}
function body(req: Request, keys: string[], required: string[] = []): Record<string, unknown> {
    const b = req.body as Record<string, unknown>;
    if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !keys.includes(k)) || required.some(k => !(k in b)))
        reject();
    for (const [key, value] of Object.entries(b)) {
        if (typeof value === 'string' && value.length > (['note', 'introduction'].includes(key) ? 10000 : ['reason', 'duplicateNote'].includes(key) ? 2000 : 1000))
            reject();
    }
    if ('upload' in b) {
        const u = b.upload as Record<string, unknown>;
        if (!u || typeof u !== 'object' || Array.isArray(u) || Object.keys(u).some(k => !['filename', 'originalName', 'mime'].includes(k)) || ['filename', 'originalName', 'mime'].some(k => typeof u[k] !== 'string' || !(u[k] as string).trim() || (u[k] as string).length > 500))
            reject();
    }
    if ('coverUrl' in b && b.coverUrl !== null) {
        if (typeof b.coverUrl !== 'string' || !/^\/api\/uploads\/files\/[A-Za-z0-9._-]+$/.test(b.coverUrl))
            reject();
    }
    return b;
}
const requiredResourceKeys = ['courseId', 'teacherId', 'year', 'semester', 'kind', 'title', 'sequence', 'note'];
const resourceKeys = [...requiredResourceKeys,'week','lessonDate'];
const resourcePatchKeys = ['teacherId', 'year', 'semester', 'kind', 'title', 'sequence', 'note', 'upload', 'week', 'lessonDate'];
function actor(req: Request): Actor {
    if (!req.user)
        throw Object.assign(new Error('未登录'), { httpStatus: 401, code: 'FORBIDDEN' });
    return { userId: req.user.id };
}
function id(req: Request, key: string): string {
    return String(req.params[key]);
}
function entity(req: Request): 'course' | 'resource' {
    const value = id(req, 'entityType');
    if (value !== 'course' && value !== 'resource')
        reject();
    return value;
}
function queryString(req: Request, key: string, required = false): string {
    const value = req.query[key];
    if (value === undefined && !required)
        return '';
    if (typeof value !== 'string' || value.length > 1000 || (required && !value.trim()))
        reject();
    return value;
}
export function createCourseResourcesRouter(deps: CourseRouteDependencies): Router {
    const router = express.Router();
    // Keep host bearer resolution; normalize only this module's 401 response.
    router.use((req, res, next) => {
        const json = res.json.bind(res);
        res.json = ((value: unknown) => {
            if (res.statusCode === 401)
                return json({ error: { code: 'FORBIDDEN', message: '未登录' } });
            return json(value);
        }) as Response['json'];
        deps.authMiddleware(req, res, next);
    });
    router.use((_req,res,next)=>{res.setHeader('Cache-Control','no-store');next();});
    // Binary course uploads authenticate first and bypass only the JSON parser.
    if (deps.uploadHandler) router.post('/courses/:courseId/uploads', deps.uploadHandler);
    router.use(express.json({ limit: '64kb' }));
    router.use((req, _res, next) => {
        if (req.body !== undefined && Buffer.byteLength(JSON.stringify(req.body)) > 64 * 1024) {
            next(Object.assign(new Error('body too large'), { code: 'LIMIT_EXCEEDED' }));
            return;
        }
        next();
    });
    const route = (fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler => (req, res, next) => {
        void fn(req).then(value => res.status(status).json(value)).catch(next);
    };
    if(deps.membership && deps.activity){
        const m=deps.membership,a=deps.activity;
        router.get('/libraries/:libraryId/profile',route(req=>a.profile(actor(req).userId,id(req,'libraryId'))));
        router.post('/libraries/:libraryId/applications',route(req=>m.apply(actor(req).userId,id(req,'libraryId'),body(req,['role','realName','courseName','teacherName','grade','category'],['role','realName'])),201));
        router.patch('/applications/:applicationId',route(req=>m.review(actor(req).userId,id(req,'applicationId'),body(req,['status','expectedVersion','reason'],['status','expectedVersion']) as {status:unknown;expectedVersion:unknown;reason?:unknown})));
        router.delete('/grants/:grantId',route(async req=>{body(req,[]);await m.revoke(actor(req).userId,id(req,'grantId'));return {revoked:true};}));
        router.post('/libraries/:libraryId/test-role',route(async req=>m.switchRole(actor(req).userId,id(req,'libraryId'),body(req,['target','courseId'],['target']) as {target:unknown;courseId?:unknown})));
        router.put('/courses/:courseId/saved',route(req=>a.saveCourse(actor(req).userId,id(req,'courseId'),body(req,['saved'],['saved']).saved)));
        router.post('/libraries/:libraryId/messages/read',route(async req=>{body(req,[]);return a.readMessages(actor(req).userId,id(req,'libraryId'));}));
        router.post('/downloads/history',route(req=>a.download(actor(req).userId,body(req,['resourceIds'],['resourceIds']).resourceIds)));
        router.get('/courses/:courseId/lessons',route(req=>a.lessons(actor(req).userId,id(req,'courseId'))));
        router.put('/courses/:courseId/lessons',route(req=>a.saveLesson(actor(req).userId,id(req,'courseId'),body(req,['year','semester','week','introduction','lessonDate','expectedVersion'],['year','semester','week','introduction','lessonDate','expectedVersion']))));
    }
    router.get('/context', route(req => deps.query.getContext(actor(req), queryString(req, 'spaceId', true), queryString(req, 'pageId') || undefined)));
    router.get('/libraries/:libraryId', route(req => deps.query.getLibrary(actor(req), id(req, 'libraryId'))));
    router.put('/libraries/:libraryId', route(req => {
        const b = body(req, ['expectedVersion', 'rootSpaceId', 'gradeSpaceIds', 'enabled', 'maintainerIds', 'attachmentMode'], ['expectedVersion', 'rootSpaceId', 'gradeSpaceIds', 'enabled', 'maintainerIds']);
        const { expectedVersion, ...input } = b;
        return deps.maintenance.updateLibrary(actor(req), id(req, 'libraryId'), expectedVersion as number, input as Parameters<CourseMaintenanceService['updateLibrary']>[3]);
    }));
    router.get('/libraries/:libraryId/courses', route(req => {
        const grade = queryString(req, 'grade');
        if (grade && !GRADES.includes(grade as Grade))
            reject();
        return deps.query.listCourses(actor(req), id(req, 'libraryId'), grade as Grade || undefined);
    }));
    router.post('/libraries/:libraryId/courses', route(req => deps.registration.createRegisteredCourse(actor(req), id(req, 'libraryId'), body(req, ['grade', 'name', 'introduction', 'coverUrl'], ['grade', 'name']) as Parameters<ReturnType<typeof createCourseRegistrationService>['createRegisteredCourse']>[2]), 201));
    router.patch('/courses/:courseId', route(async (req) => {
        const { expectedVersion, ...patch } = body(req, ['expectedVersion', 'name', 'grade', 'introduction', 'coverUrl', 'teacherIds', 'category'], ['expectedVersion']);
        const c = await deps.maintenance.updateCourse(actor(req), id(req, 'courseId'), expectedVersion as number, patch as CoursePatch);
        return { ...c, indexSync: (await deps.query.queryCourse(actor(req), c.id)).indexSync };
    }));
    router.get('/courses/:courseId', route(req => deps.query.queryCourse(actor(req), id(req, 'courseId'))));
    router.get('/libraries/:libraryId/teachers', route(req => deps.query.listTeachers(actor(req), id(req, 'libraryId'), queryString(req, 'q'))));
    router.post('/libraries/:libraryId/teachers', route(req => deps.maintenance.createTeacher(actor(req), id(req, 'libraryId'), body(req, ['name', 'pageId'], ['name']) as {
        name: string;
        pageId?: string | null;
    }), 201));
    router.get('/libraries/:libraryId/resources', route(req => {
        const numeric = (key: string, fallback: number) => {
            const value = queryString(req, key);
            if (!value) return fallback;
            if (!/^\d+$/.test(value)) reject();
            return Number(value);
        };
        return deps.query.getPlaza(actor(req), id(req, 'libraryId'), {
            q: queryString(req, 'q'), grade: queryString(req, 'grade') as Grade | '',
            kind: queryString(req, 'kind') as import('../services/course-resources/contracts.js').ResourceKind | '',
            limit: numeric('limit', 20), offset: numeric('offset', 0),
        });
    }));
    router.get('/libraries/:libraryId/search', route(req => deps.query.searchLibrary(actor(req), id(req, 'libraryId'), queryString(req, 'q', true), undefined, false, queryString(req, 'grade') as import('../services/course-resources/contracts.js').Grade | '')));
    router.post('/resources/precheck', route(async (req) => {
        const a = actor(req);
        const result = await deps.registration.precheckResource(a, body(req, resourceKeys, requiredResourceKeys) as ResourceInput);
        const duplicates = [];
        for (const candidate of result.duplicates) {
            try {
                duplicates.push(await deps.query.queryResource(a, candidate.id));
            }
            catch (error) {
                if (!['NOT_FOUND', 'FORBIDDEN'].includes((error as {
                    code?: string;
                }).code ?? ''))
                    throw error;
            }
        }
        return { duplicates };
    }));
    router.post('/resources', (req, res, next) => {
        const run = async () => {
            const result = await deps.registration.registerResource(actor(req), body(req, [...resourceKeys, 'upload', 'idempotencyKey', 'overrideDuplicate', 'duplicateNote'], [...requiredResourceKeys, 'upload', 'idempotencyKey', 'overrideDuplicate', 'duplicateNote']) as RegisterInput);
            const resource = await deps.query.queryResource(actor(req), result.resource.id);
            res.status(result.replayed ? 200 : 201).json({ ...result, resource });
        };
        void run().catch(next);
    });
    router.patch('/resources/:resourceId', route(async (req) => {
        const { expectedVersion, ...patch } = body(req, ['expectedVersion', ...resourcePatchKeys], ['expectedVersion']);
        const r = await deps.maintenance.updateResource(actor(req), id(req, 'resourceId'), expectedVersion as number, patch as ResourcePatch);
        return { ...r, indexSync: (await deps.query.queryCourse(actor(req), r.courseId)).indexSync };
    }));
    router.post('/resources/:resourceId/reports', route(req => deps.maintenance.reportResource(actor(req), id(req, 'resourceId'), body(req, ['reason'], ['reason']).reason as string), 201));
    router.get('/resources/:resourceId/reports', route(req => deps.maintenance.listReports(actor(req), id(req, 'resourceId'))));
    router.patch('/reports/:reportId', route(req => deps.maintenance.processReport(actor(req), id(req, 'reportId'), body(req, ['status'], ['status']).status as 'resolved' | 'dismissed')));
    router.delete('/resources/:resourceId', route(async (req) => {
        const b = body(req, ['expectedVersion', 'reason'], ['expectedVersion', 'reason']);
        await deps.maintenance.removeResource(actor(req), id(req, 'resourceId'), b.expectedVersion as number, b.reason as string);
        return { status: 'removed', indexSync: 'pending' };
    }));
    router.get('/history/:entityType/:entityId', route(req => deps.maintenance.getHistory(actor(req), entity(req), id(req, 'entityId'))));
    router.post('/history/:entityType/:entityId/restore', route(async (req) => {
        const b = body(req, ['targetVersion', 'expectedVersion'], ['targetVersion', 'expectedVersion']);
        const result = await deps.maintenance.restoreMetadata(actor(req), entity(req), id(req, 'entityId'), b.targetVersion as number, b.expectedVersion as number);
        return { ...result, indexSync: 'pending' };
    }));
    router.post('/courses/:courseId/sync', route(async (req) => {
        body(req, []);
        const a = actor(req), course = (await deps.query.queryCourse(a, id(req, 'courseId'))).course;
        await deps.host.assertLibrary(a, course.libraryId, 'maintain');
        return { indexSync: await deps.sync.syncCourseIndex(course.id, a) };
    }));
    router.get('/courses/:courseId/uploads/:filename/ocr', route(async req => {
        body(req, []);
        if (!deps.ocrStatus)
            throw Object.assign(new Error('OCR 未启用'), { code: 'NOT_FOUND' });
        return { status: await deps.ocrStatus(actor(req), { filename: id(req, 'filename'), originalName: '', mime: '' }, { courseId: id(req, 'courseId') }) };
    }));
    const ocrAdminRoute = (fn: () => unknown): RequestHandler => (req, res, next) => {
        void (async () => {
            if (!deps.ocrAdmin)
                throw Object.assign(new Error('OCR 未启用'), { code: 'NOT_FOUND' });
            if (!req.user || !isPlatformAdmin(String(req.user.id)))
                throw Object.assign(new Error('仅平台管理员可操作'), { code: 'FORBIDDEN' });
            const userId=String(req.user.id);
            if(new CourseAccess(db,isPlatformAdmin).testAccount(userId)&&db.prepare("SELECT 1 FROM course_test_roles WHERE user_id=? AND target IN ('member','assistant')").get(userId))
                throw Object.assign(new Error('当前测试身份不能操作全库 OCR 回填'),{code:'FORBIDDEN'});
            return res.status(200).json(await fn());
        })().catch(next);
    };
    router.post('/ocr/backfill/start', ocrAdminRoute(async () => {
        deps.ocrAdmin!.backfillStart();
        return deps.ocrAdmin!.backfillStatus();
    }));
    router.post('/ocr/backfill/pause', ocrAdminRoute(() => {
        deps.ocrAdmin!.backfillPause();
        return deps.ocrAdmin!.backfillStatus();
    }));
    router.get('/ocr/backfill', ocrAdminRoute(() => deps.ocrAdmin!.backfillStatus()));
    const unavailableFile: RequestHandler = (req, _res, next) => {
        void deps.query.resolveDownloadResource(actor(req), id(req, 'resourceId')).then(() => {
            throw Object.assign(new Error('Attachment platform unavailable'), { code: 'PLATFORM_DEPENDENCY' });
        }).catch(next);
    };
    const unavailableZip: RequestHandler = (req, _res, next) => {
        const run = async () => {
            const b = body(req, ['resourceIds'], ['resourceIds']);
            if (!Array.isArray(b.resourceIds) || !b.resourceIds.length || b.resourceIds.some(value => typeof value !== 'string' || !value.trim()))
                reject();
            if (b.resourceIds.length > 20)
                throw Object.assign(new Error('Too many resources'), { code: 'LIMIT_EXCEEDED' });
            for (const resourceId of b.resourceIds)
                await deps.query.resolveDownloadResource(actor(req), resourceId);
            throw Object.assign(new Error('Attachment platform unavailable'), { code: 'PLATFORM_DEPENDENCY' });
        };
        void run().catch(next);
    };
    router.get('/resources/:resourceId/file', deps.fileHandler ?? unavailableFile);
    router.post('/downloads/zip', deps.zipHandler ?? unavailableZip);
    router.use((_req, _res, next) => next(Object.assign(new Error('Not found'), { code: 'NOT_FOUND' })));
    router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
        const e = error as {
            code?: string;
            type?: string;
            httpStatus?: number;
            retryAfterSeconds?: number;
            fieldErrors?: Record<string, unknown>;
        };
        const code: ModuleErrorCode = e.type === 'entity.too.large' ? 'LIMIT_EXCEEDED' : e.type === 'entity.parse.failed' ? 'VALIDATION' : e.code && e.code in errorStatus ? e.code as ModuleErrorCode : 'INTERNAL';
        const retry = code === 'RATE_LIMITED' && Number.isSafeInteger(e.retryAfterSeconds) ? Math.max(1, e.retryAfterSeconds!) : undefined;
        if (retry)
            res.setHeader('Retry-After', String(retry));
        res.status(e.httpStatus === 401 ? 401 : errorStatus[code]).json({ error: { code, message: messages[code], ...(code === 'VALIDATION' && e.fieldErrors ? { fieldErrors: Object.fromEntries(Object.keys(e.fieldErrors).filter(key => [...resourceKeys, 'name', 'grade', 'upload', 'originalName', 'filename', 'mime'].includes(key)).map(key => [key, '字段无效'])) } : {}), ...(retry ? { retryAfterSeconds: retry } : {}) } });
    });
    return router;
}
