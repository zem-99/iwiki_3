import {enrollFixtureUsers,grantFixtureTeacher} from './native-test-support.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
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
const registration = createCourseRegistrationService({ db, host, platform, sync, clock: () => new Date(Date.now() + serial * 61000) });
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
const module = await import('./maintenance.js').catch(() => null);
function service() {
    assert.ok(module, 'T4 maintenance implementation required');
    return module.createCourseMaintenanceService({ db, host, platform, sync, platformReady: true });
}
test('maintenance_uses_versions_and_private_reports', async () => {
    const { resource } = await fixture();
    const m = service();
    const changed = await m.updateResource(contributor, resource.id, 1, { title: 'New title' });
    assert.equal(changed.version, 2);
    assert.equal((db.prepare('SELECT title FROM pages WHERE id=?').get(resource.pageId) as {
        title: string;
    }).title, 'New title');
    await assert.rejects(m.updateResource(contributor, resource.id, 1, { title: 'Stale' }), { code: 'CONFLICT' });
    await assert.rejects(m.updateResource(denied, resource.id, 2, { title: 'Forbidden' }), { code: 'FORBIDDEN' });
    await assert.rejects(m.removeResource(denied, resource.id, 2, 'remove'), { code: 'FORBIDDEN' });
    const report = await m.reportResource(contributor, resource.id, 'Synthetic reason');
    assert.equal((await m.listReports(contributor, resource.id)).length, 1);
    assert.equal((await m.listReports(denied, resource.id)).length, 0);
    await assert.rejects(m.processReport(denied, report.reportId, 'resolved'), { code: 'FORBIDDEN' });
    assert.equal((await m.processReport(maintainer, report.reportId, 'resolved')).status, 'resolved');
    assert.equal((db.prepare('SELECT status FROM course_resources WHERE id=?').get(resource.id) as {
        status: string;
    }).status, 'active');
});
test('restoring_metadata_does_not_restore_deleted_files', async () => {
    const { course, resource } = await fixture('Restore');
    const m = service();
    await m.updateResource(contributor, resource.id, 1, { title: 'Changed' });
    db.prepare('UPDATE pages SET content=? WHERE id=?').run('Ordinary edited body', resource.pageId);
    const restored = await m.restoreMetadata(contributor, 'resource', resource.id, 1, 2);
    assert.equal(restored.version, 3);
    assert.equal((db.prepare('SELECT content FROM pages WHERE id=?').get(resource.pageId) as {
        content: string;
    }).content, 'Ordinary edited body');
    await m.removeResource(maintainer, resource.id, 3, 'Synthetic remove');
    const removed = await m.restoreMetadata(maintainer, 'resource', resource.id, 1, 4);
    assert.equal('status' in removed && removed.status, 'removed');
    assert.equal(existsSync(join(process.env.IWIKI_UPLOAD_DIR!, filename)), true);
    assert.equal((db.prepare('SELECT filename FROM course_resources WHERE id=?').get(resource.id) as {
        filename: string;
    }).filename, filename);
    assert.ok((await m.getHistory(maintainer, 'resource', resource.id)).length >= 5);
    assert.equal('after_json' in (await m.getHistory(maintainer, 'resource', resource.id))[0], false);
    db.prepare("UPDATE pages SET deleted_at='2026-10-04' WHERE id=?").run(resource.pageId);
    await assert.rejects(m.restoreMetadata(maintainer, 'resource', resource.id, 1, 5), { code: 'NOT_FOUND' });
    assert.ok(course.id);
});
test('course_grade_relocation_preserves_removed_trash_acl_and_root_capacity', async () => {
    const { course, resource } = await fixture('Move');
    const m = service();
    db.prepare("UPDATE pages SET visibility='private',deleted_at='2026-10-04' WHERE id=?").run(resource.pageId);
    db.prepare("UPDATE course_resources SET status='removed' WHERE id=?").run(resource.id);
    const count = (db.prepare("SELECT COUNT(*) AS n FROM pages").get() as {
        n: number;
    }).n;
    db.prepare('INSERT INTO space_quotas(space_id,max_pages,updated_at,updated_by) VALUES (?,?,?,?)').run('root', count, '2026-10-04', 'maintainer');
    const current = (db.prepare('SELECT version FROM course_courses WHERE id=?').get(course.id) as {
        version: number;
    }).version;
    const moved = await m.updateCourse(maintainer, course.id, current, { grade: '大二' });
    assert.equal(moved.grade, '大二');
    assert.deepEqual(db.prepare('SELECT space_id,visibility,deleted_at FROM pages WHERE id=?').get(resource.pageId), { space_id: 'g2', visibility: 'private', deleted_at: '2026-10-04' });
    assert.equal((db.prepare('SELECT status FROM course_resources WHERE id=?').get(resource.id) as {
        status: string;
    }).status, 'removed');
    db.prepare("DELETE FROM space_quotas WHERE space_id='root'").run();
});
test('relocation_target_quota_and_ordinary_children_roll_back_everything', async () => {
    const { course } = await fixture('Guard');
    const m = service();
    const version = (db.prepare('SELECT version FROM course_courses WHERE id=?').get(course.id) as {
        version: number;
    }).version;
    db.prepare("INSERT INTO space_quotas(space_id,max_pages,updated_at,updated_by) VALUES ('g2',0,'2026-10-04','maintainer')").run();
    await assert.rejects(m.updateCourse(maintainer, course.id, version, { grade: '大二' }), { code: 'LIMIT_EXCEEDED' });
    assert.equal((db.prepare('SELECT space_id FROM pages WHERE id=?').get(course.indexPageId) as {
        space_id: string;
    }).space_id, 'g1');
    db.prepare("DELETE FROM space_quotas WHERE space_id='g2'").run();
    db.prepare("INSERT INTO pages(id,space_id,parent_id,title,content,visibility,editor_id,updated_at) VALUES ('ordinary-child','g1',?,'Ordinary','Body','public','contributor','2026-10-04')").run(course.indexPageId);
    await assert.rejects(m.updateCourse(maintainer, course.id, version, { grade: '大二' }), { code: 'CONFLICT' });
    assert.equal((db.prepare('SELECT grade FROM course_courses WHERE id=?').get(course.id) as {
        grade: string;
    }).grade, '大一');
});
test('library_config_initial_cas_requires_admin_and_platform_evidence', async () => {
    const m = service();
    await assert.rejects(m.updateLibrary(contributor, 'new', 0, { rootSpaceId: 'root', gradeSpaceIds: { 大一: 'g1' }, enabled: false, maintainerIds: [] }), { code: 'FORBIDDEN' });
    await assert.rejects(m.updateLibrary(maintainer, 'new', 0, { rootSpaceId: 'root', gradeSpaceIds: { 大一: 'g1' }, enabled: false, maintainerIds: [] }), { code: 'CONFLICT' });
});
test('restore_preserves_current_replacement_identity_and_never_rolls_back_body', async () => {
    const { resource } = await fixture('Replacement');
    const m = service();
    const time = resource.createdAt;
    writeFileSync(join(process.env.IWIKI_UPLOAD_DIR!, 'replacement.txt'), 'replacement');
    await m.updateResource(contributor, resource.id, 1, { upload: { filename: 'replacement.txt', originalName: 'new.txt', mime: 'text/plain' }, title: 'Replacement' });
    const restored = await m.restoreMetadata(contributor, 'resource', resource.id, 1, 2);
    assert.equal('originalName' in restored && restored.originalName, 'new.txt');
    assert.equal('createdAt' in restored && restored.createdAt, time);
    assert.equal((db.prepare('SELECT filename FROM course_resources WHERE id=?').get(resource.id) as {
        filename: string;
    }).filename, 'replacement.txt');
});
test('relocation_invalidates_cross_course_teacher_paths_and_preserves_nested_registered_docs', async () => {
    const { course, resource, input } = await fixture('Nested move');
    const second = await registration.registerResource(contributor, { ...input, title: 'Removed', idempotencyKey: 'nested2', overrideDuplicate: false });
    const third = await registration.registerResource(contributor, { ...input, title: 'Trash', idempotencyKey: 'nested3', overrideDuplicate: false });
    db.prepare('UPDATE pages SET parent_id=? WHERE id=?').run(course.indexPageId, resource.pageId);
    db.prepare("UPDATE course_resources SET status='removed' WHERE id=?").run(second.resource.id);
    db.prepare("UPDATE pages SET deleted_at='2026-10-04' WHERE id=?").run(third.resource.pageId);
    const other = await registration.createRegisteredCourse(contributor, 'lib', { grade: '大一', name: 'Other reference ' + ++serial });
    db.prepare('UPDATE course_teachers SET page_id=? WHERE id=?').run(resource.pageId, 'teacher');
    const { updateCourse } = await import('./repository.js');
    await host.runRegistrationTransaction(contributor, () => updateCourse(db, contributor, other.id, other.version, { teacherIds: ['teacher'] }));
    await sync.syncCourseIndex(other.id, contributor);
    const desired = (db.prepare('SELECT desired_version FROM course_index_sync WHERE course_id=?').get(other.id) as {
        desired_version: number;
    }).desired_version;
    const current = (db.prepare('SELECT version FROM course_courses WHERE id=?').get(course.id) as {
        version: number;
    }).version;
    await service().updateCourse(maintainer, course.id, current, { grade: '大二' });
    assert.equal((db.prepare('SELECT parent_id FROM pages WHERE id=?').get(resource.pageId) as {
        parent_id: string;
    }).parent_id, course.indexPageId);
    for (const id of [course.indexPageId, resource.pageId, second.resource.pageId, third.resource.pageId])
        assert.equal((db.prepare('SELECT space_id FROM pages WHERE id=?').get(id) as {
            space_id: string;
        }).space_id, 'g2');
    assert.ok((db.prepare('SELECT desired_version FROM course_index_sync WHERE course_id=?').get(other.id) as {
        desired_version: number;
    }).desired_version > desired);
    const content = (db.prepare('SELECT content FROM pages WHERE id=?').get(other.indexPageId) as {
        content: string;
    }).content;
    assert.doesNotMatch(content, /\/space\/g1\/page\//);
    const restored = await service().restoreMetadata(maintainer, 'course', course.id, 1, current + 1);
    assert.equal('grade' in restored && restored.grade, '大一');
    assert.equal((db.prepare('SELECT status FROM course_resources WHERE id=?').get(second.resource.id) as {
        status: string;
    }).status, 'removed');
    assert.equal((db.prepare('SELECT deleted_at FROM pages WHERE id=?').get(third.resource.pageId) as {
        deleted_at: string;
    }).deleted_at, '2026-10-04');
});
test('production_config_never_claims_verified_and_initial_zero_is_creation_only', async () => {
    for (const [id, parent] of [['root2', null], ['grade2', 'root2']])
        db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,?,?,?,?,?,?)').run(id, 'team', id, 'public', '2026-10-04', 'maintainer', parent);
    const m = module!.createCourseMaintenanceService({ db, host, platform, sync });
    const config = { rootSpaceId: 'root2', gradeSpaceIds: { 大一: 'grade2' }, enabled: false, maintainerIds: ['maintainer'] };
    const first = await m.updateLibrary(maintainer, 'newlib', 0, config);
    assert.equal(first.version, 1);
    assert.equal('maintainerIds' in first, false);
    await assert.rejects(m.updateLibrary(maintainer, 'newlib', 0, config), { code: 'CONFLICT' });
    await assert.rejects(m.updateLibrary(maintainer, 'newlib', 1, { ...config, enabled: true, attachmentMode: 'verified' }), { code: 'PLATFORM_DEPENDENCY' });
    const blocked = await m.updateLibrary(maintainer, 'newlib', 1, { ...config, enabled: true });
    assert.equal(blocked.attachmentMode, 'blocked');
    assert.equal(blocked.version, 2);
});
test('teacher_can_remove_resources_while_members_cannot_and_CAS_preserves_metadata', async () => {
    const { course, resource } = await fixture('Admin removal');
    const nonadmin = { userId: 'library-manager' };
    db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run(nonadmin.userId, 'Library manager', 'library-manager-oauth');
    const original = (db.prepare("SELECT maintainer_ids FROM course_libraries WHERE id='lib'").get() as { maintainer_ids: string }).maintainer_ids;
    db.prepare("UPDATE course_libraries SET maintainer_ids=? WHERE id='lib'").run(JSON.stringify(['maintainer', nonadmin.userId]));
    const m = service();
    const { isPlatformAdmin } = await import('../platform-admin.js');
    const { createCourseQueryService } = await import('./query.js');
    const q = createCourseQueryService({ db, host });
    async function settleProjection(actor: { userId: string }) {
        // A metadata update may join an older running attempt; explicitly retry its pending version.
        for (let attempt = 0; attempt < 3; attempt++) {
            await sync.syncCourseIndex(course.id, actor);
            const current = db.prepare('SELECT desired_version,applied_version,status FROM course_index_sync WHERE course_id=?').get(course.id) as { desired_version: number; applied_version: number; status: string };
            if (current.status === 'synced' && current.desired_version === current.applied_version)
                return;
        }
        assert.fail('Synthetic projection did not reach its current version');
    }
    try {
        assert.equal(isPlatformAdmin(nonadmin.userId), false);
        assert.equal(isPlatformAdmin(maintainer.userId), true);
        await host.assertLibrary(nonadmin, 'lib', 'maintain');
        await host.assertPage(nonadmin, resource.pageId, 'view');
        assert.equal(await q.canMaintain(nonadmin, 'lib'), true);
        const edited = await m.updateResource(nonadmin, resource.id, resource.version, { title: 'Maintainer edited title' });
        assert.equal(edited.version, resource.version + 1);
        assert.equal((db.prepare('SELECT title FROM pages WHERE id=?').get(resource.pageId) as { title: string }).title, 'Maintainer edited title');
        const ownEdited = await m.updateResource(contributor, resource.id, edited.version, { note: 'Contributor metadata remains editable' });
        const currentCourse = db.prepare('SELECT version FROM course_courses WHERE id=?').get(course.id) as { version: number };
        const maintainedCourse = await m.updateCourse(nonadmin, course.id, currentCourse.version, { introduction: 'Nonadmin course maintenance remains available' });
        assert.equal(maintainedCourse.introduction, 'Nonadmin course maintenance remains available');
        await settleProjection(nonadmin);
        db.prepare("INSERT INTO page_rag_chunks(id,page_id,chunk_index,title,text,embedding,updated_at) VALUES ('admin-removal-rag',?,0,'Synthetic index','Nonempty removal authorization fixture','[0]','2026-10-04')").run(course.indexPageId);
        function snapshot() {
            return {
                resource: db.prepare('SELECT * FROM course_resources WHERE id=?').get(resource.id),
                course: db.prepare('SELECT * FROM course_courses WHERE id=?').get(course.id),
                library: db.prepare("SELECT * FROM course_libraries WHERE id='lib'").get(),
                history: db.prepare('SELECT * FROM course_history WHERE entity_id IN (?,?) ORDER BY entity_type,version,id').all(course.id, resource.id),
                sync: db.prepare('SELECT * FROM course_index_sync WHERE course_id=?').get(course.id),
                pages: db.prepare('SELECT * FROM pages WHERE id IN (?,?) ORDER BY id').all(course.indexPageId, resource.pageId),
                revisions: db.prepare('SELECT * FROM wiki_revision WHERE page_id IN (?,?) ORDER BY page_id,rev_no').all(course.indexPageId, resource.pageId),
                rag: db.prepare('SELECT * FROM page_rag_chunks WHERE page_id IN (?,?) ORDER BY id').all(course.indexPageId, resource.pageId),
                idempotency: db.prepare('SELECT * FROM course_idempotency WHERE resource_id=? ORDER BY actor_id,key').all(resource.id),
                originalFile: readFileSync(join(process.env.IWIKI_UPLOAD_DIR!, filename)),
            };
        }
        const before = snapshot();
        assert.equal(before.rag.length, 1);
        assert.match((db.prepare('SELECT content FROM pages WHERE id=?').get(course.indexPageId) as { content: string }).content, /Maintainer edited title/);
        await assert.rejects(m.removeResource(denied, resource.id, ownEdited.version, 'Synthetic remove'), { code: 'FORBIDDEN' });
        assert.deepEqual(snapshot(), before);
        await assert.rejects(m.removeResource(maintainer, resource.id, ownEdited.version - 1, 'Synthetic stale removal'), { code: 'CONFLICT' });
        assert.deepEqual(snapshot(), before);
        await m.removeResource(nonadmin, resource.id, ownEdited.version, 'Teacher verified removal');
        await settleProjection(maintainer);
        assert.deepEqual(db.prepare('SELECT status,version,filename FROM course_resources WHERE id=?').get(resource.id), { status: 'removed', version: ownEdited.version + 1, filename });
        const finalHistory = db.prepare("SELECT actor_id,after_json FROM course_history WHERE entity_type='resource' AND entity_id=? AND version=?").get(resource.id, ownEdited.version + 1) as { actor_id: string; after_json: string };
        assert.equal(finalHistory.actor_id, nonadmin.userId);
        assert.equal(JSON.parse(finalHistory.after_json).status, 'removed');
        assert.equal(db.prepare("SELECT 1 FROM page_rag_chunks WHERE id='admin-removal-rag'").get(), undefined);
        assert.doesNotMatch((db.prepare('SELECT content FROM pages WHERE id=?').get(course.indexPageId) as { content: string }).content, /Maintainer edited title/);
        assert.equal((db.prepare('SELECT deleted_at FROM pages WHERE id=?').get(resource.pageId) as { deleted_at: string | null }).deleted_at, null);
        assert.deepEqual(readFileSync(join(process.env.IWIKI_UPLOAD_DIR!, filename)), before.originalFile);
        await assert.rejects(q.queryResource(nonadmin, resource.id), { code: 'NOT_FOUND' });
    }
    finally {
        db.prepare("UPDATE course_libraries SET maintainer_ids=? WHERE id='lib'").run(original);
    }
});
