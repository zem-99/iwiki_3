import { nanoid } from 'nanoid';
import type Database from 'better-sqlite3';
import { CourseAccess, courseFail as fail } from './access.js';
import { CourseMembership, requiredText } from './membership.js';
import type { CourseLesson, CourseProfile, CourseHost, Resource, Semester } from './contracts.js';
import { SEMESTERS } from './contracts.js';
import type { CourseQueryService } from './query.js';
import { pushNotificationToUser } from '../../websocket-server-new.js';

export class CourseActivity {
  constructor(private access:CourseAccess,private membership:CourseMembership,private query:CourseQueryService,private host:CourseHost){}
  private get db(){return this.access.db;}
  async profile(user:string,library:string):Promise<CourseProfile>{
    const courses=await this.query.listCourses({userId:user},library);
    const identity=this.access.state(user,library);
    const visible=new Map<string,Resource>();
    const downloads=this.db.prepare(`SELECT h.resource_id FROM course_download_history h JOIN course_resources r ON r.id=h.resource_id JOIN course_courses c ON c.id=r.course_id WHERE user_id=? AND c.library_id=? ORDER BY h.created_at DESC LIMIT 100`).all(user,library) as {resource_id:string}[];
    const candidates=this.db.prepare(`SELECT r.id FROM course_resources r JOIN course_courses c ON c.id=r.course_id WHERE c.library_id=? AND r.status='active'
      AND r.contributor_id=? ORDER BY r.created_at DESC LIMIT 100`).all(library,user) as {id:string}[];
    for(const id of new Set([...candidates.map(r=>r.id),...downloads.map(h=>h.resource_id)]))try{visible.set(id,await this.query.queryResource({userId:user},id));}catch(e){if(!['FORBIDDEN','NOT_FOUND'].includes((e as any).code))throw e;}

    const comments=this.db.prepare(`SELECT cm.id,cm.content,cm.page_id AS pageId,cm.created_at AS createdAt,r.title,r.id AS resourceId FROM page_comments cm JOIN course_resources r ON r.page_id=cm.page_id JOIN course_courses c ON c.id=r.course_id WHERE cm.user_id=? AND c.library_id=? AND r.status='active' ORDER BY cm.created_at DESC LIMIT 100`).all(user,library) as Array<CourseProfile['comments'][number]&{resourceId:string}>;
    const admitted:CourseProfile['comments']=[];
    for(const c of comments)try{await this.query.queryResource({userId:user},c.resourceId);const {resourceId:_,...dto}=c;admitted.push(dto);}catch(e){if(!['NOT_FOUND','FORBIDDEN'].includes((e as any).code))throw e;}
    const saved=this.db.prepare('SELECT course_id FROM course_saved_courses WHERE user_id=?').all(user) as {course_id:string}[];
    const u=this.db.prepare('SELECT id,name,avatar_url AS avatarUrl FROM users WHERE id=?').get(user) as CourseProfile['user'];
    const messages:CourseProfile['messages']=[];
    for(const m of this.db.prepare('SELECT id,title,page_id AS pageId,created_at AS createdAt,read_at AS readAt FROM course_messages WHERE user_id=? AND library_id=? ORDER BY created_at DESC,id LIMIT 100').all(user,library) as CourseProfile['messages']){if(m.pageId){try{await this.host.assertPage({userId:user},m.pageId,'view');}catch(e){if(['NOT_FOUND','FORBIDDEN'].includes((e as any).code))continue;throw e;}}messages.push(m);}
    return {identity,user:u,courses,savedCourseIds:saved.filter(s=>courses.some(c=>c.id===s.course_id)).map(s=>s.course_id),applications:this.membership.applications(user,library),pending:identity.role==='teacher'?this.membership.applications(user,library,true):[],assistants:identity.role==='teacher'?this.membership.assistants(user,library):[],uploads:[...visible.values()].filter(r=>r.contributorId===user),downloads:downloads.flatMap(d=>visible.has(d.resource_id)?[visible.get(d.resource_id)!]:[]),comments:admitted,messages};
  }
  async saveCourse(user:string,id:string,saved:unknown){
    if(typeof saved!=='boolean')fail('VALIDATION','收藏状态无效');
    await this.query.queryCourse({userId:user},id);
    if(saved)this.db.prepare('INSERT OR IGNORE INTO course_saved_courses(user_id,course_id,created_at) VALUES (?,?,?)').run(user,id,this.access.clock().toISOString());
    else this.db.prepare('DELETE FROM course_saved_courses WHERE user_id=? AND course_id=?').run(user,id);
    return {saved};
  }
  readMessages(user:string,library:string){this.access.state(user,library);this.db.prepare('UPDATE course_messages SET read_at=? WHERE user_id=? AND library_id=? AND read_at IS NULL').run(this.access.clock().toISOString(),user,library);return {read:true};}
  async download(user:string,ids:unknown){
    if(!Array.isArray(ids)||!ids.length||ids.length>20||ids.some(id=>typeof id!=='string'))fail('VALIDATION','下载资料无效');
    for(const id of ids)await this.query.resolveDownloadResource({userId:user},id);
    this.db.transaction(()=>{for(const id of ids)this.db.prepare('INSERT INTO course_download_history(user_id,resource_id,created_at) VALUES (?,?,?) ON CONFLICT(user_id,resource_id) DO UPDATE SET created_at=excluded.created_at').run(user,id,this.access.clock().toISOString());})();return {recorded:true};
  }
  async lessons(user:string,courseId:string):Promise<CourseLesson[]>{
    await this.query.queryCourse({userId:user},courseId);
    return this.db.prepare('SELECT course_id AS courseId,year,semester,week,introduction,lesson_date AS lessonDate,version FROM course_lessons WHERE course_id=? ORDER BY year DESC,semester,week').all(courseId) as CourseLesson[];
  }
  async saveLesson(user:string,courseId:string,input:Record<string,unknown>):Promise<CourseLesson>{
    this.access.assertCourse(user,courseId);
    const {year,semester,week,expectedVersion}=input;
    if(!Number.isSafeInteger(year)||(year as number)<1000||(year as number)>9999||!SEMESTERS.includes(semester as Semester)||!Number.isSafeInteger(week)||(week as number)<1||(week as number)>30||!Number.isSafeInteger(expectedVersion)||(expectedVersion as number)<0)fail('VALIDATION','课时信息无效');
    const introduction=input.introduction===''?'':requiredText(input.introduction,2000);
    const lessonDate=input.lessonDate===null||input.lessonDate===''?null:requiredText(input.lessonDate,10);
    if(lessonDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(lessonDate)||!Number.isFinite(Date.parse(lessonDate))||new Date(lessonDate).toISOString().slice(0,10)!==lessonDate))fail('VALIDATION','课时日期无效');
    return this.host.runRegistrationTransaction({userId:user},writer=>{
      this.access.assertCourse(user,courseId);const c=this.db.prepare('SELECT library_id,index_page_id FROM course_courses WHERE id=?').get(courseId) as any;writer.assertLibrary(c.library_id,'view');writer.assertPage(c.index_page_id,'view');
      const current=this.db.prepare('SELECT version FROM course_lessons WHERE course_id=? AND year=? AND semester=? AND week=?').get(courseId,year,semester,week) as {version:number}|undefined;
      if((current?.version??0)!==expectedVersion)fail('CONFLICT','课时已修改，请刷新');
      this.db.prepare('INSERT INTO course_lessons(course_id,year,semester,week,introduction,lesson_date,version) VALUES (?,?,?,?,?,?,1) ON CONFLICT(course_id,year,semester,week) DO UPDATE SET introduction=excluded.introduction,lesson_date=excluded.lesson_date,version=course_lessons.version+1').run(courseId,year,semester,week,introduction,lessonDate);
      return this.db.prepare('SELECT course_id AS courseId,year,semester,week,introduction,lesson_date AS lessonDate,version FROM course_lessons WHERE course_id=? AND year=? AND semester=? AND week=?').get(courseId,year,semester,week) as CourseLesson;
    });
  }
}

