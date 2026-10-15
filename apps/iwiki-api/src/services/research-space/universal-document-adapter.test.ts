import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const testDataDir = mkdtempSync(join(tmpdir(), 'iwiki-document-adapter-'));
process.env.IWIKI_DATA_DIR = testDataDir;
process.env.RESEARCH_PROFESSOR_SPACE_ID = 'space_research';
process.env.RESEARCH_SYNC_ACTOR_USER_ID = 'user_sync';

const { db, initSchema } = await import('../../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
const { createPage } = await import('../page-create.js');
const { getPageEditInfo, savePageWithMerge } = await import('../collab/collab-service.js');
const { trashPageRecursive } = await import('../page-delete.js');
const { canEditPage, canViewPage, getGrantedPageIds, getSpaceRow, mapPage, mapSpace } =
  await import('../permission.js');
const {
  addResearchSpaceAdmin,
  bindProfessorDocument,
  getOrCreateProfessorDocument,
  getProfessorDocument,
  removeResearchSpaceAdmin,
  replaceManagedSection,
} = await import('./universal-document-adapter.js');
const { ResearchSpaceError } = await import('./errors.js');
const { default: express } = await import('express');
const { default: researchSpaceRoutes } = await import('../../routes/research-space.js');

const now = '2026-10-04T00:00:00.000Z';

function insertProfessor(id: string, userId: string | null, name: string) {
  db.prepare(
    `INSERT INTO research_professors
      (id, user_id, name, created_at, updated_at, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, 'user_admin', 'user_admin')`,
  ).run(id, userId, name, now, now);
}

function loadPage(pageId: string) {
  return mapPage(db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as Parameters<
    typeof mapPage
  >[0]);
}

function textContent(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const node = value as { text?: unknown; content?: unknown };
  return (typeof node.text === 'string' ? node.text : '') +
    (Array.isArray(node.content) ? node.content.map(textContent).join('') : '');
}

before(() => {
  initSchema();
  const insertUser = db.prepare('INSERT INTO users (id, name) VALUES (?, ?)');
  for (const [id, name] of [
    ['user_admin', 'Research Admin'],
    ['user_admin_2', 'Second Admin'],
    ['user_professor', 'Professor One'],
    ['user_other_professor', 'Professor Two'],
    ['user_student', 'Student'],
    ['user_sync', 'Sync Actor'],
    ['user_manager', 'Professor Manager'],
  ]) insertUser.run(id, name);
  pinTestSessionsForAllUsers();
  db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team_research', 'Research');
  db.prepare(
    `INSERT INTO spaces
      (id, team_id, name, visibility, updated_at, is_personal, member_access)
     VALUES ('space_research', 'team_research', 'Research Space', 'public', ?, 0, 'viewer')`,
  ).run(now);
  // Deliberately make the unrelated professor a team admin. The bound-document
  // ACL must still deny edit even though generic Page ACL would normally grant it.
  db.prepare(
    `INSERT INTO team_members (team_id, user_id, role, joined_at, added_by)
     VALUES ('team_research', 'user_other_professor', 'admin', ?, 'user_admin')`,
  ).run(now);
  db.prepare(
    `INSERT INTO research_space_admins (user_id, added_by, created_at)
     VALUES ('user_admin', 'user_admin', ?)`,
  ).run(now);
  db.prepare(`
    INSERT INTO research_space_role_memberships (user_id, role, added_by, created_at)
    VALUES ('user_manager', 'professor_manager', 'user_admin', ?)
  `).run(now);
  insertProfessor('professor_one', 'user_professor', '张教授');
  insertProfessor('professor_two', 'user_other_professor', '李教授');
  insertProfessor('professor_three', null, '王教授');
  insertProfessor('professor_four', null, '赵教授');
});

after(() => {
  db.close();
  rmSync(testDataDir, { recursive: true, force: true });
});

test('generic Page create behavior remains unchanged outside professor bindings', () => {
  const page = createPage({
    actorUserId: 'user_admin',
    spaceId: 'space_research',
    title: '普通文档',
  });
  assert.equal(page.visibility, 'private');
  assert.equal(page.permissionMode, 'custom');
  assert.equal(page.editorId, 'user_admin');
  // The narrow research ACL must not alter ordinary Page team-admin semantics.
  assert.equal(
    canEditPage(page, mapSpace(getSpaceRow(page.spaceId)!), 'user_other_professor'),
    true,
  );
});

test('getOrCreate is idempotent, stores pageId only, and enforces the professor ACL', () => {
  const first = getOrCreateProfessorDocument('professor_one', 'user_admin');
  const second = getOrCreateProfessorDocument('professor_one', 'user_admin');
  assert.equal(second.documentId, first.documentId);

  const binding = db.prepare(
    'SELECT * FROM research_professor_document_bindings WHERE professor_id = ?',
  ).get('professor_one') as Record<string, unknown>;
  assert.equal(binding.document_id, first.documentId);
  assert.equal('url' in binding, false);
  assert.equal('space_id' in binding, false);

  const page = loadPage(first.documentId);
  assert.equal(page.pageType, 'universal');
  assert.equal(page.editorMode, 'block');
  assert.equal(page.collabMode, 'normal');
  assert.equal(page.allowAllEdit, false);
  assert.equal(page.visibility, 'public');
  const space = mapSpace(getSpaceRow(page.spaceId)!);

  assert.equal(canEditPage(page, space, 'user_admin'), true);
  assert.equal(canEditPage(page, space, 'user_professor'), true);
  assert.equal(canEditPage(page, space, 'user_sync'), true);
  assert.equal(canEditPage(page, space, 'user_other_professor'), false);
  assert.equal(canEditPage(page, space, 'user_student'), false);
  assert.equal(
    canViewPage(page, space, 'user_student', getGrantedPageIds('user_student')),
    true,
  );

  // Even a stale/accidental explicit Page editor grant cannot widen the bound
  // document's research identity allow-list.
  db.prepare('INSERT OR IGNORE INTO page_editors (page_id, user_id) VALUES (?, ?)')
    .run(page.id, 'user_other_professor');
  assert.equal(canEditPage(loadPage(page.id), space, 'user_other_professor'), false);
  assert.throws(
    () => getPageEditInfo(page.id, 'user_other_professor'),
    (error: unknown) => (error as { status?: number }).status === 403,
  );

  assert.deepEqual(getProfessorDocument('professor_one', 'user_student'), {
    state: 'ready',
    clickable: true,
    pageId: page.id,
    spaceId: 'space_research',
    href: `/space/space_research/page/${page.id}`,
    canEdit: false,
  });
});

test('professor_manager can provision or bind documents without gaining document edit access', () => {
  const provisioned = getOrCreateProfessorDocument('professor_three', 'user_manager');
  assert.equal(getProfessorDocument('professor_three', 'user_manager').state, 'ready');
  assert.equal(getProfessorDocument('professor_three', 'user_manager').canEdit, false);

  const template = '# 赵教授\n\n## 在研课题与本科生招募\n\n暂无公开信息\n\n## 项目与竞赛动态\n\n暂无公开信息\n';
  const existing = createPage({
    actorUserId: 'user_manager',
    spaceId: 'space_research',
    title: '赵教授',
    visibility: 'public',
    editorMode: 'block',
    collabMode: 'normal',
    pageType: 'universal',
    content: template,
    pageConfig: {
      doc: {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '赵教授' }] },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '在研课题与本科生招募' }] },
          { type: 'paragraph', content: [{ type: 'text', text: '暂无公开信息' }] },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '项目与竞赛动态' }] },
          { type: 'paragraph', content: [{ type: 'text', text: '暂无公开信息' }] },
        ],
      },
    },
  });
  assert.deepEqual(bindProfessorDocument('professor_four', existing.id, 'user_manager'), { documentId: existing.id });
  assert.equal(getProfessorDocument('professor_four', 'user_manager').canEdit, false);
  assert.notEqual(provisioned.documentId, existing.id);
});

