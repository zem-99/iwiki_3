import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectScope, ref } from 'vue';
import type { Course, CourseClient, CourseDetail, LibraryDto, Resource, Teacher } from '../../types/course-resources';
import { useCourseLibrary } from './useCourseLibrary';
const course = (id: string, libraryId = 'library'): Course => ({ id, libraryId, indexPageId: `index-${id}`, name: `课程${id}`, grade: '大二', introduction: '介绍', coverUrl: null, teacherIds: ['t'], version: 1 });
const teacher: Teacher = { id: 't', libraryId: 'library', name: '授权教师', pageId: null };
const resource = (id: string, courseId = 'A', fields: Partial<Resource> = {}): Resource => ({ id, courseId, pageId: `page-${id}`, teacherId: 't', year: 2026, semester: '秋', kind: '课件', title: id, sequence: 1, note: '', originalName: 'file.pdf', mime: 'application/pdf', sizeBytes: 1024, downloadName: 'file.pdf', contributorId: 'not-a-teacher', createdAt: '2026-10-04T00:00:00Z', version: 1, status: 'active', ...fields });
const detail = (id: string, resources = [resource('r',id)], libraryId = 'library'): CourseDetail => ({ course: course(id,libraryId), teachers: [teacher], resources, indexSync: 'synced' });
const library = (id: string, mode: 'blocked' | 'verified' = 'verified'): LibraryDto => ({ id, rootSpaceId: 'root', gradeSpaceIds: { 大二: 'grade' }, enabled: true, attachmentMode: mode, version: 1 });
function client(overrides: Partial<CourseClient> = {}): CourseClient { return { getCourseLibrary: async id => library(id), listCourses: async id => [course('A',id)], getCourse: async id => detail(id), listTeachers: async () => [teacher], searchCourseLibrary: async () => ({ courses: [], resources: [] }), ...overrides }; }
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (reason: unknown) => void; const promise = new Promise<T>((a,b) => { resolve=a; reject=b; }); return { promise,resolve,reject }; }
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
function setup(input = client()) { const scope = effectScope(); const libraryId = ref('library'); const state = scope.run(() => useCourseLibrary(libraryId,input))!; return { scope,libraryId,state }; }
function assertDeniedCollections(state: ReturnType<typeof useCourseLibrary>) {
  assert.equal(state.status.value,'denied'); assert.equal(state.loading.value,false);
  assert.equal(state.currentCourse.value,null); assert.deepEqual(state.teachers.value,[]);
  assert.deepEqual(state.courses.value,[]); assert.deepEqual(state.libraryTeachers.value,[]);
  assert.equal(state.searchResult.value,null); assert.deepEqual(state.searchResources.value,[]);
  assert.deepEqual(state.allResources.value,[]); assert.deepEqual(state.resources.value,[]);
  assert.deepEqual(state.yearOptions.value,[]); assert.deepEqual(state.downloadableIds.value,[]);
  assert.deepEqual(state.selection.value.selectedIds,[]); assert.deepEqual(state.selectedResources.value,[]);
  assert.equal(state.selectedCount.value,0); assert.equal(state.selectedSizeBytes.value,0);
  assert.equal(state.indexSync.value,null); assert.equal(state.syncNotice.value,null);
  assert.equal(state.error.value,'资料不可用或无权访问。');
}

