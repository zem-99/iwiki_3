import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-agent-party-'));
const { initPartySchema } = await import('../party/schema.js');
const { getAgentPartyCohortStats, getAgentPartyProgress, getAgentPartyRecords } = await import('./party-queries.js');

function fixture() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec('CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL)');
  initPartySchema(db);
  const now = new Date().toISOString();
  const users = ['member-a', 'member-b', 'secretary-a', 'secretary-b', 'teacher'];
  for (const id of users) db.prepare('INSERT INTO users(id,name) VALUES (?,?)').run(id, id);
  db.prepare("INSERT INTO party_classes(id,grade,name,createdAt,updatedAt) VALUES ('class-a','2024','一班',?,?)").run(now, now);
  db.prepare("INSERT INTO party_classes(id,grade,name,createdAt,updatedAt) VALUES ('class-b','2025','二班',?,?)").run(now, now);
  const member = db.prepare(`INSERT INTO party_members(id,userId,classId,memberType,politicalStatus,startedAt,createdAt,updatedAt)
    VALUES (?,?,?,?,?,?,?,?)`);
  member.run('ma', 'member-a', 'class-a', 'member', '入党积极分子', now, now, now);
  member.run('mb', 'member-b', 'class-b', 'member', '入党积极分子', now, now, now);
  member.run('sa', 'secretary-a', 'class-a', 'secretary', '共青团员', now, now, now);
  member.run('sb', 'secretary-b', 'class-b', 'secretary', '共青团员', now, now, now);
  db.prepare('INSERT INTO party_teachers(userId,grantedBy,createdAt) VALUES (?,?,?)').run('teacher', 'teacher', now);
  const record = db.prepare(`INSERT INTO party_records(id,userId,classId,recordType,occurredAt,title,content,hours,status,submittedBy,createdAt,updatedAt,reviewNote)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  record.run('ra1', 'member-a', 'class-a', 'study', now, '理论学习', '', 8, 'approved', 'member-a', now, now, '');
  record.run('ra2', 'member-a', 'class-a', 'volunteer', now, '志愿服务', '', 6, 'approved', 'member-a', now, now, '');
  record.run('ra3', 'member-a', 'class-a', 'volunteer', now, '待审活动', '', 4, 'pending', 'member-a', now, now, '尚未审核');
  record.run('rb1', 'member-b', 'class-b', 'study', now, '理论学习', '', 10, 'approved', 'member-b', now, now, '');
  record.run('rb2', 'member-b', 'class-b', 'volunteer', now, '志愿服务', '', 10, 'approved', 'member-b', now, now, '');
  return db;
}

test('party agent limits records to self, own class, or teacher', () => {
  const db = fixture();
  try {
    assert.equal(getAgentPartyRecords('member-a', { targetUserId: 'member-a' }, db).total, 3);
    assert.equal(getAgentPartyRecords('secretary-a', { targetUserId: 'member-a' }, db).total, 3);
    assert.equal(getAgentPartyRecords('teacher', { targetUserId: 'member-b' }, db).total, 2);
    assert.throws(() => getAgentPartyRecords('member-a', { targetUserId: 'member-b' }, db), /权限范围/);
    assert.throws(() => getAgentPartyRecords('secretary-a', { targetUserId: 'member-b' }, db), /权限范围/);
    assert.throws(() => getAgentPartyRecords('secretary-b', { targetUserId: 'member-a' }, db), /权限范围/);
  } finally { db.close(); }
});

test('party progress counts only approved hours and reports pending separately', () => {
  const db = fixture();
  try {
    const progress = getAgentPartyProgress('member-a', 'member-a', db);
    assert.equal(progress.studyHours, 8);
    assert.equal(progress.volunteerHours, 6);
    assert.equal(progress.studyGap, 2);
    assert.equal(progress.volunteerGap, 4);
    assert.equal(progress.pendingCount, 1);
    assert.match(progress.qualificationNotice, /不等于/);
  } finally { db.close(); }
});

test('cohort stats enforce class scope and preserve shortfall categories', () => {
  const db = fixture();
  try {
    const secretary = getAgentPartyCohortStats('secretary-a', {}, db);
    assert.equal(secretary.summary.total, 1);
    assert.equal(secretary.summary.qualified, 0);
    assert.equal(secretary.summary.both, 1);
    assert.equal(secretary.items[0]!.userId, 'member-a');
    assert.throws(() => getAgentPartyCohortStats('secretary-a', { classId: 'class-b' }, db), /自己班级/);
    assert.throws(() => getAgentPartyCohortStats('member-a', {}, db), /只有团支书或指导老师/);

    const teacher = getAgentPartyCohortStats('teacher', {}, db);
    assert.equal(teacher.summary.total, 2);
    assert.equal(teacher.summary.qualified, 1);
    assert.equal(teacher.summary.both, 1);
    assert.equal(teacher.breakdown.length, 2);
  } finally { db.close(); }
});
