import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ref } from 'vue';
import type { ContributionClient, Course, LibraryDto, OcrCoverageState, RegisterInput, Resource } from '../../types/course-resources';
import { useCourseContribution } from './useCourseContribution';
const library: LibraryDto = {id:'library',rootSpaceId:'root',gradeSpaceIds:{大一:'g1'},enabled:true,attachmentMode:'verified',version:1};
const course: Course={id:'c',libraryId:'library',indexPageId:'page-c',name:'数学',grade:'大一',introduction:'',coverUrl:null,teacherIds:['t'],version:1};
const resource: Resource={id:'r',courseId:'c',pageId:'page-r',teacherId:'t',year:2026,semester:'秋',kind:'课件',title:'章节',sequence:1,note:'原备注',originalName:'synthetic.txt',mime:'text/plain',sizeBytes:9,downloadName:'规范.txt',contributorId:'server-actor',createdAt:'2026-10-04T00:00:00Z',version:1,status:'active'};
const file={name:'synthetic.txt',type:'text/plain',size:9} as File;
function deferred<T>() {let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>resolve=r);return {resolve,promise};}
function setup(overrides:Partial<ContributionClient>={}) {
 const uploads:File[]=[]; const registrations:RegisterInput[]=[];
 const client:ContributionClient={createCourse:async()=>course,createTeacher:async()=>({id:'t',libraryId:'library',name:'老师',pageId:null}),precheckResource:async()=>({duplicates:[]}),registerResource:async input=>{registrations.push(structuredClone(input));return {resource,indexSync:'synced',replayed:false};},updateCourse:async()=>({...course,indexSync:'synced'}),updateResource:async()=>({...resource,indexSync:'synced'}),reportResource:async()=>({reportId:'report',status:'open'}),syncCourse:async()=>({indexSync:'synced'}),uploadCourseFile:async (_courseId,f)=>{uploads.push(f);return {size:9,url:'/unused',filename:'bound.txt',name:f.name,type:f.type};},getUploadOcrStatus:async()=>'none',...overrides};
 const ready=ref<LibraryDto|null>(library);const authorizedCourses=ref<Course[]>([course]);const flow=useCourseContribution(client,ready,authorizedCourses);
 Object.assign(flow.draft,{courseId:'c',teacherId:'t',year:'2026',semester:'秋',kind:'课件',title:'章节',sequence:'1',note:'原备注',file});
 return {flow,client,uploads,registrations,ready,authorizedCourses};
}
test('conditional_fields_and_duplicate_override_are_enforced',async()=>{
 const {flow,uploads}=setup({precheckResource:async()=>({duplicates:[resource]})});
 flow.draft.teacherId='';flow.draft.sequence='';assert.equal(await flow.precheck(),false);assert.ok(flow.errors.value.teacherId);assert.ok(flow.errors.value.sequence);
 flow.draft.kind='真题';assert.equal(await flow.precheck(),true);assert.equal(flow.stage.value,'duplicate');
 await flow.uploadAndRegister();assert.equal(uploads.length,0);flow.draft.overrideDuplicate=true;await flow.uploadAndRegister();assert.ok(flow.errors.value.duplicateNote);assert.equal(uploads.length,0);
 flow.draft.duplicateNote='新版修订';await flow.uploadAndRegister();assert.equal(flow.stage.value,'complete');assert.equal(flow.draft.note,'原备注');assert.equal(flow.uploadedRef.value?.originalName,'synthetic.txt');
});
test('all_shared_fields_four_digit_year_semester_and_50MiB_are_validated',async()=>{
 const {flow,uploads}=setup();for(const patch of [{courseId:''},{title:' '},{year:'26'},{year:'2026.0'},{semester:'冬'},{kind:'未知'},{sequence:'0'},{file:{...file,size:52428801} as File}]) {const prior={...flow.draft};Object.assign(flow.draft,patch);await flow.uploadAndRegister();assert.equal(uploads.length,0);assert.ok(Object.keys(flow.errors.value).length);Object.assign(flow.draft,prior);}
 flow.draft.file={...file,size:52428800} as File;await flow.uploadAndRegister();assert.equal(uploads.length,1);
});
test('registration_retry_does_not_upload_again_and_freezes_same_payload',async()=>{
 const calls:RegisterInput[]=[];const {flow,uploads}=setup({registerResource:async input=>{calls.push(structuredClone(input));if(calls.length===1)throw new Error('network');return {resource,indexSync:'synced',replayed:true};}});
 await flow.uploadAndRegister();assert.equal(flow.stage.value,'failed');const key=flow.idempotencyKey.value;flow.draft.title='edited';flow.draft.note='edited';await flow.retryRegistration();assert.equal(uploads.length,1);assert.equal(calls.length,2);assert.deepEqual(calls[1],calls[0]);assert.equal(calls[1].idempotencyKey,key);assert.equal(flow.stage.value,'complete');
});
test('pending_registration_occurs_once_and_reset_requires_success',async()=>{
 const {flow,uploads,registrations}=setup({registerResource:async()=>({resource,indexSync:'pending',replayed:false})});
 assert.equal(flow.resetAfterSuccess(),false);await flow.uploadAndRegister();assert.equal(flow.stage.value,'registered-pending');await flow.retryRegistration();await flow.uploadAndRegister();assert.equal(uploads.length,1);assert.equal(registrations.length,0);assert.equal(flow.result.value?.resource.id,'r');assert.equal(flow.resetAfterSuccess(),true);assert.equal(flow.stage.value,'editing');assert.equal(flow.uploadedRef.value,null);
});
test('blocked_or_missing_authorized_library_never_calls_upload',async()=>{
 const {flow,uploads,ready}=setup();for(const value of [null,{...library,attachmentMode:'blocked' as const},{...library,enabled:false}]){ready.value=value;await flow.uploadAndRegister();assert.equal(uploads.length,0);assert.match(flow.message.value,/平台|资料库/);assert.equal(flow.draft.file?.name,'synthetic.txt');}
});
test('double_click_and_cancel_upload_ignore_late_progress_and_callback',async()=>{
 const wait=deferred<{url:string;filename:string;name:string;type:string;size:number}>();let progress!:(n:number)=>void;let calls=0;const {flow,registrations}=setup({uploadCourseFile:async(_courseId,_f,p)=>{calls++;progress=p!;return wait.promise;}});
 const first=flow.uploadAndRegister();const second=flow.uploadAndRegister();await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1);progress(45);assert.equal(flow.progress.value,45);assert.equal(flow.cancelOperation(),true);progress(80);wait.resolve({size:9,url:'unused',filename:'late',name:file.name,type:file.type});await Promise.all([first,second]);assert.equal(registrations.length,0);assert.equal(flow.uploadedRef.value,null);assert.equal(flow.stage.value,'editing');assert.equal(flow.draft.file?.name,file.name);
});
test('register_request_cannot_be_cancelled_and_pending_response_cannot_be_resubmitted',async()=>{
 const wait=deferred<{resource:Resource;indexSync:'pending';replayed:boolean}>();let count=0;const {flow}=setup({registerResource:async()=>{count++;return wait.promise;}});const first=flow.uploadAndRegister();await new Promise(resolve=>setImmediate(resolve));assert.equal(flow.stage.value,'registering');assert.equal(flow.cancelOperation(),false);await flow.uploadAndRegister();wait.resolve({resource,indexSync:'pending',replayed:false});await first;await flow.uploadAndRegister();assert.equal(count,1);assert.equal(flow.result.value?.resource.contributorId,'server-actor');
});
test('new_course_teacher_flow_uses_server_uniqueness_and_preserves_draft',async()=>{
 const conflict={status:409,detail:{code:'CONFLICT',message:'同名课程已存在',fieldErrors:{name:'改选已有课程'}}};let courseInput:unknown;const {flow}=setup({createCourse:async(_id,input)=>{courseInput=input;throw conflict;},createTeacher:async()=>{throw conflict;}});
 assert.equal(await flow.createCourse('大一','数学'),null);assert.deepEqual(courseInput,{grade:'大一',name:'数学'});assert.equal(flow.draft.courseId,'c');assert.match(flow.message.value,/已有课程/);assert.equal(await flow.createTeacher('老师'),null);assert.equal(flow.draft.teacherId,'t');assert.equal(flow.draft.note,'原备注');
});
test('new_course_teacher_success_selects_server_ids_without_identity_fields',async()=>{
 const {flow}=setup();const created=await flow.createCourse('大一','数学');assert.equal(created?.id,'c');const teacher=await flow.createTeacher('老师');assert.equal(teacher?.id,'t');assert.equal(flow.draft.teacherId,'t');assert.equal('contributorId' in flow.draft,false);
});
test('structured_registration_conflict_preserves_file_fields_and_key',async()=>{
 const {flow}=setup({registerResource:async()=>{throw {status:409,detail:{code:'CONFLICT',message:'请核对版本',fieldErrors:{title:'冲突'}}};}});await flow.uploadAndRegister();assert.equal(flow.errors.value.title,'冲突');assert.match(flow.message.value,/版本/);assert.equal(flow.draft.title,'章节');assert.ok(flow.idempotencyKey.value);assert.ok(flow.uploadedRef.value);assert.equal(flow.resetAfterSuccess(),false);
});
test('precheck_reruns_for_changed_fields_and_retains_duplicate_note',async()=>{
 let checks=0;const {flow,uploads}=setup({precheckResource:async()=>{checks++;return {duplicates:checks===1?[]:[resource]};}});await flow.precheck();flow.draft.title='新章节';await flow.uploadAndRegister();assert.equal(checks,2);assert.equal(uploads.length,0);assert.equal(flow.stage.value,'duplicate');
});
test('readiness_revocation_after_precheck_blocks_upload_and_registration',async()=>{
 const wait=deferred<{duplicates:Resource[]}>();const {flow,ready,uploads}=setup({precheckResource:()=>wait.promise});const request=flow.uploadAndRegister();ready.value={...library,attachmentMode:'blocked'};wait.resolve({duplicates:[]});await request;assert.equal(uploads.length,0);assert.match(flow.message.value,/课程私有附件/);
});

