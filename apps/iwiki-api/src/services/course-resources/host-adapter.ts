import { CourseAccess } from './access.js';
import { nanoid } from 'nanoid';
import { db } from '../../db/init.js';
import { broadcastCatalogChange, broadcastPageMetaChange } from '../../websocket-server-new.js';
import { buildAccessContext, canViewPageInContext, canEditPage, canCreateInSpace, getSpaceRow, getUserById, mapPage, mapPageForList, mapSpace, recordPageEditors } from '../permission.js';
import { isPlatformAdmin } from '../platform-admin.js';
import { assertSpaceQuota, getSpaceQuotaInfo } from '../space-quota.js';
import { normalizeMarkdownContent } from '../markdown-normalize.js';
import { appendRevision, ensureInitialRevision } from '../collab/revision-writer.js';
import { enqueueWrite } from '../collab/write-queue.js';
import { emitRagEvent } from '../rag-outbox.js';
import { getCourse, listResourceRows } from './repository.js';
import { readLibraryConfig, isApprovedLibrarySpace, isManagedPageAvailable, isSharedAudiencePage, invalidateAffectedCourseIndexes } from './managed-page-policy.js';
import type { Actor, CourseHostScope, Grade, Course, CourseHost, LibraryConfig, RegistrationWriter, Resource, Teacher } from './contracts.js';

type DocumentInput = Parameters<RegistrationWriter['createDocument']>[0];
export type IndexRenderContext = { documentPaths: Record<string,string> };
type IndexRenderer = (course: Course, teachers: Teacher[], resources: Resource[], context?: IndexRenderContext) => string;
type PageRow = Parameters<typeof mapPage>[0];
function fail(code: 'NOT_FOUND'|'FORBIDDEN'|'CONFLICT'|'VALIDATION', message: string): never {
  throw Object.assign(new Error(message), { code, status: code==='NOT_FOUND'?404:code==='FORBIDDEN'?403:code==='CONFLICT'?409:400 });
}
// The known quota helper's only controlled 403 is a quota rejection. This wrapper
// is never used around ordinary host authorization or arbitrary platform calls.
export function courseQuota<T>(check: () => T): T {
  try { return check(); }
  catch (error) {
    if ((error as {status?:number}).status === 403 && !(error as {code?:string}).code) {
      throw Object.assign(new Error('空间配额不足'), {code:'LIMIT_EXCEEDED'});
    }
    throw error;
  }
}
function assertActor(actor: Actor, scope?: CourseHostScope): void {
  if (!actor) fail('NOT_FOUND','资料库不可用');
  if (scope?.knownActors?.has(actor.userId)) return;
  if (!getUserById(actor.userId)) fail('NOT_FOUND','资料库不可用');
  scope?.knownActors?.add(actor.userId);
}
/** 课件自由贡献例外：课程板块对普通登录用户保持可贡献（三层模型里唯一不收口的直通通道；
 *  维护/迁移等高权限动作已在上游由 maintain 断言把关）。 */
function canContributeCourse(spaceId: string, userId: string): boolean {
  const row = getSpaceRow(spaceId);
  if (!row) return false;
  const space = mapSpace(row);
  if (canCreateInSpace(space, userId)) return true;
  return space.visibility === 'public' && !space.isPersonal;
}

