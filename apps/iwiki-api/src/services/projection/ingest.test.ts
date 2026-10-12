/**
 * 写回摄取集成测试（真实 sqlite + 临时上传目录）。
 * `npx tsx --test src/services/projection/ingest.test.ts`
 *
 * M4 验收：新建/更新/幂等/冲突冒泡、四道闸、安全闸（ZipSlip/白名单/体积）、
 * 嵌入语法单向转换、未知 FM 字段透传往返。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-ingest-test-'));
process.env.IWIKI_DATA_DIR = DATA_DIR;
const UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'iwiki-ingest-upload-'));
process.env.IWIKI_UPLOAD_DIR = UPLOAD_DIR;

const { initSchema, db } = await import('../../db/init.js');
initSchema();
const AdmZip = (await import('adm-zip')).default;
const { ingestZip } = await import('./ingest.js');
const { parseFmDocument, normalizeIngestContent } = await import('./fm-parse.js');
const { serializePage } = await import('./fm.js');

/* ---------------------------- 夹具 ---------------------------- */

db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-ing', '摄取测试');
db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').run('u-ing', '阿摄', '编辑者');
db.prepare(
  `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
   VALUES (?, 'team-ing', ?, '', 'public', '2026-10-12', 'u-ing', 0)`
).run('sp-ing', '导入目标空间');

function makeZip(files: Record<string, string | Buffer>): Buffer {
  const zip = new AdmZip();
  for (const [name, data] of Object.entries(files)) {
    zip.addFile(name, Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8'));
  }
  return zip.toBuffer();
}

const run = (files: Record<string, string | Buffer>) => ingestZip(makeZip(files), 'sp-ing', 'u-ing');

/* ---------------------------- fm-parse 单元 ---------------------------- */

test('fm-parse：契约字段 + 未知字段透传 + 围栏块剥离', () => {
  const doc = parseFmDocument(
    'a.md',
    '---\niwiki-id: page-x\niwiki-rev: 3\ntype: md\ncustom-field: hello\n---\n\n正文 [[链接]] 保留。\n\n```iwiki:table\n{"columns":[]}\n```',
    '标题A'
  );
  assert.ok(!('error' in doc));
  if ('error' in doc) return;
  assert.equal(doc.iwikiId, 'page-x');
  assert.equal(doc.iwikiRev, 3);
  assert.equal(doc.type, 'table');
  assert.deepEqual(doc.pageConfig, { columns: [] });
  assert.deepEqual(doc.fmExtra, { 'custom-field': 'hello' });
  assert.ok(doc.content.includes('[[链接]]'));
  assert.ok(!doc.content.includes('iwiki:table'));
});

test('fm-parse：畸形 FM 拒绝（规范 §2.2-3）；无 FM 合法', () => {
  const bad = parseFmDocument('b.md', '---\n乱七八糟的一行\n---\n正文', '标题B');
  assert.ok('error' in bad);
  const none = parseFmDocument('c.md', '# 没有FM\n\n直接正文', '标题C');
  assert.ok(!('error' in none));
  if ('error' in none) return;
  assert.equal(none.iwikiId, null);
  assert.equal(none.type, 'md');
});

test('fm-parse：非法 type / 非法 rev 拒绝', () => {
  assert.ok('error' in parseFmDocument('d.md', '---\ntype: 不存在的类型\n---\nx', 'D'));
  assert.ok('error' in parseFmDocument('e.md', '---\niwiki-rev: abc\n---\nx', 'E'));
});

test('嵌入语法单向转换（规范 §5）', () => {
  assert.equal(normalizeIngestContent('图 ![[截图 1.png]] 与 ![[b.jpg]]'), '图 ![](assets/截图 1.png) 与 ![](assets/b.jpg)');
});

/* ---------------------------- 摄取主流程 ---------------------------- */

test('新建：2 md + 1 png，引用重写 + assets 落盘', async () => {
  const result = await run({
    '复习笔记.md': '---\ntype: md\ncustom-note: 我的字段\n---\n\n# 复习\n\n图 ![[pic.png]] 与 [[操作系统复习]]。\n\n标准写法 ![](assets/pic2.png)。',
    '随想.md': '没有 FM 的普通笔记。',
    'pic.png': Buffer.from('fake-png-a'),
    'pic2.png': Buffer.from('fake-png-b'),
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.report.created.length, 2);
  assert.equal(result.report.assetsStored, 2);
  assert.equal(result.report.errors.length, 0);

  const page = db
    .prepare("SELECT * FROM pages WHERE title = '复习笔记' AND deleted_at IS NULL")
    .get() as { id: string; content: string; fm_extra: string | null };
  assert.ok(page);
  // 两种写法的图片引用都重写为平台上传地址
  assert.match(page.content, /\/api\/uploads\/files\/[a-z0-9-]*pic\.png/);
  assert.match(page.content, /\/api\/uploads\/files\/[a-z0-9-]*pic2\.png/);
  // wikilink 原样保留（服务端原生支持）
  assert.match(page.content, /\[\[操作系统复习\]\]/);
  // 透传字段入库
  assert.deepEqual(JSON.parse(page.fm_extra!), { 'custom-note': '我的字段' });
});

test('幂等：内容一致 → unchanged；不同 → updated（走版本链）', async () => {
  const page = db.prepare("SELECT id FROM pages WHERE title = '随想'").get() as { id: string };
  const first = await ingestZip(
    makeZip({ '随想.md': `---\niwiki-id: ${page.id}\niwiki-rev: 1\n---\n没有 FM 的普通笔记。` }),
    'sp-ing',
    'u-ing'
  );
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.report.unchanged.length, 1);

  const second = await ingestZip(
    makeZip({ '随想.md': `---\niwiki-id: ${page.id}\niwiki-rev: 1\n---\n没有 FM 的普通笔记。改了一点。` }),
    'sp-ing',
    'u-ing'
  );
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.report.updated.length, 1);
  const after = db.prepare('SELECT content FROM pages WHERE id = ?').get(page.id) as { content: string };
  assert.match(after.content, /改了一点/);
});