test('upload_network_failure_preserves_draft_and_can_retry_upload_without_registration',async()=>{
 let uploads=0,registrations=0;const {flow}=setup({uploadCourseFile:async (_courseId,f)=>{uploads++;if(uploads===1)throw new Error('上传断网');return {size:9,url:'ignored',filename:'bound',name:f.name,type:f.type};},registerResource:async()=>{registrations++;return {resource,indexSync:'synced',replayed:false};}});
 await flow.uploadAndRegister();assert.equal(flow.stage.value,'failed');assert.equal(flow.uploadedRef.value,null);assert.equal(flow.draft.file?.name,file.name);assert.equal(flow.draft.note,'原备注');assert.equal(registrations,0);await flow.uploadAndRegister();assert.equal(uploads,2);assert.equal(registrations,1);assert.equal(flow.stage.value,'complete');
});
test('malformed_upload_result_is_not_registered_and_url_is_not_an_upload_reference',async()=>{
 const {flow,registrations}=setup({uploadCourseFile:async()=>({size:9,url:'https://ignored.test/file',filename:'',name:file.name,type:file.type})});await flow.uploadAndRegister();assert.equal(registrations.length,0);assert.equal(flow.uploadedRef.value,null);assert.match(flow.message.value,/文件标识/);
});
test('structured_precheck_rate_limit_keeps_field_errors_and_retry_after',async()=>{
 const {flow,uploads}=setup({precheckResource:async()=>{throw {detail:{code:'RATE_LIMITED',message:'登记过于频繁',retryAfterSeconds:30,fieldErrors:{title:'请核对标题'}}};}});await flow.uploadAndRegister();assert.equal(uploads.length,0);assert.equal(flow.errors.value.title,'请核对标题');assert.match(flow.message.value,/30/);assert.equal(flow.draft.title,'章节');
});
test('lost_library_context_during_upload_prevents_registration_and_keeps_uploaded_reference',async()=>{
 const wait=deferred<{url:string;filename:string;name:string;type:string;size:number}>();const {flow,ready,registrations}=setup({uploadCourseFile:()=>wait.promise});const request=flow.uploadAndRegister();await new Promise(resolve=>setImmediate(resolve));ready.value={...library,id:'another-library'};wait.resolve({size:9,url:'unused',filename:'bound',name:file.name,type:file.type});await request;assert.equal(registrations.length,0);assert.ok(flow.uploadedRef.value);assert.match(flow.message.value,/资料库/);
});
test('precheck_input_change_while_waiting_requires_new_precheck_before_upload',async()=>{
 const wait=deferred<{duplicates:Resource[]}>();const {flow,uploads}=setup({precheckResource:()=>wait.promise});const request=flow.uploadAndRegister();flow.draft.title='changed while waiting';wait.resolve({duplicates:[]});await request;assert.equal(uploads.length,0);assert.match(flow.message.value,/信息.*变化|重新检查/);
});

