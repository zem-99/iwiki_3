/**
 * 多内容知识库底层（rag_files / file_page_texts / rag_outbox / file chunks）集成测试。
 * 真实 sqlite 临时库；SiliconFlow 未配置 → 走关键词检索路径（file chunk 不依赖向量，设计使然）。
 * 运行：npx tsx --test src/services/rag-multi-source.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-ragfile-test-'));

const { initSchema, db } = await import('../db/init.js');
initSchema();

const { buildFilePageChunks } = await import('./rag-chunk.js');
const {
  upsertRagFile,
  putPageTexts,
  setOcrState,
  getPageTexts,
  shaFromCourseFilename,
  importOcrBatchResults,
} = await import('./rag-file-store.js');
const { indexFilePage, loadFileChunksForPages } = await import('./rag-index.js');
const { retrieveForQuestion } = await import('./ai-rag.js');
const { emitRagEvent, getRagOutboxStatus } = await import('./rag-outbox.js');

/* ---------------------------- 基础夹具 ---------------------------- */

const OWNER = 'ragfile_owner';
const OTHER = 'ragfile_other';
const SPACE = 'space-ragfile-public';

db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-default', '默认');
db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').run(OWNER, '上传者', '编辑者');
db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').run(OTHER, '路人', '编辑者');
db.prepare(
  `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id)
   VALUES (?, 'team-default', '课件公开空间', '', 'public', '2026-10-12', ?)`
).run(SPACE, OWNER);

const HOST = 'page-course-reg'; // 资源登记页（file chunks 的宿主）
db.prepare(
  `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, published, page_type, collab_mode)
   VALUES (?, ?, NULL, '数据库系统原理 第2讲 关系模型介绍', '登记信息：来源 2024 春', 'public', ?, 0, '2026-10-12', 1, 'doc', 'normal')`
).run(HOST, SPACE, OWNER);

const SECRET_HOST = 'page-private-reg';
db.prepare(
  `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, published, page_type, collab_mode)
   VALUES (?, ?, NULL, '私密课件登记页', '登记信息', 'private', ?, 0, '2026-10-12', 1, 'doc', 'normal')`
).run(SECRET_HOST, SPACE, OWNER);
db.prepare('INSERT INTO page_allowed_users (page_id, user_id) VALUES (?, ?)').run(SECRET_HOST, OWNER);

const SHA = 'a'.repeat(64);
const SECRET_SHA = 'b'.repeat(64);

/* ---------------------------- 1. schema ---------------------------- */

