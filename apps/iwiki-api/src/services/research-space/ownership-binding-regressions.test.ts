import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Import the actual default db after setting its isolated directory: an injected
// in-memory database skips the reconciliation branch and would miss R2.
const dataDir = mkdtempSync(join(tmpdir(), 'research-ownership-binding-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.RESEARCH_PROFESSOR_SPACE_ID = 'fix2-scope';
process.env.RESEARCH_SYNC_ACTOR_USER_ID = 'fix2-sync';
const { db, initSchema } = await import('../../db/init.js');
const projects = await import('./projects-recruitments-team-posts.js');
const professors = await import('./professors.js');
const documents = await import('./universal-document-adapter.js');
const permissions = await import('../permission.js');
const { requireProfessorManager } = await import('../../middleware/research-space.js');
initSchema();
const now = '2026-10-09T00:00:00Z';
for (const id of ['fix2-admin', 'fix2-manager', 'fix2-owner', 'fix2-other', 'fix2-student', 'fix2-sync']) {
  db.prepare('INSERT INTO users(id,name) VALUES(?,?)').run(id, id);
}
db.prepare('INSERT INTO research_space_admins(user_id,created_at) VALUES(?,?)').run('fix2-admin', now);
for (const [user, role] of [['fix2-manager', 'professor_manager'], ['fix2-owner', 'content_publisher'], ['fix2-other', 'content_publisher']]) {
  db.prepare('INSERT INTO research_space_role_memberships(user_id,role,created_at) VALUES(?,?,?)').run(user, role, now);
}
db.prepare('INSERT INTO teams(id,name) VALUES(?,?)').run('fix2-team', 'Research');
for (const id of ['fix2-scope', 'fix2-outside']) {
  db.prepare("INSERT INTO spaces(id,team_id,name,visibility,is_personal,updated_at) VALUES(?,?,?,'public',0,?)").run(id, 'fix2-team', id, now);
}
after(() => { db.close(); rmSync(dataDir, { recursive: true, force: true }); });
let sequence = 0;
function professorFixture() {
  const id = 'fix2-professor-' + ++sequence;
  const oldUser = id + '-old'; const newUser = id + '-new';
  for (const user of [oldUser, newUser]) db.prepare('INSERT INTO users(id,name) VALUES(?,?)').run(user, user);
  db.prepare('INSERT INTO research_professors(id,user_id,name,created_at,updated_at) VALUES(?,?,?,?,?)').run(id, oldUser, id, now, now);
  return { id, oldUser, newUser };
}
function pageFixture(id: string, space = 'fix2-scope') {
  db.prepare(`INSERT INTO pages(id,space_id,title,editor_id,page_type,editor_mode,collab_mode,visibility,allow_all_edit,updated_at)
    VALUES(?,?,?,'fix2-admin','universal','block','normal','public',0,?)`).run(id, space, id, now);
}
function boundFixture() {
  const fixture = professorFixture(); const pageId = fixture.id + '-page';
  pageFixture(pageId);
  documents.bindProfessorDocument(fixture.id, pageId, 'fix2-admin');
  return { ...fixture, pageId };
}
function snapshot() {
  return ['research_projects', 'research_recruitments', 'research_professors', 'research_domain_events', 'research_professor_document_bindings', 'page_editors', 'page_allowed_teams', 'research_space_role_memberships']
    .map((table) => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all());
}
const forbidden = (error: unknown) => (error as { code?: string }).code === 'FORBIDDEN';
const mutations = { bind: professors.setProfessorUserBinding, update: professors.updateProfessor };

test('another publisher cannot create or relink recruitment to an owner project; failures preserve all rows', () => {
  const p = professorFixture();
  const project = projects.createProject({ title: 'Owner project', professorId: p.id, status: 'active' }, 'fix2-owner');
  assert.equal(projects.getProject(project.id, 'fix2-other').canEdit, false);
  assert.throws(() => projects.updateProject(project.id, { title: 'Hijacked' }, 'fix2-other'), forbidden);
  let before = snapshot();
  assert.throws(() => projects.createRecruitment({ title: 'Foreign recruitment', professorId: p.id, projectId: project.id }, 'fix2-other'), forbidden);
  assert.deepEqual(snapshot(), before);
  const draft = projects.createRecruitment({ title: 'Unlinked', professorId: p.id }, 'fix2-other');
  before = snapshot();
  assert.throws(() => projects.updateRecruitment(draft.id, { projectId: project.id }, 'fix2-other'), forbidden);
  assert.deepEqual(snapshot(), before);
});

for (const action of ['publish', 'end', 'withdraw'] as const) {
  test('legacy foreign recruitment ' + action + ' is denied atomically for publisher and professor self', () => {
    const p = professorFixture();
    const project = projects.createProject({ title: 'Legacy owner project', professorId: p.id, status: action === 'publish' ? 'planned' : 'active' }, 'fix2-owner');
    const draft = projects.createRecruitment({ title: 'Legacy foreign recruitment', professorId: p.id }, 'fix2-other');
    db.prepare('UPDATE research_recruitments SET project_id=?,status=? WHERE id=?').run(project.id, action === 'publish' ? 'draft' : 'published', draft.id);
    const before = snapshot();
    const transition = action === 'publish' ? projects.publishRecruitment : action === 'end' ? projects.endRecruitment : projects.withdrawRecruitment;
    for (const actor of ['fix2-other', p.oldUser]) {
      assert.throws(() => transition(draft.id, actor), forbidden);
      assert.deepEqual(snapshot(), before);
    }
  });
}

test('owned and admin links retain publishing, ending, withdrawal and system expiry', () => {
  const p = professorFixture();
  for (const actor of ['fix2-owner', 'fix2-admin']) {
    for (const action of ['end', 'withdraw', 'expire'] as const) {
      const project = projects.createProject({ title: 'Owner lifecycle control', professorId: p.id }, 'fix2-owner');
      const draft = projects.createRecruitment({ title: 'Authorized link', professorId: p.id, projectId: project.id, deadlineAt: action === 'expire' ? '2026-10-01' : undefined }, actor);
      projects.publishRecruitment(draft.id, actor);
      assert.equal(projects.getProject(project.id, 'fix2-owner').status, 'active');
      if (action === 'expire') assert.equal(projects.endExpiredRecruitments(db, now), 1);
      else (action === 'end' ? projects.endRecruitment : projects.withdrawRecruitment)(draft.id, actor);
      assert.deepEqual(db.prepare('SELECT status,updated_by FROM research_projects WHERE id=?').get(project.id),
        { status: action === 'withdraw' ? 'cancelled' : 'completed', updated_by: action === 'expire' ? null : actor });
    }
  }
});

for (const [kind, mutate] of Object.entries(mutations)) {
  test('professor manager ' + kind + ' succeeds without a document through the real default database', () => {
    const p = professorFixture(); let allowed = false;
    requireProfessorManager({ user: { id: 'fix2-manager' } } as never, {} as never, () => { allowed = true; });
    assert.equal(allowed, true);
    const result = mutate(p.id, { userId: p.newUser, expectedVersion: 1 }, 'fix2-manager');
    assert.equal(result.userId, p.newUser); assert.equal(result.version, 2);
    assert.deepEqual(db.prepare('SELECT COUNT(*) AS n FROM research_professor_document_bindings WHERE professor_id=?').get(p.id), { n: 0 });
  });

  test('professor manager ' + kind + ' swaps only bound Page editors and gains no general Page authority', () => {
    const p = boundFixture(); const unrelated = p.id + '-unrelated'; pageFixture(unrelated, 'fix2-outside');
    db.prepare('INSERT INTO page_editors(page_id,user_id) VALUES(?,?)').run(unrelated, p.oldUser);
    mutate(p.id, { userId: p.newUser, expectedVersion: 1 }, 'fix2-manager');
    assert.deepEqual(db.prepare('SELECT user_id FROM page_editors WHERE page_id=? ORDER BY user_id').all(p.pageId),
      ['fix2-admin', 'fix2-sync', p.newUser].sort().map((user_id) => ({ user_id })));
    assert.deepEqual(db.prepare('SELECT user_id FROM page_editors WHERE page_id=?').all(unrelated), [{ user_id: p.oldUser }]);
    const page = permissions.mapPage(db.prepare('SELECT * FROM pages WHERE id=?').get(p.pageId) as Parameters<typeof permissions.mapPage>[0]);
    const space = permissions.mapSpace(permissions.getSpaceRow(page.spaceId)!);
    assert.equal(permissions.canEditPage(page, space, p.oldUser), false);
    assert.equal(permissions.canEditPage(page, space, p.newUser), true);
    assert.equal(permissions.canEditPage(page, space, 'fix2-manager'), false);
    assert.throws(() => documents.grantProfessorEditor(p.id, p.newUser, 'fix2-manager'), forbidden);
    assert.equal(db.prepare("SELECT 1 FROM research_space_role_memberships WHERE user_id='fix2-manager' AND role='research_admin'").get(), undefined);
  });

  test(kind + ' rejects unauthorized identity before changing binding or document editors', () => {
    const p = boundFixture(); const before = snapshot();
    assert.throws(() => mutate(p.id, { userId: p.newUser }, 'fix2-student'), forbidden);
    assert.deepEqual(snapshot(), before);
  });

  test(kind + ' rolls binding, rename events and partial editor reconciliation back on a real SQL failure', () => {
    const p = boundFixture(); const before = snapshot();
    db.exec("CREATE TRIGGER fail_fix2_editor BEFORE INSERT ON page_editors WHEN NEW.user_id='" + p.newUser + "' BEGIN SELECT RAISE(ABORT,'fix2 editor failure'); END");
    try {
      assert.throws(() => mutate(p.id, { userId: p.newUser, name: 'Rollback rename' }, 'fix2-admin'), /fix2 editor failure/);
      assert.deepEqual(snapshot(), before);
    } finally { db.exec('DROP TRIGGER fail_fix2_editor'); }
  });

  for (const invalid of ['outside', 'private', 'legacy', 'deleted', 'personal', 'private-space', 'missing'] as const) {
    test(kind + ' rejects ' + invalid + ' bound Page before any persisted mutation', () => {
      const p = boundFixture();
      if (invalid === 'outside') db.prepare("UPDATE pages SET space_id='fix2-outside' WHERE id=?").run(p.pageId);
      if (invalid === 'private') db.prepare("UPDATE pages SET visibility='private' WHERE id=?").run(p.pageId);
      if (invalid === 'legacy') db.prepare("UPDATE pages SET page_type='document' WHERE id=?").run(p.pageId);
      if (invalid === 'deleted') db.prepare('UPDATE pages SET deleted_at=? WHERE id=?').run(now, p.pageId);
      if (invalid === 'personal') db.prepare("UPDATE spaces SET is_personal=1 WHERE id='fix2-scope'").run();
      if (invalid === 'private-space') db.prepare("UPDATE spaces SET visibility='private' WHERE id='fix2-scope'").run();
      if (invalid === 'missing') {
        // Ordinary deletes cascade the binding away. Model a legacy dangling
        // binding explicitly so the missing-document preflight is exercised.
        db.pragma('foreign_keys = OFF');
        try { db.prepare('DELETE FROM pages WHERE id=?').run(p.pageId); }
        finally { db.pragma('foreign_keys = ON'); }
      }
      const before = snapshot();
      try {
        assert.throws(() => mutate(p.id, { userId: p.newUser, name: 'Invalid Page rename' }, 'fix2-admin'), (error: unknown) =>
          ['DOCUMENT_PERMISSION_SYNC_FAILED', 'DOCUMENT_SOFT_DELETED'].includes((error as { code: string }).code));
        assert.deepEqual(snapshot(), before);
      } finally { db.prepare("UPDATE spaces SET is_personal=0,visibility='public' WHERE id='fix2-scope'").run(); }
    });
  }
}
test('another publisher cannot relink an existing draft to another owner project', () => {
  const p = professorFixture();
  const project = projects.createProject({ title: 'Foreign relink target', professorId: p.id, status: 'active' }, 'fix2-owner');
  const draft = projects.createRecruitment({ title: 'Unlinked draft', professorId: p.id }, 'fix2-other');
  const before = snapshot();
  assert.throws(() => projects.updateRecruitment(draft.id, { projectId: project.id }, 'fix2-other'), forbidden);
  assert.deepEqual(snapshot(), before);
});