test('retained_blocked_library_course_requires_explicit_authorized_reselection_before_precheck_or_upload',async()=>{
 const prechecked:string[]=[];const {flow,ready,authorizedCourses,uploads,registrations}=setup({precheckResource:async input=>{prechecked.push(input.courseId);return {duplicates:[]};}});
 ready.value={...library,attachmentMode:'blocked'};assert.equal(await flow.precheck(),true);prechecked.length=0;
 ready.value={...library,id:'verified-library-b'};authorizedCourses.value=[{...course,id:'course-b',libraryId:'verified-library-b'}];
 assert.equal(await flow.precheck(),false);await flow.uploadAndRegister();assert.equal(prechecked.length,0);assert.equal(uploads.length,0);assert.equal(flow.draft.courseId,'c');assert.equal(flow.draft.file?.name,file.name);assert.equal(flow.draft.note,'原备注');assert.equal(flow.fileReady.value,false);assert.match(flow.message.value,/资料库.*课程|课程.*资料库/);
 assert.equal(flow.selectCourse('course-b'),true);assert.equal(flow.draft.teacherId,'');flow.draft.kind='真题';flow.draft.sequence='';await flow.uploadAndRegister();assert.equal(uploads.length,1);assert.equal(registrations[0].courseId,'course-b');assert.deepEqual(prechecked,['course-b']);
});
test('missing_authorized_course_binding_never_defaults_to_current_verified_library',async()=>{
 const {client,uploads}=setup();const flow=useCourseContribution(client,ref(library));Object.assign(flow.draft,{courseId:'c',teacherId:'t',year:'2026',semester:'秋',kind:'课件',title:'章节',sequence:'1',note:'原备注',file});await flow.uploadAndRegister();assert.equal(uploads.length,0);assert.equal(flow.fileReady.value,false);assert.ok(flow.errors.value.courseId);
});
test('an_authorized_course_dto_from_another_library_cannot_borrow_current_readiness',async()=>{
 const {client,uploads}=setup();const flow=useCourseContribution(client,ref({...library,id:'library-b'}),ref([course]));Object.assign(flow.draft,{courseId:'c',teacherId:'t',year:'2026',semester:'秋',kind:'课件',title:'章节',sequence:'1',note:'原备注',file});await flow.uploadAndRegister();assert.equal(uploads.length,0);assert.equal(flow.fileReady.value,false);assert.equal(flow.selectCourse('c'),false);
});
test('uploaded_attempt_retains_original_context_key_and_payload_across_library_navigation',async()=>{
 const calls:RegisterInput[]=[];const {flow,ready,authorizedCourses,uploads}=setup({registerResource:async input=>{calls.push(structuredClone(input));if(calls.length===1)throw new Error('network');return {resource,indexSync:'pending',replayed:true};}});
 await flow.uploadAndRegister();const key=flow.idempotencyKey.value,uploaded={...flow.uploadedRef.value};ready.value={...library,id:'library-b'};authorizedCourses.value=[{...course,id:'b',libraryId:'library-b'}];await flow.retryRegistration();assert.equal(calls.length,1);assert.equal(flow.draft.courseId,'c');assert.deepEqual(flow.uploadedRef.value,uploaded);assert.equal(flow.idempotencyKey.value,key);assert.equal(flow.selectCourse('b'),false);
 ready.value=library;authorizedCourses.value=[course];await flow.retryRegistration();assert.equal(uploads.length,1);assert.equal(calls.length,2);assert.deepEqual(calls[1],calls[0]);assert.equal(flow.stage.value,'registered-pending');ready.value={...library,id:'library-b'};await flow.uploadAndRegister();assert.equal(calls.length,2);assert.equal(flow.result.value?.resource.courseId,'c');
});

