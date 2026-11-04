import { nanoid } from 'nanoid';
import { CourseAccess, courseFail as fail, semesterExpiry } from './access.js';
import { COURSE_CATEGORIES, GRADES } from './contracts.js';
import type { CourseApplication, CourseGrant, CourseHost, CourseRole, CourseRow, Grade } from './contracts.js';
import { normalizeCourseName } from './rules.js';
import { createCourseRecord, getCourse, updateCourse } from './repository.js';
import { renderCourseIndex } from './projection.js';

const applicationSelect=`SELECT id,user_id AS userId,library_id AS libraryId,role,real_name AS realName,course_name AS courseName,teacher_name AS teacherName,grade,category,status,reason,created_at AS createdAt,reviewed_at AS reviewedAt,version FROM course_applications`;
export function requiredText(v:unknown,max=200): string { if(typeof v!=='string'||!v.trim()||v.trim().length>max) fail('VALIDATION','请填写完整的申请信息'); return v.trim(); }
export class CourseMembership {
  constructor(public readonly access:CourseAccess,private readonly host:CourseHost){}
  private get db(){return this.access.db;}
  applications(user:string,library:string,all=false):CourseApplication[]{
    if(all)this.access.assertTeacher(user,library);
    // 待审队列（all=true）排除教师本人的申请：后端禁止自审（review 内 FORBIDDEN），展示只会造成"点了没反应"。
    // 测试账号（与组织传承库共用名单）例外：一人分饰多角时本人申请也要入队，否则单账号测不了审核闭环
    // ——表现为"切到老师后看不到申请"（2026-11 验收反馈）。
    const excludeSelf=all&&!this.access.testAccount(user);
    const scope=all?`AND status='pending'${excludeSelf?' AND user_id<>?':''}`:'AND user_id=?';
    return this.db.prepare(applicationSelect+` WHERE library_id=? ${scope} ORDER BY created_at DESC,id LIMIT 200`).all(...(all&&excludeSelf?[library,user]:all?[library]:[library,user])) as CourseApplication[];
  }
  async apply(user:string,library:string,input:Record<string,unknown>):Promise<CourseApplication>{
    await this.host.assertLibrary({userId:user},library,'view');
    const role=input.role;if(role!=='teacher'&&role!=='assistant')fail('VALIDATION','申请身份无效');
    const realName=requiredText(input.realName,80);
    const courseName=role==='assistant'?requiredText(input.courseName):'';
    const teacherName=role==='assistant'?requiredText(input.teacherName,80):'';
    const grade=role==='assistant'?input.grade:'其他',category=role==='assistant'?input.category:'其他';
    if(!GRADES.includes(grade as Grade)||!COURSE_CATEGORIES.includes(category as any))fail('VALIDATION','请选择年级和课程类别');
    const existing=this.applications(user,library).find(a=>a.status==='pending'&&a.role===role&&normalizeCourseName(a.courseName||'老师')===normalizeCourseName(courseName||'老师'));
    if(existing)fail('CONFLICT','相同申请正在审核，请勿重复提交');
    const id=nanoid();
    this.db.prepare('INSERT INTO course_applications(id,user_id,library_id,role,real_name,course_name,teacher_name,grade,category,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(id,user,library,role,realName,courseName,teacherName,grade,category,this.access.clock().toISOString());
    return this.db.prepare(applicationSelect+' WHERE id=?').get(id) as CourseApplication;
  }
  async review(user:string,id:string,input:{status:unknown;expectedVersion:unknown;reason?:unknown}):Promise<CourseApplication>{
    if(!['approved','rejected'].includes(input.status as string)||!Number.isSafeInteger(input.expectedVersion))fail('VALIDATION','审核信息无效');
    const reason=input.reason===undefined?'':requiredText(input.reason,1000);
    return this.host.runRegistrationTransaction({userId:user},writer=>{
      const a=this.db.prepare(applicationSelect+' WHERE id=?').get(id) as CourseApplication|undefined;
      if(!a)fail('NOT_FOUND','申请不存在');
      this.access.assertTeacher(user,a.libraryId);writer.assertLibrary(a.libraryId,'view');
      // 自审禁止仅对非测试账号生效：身份切换不换 userId，堵死自审等于堵死单账号测试闭环
      // （与党务板块 decideApplication 同一口径，2026-11 验收反馈）。
      if(a.userId===user&&!this.access.testAccount(user))fail('FORBIDDEN','不能审核自己的身份申请');
      if(a.status!=='pending'||a.version!==input.expectedVersion)fail('CONFLICT','申请已处理，请刷新');
      const now=this.access.clock().toISOString();
      if(input.status==='approved'){
        let courseId:string|null=null;
        if(a.role==='assistant'){
          const existing=this.db.prepare('SELECT id FROM course_courses WHERE library_id=? AND normalized_name=?').get(a.libraryId,normalizeCourseName(a.courseName)) as {id:string}|undefined;
          let course=existing?getCourse(this.db,existing.id)!:null;
          if(!course){
            const config=this.db.prepare('SELECT grade_space_ids FROM course_libraries WHERE id=?').get(a.libraryId) as {grade_space_ids:string};
            const spaceId=JSON.parse(config.grade_space_ids)[a.grade];
            if(!spaceId)fail('VALIDATION','该年级尚未配置课程空间');
            const c:CourseRow={id:nanoid(),libraryId:a.libraryId,indexPageId:'',name:a.courseName,normalizedName:normalizeCourseName(a.courseName),grade:a.grade,category:a.category,introduction:'',coverUrl:null,teacherIds:[],version:1};
            c.indexPageId=writer.createDocument({spaceId,title:c.name,markdown:renderCourseIndex(c,[],[]),purpose:'course-index'}).pageId;
            createCourseRecord(this.db,{userId:user},c);course=getCourse(this.db,c.id)!;
          }
          writer.assertPage(course.indexPageId,'view');courseId=course.id;
          const t=this.db.prepare('SELECT id FROM course_teachers WHERE library_id=? AND name=? ORDER BY id LIMIT 1').get(a.libraryId,a.teacherName) as {id:string}|undefined;
          const teacherId=t?.id??nanoid();
          if(!t)this.db.prepare('INSERT INTO course_teachers(id,library_id,name) VALUES (?,?,?)').run(teacherId,a.libraryId,a.teacherName);
          if(!course.teacherIds.includes(teacherId))updateCourse(this.db,{userId:user},course.id,course.version,{teacherIds:[...course.teacherIds,teacherId]});
          this.db.prepare('INSERT OR IGNORE INTO course_saved_courses(user_id,course_id,created_at) VALUES (?,?,?)').run(a.userId,course.id,now);
        }
        this.db.prepare('UPDATE course_grants SET revoked_at=? WHERE user_id=? AND library_id=? AND role=? AND course_id IS ? AND revoked_at IS NULL').run(now,a.userId,a.libraryId,a.role,courseId);
        this.db.prepare('INSERT INTO course_grants(id,user_id,library_id,role,real_name,course_id,teacher_name,expires_at,granted_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(nanoid(),a.userId,a.libraryId,a.role,a.realName,courseId,a.teacherName,a.role==='assistant'?semesterExpiry(this.access.clock()):null,user,now);
      }
      this.db.prepare('UPDATE course_applications SET status=?,reason=?,reviewed_at=?,reviewed_by=?,version=version+1 WHERE id=? AND version=?').run(input.status,reason,now,user,id,a.version);
      this.db.prepare('INSERT INTO course_messages(id,user_id,library_id,title,created_at) VALUES (?,?,?,?,?)').run(nanoid(),a.userId,a.libraryId,`${a.role==='teacher'?'老师':'助教'}申请${input.status==='approved'?'已通过':'未通过'}${reason?'：'+reason:''}`,now);
      return this.db.prepare(applicationSelect+' WHERE id=?').get(id) as CourseApplication;
    });
  }
  assistants(user:string,library:string):CourseGrant[]{
    this.access.assertTeacher(user,library);
    return this.db.prepare(`SELECT id,user_id AS userId,library_id AS libraryId,role,real_name AS realName,course_id AS courseId,teacher_name AS teacherName,expires_at AS expiresAt,revoked_at AS revokedAt FROM course_grants WHERE library_id=? AND role='assistant' AND revoked_at IS NULL AND expires_at>? ORDER BY real_name,id`).all(library,this.access.clock().toISOString()) as CourseGrant[];
  }
  async revoke(user:string,id:string):Promise<void>{
    await this.host.runRegistrationTransaction({userId:user},writer=>{
      const g=this.db.prepare('SELECT * FROM course_grants WHERE id=?').get(id) as any;
      if(!g)fail('NOT_FOUND','任职不存在');this.access.assertTeacher(user,g.library_id);writer.assertLibrary(g.library_id,'view');
      if(g.role!=='assistant')fail('VALIDATION','此入口只撤销助教权限');
      this.db.prepare('UPDATE course_grants SET revoked_at=? WHERE id=? AND revoked_at IS NULL').run(this.access.clock().toISOString(),id);
      this.db.prepare('INSERT INTO course_messages(id,user_id,library_id,title,created_at) VALUES (?,?,?,?,?)').run(nanoid(),g.user_id,g.library_id,'你的助教权限已撤销，已上传资料仍保留。',this.access.clock().toISOString());
    });
  }
  switchRole(user:string,library:string,input:{target:unknown;courseId?:unknown}){
    if(!this.access.testAccount(user))fail('FORBIDDEN','此账号未开通测试身份切换');
    if(!['clear','teacher','assistant','member'].includes(input.target as string))fail('VALIDATION','测试身份无效');
    const identityOptions={allowDisabled:input.target==='clear'};
    this.access.state(user,library,identityOptions);
    let courseId:string|null=null;
    if(input.target==='assistant'){
      courseId=requiredText(input.courseId);
      if(!this.db.prepare('SELECT 1 FROM course_courses WHERE id=? AND library_id=?').get(courseId,library))fail('VALIDATION','请选择本资料库课程');
    }
    if(input.target==='clear')this.db.prepare('DELETE FROM course_test_roles WHERE user_id=? AND library_id=?').run(user,library);
    else this.db.prepare('INSERT INTO course_test_roles(user_id,library_id,target,course_id) VALUES (?,?,?,?) ON CONFLICT(user_id,library_id) DO UPDATE SET target=excluded.target,course_id=excluded.course_id').run(user,library,input.target as CourseRole,courseId);
    return this.access.state(user,library,identityOptions);
  }
}