test('schema：三张新表 + chunk 来源列存在', () => {
  for (const t of ['rag_files', 'file_page_texts', 'rag_outbox']) {
    const row = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
    assert.ok(row, `${t} 应存在`);
  }
  const cols = new Set(
    (db.prepare('PRAGMA table_info(page_rag_chunks)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  for (const c of ['source_type', 'file_sha', 'page_no', 'page_count']) {
    assert.ok(cols.has(c), `page_rag_chunks 缺列 ${c}`);
  }
});

/* ---------------------------- 2. 分块 ---------------------------- */

test('buildFilePageChunks：页锚点前缀 + 结构分块', () => {
  const chunks = buildFilePageChunks('概率论 chapter5.pdf', 3, 54, '## 大数定律\n\n切比雪夫不等式给出下界估计。\n\n| 定理 | 条件 |\n| --- | --- |');
  assert.ok(chunks.length >= 1);
  assert.equal(chunks[0]!.pageNo, 3);
  assert.ok(chunks[0]!.embedText.includes('【概率论 chapter5.pdf · 第 3/54 页】'));
});

/* ---------------------------- 3. 文件实体 + chunk 生成 ---------------------------- */

test('文件实体：登记 → 页文本 → 状态机 → chunk 生成（无向量也可检索）', async () => {
  upsertRagFile({
    fileSha: SHA,
    mime: 'application/pdf',
    ext: 'pdf',
    origin: 'course',
    storeKey: `cr-${SHA}.pdf`,
    sourcePage: HOST,
    displayName: '数据库系统原理 第2讲-关系模型介绍.pdf',
    sizeBytes: 12345,
  });
  putPageTexts(SHA, [
    { pageNo: 1, textMd: '关系模型用表的集合来表示数据和数据间的联系。', ocrMeta: { engine: 'sv3' } },
    { pageNo: 2, textMd: '## 码\n\n超码是能够唯一标识元组的属性集。', ocrMeta: { engine: 'sv3' } },
    { pageNo: 3, textMd: '笛卡尔积运算把两个关系拼接为更大的关系。', ocrMeta: { engine: 'sv3' } },
  ]);
  setOcrState(SHA, 'done', { ocrError: null, pageCount: 3 });

  assert.equal(getPageTexts(SHA).length, 3);

  const indexed = await indexFilePage(SHA);
  assert.ok(indexed >= 3, `应至少生成 3 个 chunk，实际 ${indexed}`);

  const rows = db
    .prepare(`SELECT * FROM page_rag_chunks WHERE file_sha = ? AND source_type='file' ORDER BY chunk_index`)
    .all(SHA) as Array<{ page_no: number; page_count: number; page_id: string; title: string }>;
  assert.equal(rows[0]!.page_id, HOST, 'chunk 应挂在宿主登记页下');
  assert.equal(rows[0]!.page_count, 3);
  assert.deepEqual(
    rows.map((r) => r.page_no),
    [1, 2, 3]
  );
  assert.ok(rows[0]!.title.includes('关系模型'), 'chunk 标题应取文件展示名');
});

test('幂等重跑：indexFilePage 替换而非追加', async () => {
  await indexFilePage(SHA);
  await indexFilePage(SHA);
  const n = db.prepare(`SELECT COUNT(*) c FROM page_rag_chunks WHERE file_sha=? AND source_type='file'`).get(SHA) as { c: number };
  assert.ok(n.c < 10, `重跑不应无限追加（${n.c}）`);
  const again = await indexFilePage(SHA);
  const after = db.prepare(`SELECT COUNT(*) c FROM page_rag_chunks WHERE file_sha=? AND source_type='file'`).get(SHA) as { c: number };
  assert.equal(again, after.c);
});

/* ---------------------------- 4. 检索：引用带页锚点 + 相邻页合并 ---------------------------- */

test('关键词检索命中文件 chunk：citation 带 fileName/pageNo/pageCount', async () => {
  const result = await retrieveForQuestion(OWNER, '笛卡尔积 关系模型', {});
  const fileCit = result.citations.find((c) => c.sourceType === 'file' && c.fileSha === SHA);
  assert.ok(fileCit, `应命中文件 chunk，实际 ${JSON.stringify(result.citations.map((c) => [c.title, c.pageNo]))}`);
  assert.equal(fileCit!.pageCount, 3);
  assert.ok(fileCit!.fileName!.includes('关系模型'));
  assert.equal(fileCit!.pageId, HOST);
  assert.ok(fileCit!.pageNo! >= 1 && fileCit!.pageNo! <= 3, '引用必须带页锚点');
  assert.ok(
    result.contextBlocks.some((b) => b.includes('/3 页') || b.includes('关系模型介绍.pdf')),
    '上下文块应带「文件名 · 第 n/N 页」标注'
  );
});

test('权限：私密登记页下的文件 chunk 对他人不可见（出口兜底同样生效）', async () => {
  upsertRagFile({
    fileSha: SECRET_SHA,
    mime: 'application/pdf',
    ext: 'pdf',
    origin: 'course',
    storeKey: `cr-${SECRET_SHA}.pdf`,
    sourcePage: SECRET_HOST,
    displayName: '私密期末答案.pdf',
    sizeBytes: 999,
  });
  putPageTexts(SECRET_SHA, [
    { pageNo: 1, textMd: '保研面试机密题库：笛卡尔积与关系代数真题解析。', ocrMeta: {} },
  ]);
  setOcrState(SECRET_SHA, 'done', { ocrError: null, pageCount: 1 });
  await indexFilePage(SECRET_SHA);

  // 他人检索同一关键词，绝不能召回私密文件 chunk
  const other = await retrieveForQuestion(OTHER, '笛卡尔积 机密题库', {});
  assert.ok(
    !other.citations.some((c) => c.fileSha === SECRET_SHA),
    `私密文件 chunk 泄漏：${JSON.stringify(other.citations)}`
  );
  // 本人可召回
  const mine = await retrieveForQuestion(OWNER, '机密题库', {});
  assert.ok(mine.citations.some((c) => c.fileSha === SECRET_SHA));
});

/* ---------------------------- 5. outbox 事件 ---------------------------- */

test('outbox：事件写入 + desired_v 单调 + 状态可观测', () => {
  emitRagEvent('page', HOST);
  emitRagEvent('page', HOST);
  const rows = db
    .prepare(`SELECT desired_v, done_at FROM rag_outbox WHERE entity='page' AND entity_id=? ORDER BY id`)
    .all(HOST) as Array<{ desired_v: number; done_at: string | null }>;
  assert.equal(rows.length, 2);
  assert.ok(rows[1]!.desired_v > rows[0]!.desired_v, 'desired_v 应单调递增');
  const status = getRagOutboxStatus();
  assert.equal(typeof status.pendingEvents, 'number');
});

/* ---------------------------- 6. 批量导入（R0） ---------------------------- */

test('importOcrBatchResults：目录导入 → 实体/页文本/chunk 三层落库', async () => {
  const importSha = 'c'.repeat(64);
  const dir = join(process.env.IWIKI_DATA_DIR!, 'fake-results', `课程__课件__${importSha.slice(0, 8)}.pdf`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'meta.json'),
    JSON.stringify({
      file: { filename: `cr-${importSha}.pdf`, original_name: '导入测试课件.pdf', mime: 'application/pdf', size: 100 },
      key: 'x',
      pages: [{ page: 1, status: 'ok' }, { page: 2, status: 'ok' }],
    })
  );
  writeFileSync(
    join(dir, 'page-0001.json'),
    JSON.stringify({ markdown: '第一页：软件测试的目的在于发现错误。', warnings: [], quality: 'balanced' })
  );
  writeFileSync(
    join(dir, 'page-0002.json'),
    JSON.stringify({ markdown: '第二页：黑盒测试不考虑内部结构。', warnings: [], quality: 'balanced' })
  );

  const result = await importOcrBatchResults(join(process.env.IWIKI_DATA_DIR!, 'fake-results'));
  assert.equal(result.files, 1);
  assert.equal(result.pages, 2);
  assert.equal(getPageTexts(importSha).length, 2);
  const state = db.prepare('SELECT ocr_state FROM rag_files WHERE file_sha=?').get(importSha) as { ocr_state: string };
  assert.equal(state.ocr_state, 'done');
  // 无宿主页（course_resources 里没有该文件）→ chunk 生成跳过但不报错
  assert.equal(result.indexedInBackground, 1);
});

test('shaFromCourseFilename：命名约定解析', () => {
  assert.equal(shaFromCourseFilename(`cr-${SHA}.pdf`), SHA);
  assert.equal(shaFromCourseFilename('random.pdf'), null);
});
