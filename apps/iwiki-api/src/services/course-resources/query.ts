import { GRADES, RESOURCE_KINDS } from './contracts.js';
import type { PlazaQuery, PlazaResult } from './contracts.js';
import type Database from 'better-sqlite3';
import { db as nativeDb } from '../../db/init.js';
import { getUserById, getSpaceRow, getGrantedPageIds, mapPage, mapSpace, canViewPage } from '../permission.js';
import type { Actor, CourseHost, Course, CourseRow, Resource, ResourceRow, Teacher, LibraryConfig, LibraryDto, Grade, CourseDetail, CourseContext, CourseSearchResult } from './contracts.js';
import { getCourse, listResourceRows } from './repository.js';
import { buildDownloadName, compareResources } from './rules.js';
export function moduleFailure(code: string, message: string): never {
    throw Object.assign(new Error(message), { code });
}
export function readConfig(db: Database.Database, id: string): LibraryConfig | null {
    const row = db.prepare('SELECT * FROM course_libraries WHERE id=?').get(id) as {
        id: string;
        root_space_id: string;
        grade_space_ids: string;
        enabled: number;
        attachment_mode: 'blocked' | 'verified';
        maintainer_ids: string;
        version: number;
    } | undefined;
    return row ? { id: row.id, rootSpaceId: row.root_space_id, gradeSpaceIds: JSON.parse(row.grade_space_ids), enabled: Boolean(row.enabled), attachmentMode: row.attachment_mode, maintainerIds: JSON.parse(row.maintainer_ids), version: row.version } : null;
}
export function courseDto({ normalizedName: _, ...dto }: CourseRow): Course {
    return dto;
}
/** Recompute the derived name on every read. Original attachment identity stays stored. */
export function resourceDto(db: Database.Database, row: ResourceRow): Resource {
    const { filename: _, duplicateKey: __, ...dto } = row;
    const course = getCourse(db, row.courseId);
    if (!course)
        moduleFailure('NOT_FOUND', '资料不存在');
    const teacher = row.teacherId ? db.prepare('SELECT name FROM course_teachers WHERE id=? AND library_id=?').get(row.teacherId, course.libraryId) as {
        name: string;
    } | undefined : null;
    return { ...dto, downloadName: buildDownloadName(course.name, teacher?.name ?? null, row, row.originalName) };
}
export function indexState(db: Database.Database, id: string): 'synced' | 'pending' {
    const row = db.prepare('SELECT status,desired_version,applied_version FROM course_index_sync WHERE course_id=?').get(id) as {
        status: string;
        desired_version: number;
        applied_version: number;
    } | undefined;
    return row?.status === 'synced' && row.desired_version === row.applied_version ? 'synced' : 'pending';
}
function authorizationFailure(error: unknown): boolean {
    return ['NOT_FOUND', 'FORBIDDEN'].includes((error as {
        code?: string;
    })?.code ?? '');
}
export function createCourseQueryService({ db, host }: {
    db: Database.Database;
    host: CourseHost;
}) {
    /** Identity only: native-readable registered indexes stay read-only when module access closes.
     * Native permission helpers use the host database; never mix them with an injected database.
     */
    function readonlyIndexContext(actor: Actor, spaceId: string, pageId?: string): CourseContext | null {
        if (!pageId || db !== nativeDb)
            return null;
        const user = getUserById(actor.userId);
        if (!user)
            return null;
        const row = db.prepare('SELECT p.*,c.id AS registeredCourseId FROM course_courses c JOIN pages p ON p.id=c.index_page_id WHERE c.index_page_id=? AND p.space_id=?').get(pageId, spaceId) as (Parameters<typeof mapPage>[0] & { registeredCourseId: string }) | undefined;
        if (!row || row.deleted_at)
            return null;
        const space = getSpaceRow(spaceId);
        if (!space || !canViewPage(mapPage(row), mapSpace(space), user.id, getGrantedPageIds(user.id), user.role))
            return null;
        return { library: null, courseId: row.registeredCourseId, kind: 'course', resourceId: null, canMaintain: false };
    }
    async function getLibrary(actor: Actor, id: string): Promise<LibraryDto> {
        await host.assertLibrary(actor, id, 'view');
        const library = readConfig(db, id);
        if (!library?.enabled)
            moduleFailure('NOT_FOUND', '资料库不可用');
        const { maintainerIds: _, ...dto } = library;
        return dto;
    }
    async function canMaintain(actor: Actor, id: string): Promise<boolean> {
        try {
            await host.assertLibrary(actor, id, 'maintain');
            return true;
        }
        catch (e) {
            if (authorizationFailure(e))
                return false;
            throw e;
        }
    }
    async function authorizedCourse(actor: Actor, id: string): Promise<CourseRow> {
        const c = getCourse(db, id);
        if (!c)
            moduleFailure('NOT_FOUND', '课程不存在');
        await getLibrary(actor, c.libraryId);
        await host.assertPage(actor, c.indexPageId, 'view');
        return c;
    }
    async function listTeachers(actor: Actor, libraryId: string, q = ''): Promise<Teacher[]> {
        await getLibrary(actor, libraryId);
        const rows = db.prepare('SELECT id,library_id AS libraryId,name,page_id AS pageId FROM course_teachers WHERE library_id=? ORDER BY name,id').all(libraryId) as Teacher[];
        const out: Teacher[] = [];
        for (const row of rows) {
            if (!row.name.normalize('NFKC').includes(q.normalize('NFKC').trim()))
                continue;
            let pageId = row.pageId;
            if (pageId)
                try {
                    await host.assertPage(actor, pageId, 'view');
                }
                catch (e) {
                    if (!authorizationFailure(e))
                        throw e;
                    pageId = null;
                }
            out.push({ ...row, pageId });
        }
        return out;
    }
    async function queryCourse(actor: Actor, id: string): Promise<CourseDetail> {
        const c = await authorizedCourse(actor, id);
        const teachers = (await listTeachers(actor, c.libraryId)).filter(t => c.teacherIds.includes(t.id));
        const resources: Resource[] = [];
        for (const r of listResourceRows(db, id)) {
            if (r.status !== 'active')
                continue;
            try {
                await host.assertPage(actor, r.pageId, 'view');
                resources.push(resourceDto(db, r));
            }
            catch (e) {
                if (!authorizationFailure(e))
                    throw e;
            }
        }
        return { course: courseDto(c), teachers, resources: resources.sort(compareResources), indexSync: indexState(db, id), canMaintain: await canMaintain(actor, c.libraryId) };
    }
    async function listCourses(actor: Actor, id: string, grade?: Grade): Promise<Course[]> {
        await getLibrary(actor, id);
        const rows = db.prepare('SELECT id FROM course_courses WHERE library_id=? ORDER BY normalized_name,id').all(id) as {
            id: string;
        }[];
        const out: Course[] = [];
        for (const row of rows) {
            try {
                const c = await authorizedCourse(actor, row.id);
                if (grade ? c.grade === grade : ['大一', '大二', '大三'].includes(c.grade))
                    out.push(courseDto(c));
            }
            catch (e) {
                if (!authorizationFailure(e))
                    throw e;
            }
        }
        return out;
    }
    async function searchLibrary(actor: Actor, id: string, q: string): Promise<CourseSearchResult> {
        await getLibrary(actor, id);
        const key = q.normalize('NFKC').trim().toLocaleLowerCase();
        const out: CourseSearchResult = { courses: [], resources: [] };
        const matches = (s: string) => s.normalize('NFKC').toLocaleLowerCase().includes(key);
        for (const { id: courseId } of db.prepare('SELECT id FROM course_courses WHERE library_id=? ORDER BY normalized_name,id').all(id) as {
            id: string;
        }[]) {
            let d: CourseDetail;
            try {
                d = await queryCourse(actor, courseId);
            }
            catch (e) {
                if (authorizationFailure(e))
                    continue;
                throw e;
            }
            const courseMatch = matches(d.course.name) || d.teachers.some(t => matches(t.name));
            const resources = d.resources.filter(r => courseMatch || matches(r.title) || matches(r.note) || d.teachers.some(t => t.id === r.teacherId && matches(t.name)));
            if (courseMatch || resources.length)
                out.courses.push(d.course);
            for (const r of resources)
                out.resources.push({ ...r, courseName: d.course.name, indexPageId: d.course.indexPageId });
        }
        return out;
    }
    async function getPlaza(actor: Actor, id: string, options: PlazaQuery = {}): Promise<PlazaResult> {
        const { q = '', grade = '', kind = '', limit = 20, offset = 0 } = options;
        if (typeof q !== 'string' || q.length > 1000 ||
            (grade && !GRADES.includes(grade)) || (kind && !RESOURCE_KINDS.includes(kind)) ||
            !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0)
            moduleFailure('VALIDATION', '资料筛选条件无效');
        // Reuse the per-course and per-page authorization before counting or paginating.
        const result = await searchLibrary(actor, id, q);
        const courses = new Map(result.courses.map(course => [course.id, course]));
        const resources = result.resources.flatMap(resource => {
            const course = courses.get(resource.courseId);
            return course && (!grade || course.grade === grade) && (!kind || resource.kind === kind)
                ? [{ ...resource, grade: course.grade }] : [];
        }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
        return { resources: resources.slice(offset, offset + limit), total: resources.length };
    }
    async function getContext(actor: Actor, spaceId: string, pageId?: string): Promise<CourseContext> {
        const empty: CourseContext = { library: null, courseId: null, kind: null, resourceId: null, canMaintain: false };
        for (const { id } of db.prepare('SELECT id FROM course_libraries ORDER BY id').all() as {
            id: string;
        }[]) {
            const config = readConfig(db, id)!;
            if (config.rootSpaceId !== spaceId && !Object.values(config.gradeSpaceIds).includes(spaceId))
                continue;
            let library: LibraryDto;
            try {
                library = await getLibrary(actor, id);
            }
            catch (e) {
                if (authorizationFailure(e))
                    continue;
                throw e;
            }
            const base = { ...empty, library, kind: 'library' as const, canMaintain: await canMaintain(actor, id) };
            if (!pageId)
                return base;
            const row = db.prepare(`SELECT c.id AS courseId,NULL AS resourceId,'course' AS kind FROM course_courses c JOIN pages p ON p.id=c.index_page_id WHERE c.library_id=? AND c.index_page_id=? AND p.space_id=? UNION ALL SELECT c.id,r.id,'resource' FROM course_resources r JOIN course_courses c ON c.id=r.course_id JOIN pages p ON p.id=r.page_id WHERE c.library_id=? AND r.page_id=? AND p.space_id=? AND r.status='active'`).get(id, pageId, spaceId, id, pageId, spaceId) as {
                courseId: string;
                resourceId: string | null;
                kind: 'course' | 'resource';
            } | undefined;
            if (!row)
                return readonlyIndexContext(actor, spaceId, pageId) ?? { ...base, kind: null };
            try {
                await authorizedCourse(actor, row.courseId);
                await host.assertPage(actor, pageId, 'view');
                return { ...base, ...row };
            }
            catch (e) {
                if (authorizationFailure(e))
                    return readonlyIndexContext(actor, spaceId, pageId) ?? { ...base, kind: null };
                throw e;
            }
        }
        return readonlyIndexContext(actor, spaceId, pageId) ?? empty;
    }
    async function authorizedResource(actor: Actor, id: string): Promise<{
        resource: ResourceRow;
        library: LibraryDto;
    }> {
        const found = db.prepare('SELECT course_id FROM course_resources WHERE id=?').get(id) as {
            course_id: string;
        } | undefined;
        if (!found)
            moduleFailure('NOT_FOUND', '资料不存在');
        const c = await authorizedCourse(actor, found.course_id);
        const library = await getLibrary(actor, c.libraryId);
        const resource = listResourceRows(db, c.id).find(value => value.id === id && value.status === 'active');
        if (!resource)
            moduleFailure('NOT_FOUND', '资料不存在');
        await host.assertPage(actor, resource.pageId, 'view');
        return { resource, library };
    }
    /** Current authorized metadata DTO, also used for T3 precheck/replay responses.
     * Metadata browsing does not require a verified attachment download mode.
     */
    async function queryResource(actor: Actor, id: string): Promise<Resource> {
        return resourceDto(db, (await authorizedResource(actor, id)).resource);
    }
    /** Server-only attachment lookup; never serialize its ResourceRow to an HTTP response.
     * T7 re-runs this before delivery and compares id/version/filename/sizeBytes.
     * Platform.resolveAuthorized independently proves the actual file binding and access.
     */
    async function resolveDownloadResource(actor: Actor, id: string): Promise<{
        resource: ResourceRow;
        library: LibraryDto;
    }> {
        const { resource, library } = await authorizedResource(actor, id);
        if (library.attachmentMode !== 'verified')
            moduleFailure('PLATFORM_DEPENDENCY', '附件权限平台尚未验证');
        return { resource: { ...resource, ...resourceDto(db, resource) }, library };
    }
    return { getPlaza, getLibrary, canMaintain, authorizedCourse, listTeachers, queryCourse, listCourses, searchLibrary, getContext, queryResource, resolveDownloadResource };
}
export type CourseQueryService = ReturnType<typeof createCourseQueryService>;
