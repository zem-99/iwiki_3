import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-c06-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.RESEARCH_PROFESSOR_SPACE_ID = 'space-c06';
const { db, initSchema } = await import('../../db/init.js');
const service = await import('./projects-recruitments-team-posts.js');
const publicCatalog = await import('./competitions-activities.js');
const now = '2026-10-04T00:00:00.000Z';
initSchema();
db.prepare('INSERT INTO users (id,name) VALUES (?,?),(?,?),(?,?),(?,?)').run('admin-c06','Admin','prof-c06','Professor','student-c06','Student','publisher-c06','Publisher');
db.prepare('INSERT INTO research_space_admins (user_id,created_at) VALUES (?,?)').run('admin-c06', now);
db.prepare("INSERT INTO research_space_role_memberships (user_id,role,added_by,created_at) VALUES (?,'content_publisher',?,?)").run('publisher-c06', 'admin-c06', now);
db.prepare(`INSERT INTO research_professors (id,user_id,name,created_at,updated_at) VALUES (?,?,?,?,?),(?,?,?,?,?)`)
  .run('professor-c06','prof-c06','Professor',now,now,'professor-other-c06',null,'Other Professor',now,now);
db.prepare('INSERT INTO teams (id,name) VALUES (?,?)').run('team-c06','Research');
db.prepare('INSERT INTO spaces (id,team_id,name,updated_at) VALUES (?,?,?,?)').run('space-c06','team-c06','Research',now);
db.prepare('INSERT INTO pages (id,space_id,title,editor_id,updated_at,page_type,visibility) VALUES (?,?,?,?,?,?,?)').run('activity-page-c06','space-c06','Activity','admin-c06',now,'universal','public');

after(() => { db.close(); rmSync(dataDir, { recursive: true, force: true }); });

test('project ACL and project updates emit transactional events', () => {
  assert.throws(() => service.createProject({ title: 'Forbidden', professorId: 'professor-other-c06' }, 'prof-c06'), (error: unknown) => (error as { code?: string }).code === 'FORBIDDEN');
  const created = service.createProject({ title: 'Project One', professorId: 'professor-c06' }, 'admin-c06');
  assert.equal(created.status, 'planned');
  assert.equal(created.href, `/research/projects/${created.id}`);
  assert.throws(() => service.getProject(created.id, 'student-c06'), (error: unknown) => error instanceof Error && error.message.includes('无权'));
  const active = service.updateProject(created.id, { expectedVersion: 1, status: 'active' }, 'admin-c06');
  assert.equal(active.version, 2);
  const event = db.prepare('SELECT event_type,aggregate_version,professor_id,payload_json FROM research_domain_events WHERE aggregate_id=?').get(created.id) as { event_type: string; aggregate_version: number; professor_id: string; payload_json: string };
  assert.equal(event.event_type, 'project.activated');
  assert.equal(event.aggregate_version, 2);
  assert.equal(event.professor_id, 'professor-c06');
  assert.equal(JSON.parse(event.payload_json).operation, 'update');
  assert.throws(() => service.updateProject(created.id, { status: 'planned' }, 'admin-c06'), (error: unknown) => error instanceof Error && error.message.includes('不能从 active'));
});

test('recruitment transitions are idempotent and each lifecycle event matches the business version', () => {
  const recruitment = service.createRecruitment({ professorId: 'professor-c06', title: 'Join us', neededRoles: ['frontend'] }, 'prof-c06');
  assert.equal(recruitment.status, 'draft');
  assert.throws(() => service.getRecruitment(recruitment.id, 'student-c06'), (error: unknown) => error instanceof Error && error.message.includes('无权'));
  const published = service.publishRecruitment(recruitment.id, 'prof-c06');
  assert.equal(published.status, 'published');
  const repeated = service.publishRecruitment(recruitment.id, 'prof-c06');
  assert.equal(repeated.version, published.version);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM research_domain_events WHERE aggregate_id=?').get(recruitment.id) as { n: number }).n, 1);
  service.updateRecruitment(recruitment.id, { expectedVersion: published.version, summary: 'Updated summary' }, 'prof-c06');
  const ended = service.endRecruitment(recruitment.id, 'prof-c06');
  assert.equal(ended.status, 'ended');
  assert.equal(service.endRecruitment(recruitment.id, 'prof-c06').version, ended.version);
  assert.deepEqual((db.prepare('SELECT event_type,aggregate_version FROM research_domain_events WHERE aggregate_id=? ORDER BY aggregate_version').all(recruitment.id) as Array<{ event_type: string; aggregate_version: number }>), [
    { event_type: 'recruitment.published', aggregate_version: 2 },
    { event_type: 'recruitment.updated', aggregate_version: 3 },
    { event_type: 'recruitment.ended', aggregate_version: 4 },
  ]);
  assert.throws(() => service.withdrawRecruitment(recruitment.id, 'prof-c06'), (error: unknown) => error instanceof Error && error.message.includes('不能从 ended'));
});

