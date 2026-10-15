import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import express from 'express';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-c16-manual-body-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.RESEARCH_PROFESSOR_SPACE_ID = 'space-c16-manual';
process.env.RESEARCH_SYNC_ACTOR_USER_ID = 'sync-c16-manual';

const { db, initSchema } = await import('../../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
const { mapPage } = await import('../permission.js');
const {
  createRecruitment,
  createProject,
  publishRecruitment,
  updateProject,
  updateRecruitment,
} = await import('./projects-recruitments-team-posts.js');
const { getOrCreateProfessorDocument } = await import('./universal-document-adapter.js');
const { getPageEditInfo, savePageWithMerge } = await import('../collab/collab-service.js');
const { runResearchDocumentSyncCycle } = await import('./managed-section-sync.js');
const { initializeProfessorManualBody, markdownToTiptapDoc } = await import('./professor-manual-body.js');
const researchSpaceRouter = (await import('../../routes/research-space.js')).default;

const fixedNow = '2026-10-05T00:00:00.000Z';
const RECRUITMENTS_HEADING = '## 在研课题与本科生招募';
const PROJECTS_HEADING = '## 开放项目';

const GOLDEN_MARKDOWN = `# 测试导师

> 本文档为黄金样本人工正文。官网事实来自公开主页采集快照。

## 基本信息

- **姓名**：测试导师
- **职称**：教授
- **学院主页**：https://example.org/teacher/1

## 精选论文导读

### 第一篇论文

1. **把账本变成可分析的数据**
   - 原文题名：Sample Paper
   - 官网著录：J. Author, "Sample Paper," Journal, 2026.
2. **第二篇论文**
   - 原文题名：Another Paper

**解决什么问题？** 人工正文不得被 managed 同步覆盖。

## 来源与整理说明

- 官网正文 SHA-256：\`abc123\`
`;

function loadPage(pageId: string) {
  return mapPage(db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as Parameters<typeof mapPage>[0]);
}

function textContent(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const node = value as { text?: unknown; content?: unknown };
  return (typeof node.text === 'string' ? node.text : '') +
    (Array.isArray(node.content) ? node.content.map(textContent).join('') : '');
}

/** Markdown projection with both managed ranges replaced by a boundary marker. */
function manualMarkdownSnapshot(content: string): string {
  const lines = content.split('\n');
  const isManagedHeading = (line: string) => line.trim() === RECRUITMENTS_HEADING || line.trim() === PROJECTS_HEADING || line.trim() === '## 项目与竞赛动态';
  const marks: string[] = [];
  let inManaged = false;
  for (const line of lines) {
    if (isManagedHeading(line)) {
      inManaged = true;

      continue;
    }
    if (inManaged && /^#{1,2}\s+/.test(line)) inManaged = false;
    if (!inManaged) marks.push(line);
  }
  return marks.join('\n').trimEnd();
}

/** Doc projection with both managed node ranges replaced by a boundary marker. */
function manualDocSnapshot(pageId: string): string {
  const doc = loadPage(pageId).pageConfig?.doc as { content: Array<Record<string, unknown>> };
  const isManaged = (node: Record<string, unknown>) =>
    node.type === 'heading' &&
    (textContent(node) === '在研课题与本科生招募' || textContent(node) === '开放项目' || textContent(node) === '项目与竞赛动态');
  const marks: Array<Record<string, unknown> | string> = [];
  let inManaged = false;
  for (const node of doc.content) {
    if (isManaged(node)) {
      inManaged = true;

      continue;
    }
    if (inManaged && node.type === 'heading' && Number((node.attrs as { level?: unknown } | undefined)?.level) <= 2) {
      inManaged = false;
    }
    if (!inManaged) marks.push(node);
  }
  return JSON.stringify(marks);
}

before(() => {
  initSchema();
  const insertUser = db.prepare('INSERT INTO users (id, name) VALUES (?, ?)');
  for (const [id, name] of [
    ['admin-c16-manual', 'Admin'],
    ['sync-c16-manual', 'Sync Actor'],
    ['student-c16-manual', 'Student'],
    ['prof-user-c16-manual', 'Professor'],
  ]) insertUser.run(id, name);
  pinTestSessionsForAllUsers();
  db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-c16-manual', 'Research Team');
  db.prepare(`
    INSERT INTO spaces (id, team_id, name, visibility, updated_at, is_personal, member_access)
    VALUES ('space-c16-manual', 'team-c16-manual', 'Research Space', 'public', ?, 0, 'viewer')
  `).run(fixedNow);
  db.prepare(`
    INSERT INTO research_space_admins (user_id, added_by, created_at)
    VALUES ('admin-c16-manual', 'admin-c16-manual', ?)
  `).run(fixedNow);
  db.prepare(`
    INSERT INTO research_professors (id, user_id, name, created_at, updated_at, created_by, updated_by)
    VALUES ('prof-c16-manual', 'prof-user-c16-manual', '测试导师', ?, ?, 'admin-c16-manual', 'admin-c16-manual')
  `).run(fixedNow, fixedNow);
  db.prepare(`
    INSERT INTO research_professors (id, name, created_at, updated_at, created_by, updated_by)
    VALUES ('prof-c16-heading-only', '标题草稿导师', ?, ?, 'admin-c16-manual', 'admin-c16-manual')
  `).run(fixedNow, fixedNow);
  db.prepare(`
    INSERT INTO research_professors (id, name, created_at, updated_at, created_by, updated_by)
    VALUES ('prof-c16-route', '路由测试导师', ?, ?, 'admin-c16-manual', 'admin-c16-manual')
  `).run(fixedNow, fixedNow);
});

after(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('markdown converter builds StarterKit-compatible nested structures', () => {
  const doc = markdownToTiptapDoc(GOLDEN_MARKDOWN);
  assert.equal(doc.type, 'doc');
  const types = new Set(doc.content.map((node) => node.type));
  assert.ok(types.has('heading'));
  assert.ok(types.has('paragraph'));
  assert.ok(types.has('blockquote'));
  assert.ok(types.has('bulletList'));
  assert.ok(types.has('orderedList'));
  const ordered = doc.content.find((node) => node.type === 'orderedList') as {
    content: Array<{ type: string; content: Array<{ type: string; content?: unknown[] }> }>;
  };
  assert.equal(ordered.content.length, 2);
  const firstItem = ordered.content[0]!;
  // listItem -> paragraph + nested bulletList
  assert.equal(firstItem.content[0]!.type, 'paragraph');
  assert.equal(firstItem.content[1]!.type, 'bulletList');
  const bold = JSON.stringify(ordered).includes('"bold"');
  assert.ok(bold, 'bold marks survive inside list items');
  const codeMark = JSON.stringify(doc).includes('"code"');
  assert.ok(codeMark, 'inline code marks survive');
});

test('initialize-only seeds manual body, preserves managed sections, then fails closed', async () => {
  // Non-admin actors are rejected by the service itself.
  await assert.rejects(
    () => initializeProfessorManualBody('prof-c16-manual', GOLDEN_MARKDOWN, 'student-c16-manual'),
    (error: unknown) => (error as { code?: string }).code === 'FORBIDDEN',
  );

  // Provided markdown may not contain the C14 managed headings.
  await assert.rejects(
    () => initializeProfessorManualBody(
      'prof-c16-manual',
      `# 测试导师\n\n${RECRUITMENTS_HEADING}\n\n人工内容\n`,
      'admin-c16-manual',
    ),
    (error: unknown) => (error as { code?: string }).code === 'VALIDATION_ERROR',
  );
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM research_professor_document_bindings WHERE professor_id = ?')
    .get('prof-c16-manual') as { count: number }).count, 0);

  const result = await initializeProfessorManualBody('prof-c16-manual', GOLDEN_MARKDOWN, 'admin-c16-manual');
  assert.equal(result.initialized, true);
  const documentId = result.documentId;

  let page = loadPage(documentId);
  // Golden manual content is present in both projections.
  assert.match(page.content, /本文档为黄金样本人工正文/);
  assert.match(page.content, /把账本变成可分析的数据/);
  assert.match(page.content, /人工正文不得被 managed 同步覆盖/);
  const docJson = JSON.stringify(page.pageConfig?.doc);
  assert.ok(docJson.includes('把账本变成可分析的数据'));
  assert.ok(docJson.includes('orderedList'));

  // The always-present recruitment section is preserved; the optional open
  // project section stays absent until a real active project exists.
  assert.equal(page.content.match(new RegExp(RECRUITMENTS_HEADING, 'g'))?.length, 1);
  assert.equal(page.content.match(new RegExp(PROJECTS_HEADING, 'g'))?.length ?? 0, 0);
  const recruitmentsIndex = page.content.indexOf(RECRUITMENTS_HEADING);
  const contactIndex = page.content.indexOf('## 来源与整理说明');
  assert.ok(recruitmentsIndex !== -1 && contactIndex !== -1 && recruitmentsIndex < contactIndex);
  assert.match(page.content.slice(recruitmentsIndex, contactIndex), /暂无公开信息/);

  // Managed metadata is untouched.
  const managedRows = db.prepare(
    "SELECT COUNT(*) AS count FROM research_managed_sections WHERE professor_id = ? AND section_key IN ('recruitments','projects')",
  ).get('prof-c16-manual') as { count: number };
  assert.equal(managedRows.count, 2);

  const manualMarkdown = manualMarkdownSnapshot(page.content);
  const manualDoc = manualDocSnapshot(documentId);
  const revAfterInit = page.latestRevNo;

  // Second initialization must fail closed without changing anything.
  await assert.rejects(
    () => initializeProfessorManualBody('prof-c16-manual', '# 完全不同的正文\n\n## 新栏目\n\n- 新内容\n', 'admin-c16-manual'),
    (error: unknown) => (error as { code?: string }).code === 'INVALID_TRANSITION',
  );
  page = loadPage(documentId);
  assert.equal(page.latestRevNo, revAfterInit);
  assert.doesNotMatch(page.content, /完全不同的正文/);
  assert.equal(manualMarkdownSnapshot(page.content), manualMarkdown);
  assert.equal(manualDocSnapshot(documentId), manualDoc);

  // C14 managed sync afterwards replaces only the managed range and keeps the
  // seeded manual body intact, then replays idempotently.
  const draft = createRecruitment({
    professorId: 'prof-c16-manual',
    title: '原始招募标题',
    summary: '原始简介',
    requirements: '会 TypeScript',
    neededRoles: ['frontend'],
    deadlineAt: '2026-12-01',
  }, 'admin-c16-manual');
  const published = publishRecruitment(draft.id, 'admin-c16-manual');
  db.prepare(`
    INSERT INTO pages (id, space_id, title, content, editor_id, visibility, page_type, updated_at)
    VALUES ('page-open-project-c16-manual', 'space-c16-manual', '原始项目标题', '',
            'admin-c16-manual', 'public', 'universal', ?)
  `).run(fixedNow);
  const project = createProject({
    title: '原始项目标题',
    summary: '项目简介',
    status: 'active',
    pageId: 'page-open-project-c16-manual',
    professors: [{ professorId: 'prof-c16-manual', role: 'lead' }],
  }, 'admin-c16-manual');
  assert.deepEqual(await runResearchDocumentSyncCycle(), { processed: 2, failed: 0, rescheduled: 0 });

  page = loadPage(documentId);
  assert.match(page.content, /原始招募标题/);
  assert.equal(page.content.match(/原始招募标题/g)?.length, 1);
  assert.equal(page.content.match(/原始项目标题/g)?.length, 1);
  assert.match(page.content, /\/space\/space-c16-manual\/page\/page-open-project-c16-manual/);
  assert.match(page.content, /## 开放项目/);
  assert.doesNotMatch(page.content.slice(recruitmentsIndex, page.content.indexOf(PROJECTS_HEADING)), /暂无公开信息/);
  assert.equal(manualMarkdownSnapshot(page.content), manualMarkdown);
  assert.equal(manualDocSnapshot(documentId), manualDoc);

  const event = db.prepare('SELECT id FROM research_domain_events WHERE aggregate_id = ? AND event_type = ?')
    .get(draft.id, 'recruitment.published') as { id: string };
  const revAfterSync = page.latestRevNo;
  db.prepare("UPDATE research_domain_events SET status = 'pending', processed_at = NULL, available_at = ? WHERE id = ?")
    .run(new Date(0).toISOString(), event.id);
  assert.deepEqual(await runResearchDocumentSyncCycle(), { processed: 1, failed: 0, rescheduled: 0 });
  page = loadPage(documentId);
  assert.equal(page.latestRevNo, revAfterSync);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM research_sync_logs WHERE event_id = ?')
    .get(event.id) as { count: number }).count, 1);

  updateRecruitment(draft.id, { expectedVersion: published.version, title: '修改后的招募标题' }, 'admin-c16-manual');
  updateProject(project.id, { expectedVersion: project.version, title: '修改后的项目标题' }, 'admin-c16-manual');
  assert.deepEqual(await runResearchDocumentSyncCycle(), { processed: 2, failed: 0, rescheduled: 0 });
  page = loadPage(documentId);
  assert.doesNotMatch(page.content, /原始招募标题/);
  assert.doesNotMatch(page.content, /原始项目标题/);
  assert.equal(page.content.match(/修改后的招募标题/g)?.length, 1);
  assert.equal(page.content.match(/修改后的项目标题/g)?.length, 1);
  assert.equal(manualMarkdownSnapshot(page.content), manualMarkdown);
  assert.equal(manualDocSnapshot(documentId), manualDoc);
});

