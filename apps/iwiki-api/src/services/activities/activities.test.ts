import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { initDingTalkRobotSchema } from '../dingtalk/robot-store.js';
import { initActivitySchema } from './schema.js';
import { createActivityProcessor } from './processor.js';
import { addComment, listActivities, listComments, listFavorites, listSeries, runDueActivityReminders, setFavorite, setReminder } from './service.js';
import type { ParsedActivity } from './contracts.js';

function parsed(overrides: Partial<ParsedActivity> = {}): ParsedActivity {
  return {
    isActivity: true, title: '2027 年大创报名通知', seriesName: '大学生创新创业训练计划', aliases: ['大创'],
    startsAt: '2026-11-10T00:00:00.000Z', endsAt: '2026-11-20T00:00:00.000Z', editionYear: 2027, typicalMonth: 11,
    summary: '请准备项目书', awards: { national: 1, provincial: 2, school: 3, summary: '往届表现良好' }, links: [],
    ...overrides,
  };
}

function fixture() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys=ON');
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL,avatar_url TEXT NOT NULL DEFAULT '');
    CREATE TABLE notifications(id TEXT PRIMARY KEY,user_id TEXT,type TEXT,title TEXT,content TEXT,related_id TEXT,related_type TEXT,is_read INTEGER,created_at TEXT,metadata TEXT);
    INSERT INTO users(id,name) VALUES('u1','同学'),('u2','学长');
    UPDATE users SET avatar_url='https://example.org/senior.jpg' WHERE id='u2';`);
  initDingTalkRobotSchema(db);
  initActivitySchema(db);
  return db;
}

function message(db: Database.Database, id: string, text: string): void {
  db.prepare(`INSERT INTO dingtalk_robot_messages(message_id,stream_message_id,text_content,payload_json,headers_json,received_at)
    VALUES(?,?,?,?,?,?)`).run(id, `stream-${id}`, text, '{}', '{}', '2026-11-03T00:00:00.000Z');
}

test('robot processing creates searchable editions and one shared series', async () => {
  const db = fixture();
  try {
    message(db, 'm1', ' upcoming ');
    message(db, 'm2', ' history ');
    const processor = createActivityProcessor({ db, extract: async (text) => text.trim() === 'history'
      ? parsed({ title: '2026 年大创报名通知', startsAt: '2025-10-01T00:00:00.000Z', endsAt: '2025-11-01T00:00:00.000Z', editionYear: 2026 })
      : parsed() });
    processor.enqueue('m1');
    processor.enqueue('m2');
    await processor.settled();
    const now = new Date('2026-11-03T00:00:00.000Z');
    const activities = listActivities(db, { organizationId: 'org-sse', userId: 'u1', q: '大创', now });
    assert.equal(activities.total, 1);
    assert.equal(activities.items[0].state, 'upcoming');
    assert.equal(activities.items[0].timeLabel, '距开始 7 天');
    const series = listSeries(db, { organizationId: 'org-sse', userId: 'u1', now });
    assert.equal(series.total, 1);
    assert.equal(series.items[0].editions.length, 2);
    assert.equal(series.items[0].editions[0].editionYear, 2027);
    assert.deepEqual(series.items[0].editions[1].awards, { national: 1, provincial: 2, school: 3, summary: '往届表现良好' });
    assert.equal(listActivities(db, { organizationId: 'other-org', userId: 'u1', now }).total, 0);
  } finally { db.close(); }
});

test('favorites, two-level comments and start reminders persist', async () => {
  const db = fixture();
  try {
    message(db, 'm1', 'activity');
    const processor = createActivityProcessor({ db, extract: async () => parsed() });
    processor.enqueue('m1');
    await processor.settled();
    const activity = listActivities(db, { organizationId: 'org-sse', userId: 'u1', now: new Date('2026-11-03') }).items[0];
    setFavorite(db, { organizationId: 'org-sse', userId: 'u1', targetType: 'activity', targetId: activity.id, favorite: true });
    setFavorite(db, { organizationId: 'org-sse', userId: 'u1', targetType: 'series', targetId: activity.seriesId, favorite: true });
    assert.equal(listFavorites(db, 'org-sse', 'u1').total, 2);
    const parent = addComment(db, { organizationId: 'org-sse', userId: 'u1', targetType: 'activity', targetId: activity.id, content: '需要组队吗？' });
    const reply = addComment(db, { organizationId: 'org-sse', userId: 'u2', targetType: 'activity', targetId: activity.id, parentId: parent.id, content: '建议三人组队。' });
    assert.equal(listComments(db, 'org-sse', 'activity', activity.id).length, 2);
    assert.equal(reply.user.avatarUrl, 'https://example.org/senior.jpg');
    const replyNotification = db.prepare("SELECT user_id,type,metadata FROM notifications WHERE type='activity_comment_reply'").get() as { user_id: string; type: string; metadata: string };
    assert.equal(replyNotification.user_id, 'u1');
    assert.equal(JSON.parse(replyNotification.metadata).path, `/flows/activities/${activity.id}`);
    addComment(db, { organizationId: 'org-sse', userId: 'u1', targetType: 'activity', targetId: activity.id, parentId: parent.id, content: '补充自己的问题。' });
    assert.equal(db.prepare("SELECT COUNT(*) FROM notifications WHERE type='activity_comment_reply'").pluck().get(), 1);
    assert.throws(() => addComment(db, { organizationId: 'org-sse', userId: 'u1', targetType: 'activity', targetId: activity.id, parentId: 'missing', content: 'x' }), /不存在/);
    assert.equal(listActivities(db, { organizationId: 'org-sse', userId: 'u1', now: new Date('2026-11-03') }).items[0].heat, 1);
    assert.deepEqual(setReminder(db, 'org-sse', 'u1', activity.id, true), { subscribed: true });
    assert.equal(runDueActivityReminders(db, new Date('2026-11-04')), 0);
    assert.equal(runDueActivityReminders(db, new Date('2026-11-11')), 1);
    assert.equal(runDueActivityReminders(db, new Date('2026-11-12')), 0);
    assert.equal(db.prepare('SELECT COUNT(*) FROM notifications').pluck().get(), 2);
    setFavorite(db, { organizationId: 'org-sse', userId: 'u1', targetType: 'activity', targetId: activity.id, favorite: false });
    assert.equal(listFavorites(db, 'org-sse', 'u1').total, 1);
  } finally { db.close(); }
});

test('non-activity messages and parser failures are retained for retry', async () => {
  const db = fixture();
  try {
    message(db, 'chat', 'hello');
    message(db, 'bad', 'broken');
    const processor = createActivityProcessor({ db, extract: async (text) => {
      if (text === 'broken') throw new Error('model unavailable');
      return parsed({ isActivity: false, title: '', seriesName: '' });
    } });
    processor.enqueue('chat');
    processor.enqueue('bad');
    await processor.settled();
    assert.equal(db.prepare("SELECT status FROM activity_processing WHERE message_id='chat'").pluck().get(), 'ignored');
    assert.equal(db.prepare("SELECT status FROM activity_processing WHERE message_id='bad'").pluck().get(), 'failed');
    assert.equal(db.prepare('SELECT COUNT(*) FROM activities').pluck().get(), 0);
    assert.equal(processor.retry('bad'), true);
    await processor.settled();
    assert.equal(processor.retry('missing'), false);
  } finally { db.close(); }
});

test('one robot message creates independent activities without duplicates on retry', async () => {
  const db = fixture();
  try {
    message(db, 'multi', 'two notices');
    const processor = createActivityProcessor({ db, extract: async () => [
      parsed({ title: 'AI 讲座', seriesName: 'AI 讲座', startsAt: '2026-11-08T10:00:00.000Z', endsAt: null }),
      parsed({ title: '蓝桥杯报名', seriesName: '蓝桥杯', aliases: [], startsAt: '2026-11-01T00:00:00.000Z' }),
    ] });
    processor.enqueue('multi');
    await processor.settled();
    assert.equal(db.prepare('SELECT COUNT(*) FROM activities').pluck().get(), 2);
    assert.equal(db.prepare("SELECT COUNT(*) FROM activities WHERE source_message_id='multi'").pluck().get(), 1);
    assert.equal(processor.retry('multi'), true);
    await processor.settled();
    assert.equal(db.prepare('SELECT COUNT(*) FROM activities').pluck().get(), 2);
    const result = listActivities(db, { organizationId: 'org-sse', userId: 'u1', now: new Date('2026-11-03T00:00:00.000Z') });
    assert.deepEqual(result.items.map((item) => item.title).sort(), ['AI 讲座', '蓝桥杯报名']);
  } finally { db.close(); }
});
