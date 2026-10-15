import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-c16-bootstrap-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.RESEARCH_BOOTSTRAP_OAUTH_ID = '826';
const { db, initSchema } = await import('../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../testing/test-sessions.js');
const router = (await import('./research-space-projects.js')).default;
const app = express(); app.use(express.json()); app.use('/api/research-space', router);
const server = app.listen(0, '127.0.0.1');
let baseUrl = '';

before(async () => {
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/research-space`;
  initSchema();
  db.prepare('INSERT INTO users (id,name,oauth_id) VALUES (?,?,?),(?,?,?)').run('local-bootstrap','Local Admin','826','ordinary-user','Student','999');
  pinTestSessionsForAllUsers();
});
after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db.close(); rmSync(dataDir, { recursive: true, force: true });
});

async function request(path: string, userId: string) {
  const response = await fetch(`${baseUrl}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${userId}` } });
  return { status: response.status, json: await response.json() as Record<string, unknown> };
}

test('configured OAuth identity can bootstrap exactly once; ordinary users cannot self-promote', async () => {
  assert.equal((await request('/permissions/bootstrap', 'ordinary-user')).status, 403);
  assert.equal((await request('/permissions/bootstrap', 'local-bootstrap')).status, 201);
  const capabilities = await fetch(`${baseUrl}/capabilities`, { headers: { Authorization: 'Bearer local-bootstrap' } });
  assert.equal((await capabilities.json() as { isResearchAdmin: boolean }).isResearchAdmin, true);
  assert.equal((await request('/permissions/bootstrap', 'local-bootstrap')).status, 400);
});
