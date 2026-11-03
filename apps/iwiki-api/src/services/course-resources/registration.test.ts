import {grantFixtureTeacher} from './native-test-support.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AttachmentPlatform,RegisterInput} from './contracts.js';
process.env.IWIKI_DATA_DIR=mkdtempSync(join(tmpdir(),'iwiki-t3-registration-data-'));
process.env.IWIKI_UPLOAD_DIR=mkdtempSync(join(tmpdir(),'iwiki-t3-registration-upload-'));
console.log('T3 isolated directories',process.env.IWIKI_DATA_DIR,process.env.IWIKI_UPLOAD_DIR);
const {db,initSchema}=await import('../../db/init.js');initSchema();
const {CourseHostAdapter}=await import('./host-adapter.js');
const {getCourse,updateCourse,listResourceRows}=await import('./repository.js');
const registration=await import('./registration.js').catch(()=>null);
const projection=await import('./projection.js').catch(()=>null);
const syncModule=await import('./sync.js').catch(()=>null);
for(const id of ['owner','other'])db.prepare('INSERT INTO users(id,name) VALUES (?,?)').run(id,id);
db.prepare("INSERT INTO teams(id,name) VALUES ('t3-team','Synthetic')").run();
for(const [id,parent] of [['t3-root',null],['t3-grade','t3-root']])db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,?,?,?,?,?,?)').run(id,'t3-team',id,'public','2026-10-03','owner',parent);
db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids) VALUES ('t3-lib','t3-root','{"大一":"t3-grade"}',1,'verified','["owner"]')`).run();
db.prepare("INSERT INTO course_teachers(id,library_id,name) VALUES ('t3-teacher','t3-lib','Teacher')").run();
grantFixtureTeacher(db,'other','t3-lib');
const actor={userId:'owner'};let clockMs=Date.parse('2026-10-03T00:00:00Z');let counter=0;
function setup(platform?:AttachmentPlatform){
 assert.ok(registration&&projection&&syncModule,'T3 registration/projection/sync implementation is required');
 const host=new CourseHostAdapter(projection.renderCourseIndex);
 const sync=syncModule.createCourseSyncService({db,host,clock:()=>new Date(clockMs)});
 const files:AttachmentPlatform=platform??{validateContribution:async(a,u)=>({filename:u.filename,sizeBytes:10,verifiedUploaderId:a.userId}),resolveAuthorized:async()=>{throw new Error('unused');}};
 return {host,sync,service:registration.createCourseRegistrationService({db,host,platform:files,sync,clock:()=>new Date(clockMs)})};
}
async function newCourse(service:ReturnType<typeof setup>['service']){clockMs+=61000;return service.createRegisteredCourse(actor,'t3-lib',{grade:'大一',name:'Synthetic '+ ++counter});}
function input(courseId:string,patch:Partial<RegisterInput>={}):RegisterInput{return {courseId,teacherId:null,year:2026,semester:'秋',kind:'其他',title:'Sample',sequence:null,note:'',upload:{filename:'synthetic.txt',originalName:'Original.txt',mime:'text/plain'},idempotencyKey:'key-'+ ++counter,overrideDuplicate:false,duplicateNote:'',...patch};}
function count(table:string){return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {n:number}).n;}
function recordFaultEvidence(courseId:string,indexPageId:string,stage:string){
 console.log('T3 fault database evidence',JSON.stringify({stage,courseId,resources:db.prepare('SELECT id,page_id,version,status,contributor_id FROM course_resources WHERE course_id=? ORDER BY id').all(courseId),history:db.prepare("SELECT entity_type,entity_id,version,actor_id FROM course_history WHERE entity_id=? OR entity_id IN (SELECT id FROM course_resources WHERE course_id=?) ORDER BY entity_type,version").all(courseId,courseId),sync:db.prepare('SELECT * FROM course_index_sync WHERE course_id=?').get(courseId)}));
 console.log('T3 fault native index history evidence',JSON.stringify({stage,indexPageId,revisions:db.prepare('SELECT rev_no,editor_uid,is_snapshot,length(full_content) AS snapshot_bytes,length(reverse_diff) AS diff_bytes FROM wiki_revision WHERE page_id=? ORDER BY rev_no').all(indexPageId),currentContent:(db.prepare('SELECT content FROM pages WHERE id=?').get(indexPageId) as {content:string}).content}));
}

test('trusted offline intake can register a batch while ordinary contributions retain their rate limit',async()=>{
 const {host,sync}=setup();
 const platform:AttachmentPlatform={validateContribution:async(a,u)=>({filename:u.filename,sizeBytes:10,verifiedUploaderId:a.userId}),resolveAuthorized:async()=>{throw new Error('unused');}};
 const bulk=registration!.createCourseRegistrationService({db,host,platform,sync,clock:()=>new Date(clockMs),rateLimitPerMinute:Infinity});
 const course=await newCourse(bulk);
 for(let n=0;n<6;n++)await bulk.registerResource(actor,input(course.id,{title:'Bulk '+n}));
 assert.equal(listResourceRows(db,course.id).length,6);
 clockMs+=61000;
 const ordinary=registration!.createCourseRegistrationService({db,host,platform,sync,clock:()=>new Date(clockMs)});
 for(let n=0;n<5;n++)await ordinary.registerResource(actor,input(course.id,{title:'Ordinary '+n}));
 await assert.rejects(ordinary.registerResource(actor,input(course.id,{title:'Overflow'})),{code:'RATE_LIMITED'});
});

test('duplicate_final_check_requires_note',async()=>{
 const {service}=setup();const course=await newCourse(service);const pending=input(course.id);assert.deepEqual(await service.precheckResource(actor,pending),{duplicates:[]});
 const first=await service.registerResource(actor,input(course.id));await assert.rejects(service.registerResource(actor,pending),{code:'DUPLICATE_REVIEW_REQUIRED'});await assert.rejects(service.registerResource(actor,{...pending,overrideDuplicate:true,duplicateNote:'  '}),{code:'DUPLICATE_REVIEW_REQUIRED'});
 const second=await service.registerResource(actor,{...pending,overrideDuplicate:true,duplicateNote:'Revised edition'});assert.notEqual(second.resource.id,first.resource.id);assert.equal(first.resource.originalName,'Original.txt');
 const duplicates=(await service.precheckResource(actor,pending)).duplicates;assert.equal(duplicates.length,2);assert.ok(duplicates.every((r:object)=>!('filename' in r)&&!('duplicateKey' in r)));
 assert.match((db.prepare("SELECT after_json FROM course_history WHERE entity_type='resource' AND entity_id=?").get(second.resource.id) as {after_json:string}).after_json,/Revised edition/);
});
test('retry_returns_same_registration_and_server_actor',async()=>{
 const {service}=setup();const course=await newCourse(service);const value=input(course.id);const pages=count('pages');const first=await service.registerResource(actor,{...value,contributorId:'other',createdAt:'1900-01-01'} as RegisterInput);
 const second=await service.registerResource(actor,value);assert.equal(second.resource.id,first.resource.id);assert.equal(second.replayed,true);assert.equal(count('pages'),pages+1);assert.equal(first.resource.contributorId,actor.userId);assert.equal(first.resource.createdAt,new Date(clockMs).toISOString());assert.equal('filename' in second.resource,false);
 await assert.rejects(service.registerResource(actor,{...value,title:'Changed'}),{code:'CONFLICT'});db.prepare('UPDATE course_resources SET title=? WHERE id=?').run('Current metadata',first.resource.id);assert.equal((await service.registerResource(actor,value)).resource.title,'Current metadata');
 db.prepare("UPDATE pages SET visibility='private',editor_id='other' WHERE id=?").run(first.resource.pageId);db.prepare('DELETE FROM page_editors WHERE page_id=? AND user_id=?').run(first.resource.pageId,actor.userId);await assert.rejects(service.registerResource(actor,value),{code:'NOT_FOUND'});
});
test('concurrent_same_course_has_one_index_and_both_contributions',async()=>{
 const {service,sync}=setup();clockMs+=61000;const name='Concurrent '+ ++counter;const before=count('pages');const courses=await Promise.all([service.createRegisteredCourse(actor,'t3-lib',{grade:'大一',name}),service.createRegisteredCourse({userId:'other'},'t3-lib',{grade:'大一',name:' '+name+' '})]);assert.equal(courses[0].id,courses[1].id);assert.equal(count('pages'),before+1);assert.equal('normalizedName' in courses[0],false);
 const both=await Promise.all([service.registerResource(actor,input(courses[0].id,{title:'A'})),service.registerResource({userId:'other'},input(courses[1].id,{title:'B'}))]);assert.notEqual(both[0].resource.id,both[1].resource.id);await sync.syncCourseIndex(courses[0].id,actor);
 const content=(db.prepare('SELECT content FROM pages WHERE id=?').get(courses[0].indexPageId) as {content:string}).content;assert.match(content,/A/);assert.match(content,/B/);
});
test('projection_failure_is_pending_without_reupload',async()=>{
 const {service,host,sync}=setup();const course=await newCourse(service);const native=host.writeIndex.bind(host);let validations=0;const files:AttachmentPlatform={validateContribution:async(a,u)=>{validations++;return {filename:u.filename,sizeBytes:10,verifiedUploaderId:a.userId};},resolveAuthorized:async()=>{throw new Error('unused');}};
 const controlled=registration!.createCourseRegistrationService({db,host,platform:files,sync,clock:()=>new Date(clockMs)});host.writeIndex=async()=>{throw new Error('injected writer failure');};const value=input(course.id);const first=await controlled.registerResource(actor,value);assert.equal(first.indexSync,'pending');recordFaultEvidence(course.id,course.indexPageId,'writer-failed-registration-committed');const revisions=count('wiki_revision');assert.equal((await controlled.registerResource(actor,value)).resource.id,first.resource.id);assert.equal(validations,1);
 await host.runRegistrationTransaction(actor,()=>updateCourse(db,actor,course.id,1,{introduction:'Latest introduction'}));await controlled.registerResource(actor,input(course.id,{title:'Second'}));host.writeIndex=native;assert.equal(await sync.syncCourseIndex(course.id,actor),'synced');assert.equal(count('wiki_revision'),revisions+2);recordFaultEvidence(course.id,course.indexPageId,'writer-recovered-latest-projection');
 const content=(db.prepare('SELECT content FROM pages WHERE id=?').get(course.indexPageId) as {content:string}).content;assert.match(content,/Latest introduction/);assert.match(content,/Sample/);assert.match(content,/Second/);assert.equal(await sync.syncCourseIndex(course.id,actor),'synced');assert.equal(count('wiki_revision'),revisions+2);
});
test('new_resource_teacher_advances_audited_course_once',async()=>{
 const {service}=setup();const course=await newCourse(service);await service.registerResource(actor,input(course.id,{teacherId:'t3-teacher',kind:'课件',sequence:1}));assert.deepEqual(getCourse(db,course.id)!.teacherIds,['t3-teacher']);assert.equal(getCourse(db,course.id)!.version,2);assert.match((db.prepare("SELECT after_json FROM course_history WHERE entity_type='course' AND entity_id=? AND version=2").get(course.id) as {after_json:string}).after_json,/t3-teacher/);
 await service.registerResource(actor,input(course.id,{teacherId:'t3-teacher',kind:'课件',sequence:2,title:'Next'}));assert.equal(getCourse(db,course.id)!.version,2);assert.match((db.prepare('SELECT content FROM pages WHERE id=?').get(course.indexPageId) as {content:string}).content,/Teacher/);
});
test('five_final_registrations_per_rolling_minute_replays_and_restart_do_not_count',async()=>{
 const {service}=setup();const course=await newCourse(service);const value=input(course.id,{title:'0'});await service.precheckResource(actor,value);await service.registerResource(actor,value);await service.registerResource(actor,value);for(let i=1;i<5;i++)await service.registerResource(actor,input(course.id,{title:String(i)}));
 const fresh=setup().service;await assert.rejects(fresh.registerResource(actor,input(course.id,{title:'six'})),{code:'RATE_LIMITED',retryAfterSeconds:60});clockMs-=1000;await assert.rejects(fresh.registerResource(actor,input(course.id,{title:'backwards'})),{code:'RATE_LIMITED'});clockMs+=61000;await fresh.registerResource(actor,input(course.id,{title:'after window'}));
});
test('attachment_gate_proof_binding_and_50MiB_are_enforced_before_creation',async()=>{
 const base=setup();const course=await newCourse(base.service);const pages=count('pages');for(const proof of [{filename:'different.txt',sizeBytes:10,verifiedUploaderId:'owner'},{filename:'synthetic.txt',sizeBytes:10,verifiedUploaderId:null},{filename:'synthetic.txt',sizeBytes:10,verifiedUploaderId:'other'}]){const {service}=setup({validateContribution:async()=>proof,resolveAuthorized:async()=>{throw new Error('unused');}});await assert.rejects(service.registerResource(actor,input(course.id)),{code:'PLATFORM_DEPENDENCY'});}
 const {service}=setup({validateContribution:async()=>({filename:'synthetic.txt',sizeBytes:50*1024*1024+1,verifiedUploaderId:'owner'}),resolveAuthorized:async()=>{throw new Error('unused');}});await assert.rejects(service.registerResource(actor,input(course.id)),{code:'LIMIT_EXCEEDED'});
 db.prepare("UPDATE course_libraries SET attachment_mode='blocked' WHERE id='t3-lib'").run();await assert.rejects(base.service.registerResource(actor,input(course.id)),{code:'PLATFORM_DEPENDENCY'});assert.ok((await base.service.createRegisteredCourse(actor,'t3-lib',{grade:'大一',name:'Blocked metadata '+ ++counter})).id);db.prepare("UPDATE course_libraries SET attachment_mode='verified' WHERE id='t3-lib'").run();assert.equal(count('pages'),pages+1);
});
test('failed_native_document_creation_rolls_back_metadata_and_idempotency',async()=>{
 const {service,host}=setup();const course=await newCourse(service);const transaction=host.runRegistrationTransaction.bind(host);const before=count('pages');const keys=count('course_idempotency');host.runRegistrationTransaction=(a,fn)=>transaction(a,w=>fn({...w,createDocument:()=>{throw new Error('injected create failure');}}));
 await assert.rejects(service.registerResource(actor,input(course.id)),/injected create failure/);await assert.rejects(service.createRegisteredCourse(actor,'t3-lib',{grade:'大一',name:'Failed '+ ++counter}),/injected create failure/);assert.equal(count('pages'),before);assert.equal(count('course_idempotency'),keys);assert.equal((db.prepare('SELECT COUNT(*) AS n FROM course_resources WHERE course_id=?').get(course.id) as {n:number}).n,0);
});

test('attachment_validation_race_rechecks_authorization_and_rolls_back',async()=>{
 const base=setup();const course=await newCourse(base.service);const before=count('pages');const keys=count('course_idempotency');
 const {service}=setup({validateContribution:async(a,u)=>{db.prepare("UPDATE course_libraries SET enabled=0 WHERE id='t3-lib'").run();return {filename:u.filename,sizeBytes:10,verifiedUploaderId:a.userId};},resolveAuthorized:async()=>{throw new Error('unused');}});
 try {await assert.rejects(service.registerResource(actor,input(course.id)),{code:'NOT_FOUND'});assert.equal(count('pages'),before);assert.equal(count('course_idempotency'),keys);} finally {db.prepare("UPDATE course_libraries SET enabled=1 WHERE id='t3-lib'").run();}
});
test('duplicate_precheck_hides_unreadable_and_recycled_resources',async()=>{
 const {service}=setup();const course=await newCourse(service);const value=input(course.id);const first=await service.registerResource(actor,value);const second=await service.registerResource(actor,{...value,idempotencyKey:'hidden-'+ ++counter,overrideDuplicate:true,duplicateNote:'Alternate'});
 db.prepare("UPDATE pages SET visibility='private',editor_id='other' WHERE id=?").run(first.resource.pageId);db.prepare('DELETE FROM page_editors WHERE page_id=? AND user_id=?').run(first.resource.pageId,actor.userId);db.prepare("UPDATE pages SET deleted_at='2026-10-03' WHERE id=?").run(second.resource.pageId);
 assert.deepEqual(await service.precheckResource(actor,value),{duplicates:[]});
 // Final duplicate safety still requires review, without disclosing inaccessible DTOs.
 await assert.rejects(service.registerResource(actor,input(course.id)),{code:'DUPLICATE_REVIEW_REQUIRED'});
});
test('shared_native_projection_excludes_owner_private_and_recycled_sources',async()=>{
 const {service,host,sync}=setup();const course=await newCourse(service);const privateResource=await service.registerResource(actor,input(course.id,{title:'PrivateSecret',teacherId:'t3-teacher'}));const recycled=await service.registerResource(actor,input(course.id,{title:'RecycledSecret'}));const publicResource=await service.registerResource(actor,input(course.id,{title:'PublicSample'}));
 const teacherPage=await host.createDocument(actor,{spaceId:'t3-grade',title:'Teacher reference',markdown:'Synthetic',purpose:'resource'});db.prepare("UPDATE pages SET visibility='private' WHERE id IN (?,?)").run(privateResource.resource.pageId,teacherPage.pageId);db.prepare("UPDATE pages SET deleted_at='2026-10-03' WHERE id=?").run(recycled.resource.pageId);db.prepare("UPDATE course_teachers SET page_id=? WHERE id='t3-teacher'").run(teacherPage.pageId);
 await host.runRegistrationTransaction(actor,()=>updateCourse(db,actor,course.id,getCourse(db,course.id)!.version,{introduction:'Current'}));assert.equal(await sync.syncCourseIndex(course.id,actor),'synced');
 const text=(db.prepare('SELECT content FROM pages WHERE id=?').get(course.indexPageId) as {content:string}).content;assert.match(text,/PublicSample/);assert.doesNotMatch(text,/PrivateSecret|RecycledSecret/);assert.doesNotMatch(text,new RegExp(teacherPage.pageId));assert.match(text,new RegExp(publicResource.resource.pageId));
});
test('resource_document_preserves_plain_note_and_authenticated_attachment_link',async()=>{
 const {service}=setup();const course=await newCourse(service);const result=await service.registerResource(actor,input(course.id,{note:'Synthetic note <script>alert(1)</script>'}));
 const text=(db.prepare('SELECT content FROM pages WHERE id=?').get(result.resource.pageId) as {content:string}).content;
 assert.match(text,/Synthetic note/);assert.doesNotMatch(text,/<script>/);assert.ok(text.includes(`/api/course-resources/resources/${result.resource.id}/file`));assert.doesNotMatch(text,/synthetic\.txt|\/uploads\//);
});
