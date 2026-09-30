/**
 * 全站权限重置的集成测试（真实 sqlite，`npx tsx --test src/services/permissions-reset.test.ts`）。
 *
 * 复现权限混乱场景 → resetAllPagePermissions → 按空间类型归位断言。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-reset-test-'));

const { initSchema, db } = await import('../db/init.js');
initSchema();

const { resetAllPagePermissions } = await import('./permission-reset.js');
const { getAccessiblePages } = await import('./ai-rag.js');
const { mapPage } = await import('./permission.js');

// 用户
const OWNER = 'reset_owner';
const GUEST = 'reset_guest';
const MEMBER = 'reset_member';
const insUser = db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)');
insUser.run(OWNER, '空间主人', '编辑者');
insUser.run(GUEST, '无关访客', '编辑者');
insUser.run(MEMBER, '组成员', '编辑者');
db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-default', '默认');
db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team_class', '某用户组');
db.prepare(
  'INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)'
).run('team_class', MEMBER, 'member', '2026-09-30');
db.prepare(
  'INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)'
).run('team_class', OWNER, 'owner', '2026-09-30');

// 空间：个人 / 团队 / 公开
const insSpace = db.prepare(
  `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
   VALUES (?, ?, ?, '', ?, '2026-09-30', ?, ?)`
);
insSpace.run(`space-personal-${OWNER}`, 'team-default', '个人空间', 'private', OWNER, 1);
insSpace.run('s_team', 'team_class', '团队空间', 'team', OWNER, 0);
insSpace.run('s_public', 'team-default', '公开空间', 'public', OWNER, 0);

const insPage = db.prepare(
  `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, published, page_type, collab_mode)
   VALUES (?, ?, NULL, ?, '正文', ?, ?, 0, '2026-09-30', 1, 'doc', 'normal')`
);

// 混乱场景：个人空间里被设成 public 的笔记（泄漏源）；团队空间里的 private；公开空间里的 private
insPage.run('p_personal_public', `space-personal-${OWNER}`, '个人空间被公开的笔记', 'public', OWNER);
insPage.run('p_personal_private', `space-personal-${OWNER}`, '个人空间私密笔记', 'private', OWNER);
insPage.run('p_team_private', 's_team', '团队空间里的私密文档', 'private', OWNER);
insPage.run('p_public_private', 's_public', '公开空间里的私密文档', 'private', OWNER);

// 白名单污染：访客被加进个人空间 public 笔记 + 团队空间私密文档
const insAllow = db.prepare('INSERT INTO page_allowed_users (page_id, user_id) VALUES (?, ?)');
insAllow.run('p_personal_public', GUEST);
insAllow.run('p_team_private', GUEST);
// 协作者：个人空间私密文档的协同编辑者（重置后应保留可见）
insAllow.run('p_personal_private', MEMBER);
db.prepare('INSERT INTO page_editors (page_id, user_id) VALUES (?, ?)').run('p_personal_private', MEMBER);
// 页面级组授权（应被清空）
const teamsInsert = db.prepare('INSERT INTO page_allowed_teams (page_id, team_id) VALUES (?, ?)');
const teamsResult = teamsInsert.run('p_personal_public', 'team_class');
assert.equal(teamsResult.changes, 1);

test('重置前：访客能看到被公开的个人笔记（泄漏场景）', () => {
  const ids = getAccessiblePages(GUEST).map((p) => p.id);
  assert.ok(ids.includes('p_personal_public'));
});

test('重置：按空间类型归位 + 白名单收敛 + 组授权清空', () => {
  const stats = resetAllPagePermissions();
  assert.ok(stats.personal >= 2);
  assert.ok(stats.team >= 1);
  assert.ok(stats.publicSpace >= 1);
  assert.equal(stats.teamGrantsCleared, 1);

  const vis = (id: string) =>
    (db.prepare('SELECT visibility FROM pages WHERE id = ?').get(id) as { visibility: string }).visibility;
  // 个人空间全部 private
  assert.equal(vis('p_personal_public'), 'private');
  assert.equal(vis('p_personal_private'), 'private');
  // 团队空间全部 team
  assert.equal(vis('p_team_private'), 'public');
  assert.equal(vis('p_public_private'), 'public');

  // 白名单：private 文档收敛为 [创建者 + 协作者]
  const allowed = (id: string) =>
    (db.prepare('SELECT user_id FROM page_allowed_users WHERE page_id = ?').all(id) as { user_id: string }[]).map(
      (r) => r.user_id
    );
  assert.deepEqual(allowed('p_personal_public'), [OWNER]); // 无协作者，仅创建者
  assert.deepEqual(allowed('p_personal_private').sort(), [MEMBER, OWNER].sort()); // 协作者保留
  assert.deepEqual(allowed('p_team_private'), []);
  // 组授权清空
  assert.equal(
    (db.prepare('SELECT COUNT(*) c FROM page_allowed_teams').get() as { c: number }).c,
    0
  );
});

test('重置后：访客看不到个人空间笔记，成员看不到团队空间外的 private', () => {
  const guestIds = getAccessiblePages(GUEST).map((p) => p.id);
  assert.ok(!guestIds.includes('p_personal_public'));
  assert.ok(!guestIds.includes('p_team_private'));

  // 组成员：团队空间文档可见
  const memberIds = getAccessiblePages(MEMBER).map((p) => p.id);
  assert.ok(memberIds.includes('p_team_private'));
  assert.ok(!memberIds.includes('p_personal_public'));
});

test('重置后：private 文档的可见性与单页判权一致（协作者保留）', () => {
  // p_personal_private 的白名单 = [创建者 + 协作者 MEMBER]
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get('p_personal_private') as Parameters<
    typeof mapPage
  >[0];
  const page = mapPage(row);
  assert.deepEqual(
    page.allowedUserIds.sort(),
    [OWNER, MEMBER].sort()
  );
});
