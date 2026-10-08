import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { OrganizationFiles } from './files.js';
import { OrganizationService } from './service.js';
import { initOrganizationSchema } from './schema.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF');
function fixture() {
    const directory = fs.mkdtempSync(join(tmpdir(), 'iwiki-org-upload-race-'));
    const db = new Database(join(directory, 'test.db'));
    db.pragma('foreign_keys=ON');
    db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,oauth_id TEXT); CREATE TABLE platform_admins(oauth_id TEXT PRIMARY KEY); INSERT INTO users VALUES ('admin','Admin','admin'),('creator','Creator','creator'),('other','Other','other'); INSERT INTO platform_admins VALUES ('admin');`);
    initOrganizationSchema(db);
    const service = new OrganizationService(db);
    service.setMember('admin', 'creator', { enabled: true });
    service.setMember('admin', 'other', { enabled: true });
    const files = new OrganizationFiles(service, join(directory, 'private'));
    return { db, service, files, close: () => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); } };
}

test('a quota failure cannot delete a concurrent deduplicated upload already bound to another member’s material', { timeout: 15000 }, async t => {
    const f = fixture();
    const otherDb = new Database(f.db.name);
    otherDb.pragma('foreign_keys=ON');
    const otherService = new OrganizationService(otherDb);
    const otherFiles = new OrganizationFiles(otherService, f.files.root);
    let release!: () => void;
    const resume = new Promise<void>(resolve => { release = resolve; });
    let ready!: () => void;
    const written = new Promise<void>(resolve => { ready = resolve; });
    let paused = false;
    const realWrite = fs.promises.writeFile;
    const controlledWrite = t.mock.method(fs.promises, 'writeFile', async (...args: Parameters<typeof realWrite>) => {
        await realWrite(...args);
        // Pause only the first creator after its real bytes have reached disk.
        if (!paused && Buffer.isBuffer(args[1]) && args[1].equals(PDF)) {
            paused = true;
            ready();
            await resume;
        }
    });
    syncBuiltinESMExports();
    const creator = f.files.upload('creator', 'creator.pdf', PDF);
    const creatorResult = creator.then(() => null, error => error);
    try {
        await written;
        const shared = await otherFiles.upload('other', 'other.pdf', PDF);
        const item = otherService.saveItem('other', { section: 'plans', title: 'Shared material', body: '', activityType: '技术竞赛活动', hostId: 'turing', departmentId: 'technology', fileIds: [shared.id], packageFileId: null });
        for (let i = 0; i < 5; i++)
            await f.files.upload('creator', `quota-${i}.pdf`, Buffer.from(`%PDF-1.4\nquota-${i}\n%%EOF`));
        release();
        const failure = await creatorResult;
        assert.equal(failure?.status, 429);
        assert.equal(f.service.item(item.id).files[0].id, shared.id);
        const response = await f.files.response('other', shared.id, 'original');
        assert.deepEqual(response.bytes, PDF);
        assert.equal((f.db.prepare('SELECT COUNT(*) AS n FROM organization_files WHERE sha256=?').get(shared.sha256) as { n: number }).n, 1);
    }
    finally {
        release();
        await creatorResult;
        controlledWrite.mock.restore();
        syncBuiltinESMExports();
        otherDb.close();
        f.close();
    }
});

test('a failed receipt registration removes its unpublished staging file and unreferenced newly published blob', async () => {
    const f = fixture();
    try {
        f.db.exec(`CREATE TRIGGER reject_receipt BEFORE INSERT ON organization_files WHEN NEW.name='rejected.pdf' BEGIN SELECT RAISE(ABORT,'registration rejected'); END;`);
        await assert.rejects(f.files.upload('creator', 'rejected.pdf', PDF), /registration rejected/);
        assert.deepEqual(fs.readdirSync(f.files.root), []);
        assert.equal((f.db.prepare('SELECT COUNT(*) AS n FROM organization_blobs').get() as { n: number }).n, 0);
        assert.equal((f.db.prepare('SELECT COUNT(*) AS n FROM organization_files').get() as { n: number }).n, 0);
    }
    finally { f.close(); }
});

test('a failed registration cannot remove a restored source that has an existing registered receipt', async () => {
    const f = fixture();
    try {
        const shared = await f.files.upload('other', 'existing.pdf', PDF);
        fs.unlinkSync(join(f.files.root, shared.sha256));
        f.db.exec(`CREATE TRIGGER reject_repair BEFORE INSERT ON organization_files WHEN NEW.name='failed-repair.pdf' BEGIN SELECT RAISE(ABORT,'repair rejected'); END;`);
        await assert.rejects(f.files.upload('creator', 'failed-repair.pdf', PDF), /repair rejected/);
        assert.deepEqual((await f.files.response('other', shared.id, 'original')).bytes, PDF);
        assert.deepEqual(fs.readdirSync(f.files.root), [shared.sha256]);
    }
    finally { f.close(); }
});

test('revocation after bytes reach disk discards private staging without publishing a source or receipt', { timeout: 15000 }, async t => {
    const f = fixture();
    let release!: () => void;
    const resume = new Promise<void>(resolve => { release = resolve; });
    let ready!: () => void;
    const written = new Promise<void>(resolve => { ready = resolve; });
    const realWrite = fs.promises.writeFile;
    const controlledWrite = t.mock.method(fs.promises, 'writeFile', async (...args: Parameters<typeof realWrite>) => {
        await realWrite(...args);
        ready();
        await resume;
    });
    syncBuiltinESMExports();
    const pending = f.files.upload('creator', 'revoked.pdf', PDF).then(() => null, error => error);
    try {
        await written;
        f.service.setMember('admin', 'creator', { enabled: false });
        release();
        assert.equal((await pending)?.status, 403);
        assert.deepEqual(fs.readdirSync(f.files.root), []);
        assert.equal((f.db.prepare('SELECT COUNT(*) AS n FROM organization_files').get() as { n: number }).n, 0);
    }
    finally {
        release();
        await pending;
        controlledWrite.mock.restore();
        syncBuiltinESMExports();
        f.close();
    }
});


test('deduplication still rejects corrupted sources and symlinks under the publication lock', async () => {
    const f = fixture();
    try {
        const shared = await f.files.upload('other', 'existing.pdf', PDF);
        fs.writeFileSync(join(f.files.root, shared.sha256), 'corrupted');
        await assert.rejects(f.files.upload('creator', 'corrupted.pdf', PDF), error => (error as { status: number }).status === 404);
        fs.unlinkSync(join(f.files.root, shared.sha256));
        const target = join(f.files.root, 'private-target');
        fs.writeFileSync(target, PDF);
        fs.symlinkSync(target, join(f.files.root, shared.sha256));
        await assert.rejects(f.files.upload('creator', 'symlink.pdf', PDF), error => (error as { status: number }).status === 404);
        assert.equal((f.db.prepare('SELECT COUNT(*) AS n FROM organization_files').get() as { n: number }).n, 1);
        assert.deepEqual(fs.readdirSync(f.files.root).sort(), [shared.sha256, 'private-target'].sort());
    }
    finally { f.close(); }
});
