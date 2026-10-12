/**
 * 文件树投影 + 空间导出集成测试（真实 sqlite + 临时投影目录）。
 * `npx tsx --test src/services/projection/tree-projector.test.ts`
 *
 * M3 验收：任意空间导出的目录树可直接作为 Obsidian folder 打开；
 * 投影与 DB 一致（事件驱动 + 对账收敛）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-proj-test-'));
process.env.IWIKI_DATA_DIR = DATA_DIR;
const UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'iwiki-proj-upload-'));
process.env.IWIKI_UPLOAD_DIR = UPLOAD_DIR;

const { initSchema, db } = await import('../../db/init.js');
initSchema();
const AdmZip = (await import('adm-zip')).default;
const { projectPage, removePageProjection, rebuildAllProjections, sweepProjections, projectionRoot } = await import(
  './tree-projector.js'
);
const { buildSpaceExport } = await import('./export.js');

/* ---------------------------- 夹具 ---------------------------- */

db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-proj', '投影测试');
const insUser = db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)');
insUser.run('u-owner', '阿投', '编辑者');
insUser.run('u-other', '小影', '编辑者');
db.prepare(
  `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
   VALUES (?, 'team-proj', ?, '', 'public', '2026-10-12', 'u-owner', 0)`
).run('sp-ds', '数据结构');

const insPage = db.prepare(
  `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, editor_mode, published, collab_mode, page_type, page_config, latest_rev_no)
   VALUES (?, ?, ?, ?, ?, 'public', 'u-owner', 0, ?, 'markdown', 1, 'normal', ?, ?, ?)`
);
insPage.run('p-dp', 'sp-ds', null, '动态规划', '# 动态规划\n\n见 [[背包问题]]。', '2026-10-05', 'md', '{}', 3);
insPage.run('p-knapsack', 'sp-ds', null, '背包问题', '0-1 背包。', '2026-10-06', 'md', '{}', 7);
insPage.run(
  'p-sub',
  'sp-ds',
  'p-dp',
  '例题',
  '父目录化验证。',
  '2026-10-07',
  'md',
  '{}',
  1
);
// 结构化页（表格）
insPage.run(
  'p-table',
  'sp-ds',
  null,
  '成绩表',
  '表格说明。',
  '2026-10-08',
  'table',
  JSON.stringify({ columns: ['姓名', '分数'], rows: [['阿投', '98']] }),
  2
);

/* ---------------------------- 投影 ---------------------------- */

test('单页投影：FM 头 + 正文 + wikilink 原样', () => {
  assert.equal(projectPage('p-dp'), true);
  const file = join(projectionRoot(), 'sp-ds', '动态规划.md');
  assert.ok(existsSync(file));
  const text = readFileSync(file, 'utf8');
  assert.match(text, /^---\n/);
  assert.match(text, /iwiki-id: p-dp/);
  assert.match(text, /iwiki-space: 数据结构/);
  assert.match(text, /iwiki-rev: 3/);
  assert.match(text, /type: md/);
  assert.match(text, /\[\[背包问题\]\]/);
  const row = db.prepare('SELECT rel_path, rev_key FROM projection_manifest WHERE page_id = ?').get('p-dp');
  assert.equal((row as { rel_path: string }).rel_path, '动态规划.md');
});

test('内容未变 → 幂等（rev_key 不变不重写）', () => {
  const before = db.prepare('SELECT rev_key FROM projection_manifest WHERE page_id = ?').get('p-dp');
  projectPage('p-dp');
  const after = db.prepare('SELECT rev_key FROM projection_manifest WHERE page_id = ?').get('p-dp');
  assert.equal((after as { rev_key: string }).rev_key, (before as { rev_key: string }).rev_key);
});

test('内容变更 → 重写 + rev_key 变化', () => {
  db.prepare('UPDATE pages SET content = ?, updated_at = ?, latest_rev_no = ? WHERE id = ?').run(
    '# 动态规划 v2',
    '2026-10-09',
    4,
    'p-dp'
  );
  projectPage('p-dp');
  const text = readFileSync(join(projectionRoot(), 'sp-ds', '动态规划.md'), 'utf8');
  assert.match(text, /动态规划 v2/);
  assert.match(text, /iwiki-rev: 4/);
});

test('改名 → 旧文件移除、新文件就位', () => {
  db.prepare('UPDATE pages SET title = ?, updated_at = ? WHERE id = ?').run('动态规划（改）', '2026-10-10', 'p-dp');
  projectPage('p-dp');
  assert.ok(!existsSync(join(projectionRoot(), 'sp-ds', '动态规划.md')));
  assert.ok(existsSync(join(projectionRoot(), 'sp-ds', '动态规划（改）.md')));
});

test('父标题链目录化：子页进父目录', () => {
  projectPage('p-sub');
  assert.ok(existsSync(join(projectionRoot(), 'sp-ds', '动态规划（改）', '例题.md')));
});

