import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(),'course-roles-'));
process.env.IWIKI_UPLOAD_DIR = mkdtempSync(join(tmpdir(),'course-roles-files-'));
const {db,initSchema} = await import('../../db/init.js');
initSchema();
const {initHeritageSchema}=await import('../heritage/schema.js');initHeritageSchema(db);
const accessModule = await import('./access.js').catch(() => null);
const membershipModule = await import('./membership.js').catch(() => null);
let clock = new Date('2026-11-02T00:00:00Z');
for (const id of ['teacher','ta','other','member','tester']) db.prepare('INSERT INTO users(id,name) VALUES (?,?)').run(id,'昵称 '+id);
db.prepare("INSERT INTO teams(id,name) VALUES ('cr-team','课程')").run();
for(const [id,parent] of [['cr-root',null],['cr-grade','cr-root']]) db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,?,?,?,?,?,?)').run(id,'cr-team',id,'public','2026-11-02','teacher',parent);
db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids) VALUES ('lib','cr-root','{"大一":"cr-grade"}',1,'verified','["teacher"]')`).run();
function services() {
 assert.ok(accessModule && membershipModule, '课程身份和申请服务必须实现');
 const access = new accessModule.CourseAccess(db,()=>false,()=>clock);
 const {CourseHostAdapter} = hostModule;
 return {access,membership:new membershipModule.CourseMembership(access,new CourseHostAdapter(renderCourseIndex))};
}
const hostModule=await import('./host-adapter.js');
const {renderCourseIndex}=await import('./projection.js');

test('ordinary nicknames can browse but cannot obtain upload rights or forge a test role',async()=>{
 const {access,membership}=services();
 assert.equal(access.state('member','lib').role,'member');
 assert.throws(()=>access.assertContribute('member','lib'),{code:'FORBIDDEN'});
 assert.throws(()=>membership.switchRole('member','lib',{target:'teacher'}),{code:'FORBIDDEN'});
 await assert.rejects(membership.apply('member','lib',{role:'assistant',realName:'',courseName:'数据结构',teacherName:'王老师',grade:'大一',category:'专必'}),{code:'VALIDATION'});
 assert.equal((db.prepare("SELECT name FROM users WHERE id='member'").get() as any).name,'昵称 member');
});

test('approval creates a single course, grants scoped rights and keeps real names separate from account names',async()=>{
 const {access,membership}=services();
 const a=await membership.apply('ta','lib',{role:'assistant',realName:'张三',courseName:'数据结构及实验',teacherName:'王老师',grade:'大一',category:'专必'});
 assert.throws(()=>access.assertContribute('ta','lib'),{code:'FORBIDDEN'});
 const approved=await membership.review('teacher',a.id,{status:'approved',expectedVersion:1});
 assert.equal(approved.status,'approved');
 const state=access.state('ta','lib');assert.equal(state.role,'assistant');assert.equal(state.grants.length,1);
 const courseId=state.grants[0].courseId!;
 assert.doesNotThrow(()=>access.assertCourse('ta',courseId));
 assert.equal(state.grants[0].expiresAt,'2027-02-28T16:00:00.000Z');
 assert.equal((db.prepare("SELECT name FROM users WHERE id='ta'").get() as any).name,'昵称 ta');
 const b=await membership.apply('other','lib',{role:'assistant',realName:'李四',courseName:'数据结构及实验',teacherName:'王老师',grade:'大一',category:'专必'});
 await membership.review('teacher',b.id,{status:'approved',expectedVersion:1});
 assert.equal(access.state('other','lib').grants[0].courseId,courseId);
 assert.equal((db.prepare('SELECT count(*) AS n FROM course_courses').get() as any).n,1);
 await assert.rejects(membership.review('teacher',b.id,{status:'rejected',expectedVersion:1}),{code:'CONFLICT'});
});

test('assistants expire at the Shanghai semester boundary and revocation preserves uploaded documents',async()=>{
 const {access,membership}=services();
 const grant=access.state('ta','lib').grants[0];
 clock=new Date('2027-02-28T15:59:59.999Z');assert.equal(access.state('ta','lib').role,'assistant');
 clock=new Date('2027-02-28T16:00:00.000Z');assert.equal(access.state('ta','lib').role,'member');
 assert.throws(()=>access.assertCourse('ta',grant.courseId!),{code:'FORBIDDEN'});
 clock=new Date('2026-11-02T00:00:00Z');
 await membership.revoke('teacher',grant.id);
 assert.equal(access.state('ta','lib').role,'member');
 assert.ok(db.prepare('SELECT 1 FROM course_courses WHERE id=?').get(grant.courseId));
});

test('the heritage whitelist gates every role switch and clear restores natural course roles',()=>{
 const {access,membership}=services();
 db.prepare("INSERT INTO heritage_test_accounts(userId,note,createdAt) VALUES ('tester','test',?)").run(clock.toISOString());
 membership.switchRole('tester','lib',{target:'teacher'});assert.equal(access.state('tester','lib').role,'teacher');
 const course=(db.prepare('SELECT id FROM course_courses').get() as any).id;
 membership.switchRole('tester','lib',{target:'assistant',courseId:course});assert.doesNotThrow(()=>access.assertCourse('tester',course));
 membership.switchRole('tester','lib',{target:'member'});assert.throws(()=>access.assertContribute('tester','lib'),{code:'FORBIDDEN'});
 membership.switchRole('tester','lib',{target:'clear'});assert.equal(access.state('tester','lib').role,'member');
 membership.switchRole('tester','lib',{target:'member'});
 db.prepare("UPDATE course_libraries SET enabled=0 WHERE id='lib'").run();
 try {
  assert.throws(()=>membership.switchRole('tester','lib',{target:'teacher'}),{code:'NOT_FOUND'});
  assert.equal(membership.switchRole('tester','lib',{target:'clear'}).testTarget,'clear');
  assert.equal(db.prepare("SELECT 1 FROM course_test_roles WHERE user_id='tester' AND library_id='lib'").get(),undefined);
  assert.throws(()=>access.assertTeacher('tester','lib'),{code:'NOT_FOUND'});
 } finally { db.prepare("UPDATE course_libraries SET enabled=1 WHERE id='lib'").run(); }
 membership.switchRole('tester','lib',{target:'teacher'});
 db.prepare("DELETE FROM heritage_test_accounts WHERE userId='tester'").run();
 assert.equal(access.state('tester','lib').role,'member');
 assert.throws(()=>membership.switchRole('tester','lib',{target:'teacher'}),{code:'FORBIDDEN'});
 assert.equal((db.prepare("SELECT count(*) AS n FROM heritage_teachers WHERE userId='tester'").get() as any).n,0);
});

test('the real host rejects ordinary contribution and an assistant cannot create arbitrary courses',async()=>{
 const {membership}=services();
 const host=new hostModule.CourseHostAdapter(renderCourseIndex);
 await assert.rejects(host.assertLibrary({userId:'member'},'lib','contribute'),{code:'FORBIDDEN'});
 const {createCourseRegistrationService}=await import('./registration.js');
 const {createCourseSyncService}=await import('./sync.js');
 const registration=createCourseRegistrationService({db,host,sync:createCourseSyncService({db,host}),platform:{validateContribution:async()=>{throw Error('not needed');},resolveAuthorized:async()=>{throw Error('not needed');}}});
 await assert.rejects(registration.createRegisteredCourse({userId:'other'},'lib',{name:'越权新课',grade:'大一'}),{code:'FORBIDDEN'});
 const a=await membership.apply('member','lib',{role:'teacher',realName:'王老师'});
 await assert.rejects(membership.review('member',a.id,{status:'approved',expectedVersion:1}),{code:'FORBIDDEN'});
});

test('effective member blocks old index owners and platform admins at native mutation entry points',async()=>{
 const {enrollFixtureUsers}=await import('./native-test-support.js');enrollFixtureUsers(db);
 const {pinTestSessionsForAllUsers}=await import('../../testing/test-sessions.js');pinTestSessionsForAllUsers();
 db.prepare("INSERT OR IGNORE INTO heritage_test_accounts(userId,note,createdAt) VALUES ('teacher','test',?)").run(clock.toISOString());
 const {membership}=services();const c=db.prepare('SELECT id,index_page_id FROM course_courses LIMIT 1').get() as any;
 const express=(await import('express')).default;const pages=(await import('../../routes/pages.js')).default;
 const app=express();app.use(express.json());app.use('/pages',pages);const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
 try{
  membership.switchRole('teacher','lib',{target:'member'});
  for(const [path,method,body]of [[`/pages/${c.index_page_id}/permissions`,'PUT',{visibility:'private',allowedUserIds:['teacher']}],[`/pages/${c.index_page_id}`,'DELETE',{}]] as const){const r=await fetch('http://127.0.0.1:'+(server.address() as any).port+path,{method,headers:{Authorization:'Bearer teacher','Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,403,await r.text());}
  assert.equal((db.prepare('SELECT deleted_at FROM pages WHERE id=?').get(c.index_page_id) as any).deleted_at,null);
  const {createCourseMaintenanceService}=await import('./maintenance.js');
  db.prepare("UPDATE users SET oauth_id='teacher' WHERE id='teacher'").run();db.prepare("INSERT INTO platform_admins(oauth_id,added_at) VALUES ('teacher',?)").run(clock.toISOString());
  const host=new hostModule.CourseHostAdapter(renderCourseIndex);
  const maintenance=createCourseMaintenanceService({db,host,platform:{validateContribution:async()=>{throw Error();},resolveAuthorized:async()=>{throw Error();}},sync:{scheduleCourseSync(){}},platformReady:true});
  await assert.rejects(maintenance.updateLibrary({userId:'teacher'},'lib',1,{rootSpaceId:'cr-root',gradeSpaceIds:{大一:'cr-grade'},enabled:true,maintainerIds:['teacher']}),{code:'FORBIDDEN'});
 }finally{membership.switchRole('teacher','lib',{target:'clear'});server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});

test('teacher-only writes recheck effective role in the transaction after switching to assistant',async()=>{
 const {membership,access}=services();const host=new hostModule.CourseHostAdapter(renderCourseIndex);
 const {createCourseRegistrationService}=await import('./registration.js');const {createCourseMaintenanceService}=await import('./maintenance.js');
 const platform={validateContribution:async()=>{throw Error();},resolveAuthorized:async()=>{throw Error();}};
 const registration=createCourseRegistrationService({db,host,platform,sync:{async syncCourseIndex(){return 'pending' as const;}}});
 const maintenance=createCourseMaintenanceService({db,host,platform,sync:{scheduleCourseSync(){}}});
 const courseId=(db.prepare('SELECT id FROM course_courses LIMIT 1').get() as any).id;
 for(const operation of [()=>registration.createRegisteredCourse({userId:'teacher'},'lib',{name:'竞态课程',grade:'大一'}),()=>maintenance.createTeacher({userId:'teacher'},'lib',{name:'竞态老师'})]){
  membership.switchRole('teacher','lib',{target:'teacher'});const p=operation();membership.switchRole('teacher','lib',{target:'assistant',courseId});await assert.rejects(p,{code:'FORBIDDEN'});
 }
 membership.switchRole('teacher','lib',{target:'clear'});assert.equal(access.state('teacher','lib').role,'teacher');
});

test('assistants manage peer assistant resources in their course but never teacher resources or another course',async()=>{
 const {access,membership}=services();const host=new hostModule.CourseHostAdapter(renderCourseIndex);
 const {createCourseRegistrationService}=await import('./registration.js');
 const registration=createCourseRegistrationService({db,host,clock:()=>clock,platform:{validateContribution:async(a,u)=>({filename:u.filename,sizeBytes:5,verifiedUploaderId:a.userId}),resolveAuthorized:async()=>{throw Error();}},sync:{async syncCourseIndex(){return 'pending' as const;}}});
 const c=(db.prepare('SELECT id FROM course_courses LIMIT 1').get() as any).id;
 const input={courseId:c,teacherId:null,year:2026,semester:'秋' as const,kind:'其他' as const,sequence:null,note:'',overrideDuplicate:false,duplicateNote:'',upload:{filename:'fixture.txt',originalName:'fixture.txt',mime:'text/plain'}};
 const teacherFile=(await registration.registerResource({userId:'teacher'},{...input,title:'Teacher original',idempotencyKey:'teacher-source'})).resource;
 const taFile=(await registration.registerResource({userId:'other'},{...input,title:'Assistant original',idempotencyKey:'assistant-source'})).resource;
 const a=await membership.apply('ta','lib',{role:'assistant',realName:'张三',courseName:'数据结构及实验',teacherName:'王老师',grade:'大一',category:'专必'});await membership.review('teacher',a.id,{status:'approved',expectedVersion:1});
 assert.doesNotThrow(()=>access.assertResource('ta',taFile.id));assert.throws(()=>access.assertResource('ta',teacherFile.id),{code:'FORBIDDEN'});
 const other=await registration.createRegisteredCourse({userId:'teacher'},'lib',{name:'操作系统',grade:'大一'});assert.throws(()=>access.assertCourse('ta',other.id),{code:'FORBIDDEN'});assert.throws(()=>access.assertResource('member',taFile.id),{code:'FORBIDDEN'});
 const {createCourseQueryService}=await import('./query.js');const query=createCourseQueryService({db,host});const {CourseActivity,notifyCourseComment}=await import('./activity.js');const activity=new CourseActivity(access,membership,query,host);
 const lesson=await activity.saveLesson('ta',c,{year:2026,semester:'秋',week:1,introduction:'基本操作',lessonDate:'2026-09-07',expectedVersion:0});assert.equal(lesson.version,1);await assert.rejects(activity.saveLesson('other',c,{...lesson,expectedVersion:0}),{code:'CONFLICT'});await assert.rejects(activity.saveLesson('member',c,{...lesson,expectedVersion:1}),{code:'FORBIDDEN'});
 await activity.saveCourse('member',c,true);await activity.download('member',[taFile.id]);assert.equal((await activity.profile('member','lib')).downloads[0].id,taFile.id);await activity.saveCourse('member',c,false);assert.equal((await activity.profile('member','lib')).savedCourseIds.length,0);
 const now=new Date('2026-11-02T02:00:00Z');db.prepare('INSERT INTO page_comments(id,page_id,user_id,content,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('fixture-comment',taFile.pageId,'member','课程问题',now.toISOString(),now.toISOString());notifyCourseComment(db,{id:'fixture-comment',pageId:taFile.pageId,userId:'member',parentId:null},now);
 assert.equal((await activity.profile('member','lib')).comments.length,1);assert.ok((await activity.profile('ta','lib')).messages.some(m=>m.pageId===taFile.pageId));assert.ok((await activity.profile('other','lib')).messages.some(m=>m.pageId===taFile.pageId));assert.equal((await activity.profile('member','lib')).messages.filter(m=>m.pageId===taFile.pageId).length,0);
});

test('a second account can reject an application without granting rights and the applicant receives the outcome',async()=>{
 const {access,membership}=services();
 db.prepare('INSERT INTO users(id,name) VALUES (?,?)').run('rejected-applicant','待审核同学');
 const a=await membership.apply('rejected-applicant','lib',{role:'assistant',realName:'同学',courseName:'数据结构及实验',teacherName:'王老师',grade:'大一',category:'专必'});
 assert.ok(membership.applications('teacher','lib',true).some(item=>item.id===a.id));
 const result=await membership.review('teacher',a.id,{status:'rejected',expectedVersion:a.version,reason:'信息需补充'});
 assert.equal(result.status,'rejected');assert.equal(result.reason,'信息需补充');
 assert.equal(access.state('rejected-applicant','lib').role,'member');
 assert.equal(access.state('rejected-applicant','lib').grants.length,0);
 assert.ok((db.prepare('SELECT title FROM course_messages WHERE user_id=?').all('rejected-applicant') as {title:string}[]).some(m=>m.title.includes('未通过')));
 assert.ok(!membership.applications('teacher','lib',true).some(item=>item.id===a.id));
});
test('a non-test teacher still cannot review their own application',async()=>{
 const {membership}=services();
 // 本套件早前已把 'teacher' 加入测试白名单（自审放行范围）；这里另立一名非白名单老师，
 // 锁定“自审禁止只对非测试账号生效”的边界（2026-11 验收反馈调整口径后的回归）。
 db.prepare('INSERT INTO users(id,name) VALUES (?,?)').run('strict-teacher','严老师');
 db.prepare(`UPDATE course_libraries SET maintainer_ids='["teacher","strict-teacher"]' WHERE id='lib'`).run();
 const a=await membership.apply('strict-teacher','lib',{role:'assistant',realName:'本人',courseName:'数据结构及实验',teacherName:'王老师',grade:'大一',category:'专必'});
 assert.ok(membership.applications('strict-teacher','lib').some(item=>item.id===a.id));
 assert.ok(!membership.applications('strict-teacher','lib',true).some(item=>item.id===a.id));
 await assert.rejects(membership.review('strict-teacher',a.id,{status:'approved',expectedVersion:a.version}),{code:'FORBIDDEN'});
});

test('a whitelisted test account switched to teacher sees and reviews its own application',async()=>{
 // 一人分饰多角：队列排除本人申请 + 自审禁令曾把单账号审核闭环彻底堵死——
 // 表现为“切到老师后看不到申请”（2026-11 验收反馈）。非测试账号的旧行为由上一用例锁定。
 const {access,membership}=services();
 db.prepare('INSERT INTO users(id,name) VALUES (?,?)').run('tester-self','测试自审');
 db.prepare("INSERT INTO heritage_test_accounts(userId,note,createdAt) VALUES ('tester-self','test',?)").run(clock.toISOString());
 try{
  const a=await membership.apply('tester-self','lib',{role:'teacher',realName:'测试老师'});
  membership.switchRole('tester-self','lib',{target:'teacher'});
  assert.ok(membership.applications('tester-self','lib',true).some(item=>item.id===a.id),'test account queue must include its own application');
  const approved=await membership.review('tester-self',a.id,{status:'approved',expectedVersion:a.version});
  assert.equal(approved.status,'approved');
  // 通过即落真实授予：恢复真实身份后自然角色就是老师
  membership.switchRole('tester-self','lib',{target:'clear'});
  assert.equal(access.state('tester-self','lib').role,'teacher');
 }finally{
  db.prepare("DELETE FROM heritage_test_accounts WHERE userId='tester-self'").run();
 }
});

test('cross-account comment replies populate both course messages and unread bell notifications, excluding the author',async()=>{
 const {ensureNotificationsTable}=await import('../../db/notifications-init.js');ensureNotificationsTable();
 const {access,membership}=services();
 const {CourseActivity,notifyCourseComment}=await import('./activity.js');
 const {createCourseQueryService}=await import('./query.js');
 const host=new hostModule.CourseHostAdapter(renderCourseIndex);
 const activity=new CourseActivity(access,membership,createCourseQueryService({db,host}),host);
 const parent=db.prepare("SELECT page_id AS pageId,user_id AS userId FROM page_comments WHERE id='fixture-comment'").get() as {pageId:string;userId:string};
 assert.equal(parent.userId,'member');
 const now=new Date('2026-11-02T03:00:00Z');
 db.prepare('INSERT INTO page_comments(id,page_id,user_id,parent_id,content,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('fixture-reply',parent.pageId,'ta','fixture-comment','助教回复',now.toISOString(),now.toISOString());
 const selfBefore=(db.prepare('SELECT count(*) AS n FROM notifications WHERE user_id=?').get('ta') as {n:number}).n;
 notifyCourseComment(db,{id:'fixture-reply',pageId:parent.pageId,userId:'ta',parentId:'fixture-comment'},now);
 const messages=(await activity.profile('member','lib')).messages;
 assert.ok(messages.some(m=>m.pageId===parent.pageId&&m.title.startsWith('你的评论收到回复')&&!m.readAt));
 const bell=db.prepare("SELECT title,is_read AS isRead,related_id AS pageId FROM notifications WHERE user_id=? AND type='course_comment' AND created_at=?").all('member',now.toISOString()) as {title:string;isRead:number;pageId:string}[];
 const {notificationManager}=await import('../notification/notification-service.js');
 assert.ok(await notificationManager.getUnreadCount('member')>0);
 assert.ok((await notificationManager.getNotifications({user_id:'member'})).some(n=>n.related_id===parent.pageId&&n.type==='course_comment'));
 assert.equal(bell.length,1);assert.equal(bell[0].isRead,0);assert.equal(bell[0].pageId,parent.pageId);assert.ok(bell[0].title.startsWith('你的评论收到回复'));
 assert.equal((db.prepare('SELECT count(*) AS n FROM notifications WHERE user_id=?').get('ta') as {n:number}).n,selfBefore);
 activity.readMessages('member','lib');assert.ok((await activity.profile('member','lib')).messages.every(m=>m.readAt));
});
