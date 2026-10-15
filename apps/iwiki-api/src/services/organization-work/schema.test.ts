import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const directory = mkdtempSync(join(tmpdir(), 'iwiki-org-native-'));
process.env.IWIKI_DATA_DIR = directory;
const { db, initSchema, resetDatabase } = await import('../../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
const { OrganizationService } = await import('./service.js');
const { authMiddleware } = await import('../../middleware/auth.js');
import express from 'express';
import type { AddressInfo } from 'node:net';
const { createOrganizationWorkRouter } = await import('../../routes/organization-work.js');
test('native auth/admin certification composes with module initialization and full reset restores empty fixed catalog', async () => {
    initSchema();
    db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run('org-admin', '管理员', 'org-admin');
    db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run('org-user', '普通用户', 'org-user');
    pinTestSessionsForAllUsers();
    db.prepare('INSERT INTO platform_admins(oauth_id,added_at) VALUES (?,?)').run('org-admin', '2026-10-08');
    const service = new OrganizationService(db);
    const app = express();
    app.use('/api/organization-work', createOrganizationWorkRouter({ db, privateRoot: join(directory, 'organization-uploads'), authMiddleware }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(r => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/organization-work`;
    try {
        assert.equal((await fetch(base + '/catalog', { headers: { Authorization: 'Bearer org-user' } })).status, 403);
        assert.equal((await fetch(base + '/members/org-user', { method: 'PUT', headers: { Authorization: 'Bearer org-admin', 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) })).status, 200);
        assert.equal((await fetch(base + '/catalog', { headers: { Authorization: 'Bearer org-user' } })).status, 200);
        service.createMethod({ name: '定制培训' });
        assert.equal(service.catalog().methodTypes.length, 7);
        resetDatabase();
        assert.equal(service.catalog().methodTypes.length, 6);
        assert.equal((db.prepare('SELECT COUNT(*) AS n FROM organization_members').get() as {
            n: number;
        }).n, 0);
        assert.equal((db.prepare('SELECT COUNT(*) AS n FROM users').get() as {
            n: number;
        }).n, 0);
    }
    finally {
        server.closeAllConnections();
        await new Promise<void>(r => server.close(() => r()));
        db.close();
        rmSync(directory, { recursive: true, force: true });
    }
});