test('managed section replacement preserves manual content and updates by stable source identity', async () => {
  const { documentId } = getOrCreateProfessorDocument('professor_one', 'user_admin');
  const edit = getPageEditInfo(documentId, 'user_professor');
  const config = structuredClone(edit.pageConfig) as {
    doc: { type: string; content: Array<Record<string, unknown>> };
  };
  const achievementIndex = config.doc.content.findIndex((node) =>
    node.type === 'heading' && textContent(node) === '代表成果',
  );
  config.doc.content.splice(achievementIndex + 1, 1, {
    type: 'paragraph',
    content: [{ type: 'text', text: '这是一段人工成果，必须保留。' }],
  });
  const manualContent = edit.content.replace(
    '## 代表成果\n\n',
    '## 代表成果\n\n这是一段人工成果，必须保留。\n\n',
  );
  const manualSave = await savePageWithMerge({
    pageId: documentId,
    userId: 'user_professor',
    baseRevNo: edit.baseRevNo,
    draftContent: manualContent,
    pageType: 'universal',
    pageConfig: config,
  });
  assert.equal(manualSave.code, 0);

  const first = await replaceManagedSection({
    professorId: 'professor_one',
    sectionKey: 'recruitments',
    actorUserId: 'user_sync',
    sourceWatermark: 'recruitment-v1',
    blocks: [{
      sourceType: 'recruitment',
      sourceId: 'recruitment_1',
      sourceVersion: 1,
      nodes: [
        { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: '本科生科研招募' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '查看详情', marks: [{ type: 'link', attrs: { href: '/research/recruitments/recruitment_1' } }] },
          ],
        },
      ],
    }],
  });
  assert.equal(first.status, 'updated');
  assert.deepEqual(first.sourceKeys, ['recruitment:recruitment_1']);

  const afterFirst = loadPage(documentId);
  assert.match(afterFirst.content, /这是一段人工成果，必须保留。/);
  assert.match(afterFirst.content, /\/research\/recruitments\/recruitment_1/);
  assert.match(textContent(afterFirst.pageConfig!.doc), /这是一段人工成果，必须保留。/);
  const metadata = afterFirst.pageConfig!.researchManagedSections as {
    sections: { recruitments: { blocks: Array<{ sourceType: string; sourceId: string }> } };
  };
  assert.deepEqual(metadata.sections.recruitments.blocks.map((block) => ({
    sourceType: block.sourceType,
    sourceId: block.sourceId,
  })), [{ sourceType: 'recruitment', sourceId: 'recruitment_1' }]);

  const revAfterFirst = afterFirst.latestRevNo;
  const second = await replaceManagedSection({
    professorId: 'professor_one',
    sectionKey: 'recruitments',
    actorUserId: 'user_sync',
    sourceWatermark: 'recruitment-v1-replayed',
    blocks: [{
      sourceType: 'recruitment',
      sourceId: 'recruitment_1',
      sourceVersion: 1,
      nodes: [
        { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: '本科生科研招募' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '查看详情', marks: [{ type: 'link', attrs: { href: '/research/recruitments/recruitment_1' } }] },
          ],
        },
      ],
    }],
  });
  assert.equal(second.status, 'skipped');
  assert.equal(loadPage(documentId).latestRevNo, revAfterFirst);

  const updated = await replaceManagedSection({
    professorId: 'professor_one',
    sectionKey: 'recruitments',
    actorUserId: 'user_sync',
    blocks: [{
      sourceType: 'recruitment',
      sourceId: 'recruitment_1',
      sourceVersion: 2,
      nodes: [{
        type: 'paragraph',
        content: [{ type: 'text', text: '原条目已更新，不会追加重复条目。' }],
      }],
    }],
  });
  assert.equal(updated.status, 'updated');
  const afterUpdate = loadPage(documentId);
  assert.equal((afterUpdate.content.match(/原条目已更新/g) ?? []).length, 1);
  assert.doesNotMatch(afterUpdate.content, /本科生科研招募/);
  assert.match(afterUpdate.content, /这是一段人工成果，必须保留。/);

  await assert.rejects(
    replaceManagedSection({
      professorId: 'professor_one',
      sectionKey: 'recruitments',
      actorUserId: 'user_sync',
      blocks: [
        { sourceType: 'recruitment', sourceId: 'same', nodes: [{ type: 'paragraph' }] },
        { sourceType: 'recruitment', sourceId: 'same', nodes: [{ type: 'paragraph' }] },
      ],
    }),
    (error: unknown) => error instanceof ResearchSpaceError && error.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    replaceManagedSection({
      professorId: 'professor_one',
      sectionKey: 'recruitments',
      actorUserId: 'user_admin',
      blocks: [{ sourceType: 'recruitment', sourceId: 'admin_attempt', nodes: [{ type: 'paragraph' }] }],
    }),
    (error: unknown) => error instanceof ResearchSpaceError && error.code === 'FORBIDDEN',
  );
});

