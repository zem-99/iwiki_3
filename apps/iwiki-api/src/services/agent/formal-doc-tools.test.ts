/**
 * 正式文档写工具（create_markdown_doc / create_doc / upsert_markdown_doc）。
 *
 * 与 write_note 的边界是本文件的重点：
 * - 正式文档没有 AI note 头部，editor_mode/page_type 按工具语义落库；
 * - 目标空间必须显式指定，且受空间建页权限约束；
 * - upsert 命中同名文档时整篇更新（不重复建页）。
 *
 * 运行：node --import tsx --test apps/iwiki-api/src/services/agent/formal-doc-tools.test.ts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-formal-doc-test-'));
process.env.IWIKI_UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'iwiki-formal-doc-upload-'));

const { db, initSchema } = await import('../../db/init.js');
const { executeTool } = await import('./tools.js');

initSchema();
db.prepare("INSERT INTO users(id,name) VALUES ('owner','Owner')").run();
db.prepare("INSERT INTO users(id,name) VALUES ('outsider','Outsider')").run();
db.prepare("INSERT INTO teams(id,name) VALUES ('team','Team')").run();
db.prepare(
  "INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id) VALUES ('team-space','team','正式文档测试空间','public','2026-10-17','owner')"
).run();
db.prepare(
  "INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id) VALUES ('private-space','team','私密测试空间','private','2026-10-17','owner')"
).run();

type PageRow = {
  id: string;
  title: string;
  content: string;
  visibility: string;
  editor_mode: string;
  page_type: string;
  published: number;
  parent_id: string | null;
};

function page(id: string): PageRow {
  return db.prepare('SELECT * FROM pages WHERE id = ?').get(id) as PageRow;
}

test('create_markdown_doc 创建正式 Markdown 文档（不是 note）', async () => {
  const result = await executeTool('owner', {}, 'create_markdown_doc', {
    title: '正式 Markdown 文档',
    content: '# 标题\n\n正文第一段',
    space_id: 'team-space',
  });
  assert.equal(result.ok, true, result.summary);
  const data = result.data as { doc_id: string; page_type: string };
  const row = page(data.doc_id);
  assert.equal(data.page_type, 'md');
  assert.equal(row.editor_mode, 'markdown');
  assert.equal(row.page_type, 'md');
  assert.equal(row.published, 1);
  assert.equal(row.parent_id, null);
  assert.equal(row.visibility, 'private', '网页端新建默认仅自己可见');
  assert.doesNotMatch(row.content, /^> 🤖/);
  assert.match(row.content, /正文第一段/);
  // 供前端工具卡片跳转
  assert.equal(result.noteRef?.pageId, data.doc_id);
});

test('create_doc 创建正式富文本文档（doc）', async () => {
  const result = await executeTool('owner', {}, 'create_doc', {
    title: '正式富文档',
    content: '# 富文档\n\n块编辑器正文',
    space_name: '正式文档测试空间',
  });
  assert.equal(result.ok, true, result.summary);
  const data = result.data as { doc_id: string; page_type: string };
  const row = page(data.doc_id);
  assert.equal(data.page_type, 'doc');
  assert.equal(row.editor_mode, 'rich');
  assert.equal(row.page_type, 'doc');
  assert.doesNotMatch(row.content, /^> 🤖/);
});

test('upsert_markdown_doc 命中同名文档时整篇更新而不是重复建页', async () => {
  const first = await executeTool('owner', {}, 'upsert_markdown_doc', {
    title: '可持续维护的文档',
    content: '# 第一版\n\n初始正文',
    space_id: 'team-space',
  });
  assert.equal(first.ok, true, first.summary);
  const firstData = first.data as { doc_id: string; created: boolean };
  assert.equal(firstData.created ?? true, true);

  const second = await executeTool('owner', {}, 'upsert_markdown_doc', {
    title: '可持续维护的文档',
    content: '# 第二版\n\n更新后的正文',
    space_id: 'team-space',
  });
  assert.equal(second.ok, true, second.summary);
  const secondData = second.data as { doc_id: string; created: boolean };
  assert.equal(secondData.created, false);
  assert.equal(secondData.doc_id, firstData.doc_id);

  const row = page(firstData.doc_id);
  assert.match(row.content, /更新后的正文/);
  assert.doesNotMatch(row.content, /初始正文/);
  const count = db
    .prepare("SELECT COUNT(*) AS n FROM pages WHERE space_id = 'team-space' AND title = '可持续维护的文档'")
    .get() as { n: number };
  assert.equal(count.n, 1);
});

test('目标空间必填且受建页权限约束', async () => {
  const missing = await executeTool('owner', {}, 'create_markdown_doc', {
    title: '缺空间',
    content: '正文',
  });
  assert.equal(missing.ok, false);
  assert.match(missing.summary, /space_id 或 space_name/);

  const denied = await executeTool('outsider', {}, 'create_markdown_doc', {
    title: '越权文档',
    content: '正文',
    space_id: 'private-space',
  });
  assert.equal(denied.ok, false);
  assert.match(denied.summary, /无权访问|无权在空间/);
});