/** Called inside the normal comment path; recipients retain their ordinary nicknames. */
export function notifyCourseComment(db:Database.Database,comment:{id:string;pageId:string;userId:string;parentId:string|null},now=new Date()):void{
  const r=db.prepare("SELECT r.id,r.title,r.contributor_id,r.course_id,c.library_id FROM course_resources r JOIN course_courses c ON c.id=r.course_id WHERE r.page_id=? AND r.status='active'").get(comment.pageId) as any;
  if(!r)return;
  const recipients=new Set<string>([r.contributor_id]);
  for(const g of db.prepare("SELECT user_id FROM course_grants WHERE course_id=? AND role='assistant' AND revoked_at IS NULL AND expires_at>?").all(r.course_id,now.toISOString()) as {user_id:string}[])recipients.add(g.user_id);
  const parent=comment.parentId?db.prepare('SELECT user_id FROM page_comments WHERE id=? AND page_id=?').get(comment.parentId,comment.pageId) as {user_id:string}|undefined:undefined;
  if(parent)recipients.add(parent.user_id);
  recipients.delete(comment.userId);
  for(const user of recipients){
    const title=`${parent?.user_id===user?'你的评论收到回复':'课程资料收到评论'}：${r.title}`;
    db.prepare('INSERT INTO course_messages(id,user_id,library_id,title,page_id,created_at) VALUES (?,?,?,?,?,?)').run(nanoid(),user,r.library_id,title,comment.pageId,now.toISOString());
    // 平台铃铛（NotificationBell）只读 notifications 表：补写一条让红点可见。
    // course 资源测试库可能没有该表/推送通道不可用——尽力而为，不影响站内信主链路。
    try{
      const notificationId=nanoid();
      const metadata=JSON.stringify({page_id:comment.pageId,comment_id:comment.id,course_id:r.course_id});
      db.prepare('INSERT INTO notifications(id,user_id,type,title,content,related_id,related_type,is_read,created_at,metadata) VALUES (?,?,?,?,?,?,?,0,?,?)')
        .run(notificationId,user,'course_comment',title,'课程资料有新评论，点击查看。',comment.pageId,'page',now.toISOString(),metadata);
      pushNotificationToUser(user,{id:notificationId,user_id:user,type:'course_comment',title,content:'课程资料有新评论，点击查看。',related_id:comment.pageId,related_type:'page',is_read:0,created_at:now.toISOString(),priority:1,metadata:{page_id:comment.pageId,comment_id:comment.id,course_id:r.course_id}});
    }catch{ /* notifications 表缺失（如模块级测试库）时跳过 */ }
  }
}
