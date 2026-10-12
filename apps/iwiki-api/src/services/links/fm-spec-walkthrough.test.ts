/**
 * FM 规范 v1 §10 反向工程走查（M0 冻结门槛）：
 * 用真实学生 vault 夹具（__fixtures__/sample-vault/）走「入库 → 索引 → 出入链 →
 * 断链接上」全流程，验证规范在真实形态笔记上的可执行性。
 * `npx tsx --test src/services/links/fm-spec-walkthrough.test.ts`
 *
 * 注意：frontmatter 剥离这里是测试脚手架（最小正则）；正式 FM 解析属于 M3 投影层。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-fm-walkthrough-'));

const { initSchema, db } = await import('../../db/init.js');
initSchema();
const { reindexPageLinks, getOutgoingLinks, getBacklinks } = await import('./link-index.js');

const VAULT = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__', 'sample-vault');

/** 读 vault：目录=空间名，.md 文件=文档（文件名=标题，头部 FM 块剥离） */
function loadVault(): { space: string; title: string; content: string }[] {
  const docs: { space: string; title: string; content: string }[] = [];
  for (const entry of readdirSync(VAULT)) {
    const dir = join(VAULT, entry);
    if (!statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.md')) continue;
      const raw = readFileSync(join(dir, f), 'utf8');
      const content = raw.replace(/^---\n[\s\S]*?\n---\n/, ''); // 测试脚手架：剥 FM
      docs.push({ space: entry, title: basename(f, '.md'), content });
    }
  }
  return docs;
}

/* ---------------------------- 走查 ---------------------------- */

// 1. vault 入库（模拟投影的反向：文件夹 → 空间/文档）
db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-walk', '走查');
db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').run('u-walk', '走查员', '编辑者');
const insSpace = db.prepare(
  `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
   VALUES (?, 'team-walk', ?, '', 'public', '2026-10-12', 'u-walk', 0)`
);
const insPage = db.prepare(
  `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, editor_mode, published, collab_mode, page_type)
   VALUES (?, ?, NULL, ?, ?, 'public', 'u-walk', 0, ?, 'markdown', 1, 'normal', 'md')`
);
const spaceIds = new Map<string, string>();
const pageIds = new Map<string, string>();
for (const doc of loadVault()) {
  const spaceId = spaceIds.get(doc.space) ?? `sp-${doc.space}`;
  if (!spaceIds.has(doc.space)) {
    insSpace.run(spaceId, doc.space);
    spaceIds.set(doc.space, spaceId);
  }
  const pageId = `pw-${spaceIds.size}-${pageIds.size}`;
  insPage.run(pageId, spaceId, doc.title, doc.content, '2026-10-12');
  pageIds.set(`${doc.space}/${doc.title}`, pageId);
}

// 2. 逐页索引
for (const id of pageIds.values()) reindexPageLinks(id);

test('走查#1 夹具入库：4 篇文档 3 个空间', () => {
  assert.equal(pageIds.size, 4);
});

test('走查#2 动态规划的出链符合规范 §10 走查表', () => {
  const links = getOutgoingLinks(pageIds.get('数据结构/动态规划')!);
  // 键 = raw|heading|display（与 page_links 唯一索引口径一致）
  const byKey = new Map(links.map((l) => [`${l.raw}|${l.heading ?? ''}|${l.display ?? ''}`, l]));

  // 同一目标的三种写法是三行独立记录（唯一索引键含 heading 与 display）
  const knapsack = pageIds.get('数据结构/背包问题')!;
  assert.equal(byKey.get('背包问题||')?.target?.pageId, knapsack);
  assert.equal(byKey.get('背包问题||背包九讲')?.target?.pageId, knapsack);
  assert.equal(byKey.get('背包问题|复杂度|')?.target?.pageId, knapsack);
  // 跨空间
  assert.equal(byKey.get('算法竞赛/贪心||')?.target?.pageId, pageIds.get('算法竞赛/贪心'));
  // 断链（含带空格标题）
  assert.equal(byKey.get('还不存在的页面||')?.target, null);
  assert.equal(byKey.get('数据 结构||')?.target, null);
  // 代码块 / 行内代码 / 嵌入语法不入索引
  assert.equal(
    links.some((l) => /不该解析|inline|截图/.test(l.raw)),
    false
  );
  assert.equal(links.length, 6);
});

test('走查#3 背包问题的反链：按源文档去重（3 种写法 → 1 条）', () => {
  const back = getBacklinks(pageIds.get('数据结构/背包问题')!, 'u-walk');
  assert.equal(back.length, 1);
  assert.equal(back[0]!.pageId, pageIds.get('数据结构/动态规划'));
  assert.equal(back[0]!.rawText, '背包问题');
});

test('走查#4 断链创建后自动接上（§10-8 同族场景）', () => {
  insPage.run('pw-new', spaceIds.get('数据结构')!, '还不存在的页面', '现在存在了', '2026-10-12');
  reindexPageLinks('pw-new');
  const links = getOutgoingLinks(pageIds.get('数据结构/动态规划')!);
  assert.equal(
    links.find((l) => l.raw === '还不存在的页面')?.target?.pageId,
    'pw-new'
  );
});

test('走查#5 无 FM 笔记合法入库（§10-4）', () => {
  const id = pageIds.get('日记/2026-10-12');
  assert.ok(id);
  assert.equal(getOutgoingLinks(id!).length, 0); // 正文无 [[…]]
});
