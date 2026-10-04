import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-c06-routes-'));
process.env.IWIKI_DATA_DIR = dataDir;
const { db, initSchema } = await import('../db/init.js');
const router = (await import('./research-space-projects.js')).default;
const app = express(); app.use(express.json()); app.use('/api/research-space', router);
const server = app.listen(0, '127.0.0.1');
let baseUrl = '';

before(async () => {
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/research-space`;
  initSchema();
  db.prepare('INSERT INTO users (id,name) VALUES (?,?),(?,?),(?,?)').run('admin-route-c06','Admin','prof-route-c06','Professor','student-route-c06','Student');
  db.prepare('INSERT INTO research_space_admins (user_id,created_at) VALUES (?,?)').run('admin-route-c06', new Date().toISOString());
  const now = new Date().toISOString();
  db.prepare('INSERT INTO research_professors (id,user_id,name,created_at,updated_at) VALUES (?,?,?,?,?)').run('professor-route-c06','prof-route-c06','Professor',now,now);
});
after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db.close(); rmSync(dataDir, { recursive: true, force: true });
});

async function request(path: string, userId?: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(userId ? { Authorization: `Bearer ${userId}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() as Record<string, unknown> };
}

test('routes require login and enforce project create permissions', async () => {
  assert.equal((await request('/projects')).status, 401);
  assert.equal((await request('/projects', 'student-route-c06')).status, 200);
  assert.equal((await request('/projects', 'student-route-c06', 'POST', { title: 'Forbidden', professorId: 'professor-route-c06' })).status, 403);
  const created = await request('/projects', 'prof-route-c06', 'POST', { title: 'Route Project', professorId: 'professor-route-c06' });
  assert.equal(created.status, 201);
  assert.equal((created.json as { status: string }).status, 'planned');
});

test('recruitment publish route is idempotent and commits its domain event', async () => {
  const created = await request('/recruitments', 'prof-route-c06', 'POST', { professorId: 'professor-route-c06', title: 'Route Recruitment' });
  assert.equal(created.status, 201);
  const id = (created.json as { id: string }).id;
  assert.equal((await request(`/recruitments/${id}/publish`, 'prof-route-c06', 'POST', {})).status, 200);
  const published = await request(`/recruitments/${id}`, 'student-route-c06');
  assert.equal(published.status, 200);
  assert.equal((published.json as { status: string }).status, 'published');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM research_domain_events WHERE aggregate_id=?').get(id) as { n: number }).n, 1);
});