test('withdrawal from draft is idempotent and writes one event', () => {
  const draft = service.createRecruitment({ professorId: 'professor-c06', title: 'Withdraw me' }, 'prof-c06');
  const withdrawn = service.withdrawRecruitment(draft.id, 'prof-c06');
  assert.equal(withdrawn.status, 'withdrawn');
  assert.equal(service.withdrawRecruitment(draft.id, 'prof-c06').version, withdrawn.version);
  assert.deepEqual(db.prepare('SELECT event_type,aggregate_version FROM research_domain_events WHERE aggregate_id=?').all(draft.id), [
    { event_type: 'recruitment.withdrawn', aggregate_version: 2 },
  ]);
});

test('public recruitment listing excludes drafts even when the caller filters another professor', () => {
  const draft = service.createRecruitment({ professorId: 'professor-c06', title: 'Secret draft' }, 'prof-c06');
  const page = service.listRecruitments({ professorId: 'professor-c06', pagination: { page: 1, pageSize: 20, limit: 20, offset: 0 } }, 'student-c06');
  assert.equal(page.items.some((item) => item.id === draft.id), false);
  const inaccessible = service.listRecruitments({ status: 'draft', professorId: 'professor-other-c06', pagination: { page: 1, pageSize: 20, limit: 20, offset: 0 } }, 'prof-c06');
  assert.equal(inaccessible.items.some((item) => item.id === draft.id), false);
});

test('team posts validate target, author permissions, extensible roles, and state transitions', () => {
  const post = service.createTeamPost({ title: 'Looking for teammates', targetType: 'other', neededRoles: [{ key: 'backend', label: 'Backend' }, { key: 'designer', label: 'Designer' }] }, 'student-c06');
  assert.equal(post.status, 'open');
  assert.deepEqual(post.neededRoles.map((role) => role.key), ['backend', 'designer']);
  assert.throws(() => service.updateTeamPost(post.id, { status: 'withdrawn' }, 'prof-c06'), (error: unknown) => error instanceof Error && error.message.includes('仅作者'));
  const closed = service.updateTeamPost(post.id, { expectedVersion: 1, status: 'closed' }, 'student-c06');
  assert.equal(closed.status, 'closed');
  assert.throws(() => service.updateTeamPost(post.id, { status: 'open' }, 'student-c06'), (error: unknown) => error instanceof Error && error.message.includes('不能从 closed'));
  const standalone = service.createTeamPost({ title: 'Standalone post', targetType: 'project', projectId: 'missing', neededRoles: [] }, 'student-c06');
  assert.equal(standalone.targetType, 'other');
  assert.equal(standalone.target, null);
});

test('competitions and activities expose authenticated catalog CRUD with frozen status rules', () => {
  const pagination = { page: 1, pageSize: 20, limit: 20, offset: 0 };
  const competition = publicCatalog.createCompetition({ name: 'Innovation Challenge', category: 'engineering', officialUrl: 'https://example.org', isFeatured: true }, 'admin-c06');
  assert.equal(competition.status, 'active');
  assert.equal(publicCatalog.listCompetitions({ pagination }, 'student-c06').items[0]?.id, competition.id);
  assert.throws(() => publicCatalog.createCompetition({ name: 'No permission' }, 'student-c06'), /发布权限/);
  // PRD 权限③：指定负责人（content_publisher）可发布竞赛，且只有本人与管理员可编辑/撤销（权限④）。
  const publishedByOwner = publicCatalog.createCompetition({ name: 'Publisher Challenge' }, 'publisher-c06');
  assert.equal(publishedByOwner.canEdit, true);
  assert.equal(publicCatalog.getCompetition(publishedByOwner.id, 'student-c06').canEdit, false);
  assert.throws(() => publicCatalog.updateCompetition(publishedByOwner.id, { expectedVersion: 1, name: 'hijack' }, 'student-c06'), /管理员/);
  assert.equal(publicCatalog.updateCompetition(publishedByOwner.id, { expectedVersion: 1, name: 'Published Rename' }, 'publisher-c06').name, 'Published Rename');
  assert.throws(() => publicCatalog.deleteCompetition(publishedByOwner.id, 'publisher-c06'), /管理员/);
  assert.equal(publicCatalog.deleteCompetition(publishedByOwner.id, 'admin-c06').ok, true);
  const activity = publicCatalog.createActivity({ title: 'Open Day', activityType: 'activity', sourceName: 'Lab', pageId: 'activity-page-c06', startsAt: '2026-11-01T00:00:00Z' }, 'admin-c06');
  assert.equal(activity.status, 'draft');
  assert.equal(publicCatalog.listActivities({ pagination }, 'student-c06').items.some((item) => item.id === activity.id), false);
  const published = publicCatalog.updateActivity(activity.id, { expectedVersion: 1, status: 'published' }, 'admin-c06');
  assert.equal(published.status, 'published');
  assert.equal(publicCatalog.getActivity(activity.id, 'student-c06').id, activity.id);
  const publishedAt = (db.prepare('SELECT published_at FROM research_activities WHERE id=?').get(activity.id) as { published_at: string }).published_at;
  assert.throws(() => publicCatalog.updateActivity(activity.id, { status: 'draft' }, 'admin-c06'), /不能从 published 变为 draft/);
  assert.equal(publicCatalog.updateActivity(activity.id, { status: 'ended' }, 'admin-c06').status, 'ended');
  assert.equal((db.prepare('SELECT published_at FROM research_activities WHERE id=?').get(activity.id) as { published_at: string }).published_at, publishedAt);

  const sourcePending = publicCatalog.createActivity({
    title: '微信竞赛来源（标题待同步）· 图灵',
    activityType: 'competition',
    sourceName: '图灵',
    pageId: 'activity-page-c06',
    sourceSystem: 'c16-wechat-source-pending',
    externalKey: 'wechat-turing-pending',
  }, 'admin-c06');
  publicCatalog.updateActivity(sourcePending.id, { expectedVersion: 1, status: 'published' }, 'admin-c06');
  const formalFeed = publicCatalog.listActivities({ pagination }, 'student-c06');
  assert.equal(formalFeed.items.some((item) => item.id === sourcePending.id), false);
  assert.equal(formalFeed.items.some((item) => item.id === activity.id), true);
});