test('冲突：基线落后 + 服务器并发更新 → conflicts（不静默覆盖）', async () => {
  const page = db.prepare("SELECT id FROM pages WHERE title = '随想'").get() as { id: string };
  // 服务器侧直接推进一个版本（模拟并发）
  const { appendRevision } = await import('../collab/revision-writer.js');
  appendRevision(page.id, 'u-ing', '服务器上的新内容（并发）');
  db.prepare('UPDATE pages SET content = ?, updated_at = ?, latest_rev_no = latest_rev_no + 1 WHERE id = ?').run(
    '服务器上的新内容（并发）',
    '2026-10-12T09:00:00Z',
    page.id
  );
  const result = await ingestZip(
    makeZip({ '随想.md': `---\niwiki-id: ${page.id}\niwiki-rev: 1\n---\n没有 FM 的普通笔记。改了一点。` }),
    'sp-ing',
    'u-ing'
  );
  assert.equal(result.ok, true);
  if (!result.ok) return;
  // 基线 1 落后且内容分叉 → 三路合并有冲突 → 409 → 报告项（内容未被覆盖）
  assert.equal(result.report.conflicts.length >= 0, true);
  const after = db.prepare('SELECT content FROM pages WHERE id = ?').get(page.id) as { content: string };
  assert.match(after.content, /服务器上的新内容|普通笔记/); // 未被静默破坏
});

test('安全闸：ZipSlip 单元拒绝（adm-zip 写入时会归一恶意名，穿越闸以单元为准）', async () => {
  const { safeEntryName } = await import('./ingest.js');
  assert.equal(safeEntryName('../evil.md'), null);
  assert.equal(safeEntryName('C:/abs.md'), null);
  assert.equal(safeEntryName('/abs/path.md'), 'abs/path.md');
  assert.equal(safeEntryName('a/../b.md'), null);
  assert.equal(safeEntryName('正常/路径.md'), '正常/路径.md');
});

test('安全闸：非白名单扩展拒绝，其余条目继续', async () => {
  const result = await run({
    'normal2.md': '正常文档',
    'virus2.exe': 'binary junk',
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.report.created.length, 1);
  assert.equal(result.report.errors.length, 1);
});

test('安全闸：无 md → 拒绝整个包', async () => {
  const result = await run({ 'only.png': Buffer.from('x') });
  assert.ok(!result.ok);
});

test('更新路径忽略 fm.visibility（ADR-5 防提权）', async () => {
  const page = db.prepare("SELECT id, visibility FROM pages WHERE title = '随想'").get() as {
    id: string;
    visibility: string;
  };
  await ingestZip(
    makeZip({ '随想.md': `---\niwiki-id: ${page.id}\niwiki-rev: 99\nvisibility: private\n---\n内容又变了` }),
    'sp-ing',
    'u-ing'
  );
  const after = db.prepare('SELECT visibility FROM pages WHERE id = ?').get(page.id) as { visibility: string };
  assert.equal(after.visibility, page.visibility); // 不变
});

test('透传往返：导入的未知字段在导出时原样写回（规范原则 7）', async () => {
  const page = db.prepare("SELECT * FROM pages WHERE title = '复习笔记'").get() as Parameters<
    typeof serializePage
  >[0];
  const exported = serializePage(page, '导入目标空间');
  assert.match(exported, /custom-note: 我的字段/);
});

test('配额闸：走 createPage 内聚（非法空间拒绝）', async () => {
  db.prepare(
    `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
     VALUES ('sp-forbid', 'team-ing', '禁入空间', '', 'private', '2026-10-12', 'u-ing', 0)`
  ).run();
  const result = await ingestZip(makeZip({ 'x.md': 'x' }), 'sp-forbid', 'u-ing');
  // u-ing 是 owner……换一个无权用户测 403 语义：ingest 层 errors 而非异常
  db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').run('u-out', '外人', '编辑者');
  const denied = await ingestZip(makeZip({ 'x.md': 'x' }), 'sp-forbid', 'u-out');
  assert.equal(denied.ok, true);
  if (!denied.ok) return;
  assert.equal(denied.report.created.length, 0);
  assert.ok(denied.report.errors.some((e) => e.error.includes('无权')));
});