test('initialize-only rejects heading-only human drafts instead of treating every heading as an empty template', async () => {
  const { documentId } = getOrCreateProfessorDocument('prof-c16-heading-only', 'admin-c16-manual');
  const edit = getPageEditInfo(documentId, 'admin-c16-manual');
  const draftContent = edit.content.replace('## 联系方式', '## 人工草稿标题\n\n## 联系方式');
  const result = await savePageWithMerge({
    pageId: documentId,
    userId: 'admin-c16-manual',
    baseRevNo: edit.baseRevNo,
    draftContent,
    pageType: 'universal',
    editorMode: 'block',
    pageConfig: { ...edit.pageConfig, doc: markdownToTiptapDoc(draftContent) },
  });
  assert.equal(result.code, 0);
  await assert.rejects(
    () => initializeProfessorManualBody('prof-c16-heading-only', '# 新正文', 'admin-c16-manual'),
    (error: unknown) => (error as { code?: string }).code === 'INVALID_TRANSITION',
  );
  assert.match(loadPage(documentId).content, /人工草稿标题/);
});

test('initialize-only HTTP endpoint enforces research_admin ACL on constructed requests', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/research-space', researchSpaceRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${address.port}/api/research-space/professors/prof-c16-route/document/initialize-manual-body`;
  const post = (token?: string) => fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ markdown: '# 路由测试导师\n\n## 基本信息\n\n管理员初始化。' }),
  });
  try {
    assert.equal((await post()).status, 401);
    assert.equal((await post('student-c16-manual')).status, 403);
    const allowed = await post('admin-c16-manual');
    assert.equal(allowed.status, 200, await allowed.text());
  } finally {
    server.close();
    await once(server, 'close');
  }
});
