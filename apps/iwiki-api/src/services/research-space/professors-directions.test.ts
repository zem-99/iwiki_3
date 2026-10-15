import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import express from 'express';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const testDataDir = mkdtempSync(join(tmpdir(), 'iwiki-research-professors-'));
process.env.IWIKI_DATA_DIR = testDataDir;

const { db, initSchema } = await import('../../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
const { createProfessor, getProfessor, listProfessors, replaceProfessorDirections, searchProfessorBindingUsers, setProfessorUserBinding, updateProfessor } = await import('./professors.js');
const { createDirection, getDirection, listDirections, listDirectionProfessors, updateDirection } = await import('./directions.js');
const { ResearchSpaceError } = await import('./errors.js');
const { professorsRouter } = await import('../../routes/research-space/professors.js');
const { directionsRouter } = await import('../../routes/research-space/directions.js');

const now = '2026-10-04T00:00:00.000Z';
initSchema();
db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').run('admin-c04', 'Admin', '编辑者');
db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').run('prof-user-c04', 'Professor', '编辑者');
db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').run('prof-user-c04b', 'Professor Two', '编辑者');
db.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').run('manager-c16', 'Professor Manager', '编辑者');
db.prepare('INSERT INTO research_space_admins (user_id, added_by, created_at) VALUES (?, ?, ?)').run('admin-c04', 'admin-c04', now);
db.prepare("INSERT INTO research_space_role_memberships (user_id, role, added_by, created_at) VALUES (?, 'professor_manager', ?, ?)").run('manager-c16', 'admin-c04', now);
pinTestSessionsForAllUsers();

after(() => {
  db.close();
  rmSync(testDataDir, { recursive: true, force: true });
});

test('professor and direction services validate CRUD, relations, filtering, visibility and DTOs', () => {
  const direction = createDirection({
    name: 'Systems Biology',
    plainDescription: 'Models of biological systems',
    undergraduateWork: 'Build simulations',
    prerequisites: 'Basic programming',
    keywords: ['systems', 'modeling'],
    isFeatured: true,
  }, 'admin-c04', db);
  const disabledDirection = createDirection({ name: 'Archived Area', isEnabled: false }, 'admin-c04', db);

  assert.deepEqual(direction.keywords, ['systems', 'modeling']);
  const pagination = { page: 1, pageSize: 20, limit: 20, offset: 0 };
  assert.equal(listDirections(pagination, false, db).total, 1);
  assert.equal(listDirections({ ...pagination, featured: true }, false, db).items[0].id, direction.id);
  assert.equal(listDirections({ ...pagination, enabled: false }, true, db).items[0].id, disabledDirection.id);
  assert.throws(() => listDirections({ ...pagination, enabled: false }, false, db), (error: unknown) => error instanceof ResearchSpaceError && error.code === 'FORBIDDEN');
  assert.throws(() => getDirection(disabledDirection.id, false, db), (error: unknown) => error instanceof ResearchSpaceError && error.code === 'NOT_FOUND');
  assert.throws(() => createDirection({ name: 'systems biology' }, 'admin-c04', db), (error: unknown) => error instanceof ResearchSpaceError && error.code === 'VALIDATION_ERROR');

  const professor = createProfessor({ name: 'Dr. Lin', userId: 'prof-user-c04', organization: 'SSE' }, 'admin-c04', db);
  const secondProfessor = createProfessor({ name: 'Dr. Xu', status: 'inactive' }, 'admin-c04', db);
  assert.throws(() => createProfessor({ name: 'Duplicate user binding', userId: 'prof-user-c04' }, 'admin-c04', db), (error: unknown) => error instanceof ResearchSpaceError && error.code === 'PROFESSOR_USER_CONFLICT');
  assert.equal(getProfessor(professor.id, 'admin-c04', db).userId, 'prof-user-c04');
  assert.equal(getProfessor(professor.id, 'prof-user-c04', db).userId, null);
  const rebound = setProfessorUserBinding(professor.id, { userId: 'prof-user-c04b', expectedVersion: professor.version }, 'admin-c04', db);
  assert.equal(rebound.userId, 'prof-user-c04b');
  assert.throws(() => setProfessorUserBinding(secondProfessor.id, { userId: 'prof-user-c04b' }, 'admin-c04', db), (error: unknown) => error instanceof ResearchSpaceError && error.code === 'PROFESSOR_USER_CONFLICT');
  setProfessorUserBinding(professor.id, { userId: 'prof-user-c04' }, 'admin-c04', db);
  const linked = replaceProfessorDirections(professor.id, { directions: [{ directionId: direction.id, isPrimary: true }] }, 'admin-c04', db);
  assert.equal(linked.directions[0].name, 'Systems Biology');
  assert.equal(getDirection(direction.id, false, db).professorCount, 1);
  assert.equal(getDirection(direction.id, false, db).professorPreview[0].id, professor.id);
  assert.deepEqual(listDirectionProfessors(direction.id, { page: 1, pageSize: 20, limit: 20, offset: 0 }, 'admin-c04', true, db).items.map((item) => item.id), [professor.id]);

  const publicList = listProfessors({ page: 1, pageSize: 20, limit: 20, offset: 0, directionId: direction.id }, 'admin-c04', db);
  assert.equal(publicList.total, 1);
  assert.equal(publicList.items[0].name, 'Dr. Lin');
  assert.equal(publicList.items[0].directions[0].id, direction.id);
  assert.equal(publicList.items[0].document.state, 'missing');
  assert.equal(getProfessor(secondProfessor.id, 'admin-c04', db).status, 'inactive');
  assert.equal(getProfessor(secondProfessor.id, 'manager-c16', db).status, 'inactive');
  assert.equal(listProfessors({ ...pagination }, 'manager-c16', db).items.some((item) => item.id === secondProfessor.id), false);
  assert.equal(listProfessors({ ...pagination, includeInactive: true }, 'manager-c16', db).items.some((item) => item.id === secondProfessor.id), true);
  assert.equal(searchProfessorBindingUsers('Professor Two', db)[0]?.boundProfessor, null);

  const changed = updateDirection(direction.id, { name: 'Systems & Biology', expectedVersion: direction.version }, 'admin-c04', db);
  assert.equal(changed.version, direction.version + 1);
  assert.throws(() => updateDirection(direction.id, { name: 'stale', expectedVersion: direction.version }, 'admin-c04', db), (error: unknown) => error instanceof ResearchSpaceError && error.code === 'VERSION_CONFLICT');
  const changedProfessor = updateProfessor(professor.id, { name: 'Dr. Lin Updated', expectedVersion: linked.version }, 'admin-c04', db);
  assert.equal(changedProfessor.name, 'Dr. Lin Updated');
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM research_domain_events WHERE event_type = 'professor.renamed'").get() && (db.prepare("SELECT COUNT(*) AS count FROM research_domain_events WHERE event_type = 'professor.renamed'").get() as { count: number }).count, 1);

  const withdrawnProfessor = updateProfessor(professor.id, { status: 'inactive', expectedVersion: changedProfessor.version }, 'admin-c04', db);
  assert.equal(withdrawnProfessor.status, 'inactive');
  assert.equal((db.prepare('SELECT status FROM research_professors WHERE id=?').get(professor.id) as { status: string }).status, 'inactive');
  assert.equal(listProfessors({ ...pagination }, 'admin-c04', db).items.some((item) => item.id === professor.id), false);
  assert.equal(listProfessors({ ...pagination, includeInactive: true }, 'admin-c04', db).items.some((item) => item.id === professor.id), true);
  const restoredProfessor = updateProfessor(professor.id, { status: 'active', expectedVersion: withdrawnProfessor.version }, 'admin-c04', db);
  assert.equal(restoredProfessor.status, 'active');
  assert.equal(listProfessors({ ...pagination }, 'admin-c04', db).items.some((item) => item.id === professor.id), true);
});

test('professor and direction routes enforce authentication/admin access and return contract DTOs', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/research-space/professors', professorsRouter);
  app.use('/api/research-space/directions', directionsRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/research-space`;
  const request = (path: string, token?: string, init?: RequestInit) => fetch(`${base}${path}`, {
    ...init,
    headers: { ...(init?.headers ?? {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  try {
    assert.equal((await request('/directions')).status, 401);
    const denied = await request('/directions', 'prof-user-c04', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Student Direction' }),
    });
    assert.equal(denied.status, 403);

    const created = await request('/directions', 'admin-c04', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Route Direction', isFeatured: true }),
    });
    assert.equal(created.status, 201);
    const direction = await created.json() as { id: string; name: string; isFeatured: boolean };
    assert.equal(direction.name, 'Route Direction');
    assert.equal(direction.isFeatured, true);
    const list = await request('/directions?featured=true&page=1', 'prof-user-c04');
    assert.equal(list.status, 200);
    const listBody = await list.json() as { items: Array<{ id: string }> };
    assert.ok(listBody.items.some((item) => item.id === direction.id));

    const professorDenied = await request('/professors', 'prof-user-c04', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Unauthorized' }),
    });
    assert.equal(professorDenied.status, 403);
    assert.equal((await request('/professors/users?q=Professor', 'prof-user-c04')).status, 403);
    const bindingUsers = await request('/professors/users?q=Professor', 'manager-c16');
    assert.equal(bindingUsers.status, 200);
    assert.ok((await bindingUsers.json() as Array<{ id: string }>).some((user) => user.id === 'prof-user-c04'));
    const managedInactive = await request('/professors', 'manager-c16', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Managed Inactive', status: 'inactive' }),
    });
    assert.equal(managedInactive.status, 201);
    assert.equal((await managedInactive.json() as { status: string }).status, 'inactive');
    const professorCreated = await request('/professors', 'admin-c04', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Route Professor' }),
    });
    assert.equal(professorCreated.status, 201);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
