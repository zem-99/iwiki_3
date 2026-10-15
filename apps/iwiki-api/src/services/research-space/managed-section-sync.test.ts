import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-c14-sync-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.RESEARCH_PROFESSOR_SPACE_ID = 'space-c14';
process.env.RESEARCH_SYNC_ACTOR_USER_ID = 'sync-c14';

const { db, initSchema } = await import('../../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
const { getPageEditInfo, savePageWithMerge } = await import('../collab/collab-service.js');
const { canEditPage, canViewPage, getGrantedPageIds, getSpaceRow, mapPage, mapSpace } =
  await import('../permission.js');
const {
  createProject,
  createRecruitment,
  endRecruitment,
  publishRecruitment,
  updateProject,
  updateRecruitment,
  withdrawRecruitment,
} = await import('./projects-recruitments-team-posts.js');
const {
  getOrCreateProfessorDocument,
  getProfessorDocument,
} = await import('./universal-document-adapter.js');
const {
  enqueueOpenProjectProjectionRepairs,
  listResearchSyncLogs,
  retryResearchSyncEvent,
  runResearchDocumentSyncCycle,
} = await import('./managed-section-sync.js');

const fixedNow = '2026-10-05T00:00:00.000Z';

function insertProfessor(id: string, userId: string, name: string): void {
  db.prepare(`
    INSERT INTO research_professors
      (id, user_id, name, created_at, updated_at, created_by, updated_by)
    VALUES (?, ?, ?, ?, ?, 'admin-c14', 'admin-c14')
  `).run(id, userId, name, fixedNow, fixedNow);
}

function loadPage(pageId: string) {
  return mapPage(db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as Parameters<typeof mapPage>[0]);
}

function textContent(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const node = value as { text?: unknown; content?: unknown };
  return (typeof node.text === 'string' ? node.text : '') +
    (Array.isArray(node.content) ? node.content.map(textContent).join('') : '');
}

function sourceBlocks(pageId: string, section: 'recruitments' | 'projects') {
  const config = loadPage(pageId).pageConfig as {
    researchManagedSections?: {
      sections?: Record<string, { blocks: Array<{ sourceType: string; sourceId: string; sourceVersion: number }> }>;
    };
  };
  return config.researchManagedSections?.sections?.[section]?.blocks ?? [];
}

function outsideRecruitmentMarkdown(content: string): string {
  const managedHeading = '## 在研课题与本科生招募';
  const nextHeading = content.includes('## 开放项目') ? '## 开放项目' : '## 联系方式';
  const start = content.indexOf(managedHeading);
  const end = content.indexOf(nextHeading);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  return `${content.slice(0, start + managedHeading.length)}\u0000${content.slice(end)}`;
}

function outsideRecruitmentDoc(pageId: string): string {
  const doc = loadPage(pageId).pageConfig?.doc as { content: Array<Record<string, unknown>> };
  const start = doc.content.findIndex((node) => node.type === 'heading' && textContent(node) === '在研课题与本科生招募');
  const end = doc.content.findIndex((node) => node.type === 'heading' && ['开放项目', '联系方式'].includes(textContent(node)));
  assert.ok(start >= 0 && end > start);
  return JSON.stringify([...doc.content.slice(0, start + 1), { boundary: true }, ...doc.content.slice(end)]);
}

before(() => {
  initSchema();
  const insertUser = db.prepare('INSERT INTO users (id, name) VALUES (?, ?)');
  for (const [id, name] of [
    ['admin-c14', 'Admin'],
    ['sync-c14', 'Sync Actor'],
    ['student-c14', 'Student'],
    ['prof-user-c14', 'Professor'],
    ['project-prof-user-c14', 'Project Professor'],
    ['failure-prof-user-c14', 'Failure Professor'],
  ]) insertUser.run(id, name);
  pinTestSessionsForAllUsers();
  db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-c14', 'Research Team');
  db.prepare(`
    INSERT INTO spaces (id, team_id, name, visibility, updated_at, is_personal, member_access)
    VALUES ('space-c14', 'team-c14', 'Research Space', 'public', ?, 0, 'viewer')
  `).run(fixedNow);
  db.prepare(`
    INSERT INTO research_space_admins (user_id, added_by, created_at)
    VALUES ('admin-c14', 'admin-c14', ?)
  `).run(fixedNow);
  insertProfessor('prof-c14', 'prof-user-c14', '张教授');
  insertProfessor('project-prof-c14', 'project-prof-user-c14', '李教授');
  insertProfessor('failure-prof-c14', 'failure-prof-user-c14', '王教授');
});

after(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('recruitment create/update/replay/end/withdraw maintains one entry and preserves all manual content', async () => {
  const { documentId } = getOrCreateProfessorDocument('prof-c14', 'admin-c14');
  const edit = getPageEditInfo(documentId, 'prof-user-c14');
  const config = structuredClone(edit.pageConfig) as { doc: { content: Array<Record<string, unknown>> } };
  const recruitmentHeading = config.doc.content.findIndex((node) =>
    node.type === 'heading' && textContent(node) === '在研课题与本科生招募');
  const manualParagraphs = Array.from({ length: 40 }, (_, index) => ({
    type: 'paragraph',
    content: [{ type: 'text', text: `人工成果-${index}-不得改动` }],
  }));
  config.doc.content.splice(recruitmentHeading, 0, ...manualParagraphs);
  const manualMarkdown = Array.from({ length: 40 }, (_, index) => `人工成果-${index}-不得改动`)
    .join('\n\n\n\n');
  const content = edit.content
    .replace('## 在研课题与本科生招募', `${manualMarkdown}\n\n\n\n## 在研课题与本科生招募`)
    .replace('## 联系方式\n', '## 联系方式\n\n人工联系备注\n');
  const saved = await savePageWithMerge({
    pageId: documentId,
    userId: 'prof-user-c14',
    baseRevNo: edit.baseRevNo,
    draftContent: content,
    pageType: 'universal',
    pageConfig: config,
  });
  assert.equal(saved.code, 0);
  const manualMarkdownSnapshot = outsideRecruitmentMarkdown(loadPage(documentId).content);
  const manualDocSnapshot = outsideRecruitmentDoc(documentId);

  const draft = createRecruitment({
    professorId: 'prof-c14',
    title: '原始招募标题',
    summary: '原始简介',
    requirements: '会 TypeScript',
    neededRoles: ['frontend'],
    deadlineAt: '2026-12-01',
  }, 'prof-user-c14');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM research_domain_events WHERE aggregate_id = ?')
    .get(draft.id) && (db.prepare('SELECT COUNT(*) AS count FROM research_domain_events WHERE aggregate_id = ?')
    .get(draft.id) as { count: number }).count, 0);
  const published = publishRecruitment(draft.id, 'prof-user-c14');
  assert.deepEqual(await runResearchDocumentSyncCycle(), { processed: 1, failed: 0, rescheduled: 0 });

  let page = loadPage(documentId);
  assert.match(page.content, /原始招募标题/);
  assert.match(page.content, new RegExp(`/research#/projects\\?recruitment=${draft.id}`));
  assert.equal(page.content.match(/原始招募标题/g)?.length, 1);
  assert.equal(outsideRecruitmentMarkdown(page.content), manualMarkdownSnapshot);
  assert.equal(outsideRecruitmentDoc(documentId), manualDocSnapshot);
  assert.deepEqual(sourceBlocks(documentId, 'recruitments').map((block) => [block.sourceType, block.sourceId]), [
    ['recruitment', draft.id],
  ]);

  const event = db.prepare('SELECT id FROM research_domain_events WHERE aggregate_id = ? AND event_type = ?')
    .get(draft.id, 'recruitment.published') as { id: string };
  const revBeforeReplay = page.latestRevNo;
  db.prepare("UPDATE research_domain_events SET status = 'pending', processed_at = NULL, available_at = ? WHERE id = ?")
    .run(new Date(0).toISOString(), event.id);
  assert.deepEqual(await runResearchDocumentSyncCycle(), { processed: 1, failed: 0, rescheduled: 0 });
  page = loadPage(documentId);
  assert.equal(page.latestRevNo, revBeforeReplay);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM research_sync_logs WHERE event_id = ?')
    .get(event.id) as { count: number }).count, 1);
  assert.equal((db.prepare('SELECT result FROM research_sync_logs WHERE event_id = ?')
    .get(event.id) as { result: string }).result, 'skipped');

  const updated = updateRecruitment(draft.id, {
    expectedVersion: published.version,
    title: '修改后的招募标题',
    summary: '修改后的简介',
  }, 'prof-user-c14');
  await runResearchDocumentSyncCycle();
  page = loadPage(documentId);
  assert.doesNotMatch(page.content, /原始招募标题/);
  assert.equal(page.content.match(/修改后的招募标题/g)?.length, 1);
  assert.equal(sourceBlocks(documentId, 'recruitments').length, 1);
  assert.equal(sourceBlocks(documentId, 'recruitments')[0].sourceVersion, updated.version);
  assert.equal(outsideRecruitmentMarkdown(page.content), manualMarkdownSnapshot);
  assert.equal(outsideRecruitmentDoc(documentId), manualDocSnapshot);

  endRecruitment(draft.id, 'prof-user-c14');
  await runResearchDocumentSyncCycle();
  assert.match(loadPage(documentId).content, /已结束/);

  const withdrawnDraft = createRecruitment({
    professorId: 'prof-c14', title: '即将撤回的招募',
  }, 'prof-user-c14');
  publishRecruitment(withdrawnDraft.id, 'prof-user-c14');
  await runResearchDocumentSyncCycle();
  assert.match(loadPage(documentId).content, /即将撤回的招募/);
  withdrawRecruitment(withdrawnDraft.id, 'prof-user-c14');
  await runResearchDocumentSyncCycle();
  page = loadPage(documentId);
  assert.doesNotMatch(page.content, /即将撤回的招募/);
  assert.equal(sourceBlocks(documentId, 'recruitments').length, 1);
  assert.equal(outsideRecruitmentMarkdown(page.content), manualMarkdownSnapshot);
  assert.equal(outsideRecruitmentDoc(documentId), manualDocSnapshot);
});

