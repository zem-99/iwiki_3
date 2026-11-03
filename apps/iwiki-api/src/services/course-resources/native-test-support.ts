/** Synthetic fixtures only. Never imported from production services. */
import type Database from 'better-sqlite3';
export function enrollFixtureUsers(db:Database.Database):void{
 db.prepare("INSERT OR IGNORE INTO org_members(org_id,user_id,role,created_at) SELECT 'org-sse',id,'member','2026-11-02' FROM users").run();
}
export function grantFixtureTeacher(db:Database.Database,user:string,library:string):void{
 db.prepare("INSERT OR IGNORE INTO course_grants(id,user_id,library_id,role,real_name,granted_by,created_at) VALUES (?,?,?,'teacher','测试老师',?,'2026-11-02')").run(`fixture-${library}-${user}`,user,library,user);
}
export function grantFixtureAssistant(db:Database.Database,user:string,library:string,course:string):void{
 db.prepare("INSERT OR IGNORE INTO course_grants(id,user_id,library_id,role,real_name,course_id,teacher_name,expires_at,granted_by,created_at) VALUES (?,?,?,'assistant','测试助教',?,'测试任课老师','2099-03-01T00:00:00.000Z',?,'2026-11-02')").run(`fixture-${course}-${user}`,user,library,course,user);
}
