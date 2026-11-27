import type Database from 'better-sqlite3';
import { nanoid } from 'nanoid';
import { COURSE_CATEGORIES, GRADES } from './contracts.js';
import type { Actor, Course, CourseRow, CoursePatch, ResourceRow } from './contracts.js';
import { normalizeCourseName } from './rules.js';

function fail(code: 'VALIDATION' | 'NOT_FOUND' | 'CONFLICT', message: string): never {
  throw Object.assign(new Error(message), { code });
}
function validId(id: string): boolean { return typeof id === 'string' && id.trim().length > 0; }
function assertCourse(db: Database.Database, value: CourseRow): void {
  if (![value.id, value.libraryId, value.indexPageId].every(validId)) fail('VALIDATION', '课程标识无效');
  if (value.normalizedName !== normalizeCourseName(value.name)) fail('VALIDATION', '课程规范名不匹配');
  if(value.category!==undefined&&!COURSE_CATEGORIES.includes(value.category))fail('VALIDATION','课程类别无效');
  if (!GRADES.includes(value.grade) || typeof value.introduction !== 'string'
    || (value.coverUrl !== null && typeof value.coverUrl !== 'string')) fail('VALIDATION', '课程字段无效');
  if (!Array.isArray(value.teacherIds) || !value.teacherIds.every(validId)) fail('VALIDATION', '教师标识无效');
  for (const teacherId of value.teacherIds) {
    if (!db.prepare('SELECT 1 FROM course_teachers WHERE id=? AND library_id=?').get(teacherId, value.libraryId)) fail('VALIDATION', '教师必须属于同一资料库');
  }
  if (!Number.isSafeInteger(value.version) || value.version < 1) fail('VALIDATION', '版本无效');
}
function assertActor(actor: Actor): void { if (!actor || !validId(actor.userId)) fail('VALIDATION', '登记账号无效'); }
function writeTeachers(db: Database.Database, courseId: string, teacherIds: string[]): void {
  db.prepare('DELETE FROM course_course_teachers WHERE course_id=?').run(courseId);
  const insert = db.prepare('INSERT INTO course_course_teachers (course_id,teacher_id) VALUES (?,?)');
  for (const id of new Set(teacherIds)) insert.run(courseId, id);
}
function history(db: Database.Database, actor: Actor, before: Course | null, after: Course): void {
  db.prepare(`INSERT INTO course_history (id,entity_type,entity_id,before_json,after_json,version,actor_id,created_at)
    VALUES (?,'course',?,?,?,?,?,?)`).run(nanoid(), after.id, before ? JSON.stringify(before) : null, JSON.stringify(after), after.version, actor.userId, new Date().toISOString());
}
function toCourse(row: CourseRow): Course {
  const { normalizedName: _, ...dto } = row;
  return dto;
}
export function getCourse(db: Database.Database, id: string): CourseRow | null {
  const row = db.prepare(`SELECT id,library_id AS libraryId,index_page_id AS indexPageId,name,
    normalized_name AS normalizedName,grade,introduction,cover_url AS coverUrl,version,category
    FROM course_courses WHERE id=?`).get(id) as Omit<CourseRow, 'teacherIds'> | undefined;
  if (!row) return null;
  const teachers = db.prepare('SELECT teacher_id AS id FROM course_course_teachers WHERE course_id=? ORDER BY teacher_id').all(id) as { id: string }[];
  return { ...row, teacherIds: teachers.map(t => t.id) };
}
export function createCourseRecord(db: Database.Database, actor: Actor, input: Course & { normalizedName: string }): Course {
  return db.transaction(() => {
    assertActor(actor); assertCourse(db, input);
    if (input.version !== 1) fail('VALIDATION', '新课程版本必须从1开始');
    db.prepare(`INSERT INTO course_courses (id,library_id,index_page_id,name,normalized_name,grade,introduction,cover_url,version)
      VALUES (?,?,?,?,?,?,?,?,1)`).run(input.id, input.libraryId, input.indexPageId, input.name.trim(), input.normalizedName, input.grade, input.introduction, input.coverUrl);
    db.prepare('UPDATE course_courses SET category=? WHERE id=?').run(input.category??'其他',input.id);
    writeTeachers(db, input.id, input.teacherIds);
    const dto = toCourse(getCourse(db, input.id)!);
    history(db, actor, null, dto);
    db.prepare('INSERT INTO course_index_sync (course_id,actor_id) VALUES (?,?)').run(input.id, actor.userId);
    return dto;
  })();
}
export function updateCourse(db: Database.Database, actor: Actor, id: string, expectedVersion: number, patch: CoursePatch): Course {
  return db.transaction(() => {
    assertActor(actor);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) fail('VALIDATION', '预期版本无效');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)
      || Object.keys(patch).some(key => !['name','grade','introduction','coverUrl','teacherIds','category'].includes(key))) fail('VALIDATION', '课程维护字段无效');
    const before = getCourse(db, id);
    if (!before) fail('NOT_FOUND', '课程不存在');
    if (before.version !== expectedVersion) fail('CONFLICT', '课程已修改，请刷新后重试');
    const next: CourseRow = { ...before, ...patch, version: before.version + 1 };
    next.normalizedName = normalizeCourseName(next.name);
    assertCourse(db, next);
    const result = db.prepare(`UPDATE course_courses SET name=?,normalized_name=?,grade=?,introduction=?,cover_url=?,version=version+1
      WHERE id=? AND version=?`).run(next.name.trim(), next.normalizedName, next.grade, next.introduction, next.coverUrl, id, expectedVersion);
    if (!result.changes) fail('CONFLICT', '课程已修改，请刷新后重试');
    db.prepare('UPDATE course_courses SET category=? WHERE id=?').run(next.category??'其他',id);
    writeTeachers(db, id, next.teacherIds);
    const dto = toCourse(getCourse(db, id)!);
    history(db, actor, toCourse(before), dto);
    db.prepare(`UPDATE course_index_sync SET desired_version=desired_version+1,status='pending',attempts=0,next_attempt_at=NULL,actor_id=? WHERE course_id=?`).run(actor.userId, id);
    return dto;
  })();
}
/** Storage rows only. Query layer must authorize and explicitly project public DTOs. */
export function listResourceRows(db: Database.Database, courseId: string): ResourceRow[] {
  return db.prepare(`SELECT id,course_id AS courseId,page_id AS pageId,teacher_id AS teacherId,
    year,semester,kind,title,sequence,note,original_name AS originalName,mime,size_bytes AS sizeBytes,
    download_name AS downloadName,filename,duplicate_key AS duplicateKey,contributor_id AS contributorId,
    created_at AS createdAt,version,status,week,lesson_date AS lessonDate FROM course_resources WHERE course_id=? ORDER BY id`).all(courseId) as ResourceRow[];
}