test('active project event safely creates the missing document/managed section and keeps public ACL read-only', async () => {
  db.prepare(`
    INSERT INTO pages (id, space_id, title, content, editor_id, visibility, page_type, updated_at)
    VALUES ('page-open-project-c14', 'space-c14', '初始项目', '',
            'admin-c14', 'public', 'universal', ?)
  `).run(fixedNow);
  const project = createProject({
    title: '初始项目',
    summary: '项目简介',
    status: 'active',
    pageId: 'page-open-project-c14',
    professors: [{ professorId: 'project-prof-c14', role: 'lead' }],
  }, 'admin-c14');
  assert.equal(getProfessorDocument('project-prof-c14', 'student-c14').state, 'missing');
  await runResearchDocumentSyncCycle();
  const target = getProfessorDocument('project-prof-c14', 'student-c14');
  assert.equal(target.state, 'ready');
  assert.equal(target.clickable, true);
  assert.equal(target.canEdit, false);
  const page = loadPage(target.pageId!);
  assert.match(page.content, /## 开放项目/);
  assert.match(page.content, /初始项目/);
  assert.match(page.content, /\/space\/space-c14\/page\/page-open-project-c14/);
  assert.equal(page.content.match(/初始项目/g)?.length, 1);
  assert.equal(sourceBlocks(page.id, 'projects')[0].sourceId, project.id);
  assert.equal((db.prepare(`
    SELECT COUNT(*) AS count FROM research_managed_sections
     WHERE professor_id = ? AND section_key IN ('recruitments', 'projects')
  `).get('project-prof-c14') as { count: number }).count, 2);
  const space = mapSpace(getSpaceRow(page.spaceId)!);
  assert.equal(canViewPage(page, space, 'student-c14', getGrantedPageIds('student-c14')), true);
  assert.equal(canEditPage(page, space, 'student-c14'), false);

  db.prepare("DELETE FROM research_managed_sections WHERE professor_id = ? AND section_key = 'projects'")
    .run('project-prof-c14');
  const renamed = updateProject(project.id, {
    expectedVersion: project.version,
    title: '修改后的项目',
  }, 'admin-c14');
  await runResearchDocumentSyncCycle();
  assert.match(loadPage(page.id).content, /修改后的项目/);
  assert.doesNotMatch(loadPage(page.id).content, /初始项目/);
  assert.equal((db.prepare(`
    SELECT COUNT(*) AS count FROM research_managed_sections
     WHERE professor_id = ? AND section_key = 'projects'
  `).get('project-prof-c14') as { count: number }).count, 1);

  const linkedRecruitment = createRecruitment({
    professorId: 'project-prof-c14',
    projectId: project.id,
    title: '初始项目招募',
  }, 'admin-c14');
  publishRecruitment(linkedRecruitment.id, 'admin-c14');
  {
    const cycle = await runResearchDocumentSyncCycle();
    assert.equal(cycle.failed, 0);
    assert.equal(cycle.rescheduled, 0);
    assert.ok(cycle.processed >= 2, 'both lifecycle events are consumed; additive projection repairs may also run');
  }
  assert.equal(loadPage(page.id).content.match(/修改后的项目/g)?.length, 1);
  assert.deepEqual(sourceBlocks(page.id, 'projects').map((block) => block.sourceId), [project.id]);

  endRecruitment(linkedRecruitment.id, 'admin-c14');
  {
    const cycle = await runResearchDocumentSyncCycle();
    assert.equal(cycle.failed, 0);
    assert.equal(cycle.rescheduled, 0);
    assert.ok(cycle.processed >= 2, 'both lifecycle events are consumed; additive projection repairs may also run');
  }
  assert.doesNotMatch(loadPage(page.id).content, /修改后的项目/);
  assert.doesNotMatch(loadPage(page.id).content, /## 开放项目/);
  assert.equal(sourceBlocks(page.id, 'projects').length, 0);

  const completed = updateProject(project.id, {
    expectedVersion: (db.prepare('SELECT version FROM research_projects WHERE id=?').get(project.id) as {version:number}).version,
    status: 'completed',
  }, 'admin-c14');
  await runResearchDocumentSyncCycle();
  assert.doesNotMatch(loadPage(page.id).content, /修改后的项目/);
  assert.equal(sourceBlocks(page.id, 'projects').length, 0);

  db.prepare(`
    INSERT INTO pages (id, space_id, title, content, editor_id, visibility, page_type, updated_at)
    VALUES ('page-cancelled-project-c14', 'space-c14', '即将取消的项目', '',
            'admin-c14', 'public', 'universal', ?)
  `).run(fixedNow);
  const cancelledProject = createProject({
    title: '即将取消的项目',
    status: 'active',
    pageId: 'page-cancelled-project-c14',
    professors: [{ professorId: 'project-prof-c14', role: 'lead' }],
  }, 'admin-c14');
  await runResearchDocumentSyncCycle();
  assert.match(loadPage(page.id).content, /即将取消的项目/);
  updateProject(cancelledProject.id, {
    expectedVersion: cancelledProject.version,
    status: 'cancelled',
  }, 'admin-c14');
  await runResearchDocumentSyncCycle();
  assert.doesNotMatch(loadPage(page.id).content, /即将取消的项目/);
  assert.deepEqual(sourceBlocks(page.id, 'projects').map((block) => block.sourceId), []);
  assert.equal(completed.status, 'completed');
});

test('invalid managed boundary fails closed, preserves the document, and succeeds after explicit repair/retry', async () => {
  const { documentId } = getOrCreateProfessorDocument('failure-prof-c14', 'admin-c14');
  const edit = getPageEditInfo(documentId, 'failure-prof-user-c14');
  const config = structuredClone(edit.pageConfig) as { doc: { content: Array<Record<string, unknown>> } };
  const duplicateNode = {
    type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '在研课题与本科生招募' }],
  };
  config.doc.content.push(duplicateNode, {
    type: 'paragraph', content: [{ type: 'text', text: '人工故障现场不得丢失' }],
  });
  const duplicateMarkdown = '\n## 在研课题与本科生招募\n\n人工故障现场不得丢失\n';
  const corruptSave = await savePageWithMerge({
    pageId: documentId,
    userId: 'failure-prof-user-c14',
    baseRevNo: edit.baseRevNo,
    draftContent: `${edit.content}${duplicateMarkdown}`,
    pageType: 'universal',
    pageConfig: config,
  });
  assert.equal(corruptSave.code, 0);
  const beforeFailure = loadPage(documentId);
  const beforeContent = beforeFailure.content;
  const beforeConfig = JSON.stringify(beforeFailure.pageConfig);
  const beforeRev = beforeFailure.latestRevNo;

  const draft = createRecruitment({ professorId: 'failure-prof-c14', title: '失败测试招募' }, 'failure-prof-user-c14');
  publishRecruitment(draft.id, 'failure-prof-user-c14');
  const cycle = await runResearchDocumentSyncCycle();
  assert.deepEqual(cycle, { processed: 0, failed: 1, rescheduled: 0 });
  const afterFailure = loadPage(documentId);
  assert.equal(afterFailure.content, beforeContent);
  assert.equal(JSON.stringify(afterFailure.pageConfig), beforeConfig);
  assert.equal(afterFailure.latestRevNo, beforeRev);
  const event = db.prepare('SELECT id, status FROM research_domain_events WHERE aggregate_id = ?')
    .get(draft.id) as { id: string; status: string };
  assert.equal(event.status, 'failed');
  const failedLog = listResearchSyncLogs({ page: 1, pageSize: 20, professorId: 'failure-prof-c14' }).items[0];
  assert.equal(failedLog.result, 'failed');
  assert.equal(failedLog.errorCode, 'SYNC_FAILED');
  assert.equal(failedLog.idempotencyKey, `${event.id}:failure-prof-c14:recruitments`);

  const repair = getPageEditInfo(documentId, 'failure-prof-user-c14');
  const repairedConfig = structuredClone(repair.pageConfig) as { doc: { content: Array<Record<string, unknown>> } };
  const duplicateIndex = repairedConfig.doc.content.map(textContent).lastIndexOf('在研课题与本科生招募');
  repairedConfig.doc.content.splice(duplicateIndex, 2);
  const repaired = await savePageWithMerge({
    pageId: documentId,
    userId: 'failure-prof-user-c14',
    baseRevNo: repair.baseRevNo,
    draftContent: repair.content.replace(duplicateMarkdown, ''),
    pageType: 'universal',
    pageConfig: repairedConfig,
  });
  assert.equal(repaired.code, 0);
  retryResearchSyncEvent(event.id);
  assert.deepEqual(await runResearchDocumentSyncCycle(), { processed: 1, failed: 0, rescheduled: 0 });
  assert.match(loadPage(documentId).content, /失败测试招募/);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM research_sync_logs WHERE event_id = ?')
    .get(event.id) as { count: number }).count, 1);
  assert.equal((db.prepare('SELECT result FROM research_sync_logs WHERE event_id = ?')
    .get(event.id) as { result: string }).result, 'succeeded');
});