const finalDuplicate = {status:409,detail:{code:'DUPLICATE_REVIEW_REQUIRED',message:'疑似重复，请确认并说明仍上传的原因'}};
test('clean_precheck_final_duplicate_requires_confirmation_and_reason_then_reuses_frozen_upload',async()=>{
 const calls:RegisterInput[]=[];let checks=0;
 const {flow,uploads}=setup({precheckResource:async()=>{checks++;return {duplicates:[]};},registerResource:async input=>{calls.push(structuredClone(input));if(calls.length===1)throw finalDuplicate;return {resource,indexSync:'pending',replayed:false};}});
 await flow.uploadAndRegister();assert.equal(checks,1);assert.equal(uploads.length,1);assert.equal(flow.frozen.value,true);assert.equal(flow.resetAfterSuccess(),false);
 await flow.retryRegistration();assert.equal(calls.length,1);assert.ok(flow.errors.value.duplicateNote);
 flow.draft.overrideDuplicate=true;flow.draft.duplicateNote='  ';await flow.retryRegistration();assert.equal(calls.length,1);assert.ok(flow.errors.value.duplicateNote);
 flow.draft.title='不可改写的标题';flow.draft.note='不可改写的备注';flow.draft.year='2030';flow.draft.file={...file,name:'other.txt'} as File;flow.draft.duplicateNote=' 新版补充章节 ';
 await flow.retryRegistration();assert.equal(uploads.length,1);assert.equal(checks,1);assert.equal(calls.length,2);assert.deepEqual(calls[1],{...calls[0],overrideDuplicate:true,duplicateNote:'新版补充章节'});assert.deepEqual(flow.registrationContext.value,{libraryId:'library',courseId:'c'});assert.equal(flow.stage.value,'registered-pending');await flow.retryRegistration();assert.equal(calls.length,2);
});
test('final_duplicate_with_no_authorized_dto_has_explicit_review_state_without_resource_details',async()=>{
 const {flow}=setup({registerResource:async()=>{throw finalDuplicate;}});await flow.uploadAndRegister();
 assert.equal(flow.stage.value,'duplicate-review');assert.equal(flow.duplicateReviewRequired.value,true);assert.deepEqual(flow.duplicates.value,[]);assert.equal(flow.result.value,null);assert.match(flow.message.value,/登记.*未完成|尚未登记/);assert.equal(flow.frozen.value,true);
});
test('final_duplicate_amendment_keeps_original_context_and_uncertain_retry_keeps_updated_snapshot',async()=>{
 const calls:RegisterInput[]=[];const {flow,ready,authorizedCourses,uploads}=setup({registerResource:async input=>{calls.push(structuredClone(input));if(calls.length===1)throw finalDuplicate;if(calls.length===2)throw new Error('uncertain network');return {resource,indexSync:'synced',replayed:true};}});
 await flow.uploadAndRegister();flow.draft.overrideDuplicate=true;flow.draft.duplicateNote='核对后补充新版';
 ready.value={...library,id:'library-b'};authorizedCourses.value=[{...course,id:'b',libraryId:'library-b'}];await flow.retryRegistration();assert.equal(calls.length,1);assert.equal(flow.selectCourse('b'),false);
 ready.value=library;authorizedCourses.value=[course];flow.draft.courseId='b';flow.draft.title='不应替换原始快照';await flow.retryRegistration();
 assert.equal(calls.length,2);assert.deepEqual(calls[1],{...calls[0],overrideDuplicate:true,duplicateNote:'核对后补充新版'});assert.equal(flow.stage.value,'failed');assert.equal(flow.duplicateReviewRequired.value,false);
 flow.draft.overrideDuplicate=false;flow.draft.duplicateNote='网络不确定期间禁止改写';await flow.retryRegistration();assert.equal(calls.length,3);assert.deepEqual(calls[2],calls[1]);assert.equal(uploads.length,1);assert.deepEqual(flow.registrationContext.value,{libraryId:'library',courseId:'c'});assert.equal(flow.stage.value,'complete');
});


