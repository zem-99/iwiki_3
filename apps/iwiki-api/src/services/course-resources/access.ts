import type Database from 'better-sqlite3';
import type { CourseGrant, CourseIdentity, CourseRole } from './contracts.js';

export function courseFail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code });
}
/** Semester cutovers are midnight Asia/Shanghai, independent of server timezone. */
export function semesterExpiry(date: Date): string {
  const local = new Date(date.getTime() + 8 * 3600000);
  const y = local.getUTCFullYear(), m = local.getUTCMonth();
  return new Date(`${m < 2 ? y : m < 8 ? y : y + 1}-${m < 2 || m >= 8 ? '03' : '09'}-01T00:00:00+08:00`).toISOString();
}
export class CourseAccess {
  constructor(public readonly db: Database.Database, private readonly isAdmin: (user: string) => boolean = () => false, public readonly clock = () => new Date()) {}
  testAccount(user: string): boolean {
    // Heritage may be initialized after course schema. Never create/copy its whitelist.
    return !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='heritage_test_accounts'").get()
      && !!this.db.prepare('SELECT 1 FROM heritage_test_accounts WHERE userId=?').get(user);
  }
  state(user: string, library: string, options: { allowDisabled?: boolean } = {}): CourseIdentity {
    // Disabled identity reads are reserved for clearing test overrides; permission checks always require an enabled library.
    const l = this.db.prepare('SELECT maintainer_ids FROM course_libraries WHERE id=? AND (enabled=1 OR ?=1)').get(library,options.allowDisabled ? 1 : 0) as {maintainer_ids:string}|undefined;
    if (!l) courseFail('NOT_FOUND','课程资料库不可用');
    const testAccount = this.testAccount(user);
    const test = testAccount ? this.db.prepare('SELECT target,course_id FROM course_test_roles WHERE user_id=? AND library_id=?').get(user,library) as {target:CourseRole;course_id:string|null}|undefined : undefined;
    const grants = this.db.prepare(`SELECT id,user_id AS userId,library_id AS libraryId,role,real_name AS realName,course_id AS courseId,
      teacher_name AS teacherName,expires_at AS expiresAt,revoked_at AS revokedAt FROM course_grants
      WHERE user_id=? AND library_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?) ORDER BY created_at,id`).all(user,library,this.clock().toISOString()) as CourseGrant[];
    const naturalTeacher = grants.some(g => g.role==='teacher') || JSON.parse(l.maintainer_ids).includes(user) || this.isAdmin(user);
    const role: CourseRole = test?.target ?? (naturalTeacher ? 'teacher' : grants.length ? 'assistant' : 'member');
    const effective = test ? test.target==='assistant' && test.course_id ? [{id:'test',userId:user,libraryId:library,role:'assistant' as const,realName:'测试助教',courseId:test.course_id,teacherName:'',expiresAt:semesterExpiry(this.clock()),revokedAt:null}] : [] : grants;
    return {role,grants:effective,testAccount,testTarget:test?.target ?? 'clear',testCourseId:test?.course_id ?? null};
  }
  assertTeacher(user: string, library: string): void { if (this.state(user,library).role!=='teacher') courseFail('FORBIDDEN','需要老师权限'); }
  assertContribute(user: string, library: string): void { if (this.state(user,library).role==='member') courseFail('FORBIDDEN','需要老师或当前课程助教权限'); }
  assertCourse(user: string, courseId: string): void {
    const course=this.db.prepare('SELECT library_id FROM course_courses WHERE id=?').get(courseId) as {library_id:string}|undefined;
    if (!course) courseFail('NOT_FOUND','课程不存在');
    const s=this.state(user,course.library_id);
    if (s.role!=='teacher' && !(s.role==='assistant' && s.grants.some(g=>g.courseId===courseId))) courseFail('FORBIDDEN','需要对应课程的有效助教权限');
  }
  canCourse(user: string, courseId: string): boolean { try {this.assertCourse(user,courseId);return true;} catch(e) {if (['FORBIDDEN','NOT_FOUND'].includes((e as any).code)) return false;throw e;} }
  assertResource(user: string, id: string): void {
    const r=this.db.prepare('SELECT r.course_id,r.contributor_id,r.contributor_role,c.library_id FROM course_resources r JOIN course_courses c ON c.id=r.course_id WHERE r.id=?').get(id) as {course_id:string;contributor_id:string;contributor_role:string;library_id:string}|undefined;
    if (!r) courseFail('NOT_FOUND','资料不存在');
    if(this.state(user,r.library_id).role==='teacher') return;
    this.assertCourse(user,r.course_id);
    if(r.contributor_role!=='assistant') courseFail('FORBIDDEN','助教只能管理本课程助教上传的资料');
  }
}
