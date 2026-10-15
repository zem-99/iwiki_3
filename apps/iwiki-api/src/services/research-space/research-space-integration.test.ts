import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import express from 'express';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-research-integration-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.RESEARCH_PROFESSOR_SPACE_ID = 'space-research-integration';

const { db, initSchema } = await import('../../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
const { default: researchSpaceRouter } = await import('../../routes/research-space.js');
const { createPage } = await import('../page-create.js');
const { createProfessor, setProfessorUserBinding } = await import('./professors.js');
const { bindProfessorDocument } = await import('./universal-document-adapter.js');

initSchema();
const now = new Date().toISOString();
db.prepare('INSERT INTO users(id,name,role) VALUES(?,?,?),(?,?,?),(?,?,?)').run(
  'admin-integration', 'Admin', '编辑者',
  'professor-old-integration', 'Old professor', '编辑者',
  'professor-new-integration', 'New professor', '编辑者',
);
db.prepare('INSERT INTO research_space_admins(user_id,added_by,created_at) VALUES(?,?,?)')
  .run('admin-integration', 'admin-integration', now);
pinTestSessionsForAllUsers();
db.prepare('INSERT INTO teams(id,name) VALUES(?,?)')
  .run('team-research-integration', 'Research');
db.prepare('INSERT INTO team_members(team_id,user_id,role,joined_at,added_by) VALUES(?,?,?,?,?)')
  .run('team-research-integration', 'admin-integration', 'owner', now, 'admin-integration');
db.prepare(`INSERT INTO spaces(id,team_id,name,description,visibility,updated_at,owner_id,is_personal)
  VALUES(?,?,?,?,?,?,?,0)`).run(
  'space-research-integration', 'team-research-integration', 'Research', '', 'public', now, 'admin-integration',
);

after(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('central research router exposes every Gate C backend module', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/research-space', researchSpaceRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/research-space`;
  const request = (path: string) => fetch(`${base}${path}`, {
    headers: { authorization: 'Bearer admin-integration' },
  });
  try {
    for (const path of [
      '/professors', '/directions', '/groups', '/meetings',
      '/knowledge-refs/resolve?type=course&key=missing', '/competitions',
    ]) {
      const response = await request(path);
      assert.equal(response.status, 200, path);
    }
    assert.equal((await request('/admin/meetings')).status, 200);
    assert.equal((await request('/admin/sync-logs')).status, 200);
  } finally {
    server.close();
    await once(server, 'close');
  }
});

test('changing professor user binding reconciles the existing Page editor ACL', () => {
  const professor = createProfessor({
    name: 'Integration Professor',
    userId: 'professor-old-integration',
  }, 'admin-integration');
  const page = createPage({
    actorUserId: 'admin-integration',
    spaceId: 'space-research-integration',
    title: 'Integration Professor',
    visibility: 'public',
    editorMode: 'block',
    collabMode: 'normal',
    pageType: 'universal',
  });
  bindProfessorDocument(professor.id, page.id, 'admin-integration');
  assert.ok(db.prepare('SELECT 1 FROM page_editors WHERE page_id=? AND user_id=?')
    .get(page.id, 'professor-old-integration'));

  setProfessorUserBinding(professor.id, {
    userId: 'professor-new-integration',
    expectedVersion: professor.version,
  }, 'admin-integration');

  assert.equal(db.prepare('SELECT 1 FROM page_editors WHERE page_id=? AND user_id=?')
    .get(page.id, 'professor-old-integration'), undefined);
  assert.ok(db.prepare('SELECT 1 FROM page_editors WHERE page_id=? AND user_id=?')
    .get(page.id, 'professor-new-integration'));
});