test('同名冲突 → page-id 短后缀', () => {
  insPage.run('p-dup', 'sp-ds', null, '例题', '同名另一篇。', '2026-10-11', 'md', '{}', 1);
  projectPage('p-dup');
  const row = db.prepare('SELECT rel_path FROM projection_manifest WHERE page_id = ?').get('p-dup') as {
    rel_path: string;
  };
  assert.match(row.rel_path, /^例题\./);
  assert.ok(existsSync(join(projectionRoot(), 'sp-ds', row.rel_path)));
});

test('结构化页 → 围栏配置块（规范 §4）', () => {
  projectPage('p-table');
  const text = readFileSync(join(projectionRoot(), 'sp-ds', '成绩表.md'), 'utf8');
  assert.match(text, /type: table/);
  assert.match(text, /```iwiki:table/);
  assert.match(text, /"columns"/);
});

test('软删 → 投影与清单移除', () => {
  db.prepare('UPDATE pages SET deleted_at = ? WHERE id = ?').run('2026-10-12T00:00:00Z', 'p-dup');
  projectPage('p-dup');
  const row = db.prepare('SELECT COUNT(*) AS c FROM projection_manifest WHERE page_id = ?').get('p-dup') as { c: number };
  assert.equal(row.c, 0);
});

test('对账 sweep：漏投页自动补投', () => {
  insPage.run('p-late', 'sp-ds', null, '漏投页', '没经过事件直接进库。', '2026-10-12', 'md', '{}', 1);
  const result = sweepProjections();
  assert.ok(result.projected >= 1);
  assert.ok(existsSync(join(projectionRoot(), 'sp-ds', '漏投页.md')));
});

test('全量重建幂等', () => {
  const n = rebuildAllProjections();
  assert.ok(n >= 5);
  assert.ok(existsSync(join(projectionRoot(), 'sp-ds', '背包问题.md')));
});

/* ---------------------------- 导出 ---------------------------- */

test('导出：权限过滤 + assets 收集 + zip 结构', () => {
  // 私有页（白名单仅 u-owner）+ 引用上传文件的公开页
  writeFileSync(join(UPLOAD_DIR, 'pic-a.png'), Buffer.from('fake-png-bytes'));
  db.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, editor_mode, published, collab_mode, page_type, latest_rev_no)
     VALUES ('p-priv', 'sp-ds', NULL, '私笔记', '私密内容', 'private', 'u-owner', 0, '2026-10-12', 'markdown', 1, 'normal', 'md', 1)`
  ).run();
  db.prepare('INSERT INTO page_allowed_users (page_id, user_id) VALUES (?, ?)').run('p-priv', 'u-owner');
  db.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, editor_mode, published, collab_mode, page_type, latest_rev_no)
     VALUES ('p-img', 'sp-ds', NULL, '带图笔记', '![图](/api/uploads/files/pic-a.png)', 'public', 'u-owner', 0, '2026-10-12', 'markdown', 1, 'normal', 'md', 1)`
  ).run();

  // 所有者：含私有页 + assets
  const forOwner = buildSpaceExport('sp-ds', 'u-owner');
  assert.equal(forOwner.ok, true);
  if (forOwner.ok) {
    assert.ok(forOwner.pageCount >= 6);
    assert.ok(forOwner.assetCount >= 1);
    const zip = new AdmZip(forOwner.buffer);
    const entries = zip.getEntries().map((e: { entryName: string }) => e.entryName);
    assert.ok(entries.some((n: string) => n === '数据结构/带图笔记.md'));
    assert.ok(entries.some((n: string) => n === '数据结构/私笔记.md'));
    assert.ok(entries.some((n: string) => n === '数据结构/assets/pic-a.png'));
    assert.ok(entries.some((n: string) => n.includes('例题')));
    // 导出内容是完整 FM 文档
    const dp = zip.getEntry('数据结构/背包问题.md');
    assert.match(zip.readAsText(dp!), /iwiki-id: p-knapsack/);
  }

  // 他人：私有页被过滤
  const forOther = buildSpaceExport('sp-ds', 'u-other');
  assert.equal(forOther.ok, true);
  if (forOther.ok) {
    const zip2 = new AdmZip(forOther.buffer);
    const entries2 = zip2.getEntries().map((e: { entryName: string }) => e.entryName);
    assert.ok(!entries2.some((n: string) => n.includes('私笔记')));
    assert.ok(entries2.some((n: string) => n === '数据结构/背包问题.md'));
  }
});

test('导出权限边界：无权空间直接拒绝', () => {
  db.prepare(
    `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
     VALUES ('sp-priv', 'team-proj', '私密空间', '', 'private', '2026-10-12', 'u-owner', 0)`
  ).run();
  const denied = buildSpaceExport('sp-priv', 'u-other');
  assert.equal(denied.ok, false);
});
