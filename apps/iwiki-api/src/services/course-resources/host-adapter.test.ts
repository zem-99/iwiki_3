import {enrollFixtureUsers,grantFixtureAssistant} from './native-test-support.js';
import test from 'node:test';
import express from 'express';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-host-test-'));
process.env.IWIKI_UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'iwiki-host-upload-'));
const { db, initSchema } = await import('../../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
initSchema();
const { createCourseRecord } = await import('./repository.js');
const { CourseHostAdapter } = await import('./host-adapter.js');
const { setSpaceQuota } = await import('../space-quota.js');
const { getLatestPageText } = await import('../collab/revision-loader.js');
const actor = { userId: 'owner' };
for (const id of ['owner','other','outsider']) db.prepare('INSERT INTO users(id,name) VALUES (?,?)').run(id,id);
pinTestSessionsForAllUsers();enrollFixtureUsers(db);
db.prepare("INSERT INTO teams(id,name) VALUES ('team','Team')").run();
for (const [id,vis,parent] of [['root','public',null],['grade','public','root'],['private','private','root'],['team-space','team','root'],['outside','public',null]]) {
  db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,?,?,?,?,?,?)').run(id,'team',id,vis,'2026-10-03','owner',parent);
}
function library(id: string, space = 'grade', enabled = 1) {
  db.prepare('INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,maintainer_ids) VALUES (?,?,?,?,?)').run(id,'root',JSON.stringify({'大一':space}),enabled,JSON.stringify(['owner']));
}
library('library'); library('disabled','grade',0); library('private-library','private'); library('team-library','team-space');
const host = new CourseHostAdapter((course, _teachers, resources) => `# ${course.name}\n${resources.map(r => r.title).join('\n')}`);
const input = { spaceId: 'grade', title: 'Calculus', markdown: '# Calculus', purpose: 'course-index' as const };
function countPages() { return (db.prepare('SELECT COUNT(*) AS n FROM pages').get() as {n:number}).n; }
test('module_creation_does_not_open_private_space', async () => {
  await assert.rejects(host.assertLibrary(actor,'disabled','view'), {code:'NOT_FOUND'});
  await host.assertLibrary({userId:'other'},'library','view'); // blocked files still allow metadata
  for (const id of ['private-library','team-library']) await assert.rejects(host.assertLibrary({userId:'other'},id,'view'), {code:'NOT_FOUND'});
  for (const spaceId of ['private','team-space','outside']) await assert.rejects(host.createDocument(actor,{...input,spaceId}), {code:'NOT_FOUND'});
  assert.equal((db.prepare("SELECT visibility FROM spaces WHERE id='private'").get() as {visibility:string}).visibility,'private');
  const page = await host.createDocument(actor,input);
  assert.equal(page.revision,1);
  const row = db.prepare('SELECT * FROM pages WHERE id=?').get(page.pageId) as any;
  assert.equal(row.visibility,'public'); assert.equal(row.editor_mode,'markdown'); assert.equal(row.published,1);
  assert.equal(getLatestPageText(page.pageId),'# Calculus');
  assert.ok(db.prepare('SELECT 1 FROM page_editors WHERE page_id=? AND user_id=?').get(page.pageId,'owner'));
  await host.assertPage({userId:'other'},page.pageId,'view');
});
test('registration_writer_rolls_back_host_and_registration_and_rejects_async_callback', async () => {
  const before=countPages();
  await assert.rejects(host.runRegistrationTransaction(actor,writer => {
    writer.assertLibrary('library','contribute');
    const page = writer.createDocument(input);
    createCourseRecord(db,actor,{id:'rolled-back',libraryId:'library',indexPageId:page.pageId,name:'Rollback',normalizedName:'Rollback',grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1});
    throw new Error('rollback');
  }),/rollback/);
  assert.equal(countPages(),before); assert.equal(db.prepare("SELECT 1 FROM course_courses WHERE id='rolled-back'").get(),undefined);
  await assert.rejects(host.runRegistrationTransaction(actor,writer => {writer.createDocument(input); return Promise.resolve('invalid');}),/同步|synchronous/);
  assert.equal(countPages(),before);
});
test('module_create_and_generated_index_enforce_quota_revision_and_both_versions', async () => {
  setSpaceQuota('grade',{maxPages:countPages()},'owner');
  await assert.rejects(host.createDocument(actor,input),/配额/);
  setSpaceQuota('grade',{},'owner');
  const page = await host.createDocument(actor,input);
  createCourseRecord(db,actor,{id:'course',libraryId:'library',indexPageId:page.pageId,name:'Calculus',normalizedName:'Calculus',grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1});
  grantFixtureAssistant(db,'other','library','course');
  const write = {courseId:'course',actor:{userId:'other'},expectedCourseVersion:1,expectedProjectionVersion:1};
  await assert.rejects(host.writeIndex({...write,expectedCourseVersion:2}),{code:'CONFLICT'});
  db.prepare("UPDATE course_index_sync SET desired_version=2 WHERE course_id='course'").run();
  await assert.rejects(host.writeIndex(write),{code:'CONFLICT'});
  const result=await host.writeIndex({...write,expectedProjectionVersion:2});
  assert.equal(result.revision,2); assert.equal(getLatestPageText(page.pageId),'# Calculus\n');
  db.prepare('UPDATE pages SET space_id=? WHERE id=?').run('outside',page.pageId);
  await assert.rejects(host.assertPage(actor,page.pageId,'view'),{code:'NOT_FOUND'});
  await assert.rejects(host.writeIndex({...write,expectedProjectionVersion:2}),{code:'NOT_FOUND'});
  db.prepare('UPDATE pages SET space_id=?,deleted_at=? WHERE id=?').run('grade','2026-10-03',page.pageId);
  await assert.rejects(host.assertPage(actor,page.pageId,'view'),{code:'NOT_FOUND'});
});