test('sync cycle requires both configured identifiers before touching recoverable work', async () => {
  db.prepare(`
    INSERT INTO research_recruitments
      (id, professor_id, title, deadline_at, status, published_at, version,
       created_at, updated_at, created_by)
    VALUES ('recruitment-config-gate', 'prof-c14', 'Expired before configuration',
            '2026-01-01', 'published', ?, 1, ?, ?, 'admin-c14')
  `).run(fixedNow, fixedNow, fixedNow);
  db.prepare(`
    INSERT INTO research_domain_events
      (id, event_type, aggregate_type, aggregate_id, aggregate_version, professor_id,
       operation, status, attempt_count, available_at, created_at)
    VALUES
      ('event-config-pending', 'professor.renamed', 'professor', 'prof-c14', 1,
       'prof-c14', 'rename', 'pending', 0, ?, ?),
      ('event-config-leased', 'professor.renamed', 'professor', 'prof-c14', 2,
       'prof-c14', 'rename', 'processing', 1, ?, ?)
  `).run(new Date(0).toISOString(), fixedNow, new Date(0).toISOString(), fixedNow);
  const originalSpace = process.env.RESEARCH_PROFESSOR_SPACE_ID;
  const originalActor = process.env.RESEARCH_SYNC_ACTOR_USER_ID;
  try {
    delete process.env.RESEARCH_PROFESSOR_SPACE_ID;
    assert.deepEqual(await runResearchDocumentSyncCycle({ at: fixedNow }), {
      processed: 0, failed: 0, rescheduled: 0,
    });
    process.env.RESEARCH_PROFESSOR_SPACE_ID = originalSpace!;
    delete process.env.RESEARCH_SYNC_ACTOR_USER_ID;
    assert.deepEqual(await runResearchDocumentSyncCycle({ at: fixedNow }), {
      processed: 0, failed: 0, rescheduled: 0,
    });
    assert.equal((db.prepare("SELECT status FROM research_domain_events WHERE id='event-config-pending'")
      .get() as { status: string }).status, 'pending');
    assert.equal((db.prepare("SELECT status FROM research_domain_events WHERE id='event-config-leased'")
      .get() as { status: string }).status, 'processing');
    assert.equal((db.prepare("SELECT status FROM research_recruitments WHERE id='recruitment-config-gate'")
      .get() as { status: string }).status, 'published');
  } finally {
    process.env.RESEARCH_PROFESSOR_SPACE_ID = originalSpace!;
    process.env.RESEARCH_SYNC_ACTOR_USER_ID = originalActor!;
    db.prepare("DELETE FROM research_domain_events WHERE id IN ('event-config-pending','event-config-leased')")
      .run();
    db.prepare("DELETE FROM research_recruitments WHERE id='recruitment-config-gate'").run();
  }
});

