import {enrollFixtureUsers,grantFixtureTeacher} from './native-test-support.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RegisterInput, AttachmentPlatform } from './contracts.js';
process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-t4-data-'));
process.env.IWIKI_UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'iwiki-t4-upload-'));
const { db, initSchema } = await import('../../db/init.js');
initSchema();
const { CourseHostAdapter } = await import('./host-adapter.js');
const { renderCourseIndex } = await import('./projection.js');
const { createCourseRegistrationService } = await import('./registration.js');
const { createCourseSyncService } = await import('./sync.js');
for (const id of ['contributor', 'maintainer', 'denied'])
    db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run(id, id, id);
db.prepare("INSERT INTO platform_admins(oauth_id,added_at) VALUES ('maintainer','2026-10-04')").run();
db.prepare("INSERT INTO teams(id,name) VALUES ('team','Synthetic')").run();
for (const [id, parent] of [['root', null], ['g1', 'root'], ['g2', 'root'], ['g4', 'root']])
    db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,?,?,?,?,?,?)').run(id, 'team', id, 'public', '2026-10-04', 'maintainer', parent);
db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids) VALUES ('lib','root','{"大一":"g1","大二":"g2","大四":"g4"}',1,'verified','["maintainer"]')`).run();
db.prepare("INSERT INTO course_teachers(id,library_id,name) VALUES ('teacher','lib','张老师')").run();
enrollFixtureUsers(db);grantFixtureTeacher(db,'contributor','lib');
const host = new CourseHostAdapter(renderCourseIndex);
const sync = createCourseSyncService({ db, host });
const filename = 'synthetic.txt';
writeFileSync(join(process.env.IWIKI_UPLOAD_DIR!, filename), 'synthetic');
const platform: AttachmentPlatform = { validateContribution: async (a, u) => ({ filename: u.filename, sizeBytes: 9, verifiedUploaderId: a.userId }), resolveAuthorized: async () => ({ absolutePath: join(process.env.IWIKI_UPLOAD_DIR!, filename), sizeBytes: 9, verifiedUploaderId: 'contributor' }) };
const registration = createCourseRegistrationService({ db, host, platform, sync });
const contributor = { userId: 'contributor' }, maintainer = { userId: 'maintainer' }, denied = { userId: 'denied' };
let serial = 0;
async function fixture(name = '高等数学') {
    const course = await registration.createRegisteredCourse(contributor, 'lib', { grade: '大一', name: name + ++serial });
    const input: RegisterInput = { courseId: course.id, teacherId: 'teacher', year: 2026, semester: '秋', kind: '课件', title: '极限', sequence: 1, note: 'Synthetic note', upload: { filename, originalName: 'original.txt', mime: 'text/plain' }, idempotencyKey: 'k' + serial, overrideDuplicate: false, duplicateNote: '' };
    const result = await registration.registerResource(contributor, input);
    return { course, input, resource: result.resource };
}
function hide(pageId: string) {
    db.prepare("UPDATE pages SET visibility='private',editor_id='contributor' WHERE id=?").run(pageId);
    db.prepare('DELETE FROM page_editors WHERE page_id=? AND user_id!=?').run(pageId, 'contributor');
}
const module = await import('./query.js').catch(() => null);
function service() {
    assert.ok(module, 'T4 query implementation required');
    return module.createCourseQueryService({ db, host });
}
test('search_matches_substrings_after_authorization', async () => {
    const { course, resource } = await fixture();
    const q = service();
    for (const word of ['高等数学', '张老师', '极限']) {
        const result = await q.searchLibrary(contributor, 'lib', word);
        assert.equal(result.courses.length, 1);
        assert.equal(result.resources.length, word==='极限'?1:0);
        if(word!=='极限')continue;
        assert.equal(result.resources[0].courseId, course.id);
        assert.equal(result.resources[0].indexPageId, course.indexPageId);
        assert.equal('filename' in result.resources[0], false);
    }
    hide(resource.pageId);
    assert.equal((await q.searchLibrary(denied, 'lib', '极限')).resources.length, 0);
    hide(course.indexPageId);
    assert.equal(JSON.stringify(await q.searchLibrary(denied, 'lib', '高等数学')).includes(course.name), false);
    await assert.rejects(q.queryCourse(denied, course.id), { code: 'NOT_FOUND' });
});
test('context_and_default_grades_use_registration_only', async () => {
    const { course, resource } = await fixture('Context');
    const q = service();
    assert.equal((await q.getContext(contributor, 'g1', resource.pageId)).kind, 'resource');
    assert.equal((await q.getContext(contributor, 'g1', course.indexPageId)).kind, 'course');
    assert.equal((await q.getContext(contributor, 'g1', 'unregistered')).courseId, null);
    await registration.createRegisteredCourse(contributor, 'lib', { grade: '大四', name: 'Historical' });
    assert.equal((await q.listCourses(contributor, 'lib')).some(c => c.grade === '大四'), true);
    assert.equal((await q.searchLibrary(contributor, 'lib', 'Historical')).courses.length, 1);
    assert.equal('maintainerIds' in (await q.getLibrary(contributor, 'lib')), false);
    assert.equal((await q.getContext(maintainer, 'g1')).canMaintain, true);
});
test('queries_derive_download_names_from_current_course', async () => {
    const { course, resource } = await fixture('Rename');
    const q = service();
    db.prepare('UPDATE course_courses SET name=? WHERE id=?').run('新课程名', course.id);
    const result = await q.queryCourse(contributor, course.id);
    assert.match(result.resources.find(r => r.id === resource.id)!.downloadName, /新课程名/);
    assert.equal('normalizedName' in result.course, false);
});
test('trusted_download_resolver_rechecks_status_location_mode_and_current_identity', async () => {
    const { course, resource } = await fixture('Download');
    const q = service();
    const result = await q.resolveDownloadResource(contributor, resource.id);
    assert.equal(result.resource.filename, filename);
    assert.equal(result.resource.version, resource.version);
    assert.equal(result.library.id, 'lib');
    db.prepare('UPDATE course_courses SET name=? WHERE id=?').run('Current download', course.id);
    assert.match((await q.resolveDownloadResource(contributor, resource.id)).resource.downloadName, /Current download/);
    hide(resource.pageId);
    await assert.rejects(q.resolveDownloadResource(denied, resource.id), { code: 'NOT_FOUND' });
    db.prepare("UPDATE course_libraries SET attachment_mode='blocked' WHERE id='lib'").run();
    await assert.rejects(q.resolveDownloadResource(contributor, resource.id), { code: 'PLATFORM_DEPENDENCY' });
    db.prepare("UPDATE course_libraries SET attachment_mode='verified' WHERE id='lib'").run();
    db.prepare("UPDATE course_resources SET status='removed' WHERE id=?").run(resource.id);
    await assert.rejects(q.resolveDownloadResource(contributor, resource.id), { code: 'NOT_FOUND' });
});
test('disabled_registered_index_retains_only_native_readable_identity_and_keeps_module_closed', async () => {
    const {course,resource}=await fixture('Disabled Context');
    const q=service();
    const empty={library:null,courseId:null,kind:null,resourceId:null,canMaintain:false};
    const enabled=await q.getContext(contributor,'g1',course.indexPageId);
    assert.equal(enabled.kind,'course');assert.equal(enabled.library?.id,'lib');
    assert.equal((await q.getContext(contributor,'g1',resource.pageId)).kind,'resource');
    db.prepare("INSERT INTO pages(id,space_id,title,content,visibility,editor_id,updated_at,published) VALUES ('ordinary-same-name','g1',?,'Ordinary body','public','contributor','2026-10-04',1)").run(course.name);
    db.prepare("UPDATE course_libraries SET enabled=0 WHERE id='lib'").run();
    try {
        // Module authorization is closed even though native page ACL permits this identity.
        await assert.rejects(host.assertPage(contributor,course.indexPageId,'view'),{code:'NOT_FOUND'});
        const identity=await q.getContext(contributor,'g1',course.indexPageId);
        assert.deepEqual(identity,{...empty,kind:'course',courseId:course.id});
        assert.doesNotMatch(JSON.stringify(identity),new RegExp(course.name));
        assert.deepEqual(await q.getContext(contributor,'root'),empty);
        assert.deepEqual(await q.getContext(contributor,'g1'),empty);
        assert.deepEqual(await q.getContext(contributor,'g1','ordinary-same-name'),empty);
        assert.deepEqual(await q.getContext(contributor,'g2',course.indexPageId),empty);
        assert.deepEqual(await q.getContext(contributor,'root',course.indexPageId),empty);
        assert.deepEqual(await q.getContext(contributor,'g1',resource.pageId),empty);
        await assert.rejects(q.getLibrary(contributor,'lib'),{code:'NOT_FOUND'});
        await assert.rejects(q.queryCourse(contributor,course.id),{code:'NOT_FOUND'});
        await assert.rejects(q.queryResource(contributor,resource.id),{code:'NOT_FOUND'});
        await assert.rejects(q.resolveDownloadResource(contributor,resource.id),{code:'NOT_FOUND'});
    } finally {db.prepare("UPDATE course_libraries SET enabled=1 WHERE id='lib'").run();}
    assert.equal((await q.getContext(contributor,'g1',course.indexPageId)).library?.id,'lib');
});
test('disabled_identity_never_leaks_denied_trash_unknown_actors_and_covers_unavailable_mapping',async()=>{
    const course=await registration.createRegisteredCourse(contributor,'lib',{grade:'大一',name:'Private Context '+ ++serial});
    const q=service(),empty={library:null,courseId:null,kind:null,resourceId:null,canMaintain:false};
    const {mapPage,mapSpace,getSpaceRow,buildAccessContext,canViewPageInContext}=await import('../permission.js');
    db.prepare("UPDATE pages SET visibility='private' WHERE id=?").run(course.indexPageId);
    const page=db.prepare('SELECT * FROM pages WHERE id=?').get(course.indexPageId) as Parameters<typeof mapPage>[0];
    const space=mapSpace(getSpaceRow('g1')!);
    assert.equal(canViewPageInContext(mapPage(page),space,buildAccessContext({id:contributor.userId})),true);
    assert.equal(canViewPageInContext(mapPage(page),space,buildAccessContext({id:denied.userId})),false);
    const original=(db.prepare("SELECT grade_space_ids FROM course_libraries WHERE id='lib'").get() as {grade_space_ids:string}).grade_space_ids;
    db.prepare("UPDATE course_libraries SET enabled=0 WHERE id='lib'").run();
    try {
        assert.deepEqual(await q.getContext(denied,'g1',course.indexPageId),empty);
        assert.deepEqual(await q.getContext({userId:'unknown-context-actor'},'g1',course.indexPageId),empty);
        const readable=await q.getContext(contributor,'g1',course.indexPageId);
        assert.deepEqual(readable,{...empty,kind:'course',courseId:course.id});
        db.prepare("UPDATE pages SET deleted_at='2026-10-04' WHERE id=?").run(course.indexPageId);
        assert.deepEqual(await q.getContext(contributor,'g1',course.indexPageId),empty);
        assert.deepEqual(await q.getContext(maintainer,'g1',course.indexPageId),empty);
        db.prepare('UPDATE pages SET deleted_at=NULL WHERE id=?').run(course.indexPageId);
        db.prepare("UPDATE course_libraries SET enabled=1,grade_space_ids=? WHERE id='lib'").run(JSON.stringify({大一:'g2'}));
        assert.deepEqual(await q.getContext(contributor,'g1',course.indexPageId),{...empty,kind:'course',courseId:course.id});
        assert.deepEqual(await q.getContext(denied,'g1',course.indexPageId),empty);
        await assert.rejects(q.queryCourse(contributor,course.id),{code:'NOT_FOUND'});
    } finally {db.prepare("UPDATE course_libraries SET enabled=1,grade_space_ids=? WHERE id='lib'").run(original);}
});
test('readonly_identity_does_not_combine_injected_registration_with_native_database_acl', async () => {
    const { default: Database } = await import('better-sqlite3');
    const other = new Database(':memory:');
    const page = db.prepare('SELECT p.* FROM pages p JOIN course_courses c ON c.index_page_id=p.id WHERE p.space_id=? LIMIT 1').get('g1') as Record<string, unknown>;
    const columns = Object.keys(page);
    other.exec(`CREATE TABLE course_libraries(id TEXT); CREATE TABLE course_courses(id TEXT,index_page_id TEXT); CREATE TABLE pages(${columns.map(column => `"${column}"`).join(',')})`);
    other.prepare(`INSERT INTO pages VALUES (${columns.map(() => '?').join(',')})`).run(...Object.values(page));
    other.prepare('INSERT INTO course_courses VALUES (?,?)').run('foreign-database-course', page.id);
    try {
        const q = module!.createCourseQueryService({ db: other, host });
        assert.deepEqual(await q.getContext(contributor, 'g1', page.id as string), { library: null, courseId: null, kind: null, resourceId: null, canMaintain: false });
    }
    finally {
        other.close();
    }
});
test('disabled_registered_index_keeps_readonly_identity_when_unrelated_enabled_library_sorts_first', async () => {
    const course = await registration.createRegisteredCourse(contributor, 'lib', { grade: '大一', name: 'Shadowed Context ' + ++serial });
    const q = service();
    // Historical/imported overlap is schema-valid even though current configuration writes reject it.
    db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids) VALUES ('a-shadow','root','{"大一":"g1"}',1,'blocked','["maintainer"]')`).run();
    db.prepare("UPDATE course_libraries SET enabled=0 WHERE id='lib'").run();
    try {
        assert.equal((await q.getLibrary(contributor, 'a-shadow')).id, 'a-shadow');
        const { getUserById, getSpaceRow, getGrantedPageIds, mapPage, mapSpace, canViewPage } = await import('../permission.js');
        const user = getUserById(contributor.userId)!;
        const row = db.prepare('SELECT * FROM pages WHERE id=?').get(course.indexPageId) as Parameters<typeof mapPage>[0];
        assert.equal(canViewPage(mapPage(row), mapSpace(getSpaceRow('g1')!), user.id, getGrantedPageIds(user.id), user.role), true);
        await assert.rejects(host.assertPage(contributor, course.indexPageId, 'view'), { code: 'NOT_FOUND' });
        assert.deepEqual(await q.getContext(contributor, 'g1', course.indexPageId), { library: null, courseId: course.id, kind: 'course', resourceId: null, canMaintain: false });
        await assert.rejects(q.queryCourse(contributor, course.id), { code: 'NOT_FOUND' });
        db.prepare("UPDATE pages SET visibility='private' WHERE id=?").run(course.indexPageId);
        const deniedContext = await q.getContext(denied, 'g1', course.indexPageId);
        assert.equal(deniedContext.courseId, null);
        assert.equal(deniedContext.kind, null);
        db.prepare("UPDATE pages SET deleted_at='2026-10-04' WHERE id=?").run(course.indexPageId);
        assert.equal((await q.getContext(contributor, 'g1', course.indexPageId)).courseId, null);
    }
    finally {
        db.prepare("DELETE FROM course_libraries WHERE id='a-shadow'").run();
        db.prepare("UPDATE course_libraries SET enabled=1 WHERE id='lib'").run();
        db.prepare('UPDATE pages SET deleted_at=NULL WHERE id=?').run(course.indexPageId);
    }
});


