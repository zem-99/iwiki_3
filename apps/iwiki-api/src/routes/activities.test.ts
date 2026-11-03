import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createActivitiesRouter } from './activities.js';
import { initDingTalkRobotSchema } from '../services/dingtalk/robot-store.js';
import { initActivitySchema } from '../services/activities/schema.js';
import { createActivityProcessor } from '../services/activities/processor.js';
import type { ParsedActivity } from '../services/activities/contracts.js';

async function fixture() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys=ON');
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL);
    CREATE TABLE notifications(id TEXT PRIMARY KEY,user_id TEXT,type TEXT,title TEXT,content TEXT,related_id TEXT,related_type TEXT,is_read INTEGER,created_at TEXT,metadata TEXT);
    INSERT INTO users VALUES('u1','同学'),('admin','管理员');`);
  initDingTalkRobotSchema(db);
  initActivitySchema(db);
  db.prepare(`INSERT INTO dingtalk_robot_messages(message_id,stream_message_id,text_content,payload_json,headers_json,received_at) VALUES('m1','s1','活动','{}','{}','2026-11-03')`).run();
  const parsed: ParsedActivity = { isActivity: true, title: '逸仙杯报名', seriesName: '逸仙杯', aliases: ['YSB'], startsAt: '2026-11-10T00:00:00.000Z', endsAt: '2026-11-20T00:00:00.000Z', editionYear: 2026, typicalMonth: 11, summary: '提交作品', awards: { national: 0, provincial: 0, school: 0, summary: '' }, links: [] };
  const processor = createActivityProcessor({ db, extract: async () => parsed });
  processor.enqueue('m1');
  await processor.settled();
  const app = express();
  app.use(express.json());
  app.use('/api/activities', createActivitiesRouter({
    db, processor, isAdmin: (id) => id === 'admin',
    authMiddleware: (req, res, next) => {
      const id = req.headers.authorization?.replace('Bearer ', '');
      if (!id) { res.status(401).json({ error: '未登录' }); return; }
      req.user = { id, name: id } as NonNullable<typeof req.user>;
      req.organizationId = 'org-sse';
      next();
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/activities`;
  const call = (path: string, method = 'GET', body?: unknown, user = 'u1') => fetch(base + path, { method, headers: { Authorization: `Bearer ${user}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { db, call, processor, close: async () => { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); db.close(); } };
}

test('activity HTTP API covers list, detail, favorites, comments, reminders and admin processing', async () => {
  const f = await fixture();
  try {
    const listResponse = await f.call('/?q=YSB');
    assert.equal(listResponse.status, 200);
    const list = await listResponse.json();
    assert.equal(list.total, 1);
    const activity = list.items[0];
    assert.equal(activity.state, 'upcoming');
    assert.equal((await (await f.call(`/series/${activity.seriesId}`)).json()).editions.length, 1);
    assert.equal((await f.call(`/${activity.id}`)).status, 200);
    assert.equal((await f.call(`/activity/${activity.id}/favorite`, 'PUT', { favorite: true })).status, 200);
    assert.equal((await f.call(`/series/${activity.seriesId}/favorite`, 'PUT', { favorite: true })).status, 200);
    assert.equal((await f.call('/favorites')).status, 200);
    const commentResponse = await f.call(`/activity/${activity.id}/comments`, 'POST', { content: '如何报名？' });
    assert.equal(commentResponse.status, 201);
    const comment = await commentResponse.json();
    assert.equal((await f.call(`/activity/${activity.id}/comments`, 'POST', { content: '在系统报名', parentId: comment.id })).status, 201);
    assert.equal((await (await f.call(`/activity/${activity.id}/comments`)).json()).items.length, 2);
    assert.equal((await f.call(`/${activity.id}/reminder`, 'PUT', { subscribed: true })).status, 200);
    assert.equal((await f.call('/admin/messages')).status, 403);
    const adminMessages = await f.call('/admin/messages', 'GET', undefined, 'admin');
    assert.equal(adminMessages.status, 200);
    assert.equal((await adminMessages.json()).items[0].status, 'ready');
    const edit = { ...activity, title: '管理员修正标题', seriesName: '逸仙杯', startsAt: '2026-11-11T00:00:00.000Z', endsAt: '2026-11-21T00:00:00.000Z', summary: '人工修正后的正文' };
    assert.equal((await f.call(`/admin/activities/${activity.id}`, 'PATCH', edit)).status, 403);
    const editedResponse = await f.call(`/admin/activities/${activity.id}`, 'PATCH', edit, 'admin');
    assert.equal(editedResponse.status, 200);
    const edited = await editedResponse.json();
    assert.equal(edited.title, '管理员修正标题');
    assert.ok(edited.editedAt);
    assert.equal((await (await f.call(`/admin/activities/${activity.id}/history`, 'GET', undefined, 'admin')).json()).items.length, 1);
    assert.equal((await f.call(`/admin/activities/${activity.id}`, 'PATCH', { ...edit, startsAt: '2026-11-22T00:00:00.000Z' }, 'admin')).status, 400);
    assert.equal((await f.call('/admin/messages/m1/retry', 'POST', {}, 'admin')).status, 202);
    await f.processor.settled();
    assert.equal((await (await f.call(`/${activity.id}`)).json()).title, '管理员修正标题');
    assert.equal((await f.call('/admin/messages/missing/retry', 'POST', {}, 'admin')).status, 404);
  } finally { await f.close(); }
});