test('out-of-scope projection repairs fail once without repair-event churn', async () => {
  db.prepare('INSERT INTO teams(id,name) VALUES(?,?)').run('outside-team-c14', 'Outside');
  db.prepare(`
    INSERT INTO spaces(id,team_id,name,visibility,updated_at,is_personal)
    VALUES ('space-outside-c14','outside-team-c14','Outside','public',?,0)
  `).run(fixedNow);
  db.prepare(`
    INSERT INTO pages(id,space_id,title,content,editor_id,visibility,page_type,updated_at)
    VALUES ('page-outside-project-c14','space-outside-c14','Outside project','## 开放项目',
            'admin-c14','public','universal',?)
  `).run(fixedNow);
  db.prepare('INSERT INTO users(id,name) VALUES(?,?)').run('outside-binding-prof-user-c14', 'Outside Professor');
  pinTestSessionsForAllUsers();
  db.prepare(`
    INSERT INTO research_professors(id,user_id,name,created_at,updated_at,created_by,updated_by)
    VALUES ('outside-binding-prof-c14','outside-binding-prof-user-c14','Outside Binding',
            ?,?, 'admin-c14','admin-c14')
  `).run(fixedNow, fixedNow);
  db.prepare(`
    INSERT INTO research_professor_document_bindings
      (professor_id,document_id,status,created_at,updated_at,created_by)
    VALUES ('outside-binding-prof-c14','page-outside-project-c14','active',?,?,'admin-c14')
  `).run(fixedNow, fixedNow);

  const first = await runResearchDocumentSyncCycle({ at: fixedNow });
  assert.equal(first.failed, 1);
  assert.equal((db.prepare(`
    SELECT COUNT(*) AS count FROM research_domain_events
     WHERE professor_id='outside-binding-prof-c14'
       AND operation='recruitment.reconcile-open-projects'
  `).get() as { count: number }).count, 1);

  const second = await runResearchDocumentSyncCycle({ at: fixedNow });
  assert.deepEqual(second, { processed: 0, failed: 0, rescheduled: 0 });
  assert.equal((db.prepare(`
    SELECT COUNT(*) AS count FROM research_domain_events
     WHERE professor_id='outside-binding-prof-c14'
       AND operation='recruitment.reconcile-open-projects'
  `).get() as { count: number }).count, 1);

  db.prepare("UPDATE pages SET content='## 项目与竞赛动态' WHERE id='page-outside-project-c14'").run();
  db.prepare(`
    INSERT INTO research_projects(id,title,status,version,created_at,updated_at,created_by,updated_by)
    VALUES ('failed-repair-project-c14','Failed repair project','active',1,?,?, 'admin-c14','admin-c14')
  `).run(fixedNow, fixedNow);
  db.prepare(`
    INSERT INTO research_project_professors(project_id,professor_id,role,sort_order,created_at)
    VALUES ('failed-repair-project-c14','outside-binding-prof-c14','lead',0,?)
  `).run(fixedNow);
  assert.equal((db.prepare(`
    SELECT status FROM research_domain_events
     WHERE professor_id='outside-binding-prof-c14'
       AND operation='recruitment.reconcile-open-projects'
  `).get() as { status: string }).status, 'failed');
  assert.equal(enqueueOpenProjectProjectionRepairs(db, fixedNow), 0);
  assert.equal((db.prepare(`
    SELECT COUNT(*) AS count FROM research_domain_events
     WHERE professor_id='outside-binding-prof-c14'
       AND operation='recruitment.reconcile-open-projects'
  `).get() as { count: number }).count, 1);
});
