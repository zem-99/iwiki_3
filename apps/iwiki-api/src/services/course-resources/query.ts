import { searchTerms,matchesTerms } from './search.js';
import { CourseAccess } from './access.js';
import { isPlatformAdmin } from '../platform-admin.js';
import { GRADES, RESOURCE_KINDS } from './contracts.js';
import type { PlazaQuery, PlazaResult } from './contracts.js';
import type Database from 'better-sqlite3';
import { db as nativeDb } from '../../db/init.js';
import { buildAccessContext, getUserById, getSpaceRow, getGrantedPageIds, mapPage, mapSpace, canViewPage } from '../permission.js';
import type { Actor, CourseHost, CourseHostScope, Course, CourseRow, Resource, ResourceRow, Teacher, LibraryConfig, LibraryDto, Grade, CourseDetail, CourseContext, CourseSearchResult } from './contracts.js';
import { createManagedPageSnapshot } from './managed-page-policy.js';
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
/** 批量读路径已经握有课程与教师姓名时，用它跳过逐资料的重复查库（默认仍自行解析）。 */
export type KnownResourceOwner = { course: CourseRow; teacherName: string | null };
export function resourceDto(db: Database.Database, row: ResourceRow, known?: KnownResourceOwner): Resource {
    const { filename: _, duplicateKey: __, ...dto } = row;
    const course = known ? known.course : getCourse(db, row.courseId);
    if (!course)
        moduleFailure('NOT_FOUND', '资料不存在');
    const teacherName = known ? known.teacherName : row.teacherId ? (db.prepare('SELECT name FROM course_teachers WHERE id=? AND library_id=?').get(row.teacherId, course.libraryId) as {
        name: string;
    } | undefined)?.name ?? null : null;
    return { ...dto, downloadName: buildDownloadName(course.name, teacherName, row, row.originalName) };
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
    /**
     * 一次读查询的共享句柄。
     *
     * 旧实现把鉴权写成了"逐资料/逐教师"的形式：每份资料会重建访问上下文
     * （8 次全局查询）+ 受管文档判定（5～6 次读库）+ 课程/教师姓名各一次。
     * 40 门课 480 份资料时 `/libraries/:id/resources` 要到 786 ms（见
     * scripts/bench-course-query.ts）。这里在入口装一次、沿调用链传递，
     * 判定语义与逐条调用完全一致。
     *
     * `managedPages` 用取值器惰性装载：只有真正会做文档鉴权的接口才付这份成本，
     * `/context` 这类只读配置的接口不受影响。教师名册按 libraryId 记忆一次。
     */
    type QueryScope = CourseHostScope & {
        teachers: Map<string, Teacher[]>;
        /** libraryId → 已通过的库配置；批量路径里同一个库只判定一次。 */
        libraries: Map<string, LibraryDto>;
        /** libraryId → 维护权判定结果（含否定）。 */
        maintainable: Map<string, boolean>;
    };
    function queryScope(actor: Actor): QueryScope {
        let managedPages: ReturnType<typeof createManagedPageSnapshot> | undefined;
        return {
            access: buildAccessContext({ id: actor.userId }),
            get managedPages() { return (managedPages ??= createManagedPageSnapshot()); },
            knownActors: new Set<string>(),
            teachers: new Map(),
            libraries: new Map(),
            maintainable: new Map(),
        };
    }
    /** 供批量读路径复用同一份上下文；不传则按单次调用自建。 */
    function scopeOf(actor: Actor, scope?: QueryScope): QueryScope {
        return scope ?? queryScope(actor);
    }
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
    async function getLibrary(actor: Actor, id: string, outerScope?: QueryScope): Promise<LibraryDto> {
        const scope = scopeOf(actor, outerScope);
        const hit = scope.libraries.get(id);
        if (hit)
            return hit;
        await host.assertLibrary(actor, id, 'view', scope);
        const library = readConfig(db, id);
        if (!library?.enabled)
            moduleFailure('NOT_FOUND', '资料库不可用');
        const { maintainerIds: _, ...dto } = library;
        scope.libraries.set(id, dto);
        return dto;
    }
    async function canMaintain(actor: Actor, id: string, outerScope?: QueryScope): Promise<boolean> {
        const scope = scopeOf(actor, outerScope);
        const hit = scope.maintainable.get(id);
        if (hit !== undefined)
            return hit;
        let value: boolean;
        try {
            await host.assertLibrary(actor, id, 'maintain', scope);
            value = true;
        }
        catch (e) {
            if (!authorizationFailure(e))
                throw e;
            value = false;
        }
        scope.maintainable.set(id, value);
        return value;
    }
    async function authorizedCourse(actor: Actor, id: string, scope: QueryScope): Promise<CourseRow> {
        const c = getCourse(db, id);
        if (!c)
            moduleFailure('NOT_FOUND', '课程不存在');
        await getLibrary(actor, c.libraryId, scope);
        await host.assertPage(actor, c.indexPageId, 'view', scope);
        return c;
    }
    /** 未按 q 过滤的已授权教师名册：批量路径里同一资料库只解析一次。 */
    async function authorizedTeachers(actor: Actor, libraryId: string, scope: QueryScope): Promise<Teacher[]> {
        const hit = scope.teachers.get(libraryId);
        if (hit)
            return hit;
        const value = await readTeachers(actor, libraryId, '', scope);
        scope.teachers.set(libraryId, value);
        return value;
    }
    async function readTeachers(actor: Actor, libraryId: string, q: string, scope: QueryScope): Promise<Teacher[]> {
        const rows = db.prepare('SELECT id,library_id AS libraryId,name,page_id AS pageId FROM course_teachers WHERE library_id=? ORDER BY name,id').all(libraryId) as Teacher[];
        const key = q.normalize('NFKC').trim();
        const out: Teacher[] = [];
        for (const row of rows) {
            if (key && !row.name.normalize('NFKC').includes(key))
                continue;
            let pageId = row.pageId;
            if (pageId)
                try {
                    await host.assertPage(actor, pageId, 'view', scope);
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
    async function listTeachers(actor: Actor, libraryId: string, q = ''): Promise<Teacher[]> {
        const scope = queryScope(actor);
        await getLibrary(actor, libraryId, scope);
        // 带 q 时先按姓名过滤再鉴权（与旧行为一致）；不带 q 时走记忆化名册。
        return q ? readTeachers(actor, libraryId, q, scope) : authorizedTeachers(actor, libraryId, scope);
    }
    async function queryCourse(actor: Actor, id: string, outerScope?: QueryScope): Promise<CourseDetail> {
        const scope = scopeOf(actor, outerScope);
        const c = await authorizedCourse(actor, id, scope);
        const roster = await authorizedTeachers(actor, c.libraryId, scope);
        const teacherNames = new Map(roster.map(t => [t.id, t.name]));
        const teachers = roster.filter(t => c.teacherIds.includes(t.id));
        const resources: Resource[] = [];
        for (const r of listResourceRows(db, id)) {
            if (r.status !== 'active')
                continue;
            try {
                await host.assertPage(actor, r.pageId, 'view', scope);
                resources.push(resourceDto(db, r, { course: c, teacherName: r.teacherId ? teacherNames.get(r.teacherId) ?? null : null }));
            }
            catch (e) {
                if (!authorizationFailure(e))
                    throw e;
            }
        }
        const identity=new CourseAccess(db,isPlatformAdmin).state(actor.userId,c.libraryId);
        const canUpload=identity.role==='teacher'||identity.role==='assistant'&&identity.grants.some(g=>g.courseId===c.id);
        const assistantIds=identity.role==='assistant'&&canUpload?new Set((db.prepare("SELECT id FROM course_resources WHERE course_id=? AND contributor_role='assistant' AND status='active'").all(c.id) as {id:string}[]).map(r=>r.id)):new Set<string>();
        const manageableResourceIds=resources.filter(r=>identity.role==='teacher'||assistantIds.has(r.id)).map(r=>r.id);
        return { course: {...courseDto(c),teacherNames:teachers.map(t=>t.name),resourceCount:resources.length,updatedAt:resources.map(r=>r.createdAt).sort().at(-1)??null}, teachers, resources: resources.sort(compareResources), indexSync: indexState(db, id), canMaintain: await canMaintain(actor, c.libraryId, scope), canUpload,manageableResourceIds };
    }
    async function listCourses(actor: Actor, id: string, grade?: Grade): Promise<Course[]> {
        const scope = queryScope(actor);
        await getLibrary(actor, id, scope);
        const rows = db.prepare('SELECT id FROM course_courses WHERE library_id=? ORDER BY normalized_name,id').all(id) as {
            id: string;
        }[];
        const out: Course[] = [];
        for (const row of rows) {
            try {
                const c = await authorizedCourse(actor, row.id, scope);
                if (!grade || c.grade === grade)
                    out.push((await queryCourse(actor,c.id,scope)).course);
            }
            catch (e) {
                if (!authorizationFailure(e))
                    throw e;
            }
        }
        return out;
    }
    async function searchLibrary(actor: Actor, id: string, q: string, outerScope?: QueryScope, includeCourseResources=false, grade: Grade | '' = ''): Promise<CourseSearchResult> {
        const scope = scopeOf(actor, outerScope);
        await getLibrary(actor, id, scope);
        const terms=searchTerms(q);
        const out: CourseSearchResult = { courses: [], resources: [] };
        for (const { id: courseId, grade: courseGrade } of db.prepare('SELECT id,grade FROM course_courses WHERE library_id=? ORDER BY normalized_name,id').all(id) as {
            id: string;
            grade: Grade;
        }[]) {
            // 年级范围过滤：板块内搜索不得泄漏其他年级的课程（测试 #22）。
            if (grade && courseGrade !== grade)
                continue;
            let d: CourseDetail;
            try {
                d = await queryCourse(actor, courseId, scope);
            }
            catch (e) {
                if (authorizationFailure(e))
                    continue;
                throw e;
            }
            const context=[d.course.name,d.course.grade,d.course.category??'',...d.teachers.map(t=>t.name)].join(' ');
            const courseMatch=matchesTerms(context,terms);
            const resources=d.resources.filter(r=>(!terms.length||includeCourseResources||!courseMatch)&&matchesTerms(`${context} ${r.title} ${r.note} ${r.kind} ${r.originalName}`,terms));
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
        const result = await searchLibrary(actor, id, q, queryScope(actor),true, grade);
        const courses = new Map(result.courses.map(course => [course.id, course]));
        const resources = result.resources.flatMap(resource => {
            const course = courses.get(resource.courseId);
            return course && (!grade || course.grade === grade) && (!kind || resource.kind === kind)
                ? [{ ...resource, grade: course.grade }] : [];
        }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
        return { resources: resources.slice(offset, offset + limit), total: resources.length };
    }
    async function getContext(actor: Actor, spaceId: string, pageId?: string): Promise<CourseContext> {
        const scope = queryScope(actor);
        const empty: CourseContext = { library: null, courseId: null, kind: null, resourceId: null, canMaintain: false };
        for (const { id } of db.prepare('SELECT id FROM course_libraries ORDER BY id').all() as {
            id: string;
        }[]) {
            const config = readConfig(db, id)!;
            if (config.rootSpaceId !== spaceId && !Object.values(config.gradeSpaceIds).includes(spaceId))
                continue;
            let library: LibraryDto;
            try {
                library = await getLibrary(actor, id, scope);
            }
            catch (e) {
                if (authorizationFailure(e))
                    continue;
                throw e;
            }
            const base = { ...empty, library, kind: 'library' as const, canMaintain: await canMaintain(actor, id, scope), identity: new CourseAccess(db,isPlatformAdmin).state(actor.userId,id) };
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
                await authorizedCourse(actor, row.courseId, scope);
                await host.assertPage(actor, pageId, 'view', scope);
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
    async function authorizedResource(actor: Actor, id: string, outerScope?: QueryScope): Promise<{
        resource: ResourceRow;
        library: LibraryDto;
    }> {
        const scope = scopeOf(actor, outerScope);
        const found = db.prepare('SELECT course_id FROM course_resources WHERE id=?').get(id) as {
            course_id: string;
        } | undefined;
        if (!found)
            moduleFailure('NOT_FOUND', '资料不存在');
        const c = await authorizedCourse(actor, found.course_id, scope);
        const library = await getLibrary(actor, c.libraryId, scope);
        const resource = listResourceRows(db, c.id).find(value => value.id === id && value.status === 'active');
        if (!resource)
            moduleFailure('NOT_FOUND', '资料不存在');
        await host.assertPage(actor, resource.pageId, 'view', scope);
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