function assertLibrarySync(actor: Actor, id: string, action: 'view'|'contribute'|'maintain', scope?: CourseHostScope): LibraryConfig {
  assertActor(actor,scope);
  const library=readLibraryConfig(id);
  if (!library?.enabled || !Object.keys(library.gradeSpaceIds).length || !isApprovedLibrarySpace(library,library.rootSpaceId)
    || Object.values(library.gradeSpaceIds).some(spaceId => !isApprovedLibrarySpace(library,spaceId))) fail('NOT_FOUND','资料库不可用');
  const root=getSpaceRow(library.rootSpaceId);
  // 读查询把访问上下文复用一次即可：重建要跑 8 次全局查询，逐资料重建是广场慢的主因。
  const context=scope?.access ?? buildAccessContext({id:actor.userId});
  if (!root || !context.visibleSpaceIds.has(library.rootSpaceId)) fail('NOT_FOUND','资料库不可用');
  if(action==='maintain') new CourseAccess(db,isPlatformAdmin).assertTeacher(actor.userId,id);
  if(action==='contribute') new CourseAccess(db,isPlatformAdmin).assertContribute(actor.userId,id);
  if (action!=='view' && !canContributeCourse(root.id,actor.userId)) fail('NOT_FOUND','资料库不可用');
  return library;
}
function assertPageSync(actor: Actor, pageId: string, action: 'view'|'edit', scope?: CourseHostScope): PageRow {
  assertActor(actor,scope);
  const row=db.prepare('SELECT * FROM pages WHERE id=?').get(pageId) as PageRow|undefined;
  if (!row || !(scope?.managedPages ? scope.managedPages.isAvailable(pageId) : isManagedPageAvailable(pageId))) fail('NOT_FOUND','文档不存在');
  // 批量路径直接复用访问上下文里的权限映射：`mapPage` 每篇文档还要查一次
  // 编辑者账号与协作者，`mapPageForList` 用的正是上下文里已装好的同一批数据，
  // 判定字段（visibility / published / editorId / allowedUserIds / editorUserIds / deletedAt）完全一致。
  const context=scope?.access ?? buildAccessContext({id:actor.userId});
  const page=scope?.access ? mapPageForList(row,context) : mapPage(row);
  let space=context.spaceMap.get(page.spaceId);
  if (!space) { const raw=getSpaceRow(page.spaceId); if (raw) space=mapSpace(raw); }
  if (!space || !canViewPageInContext(page,space,context) || (action==='edit' && !canEditPage(page,space,actor.userId))) fail('NOT_FOUND','文档不存在');
  return row;
}
function approvedDocumentSpace(actor: Actor, spaceId: string): void {
  const ids=db.prepare('SELECT id FROM course_libraries WHERE enabled=1').all() as {id:string}[];
  const approved=ids.some(({id}) => {
    const library=readLibraryConfig(id)!;
    if (!Object.values(library.gradeSpaceIds).includes(spaceId)) return false;
    try { assertLibrarySync(actor,id,'contribute'); return true; } catch { return false; }
  });
  const space=getSpaceRow(spaceId);
  if (!approved || !space || !canContributeCourse(spaceId,actor.userId)) fail('NOT_FOUND','资料库不可用');
}
function createDocumentSync(actor: Actor, input: DocumentInput): {pageId:string;revision:number} {
  if (!input || !['course-index','resource'].includes(input.purpose) || typeof input.title!=='string' || !input.title.trim() || typeof input.markdown!=='string') fail('VALIDATION','文档字段无效');
  approvedDocumentSpace(actor,input.spaceId);
  const content=normalizeMarkdownContent(input.markdown);
  courseQuota(() => assertSpaceQuota(input.spaceId,{pages:1,bytes:Buffer.byteLength(content,'utf8')}));
  const pageId=`page-${nanoid(8)}`; const now=new Date().toISOString().slice(0,10);
  db.prepare(`INSERT INTO pages (id,space_id,parent_id,title,content,visibility,editor_id,view_count,updated_at,editor_mode,published,collab_mode,page_type,page_config,allow_all_edit,permission_mode)
    VALUES (?,?,NULL,?,?,'public',?,0,?,'markdown',1,'normal','md','{}',0,'custom')`).run(pageId,input.spaceId,input.title.trim(),content,actor.userId,now);
  recordPageEditors(pageId,actor.userId,actor.userId);
  db.prepare('UPDATE spaces SET updated_at=? WHERE id=?').run(now,input.spaceId);
  return {pageId,revision:ensureInitialRevision(pageId,actor.userId)};
}
function updateResourceTitleSync(actor: Actor,resourceId:string,title:string): string {
  const resource=db.prepare('SELECT course_id,page_id,status,contributor_id FROM course_resources WHERE id=?').get(resourceId) as {course_id:string;page_id:string;status:string;contributor_id:string}|undefined;
  const course=resource && getCourse(db,resource.course_id);
  if (!resource || !course || resource.status!=='active') fail('NOT_FOUND','资料不存在');
  assertLibrarySync(actor,course.libraryId,'view');
  assertPageSync(actor,resource.page_id,'view');
  new CourseAccess(db,isPlatformAdmin).assertResource(actor.userId,resourceId);
  if (typeof title!=='string' || !title.trim()) fail('VALIDATION','标题不能为空');
  db.prepare('UPDATE pages SET title=?,updated_at=? WHERE id=?').run(title.trim(),new Date().toISOString().slice(0,10),resource.page_id);
  return resource.page_id;
}
/** Private module relocation; the caller commits the matching metadata CAS in this transaction. */
function relocateCourseDocumentsSync(actor: Actor, courseId: string, targetGrade: Grade): {
    pages: string[];
    oldSpace: string;
    newSpace: string;
} {
    const course = getCourse(db, courseId);
    if (!course)
        fail('NOT_FOUND', '课程不存在');
    const library = assertLibrarySync(actor, course.libraryId, 'maintain');
    assertPageSync(actor, course.indexPageId, 'view');
    const oldSpace = library.gradeSpaceIds[course.grade], newSpace = library.gradeSpaceIds[targetGrade];
    if (!oldSpace || !newSpace || !isApprovedLibrarySpace(library, newSpace))
        fail('VALIDATION', '年级没有可用资料空间');
    const target = getSpaceRow(newSpace);
    if (!target || !canContributeCourse(target.id, actor.userId))
        fail('NOT_FOUND', '资料库不可用');
    const pageIds = [course.indexPageId, ...listResourceRows(db, courseId).map(r => r.pageId)];
    const set = new Set(pageIds);
    for (const id of pageIds) {
        const row = db.prepare('SELECT space_id,parent_id FROM pages WHERE id=?').get(id) as {
            space_id: string;
            parent_id: string | null;
        } | undefined;
        if (!row || row.space_id !== oldSpace)
            fail('CONFLICT', '登记文档位置已改变，请先核对资料位置');
        if (row.parent_id && !set.has(row.parent_id))
            fail('CONFLICT', '登记文档有外部父文档，请先处理文档关系');
        for (const child of db.prepare('SELECT id FROM pages WHERE parent_id=?').all(id) as {
            id: string;
        }[])
            if (!set.has(child.id))
                fail('CONFLICT', '登记文档有普通子文档，请先处理文档关系');
    }
    for (const id of pageIds)
        db.prepare('UPDATE pages SET space_id=?,updated_at=? WHERE id=?').run(newSpace, new Date().toISOString().slice(0, 10), id);
    const affectedIndexes = new Set<string>();
    const affected = db.prepare(`SELECT index_page_id AS id FROM course_courses WHERE index_page_id=? OR id IN (
    SELECT course_id FROM course_resources WHERE page_id=? UNION SELECT ct.course_id FROM course_course_teachers ct JOIN course_teachers t ON t.id=ct.teacher_id WHERE t.page_id=? UNION SELECT r.course_id FROM course_resources r JOIN course_teachers t ON t.id=r.teacher_id WHERE t.page_id=?)`);
    for (const id of pageIds)
        for (const row of affected.all(id, id, id, id) as {
            id: string;
        }[])
            affectedIndexes.add(row.id);
    courseQuota(() => invalidateAffectedCourseIndexes(pageIds, actor));
    // Native invalidation can alter multiple referenced indexes. Compare actual final usage,
    // including soft trash, against all relevant ancestors. Root usage has no invented delta.
    for (const spaceId of new Set([oldSpace, newSpace, ...[...affectedIndexes].map(id => (db.prepare('SELECT space_id FROM pages WHERE id=?').get(id) as {
            space_id: string;
        }).space_id)])) {
        const info = getSpaceQuotaInfo(spaceId);
        for (const entry of [info, ...info.inherited])
            if ((entry.limits.maxPages !== null && entry.usage.pages > entry.limits.maxPages) || (entry.limits.maxBytes !== null && entry.usage.bytes > entry.limits.maxBytes)) {
                throw Object.assign(new Error('目标空间配额不足，年级迁移未保存'), { code: 'LIMIT_EXCEEDED' });
            }
    }
    return { pages: [...new Set([...pageIds, ...affectedIndexes])], oldSpace, newSpace };
}
function notifyPage(pageId: string): void {
  const row=db.prepare('SELECT * FROM pages WHERE id=?').get(pageId) as PageRow|undefined;
  if (!row || row.deleted_at) return;
  emitRagEvent('page', row.id);
  broadcastCatalogChange(row.space_id,row.parent_id);
  broadcastPageMetaChange(row.id);
}
export class CourseHostAdapter implements CourseHost {
  // Renderer is owned by the server composition root, never request input.
  constructor(private readonly renderIndex: IndexRenderer) {}
  async assertLibrary(actor: Actor,libraryId: string,action: 'view'|'contribute'|'maintain',scope?: CourseHostScope): Promise<void> {assertLibrarySync(actor,libraryId,action,scope);}
  async assertPage(actor: Actor,pageId:string,action:'view'|'edit',scope?: CourseHostScope): Promise<void> {assertPageSync(actor,pageId,action,scope);}
  createDocument(actor: Actor,input: DocumentInput): Promise<{pageId:string;revision:number}> {
    return this.runRegistrationTransaction(actor,writer=>writer.createDocument(input));
  }
  async runRegistrationTransaction<T>(actor: Actor,fn:(writer:RegistrationWriter)=>T): Promise<T> {
    const changed=new Set<string>();const catalogs=new Set<string>();
    const result=await enqueueWrite(() => db.transaction(() => {
      assertActor(actor); let active=true;
      const ensureActive=() => {if (!active) fail('CONFLICT','登记写入器已结束');};
      const writer:RegistrationWriter={
        assertLibrary:(id,action)=>{ensureActive();assertLibrarySync(actor,id,action);},
        assertPage:(id,action)=>{ensureActive();assertPageSync(actor,id,action);},
        updateResourceTitle:(id,title)=>{ensureActive();changed.add(updateResourceTitleSync(actor,id,title));},
        relocateCourseDocuments:(id,grade)=>{ensureActive();const moved=relocateCourseDocumentsSync(actor,id,grade);moved.pages.forEach(page=>changed.add(page));catalogs.add(moved.oldSpace);catalogs.add(moved.newSpace);},
        createDocument:input=>{ensureActive();const page=createDocumentSync(actor,input);changed.add(page.pageId);return page;},
      };
      try {
        const value=fn(writer);
        if (value && typeof (value as {then?:unknown}).then==='function') {
          // Consume a possible rejection from an invalid async callback; revoke its writer below.
          void Promise.resolve(value).catch(()=>undefined);
          fail('VALIDATION','登记事务回调必须同步 (synchronous)');
        }
        return value;
      } finally {active=false;}
    }).immediate());
    for (const id of changed) notifyPage(id);
    for (const spaceId of catalogs) broadcastCatalogChange(spaceId,null);
    return result;
  }
  async writeIndex(input: {courseId:string;actor:Actor;expectedCourseVersion:number;expectedProjectionVersion:number}): Promise<{revision:number}> {
    const result=await enqueueWrite(() => db.transaction(() => {
      const course=getCourse(db,input.courseId);if (!course) fail('NOT_FOUND','课程不存在');
      assertLibrarySync(input.actor,course.libraryId,'contribute');
      new CourseAccess(db,isPlatformAdmin).assertCourse(input.actor.userId,course.id);
      const row=assertPageSync(input.actor,course.indexPageId,'view');
      const sync=db.prepare('SELECT desired_version FROM course_index_sync WHERE course_id=?').get(course.id) as {desired_version:number}|undefined;
      if (course.version!==input.expectedCourseVersion || sync?.desired_version!==input.expectedProjectionVersion) fail('CONFLICT','课程投影已修改，请重试');
      const context:IndexRenderContext={documentPaths:{}};
      const addPath=(pageId:string) => {
        if (!isSharedAudiencePage(pageId)) fail('NOT_FOUND','文档不能公开到课程索引');
        const p=assertPageSync(input.actor,pageId,'view');
        context.documentPaths[pageId]=`/space/${encodeURIComponent(p.space_id)}/page/${encodeURIComponent(pageId)}`;
      };
      addPath(course.indexPageId);
      const teachers=(db.prepare(`SELECT id,library_id AS libraryId,name,page_id AS pageId FROM course_teachers WHERE id IN (SELECT teacher_id FROM course_course_teachers WHERE course_id=?) ORDER BY id`).all(course.id) as Teacher[]).map(t=>{
        if (!t.pageId) return t;
        try {addPath(t.pageId);return t;} catch {return {...t,pageId:null};}
      });
      const resources:Resource[]=listResourceRows(db,course.id).filter(r=>{
        if (r.status!=='active') return false;
        try {addPath(r.pageId);return true;} catch {return false;}
      }).map(({filename:_,duplicateKey:__,...dto})=>dto);
      const content=normalizeMarkdownContent(this.renderIndex(course,teachers,resources,context));
      courseQuota(() => assertSpaceQuota(row.space_id,{bytes:Math.max(0,Buffer.byteLength(content,'utf8')-Buffer.byteLength(row.content,'utf8'))}));
      const {newRevNo}=appendRevision(row.id,input.actor.userId,content);
      db.prepare('UPDATE pages SET title=? WHERE id=?').run(course.name,row.id);
      return {pageId:row.id,revision:newRevNo};
    }).immediate());
    notifyPage(result.pageId); return {revision:result.revision};
  }
  async updateResourceTitle(actor:Actor,resourceId:string,title:string):Promise<void> {
    await this.runRegistrationTransaction(actor,writer=>writer.updateResourceTitle(resourceId,title));
  }
}
