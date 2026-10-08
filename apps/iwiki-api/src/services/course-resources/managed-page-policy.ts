import { db } from '../../db/init.js';
import { enqueueWrite } from '../collab/write-queue.js';
import { appendRevision } from '../collab/revision-writer.js';
import { assertSpaceQuota } from '../space-quota.js';
import { deletePageRagChunks } from '../rag-index.js';
import type { Actor, LibraryConfig } from './contracts.js';

export function managedPageError(message = '此文档由课程资料登记管理，请使用课程维护表单修改'): Error & { status: number; code: string } {
  return Object.assign(new Error(message), { status: 409, code: 'CONFLICT' });
}
/** Call only after the host's ordinary authorization check. No client bypass flag. */
export function assertManagedPageMutation(pageId: string, operation: 'content' | 'title' | 'move' | 'restore' | 'collab'): void {
  if (db.prepare('SELECT 1 FROM course_courses WHERE index_page_id=?').get(pageId)
    || (operation === 'title' && db.prepare('SELECT 1 FROM course_resources WHERE page_id=?').get(pageId))) {
    throw managedPageError();
  }
}
/** Preservation preflight, including optional ordinary teacher document references. */
export function assertManagedPagesCanPurge(pageIds: string[]): void {
  const referenced = db.prepare(`SELECT 1 FROM course_courses WHERE index_page_id=?
    UNION ALL SELECT 1 FROM course_resources WHERE page_id=?
    UNION ALL SELECT 1 FROM course_teachers WHERE page_id=? LIMIT 1`);
  if (pageIds.some(id => referenced.get(id,id,id))) {
    throw managedPageError('文档仍有课程资料登记或教师引用，请保留回收站记录并通过维护表单处理；不能永久删除登记历史');
  }
}
export function assertManagedSpacesCanPurge(spaceIds: string[]): void {
  const libraries=db.prepare('SELECT id FROM course_libraries').all() as {id:string}[];
  if (libraries.some(({id}) => {
    const library=readLibraryConfig(id)!;
    return spaceIds.includes(library.rootSpaceId) || Object.values(library.gradeSpaceIds).some(id=>spaceIds.includes(id));
  })) throw managedPageError('空间仍有课程资料库登记，请保留资料库与登记历史，通过维护表单处理');
}
export function readLibraryConfig(id: string): LibraryConfig | null {
  const row = db.prepare(`SELECT id,root_space_id AS rootSpaceId,grade_space_ids AS grades,
    enabled,attachment_mode AS attachmentMode,maintainer_ids AS maintainers,version FROM course_libraries WHERE id=?`).get(id) as
    (Omit<LibraryConfig,'gradeSpaceIds'|'maintainerIds'|'enabled'> & { grades:string; maintainers:string; enabled:number }) | undefined;
  if (!row) return null;
  return { id:row.id,rootSpaceId:row.rootSpaceId,gradeSpaceIds:JSON.parse(row.grades),enabled:Boolean(row.enabled),attachmentMode:row.attachmentMode,maintainerIds:JSON.parse(row.maintainers),version:row.version };
}
/** Approved registration configuration never opens a host space. Recheck the live tree. */
export function isApprovedLibrarySpace(library: LibraryConfig, spaceId: string): boolean {
  const seen = new Set<string>(); let current: string | null = spaceId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const row = db.prepare('SELECT parent_id,visibility,is_personal FROM spaces WHERE id=?').get(current) as {parent_id:string|null;visibility:string;is_personal:number}|undefined;
    if (!row || row.visibility !== 'public' || row.is_personal) return false;
    if (current === library.rootSpaceId) return true;
    current = row.parent_id;
  }
  return false;
}
/** Module reads must use this in addition to ordinary host permissions, even if hooks failed. */
export function isManagedPageAvailable(pageId: string): boolean {
  const course = db.prepare(`SELECT c.library_id,c.grade,c.index_page_id,r.status FROM course_courses c
    LEFT JOIN course_resources r ON r.course_id=c.id AND r.page_id=?
    WHERE c.index_page_id=? OR r.page_id=?`).get(pageId,pageId,pageId) as {library_id:string;grade:keyof LibraryConfig['gradeSpaceIds'];index_page_id:string;status:string|null}|undefined;
  if (!course) return true;
  const library = readLibraryConfig(course.library_id);
  const target = library?.gradeSpaceIds[course.grade];
  if (!library?.enabled || !target || !isApprovedLibrarySpace(library,target) || course.status === 'removed') return false;
  const page = db.prepare('SELECT space_id,deleted_at FROM pages WHERE id=?').get(pageId) as {space_id:string;deleted_at:string|null}|undefined;
  const index = db.prepare('SELECT space_id,deleted_at FROM pages WHERE id=?').get(course.index_page_id) as {space_id:string;deleted_at:string|null}|undefined;
  return Boolean(page && index && !page.deleted_at && !index.deleted_at && page.space_id===target && index.space_id===target);
}
/**
 * 一次读查询内复用的受管文档快照。
 *
 * `isManagedPageAvailable` 每次判定要读库 5～6 次（含空间树上溯），而课程列表与资料广场
 * 会为**每一份资料**判定一次，于是读路径按资料数线性放大。这里把同一批数据一次性装进内存，
 * 判定逻辑与 `isManagedPageAvailable` 完全一致，只是不再重复读同一批行。
 *
 * 只装载判定真正会用到的页：登记索引页 + 登记资料页；不扫描全表。
 *
 * 快照只是读路径优化：装载阶段出现任何异常都退化为逐条 `isManagedPageAvailable`
 * （判定语义逐字相同，只是慢），避免真实数据里的边缘情况影响鉴权本身。
 */
