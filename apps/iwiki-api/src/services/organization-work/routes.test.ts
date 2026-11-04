import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import type { OfficeConverter } from './files.js';
const routes = await import('../../routes/organization-work.js').catch(() => null);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6kwAAAABJRU5ErkJggg==', 'base64');
async function fixture(convertOffice?: OfficeConverter) {
    assert.ok(routes, 'Organization work router implementation required');
    const directory = mkdtempSync(join(tmpdir(), 'iwiki-org-test-'));
    const db = new Database(join(directory, 'test.db'));
    db.pragma('foreign_keys=ON');
    db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,oauth_id TEXT); CREATE TABLE platform_admins(oauth_id TEXT PRIMARY KEY); INSERT INTO users VALUES ('admin','管理员','admin'),('member','成员','member'),('other','另一个成员','other'),('denied','普通用户','denied'); INSERT INTO platform_admins VALUES ('admin');`);
    const root = join(directory, 'private');
    const app = express();
    app.use('/api/organization-work', routes.createOrganizationWorkRouter({ db, privateRoot: root, convertOffice, authMiddleware: (req, res, next) => {
            const id = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
            const user = db.prepare('SELECT id,name FROM users WHERE id=?').get(id);
            if (!user) {
                res.status(401).json({ error: '未登录' });
                return;
            }
            req.user = user as NonNullable<typeof req.user>;
            next();
        } }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(r => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/organization-work`;
    const call = (path: string, actor = 'member', method = 'GET', body?: unknown) => fetch(base + path, { method, headers: { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const upload = (name: string, bytes: Buffer = PDF, actor = 'member') => fetch(base + '/uploads', { method: 'POST', headers: { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(name) }, body: Buffer.from(bytes) });
    await call('/members/member', 'admin', 'PUT', { enabled: true });
    await call('/members/other', 'admin', 'PUT', { enabled: true });
    return { db, root, base, server, call, upload, close: async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); db.close(); rmSync(directory, { recursive: true, force: true }); } };
}
const classification = { activityType: '技术竞赛活动', hostId: 'turing', departmentId: 'technology' };
const notice = { section: 'notices', title: '测试注意事项', body: '不要忘记申请场地', fileIds: [], packageFileId: null };
test('certification gates every data/file path and revocation takes effect on the next range request', async () => {
    const f = await fixture();
    try {
        assert.deepEqual(await (await f.call('/access', 'denied')).json(), { allowed: false, canManage: false });
        assert.deepEqual(await (await f.call('/access', 'admin')).json(), { allowed: true, canManage: true });
        for (const path of ['/catalog', '/items?section=notices', '/items/unknown', '/activities', '/activities/unknown', '/leaders', '/files/unknown', '/files/unknown/preview', '/files/unknown/cover'])
            assert.equal((await f.call(path, 'denied')).status, 403, path);
        assert.equal((await f.call('/members', 'member')).status, 403);
        assert.equal((await f.upload('test.pdf', PDF, 'denied')).status, 403);
        const file = await (await f.upload('test.pdf')).json();
        assert.equal((await f.call('/files/' + file.id)).status, 200);
        assert.equal((await f.call('/members/member', 'admin', 'PUT', { enabled: false })).status, 200);
        assert.equal((await f.call('/files/' + file.id)).status, 403);
        assert.equal((await f.call('/items', 'member', 'POST', notice)).status, 403);
        assert.equal((await f.call('/access', '')).status, 401);
    }
    finally {
        await f.close();
    }
});
test('fixed catalog is seeded without content and only method classifications can be extended', async () => {
    const f = await fixture();
    try {
        const c = await (await f.call('/catalog')).json();
        assert.deepEqual(c.activityTypes, ['社会实践活动', '文艺演出活动', '体育活动', '技术竞赛活动', '讲座活动', '会议活动', '休闲娱乐活动', '其他活动']);
        assert.deepEqual(c.hosts.map((h: any) => [h.id, h.departments.map((d: any) => d.name)]), [['student-union', ['实践部主办', '技术部主办', '学职部主办', '文体部主办', '青媒部主办', '其他部主办']], ['turing', ['组织部主办', '技术部主办', '宣传部主办', '其他部主办']], ['bluehub', ['会员板块主办', '会客厅板块主办', 'ai so easy板块主办', '宣传板块主办', '其他板块主办']]]);
        assert.deepEqual(c.methodTypes.map((m: any) => m.name), ['资金报销流程', '志愿时上报流程', '场地申请流程', '嘉宾对接流程', '活动拍摄方法', '其他培训内容']);
        assert.deepEqual(await (await f.call('/items?section=plans')).json(), []);
        assert.deepEqual(await (await f.call('/activities')).json(), []);
        assert.deepEqual(await (await f.call('/leaders')).json(), []);
        assert.equal((await f.call('/method-types', 'member', 'POST', { name: '主持培训' })).status, 201);
        assert.equal((await f.call('/method-types', 'member', 'POST', { name: '主持培训' })).status, 409);
        assert.equal((await f.call('/activities', 'member', 'POST', { name: 'x', description: '', activityType: 'invented', hostId: 'turing', activityDate: '2026-10-08' })).status, 400);
    }
    finally {
        await f.close();
    }
});
test('notice CRUD persists authors and uses optimistic concurrency and recoverable soft deletion', async () => {
    const f = await fixture();
    try {
        const response = await f.call('/items', 'member', 'POST', notice);
        assert.equal(response.status, 201);
        const item = await response.json();
        assert.equal(item.authorName, '成员');
        assert.equal(item.version, 1);
        const edited = await f.call('/items/' + item.id, 'other', 'PUT', { ...notice, title: '编辑后', expectedVersion: 1 });
        assert.equal(edited.status, 200);
        assert.equal((await edited.json()).version, 2);
        assert.equal((await f.call('/items/' + item.id, 'member', 'PUT', { ...notice, expectedVersion: 1 })).status, 409);
        assert.equal((await f.call('/items/' + item.id + '?expectedVersion=1', 'member', 'DELETE')).status, 409);
        assert.equal((await f.call('/items/' + item.id + '?expectedVersion=2', 'member', 'DELETE')).status, 200);
        assert.equal((await f.call('/items/' + item.id)).status, 404);
        assert.ok(f.db.prepare('SELECT deleted_at FROM organization_items WHERE id=?').get(item.id));
        for (const bad of [{ ...notice, body: '' }, { ...notice, title: 'x'.repeat(201) }, { ...notice, evil: 'field' }, { ...notice, fileIds: ['missing'] }])
            assert.equal((await f.call('/items', 'member', 'POST', bad)).status, 400);
    }
    finally {
        await f.close();
    }
});
test('same uploaded bytes are stored once with separate receipts and forged or cross-item attachments are rejected', async () => {
    const f = await fixture();
    try {
        const a = await (await f.upload('plan.pdf')).json();
        const b = await (await f.upload('duplicate.pdf', PDF, 'other')).json();
        assert.notEqual(a.id, b.id);
        assert.equal(a.sha256, b.sha256);
        assert.equal(readdirSync(f.root).filter(n => !n.endsWith('.pdf-preview')).length, 1);
        const input = { section: 'plans', title: '策划', body: '', ...classification, fileIds: [a.id], packageFileId: null };
        assert.equal((await f.call('/items', 'other', 'POST', input)).status, 400);
        const created = await (await f.call('/items', 'member', 'POST', input)).json();
        assert.equal((await f.call('/items', 'member', 'POST', input)).status, 400);
        assert.equal((await f.call('/items/' + created.id, 'other', 'PUT', { ...input, title: '他人可编辑', expectedVersion: 1 })).status, 200);
        const byType = await (await f.call('/items?section=plans&activityType=' + encodeURIComponent('技术竞赛活动'))).json();
        const byHost = await (await f.call('/items?section=plans&hostId=turing&departmentId=technology')).json();
        assert.equal(byType[0].id, byHost[0].id);
        const raw = await f.call('/files/' + a.id);
        assert.equal(raw.headers.get('content-type'), 'application/pdf');
        assert.deepEqual(Buffer.from(await raw.arrayBuffer()), PDF);
        assert.equal(raw.headers.get('x-content-type-options'), 'nosniff');
        assert.equal((await f.call('/files/' + a.id + '/cover')).status, 200);
    }
    finally {
        await f.close();
    }
});
test('upload validates byte signatures, filenames, Office content, MIME safety, rate limit and authenticated preview', async () => {
    const f = await fixture();
    try {
        for (const [name, bytes] of [['evil.pdf', Buffer.from('<script>evil</script>')], ['../a.pdf', PDF], ['evil.svg', Buffer.from('<svg/>')], ['empty.pdf', Buffer.alloc(0)]] as [
            string,
            Buffer
        ][])
            assert.equal((await f.upload(name, bytes)).status, 400);
        const zip = new AdmZip();
        zip.addFile('bad.txt', Buffer.from('x'));
        assert.equal((await f.upload('fake.docx', zip.toBuffer())).status, 400);
        const good = new AdmZip();
        good.addFile('[Content_Types].xml', Buffer.from('<Types/>'));
        good.addFile('word/document.xml', Buffer.from('<document/>'));
        const office = await (await f.upload('document.docx', good.toBuffer(), 'other')).json();
        const preview = await f.call('/files/' + office.id + '/preview', 'other');
        assert.ok([200, 422].includes(preview.status));
        if (preview.status === 422)
            assert.match((await preview.json()).error, /下载/);
        for (let i = 0; i < 5; i++)
            assert.equal((await f.upload('ok' + i + '.pdf', PDF, 'admin')).status, 201);
        assert.equal((await f.upload('six.pdf', PDF, 'admin')).status, 429);
        assert.equal((await f.call('/files/%2e%2e%2fsecret')).status, 404);
    }
    finally {
        await f.close();
    }
});
test('Office previews use an injected converter, degrade on failure and repair invalid caches', async () => {
    const converted = Buffer.from('%PDF-converted result');
    const calls: string[] = [];
    let shouldFail = false;
    const converter: OfficeConverter = async (_bytes, name) => {
        calls.push(name);
        return shouldFail ? { ok: false, error: 'converter unavailable' } : { ok: true, pdf: converted };
    };
    const f = await fixture(converter);
    try {
        const good = new AdmZip();
        good.addFile('[Content_Types].xml', Buffer.from('<Types/>'));
        good.addFile('word/document.xml', Buffer.from('<document/>'));
        const file = await (await f.upload('document.docx', good.toBuffer())).json();
        const first = await f.call('/files/' + file.id + '/preview');
        assert.equal(first.status, 200);
        assert.equal(first.headers.get('content-type'), 'application/pdf');
        assert.equal(Buffer.from(await first.arrayBuffer()).equals(converted), true);
        assert.deepEqual(calls, ['document.docx']);
        assert.ok(existsSync(join(f.root, file.sha256 + '.pdf-preview')));

        writeFileSync(join(f.root, file.sha256 + '.pdf-preview'), 'not a pdf');
        const repaired = await f.call('/files/' + file.id + '/preview');
        assert.equal(repaired.status, 200);
        assert.equal(Buffer.from(await repaired.arrayBuffer()).equals(converted), true);
        assert.equal(calls.length, 2);

        shouldFail = true;
        writeFileSync(join(f.root, file.sha256 + '.pdf-preview'), 'stale bytes');
        const failed = await f.call('/files/' + file.id + '/preview');
        assert.equal(failed.status, 422);
        assert.match((await failed.json()).error, /下载原始文件/);
        assert.equal(calls.length, 3);
    }
    finally {
        await f.close();
    }
});
test('activity classification/date is inherited by materials and media; updates carry linked records forward and reject stale activity versions', async () => {
    const f = await fixture();
    try {
        const input = { name: '竞赛', description: '年度活动', ...classification, activityDate: '2026-10-08' };
        assert.equal((await f.call('/activities', 'member', 'POST', { ...input, activityDate: '2026-02-30' })).status, 400);
        const activity = await (await f.call('/activities', 'member', 'POST', input)).json();
        const file = await (await f.upload('plan.pdf')).json();
        const plan = await (await f.call('/items', 'member', 'POST', { section: 'plans', title: '活动策划', body: '', ...classification, activityId: activity.id, fileIds: [file.id], packageFileId: null })).json();
        assert.equal(plan.activityDate, '2026-10-08');
        const edited = await f.call('/activities/' + activity.id, 'member', 'PUT', { ...input, activityType: '讲座活动', hostId: 'student-union', departmentId: 'career', activityDate: '2027-01-03', expectedVersion: 1 });
        assert.equal(edited.status, 200);
        assert.equal((await f.call('/activities/' + activity.id, 'member', 'PUT', { ...input, expectedVersion: 1 })).status, 409);
        const linked = await (await f.call('/items/' + plan.id)).json();
        assert.equal(linked.activityType, '讲座活动');
        assert.equal(linked.hostId, 'student-union');
        assert.equal(linked.departmentId, 'career');
        assert.equal(linked.activityDate, '2027-01-03');
        assert.equal(linked.version, 2);
        const detail = await (await f.call('/activities/' + activity.id)).json();
        assert.equal(detail.items[0].id, plan.id);
        assert.equal((await (await f.call('/activities?year=2027')).json()).length, 1);
        assert.equal((await f.call('/activities?year=bad')).status, 400);
    }
    finally {
        await f.close();
    }
});
test('media requires a real activity, limits representative photos across all its records and exposes first cover', async () => {
    const f = await fixture();
    try {
        const a = await (await f.call('/activities', 'member', 'POST', { name: '活动', description: '', ...classification, activityDate: '2026-10-08' })).json();
        const ids = [];
        for (let i = 0; i < 4; i++)
            ids.push((await (await f.upload('photo' + i + '.png', PNG)).json()).id);
        const input = { section: 'media', title: '现场', body: '', activityId: a.id, ...classification, fileIds: ids.slice(0, 3), packageFileId: null };
        assert.equal((await f.call('/items', 'member', 'POST', { ...input, activityId: null })).status, 400);
        assert.equal((await f.call('/items', 'member', 'POST', input)).status, 201);
        assert.equal((await f.call('/items', 'member', 'POST', { ...input, fileIds: [ids[3]] })).status, 400);
        assert.equal((await (await f.call('/activities/' + a.id)).json()).coverFile.id, ids[0]);
        const file = await (await f.upload('nonmedia.pdf')).json();
        assert.equal((await f.call('/items', 'member', 'POST', { ...input, fileIds: [file.id] })).status, 400);
    }
    finally {
        await f.close();
    }
});
test('leaders persist only valid organizer departments and accept any certified editor', async () => {
    const f = await fixture();
    try {
        assert.equal((await f.call('/leaders', 'member', 'POST', { hostId: 'turing', departmentId: 'career', year: 2026, name: '负责人' })).status, 400);
        const r = await f.call('/leaders', 'member', 'POST', { hostId: 'turing', departmentId: 'technology', year: 2026, name: '负责人' });
        assert.equal(r.status, 201);
        const leader = await r.json();
        assert.equal((await (await f.call('/leaders?hostId=turing&departmentId=technology')).json())[0].name, '负责人');
        assert.equal((await f.call('/leaders/' + leader.id, 'other', 'DELETE')).status, 200);
        assert.deepEqual(await (await f.call('/leaders')).json(), []);
    }
    finally {
        await f.close();
    }
});
test('revocation while a JSON request body is arriving prevents the eventual write', async () => {
    const f = await fixture();
    try {
        const payload = JSON.stringify(notice);
        const received = new Promise<void>(resolve => f.server.once('request', () => resolve()));
        let pending: ReturnType<typeof request>;
        const response = new Promise<number>((resolve, reject) => {
            pending = request(f.base + '/items', { method: 'POST', headers: { Authorization: 'Bearer member', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } }, res => { res.resume(); res.once('end', () => resolve(res.statusCode!)); });
            pending.on('error', reject);
            pending.write(payload.slice(0, -1));
        });
        await received;
        await f.call('/members/member', 'admin', 'PUT', { enabled: false });
        pending!.end(payload.slice(-1));
        assert.equal(await response, 403);
        assert.equal((f.db.prepare('SELECT COUNT(*) AS count FROM organization_items').get() as {
            count: number;
        }).count, 0);
    }
    finally {
        await f.close();
    }
});
test('method resources and optional ZIP packages persist with private, per-file previews and valid ranges', async () => {
    const f = await fixture();
    try {
        const file = await (await f.upload('training.pdf')).json();
        const zip = new AdmZip();
        zip.addFile('agenda.txt', Buffer.from('training'));
        const packageFile = await (await f.upload('materials.zip', zip.toBuffer())).json();
        const response = await f.call('/items', 'member', 'POST', { section: 'methods', title: '培训材料', body: '简介', methodTypeId: 'training', fileIds: [file.id], packageFileId: packageFile.id });
        assert.equal(response.status, 201);
        const item = await response.json();
        assert.equal(item.packageFile.id, packageFile.id);
        assert.equal(item.files[0].previewable, true);
        const filtered = await (await f.call('/items?section=methods&methodTypeId=training')).json();
        assert.equal(filtered[0].id, item.id);
        assert.equal((await f.call('/files/' + file.id + '/preview', 'other')).status, 200);
        assert.equal((await f.call('/files/' + packageFile.id, 'other')).status, 200);
        assert.equal((await f.call('/files/' + packageFile.id + '/preview', 'other')).status, 422);
        const range = await fetch(f.base + '/files/' + file.id, { headers: { Authorization: 'Bearer other', Range: 'bytes=0-4' } });
        assert.equal(range.status, 206);
        assert.equal(await range.text(), '%PDF-');
        assert.equal(range.headers.get('content-range'), `bytes 0-4/${PDF.length}`);
        const badRange = await fetch(f.base + '/files/' + file.id, { headers: { Authorization: 'Bearer other', Range: 'bytes=99999-' } });
        assert.equal(badRange.status, 416);
        assert.equal((await f.call('/items', 'member', 'POST', { section: 'methods', title: 'bad', body: '', methodTypeId: 'unknown', fileIds: [file.id] })).status, 400);
        const secondDb = new Database(f.db.name);
        try {
            const { OrganizationService } = await import('./service.js');
            const second = new OrganizationService(secondDb);
            const { initOrganizationSchema } = await import('./schema.js');
            initOrganizationSchema(secondDb);
            initOrganizationSchema(secondDb);
            assert.equal(second.item(item.id).packageFile!.id, packageFile.id);
            assert.equal(second.access('denied').allowed, false);
            assert.equal(second.catalog().methodTypes.length, 6);
        }
        finally {
            secondDb.close();
        }
    }
    finally {
        await f.close();
    }
});
test('parallel item writes admit one expected-version update and parallel uploads enforce the five-file quota', async () => {
    const f = await fixture();
    try {
        const item = await (await f.call('/items', 'member', 'POST', notice)).json();
        const responses = await Promise.all(['a', 'b'].map(title => f.call('/items/' + item.id, 'member', 'PUT', { ...notice, title, expectedVersion: 1 })));
        assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
        assert.equal((await (await f.call('/items/' + item.id)).json()).version, 2);
        const uploads = await Promise.all(Array.from({ length: 6 }, (_, i) => f.upload('parallel' + i + '.pdf', PDF, 'admin')));
        assert.deepEqual(uploads.map(r => r.status).sort(), [201, 201, 201, 201, 201, 429]);
        for (const path of ['/items?section=bad', '/items?year=2026&year=2027', '/activities?hostId=turing&departmentId=career', '/leaders?hostId=unknown', '/items?evil=true'])
            assert.equal((await f.call(path)).status, 400, path);
        const malformed = await fetch(f.base + '/items', { method: 'POST', headers: { Authorization: 'Bearer member', 'Content-Type': 'application/json' }, body: '{' });
        assert.equal(malformed.status, 400);
        assert.equal(typeof (await malformed.json()).error, 'string');
    }
    finally {
        await f.close();
    }
});
test('private storage rejects symlinks and denies another member an unbound upload receipt', async () => {
    const f = await fixture();
    try {
        const file = await (await f.upload('unbound.pdf')).json();
        assert.equal((await f.call('/files/' + file.id, 'other')).status, 404);
        const { unlinkSync, symlinkSync, writeFileSync } = await import('node:fs');
        const secret = join(f.root, 'secret');
        writeFileSync(secret, 'private secret');
        unlinkSync(join(f.root, file.sha256));
        symlinkSync(secret, join(f.root, file.sha256));
        const response = await f.call('/files/' + file.id);
        assert.equal(response.status, 404);
        assert.equal(JSON.stringify(await response.json()).includes('private secret'), false);
        const { OrganizationService } = await import('./service.js');
        const { OrganizationFiles } = await import('./files.js');
        const publicRoot = join(f.root, 'public');
        const alias = join(f.root, 'alias');
        const { mkdirSync } = await import('node:fs');
        mkdirSync(publicRoot);
        symlinkSync(publicRoot, alias);
        assert.throws(() => new OrganizationFiles(new OrganizationService(f.db), join(publicRoot, 'nested'), [alias]), /private/);
    }
    finally {
        await f.close();
    }
});
test('malformed URI and explicit null required text fields return validation errors instead of fallback values', async () => {
    const f = await fixture();
    try {
        const item = await (await f.call('/items', 'member', 'POST', notice)).json();
        for (const field of ['title', 'body', 'section'])
            assert.equal((await f.call('/items/' + item.id, 'member', 'PUT', { ...notice, [field]: null, expectedVersion: 1 })).status, 400, field);
        const activity = await (await f.call('/activities', 'member', 'POST', { name: '活动', description: '', ...classification, activityDate: '2026-10-08' })).json();
        for (const field of ['name', 'description', 'activityDate'])
            assert.equal((await f.call('/activities/' + activity.id, 'member', 'PUT', { [field]: null, expectedVersion: 1 })).status, 400, field);
        assert.equal((await f.call('/files/%ZZ')).status, 400);
    }
    finally {
        await f.close();
    }
});