test('one-step recruitment publishing creates the project relation and supports optional universal documents', () => {
  const withoutDocument = service.createPublishedProjectRecruitment({
    professorId: 'professor-c06',
    title: 'Project without document',
    requirements: 'TypeScript',
    deadlineAt: '2026-12-31',
  }, 'admin-c06');
  assert.equal(withoutDocument.project.status, 'active');
  assert.equal(withoutDocument.project.pageId, null);
  assert.equal(withoutDocument.recruitment.status, 'published');
  assert.equal(withoutDocument.recruitment.project?.id, withoutDocument.project.id);
  assert.deepEqual(withoutDocument.project.professors.map((item) => item.id), ['professor-c06']);

  const withDocument = service.createPublishedProjectRecruitment({
    professorId: 'professor-c06',
    title: 'Project with document',
    pageId: 'activity-page-c06',
  }, 'admin-c06');
  assert.equal(withDocument.project.documentUrl, '/space/space-c06/page/activity-page-c06');
});

test('expired published recruitment is ended and removed from the open-project projection inputs', () => {
  const created = service.createPublishedProjectRecruitment({
    professorId: 'professor-c06',
    title: 'Expired recruitment',
    deadlineAt: '2026-09-30',
  }, 'admin-c06');
  assert.equal(service.endExpiredRecruitments(db, now), 1);
  assert.equal(service.getRecruitment(created.recruitment.id, 'admin-c06').status, 'ended');
  const event = db.prepare("SELECT payload_json FROM research_domain_events WHERE aggregate_id=? AND event_type='project.updated' ORDER BY aggregate_version DESC LIMIT 1").get(created.recruitment.id) as { payload_json: string };
  assert.equal(JSON.parse(event.payload_json).operation, 'recruitment.expired');
});

test('editing a published project recruitment updates and removes its optional document binding atomically', () => {
  const created = service.createPublishedProjectRecruitment({
    professorId: 'professor-c06', title: 'Editable recruitment', pageId: 'activity-page-c06',
  }, 'admin-c06');
  const updated = service.updatePublishedProjectRecruitment(created.recruitment.id, {
    title: 'Editable recruitment updated', pageId: null, expectedVersion: created.recruitment.version,
  }, 'admin-c06');
  assert.equal(updated.project.title, 'Editable recruitment updated');
  assert.equal(updated.project.pageId, null);
  assert.equal(updated.recruitment.title, 'Editable recruitment updated');
});

test('the content publisher can edit and withdraw a published project recruitment from its card', () => {
  const created = service.createPublishedProjectRecruitment({
    professorId: 'professor-c06', title: 'Publisher-owned recruitment', pageId: 'activity-page-c06',
  }, 'publisher-c06');
  assert.equal(created.recruitment.canEdit, true);
  const updated = service.updatePublishedProjectRecruitment(created.recruitment.id, {
    title: 'Publisher-owned recruitment updated', expectedVersion: created.recruitment.version,
  }, 'publisher-c06');
  assert.equal(updated.recruitment.title, 'Publisher-owned recruitment updated');
  const withdrawn = service.withdrawRecruitment(updated.recruitment.id, 'publisher-c06');
  assert.equal(withdrawn.status, 'withdrawn');
  assert.equal(service.getProject(created.project.id, 'publisher-c06').status, 'cancelled');
});

test('expired open team posts read as closed and have a persistence maintenance hook', () => {
  const expired = service.createTeamPost({ title: 'Expired call', targetType: 'other', expiresAt: '2026-10-01T00:00:00Z', neededRoles: [] }, 'student-c06');
  assert.equal(service.getTeamPost(expired.id, 'student-c06').status, 'closed');
  assert.equal((db.prepare('SELECT status FROM research_team_posts WHERE id=?').get(expired.id) as { status: string }).status, 'open');
  assert.equal(service.closeExpiredTeamPosts(db, now), 1);
  assert.equal((db.prepare('SELECT status FROM research_team_posts WHERE id=?').get(expired.id) as { status: string }).status, 'closed');
});
