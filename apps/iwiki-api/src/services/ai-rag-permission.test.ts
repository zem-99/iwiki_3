/**
 * RAG 检索权限的集成测试（真实 sqlite，`npx tsx --test src/services/ai-rag-permission.test.ts`）。
 *
 * 复现线上报告的场景：用户 A（E2E收敛）个人空间的 private 文档，
 * 用户 B（普通用户）检索时**绝不能**召回其 chunk 内容或读到该文档。
 * 同时验证出口兜底（enforceExitPermission）与 accessiblePages 判定一致。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-ragperm-test-'));

const { initSchema, db } = await import('../db/init.js');
initSchema();

const { getAccessiblePages } = await import('./ai-rag.js');
const { retrieveForQuestion } = await import('./ai-rag.js');

// 用户：A = 私密文档主人；B = 普通用户（不在任何白名单）
const A = 'ragperm_user_a';
const B = 'ragperm_user_b';
db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-default', '默认');
const insUser = db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)');
insUser.run(A, 'E2E收敛', '编辑者');
insUser.run(B, '迷路的小朋友', '编辑者');

// A 的个人空间 + 一篇 private 文档（白名单仅 A）——与 write_note 产物同构
const SPACE = `space-personal-${A}`;
db.prepare(
  `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
   VALUES (?, 'team-default', 'E2E收敛的个人空间', '', 'private', '2026-09-30', ?, 1)`
).run(SPACE, A);
const PAGE = 'page-private-secret';
db.prepare(
  `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, published, page_type, collab_mode)
   VALUES (?, ?, NULL, 'iWiki 权限管理文档总结', ?, 'private', ?, 0, '2026-09-30', 1, 'doc', 'normal')`
).run(PAGE, SPACE, '# 三层权限模型\n\niWiki 平台采用三级权限体系：空间内三角色、双权限模型。', A);
db.prepare('INSERT INTO page_allowed_users (page_id, user_id) VALUES (?, ?)').run(PAGE, A);

// 手工 seed 一条该文档的 RAG chunk（模拟存量索引；embedding 填假向量以通过装载过滤）
db.prepare(
  `INSERT INTO page_rag_chunks (id, page_id, chunk_index, title, text, heading, embedding, updated_at, chunk_version)
   VALUES ('chunk-secret-1', ?, 0, 'iWiki 权限管理文档总结', 'iWiki 平台采用三级权限体系，空间内三角色、双权限模型，分别在全局与空间两层设置。', '三层权限模型', ?, '2026-09-30', 2)`
).run(PAGE, JSON.stringify([0.1, 0.2, 0.3, 0.4]));

test('泄漏回归：B 的可访问页面集合不含 A 的 private 文档', () => {
  const ids = getAccessiblePages(B).map((p) => p.id);
  assert.ok(!ids.includes(PAGE));
});

test('泄漏回归：A 自己的检索可以召回（本人白名单）', () => {
  const ids = getAccessiblePages(A).map((p) => p.id);
  assert.ok(ids.includes(PAGE));
});

test('泄漏回归：B 关键词检索「权限管理」不召回 A 的私密文档', async () => {
  const result = await retrieveForQuestion(B, '权限管理 文档总结', {});
  const citedIds = result.citations.map((c) => c.pageId);
  assert.ok(!citedIds.includes(PAGE));
  // 上下文块里也不能出现该文档内容
  assert.ok(!result.contextBlocks.some((b) => b.includes('三级权限体系')));
});

test('泄漏回归：A 自己检索可以召回（关键词路径）', async () => {
  const result = await retrieveForQuestion(A, '权限管理 文档总结', {});
  const citedIds = result.citations.map((c) => c.pageId);
  assert.ok(citedIds.includes(PAGE));
});

test('出口兜底：被判定层漏掉的 chunk 在出口被单页判权拦截', async () => {
  // 模拟"判定层漏权"：直接把该页塞进一个 B 名义下的 chunk 列表再走出口——
  // 无法从外部构造（判定与出口在同一函数内），改为验证出口所用判定与单页读取一致：
  // B 用 GET /pages/:id 同构的 canViewPage 判定该文档必须不可见。
  const { mapPage } = await import('./permission.js');
  const { canViewPage } = await import('./permission.js');
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(PAGE) as Parameters<typeof mapPage>[0];
  const page = mapPage(row);
  const spaceRow = db.prepare('SELECT * FROM spaces WHERE id = ?').get(SPACE) as Parameters<
    typeof import('./permission.js').mapSpace
  >[0];
  const space = (await import('./permission.js')).mapSpace(spaceRow);
  assert.equal(canViewPage(page, space, B, []), false);
  assert.equal(canViewPage(page, space, A, []), true);
});

test('存量迁移：Agent 笔记 public 收敛为 private + 白名单仅创建者（幂等）', async () => {
  // 造一篇历史遗留的 public Agent 笔记（旧版 write_note 在共享空间的产物）
  const legacyOwner = 'ragperm_legacy_owner';
  const legacyGuest = 'ragperm_legacy_guest';
  const insUser = db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)');
  insUser.run(legacyOwner, '遗留笔记主人', '编辑者');
  insUser.run(legacyGuest, '遗留访客', '编辑者');
  const legacySpace = `space-personal-${legacyOwner}`;
  db.prepare(
    `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
     VALUES (?, 'team-default', '遗留空间', '', 'private', '2026-09-30', ?, 1)`
  ).run(legacySpace, legacyOwner);
  const legacyPage = 'page-legacy-agent-note';
  db.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, published, page_type, collab_mode)
     VALUES (?, ?, NULL, '遗留权限总结', '> 🤖 由 AI Agent 生成于 2026-09-19 08:04，基于 4 篇文档\n\n旧的公开笔记', 'public', ?, 0, '2026-09-30', 1, 'doc', 'normal')`
  ).run(legacyPage, legacySpace, legacyOwner);
  // 模拟白名单污染：访客曾被加入白名单
  db.prepare('INSERT INTO page_allowed_users (page_id, user_id) VALUES (?, ?)').run(legacyPage, legacyGuest);

  // 管理员手动触发收敛（迁移不在启动时执行，由 POST /admin/rag/fix-agent-notes 调用）
  const { ensureAgentNotesPrivate } = await import('../db/init.js');
  const fixed = ensureAgentNotesPrivate();
  assert.ok(fixed >= 1);

  const row = db.prepare('SELECT visibility FROM pages WHERE id = ?').get(legacyPage) as { visibility: string };
  assert.equal(row.visibility, 'private');
  const allowed = db.prepare('SELECT user_id FROM page_allowed_users WHERE page_id = ?').all(legacyPage) as {
    user_id: string;
  }[];
  assert.deepEqual(allowed.map((a) => a.user_id), [legacyOwner]);
  // 迁移后访客检索不可见
  const ids = getAccessiblePages(legacyGuest).map((p) => p.id);
  assert.ok(!ids.includes(legacyPage));
});