test('resource_contributor_title_update_is_atomic_with_metadata_and_revoked_writer',async()=>{
 const index=await host.createDocument(actor,{...input,title:'Titles'});
 createCourseRecord(db,actor,{id:'title-course',libraryId:'library',indexPageId:index.pageId,name:'Titles',normalizedName:'Titles',grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1});
 grantFixtureAssistant(db,'other','library','title-course');
 const resource=await host.createDocument({userId:'other'},{...input,title:'Before',purpose:'resource'});
 db.prepare(`INSERT INTO course_resources(id,course_id,page_id,year,semester,kind,title,original_name,mime,size_bytes,download_name,filename,duplicate_key,contributor_id,created_at)
 VALUES ('title-resource','title-course',?,2026,'秋','其他','Before','sample.txt','text/plain',1,'sample.txt','synthetic','title-key','other','2026-10-03')`).run(resource.pageId);
 db.prepare("UPDATE course_resources SET contributor_role='assistant' WHERE id='title-resource'").run();
 const title=()=> (db.prepare('SELECT title FROM pages WHERE id=?').get(resource.pageId) as {title:string}).title;
 await host.updateResourceTitle({userId:'other'},'title-resource','Owner title');assert.equal(title(),'Owner title');
 await assert.rejects(host.updateResourceTitle({userId:'outsider'},'title-resource','Rejected'),{code:'FORBIDDEN'});
 await host.updateResourceTitle(actor,'title-resource','Maintainer title');assert.equal(title(),'Maintainer title');
 await assert.rejects(host.runRegistrationTransaction({userId:'other'},writer=>{
   writer.updateResourceTitle('title-resource','CAS should rollback');
   const updated=db.prepare("UPDATE course_resources SET title='CAS should rollback',version=version+1 WHERE id='title-resource' AND version=99").run();
   if (!updated.changes) throw Object.assign(new Error('metadata CAS'),{code:'CONFLICT'});
 }),{code:'CONFLICT'});assert.equal(title(),'Maintainer title');
 let retained: import('./contracts.js').RegistrationWriter|undefined;
 await host.runRegistrationTransaction({userId:'other'},writer=>{
   retained=writer;
   writer.updateResourceTitle('title-resource','Committed title');
   db.prepare("UPDATE course_resources SET title='Committed title',version=version+1 WHERE id='title-resource' AND version=1").run();
 });
 assert.equal(title(),'Committed title');assert.throws(()=>retained!.updateResourceTitle('title-resource','Leaked'),/结束/);
 assert.equal((db.prepare("SELECT version FROM course_resources WHERE id='title-resource'").get() as {version:number}).version,2);
});