export type ManagedPageSnapshot = { isAvailable(pageId: string): boolean };
function chunk(values: string[], size = 400): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}
export function createManagedPageSnapshot(): ManagedPageSnapshot {
  try {
    return buildManagedPageSnapshot();
  } catch {
    return { isAvailable: pageId => isManagedPageAvailable(pageId) };
  }
}
function buildManagedPageSnapshot(): ManagedPageSnapshot {
  const libraries = new Map<string, LibraryConfig>();
  for (const { id } of db.prepare('SELECT id FROM course_libraries').all() as { id: string }[]) {
    const library = readLibraryConfig(id);
    if (library) libraries.set(id, library);
  }
  const approval = new Map<string, boolean>();
  const approvedOf = (library: LibraryConfig, spaceId: string): boolean => {
    const key = `${library.id}\u0000${spaceId}`;
    const hit = approval.get(key);
    if (hit !== undefined) return hit;
    const value = isApprovedLibrarySpace(library, spaceId);
    approval.set(key, value);
    return value;
  };
  // 页 → 登记归属。索引页优先：一个页同时是索引页与资料页在模块内不会发生，
  // 真出现时旧实现的 `SELECT ... WHERE index_page_id=? OR page_id=?` 结果本身也是未定义的。
  const registered = new Map<string, { libraryId: string; grade: keyof LibraryConfig['gradeSpaceIds']; indexPageId: string; status: string | null }>();
  const rows = db.prepare(`SELECT c.library_id AS libraryId,c.grade,c.index_page_id AS indexPageId,
    r.page_id AS resourcePageId,r.status FROM course_courses c LEFT JOIN course_resources r ON r.course_id=c.id`).all() as
    { libraryId: string; grade: keyof LibraryConfig['gradeSpaceIds']; indexPageId: string; resourcePageId: string | null; status: string | null }[];
  for (const row of rows) {
    if (!registered.has(row.indexPageId))
      registered.set(row.indexPageId, { libraryId: row.libraryId, grade: row.grade, indexPageId: row.indexPageId, status: null });
    if (row.resourcePageId && !registered.has(row.resourcePageId))
      registered.set(row.resourcePageId, { libraryId: row.libraryId, grade: row.grade, indexPageId: row.indexPageId, status: row.status });
  }
  const pages = new Map<string, { spaceId: string; deletedAt: string | null }>();
  const wanted = [...registered.keys()];
  for (const group of chunk(wanted)) {
    const placeholders = group.map(() => '?').join(',');
    for (const row of db.prepare(`SELECT id,space_id AS spaceId,deleted_at AS deletedAt FROM pages WHERE id IN (${placeholders})`).all(...group) as
      { id: string; spaceId: string; deletedAt: string | null }[])
      pages.set(row.id, { spaceId: row.spaceId, deletedAt: row.deletedAt });
  }
  return {
    isAvailable(pageId: string): boolean {
      const entry = registered.get(pageId);
      if (!entry) return true;
      const library = libraries.get(entry.libraryId);
      const target = library?.gradeSpaceIds[entry.grade];
      if (!library?.enabled || !target || !approvedOf(library, target) || entry.status === 'removed') return false;
      const page = pages.get(pageId);
      const index = pages.get(entry.indexPageId);
      return Boolean(page && index && !page.deletedAt && !index.deletedAt && page.spaceId === target && index.spaceId === target);
    },
  };
}
/** Public projection sources cannot inherit the triggering actor's privileged access. */
export function isSharedAudiencePage(pageId: string): boolean {
  const row=db.prepare(`SELECT p.visibility,p.published,p.deleted_at,s.visibility AS space_visibility,s.is_personal
    FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=?`).get(pageId) as
    {visibility:string;published:number|null;deleted_at:string|null;space_visibility:string;is_personal:number}|undefined;
  // Host public/non-personal spaces admit all logged-in readers independently of grants.
  // Host permissions do not inherit a private ancestor's gate into an explicitly public space.
  return Boolean(row && !row.deleted_at && row.published!==0 && row.visibility==='public'
    && row.space_visibility==='public' && !row.is_personal && isManagedPageAvailable(pageId));
}
export function isManagedIndex(pageId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM course_courses WHERE index_page_id=?').get(pageId));
}
/** Historical generated text can contain sources whose access has since been withdrawn. */
export function assertManagedIndexHistoryReadable(pageId: string): void {
  if (isManagedIndex(pageId)) throw managedPageError('课程索引历史正文包含动态资料引用，请通过课程维护表单查看登记历史');
}
function affectedCourses(pageIds: string[]): string[] {
  const find=db.prepare(`SELECT id FROM course_courses WHERE index_page_id=?
    UNION SELECT course_id FROM course_resources WHERE page_id=?
    UNION SELECT ct.course_id FROM course_course_teachers ct JOIN course_teachers t ON t.id=ct.teacher_id WHERE t.page_id=?
    UNION SELECT r.course_id FROM course_resources r JOIN course_teachers t ON t.id=r.teacher_id WHERE t.page_id=?`);
  return [...new Set(pageIds.flatMap(id=>(find.all(id,id,id,id) as {id:string}[]).map(row=>row.id)))];
}
/** Caller encloses the source mutation and this helper in the same synchronous transaction. */
export function invalidateAffectedCourseIndexes(pageIds: string[],actor: Actor | undefined): void {
  const courseIds=affectedCourses(pageIds);
  if (!courseIds.length) return;
  if (!actor || !db.prepare('SELECT 1 FROM users WHERE id=?').get(actor.userId)) {
    throw managedPageError('课程索引安全更新需要真实操作账号，修改未保存');
  }
  for (const id of courseIds) {
    const course=db.prepare(`SELECT c.name,c.index_page_id,p.space_id,p.content,p.deleted_at
      FROM course_courses c JOIN pages p ON p.id=c.index_page_id WHERE c.id=?`).get(id) as
      {name:string;index_page_id:string;space_id:string;content:string;deleted_at:string|null}|undefined;
    if (!course) continue;
    if (!course.deleted_at) {
      const name=course.name.replace(/[\r\n]/g,' ').replace(/[\\`*_{}[\]()<>#!|]/g,'\\$&');
      const placeholder=`# ${name}\n\n## 任教老师\n\n## 学习资料\n\n> 索引待同步。`;
      assertSpaceQuota(course.space_id,{bytes:Math.max(0,Buffer.byteLength(placeholder,'utf8')-Buffer.byteLength(course.content,'utf8'))});
      if (course.content!==placeholder) appendRevision(course.index_page_id,actor.userId,placeholder);
    }
    // Delete while the host ACL/location transaction is still open; stale jobs cannot repopulate it.
    deletePageRagChunks(course.index_page_id);
    db.prepare(`UPDATE course_index_sync SET desired_version=desired_version+1,status='pending',attempts=0,next_attempt_at=NULL,actor_id=? WHERE course_id=?`).run(actor.userId,id);
  }
}
function accessFingerprint(pageId: string): string {
  const page=db.prepare('SELECT space_id,parent_id,visibility,published,deleted_at,editor_id FROM pages WHERE id=?').get(pageId) as {space_id:string}|undefined;
  const registered=Boolean(db.prepare('SELECT 1 FROM course_courses WHERE index_page_id=? UNION ALL SELECT 1 FROM course_resources WHERE page_id=? LIMIT 1').get(pageId,pageId));
  const spaces: unknown[]=[];const seen=new Set<string>();let id=page?.space_id;
  while (id && !seen.has(id)) {
    seen.add(id);const space=db.prepare('SELECT id,parent_id,visibility,is_personal,owner_id FROM spaces WHERE id=?').get(id) as {parent_id:string|null}|undefined;
    // Only registered locations inherit approved-library ancestry. Ordinary teacher docs use the host's own-space gate.
    spaces.push([registered ? space : {...space,parent_id:undefined},
      db.prepare('SELECT user_id FROM space_allowed_users WHERE space_id=? ORDER BY user_id').all(id),
      db.prepare('SELECT team_id,access_role FROM space_allowed_teams WHERE space_id=? ORDER BY team_id').all(id)]);
    id=registered ? (space?.parent_id ?? undefined) : undefined;
  }
  return JSON.stringify([page,spaces,
    db.prepare('SELECT user_id FROM page_allowed_users WHERE page_id=? ORDER BY user_id').all(pageId),
    db.prepare('SELECT team_id,access_role FROM page_allowed_teams WHERE page_id=? ORDER BY team_id').all(pageId),
    db.prepare('SELECT user_id FROM page_editors WHERE page_id=? ORDER BY user_id').all(pageId)]);
}
/** Reuses a surrounding transaction as a savepoint; never enqueues or yields. */
export function runHostPageAccessMutation<T>(actor: Actor | undefined,pageIds: string[],mutate:()=>T): T {
  return db.transaction(()=>{
    const before=new Map(pageIds.map(id=>[id,accessFingerprint(id)]));
    const result=mutate();
    invalidateAffectedCourseIndexes(pageIds.filter(id=>before.get(id)!==accessFingerprint(id)),actor);
    return result;
  })();
}
export function runHostSpaceAccessMutation<T>(actor: Actor | undefined,spaceId:string,mutate:()=>T): T {
  const seen=new Set<string>([spaceId]);const spaces=db.prepare('SELECT id,parent_id FROM spaces').all() as {id:string;parent_id:string|null}[];
  let grew=true;while(grew){grew=false;for(const space of spaces) if(space.parent_id && seen.has(space.parent_id) && !seen.has(space.id)){seen.add(space.id);grew=true;}}
  const pages=[...seen].flatMap(id=>(db.prepare('SELECT id FROM pages WHERE space_id=?').all(id) as {id:string}[]).map(row=>row.id));
  return runHostPageAccessMutation(actor,pages,mutate);
}
/** Async convenience only; native mutation sites must invalidate synchronously before returning. */
export function onHostPageRemoved(pageId: string,actor: Actor): Promise<void> {
  return enqueueWrite(()=>db.transaction(()=>invalidateAffectedCourseIndexes([pageId],actor))());
}