test('nonmembers can request access once, see only their own record and remain blocked until approval', async () => {
    const f = await fixture();
    try {
        assert.equal((await f.call('/access-request', '')).status, 401);
        assert.equal(await (await f.call('/access-request', 'denied')).json(), null);
        const response = await f.call('/access-request', 'denied', 'POST', {message:'学生会实践部，需要查阅策划案'});
        assert.equal(response.status, 201);
        const first = await response.json();
        assert.equal(first.userId, 'denied');
        assert.equal(first.userName, '普通用户');
        assert.equal(first.status, 'pending');
        assert.ok(first.createdAt);
        const duplicate = await f.call('/access-request', 'denied', 'POST', {message:'重复申请'});
        assert.equal(duplicate.status, 200);
        assert.equal((await duplicate.json()).id, first.id);
        assert.equal((await (await f.call('/access-request', 'denied')).json()).id, first.id);
        assert.equal(await (await f.call('/access-request', 'other')).json(), null);
        assert.equal((await f.call('/items', 'denied')).status, 403);
        assert.equal((await f.call('/access-requests', 'denied')).status, 403);
        assert.equal((await f.call('/access-requests', 'member')).status, 403);
        const list = await (await f.call('/access-requests', 'admin')).json();
        assert.equal(list.length, 1);
        assert.equal(list[0].message, '学生会实践部，需要查阅策划案');
    } finally { await f.close(); }
});