test('course upload sends the frozen authorized course ID to its dedicated client method', async () => {
 let observed='';const {flow}=setup({uploadCourseFile:async(id,f)=>{observed=id;return {filename:'private.txt',name:f.name,type:f.type,size:f.size};}});
 await flow.uploadAndRegister();assert.equal(observed,'c');assert.equal(flow.stage.value,'complete');
});

const ocrReview = {status:409,detail:{code:'OCR_REVIEW_REQUIRED',message:'OCR 尚未完成或不可用，内容相似度尚未评估'}};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('ocr_pending_blocks_registration_and_auto_clears_when_status_becomes_ok',async()=>{
 const calls:RegisterInput[]=[];const statuses:OcrCoverageState[]=['pending','ok'];let polls=0;
 const {flow,uploads}=setup({registerResource:async input=>{calls.push(structuredClone(input));if(calls.length===1)throw ocrReview;return {resource,indexSync:'pending',replayed:false};},getUploadOcrStatus:async():Promise<OcrCoverageState>=>{polls++;return statuses.shift() ?? 'ok';}});
 await flow.uploadAndRegister();await flush();
 assert.equal(uploads.length,1);assert.equal(calls.length,1);assert.equal(flow.stage.value,'duplicate-review');
 assert.equal(flow.ocrReviewRequired.value,true);assert.equal(flow.ocrState.value,'pending');assert.equal(flow.ocrPolling.value,true);assert.equal(polls,1);
 assert.equal(flow.duplicateReviewRequired.value,false);assert.equal(flow.result.value,null);assert.match(flow.message.value,/尚未登记/);
 const start=Date.now();while((polls<2||flow.ocrReviewRequired.value)&&Date.now()-start<5000)await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(flow.ocrReviewRequired.value,false);assert.equal(flow.ocrState.value,'ok');assert.equal(flow.ocrPolling.value,false);assert.match(flow.message.value,/文字识别已完成/);
 await flow.retryRegistration();
 assert.equal(calls.length,2);assert.equal(uploads.length,1);assert.deepEqual(calls[1],calls[0]);assert.equal(flow.idempotencyKey.value,calls[0].idempotencyKey);
 assert.equal(flow.stage.value,'registered-pending');assert.equal(flow.ocrReviewRequired.value,false);
});
test('ocr_failed_and_unavailable_require_informed_continue_without_reupload',async()=>{
 for(const status of ['failed','unavailable'] as const) {
  const calls:RegisterInput[]=[];
  const {flow,uploads}=setup({registerResource:async input=>{calls.push(structuredClone(input));if(calls.length===1)throw ocrReview;return {resource,indexSync:'synced',replayed:false};},getUploadOcrStatus:async()=>status});
  await flow.uploadAndRegister();await flush();
  assert.equal(flow.ocrReviewRequired.value,true);assert.equal(flow.ocrState.value,status);assert.match(flow.message.value,status==='failed'?/处理失败/:/未配置/);
  await flow.retryRegistration();assert.equal(calls.length,1);assert.ok(flow.errors.value.duplicateNote);assert.match(flow.message.value,/仍登记/);
  flow.draft.overrideDuplicate=true;await flow.retryRegistration();assert.equal(calls.length,1);assert.ok(flow.errors.value.duplicateNote);
  flow.draft.duplicateNote='已知 OCR 未完成，确认内容不重复';
  await flow.retryRegistration();
  assert.equal(calls.length,2);assert.equal(uploads.length,1);assert.deepEqual(calls[1],{...calls[0],overrideDuplicate:true,duplicateNote:'已知 OCR 未完成，确认内容不重复'});
  assert.equal(flow.stage.value,'complete');assert.equal(flow.ocrReviewRequired.value,false);
 }
});
test('ocr_status_query_failure_keeps_informed_continue_available',async()=>{
 const calls:RegisterInput[]=[];
 const {flow,uploads}=setup({registerResource:async input=>{calls.push(structuredClone(input));if(calls.length===1)throw ocrReview;return {resource,indexSync:'synced',replayed:false};},getUploadOcrStatus:async()=>{throw new Error('状态接口断网');}});
 await flow.uploadAndRegister();await flush();
 assert.equal(flow.stage.value,'duplicate-review');assert.equal(flow.ocrReviewRequired.value,true);assert.equal(flow.result.value,null);assert.equal(flow.ocrPolling.value,false);
 flow.draft.overrideDuplicate=true;flow.draft.duplicateNote='无法查询状态，知情继续';
 await flow.retryRegistration();
 assert.equal(calls.length,2);assert.equal(uploads.length,1);assert.equal(flow.stage.value,'complete');
});