test('binding an existing universal document preserves its manual body', () => {
  for (const visibility of ['private', 'restricted'] as const) {
    const nonPublicPage = createPage({
      actorUserId: 'user_admin',
      spaceId: 'space_research',
      title: `Non-public professor document (${visibility})`,
      visibility,
      editorMode: 'block',
      collabMode: 'normal',
      pageType: 'universal',
    });
    assert.throws(
      () => bindProfessorDocument('professor_two', nonPublicPage.id, 'user_admin'),
      (error: unknown) =>
        error instanceof ResearchSpaceError && error.code === 'DOCUMENT_PERMISSION_SYNC_FAILED',
    );
    const bindingCount = db.prepare(
      'SELECT COUNT(*) AS count FROM research_professor_document_bindings WHERE professor_id = ?',
    ).get('professor_two') as { count: number };
    assert.equal(bindingCount.count, 0);
  }

  const content = '# 李教授\n\n## 在研课题与本科生招募\n\n已有人工正文\n\n## 项目与竞赛动态\n\n暂无公开信息\n';
  const page = createPage({
    actorUserId: 'user_admin',
    spaceId: 'space_research',
    title: '李教授',
    visibility: 'public',
    editorMode: 'block',
    collabMode: 'normal',
    pageType: 'universal',
    content,
    pageConfig: {
      doc: {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '李教授' }] },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '在研课题与本科生招募' }] },
          { type: 'paragraph', content: [{ type: 'text', text: '已有人工正文' }] },
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '项目与竞赛动态' }] },
          { type: 'paragraph', content: [{ type: 'text', text: '暂无公开信息' }] },
        ],
      },
    },
  });
  assert.deepEqual(bindProfessorDocument('professor_two', page.id, 'user_admin'), {
    documentId: page.id,
  });
  assert.equal(loadPage(page.id).content, content);
  assert.equal(getProfessorDocument('professor_two', 'user_other_professor').canEdit, true);
  assert.equal(getProfessorDocument('professor_two', 'user_professor').canEdit, false);
  assert.deepEqual(getProfessorDocument('professor_two', 'user_student'), {
    state: 'ready',
    clickable: true,
    pageId: page.id,
    spaceId: 'space_research',
    href: `/space/space_research/page/${page.id}`,
    canEdit: false,
  });

  db.prepare('UPDATE pages SET visibility = ? WHERE id = ?').run('restricted', page.id);
  assert.deepEqual(getProfessorDocument('professor_two', 'user_student'), {
    state: 'unavailable',
    clickable: false,
    pageId: page.id,
    spaceId: 'space_research',
    href: null,
    canEdit: false,
  });
  assert.equal((db.prepare(
    'SELECT status FROM research_professor_document_bindings WHERE professor_id = ?',
  ).get('professor_two') as { status: string }).status, 'unavailable');

  db.prepare('UPDATE pages SET visibility = ? WHERE id = ?').run('public', page.id);
  assert.equal(getProfessorDocument('professor_two', 'user_student').state, 'ready');
});

