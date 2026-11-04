import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createAnnouncementsRouter } from './announcements.js';

async function fixture() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys=ON');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL); INSERT INTO users VALUES('user','同学'),('admin','管理员');");
  const app = express();
  app.use(express.json());
  app.use('/api/announcements', createAnnouncementsRouter({
    db,
    isAdmin: (id) => id === 'admin',
    authMiddleware: (req, res, next) => {
      const id = req.headers.authorization?.replace('Bearer ', '');
      if (!id) { res.status(401).json({ error: '未登录' }); return; }
      req.user = { id, name: id } as NonNullable<typeof req.user>;
      next();
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/announcements`;
  const call = (path: string, method = 'GET', body?: unknown, user?: string) => fetch(base + path, {
    method,
    headers: { ...(user ? { Authorization: `Bearer ${user}` } : {}), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { call, close: async () => { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); db.close(); } };
}

test('announcement API enforces admin permissions and exposes only published items', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.call('/active')).status, 401);
    assert.equal((await f.call('/admin', 'GET', undefined, 'user')).status, 403);
    assert.equal((await f.call('/admin', 'POST', { title: '', content: '', displayMode: 'every_visit' }, 'admin')).status, 400);
    const createdResponse = await f.call('/admin', 'POST', { title: ' 系统维护 ', content: ' 今晚升级。 ', displayMode: 'once_per_version' }, 'admin');
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.equal(created.title, '系统维护');
    assert.equal(created.status, 'offline');
    assert.equal((await (await f.call('/active', 'GET', undefined, 'user')).json()).items.length, 0);
    const publishedResponse = await f.call(`/admin/${created.id}`, 'PATCH', { status: 'published' }, 'admin');
    assert.equal(publishedResponse.status, 200);
    assert.ok((await publishedResponse.json()).publishedAt);
    const active = await (await f.call('/active', 'GET', undefined, 'user')).json();
    assert.equal(active.items.length, 1);
    assert.equal(active.items[0].displayMode, 'once_per_version');
    const edited = await (await f.call(`/admin/${created.id}`, 'PATCH', { title: '新公告', displayMode: 'every_visit' }, 'admin')).json();
    assert.equal(edited.title, '新公告');
    assert.equal(edited.displayMode, 'every_visit');
    assert.equal((await f.call(`/admin/${created.id}`, 'PATCH', { status: 'published' }, 'user')).status, 403);
    assert.equal((await f.call(`/admin/${created.id}`, 'PATCH', { status: 'offline' }, 'admin')).status, 200);
    assert.equal((await (await f.call('/active', 'GET', undefined, 'user')).json()).items.length, 0);
    assert.equal((await f.call('/admin/missing', 'PATCH', { status: 'published' }, 'admin')).status, 404);
  } finally { await f.close(); }
});