test('only iWiki administrators can decide a request; approval grants membership atomically and cannot be replayed', async () => {
    const f = await fixture();
    try {
        const application = await (await f.call('/access-request', 'denied', 'POST', {message:''})).json();
        const path = '/access-requests/'+application.id+'/approve';
        for (const user of ['denied','member','other']) assert.equal((await f.call(path,user,'POST',{})).status,403);
        assert.equal((await f.call('/items','denied')).status,403);
        const decision = await f.call(path,'admin','POST',{});
        assert.equal(decision.status,200);
        const approved = await decision.json();
        assert.equal(approved.status,'approved');
        assert.equal(approved.decidedBy,'admin');
        assert.ok(approved.decidedAt);
        assert.equal((await f.call('/items','denied')).status,200);
        assert.equal((await f.call('/items','denied','POST',notice)).status,201);
        assert.equal((await f.call('/access-request','denied','POST',{})).status,409);
        await f.call('/members/denied','admin','PUT',{enabled:false});
        assert.equal((await f.call(path,'admin','POST',{})).status,409);
        assert.equal((await f.call('/items','denied')).status,403);
        const again = await f.call('/access-request','denied','POST',{message:'重新申请'});
        assert.equal(again.status,201);
        assert.notEqual((await again.json()).id,application.id);
    } finally { await f.close(); }
});

