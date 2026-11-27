import { CourseAccess } from './access.js';
import type Database from 'better-sqlite3';
import { nanoid } from 'nanoid';
import { GRADES } from './contracts.js';
import type { Actor, AttachmentPlatform, Course, CourseHost, CoursePatch, Resource, ResourcePatch, Teacher, LibraryConfig, LibraryDto, ResourceReport, HistorySummary, RegistrationWriter, ResourceRow } from './contracts.js';
import { getCourse, listResourceRows, updateCourse as writeCourse } from './repository.js';
import { buildDownloadName, makeDuplicateKey, validateResource } from './rules.js';
import { readConfig, resourceDto, moduleFailure as fail, createCourseQueryService } from './query.js';
import type { CourseSyncService } from './sync.js';
import { isPlatformAdmin } from '../platform-admin.js';
import { buildAccessContext, canViewPageInContext, mapPage, mapSpace, getSpaceRow } from '../permission.js';
import { isApprovedLibrarySpace, invalidateAffectedCourseIndexes } from './managed-page-policy.js';
import { courseQuota } from './host-adapter.js';
type LibraryInput = Pick<LibraryConfig, 'rootSpaceId' | 'gradeSpaceIds' | 'enabled' | 'maintainerIds'> & {
    attachmentMode?: LibraryConfig['attachmentMode'];
};
function version(v: number): void {
    if (!Number.isSafeInteger(v) || v < 1)
        fail('VALIDATION', '版本无效');
}
function text(v: unknown, max: number): string {
    if (typeof v !== 'string' || !v.trim() || v.length > max)
        fail('VALIDATION', '文本字段无效');
    return v.trim();
}
function assertPatch(p: object, keys: string[]): void {
    if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).some(k => !keys.includes(k)))
        fail('VALIDATION', '维护字段无效');
}
export function createCourseMaintenanceService({ db, host, platform, sync, platformReady = false, clock = () => new Date() }: {
    db: Database.Database;
    host: CourseHost;
    platform: AttachmentPlatform;
    sync: Pick<CourseSyncService, 'scheduleCourseSync'>;
    platformReady?: boolean;
    clock?: () => Date;
}) {
    const query = createCourseQueryService({ db, host });
    const access=new CourseAccess(db,isPlatformAdmin,clock);
    function admin(actor: Actor): void {
        if (!isPlatformAdmin(actor.userId))
            fail('FORBIDDEN', '无权管理课程资料');
    }
    function course(id: string) {
        const c = getCourse(db, id);
        if (!c)
            fail('NOT_FOUND', '课程不存在');
        return c;
    }
    function row(id: string): ResourceRow {
        const value = db.prepare('SELECT course_id FROM course_resources WHERE id=?').get(id) as {
            course_id: string;
        } | undefined;
        const r = value && listResourceRows(db, value.course_id).find(r => r.id === id);
        if (!r)
            fail('NOT_FOUND', '资料不存在');
        return r;
    }
    function authResource(writer: RegistrationWriter, actor: Actor, r: ResourceRow, allowRemoved = false): void {
        const c = course(r.courseId);
        writer.assertLibrary(c.libraryId, 'contribute');
        writer.assertPage(c.indexPageId, 'view');
        if (r.status === 'active')
            writer.assertPage(r.pageId, 'view');
        else {
            if (!allowRemoved)
                fail('NOT_FOUND', '资料不存在');
            writer.assertLibrary(c.libraryId, 'maintain');
            const page = db.prepare('SELECT * FROM pages WHERE id=?').get(r.pageId) as Parameters<typeof mapPage>[0] | undefined;
            const config = readConfig(db, c.libraryId);
            const space = page && getSpaceRow(page.space_id);
            if (!page || page.deleted_at || page.space_id !== config?.gradeSpaceIds[c.grade] || !space || !canViewPageInContext(mapPage(page), mapSpace(space), buildAccessContext({ id: actor.userId })))
                fail('NOT_FOUND', '资料不存在');
        }
        access.assertResource(actor.userId,r.id);
    }
    function dirty(id: string, actor: Actor) {
        db.prepare("UPDATE course_index_sync SET desired_version=desired_version+1,status='pending',attempts=0,next_attempt_at=NULL,actor_id=? WHERE course_id=?").run(actor.userId, id);
    }
    function history(actor: Actor, before: Resource, after: Resource) {
        db.prepare("INSERT INTO course_history(id,entity_type,entity_id,before_json,after_json,version,actor_id,created_at) VALUES (?,'resource',?,?,?,?,?,?)").run(nanoid(), after.id, JSON.stringify(before), JSON.stringify(after), after.version, actor.userId, clock().toISOString());
    }
    function saveResource(writer: RegistrationWriter, actor: Actor, id: string, expected: number, patch: ResourcePatch, allowRemoved = false, attachment?: {
        filename: string;
        sizeBytes: number;
    }): Resource {
        const before = row(id);
        authResource(writer, actor, before, allowRemoved);
        version(expected);
        if (before.version !== expected)
            fail('CONFLICT', '资料已修改，请刷新后重试');
        assertPatch(patch, ['teacherId', 'year', 'semester', 'kind', 'title', 'sequence', 'note', 'upload', 'week', 'lessonDate']);
        const { upload: _, ...metadata } = patch;
        const clean = validateResource({ ...before, ...metadata });
        const c = course(before.courseId);
        const teacher = clean.teacherId ? db.prepare('SELECT name FROM course_teachers WHERE id=? AND library_id=?').get(clean.teacherId, c.libraryId) as {
            name: string;
        } | undefined : null;
        if (clean.teacherId && !teacher)
            fail('VALIDATION', '教师必须属于同一资料库');
        const next = { ...before, ...clean, version: before.version + 1 };
        if (patch.upload) {
            if (!attachment)
                fail('PLATFORM_DEPENDENCY', '附件权限平台尚未验证');
            const cfg = readConfig(db, c.libraryId);
            if (cfg?.attachmentMode !== 'verified')
                fail('PLATFORM_DEPENDENCY', '附件权限平台尚未验证');
            next.filename = attachment.filename;
            next.originalName = patch.upload.originalName;
            next.mime = patch.upload.mime;
            next.sizeBytes = attachment.sizeBytes;
        }
        next.duplicateKey = makeDuplicateKey(clean);
        next.downloadName = buildDownloadName(c.name, teacher?.name ?? null, clean, next.originalName);
        if (before.status === 'active')
            writer.updateResourceTitle(id, next.title);
        db.prepare(`UPDATE course_resources SET teacher_id=?,year=?,semester=?,kind=?,title=?,sequence=?,note=?,original_name=?,mime=?,size_bytes=?,download_name=?,filename=?,duplicate_key=?,version=version+1 WHERE id=? AND version=?`).run(next.teacherId, next.year, next.semester, next.kind, next.title, next.sequence, next.note, next.originalName, next.mime, next.sizeBytes, next.downloadName, next.filename, next.duplicateKey, id, expected);
        db.prepare('UPDATE course_resources SET week=?,lesson_date=? WHERE id=?').run(clean.week??null,clean.lessonDate??null,id);
        history(actor, resourceDto(db, before), resourceDto(db, next));
        if (clean.teacherId && !c.teacherIds.includes(clean.teacherId))
            writeCourse(db, actor, c.id, c.version, { teacherIds: [...c.teacherIds, clean.teacherId] });
        dirty(c.id, actor);
        return resourceDto(db, next);
    }
    async function updateResource(actor: Actor, id: string, expected: number, patch: ResourcePatch): Promise<Resource> {
        // Authorize before touching an uploaded replacement. Transaction rechecks after async validation.
        const current = row(id);
        await host.runRegistrationTransaction(actor, w => authResource(w, actor, current));
        let attachment: {
            filename: string;
            sizeBytes: number;
        } | undefined;
        if (patch.upload) {
            const u = patch.upload;
            if (!platformReady || readConfig(db, course(current.courseId).libraryId)?.attachmentMode !== 'verified')
                fail('PLATFORM_DEPENDENCY', '附件权限平台尚未验证');
            if (!u || [u.filename, u.originalName].some(s => typeof s !== 'string' || !s.trim() || /[\\/\u0000-\u001f\u007f]/.test(s) || s === '.' || s === '..'))
                fail('VALIDATION', '附件字段无效');
            const proof = await platform.validateContribution(actor, u, { courseId: current.courseId });
            if (proof.filename !== u.filename || proof.verifiedUploaderId !== actor.userId || !Number.isSafeInteger(proof.sizeBytes) || proof.sizeBytes < 0)
                fail('PLATFORM_DEPENDENCY', '附件绑定无法验证');
            if (proof.sizeBytes > 50 * 1024 * 1024)
                fail('LIMIT_EXCEEDED', '单文件不能超过50MiB');
            attachment = proof;
        }
        const result = await host.runRegistrationTransaction(actor, w => saveResource(w, actor, id, expected, patch, false, attachment));
        sync.scheduleCourseSync(result.courseId, actor);
        return result;
    }
    async function updateCourse(actor: Actor, id: string, expected: number, patch: CoursePatch): Promise<Course> {
        const result = await host.runRegistrationTransaction(actor, w => {
            const c = course(id);
            w.assertLibrary(c.libraryId, 'maintain');
            w.assertPage(c.indexPageId, 'view');
            version(expected);
            if (c.version !== expected)
                fail('CONFLICT', '课程已修改，请刷新后重试');
            assertPatch(patch, ['name', 'grade', 'introduction', 'coverUrl', 'teacherIds', 'category']);
            if (patch.grade && patch.grade !== c.grade) {
                if (!w.relocateCourseDocuments)
                    fail('PLATFORM_DEPENDENCY', '年级迁移平台尚未就绪');
                w.relocateCourseDocuments(id, patch.grade);
            }
            try {
                return writeCourse(db, actor, id, expected, patch);
            }
            catch (e) {
                if ((e as {
                    code?: string;
                }).code?.startsWith('SQLITE_CONSTRAINT'))
                    fail('CONFLICT', '课程规范名已经存在');
                throw e;
            }
        });
        sync.scheduleCourseSync(id, actor);
        return result;
    }
    async function removeResource(actor: Actor, id: string, expected: number, reason: string): Promise<void> {
        await host.runRegistrationTransaction(actor, w => {
            const r = row(id), c = course(r.courseId);
            access.assertResource(actor.userId,id);
            authResource(w, actor, r);
            version(expected);
            if (r.version !== expected)
                fail('CONFLICT', '资料已修改，请刷新后重试');
            text(reason, 2000);
            const next = { ...r, status: 'removed' as const, version: r.version + 1 };
            db.prepare("UPDATE course_resources SET status='removed',version=version+1 WHERE id=? AND version=?").run(id, expected);
            history(actor, resourceDto(db, r), resourceDto(db, next));
            courseQuota(() => invalidateAffectedCourseIndexes([r.pageId], actor));
            dirty(c.id, actor);
        });
        sync.scheduleCourseSync(row(id).courseId, actor);
    }
    async function reportResource(actor: Actor, id: string, reason: string): Promise<{
        reportId: string;
        status: 'open';
    }> {
        const r = row(id);
        await query.queryCourse(actor, r.courseId);
        await host.assertPage(actor, r.pageId, 'view');
        return host.runRegistrationTransaction(actor, w => {
            const current = row(id);
            w.assertPage(course(current.courseId).indexPageId, 'view');
            w.assertPage(current.pageId, 'view');
            w.assertLibrary(course(current.courseId).libraryId, 'view');
            const reportId = nanoid();
            db.prepare("INSERT INTO course_reports(id,resource_id,actor_id,reason,created_at) VALUES (?,?,?,?,?)").run(reportId, id, actor.userId, text(reason, 2000), clock().toISOString());
            return { reportId, status: 'open' as const };
        });
    }
    async function listReports(actor: Actor, id: string): Promise<ResourceReport[]> {
        const r = row(id);
        await query.queryCourse(actor, r.courseId);
        if (r.status === 'active')
            await host.assertPage(actor, r.pageId, 'view');
        else
            access.assertTeacher(actor.userId,course(r.courseId).libraryId);
        const teacher=access.state(actor.userId,course(r.courseId).libraryId).role==='teacher';
        return db.prepare(`SELECT id,resource_id AS resourceId,actor_id AS actorId,reason,status,created_at AS createdAt,processed_by AS processedBy,processed_at AS processedAt FROM course_reports WHERE resource_id=? ${teacher ? '' : 'AND actor_id=?'} ORDER BY created_at,id`).all(...(teacher ? [id] : [id, actor.userId])) as ResourceReport[];
    }
    async function processReport(actor: Actor, id: string, status: 'resolved' | 'dismissed'): Promise<ResourceReport> {
        if (!['resolved', 'dismissed'].includes(status))
            fail('VALIDATION', '处理状态无效');
        return host.runRegistrationTransaction(actor, w => {
            const report = db.prepare('SELECT resource_id FROM course_reports WHERE id=?').get(id) as {
                resource_id: string;
            } | undefined;
            if (!report)
                fail('NOT_FOUND', '举报不存在');
            w.assertLibrary(course(row(report.resource_id).courseId).libraryId, 'maintain');
            db.prepare('UPDATE course_reports SET status=?,processed_by=?,processed_at=? WHERE id=?').run(status, actor.userId, clock().toISOString(), id);
            return db.prepare('SELECT id,resource_id AS resourceId,actor_id AS actorId,reason,status,created_at AS createdAt,processed_by AS processedBy,processed_at AS processedAt FROM course_reports WHERE id=?').get(id) as ResourceReport;
        });
    }
    async function getHistory(actor: Actor, type: 'course' | 'resource', id: string): Promise<HistorySummary[]> {
        await host.runRegistrationTransaction(actor, w => {
            if (type === 'course') {
                const c = course(id);
                w.assertLibrary(c.libraryId, 'maintain');
                w.assertPage(c.indexPageId, 'view');
            }
            else if (type === 'resource')
                authResource(w, actor, row(id), true);
            else
                fail('VALIDATION', '历史类型无效');
        });
        return db.prepare('SELECT id,entity_type AS entityType,entity_id AS entityId,version,actor_id AS actorId,created_at AS createdAt FROM course_history WHERE entity_type=? AND entity_id=? ORDER BY version DESC').all(type, id) as HistorySummary[];
    }
    async function restoreMetadata(actor: Actor, type: 'course' | 'resource', id: string, target: number, expected: number): Promise<Course | Resource> {
        await getHistory(actor, type, id);
        version(target);
        const h = db.prepare('SELECT after_json FROM course_history WHERE entity_type=? AND entity_id=? AND version=?').get(type, id, target) as {
            after_json: string;
        } | undefined;
        if (!h)
            fail('NOT_FOUND', '历史不存在');
        const old = JSON.parse(h.after_json) as Course & Resource;
        if (type === 'course')
            return updateCourse(actor, id, expected, { name: old.name, grade: old.grade, introduction: old.introduction, coverUrl: old.coverUrl, teacherIds: old.teacherIds,...(old.category?{category:old.category}:{}) });
        const result = await host.runRegistrationTransaction(actor, w => saveResource(w, actor, id, expected, { teacherId: old.teacherId, year: old.year, semester: old.semester, kind: old.kind, title: old.title, sequence: old.sequence, note: old.note,...('week'in old?{week:old.week}:{}),...('lessonDate'in old?{lessonDate:old.lessonDate}:{}) }, true));
        sync.scheduleCourseSync(result.courseId, actor);
        return result;
    }
    async function createTeacher(actor: Actor, libraryId: string, input: {
        name: string;
        pageId?: string | null;
    }): Promise<Teacher> {
        access.assertTeacher(actor.userId,libraryId);
        await host.assertLibrary(actor, libraryId, 'contribute');
        if (input.pageId)
            await host.assertPage(actor, input.pageId, 'view');
        return host.runRegistrationTransaction(actor, w => {
            access.assertTeacher(actor.userId,libraryId);
            w.assertLibrary(libraryId, 'contribute');
            if (input.pageId)
                w.assertPage(input.pageId, 'view');
            const result = { id: nanoid(), libraryId, name: text(input.name, 200), pageId: input.pageId ?? null };
            db.prepare('INSERT INTO course_teachers(id,library_id,name,page_id) VALUES (?,?,?,?)').run(result.id, libraryId, result.name, result.pageId);
            return result;
        });
    }
    async function updateLibrary(actor: Actor, id: string, expected: number, input: LibraryInput): Promise<LibraryDto> {
        admin(actor);
        const assertEffectiveAdmin=()=>{const existing=readConfig(db,id);if(existing?.enabled)access.assertTeacher(actor.userId,id);else if(access.testAccount(actor.userId)&&db.prepare("SELECT 1 FROM course_test_roles WHERE user_id=? AND library_id=? AND target!='teacher'").get(actor.userId,id))fail('FORBIDDEN','当前测试身份不能管理资料库');};
        assertEffectiveAdmin();
        return host.runRegistrationTransaction(actor, () => {
            admin(actor);assertEffectiveAdmin();
            const before = readConfig(db, id);
            if (!Number.isSafeInteger(expected) || expected < 0)
                fail('VALIDATION', '版本无效');
            if (before ? before.version !== expected : expected !== 0)
                fail('CONFLICT', '配置已修改，请刷新后重试');
            if (before && (before.rootSpaceId !== input.rootSpaceId || JSON.stringify(before.gradeSpaceIds) !== JSON.stringify(input.gradeSpaceIds)) && db.prepare('SELECT 1 FROM course_courses WHERE library_id=?').get(id))
                fail('CONFLICT', '已有课程时不能更换空间映射');
            assertPatch(input, ['rootSpaceId', 'gradeSpaceIds', 'enabled', 'maintainerIds', 'attachmentMode']);
            if (typeof input.enabled !== 'boolean' || !input.gradeSpaceIds || typeof input.gradeSpaceIds !== 'object' || Array.isArray(input.gradeSpaceIds) || Object.keys(input.gradeSpaceIds).some(k => !GRADES.includes(k as typeof GRADES[number])) || !Object.values(input.gradeSpaceIds).length || !Array.isArray(input.maintainerIds) || input.maintainerIds.some(user => typeof user !== 'string' || !db.prepare('SELECT 1 FROM users WHERE id=?').get(user)))
                fail('VALIDATION', '配置字段无效');
            const next: LibraryConfig = { id, ...input, attachmentMode: input.attachmentMode ?? before?.attachmentMode ?? 'blocked', version: (before?.version ?? 0) + 1 };
            if (!['blocked', 'verified'].includes(next.attachmentMode))
                fail('VALIDATION', '附件模式无效');
            if (next.attachmentMode === 'verified' && !platformReady)
                fail('PLATFORM_DEPENDENCY', '附件权限平台尚未验证');
            for (const spaceId of [next.rootSpaceId, ...Object.values(next.gradeSpaceIds)])
                if (typeof spaceId !== 'string' || !isApprovedLibrarySpace(next, spaceId))
                    fail('VALIDATION', '空间不是批准的全登录资料库子树');
            const ids = [next.rootSpaceId, ...Object.values(next.gradeSpaceIds)];
            if (new Set(ids).size !== ids.length)
                fail('CONFLICT', '空间映射重复');
            for (const other of db.prepare('SELECT id FROM course_libraries WHERE id!=?').all(id) as {
                id: string;
            }[]) {
                const l = readConfig(db, other.id)!;
                if ([l.rootSpaceId, ...Object.values(l.gradeSpaceIds)].some(space => ids.includes(space)))
                    fail('CONFLICT', '空间已登记到其他资料库');
            }
            db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids,version) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET root_space_id=excluded.root_space_id,grade_space_ids=excluded.grade_space_ids,enabled=excluded.enabled,attachment_mode=excluded.attachment_mode,maintainer_ids=excluded.maintainer_ids,version=excluded.version`).run(id, next.rootSpaceId, JSON.stringify(next.gradeSpaceIds), Number(next.enabled), next.attachmentMode, JSON.stringify(next.maintainerIds), next.version);
            if (before && before.enabled !== next.enabled) {
                const pages = db.prepare('SELECT index_page_id AS id FROM course_courses WHERE library_id=?').all(id) as {
                    id: string;
                }[];
                courseQuota(() => invalidateAffectedCourseIndexes(pages.map(p => p.id), actor));
            }
            const { maintainerIds: _, ...dto } = next;
            return dto;
        });
    }
    return { updateResource, updateCourse, removeResource, reportResource, listReports, processReport, getHistory, restoreMetadata, createTeacher, updateLibrary };
}
export type CourseMaintenanceService = ReturnType<typeof createCourseMaintenanceService>;
