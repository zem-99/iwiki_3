import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-c08-http-'));
process.env.IWIKI_DATA_DIR = dataDir;
const { db, initSchema } = await import('../../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
const router = (await import('./knowledge-refs.js')).knowledgeRefsRouter;
const app = express(); app.use(express.json()); app.use('/api/research-space/knowledge-refs', router);
const server = app.listen(0, '127.0.0.1');
let baseUrl = '';

before(async () => {
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/research-space/knowledge-refs`;
  initSchema();
  db.prepare('INSERT INTO users (id,name) VALUES (?,?),(?,?)').run('admin-http-c08','Admin','viewer-http-c08','Viewer');
  db.prepare('INSERT INTO research_space_admins (user_id,created_at) VALUES (?,?)').run('admin-http-c08', new Date().toISOString());
  pinTestSessionsForAllUsers();
});
after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db.close(); rmSync(dataDir, { recursive: true, force: true });
});

async function request(path: string, actor?: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(actor ? { Authorization: `Bearer ${actor}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() as Record<string, unknown> };
}

test('resolver endpoints require login but return fallback DTOs instead of 404 for unknown refs', async () => {
  assert.equal((await request('/resolve?type=course&key=unknown')).status, 401);
  const unknown = await request('/resolve?type=course&key=unknown', 'viewer-http-c08');
  assert.equal(unknown.status, 200);
  assert.equal((unknown.json as { clickable: boolean }).clickable, false);
  assert.equal((unknown.json as { reason: string }).reason, 'unbound');
  const tooLarge = await request('/resolve-batch', 'viewer-http-c08', 'POST', { refs: Array.from({ length: 101 }, (_, i) => ({ type: 'other', key: `k${i}` })) });
  assert.equal(tooLarge.status, 400);
});

test('admin endpoints protect writes and list while exposing create/update lifecycle', async () => {
  assert.equal((await request('/', 'viewer-http-c08')).status, 403);
  const created = await request('/', 'admin-http-c08', 'POST', { type: 'course', key: 'db-1', label: 'Data Structures' });
  assert.equal(created.status, 201);
  const id = (created.json as { id: string }).id;
  const list = await request('/', 'admin-http-c08');
  assert.equal(list.status, 200);
  assert.equal((list.json as { total: number }).total, 1);
  const patched = await request(`/${id}`, 'admin-http-c08', 'PATCH', { expectedVersion: 1, isEnabled: false });
  assert.equal(patched.status, 200);
  assert.equal((patched.json as { reason: string }).reason, 'disabled');
  const deleted = await request(`/${id}`, 'viewer-http-c08', 'DELETE');
  assert.equal(deleted.status, 403);
  const disabled = await request(`/${id}`, 'admin-http-c08', 'DELETE');
  assert.equal(disabled.status, 200);
  assert.equal((disabled.json as { isEnabled: boolean }).isEnabled, false);
});