test('successful_search_then_denied_detail_clears_every_exposed_server_collection', async () => {
  const found={...resource('r-A'),courseName:course('A').name,indexPageId:'index-A'};
  const {scope,state}=setup(client({searchCourseLibrary:async()=>({courses:[course('A')],resources:[found]}),getCourse:async()=>{throw {status:404,detail:{code:'FORBIDDEN',message:'private title must not leak'}};}}));
  await settle(); await state.search('A');
  assert.equal(state.courses.value[0].name,'课程A'); assert.equal(state.searchResources.value[0].title,'r-A'); assert.ok(state.searchResult.value);
  await state.loadCourse('A'); assertDeniedCollections(state); assert.equal(state.query.value.q,'A'); scope.stop();
});
test('successful_library_list_then_denied_detail_clears_cached_list_and_selection', async () => {
  let denied=false;
  const {scope,state}=setup(client({getCourse:async id=>{if(denied)throw {status:403,detail:{code:'FORBIDDEN',message:'private'}};return detail(id);}}));
  await settle(); assert.equal(state.courses.value[0].name,'课程A'); assert.equal(state.libraryTeachers.value[0].name,'授权教师');
  await state.loadCourse('A'); state.toggleResource('r'); assert.equal(state.selectedCount.value,1);
  denied=true; await state.loadCourse('A'); assertDeniedCollections(state); scope.stop();
});
test('denied_detail_invalidates_late_library_and_search_publication', async () => {
  const config=deferred<LibraryDto>(),searchWait=deferred<{courses:Course[];resources:[]}>();
  const {scope,state}=setup(client({getCourseLibrary:()=>config.promise,searchCourseLibrary:()=>searchWait.promise,getCourse:async()=>{throw {status:404,detail:{code:'FORBIDDEN',message:'private'}};}}));
  const searchRequest=state.search('A'); await state.loadCourse('A');
  assertDeniedCollections(state);
  config.resolve(library('library')); searchWait.resolve({courses:[course('A')],resources:[]}); await searchRequest; await settle();
  assertDeniedCollections(state); assert.equal(state.library.value,null); assert.equal(state.query.value.q,'A'); scope.stop();
});