test('generated_projection_rechecks_live_resource_visibility_paths_and_index_quota',async()=>{
 const index=await host.createDocument(actor,{...input,title:'Filter'});
 createCourseRecord(db,actor,{id:'filter-course',libraryId:'library',indexPageId:index.pageId,name:'Filter',normalizedName:'Filter',grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1});
 const resource=await host.createDocument(actor,{...input,title:'Authorized resource',purpose:'resource'});
 db.prepare(`INSERT INTO course_resources(id,course_id,page_id,year,semester,kind,title,original_name,mime,size_bytes,download_name,filename,duplicate_key,contributor_id,created_at)
 VALUES ('filter-resource','filter-course',?,2026,'秋','其他','Authorized resource','sample.txt','text/plain',1,'sample.txt','internal-synthetic','filter-key','owner','2026-10-03')`).run(resource.pageId);
 let capture: {resources: import('./contracts.js').Resource[];paths:Record<string,string>}|undefined;
 const inspectHost=new CourseHostAdapter((_course,_teachers,resources,context)=>{capture={resources,paths:context!.documentPaths};return 'Projection '+resources.map(r=>r.title).join(',');});
 grantFixtureAssistant(db,'other','library','filter-course');
 const write={courseId:'filter-course',actor:{userId:'other'},expectedCourseVersion:1,expectedProjectionVersion:1};
 await inspectHost.writeIndex(write);
 assert.equal(capture!.resources.length,1);assert.equal('filename' in capture!.resources[0],false);
 assert.equal(capture!.paths[resource.pageId],`/space/grade/page/${resource.pageId}`);
 db.prepare("UPDATE pages SET visibility='private' WHERE id=?").run(resource.pageId);
 await inspectHost.writeIndex(write);assert.deepEqual(capture!.resources,[]);assert.equal(capture!.paths[resource.pageId],undefined);
 await assert.rejects(host.assertPage({userId:'other'},resource.pageId,'view'),{code:'NOT_FOUND'});
 db.prepare("UPDATE pages SET visibility='public',space_id='outside' WHERE id=?").run(resource.pageId);
 await inspectHost.writeIndex(write);assert.deepEqual(capture!.resources,[]);
 await assert.rejects(host.assertPage(actor,resource.pageId,'view'),{code:'NOT_FOUND'});
 db.prepare("UPDATE pages SET space_id='grade',deleted_at='2026-10-03' WHERE id=?").run(resource.pageId);
 await inspectHost.writeIndex(write);assert.deepEqual(capture!.resources,[]);
 const row=db.prepare('SELECT content,latest_rev_no AS revision FROM pages WHERE id=?').get(index.pageId) as {content:string;revision:number};
 const bytes=(db.prepare("SELECT SUM(length(CAST(content AS BLOB))) AS n FROM pages WHERE space_id='grade'").get() as {n:number}).n;
 setSpaceQuota('grade',{maxBytes:bytes},'owner');
 const growingHost=new CourseHostAdapter(()=> 'X'.repeat(10000));
 await assert.rejects(growingHost.writeIndex(write),/配额/);
 assert.deepEqual(db.prepare('SELECT content,latest_rev_no AS revision FROM pages WHERE id=?').get(index.pageId),row);
 setSpaceQuota('grade',{},'owner');
});