test('GET professor document requires authentication and returns the direct DTO', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/research-space', researchSpaceRoutes);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listeningServer = app.listen(0, '127.0.0.1', () => resolve(listeningServer));
  });

  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/api/research-space/professors/professor_two/document`;

    const unauthenticated = await fetch(url, { headers: { Connection: 'close' } });
    assert.equal(unauthenticated.status, 401);
    assert.deepEqual(await unauthenticated.json(), { error: '未登录' });

    const response = await fetch(url, {
      headers: { Authorization: 'Bearer user_student', Connection: 'close' },
    });
    assert.equal(response.status, 200);
    const body = await response.json() as Record<string, unknown>;
    assert.equal('document' in body, false);
    assert.deepEqual(body, getProfessorDocument('professor_two', 'user_student'));
    assert.equal(body.canEdit, false);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('research administrator grants reconcile to Page ACL and removal revokes them', () => {
  const { documentId } = getOrCreateProfessorDocument('professor_one', 'user_admin');
  addResearchSpaceAdmin('user_admin_2', 'user_admin');
  assert.equal(getProfessorDocument('professor_one', 'user_admin_2').canEdit, true);
  assert.equal(
    Boolean(db.prepare('SELECT 1 FROM page_editors WHERE page_id = ? AND user_id = ?')
      .get(documentId, 'user_admin_2')),
    true,
  );

  removeResearchSpaceAdmin('user_admin_2', 'user_admin');
  assert.equal(getProfessorDocument('professor_one', 'user_admin_2').canEdit, false);
  assert.equal(
    Boolean(db.prepare('SELECT 1 FROM page_editors WHERE page_id = ? AND user_id = ?')
      .get(documentId, 'user_admin_2')),
    false,
  );
});

test('managed section boundary errors fail closed without changing the page', async () => {
  const target = getProfessorDocument('professor_two', 'user_other_professor');
  assert.equal(target.state, 'ready');
  const edit = getPageEditInfo(target.pageId!, 'user_other_professor');
  const config = structuredClone(edit.pageConfig) as {
    doc: { content: Array<Record<string, unknown>> };
  };
  config.doc.content.push(
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '项目与竞赛动态' }] },
    { type: 'paragraph', content: [{ type: 'text', text: '重复边界' }] },
  );
  const saved = await savePageWithMerge({
    pageId: target.pageId!,
    userId: 'user_other_professor',
    baseRevNo: edit.baseRevNo,
    draftContent: `${edit.content}\n## 项目与竞赛动态\n\n重复边界\n`,
    pageType: 'universal',
    pageConfig: config,
  });
  assert.equal(saved.code, 0);
  const before = loadPage(target.pageId!);

  await assert.rejects(
    replaceManagedSection({
      professorId: 'professor_two',
      sectionKey: 'projects',
      actorUserId: 'user_sync',
      blocks: [{
        sourceType: 'project',
        sourceId: 'project_1',
        nodes: [{ type: 'paragraph', content: [{ type: 'text', text: '不应写入' }] }],
      }],
    }),
    (error: unknown) =>
      error instanceof ResearchSpaceError &&
      error.code === 'SYNC_FAILED' &&
      error.details?.reason === 'MANAGED_SECTION_BOUNDARY_INVALID',
  );
  const afterFailure = loadPage(target.pageId!);
  assert.equal(afterFailure.content, before.content);
  assert.deepEqual(afterFailure.pageConfig, before.pageConfig);
  assert.equal(afterFailure.latestRevNo, before.latestRevNo);
});