test('stale_course_response_cannot_replace_current_course', async () => {
  const a=deferred<CourseDetail>(), b=deferred<CourseDetail>(); const {scope,state}=setup(client({getCourse:id=>id==='A'?a.promise:b.promise})); await settle();
  const first=state.loadCourse('A'); const second=state.loadCourse('B'); b.resolve(detail('B')); await second; a.resolve(detail('A')); await first;
  assert.equal(state.currentCourse.value?.id,'B'); assert.equal(state.resources.value[0].courseId,'B'); assert.equal(state.loading.value,false); scope.stop();
});
test('denied_course_clears_prior_title_resources_teachers_and_selection', async () => {
  const {scope,state}=setup(client({getCourse:async id=>{if(id==='denied')throw {status:404,detail:{code:'FORBIDDEN',message:'private title must not leak'}};return detail(id);}})); await settle(); await state.loadCourse('A'); state.toggleResource('r');
  const pending=state.loadCourse('denied'); assert.equal(state.currentCourse.value,null); assert.deepEqual(state.resources.value,[]); assert.deepEqual(state.selection.value.selectedIds,[]); await pending;
  assert.equal(state.status.value,'denied'); assert.equal(state.currentCourse.value,null); assert.deepEqual(state.teachers.value,[]); assert.match(state.error.value ?? '',/无权|不可用/); assert.doesNotMatch(state.error.value ?? '',/private title/); scope.stop();
});
test('library_switch_clears_immediately_and_ignores_old_course_and_library_results', async () => {
  const old=deferred<CourseDetail>(); const {scope,state,libraryId}=setup(client({getCourse:()=>old.promise})); await settle(); const pending=state.loadCourse('A'); libraryId.value='new';
  assert.equal(state.currentCourse.value,null); assert.deepEqual(state.selection.value.selectedIds,[]); await settle(); old.resolve(detail('A')); await pending;
  assert.equal(state.library.value?.id,'new'); assert.equal(state.currentCourse.value,null); assert.equal(state.courses.value[0].libraryId,'new'); scope.stop();
});
test('pending_detail_keeps_registered_resources_and_authoritative_dto_order', async () => {
  const items=[resource('second','A',{year:2025,sequence:2}),resource('first','A',{sequence:1})];
  const {scope,state}=setup(client({getCourse:async()=>({...detail('A',items),indexSync:'pending'})})); await settle(); await state.loadCourse('A');
  assert.deepEqual(state.resources.value.map(r=>r.id),['second','first']); assert.equal(state.indexSync.value,'pending'); assert.ok(state.syncNotice.value); assert.match(state.syncNotice.value,/同步/); assert.equal(state.teachers.value[0].name,'授权教师'); scope.stop();
});
test('all_teacher_year_semester_changes_clear_hidden_selection_with_notice', async () => {
  const {scope,state}=setup(); await settle(); await state.loadCourse('A');
  for(const patch of [{teacherId:'none'},{teacherId:'t',year:2025},{year:2026,semester:'春' as const}]) {state.setFilters({teacherId:'',year:null,semester:''}); state.toggleResource('r'); state.setFilters(patch); assert.deepEqual(state.selection.value.selectedIds,[]); assert.ok(state.selection.value.notice); assert.deepEqual(state.resources.value,[]);}
  assert.deepEqual(state.yearOptions.value,[2026]); scope.stop();
});
test('inactive_non_downloadable_and_missing_resources_are_reconciled', async () => {
  const items=[resource('a'),resource('b'),resource('c')];const {scope,state}=setup(client({getCourse:async()=>detail('A',items)}));await settle();await state.loadCourse('A');items.forEach(r=>state.toggleResource(r.id));
  state.setDownloadableIds(['a','b']);assert.deepEqual(state.selection.value.selectedIds,['a','b']);
  state.reconcileResources([resource('a','A',{status:'removed'}),resource('b')]);assert.deepEqual(state.selection.value.selectedIds,['b']);assert.equal(state.selectedCount.value,1);assert.equal(state.selectedSizeBytes.value,1024);scope.stop();
});
test('twenty_unique_cap_and_empty_download_suppression', async () => {
  const items=Array.from({length:21},(_,i)=>resource(`r${i}`));const {scope,state}=setup(client({getCourse:async()=>detail('A',[...items,items[0]])}));await settle();await state.loadCourse('A');let calls=0;
  assert.equal(state.downloadSelection(()=>{calls++;}),false);assert.equal(calls,0);
  items.forEach(r=>state.toggleResource(r.id));assert.equal(state.selectedCount.value,20);assert.match(state.selection.value.notice ?? '',/20/);assert.equal(state.selectedSizeBytes.value,20*1024);
  assert.equal(state.downloadSelection(ids=>{calls++;assert.deepEqual(ids,items.slice(0,20).map(r=>r.id));}),true);assert.equal(calls,1);scope.stop();
});
test('blocked_attachment_mode_browses_metadata_without_admitting_downloads', async () => {
  const {scope,state}=setup(client({getCourseLibrary:async id=>library(id,'blocked')}));await settle();await state.loadCourse('A');assert.equal(state.resources.value.length,1);assert.deepEqual(state.downloadableIds.value,[]);state.toggleResource('r');assert.equal(state.selectedCount.value,0);assert.ok(state.downloadNotice.value); assert.match(state.downloadNotice.value,/平台|验证/);scope.stop();
});
test('stale_search_cannot_replace_latest_query_and_query_context_clears_course', async () => {
  const old=deferred<{courses:Course[];resources:[]}>();const {scope,state}=setup(client({searchCourseLibrary:async(_,q)=>q==='old'?old.promise:{courses:[course('new')],resources:[]}}));await settle();await state.loadCourse('A');state.toggleResource('r');
  const first=state.search('old');assert.equal(state.currentCourse.value,null);assert.equal(state.selectedCount.value,0);await state.search('new');old.resolve({courses:[course('old')],resources:[]});await first;assert.equal(state.courses.value[0].id,'new');assert.equal(state.query.value.q,'new');scope.stop();
});
test('stale_errors_and_disposed_response_cannot_clear_or_repopulate_current_state', async () => {
  const old=deferred<CourseDetail>();const {scope,state}=setup(client({getCourse:id=>id==='A'?old.promise:Promise.resolve(detail(id))}));await settle();const first=state.loadCourse('A');await state.loadCourse('B');old.reject({status:404,detail:{code:'FORBIDDEN',message:'denied'}});await first;assert.equal(state.currentCourse.value?.id,'B');assert.equal(state.error.value,null);
  const next=deferred<CourseDetail>();const other=setup(client({getCourse:()=>next.promise}));await settle();const request=other.state.loadCourse('A');other.scope.stop();next.resolve(detail('A'));await request;assert.equal(other.state.currentCourse.value,null);scope.stop();
});
test('library_denial_cancels_pending_detail_and_disabled_metadata', async () => {
  const libraryWait=deferred<LibraryDto>(),courseWait=deferred<CourseDetail>();const {scope,state}=setup(client({getCourseLibrary:()=>libraryWait.promise,getCourse:()=>courseWait.promise}));const request=state.loadCourse('A');libraryWait.reject({status:404,detail:{code:'FORBIDDEN',message:'denied'}});await settle();courseWait.resolve(detail('A'));await request;assert.equal(state.currentCourse.value,null);assert.deepEqual(state.courses.value,[]);assert.equal(state.status.value,'denied');scope.stop();
});
test('a_late_initial_library_list_does_not_replace_newer_search_results', async () => {
  const pending=deferred<LibraryDto>();const {scope,state}=setup(client({getCourseLibrary:()=>pending.promise,searchCourseLibrary:async()=>({courses:[course('search')],resources:[]})}));
  await state.search('query');pending.resolve(library('library'));await settle();assert.equal(state.courses.value[0].id,'search');assert.equal(state.query.value.q,'query');scope.stop();
});
test('course_switch_preserves_readable_selection_clear_notice', async () => {
  const {scope,state}=setup();await settle();await state.loadCourse('A');state.toggleResource('r');await state.loadCourse('B');assert.deepEqual(state.selection.value.selectedIds,[]);assert.match(state.selection.value.notice ?? '',/课程|清空/);scope.stop();
});
test('a_late_library_result_cannot_replace_current_library_or_courses', async () => {
  const old=deferred<LibraryDto>();const {scope,state,libraryId}=setup(client({getCourseLibrary:id=>id==='library'?old.promise:Promise.resolve(library(id))}));libraryId.value='new';await settle();old.resolve(library('library'));await settle();assert.equal(state.library.value?.id,'new');assert.equal(state.courses.value[0].libraryId,'new');scope.stop();
});
test('mismatched_course_identity_is_rejected_without_showing_other_context', async () => {
  const {scope,state}=setup(client({getCourse:async()=>detail('B')}));await settle();await state.loadCourse('A');assert.equal(state.currentCourse.value,null);assert.equal(state.status.value,'error');assert.deepEqual(state.resources.value,[]);scope.stop();
});
test('library_denial_cancels_concurrent_search_and_exposes_denied_status', async () => {
  const wait=deferred<LibraryDto>();const {scope,state}=setup(client({getCourseLibrary:()=>wait.promise,searchCourseLibrary:async()=>({courses:[course('found')],resources:[]})}));await state.search('term');wait.reject({status:404,detail:{code:'FORBIDDEN',message:'private'}});await settle();assert.equal(state.status.value,'denied');assert.match(state.error.value ?? '',/无权|不可用/);assert.deepEqual(state.courses.value,[]);scope.stop();
});
test('unknown_bytes_or_removed_status_cannot_enter_known_download_selection', async () => {
  const {scope,state}=setup(client({getCourse:async()=>detail('A',[resource('unknown','A',{sizeBytes:NaN}),resource('removed','A',{status:'removed'}),resource('zero','A',{sizeBytes:0})])}));await settle();await state.loadCourse('A');assert.deepEqual(state.downloadableIds.value,['zero']);state.toggleResource('unknown');state.toggleResource('removed');assert.equal(state.selectedCount.value,0);state.toggleResource('zero');assert.equal(state.selectedCount.value,1);assert.equal(state.selectedSizeBytes.value,0);scope.stop();
});
test('course_list_is_fetched_once_as_a_full_list_and_grade_switch_stays_local', async () => {
  const listCalls: Array<string|undefined> = [];
  const { scope, state } = setup(client({ listCourses: async (id, grade) => { listCalls.push(grade); return [course('A',id), course('B',id)]; } }));
  await settle();
  // 只取一次，且不带年级：年级过滤交给视图（CourseLibraryContent 按 activeGrade 过滤）
  assert.deepEqual(listCalls, [undefined]);
  assert.equal(state.courses.value.length, 2);
  // 切年级不再触发任何请求，也不会回到 loading 中间态
  await state.setGrade('大二');
  assert.deepEqual(listCalls, [undefined]);
  assert.equal(state.query.value.grade, '大二');
  assert.equal(state.loading.value, false);
  assert.equal(state.status.value, 'ready');
  // 换回根视图同样不发请求
  await state.setGrade(null);
  assert.deepEqual(listCalls, [undefined]);
  assert.equal(state.query.value.grade, null);
  scope.stop();
});
