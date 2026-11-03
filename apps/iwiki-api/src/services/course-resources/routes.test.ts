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
const { pinTestSessionsForAllUsers, pinTestSession } = await import('../../testing/test-sessions.js');
initSchema();
const { CourseHostAdapter } = await import('./host-adapter.js');
const { renderCourseIndex } = await import('./projection.js');
const { createCourseRegistrationService } = await import('./registration.js');
const { createCourseSyncService } = await import('./sync.js');
for (const id of ['contributor', 'maintainer', 'denied'])
    db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run(id, id, id);
pinTestSessionsForAllUsers();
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
import express from 'express';
import type { AddressInfo } from 'node:net';
const routes = await import('../../routes/course-resources.js').catch(() => null);
const query = await import('./query.js').catch(() => null);
const maintenance = await import('./maintenance.js').catch(() => null);
test('routes_auth_validation_privacy_cas_and_error_contract', async () => {
    assert.ok(routes && query && maintenance, 'T4 routes and services required');
    const app = express();
    const services = { query: query.createCourseQueryService({ db, host }), maintenance: maintenance.createCourseMaintenanceService({ db, host, platform, sync, platformReady: true }), registration, sync, host };
    app.use('/api/course-resources', routes.createCourseResourcesRouter({ ...services, authMiddleware: (req, res, next) => {
            const id = req.headers.authorization?.slice(7);
            if (!id) {
                res.status(401).json({ error: 'legacy auth' });
                return;
            }
            req.user = { id } as NonNullable<typeof req.user>;
            next();
        } }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(r => server.once('listening', r));
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/course-resources';
    const call = (path: string, actor = 'contributor', method = 'GET', body?: unknown) => fetch(base + path, { method, headers: actor ? { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/json' } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
    try {
        assert.equal((await call('/libraries/lib', '')).status, 401);
        const { course, resource } = await fixture('Route');
        const plaza = await call('/libraries/lib/resources?q=Route&limit=1&offset=0');
        assert.equal(plaza.status, 200);
        const plazaBody = await plaza.json();
        assert.equal(plazaBody.total, 1); assert.equal(plazaBody.resources[0].id, resource.id);
        assert.equal('filename' in plazaBody.resources[0], false);
        assert.equal((await call('/libraries/lib/resources', '')).status, 401);
        for (const params of ['limit=0', 'limit=101', 'offset=-1', 'limit=no', 'grade=bad', 'kind=bad', 'q=x&q=y'])
            assert.equal((await call('/libraries/lib/resources?' + params)).status, 400);
        hide(resource.pageId);
        assert.deepEqual(await (await call('/libraries/lib/resources?q=Route', 'denied')).json(), { resources: [], total: 0 });
        const response = await call('/resources/' + resource.id, 'denied', 'PATCH', { expectedVersion: 1, title: 'Try' });
        assert.equal(response.status, 404);
        assert.equal(JSON.stringify(await response.json()).includes('极限'), false);
        assert.equal((await call('/courses/' + course.id, 'maintainer', 'PATCH', { expectedVersion: 1, introduction: 'Stale' })).status, 409);
        for (const body of [{ ...resource, contributorId: 'denied' }, { expectedVersion: 1, title: 'x', url: 'https://example.com' }, { expectedVersion: 1, note: 'x'.repeat(12000) }])
            assert.equal((await call('/resources/' + resource.id, 'contributor', 'PATCH', body)).status, 400);
        const stale = await call('/courses/' + course.id, 'maintainer', 'PATCH', { expectedVersion: 1, name: 'stale' });
        assert.equal((await stale.json()).error.code, 'CONFLICT');
        const huge = await call('/resources/' + resource.id, 'contributor', 'PATCH', { expectedVersion: 1, note: 'x'.repeat(100000) });
        assert.equal(huge.status, 413);
        db.prepare("UPDATE course_libraries SET enabled=0 WHERE id='lib'").run();
        assert.equal((await call('/libraries/lib')).status, 404);
        db.prepare("UPDATE course_libraries SET enabled=1,attachment_mode='blocked' WHERE id='lib'").run();
        const blocked = await call('/resources', 'contributor', 'POST', { ...fixtureInput(course.id), idempotencyKey: 'blocked' });
        assert.equal(blocked.status, 503);
        db.prepare("UPDATE course_libraries SET attachment_mode='verified' WHERE id='lib'").run();
        services.registration.registerResource = async () => {
            throw Object.assign(new Error('/private/internal leaked'), { code: 'RATE_LIMITED', retryAfterSeconds: 12 });
        };
        const limited = await call('/resources', 'contributor', 'POST', fixtureInput(course.id));
        assert.equal(limited.status, 429);
        assert.equal(limited.headers.get('retry-after'), '12');
        assert.equal(JSON.stringify(await limited.json()).includes('/private/'), false);
        services.registration.registerResource = async () => {
            throw new Error('/private/internal');
        };
        const internal = await call('/resources', 'contributor', 'POST', fixtureInput(course.id));
        assert.equal(internal.status, 500);
        assert.equal(JSON.stringify(await internal.json()).includes('/private/'), false);
    }
    finally {
        server.closeAllConnections();
        await new Promise<void>(r => server.close(() => r()));
        sync.stop();
    }
});
function fixtureInput(courseId: string): RegisterInput {
    return { courseId, teacherId: null, year: 2026, semester: '秋', kind: '其他', title: 'Synthetic', sequence: null, note: '', upload: { filename, originalName: 'original.txt', mime: 'text/plain' }, idempotencyKey: 'route-key', overrideDuplicate: false, duplicateNote: '' };
}
test('production_composition_starts_and_stops_cleanly_with_only_synthetic_data', async () => {
    const { spawn } = await import('node:child_process');
    const { createServer } = await import('node:net');
    const socket = createServer();
    socket.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => socket.once('listening', resolve));
    const port = (socket.address() as AddressInfo).port;
    await new Promise<void>(resolve => socket.close(() => resolve()));
    const data = mkdtempSync(join(tmpdir(), 'iwiki-t4-lifecycle-data-'));
    const uploads = mkdtempSync(join(tmpdir(), 'iwiki-t4-lifecycle-upload-'));
    const envFile = join(data, 'synthetic.env');
    writeFileSync(envFile, '');
    const child = spawn(process.execPath, ['--import', 'tsx', 'apps/iwiki-api/src/index.ts'], { cwd: process.cwd(), env: { ...process.env, IWIKI_DATA_DIR: data, IWIKI_UPLOAD_DIR: uploads, IWIKI_ENV_FILE: envFile, PORT: String(port), PLATFORM_ADMIN_OAUTH_IDS: 'synthetic-only', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', chunk => {
        output += String(chunk);
    });
    child.stderr.on('data', chunk => {
        output += String(chunk);
    });
    const exited = new Promise<{
        code: number | null;
        signal: NodeJS.Signals | null;
    }>(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
    try {
        await new Promise<void>((resolve, reject) => {
            const deadline = setTimeout(() => reject(new Error('Synthetic server startup timeout: ' + output)), 15000);
            const inspect = (chunk: Buffer) => {
                if (String(chunk).includes('iWiki running')) {
                    clearTimeout(deadline);
                    child.stdout.off('data', inspect);
                    resolve();
                }
            };
            child.stdout.on('data', inspect);
            child.once('exit', () => {
                clearTimeout(deadline);
                reject(new Error('Server exited before listening: ' + output));
            });
        });
        const health = await fetch('http://127.0.0.1:' + port + '/api/health');
        assert.equal(health.status, 200);
        const unauthorized = await fetch('http://127.0.0.1:' + port + '/api/course-resources/libraries/unconfigured');
        assert.equal(unauthorized.status, 401);
        assert.equal((await unauthorized.json()).error.code, 'FORBIDDEN');
        const { default: Database } = await import('better-sqlite3');
        const childDb = new Database(join(data, 'iwiki.db'));
        childDb.prepare('INSERT INTO users(id,name,org_id) VALUES (?,?,?)').run('synthetic-json-user', 'Synthetic JSON actor', 'org-sse');
        childDb.prepare("INSERT OR IGNORE INTO org_members(org_id,user_id,role,created_at) VALUES('org-sse',?, 'member',?)").run('synthetic-json-user', new Date().toISOString());
        // 子进程库同样只认会话凭证：给这个合成用户 pin 一个固定会话
        pinTestSession(childDb, 'synthetic-json-user');
        childDb.close();
        for (const [payload, status, code] of [['{', 400, 'VALIDATION'], [JSON.stringify({ note: 'x'.repeat(2100000) }), 413, 'LIMIT_EXCEEDED']] as const) {
            const response = await fetch('http://127.0.0.1:' + port + '/api/course-resources/resources', { method: 'POST', headers: { Authorization: 'Bearer synthetic-json-user', 'Content-Type': 'application/json' }, body: payload });
            assert.equal(response.status, status);
            assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
            const content = await response.text();
            assert.equal(JSON.parse(content).error.code, code);
            assert.doesNotMatch(content, /<!DOCTYPE|<html|SyntaxError|PayloadTooLargeError|at (?:parse|read|[A-Za-z]+\.)/i);
        }
        // Express mounts are case-insensitive and accept a trailing slash by default.
        for (const path of ['/api/COURSE-RESOURCES/resources', '/api/course-resources/']) {
            const response = await fetch('http://127.0.0.1:' + port + path, { method: 'POST', headers: { Authorization: 'Bearer synthetic-json-user', 'Content-Type': 'application/json' }, body: '{' });
            assert.equal(response.status, 400);
            assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
            assert.equal((await response.json()).error.code, 'VALIDATION');
        }
        child.kill('SIGTERM');
        const result = await Promise.race([exited, new Promise<never>((_resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Synthetic shutdown timeout')), 6500);
                timer.unref();
            })]);
        assert.deepEqual(result, { code: 0, signal: null });
        console.log('T4 lifecycle synthetic directories', data, uploads);
    }
    finally {
        if (child.exitCode === null)
            child.kill('SIGKILL');
    }
});
test('native_quota_errors_use_413_and_roll_back_document_registration', async () => {
    assert.ok(routes && query && maintenance);
    const app = express();
    app.use('/api/course-resources', routes.createCourseResourcesRouter({ query: query.createCourseQueryService({ db, host }), maintenance: maintenance.createCourseMaintenanceService({ db, host, platform, sync, platformReady: true }), registration, sync, host, authMiddleware: (req, _res, next) => {
            req.user = { id: 'contributor' } as NonNullable<typeof req.user>;
            next();
        } }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const before = { pages: (db.prepare('SELECT COUNT(*) AS n FROM pages').get() as {
            n: number;
        }).n, courses: (db.prepare('SELECT COUNT(*) AS n FROM course_courses').get() as {
            n: number;
        }).n, history: (db.prepare('SELECT COUNT(*) AS n FROM course_history').get() as {
            n: number;
        }).n };
    db.prepare("INSERT INTO space_quotas(space_id,max_pages,updated_at,updated_by) VALUES ('g1',0,'2026-10-04','maintainer')").run();
    try {
        const response = await fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/course-resources/libraries/lib/courses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grade: '大一', name: 'Quota rejection' }) });
        assert.equal(response.status, 413);
        assert.equal((await response.json()).error.code, 'LIMIT_EXCEEDED');
        assert.equal((db.prepare('SELECT COUNT(*) AS n FROM pages').get() as {
            n: number;
        }).n, before.pages);
        assert.equal((db.prepare('SELECT COUNT(*) AS n FROM course_courses').get() as {
            n: number;
        }).n, before.courses);
        assert.equal((db.prepare('SELECT COUNT(*) AS n FROM course_history').get() as {
            n: number;
        }).n, before.history);
    }
    finally {
        db.prepare("DELETE FROM space_quotas WHERE space_id='g1'").run();
        server.closeAllConnections();
        await new Promise<void>(resolve => server.close(() => resolve()));
    }
});
async function fixRouteHarness(libraryId: string, blocked = false) {
    assert.ok(routes && query && maintenance);
    const grade = libraryId + '-grade', root = libraryId + '-root';
    for (const [id, parent] of [[root, null], [grade, root]])
        db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,?,?,?,?,?,?)').run(id, 'team', id, 'public', '2026-10-04', 'maintainer', parent);
    db.prepare('INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids) VALUES (?,?,?,1,?,?)').run(libraryId, root, JSON.stringify({ 大一: grade }), blocked ? 'blocked' : 'verified', JSON.stringify(['maintainer']));
    grantFixtureTeacher(db,'contributor',libraryId);
    const pendingSync = { syncCourseIndex: async () => 'pending' as const, scheduleCourseSync: () => {
        } };
    const reg = createCourseRegistrationService({ db, host, platform, sync: pendingSync });
    const q = query.createCourseQueryService({ db, host });
    const m = maintenance.createCourseMaintenanceService({ db, host, platform, sync: pendingSync, platformReady: true });
    const app = express();
    app.use('/api/course-resources', routes.createCourseResourcesRouter({ query: q, maintenance: m, registration: reg, sync: pendingSync, host, authMiddleware: (req, _res, next) => {
            req.user = { id: req.headers.authorization?.slice(7) || 'contributor' } as NonNullable<typeof req.user>;
            next();
        } }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/course-resources';
    const call = (path: string, method = 'GET', body?: unknown, user = 'contributor') => fetch(base + path, { method, headers: { Authorization: 'Bearer ' + user, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const close = async () => {
        server.closeAllConnections();
        await new Promise<void>(resolve => server.close(() => resolve()));
    };
    return { reg, q, m, call, close, grade, root };
}
test('rename_restore_keeps_precheck_replay_query_names_coherent_without_changing_identity', async () => {
    const h = await fixRouteHarness('fix-names');
    try {
        const course = await h.reg.createRegisteredCourse(contributor, 'fix-names', { grade: '大一', name: 'Old Name' });
        const input = { ...fixtureInput(course.id), idempotencyKey: 'fix-names-key', title: 'Title' };
        const first = await h.call('/resources', 'POST', input);
        assert.equal(first.status, 201);
        const registered = await first.json();
        const stored = db.prepare('SELECT filename,original_name,contributor_id,created_at,version FROM course_resources WHERE id=?').get(registered.resource.id);
        const keys = db.prepare('SELECT request_digest,result_json,created_at FROM course_idempotency WHERE actor_id=? AND key=?').get(contributor.userId, input.idempotencyKey);
        const beforeResourceHistory = db.prepare("SELECT * FROM course_history WHERE entity_type='resource' AND entity_id=?").all(registered.resource.id);
        const rename = await h.call('/courses/' + course.id, 'PATCH', { expectedVersion: course.version, name: 'New Name' }, 'maintainer');
        assert.equal(rename.status, 200);
        const check = async (value = input, resourceId = registered.resource.id) => {
            const detail = await (await h.call('/courses/' + course.id)).json();
            const precheck = await h.call('/resources/precheck', 'POST', Object.fromEntries(Object.entries(value).filter(([key]) => !['upload', 'idempotencyKey', 'overrideDuplicate', 'duplicateNote'].includes(key))));
            assert.equal(precheck.status, 200);
            const duplicates = (await precheck.json()).duplicates;
            assert.equal(duplicates.length, 1);
            const current = detail.resources.find((resource: {
                id: string;
            }) => resource.id === resourceId);
            assert.ok(current);
            assert.equal(duplicates[0].downloadName, current.downloadName);
            const replay = await h.call('/resources', 'POST', value);
            assert.equal(replay.status, 200);
            const result = await replay.json();
            assert.equal(result.replayed, true);
            assert.equal(result.resource.id, resourceId);
            assert.equal(result.resource.downloadName, current.downloadName);
            assert.equal('filename' in result.resource, false);
            assert.equal('duplicateKey' in duplicates[0], false);
        };
        await check();
        // This resource stores New Name, so restoring Old Name exercises the opposite stale-cache direction.
        const laterInput = { ...input, idempotencyKey: 'fix-names-later', title: 'After Rename' };
        const laterResponse = await h.call('/resources', 'POST', laterInput);
        assert.equal(laterResponse.status, 201);
        const later = await laterResponse.json();
        const laterSnapshot = () => ({ row: db.prepare('SELECT * FROM course_resources WHERE id=?').get(later.resource.id), key: db.prepare('SELECT * FROM course_idempotency WHERE actor_id=? AND key=?').get(contributor.userId, laterInput.idempotencyKey), history: db.prepare("SELECT * FROM course_history WHERE entity_type='resource' AND entity_id=?").all(later.resource.id) });
        const laterBefore = laterSnapshot();
        await check(laterInput, later.resource.id);
        const restored = await h.call('/history/course/' + course.id + '/restore', 'POST', { targetVersion: 1, expectedVersion: course.version + 1 }, 'maintainer');
        assert.equal(restored.status, 200);
        assert.equal((await restored.json()).name, 'Old Name');
        await check();
        await check(laterInput, later.resource.id);
        db.prepare("UPDATE course_libraries SET attachment_mode='blocked' WHERE id='fix-names'").run();
        await check(laterInput, later.resource.id);
        await check(); // Metadata precheck/idempotent replay must not acquire a download verified-mode gate.
        assert.deepEqual(db.prepare('SELECT filename,original_name,contributor_id,created_at,version FROM course_resources WHERE id=?').get(registered.resource.id), stored);
        assert.deepEqual(db.prepare('SELECT request_digest,result_json,created_at FROM course_idempotency WHERE actor_id=? AND key=?').get(contributor.userId, input.idempotencyKey), keys);
        assert.deepEqual(db.prepare("SELECT * FROM course_history WHERE entity_type='resource' AND entity_id=?").all(registered.resource.id), beforeResourceHistory);
        assert.deepEqual(laterSnapshot(), laterBefore);
        db.prepare("UPDATE pages SET visibility='private',editor_id='maintainer' WHERE id=?").run(later.resource.pageId);
        db.prepare("DELETE FROM page_editors WHERE page_id=? AND user_id='contributor'").run(later.resource.pageId);
        const hiddenPrecheck = await h.call('/resources/precheck', 'POST', Object.fromEntries(Object.entries(laterInput).filter(([key]) => !['upload', 'idempotencyKey', 'overrideDuplicate', 'duplicateNote'].includes(key))));
        assert.equal(hiddenPrecheck.status, 200);
        assert.deepEqual((await hiddenPrecheck.json()).duplicates, []);
        const deniedReplay = await h.call('/resources', 'POST', laterInput);
        assert.equal(deniedReplay.status, 404);
        assert.doesNotMatch(JSON.stringify(await deniedReplay.json()), /After Rename|Old Name|New Name|synthetic\.txt/);
    }
    finally {
        await h.close();
    }
});
for (const operation of ['disable', 'remove'] as const)
    test('maintenance_invalidation_' + operation + '_quota_returns_413_and_rolls_back', async () => {
        const libraryId = 'fix-quota-' + operation, h = await fixRouteHarness(libraryId, operation === 'disable');
        try {
            const course = await h.reg.createRegisteredCourse(contributor, libraryId, { grade: '大一', name: 'Short' });
            const resource = operation === 'remove' ? (await h.reg.registerResource(contributor, { ...fixtureInput(course.id), idempotencyKey: libraryId })).resource : null;
            await h.m.updateCourse(maintainer, course.id, 1, { name: 'Long'.repeat(50) });
            const usage = (db.prepare('SELECT SUM(length(CAST(content AS BLOB))) AS n FROM pages WHERE space_id=?').get(h.grade) as {
                n: number;
            }).n;
            db.prepare('INSERT INTO space_quotas(space_id,max_bytes,updated_at,updated_by) VALUES (?,?,?,?)').run(h.grade, usage, '2026-10-04', 'maintainer');
            const snapshot = () => ({ library: db.prepare('SELECT enabled,version FROM course_libraries WHERE id=?').get(libraryId), page: db.prepare('SELECT content,title FROM pages WHERE id=?').get(course.indexPageId), revisions: db.prepare('SELECT * FROM wiki_revision WHERE page_id=? ORDER BY rev_no').all(course.indexPageId), history: db.prepare('SELECT * FROM course_history WHERE entity_id=? OR entity_id=? ORDER BY id').all(course.id, resource?.id ?? ''), sync: db.prepare('SELECT * FROM course_index_sync WHERE course_id=?').get(course.id), resource: resource ? db.prepare('SELECT status,version FROM course_resources WHERE id=?').get(resource.id) : null });
            const before = snapshot();
            const response = operation === 'disable' ? await h.call('/libraries/' + libraryId, 'PUT', { expectedVersion: 1, rootSpaceId: h.root, gradeSpaceIds: { 大一: h.grade }, enabled: false, maintainerIds: ['maintainer'] }, 'maintainer') : await h.call('/resources/' + resource!.id, 'DELETE', { expectedVersion: resource!.version, reason: 'Synthetic removal' }, 'maintainer');
            assert.equal(response.status, 413);
            assert.equal((await response.json()).error.code, 'LIMIT_EXCEEDED');
            assert.deepEqual(snapshot(), before);
            const forbidden = operation === 'disable' ? await h.call('/libraries/' + libraryId, 'PUT', { expectedVersion: 1, rootSpaceId: h.root, gradeSpaceIds: { 大一: h.grade }, enabled: false, maintainerIds: [] }, 'denied') : await h.call('/resources/' + resource!.id, 'DELETE', { expectedVersion: resource!.version, reason: 'Denied removal' }, 'denied');
            assert.equal(forbidden.status, 404);
            assert.equal((await forbidden.json()).error.code, 'FORBIDDEN');
            assert.deepEqual(snapshot(), before);
        }
        finally {
            db.prepare('DELETE FROM space_quotas WHERE space_id=?').run(h.grade);
            await h.close();
        }
    });