test('owner_and_platform_admin_projection_cannot_publish_private_resource_or_teacher_to_native_readers',async()=>{
 const { default: pages }=await import('../../routes/pages.js');
 const app=express();app.use(express.json());app.use('/pages',pages);
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',()=>resolve()));
 try {
  const index=await host.createDocument(actor,{...input,title:'Shared audience'});
  createCourseRecord(db,actor,{id:'audience-course',libraryId:'library',indexPageId:index.pageId,name:'Shared audience',normalizedName:'Shared audience',grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1});
  const resource=await host.createDocument(actor,{...input,title:'PRIVATE_RESOURCE_METADATA',purpose:'resource'});
  const teacher=await host.createDocument(actor,{...input,title:'PRIVATE_TEACHER_DOCUMENT',purpose:'resource'});
  db.prepare("UPDATE pages SET visibility='private' WHERE id IN (?,?)").run(resource.pageId,teacher.pageId);
  db.prepare(`INSERT INTO course_resources(id,course_id,page_id,year,semester,kind,title,original_name,mime,size_bytes,download_name,filename,duplicate_key,contributor_id,created_at)
   VALUES ('audience-resource','audience-course',?,2026,'秋','其他','PRIVATE_RESOURCE_METADATA','PRIVATE_FILENAME.txt','text/plain',1,'PRIVATE_FILENAME.txt','synthetic','audience-key','owner','2026-10-03')`).run(resource.pageId);
  db.prepare("INSERT INTO course_teachers(id,library_id,name,page_id) VALUES ('audience-teacher','library','Teacher',?)").run(teacher.pageId);
  db.prepare("INSERT INTO course_course_teachers(course_id,teacher_id) VALUES ('audience-course','audience-teacher')").run();
  db.prepare("INSERT INTO users(id,name,oauth_id) VALUES ('admin','Admin','synthetic-admin')").run();
  pinTestSessionsForAllUsers();enrollFixtureUsers(db);
  db.prepare("INSERT INTO platform_admins(oauth_id,added_at) VALUES ('synthetic-admin','2026-10-03')").run();
  const publishingHost=new CourseHostAdapter((course,teachers,resources,context)=>[
   `# ${course.name}`,resources.map(r=>`${r.title} ${r.originalName} ${context?.documentPaths[r.pageId]}`).join('\n'),teachers.map(t=>t.pageId ? context?.documentPaths[t.pageId] : 'Teacher text').join('\n'),
  ].join('\n'));
  for(const trigger of [actor,{userId:'admin'}]) {
   await publishingHost.writeIndex({courseId:'audience-course',actor:trigger,expectedCourseVersion:1,expectedProjectionVersion:1});
   const response=await fetch(`http://127.0.0.1:${(server.address() as {port:number}).port}/pages/${index.pageId}`,{headers:{Authorization:'Bearer outsider'}});
   assert.equal(response.status,200);const body=JSON.stringify(await response.json());
   assert.doesNotMatch(body,/PRIVATE_RESOURCE_METADATA|PRIVATE_FILENAME/);
   assert.equal(body.includes(`/page/${resource.pageId}`),false);assert.equal(body.includes(`/page/${teacher.pageId}`),false);
  }
 } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));}
});


test('outside_library_public_teacher_links_follow_host_shared_visibility',async()=>{
 const index=await host.createDocument(actor,{...input,title:'Outside teacher'});
 createCourseRecord(db,actor,{id:'outside-teacher-course',libraryId:'library',indexPageId:index.pageId,name:'Outside teacher',normalizedName:'Outside teacher',grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1});
 db.prepare("INSERT INTO pages(id,space_id,title,content,visibility,editor_id,updated_at,published) VALUES ('outside-teacher-page','outside','Outside teacher','Public bio','public','owner','2026-10-03',1)").run();
 db.prepare("INSERT INTO course_teachers(id,library_id,name,page_id) VALUES ('outside-teacher','library','Approved Teacher','outside-teacher-page')").run();
 db.prepare("INSERT INTO course_course_teachers(course_id,teacher_id) VALUES ('outside-teacher-course','outside-teacher')").run();
 let captured: any;
 const projection=new CourseHostAdapter((_course,teachers,_resources,context)=>{captured={teachers,context};return '# Outside teacher';});
 grantFixtureAssistant(db,'other','library','outside-teacher-course');
 const write={courseId:'outside-teacher-course',actor:{userId:'other'},expectedCourseVersion:1,expectedProjectionVersion:1};
 await projection.writeIndex(write);
 assert.equal(captured.context.documentPaths['outside-teacher-page'],'/space/outside/page/outside-teacher-page');
 // A public child space is independently visible according to the host permission core.
 db.prepare("UPDATE spaces SET parent_id='private' WHERE id='outside'").run();
 await projection.writeIndex(write);assert.equal(captured.teachers[0].pageId,'outside-teacher-page');
 for(const [sql,value] of [["UPDATE pages SET published=? WHERE id='outside-teacher-page'",0],["UPDATE spaces SET is_personal=? WHERE id='outside'",1]]) {
  db.prepare(sql as string).run(value);await projection.writeIndex(write);
  assert.equal(captured.teachers[0].name,'Approved Teacher');assert.equal(captured.teachers[0].pageId,null);
  assert.equal(captured.context.documentPaths['outside-teacher-page'],undefined);
  db.prepare("UPDATE pages SET published=1 WHERE id='outside-teacher-page'").run();
 }
 db.prepare("UPDATE spaces SET is_personal=0,parent_id=NULL WHERE id='outside'").run();
});