test('soft-deleted binding fails closed and getOrCreate never creates a second document', () => {
  const { documentId } = getOrCreateProfessorDocument('professor_one', 'user_admin');
  const pagesBefore = (db.prepare('SELECT COUNT(*) AS count FROM pages').get() as { count: number }).count;
  trashPageRecursive(documentId, 'user_admin');
  assert.equal(getProfessorDocument('professor_one', 'user_student').state, 'soft_deleted');
  assert.throws(
    () => getOrCreateProfessorDocument('professor_one', 'user_admin'),
    (error: unknown) =>
      error instanceof ResearchSpaceError && error.code === 'DOCUMENT_SOFT_DELETED',
  );
  const pagesAfter = (db.prepare('SELECT COUNT(*) AS count FROM pages').get() as { count: number }).count;
  assert.equal(pagesAfter, pagesBefore);
});

test('research bindings cannot grant Page editors in an unrelated public space', () => {
  db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at,member_access) VALUES('unrelated-public','team_research','Unrelated','public',?,'viewer')").run(now);
  insertProfessor('professor-outside', null, 'Outside');
  const page = createPage({actorUserId:'user_admin',spaceId:'unrelated-public',title:'Unrelated page',visibility:'public',pageType:'universal',editorMode:'block',collabMode:'normal'});
  const before = db.prepare('SELECT * FROM page_editors WHERE page_id=? ORDER BY user_id').all(page.id);
  assert.throws(() => bindProfessorDocument('professor-outside',page.id,'user_admin'), /RESEARCH_PROFESSOR_SPACE_ID|配置|科研范围/);
  assert.deepEqual(db.prepare('SELECT * FROM page_editors WHERE page_id=? ORDER BY user_id').all(page.id),before);
  assert.equal(db.prepare('SELECT 1 FROM research_professor_document_bindings WHERE document_id=?').get(page.id),undefined);
});
test('missing professor space configuration fails closed with a clear binding error', () => {
  const old = process.env.RESEARCH_PROFESSOR_SPACE_ID;
  delete process.env.RESEARCH_PROFESSOR_SPACE_ID;
  try {
    insertProfessor('professor-no-config', null, 'No config');
    const page = createPage({actorUserId:'user_admin',spaceId:'space_research',title:'No config page',visibility:'public',pageType:'universal',editorMode:'block',collabMode:'normal'});
    assert.throws(() => bindProfessorDocument('professor-no-config',page.id,'user_admin'), /RESEARCH_PROFESSOR_SPACE_ID/);
  } finally { process.env.RESEARCH_PROFESSOR_SPACE_ID = old; }
});
