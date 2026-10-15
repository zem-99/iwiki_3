import { researchDataRoot } from './data-root.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-c16-golden-e2e-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.RESEARCH_PROFESSOR_SPACE_ID = 'space-c16-golden';
process.env.RESEARCH_SYNC_ACTOR_USER_ID = 'sync-c16-golden';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const packageRoot = join(researchDataRoot, 'mentor-golden-sample-4');
const packageDirectories = readdirSync(packageRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory());
assert.equal(packageDirectories.length, 1);
const goldenRoot = join(packageRoot, packageDirectories[0]!.name);
const readJson = <T>(name: string): T => JSON.parse(readFileSync(join(goldenRoot, name), 'utf8')) as T;

const importEnvelopeData = readJson<Record<string, unknown>>('c16-full-import.json');
const documentManifest = readJson<Array<{
  professorExternalKey: string;
  professorName: string;
  documentFile: string;
}>>('document-manifest.json');
const paperCatalog = readJson<Array<{ professorExternalKey: string; originalTitle: string }>>('papers/paper-catalog.json');
const selectedDigests = readJson<Array<{ professorExternalKey: string; originalTitle: string }>>('papers/selected-paper-digests.json');
const validationReport = readJson<{ counts: Record<string, number> }>('validation-report.json');

const { db, initSchema } = await import('../../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
const { importEnvelope } = await import('./imports.js');
const { initializeProfessorManualBody } = await import('./professor-manual-body.js');
const {
  getOrCreateProfessorDocument,
  getProfessorDocument,
} = await import('./universal-document-adapter.js');
const { listProfessors, setProfessorUserBinding } = await import('./professors.js');
const {
  createProject,
  createRecruitment,
  endRecruitment,
  publishRecruitment,
  updateProject,
  updateRecruitment,
} = await import('./projects-recruitments-team-posts.js');
const { runResearchDocumentSyncCycle } = await import('./managed-section-sync.js');
const { getShowcaseDocument } = await import('./showcase.js');
const { mapPage } = await import('../permission.js');

const fixedNow = '2026-10-05T00:00:00.000Z';
initSchema();
const insertUser = db.prepare('INSERT INTO users (id, name) VALUES (?, ?)');
for (const [id, name] of [
  ['admin-c16-golden', 'Golden Admin'],
  ['sync-c16-golden', 'Golden Sync Actor'],
  ['student-c16-golden', 'Golden Student'],
  ['bound-professor-c16-golden', 'Bound Professor'],
]) insertUser.run(id, name);
pinTestSessionsForAllUsers();
db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-c16-golden', 'Golden Research Team');
db.prepare(`
  INSERT INTO spaces (id, team_id, name, visibility, updated_at, is_personal, member_access)
  VALUES ('space-c16-golden', 'team-c16-golden', 'Golden Research Space', 'public', ?, 0, 'viewer')
`).run(fixedNow);
db.prepare(`
  INSERT INTO research_space_admins (user_id, added_by, created_at)
  VALUES ('admin-c16-golden', 'admin-c16-golden', ?)
`).run(fixedNow);

after(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function count(table: string): number {
  return (db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count;
}

function professorId(externalKey: string): string {
  const row = db.prepare(`
    SELECT id FROM research_professors WHERE source_system = ? AND external_key = ?
  `).get('sysu-sse-official', externalKey) as { id: string } | undefined;
  assert.ok(row, externalKey);
  return row.id;
}

function loadPage(pageId: string) {
  return mapPage(db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as Parameters<typeof mapPage>[0]);
}

function manualSnapshot(content: string): string {
  const managedHeadings = new Set(['## 在研课题与本科生招募', '## 开放项目', '## 项目与竞赛动态']);
  const output: string[] = [];
  let inManaged = false;
  for (const line of content.split('\n')) {
    if (managedHeadings.has(line.trim())) {
      inManaged = true;

      continue;
    }
    if (inManaged && /^#{1,2}\s+/.test(line)) inManaged = false;
    if (!inManaged) output.push(line);
  }
  return output.join('\n').trimEnd();
}

test('four-professor golden sample dry-runs, imports, initializes documents and survives C14 updates', async () => {
  const dryRun = importEnvelope(importEnvelopeData, 'admin-c16-golden', true, db);
  assert.equal(dryRun.status, 'succeeded');
  assert.equal(dryRun.summary.error, 0);
  assert.deepEqual(dryRun.errors, []);
  assert.equal(dryRun.summary.create, 26);
  assert.equal(count('research_professors'), 0, 'dry-run must roll back professors');
  assert.equal(count('research_directions'), 0, 'dry-run must roll back directions');

  const imported = importEnvelope(importEnvelopeData, 'admin-c16-golden', false, db);
  assert.equal(imported.status, 'succeeded');
  assert.equal(imported.summary.error, 0);
  assert.equal(imported.summary.create, 26);
  assert.equal(count('research_professors'), validationReport.counts.professors);
  assert.equal(count('research_directions'), validationReport.counts.directionsUsed);
  assert.equal(count('research_professor_directions'), validationReport.counts.professorDirectionLinks);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM research_professors WHERE user_id IS NOT NULL').get() as { count: number }).count, 0);

  const repeated = importEnvelope(importEnvelopeData, 'admin-c16-golden', false, db);
  assert.equal(repeated.status, 'succeeded');
  assert.deepEqual(repeated.summary, { create: 0, update: 0, unchanged: 26, error: 0 });
  assert.equal(count('research_professors'), 4);
  assert.equal(count('research_directions'), 22);
  assert.equal(count('research_professor_directions'), 23);

  const pageByProfessor = new Map<string, string>();
  for (const item of documentManifest) {
    const id = professorId(item.professorExternalKey);
    const provisioned = getOrCreateProfessorDocument(id, 'admin-c16-golden');
    const markdown = readFileSync(join(goldenRoot, item.documentFile), 'utf8');
    const initialized = await initializeProfessorManualBody(id, markdown, 'admin-c16-golden');
    assert.equal(initialized.documentId, provisioned.documentId);
    const target = getProfessorDocument(id, 'student-c16-golden');
    assert.equal(target.state, 'ready');
    assert.equal(target.clickable, true);
    assert.equal(target.canEdit, false);
    assert.equal(target.href, `/space/space-c16-golden/page/${encodeURIComponent(target.pageId!)}`);
    pageByProfessor.set(item.professorExternalKey, target.pageId!);
  }
  assert.equal(count('research_professor_document_bindings'), validationReport.counts.documents);
  assert.equal(pageByProfessor.size, 4);

  assert.equal(paperCatalog.length, validationReport.counts.officialPapers);
  assert.equal(selectedDigests.length, validationReport.counts.selectedPaperDigests);
  for (const paper of paperCatalog) {
    assert.ok(loadPage(pageByProfessor.get(paper.professorExternalKey)!).content.includes(paper.originalTitle), paper.originalTitle);
  }
  for (const digest of selectedDigests) {
    assert.ok(loadPage(pageByProfessor.get(digest.professorExternalKey)!).content.includes(digest.originalTitle), digest.originalTitle);
  }

  const cards = listProfessors({ page: 1, pageSize: 20, limit: 20, offset: 0 }, 'student-c16-golden', db);
  assert.equal(cards.total, 4);
  assert.ok(cards.items.every((card) => card.document.clickable && card.document.href?.startsWith('/space/space-c16-golden/page/')));

  const first = documentManifest[0]!;
  const firstProfessorId = professorId(first.professorExternalKey);
  setProfessorUserBinding(firstProfessorId, { userId: 'bound-professor-c16-golden' }, 'admin-c16-golden');
  assert.equal(getProfessorDocument(firstProfessorId, 'bound-professor-c16-golden').canEdit, true);
  assert.equal(getProfessorDocument(professorId(documentManifest[1]!.professorExternalKey), 'bound-professor-c16-golden').canEdit, false);
  assert.equal(getProfessorDocument(firstProfessorId, 'admin-c16-golden').canEdit, true);

  const firstPageId = pageByProfessor.get(first.professorExternalKey)!;
  const beforeManagedUpdates = loadPage(firstPageId);
  const preservedManual = manualSnapshot(beforeManagedUpdates.content);
  const preservedPaperTitle = paperCatalog.find((paper) => paper.professorExternalKey === first.professorExternalKey)!.originalTitle;

  const recruitment = createRecruitment({
    professorId: firstProfessorId,
    title: '黄金样本招募 v1',
    summary: '黄金样本招募简介',
    status: 'draft',
  }, 'admin-c16-golden');
  const published = publishRecruitment(recruitment.id, 'admin-c16-golden');
  db.prepare(`
    INSERT INTO pages (id, space_id, title, content, editor_id, visibility, page_type, updated_at)
    VALUES ('page-open-project-c16', 'space-c16-golden', '黄金样本项目 v1', '',
            'admin-c16-golden', 'public', 'universal', ?)
  `).run(fixedNow);
  const project = createProject({
    title: '黄金样本项目 v1',
    summary: '黄金样本项目简介',
    status: 'active',
    pageId: 'page-open-project-c16',
    professors: [{ professorId: firstProfessorId, role: 'lead' }],
  }, 'admin-c16-golden');
  const projectRecruitment = createRecruitment({
    professorId: firstProfessorId,
    projectId: project.id,
    title: '黄金样本项目招募',
  }, 'admin-c16-golden');
  publishRecruitment(projectRecruitment.id, 'admin-c16-golden');
  const professorShowcase = getShowcaseDocument(firstPageId, db)!;
  assert.deepEqual(professorShowcase.openProjects, [{
    id: project.id,
    title: '黄金样本项目 v1',
    href: '/space/space-c16-golden/page/page-open-project-c16',
  }]);
  assert.deepEqual(await runResearchDocumentSyncCycle(), { processed: 4, failed: 0, rescheduled: 0 });
  let afterManagedUpdate = loadPage(firstPageId);
  assert.equal(afterManagedUpdate.content.match(/黄金样本招募 v1/g)?.length, 1);
  assert.equal(afterManagedUpdate.content.match(/黄金样本项目 v1/g)?.length, 1);
  assert.match(afterManagedUpdate.content, /\/space\/space-c16-golden\/page\/page-open-project-c16/);
  assert.equal(manualSnapshot(afterManagedUpdate.content), preservedManual);
  assert.ok(afterManagedUpdate.content.includes(preservedPaperTitle));

  endRecruitment(projectRecruitment.id, 'admin-c16-golden');
  assert.deepEqual(getShowcaseDocument(firstPageId, db)!.openProjects, []);
  {
    const cycle = await runResearchDocumentSyncCycle();
    assert.equal(cycle.failed,0);
    assert.equal(cycle.rescheduled,0);
    assert.ok(cycle.processed>=2,'lifecycle events and any additive open-project repair are consumed');
  }
  afterManagedUpdate = loadPage(firstPageId);
  assert.doesNotMatch(afterManagedUpdate.content, /黄金样本项目 v1/);
  assert.equal(manualSnapshot(afterManagedUpdate.content), preservedManual);
  assert.ok(afterManagedUpdate.content.includes(preservedPaperTitle));

  updateRecruitment(recruitment.id, { expectedVersion: published.version, title: '黄金样本招募 v2' }, 'admin-c16-golden');
  updateProject(project.id, { expectedVersion: (db.prepare('SELECT version FROM research_projects WHERE id=?').get(project.id) as {version:number}).version, title: '黄金样本项目 v2' }, 'admin-c16-golden');
  // Ending the final recruitment already completed the linked project.
  // Only the still-published standalone recruitment needs another projection event.
  assert.deepEqual(await runResearchDocumentSyncCycle(), {processed:1,failed:0,rescheduled:0});
  afterManagedUpdate = loadPage(firstPageId);
  assert.doesNotMatch(afterManagedUpdate.content, /黄金样本招募 v1|黄金样本项目 v1/);
  assert.equal(afterManagedUpdate.content.match(/黄金样本招募 v2/g)?.length, 1);
  assert.doesNotMatch(afterManagedUpdate.content, /黄金样本项目 v2/);
  assert.equal(afterManagedUpdate.content.match(/## 在研课题与本科生招募/g)?.length, 1);
  assert.equal(afterManagedUpdate.content.match(/## 开放项目/g)?.length ?? 0, 0);
  assert.equal(manualSnapshot(afterManagedUpdate.content), preservedManual);
  assert.ok(afterManagedUpdate.content.includes(preservedPaperTitle));
});