test('rejected requests remain in history and may be resubmitted without granting membership', async () => {
    const f = await fixture();
    try {
        const application = await (await f.call('/access-request','denied','POST',{})).json();
        const decision = await f.call('/access-requests/'+application.id+'/reject','admin','POST',{});
        assert.equal(decision.status,200);
        assert.equal((await decision.json()).status,'rejected');
        assert.equal((await f.call('/items','denied')).status,403);
        const own = await (await f.call('/access-request','denied')).json();
        assert.equal(own.status,'rejected');
        assert.equal('decidedBy' in own,false,'applicants must not receive administrator account identifiers');
        assert.equal((await f.call('/access-request','denied','POST',{message:'补充身份'})).status,201);
        const list = await (await f.call('/access-requests','admin')).json();
        assert.equal(list.length,2);
        assert.equal(list.filter((r:any)=>r.status==='pending').length,1);
        assert.equal(list.filter((r:any)=>r.status==='rejected').length,1);
    } finally { await f.close(); }
});

test('manual certification or revocation resolves pending applications and stale decisions cannot restore revoked access', async () => {
    const f = await fixture();
    try {
        let application = await (await f.call('/access-request','denied','POST',{})).json();
        await f.call('/members/denied','admin','PUT',{enabled:true});
        assert.equal((await (await f.call('/access-request','denied')).json()).status,'approved');
        assert.equal((await f.call('/access-requests/'+application.id+'/reject','admin','POST',{})).status,409);
        await f.call('/members/denied','admin','PUT',{enabled:false});
        application = await (await f.call('/access-request','denied','POST',{})).json();
        await f.call('/members/denied','admin','PUT',{enabled:false});
        const own = await (await f.call('/access-request','denied')).json();
        assert.equal(own.status,'rejected');
        assert.equal('decidedBy' in own,false,'applicants must not receive administrator account identifiers');
        assert.equal((await f.call('/access-requests/'+application.id+'/approve','admin','POST',{})).status,409);
        assert.equal((await f.call('/items','denied')).status,403);
    } finally { await f.close(); }
});

test('request bodies cannot impersonate applicants, force approval or exceed the reason limit', async () => {
    const f = await fixture();
    try {
        for (const body of [{userId:'admin'},{status:'approved'},{enabled:true},{message:'a'.repeat(501)},{message:42},[]]) {
            assert.equal((await f.call('/access-request','denied','POST',body)).status,400);
        }
        assert.equal(await (await f.call('/access-request','denied')).json(),null);
        const application = await (await f.call('/access-request','denied','POST',{})).json();
        assert.equal((await f.call('/access-requests/'+application.id+'/approve','admin','POST',{userId:'other'})).status,400);
        assert.equal((await f.call('/access-requests/unknown/approve','admin','POST',{})).status,404);
        assert.equal((await f.call('/items','denied')).status,403);
    } finally { await f.close(); }
});
