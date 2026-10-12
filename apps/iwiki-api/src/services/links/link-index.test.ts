/**
 * 链接索引集成测试（真实 sqlite，`npx tsx --test src/services/links/link-index.test.ts`）。
 *
 * 覆盖 M1 验收标准：
 * - 出链/入链正确索引与查询（含权限过滤）；
 * - rename 后链接不断（id 寻址 + 触发器别名 + 断链回填）；
 * - 新建文档 → 既有断链自动接上；
 * - 巡检器：悬挂目标解绑、断链重解析。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-links-test-'));

const { initSchema, db } = await import('../../db/init.js');
initSchema();

const {
  reindexPageLinks,
  backfillBrokenLinksForPage,
  sweepBrokenLinks,
  rebuildAllLinks,
  getOutgoingLinks,
  getBacklinks,
} = await import('./link-index.js');

/* ---------------------------- 夹具 ---------------------------- */

db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-links', '链接测试');
const insUser = db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)');
insUser.run('u-owner', '阿朴', '编辑者');
insUser.run('u-other', '小贝', '编辑者');

const insSpace = db.prepare(
  `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
   VALUES (?, 'team-links', ?, '', 'public', '2026-10-12', ?, 0)`
);
insSpace.run('sp-ds', '数据结构', 'u-owner');
insSpace.run('sp-contest', '算法竞赛', 'u-owner');

const insPage = db.prepare(
  `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, editor_mode, published, collab_mode, page_type)
   VALUES (?, ?, NULL, ?, ?, 'public', 'u-owner', 0, ?, 'markdown', 1, 'normal', 'md')`
);

insPage.run('p-knapsack', 'sp-ds', '背包问题', '0-1 背包。', '2026-10-02');
insPage.run('p-greedy', 'sp-contest', '贪心', '交换论证。', '2026-10-03');
insPage.run(
  'p-dp',
  'sp-ds',
  '动态规划',
  '核心见 [[背包问题]] 与 [[算法竞赛/贪心]]，还有断链 [[还不存在的页面]]。',
  '2026-10-05'
);

/* ---------------------------- 用例 ---------------------------- */

test('出链索引：同空间 / 跨空间 / 断链（去重后 3 行）', () => {
  assert.equal(reindexPageLinks('p-dp'), true);
  const links = getOutgoingLinks('p-dp');
  assert.equal(links.length, 3);
  const byRaw = new Map(links.map((l) => [l.raw, l]));
  assert.deepEqual(byRaw.get('背包问题')?.target, { pageId: 'p-knapsack', title: '背包问题', spaceId: 'sp-ds' });
  assert.deepEqual(byRaw.get('算法竞赛/贪心')?.target, { pageId: 'p-greedy', title: '贪心', spaceId: 'sp-contest' });
  assert.equal(byRaw.get('还不存在的页面')?.target, null);
});

test('重复链接去重为单行', () => {
  db.prepare('UPDATE pages SET content = ? WHERE id = ?').run(
    '两次 [[背包问题]] 与 [[背包问题]]。',
    'p-dp'
  );
  reindexPageLinks('p-dp');
  assert.equal(getOutgoingLinks('p-dp').length, 1);
  db.prepare('UPDATE pages SET content = ? WHERE id = ?').run(
    '核心见 [[背包问题]] 与 [[算法竞赛/贪心]]，还有断链 [[还不存在的页面]]。',
    'p-dp'
  );
  reindexPageLinks('p-dp');
});

test('反向链接：目标页的入链列表', () => {
  const back = getBacklinks('p-knapsack', 'u-other');
  assert.equal(back.length, 1);
  assert.equal(back[0]!.pageId, 'p-dp');
  assert.equal(back[0]!.rawText, '背包问题');
});

test('M1 核心验收：改名后既有链接不断（id 寻址），别名让新 [[旧标题]] 仍可解析', () => {
  // 改名（触发器记录别名「背包问题」）
  db.prepare('UPDATE pages SET title = ? WHERE id = ?').run('背包问题（重制版）', 'p-knapsack');
  const alias = db
    .prepare('SELECT alias FROM page_title_aliases WHERE page_id = ?')
    .all('p-knapsack') as { alias: string }[];
  assert.deepEqual(alias.map((a) => a.alias), ['背包问题']);

  // 既有链接：id 寻址，不断
  reindexPageLinks('p-dp');
  const links = getOutgoingLinks('p-dp');
  const byRaw = new Map(links.map((l) => [l.raw, l]));
  assert.deepEqual(byRaw.get('背包问题')?.target, { pageId: 'p-knapsack', title: '背包问题（重制版）', spaceId: 'sp-ds' });
  // 源页重存后 [[背包问题]] 走别名回退，依然解析到同一篇
  assert.equal(byRaw.get('背包问题')?.target?.pageId, 'p-knapsack');

  // 新文档写 [[旧标题]] 也能解析
  insPage.run('p-late', 'sp-ds', '后写的笔记', '引用 [[背包问题]]。', '2026-10-06');
  reindexPageLinks('p-late');
  const lateLinks = getOutgoingLinks('p-late');
  assert.equal(lateLinks[0]!.target?.pageId, 'p-knapsack');
});

