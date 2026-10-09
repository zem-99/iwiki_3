import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-c08-'));
process.env.IWIKI_DATA_DIR = dataDir;
const { db, initSchema } = await import('../../db/init.js');
const refs = await import('./knowledge-refs.js');
const now = '2026-10-04T00:00:00.000Z';
initSchema();
db.prepare('INSERT INTO users (id,name) VALUES (?,?),(?,?),(?,?)').run('admin-c08','Admin','owner-c08','Owner','viewer-c08','Viewer');
db.prepare('INSERT INTO research_space_admins (user_id,created_at) VALUES (?,?)').run('admin-c08', now);
db.prepare('INSERT INTO teams (id,name) VALUES (?,?)').run('team-c08','Team');
db.prepare('INSERT INTO spaces (id,team_id,name,visibility,updated_at) VALUES (?,?,?,?,?)').run('space-c08','team-c08','Public Space','public',now);
db.prepare(`INSERT INTO pages (id,space_id,title,content,visibility,editor_id,updated_at,page_type,page_config,editor_mode,collab_mode)
  VALUES (?,?,?,?,?,?,?,?,?,?,?),(?,?,?,?,?,?,?,?,?,?,?)`)
  .run('page-visible-c08','space-c08','Visible','', 'public','owner-c08',now,'universal','{}','block','normal', 'page-private-c08','space-c08','Private','', 'private','owner-c08',now,'universal','{}','block','normal');
db.prepare('INSERT INTO page_allowed_users (page_id,user_id) VALUES (?,?)').run('page-private-c08','viewer-c08');

after(() => { db.close(); rmSync(dataDir, { recursive: true, force: true }); });

test('document resolver reuses canViewPage, never leaks a forbidden target, and degrades deleted refs safely', () => {
  const visible = refs.createKnowledgeRef({ type: 'course', key: 'algorithms', label: 'Algorithms', targetKind: 'document', targetDocumentId: 'page-visible-c08' }, 'admin-c08');
  const target = refs.resolveKnowledgeRefTarget('course', 'algorithms', 'viewer-c08');
  assert.equal(target.clickable, true);
  assert.equal(target.target?.href, '/space/space-c08/page/page-visible-c08');
  assert.equal(visible.targetDocumentId, 'page-visible-c08');

  const hidden = refs.createKnowledgeRef({ type: 'technology', key: 'private-topic', label: 'Private topic', targetKind: 'document', targetDocumentId: 'page-private-c08' }, 'admin-c08');
  const forbidden = refs.resolveKnowledgeRefTarget('technology', 'private-topic', 'admin-c08');
  assert.deepEqual(forbidden, { type: 'technology', key: 'private-topic', label: 'Private topic', definition: '', clickable: false, target: null, reason: 'forbidden' });
  assert.equal(JSON.stringify(forbidden).includes(hidden.targetDocumentId!), false);

  db.prepare('UPDATE pages SET deleted_at=? WHERE id=?').run(now, 'page-visible-c08');
  const deleted = refs.resolveKnowledgeRefTarget('course', 'algorithms', 'viewer-c08');
  assert.equal(deleted.reason, 'deleted');
  assert.equal(deleted.target, null);
  db.prepare('UPDATE pages SET deleted_at=NULL WHERE id=?').run('page-visible-c08');
  db.prepare('DELETE FROM pages WHERE id=?').run('page-visible-c08');
  const missing = refs.resolveKnowledgeRefTarget('course', 'algorithms', 'viewer-c08');
  assert.equal(missing.reason, 'missing');
  assert.equal(missing.clickable, false);
  assert.equal(missing.target, null);
});

test('resolver handles unbound, disabled, safe internal route, and 100 item batch limit', () => {
  assert.equal(refs.resolveKnowledgeRefTarget('lab', 'unknown-lab', 'viewer-c08').reason, 'unbound');
  assert.deepEqual(refs.resolveKnowledgeRefTarget('lab', 'unknown-lab', 'viewer-c08', undefined, 'Lab name'), {
    type: 'lab', key: 'unknown-lab', label: 'Lab name', definition: '', clickable: false, target: null, reason: 'unbound',
  });
  refs.createKnowledgeRef({ type: 'other', key: 'disabled', label: 'Disabled', isEnabled: false }, 'admin-c08');
  assert.equal(refs.resolveKnowledgeRefTarget('other', 'disabled', 'viewer-c08').reason, 'disabled');
  refs.createKnowledgeRef({ type: 'research_direction', key: 'systems', label: 'Systems', targetKind: 'route', targetRoute: '/research/directions/direction-1' }, 'admin-c08');
  const route = refs.resolveKnowledgeRefTarget('research_direction', 'systems', 'viewer-c08');
  assert.equal(route.clickable, true);
  assert.deepEqual(route.target, { kind: 'route', href: '/research/directions/direction-1' });
  assert.throws(() => refs.createKnowledgeRef({ type: 'other', key: 'external-route', label: 'Bad', targetKind: 'route', targetRoute: 'https://evil.example' }, 'admin-c08'), /站内绝对路径/);
  const batch = refs.resolveKnowledgeRefBatch(Array.from({ length: 100 }, (_, i) => ({ type: 'other', key: `missing-${i}` })), 'viewer-c08');
  assert.equal(batch.length, 100);
  assert.throws(() => refs.resolveKnowledgeRefBatch(Array.from({ length: 101 }, () => ({ type: 'other', key: 'same' })), 'viewer-c08'), /最多解析 100/);
});

test('admin create/list/update disable validates types, targets, and expectedVersion', () => {
  assert.throws(() => refs.createKnowledgeRef({ type: 'invalid', key: 'k', label: 'x' }, 'admin-c08'), /有效的 KnowledgeRef 类型/);
  assert.throws(() => refs.createKnowledgeRef({ type: 'other', key: 'missing-page', label: 'x', targetKind: 'document', targetDocumentId: 'not-here' }, 'admin-c08'), /目标文档不存在/);
  assert.throws(() => refs.createKnowledgeRef({ type: 'other', key: 'forbidden', label: 'x' }, 'viewer-c08'), /管理员权限/);
  const item = refs.createKnowledgeRef({ type: 'technology', key: 'sqlite', label: 'SQLite', definition: 'Database', targetKind: null }, 'admin-c08');
  assert.equal(item.reason, 'unbound');
  assert.equal(refs.listKnowledgeRefs({ page: 1, pageSize: 20, limit: 20, offset: 0, type: 'technology' }, 'admin-c08').total, 2);
  const updated = refs.updateKnowledgeRef(item.id, { expectedVersion: 1, isEnabled: false }, 'admin-c08');
  assert.equal(updated.version, 2);
  assert.equal(updated.reason, 'disabled');
  assert.throws(() => refs.updateKnowledgeRef(item.id, { expectedVersion: 1, label: 'stale' }, 'admin-c08'), /已被其他操作更新/);
});