test('plaza filters and paginates only active authorized resources, with stable newest order', async () => {
    db.prepare("UPDATE course_idempotency SET created_at='2020-01-01T00:00:00Z'").run();
    const first = await fixture('PlazaOnly A');
    const second = await fixture('PlazaOnly B');
    db.prepare("UPDATE course_resources SET created_at='2026-10-06T01:00:00Z' WHERE id=?").run(first.resource.id);
    db.prepare("UPDATE course_resources SET created_at='2026-10-06T02:00:00Z' WHERE id=?").run(second.resource.id);
    const q = service();
    const options = { q: 'PlazaOnly', limit: 1, offset: 0 };
    let page = await q.getPlaza(denied, 'lib', options);
    assert.equal(page.total, 2);
    assert.equal(page.resources[0].id, second.resource.id);
    assert.equal(page.resources[0].grade, '大一');
    assert.equal('filename' in page.resources[0], false);
    assert.equal((await q.getPlaza(denied, 'lib', { ...options, offset: 1 })).resources[0].id, first.resource.id);
    assert.equal((await q.getPlaza(denied, 'lib', { ...options, kind: '真题' })).total, 0);
    assert.equal((await q.getPlaza(denied, 'lib', { ...options, grade: '大二' })).total, 0);
    hide(second.resource.pageId);
    page = await q.getPlaza(denied, 'lib', options);
    assert.equal(page.total, 1);
    assert.equal(page.resources[0].id, first.resource.id);
    hide(first.course.indexPageId);
    assert.deepEqual(await q.getPlaza(denied, 'lib', options), { resources: [], total: 0 });
    assert.equal((await q.getPlaza(contributor, 'lib', options)).total, 2);
    db.prepare("UPDATE course_resources SET status='removed' WHERE id=?").run(second.resource.id);
    assert.equal((await q.getPlaza(contributor, 'lib', options)).total, 1);
    for (const invalid of [{ limit: 0 }, { limit: 101 }, { offset: -1 }, { grade: '不存在' }, { kind: '未知类型' }]) {
        await assert.rejects(q.getPlaza(contributor, 'lib', { ...options, ...invalid } as any), { code: 'VALIDATION' });
    }
    db.prepare("UPDATE course_libraries SET enabled=0 WHERE id='lib'").run();
    try { await assert.rejects(q.getPlaza(contributor, 'lib', options), { code: 'NOT_FOUND' }); }
    finally { db.prepare("UPDATE course_libraries SET enabled=1 WHERE id='lib'").run(); }
});