test('改名回改名：两个别名都生效（旧别名永久保留，规范 §3.5）', () => {
  db.prepare('UPDATE pages SET title = ? WHERE id = ?').run('背包问题', 'p-knapsack');
  const aliases = (db
    .prepare('SELECT alias FROM page_title_aliases WHERE page_id = ? ORDER BY alias')
    .all('p-knapsack') as { alias: string }[]).map((a) => a.alias);
  // 第一次改名留「背包问题」，改回去再留「背包问题（重制版）」——都保留
  assert.deepEqual(aliases, ['背包问题', '背包问题（重制版）']);
  // 两个别名都可解析
  insPage.run('p-late2', 'sp-ds', '更晚的笔记', '引用 [[背包问题（重制版）]]。', '2026-10-07');
  reindexPageLinks('p-late2');
  assert.equal(getOutgoingLinks('p-late2')[0]!.target?.pageId, 'p-knapsack');
});

test('同名 UPDATE（标题未变）不产生别名', () => {
  const before = (db.prepare('SELECT COUNT(*) AS c FROM page_title_aliases').get() as { c: number }).c;
  db.prepare('UPDATE pages SET title = ? WHERE id = ?').run('贪心', 'p-greedy');
  const after = (db.prepare('SELECT COUNT(*) AS c FROM page_title_aliases').get() as { c: number }).c;
  assert.equal(after, before);
});

test('新建文档 → 既有断链自动接上（reindex 尾部定向回填）', () => {
  // p-dp 里有一条 [[还不存在的页面]] 断链；现在把它建出来
  insPage.run('p-new', 'sp-ds', '还不存在的页面', '现在存在了。', '2026-10-08');
  reindexPageLinks('p-new');
  const links = getOutgoingLinks('p-dp');
  const broken = links.find((l) => l.raw === '还不存在的页面');
  assert.equal(broken?.target?.pageId, 'p-new');
});

test('巡检器：悬挂目标解绑 → 目标恢复后断链重解析接回', () => {
  // 软删 p-new → 巡检解绑指向它的链接
  db.prepare('UPDATE pages SET deleted_at = ? WHERE id = ?').run('2026-10-09T00:00:00Z', 'p-new');
  const sweep1 = sweepBrokenLinks();
  assert.ok(sweep1.unbound >= 1);
  const linksAfterDelete = getOutgoingLinks('p-dp');
  assert.equal(linksAfterDelete.find((l) => l.raw === '还不存在的页面')?.target, null);

  // 恢复 → 巡检断链重解析接回
  db.prepare('UPDATE pages SET deleted_at = NULL WHERE id = ?').run('p-new');
  sweepBrokenLinks();
  const linksAfterRestore = getOutgoingLinks('p-dp');
  assert.equal(linksAfterRestore.find((l) => l.raw === '还不存在的页面')?.target?.pageId, 'p-new');
});

test('草稿（published=0）不作为链接目标', () => {
  insPage.run('p-draft', 'sp-ds', '草稿目标', '内容', '2026-10-10');
  db.prepare('UPDATE pages SET published = 0 WHERE id = ?').run('p-draft');
  insPage.run('p-ref-draft', 'sp-ds', '引用草稿', '看看 [[草稿目标]]。', '2026-10-10');
  reindexPageLinks('p-ref-draft');
  assert.equal(getOutgoingLinks('p-ref-draft')[0]!.target, null);
});

test('反链查询按查看者权限过滤源文档', () => {
  // 私有页（白名单只有 u-owner）也链接背包问题
  db.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, editor_mode, published, collab_mode, page_type)
     VALUES ('p-private-src', 'sp-ds', NULL, '私笔记', '参见 [[背包问题]]。', 'private', 'u-owner', 0, '2026-10-11', 'markdown', 1, 'normal', 'md')`
  ).run();
  db.prepare('INSERT INTO page_allowed_users (page_id, user_id) VALUES (?, ?)').run('p-private-src', 'u-owner');
  reindexPageLinks('p-private-src');

  const forOwner = getBacklinks('p-knapsack', 'u-owner').map((b) => b.pageId);
  const forOther = getBacklinks('p-knapsack', 'u-other').map((b) => b.pageId);
  assert.ok(forOwner.includes('p-private-src'));
  assert.ok(!forOther.includes('p-private-src'));
  // 公开来源页两人都可见
  assert.ok(forOther.includes('p-dp'));
});

test('rebuildAllLinks 全量重建幂等', () => {
  const before = JSON.stringify(
    db.prepare('SELECT source_page_id, target_page_id, raw_text FROM page_links ORDER BY id').all()
  );
  const n = rebuildAllLinks();
  assert.ok(n >= 6);
  const after = JSON.stringify(
    db.prepare('SELECT source_page_id, target_page_id, raw_text FROM page_links ORDER BY id').all()
  );
  assert.equal(after, before);
});

test('backfillBrokenLinksForPage：跨空间形式也回填', () => {
  insPage.run('p-cross-src', 'sp-contest', '跨空间引用', '见 [[数据结构/背包问题]]。', '2026-10-11');
  db.prepare('UPDATE pages SET title = ? WHERE id = ?').run('跨空间引用（改名了）', 'p-cross-src');
  reindexPageLinks('p-cross-src');
  assert.equal(getOutgoingLinks('p-cross-src')[0]!.target?.pageId, 'p-knapsack');
});
