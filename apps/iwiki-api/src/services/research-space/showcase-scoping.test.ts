import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'research-showcase-scope-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.RESEARCH_PROFESSOR_SPACE_ID = 'showcase-research-scope';
const { db, initSchema } = await import('../../db/init.js');
const { getShowcaseDocument, getShowcaseSources } = await import('./showcase.js');
initSchema();

const now = '2026-10-09T00:00:00.000Z';
db.prepare('INSERT INTO users(id,name) VALUES(?,?)').run('showcase-owner', 'Owner');
db.prepare('INSERT INTO teams(id,name) VALUES(?,?)').run('showcase-team', 'Research');
db.prepare(`
  INSERT INTO spaces(id,team_id,name,visibility,updated_at,is_personal)
  VALUES ('showcase-research-scope','showcase-team','Research','public',?,0),
         ('showcase-public-scope','showcase-team','Public','public',?,0)
`).run(now, now);
db.prepare(`
  INSERT INTO pages(id,space_id,title,content,editor_id,visibility,page_type,updated_at)
  VALUES ('showcase-professor-page','showcase-research-scope','吴嘉婧','','showcase-owner','public','universal',?),
         ('showcase-direction-outside','showcase-public-scope','Direction','','showcase-owner','public','universal',?),
         ('showcase-paper-outside','showcase-public-scope','Paper','','showcase-owner','public','universal',?),
         ('showcase-project-outside','showcase-public-scope','Project','','showcase-owner','public','universal',?)
`).run(now, now, now, now);
db.prepare(`
  INSERT INTO research_professors(id,user_id,name,created_at,updated_at,created_by,updated_by)
  VALUES ('showcase-professor','showcase-owner','吴嘉婧',?,?, 'showcase-owner','showcase-owner')
`).run(now, now);
db.prepare(`
  INSERT INTO research_professor_document_bindings
    (professor_id,document_id,status,created_at,updated_at,created_by)
  VALUES ('showcase-professor','showcase-professor-page','active',?,?,'showcase-owner')
`).run(now, now);

after(() => { db.close(); rmSync(dataDir, { recursive: true, force: true }); });

test('generated showcase Page hrefs resolve only in the configured research scope', () => {
  const paperKey = getShowcaseSources().teacherPapers.get('吴嘉婧')?.[0];
  assert.ok(paperKey);
  db.prepare(`
    INSERT INTO research_directions(id,name,external_key,is_enabled,created_at,updated_at)
    VALUES ('showcase-direction','Scoped Direction','showcase-direction',1,?,?)
  `).run(now, now);
  db.prepare(`
    INSERT INTO research_professor_directions(professor_id,direction_id,is_primary,sort_order,created_at)
    VALUES ('showcase-professor','showcase-direction',1,0,?)
  `).run(now);
  db.prepare(`
    INSERT INTO research_knowledge_refs
      (id,ref_type,ref_key,label,target_kind,target_document_id,is_enabled,created_at,updated_at)
    VALUES ('showcase-direction-ref','research_direction','showcase-direction','Direction','document','showcase-direction-outside',1,?,?),
           ('showcase-paper-ref','other',?,'Paper','document','showcase-paper-outside',1,?,?)
  `).run(now, now, `paper:${paperKey}`, now, now);
  db.prepare(`
    INSERT INTO research_projects(id,title,status,page_id,version,created_at,updated_at,created_by,updated_by)
    VALUES ('showcase-project','Scoped Project','active','showcase-project-outside',1,?,?, 'showcase-owner','showcase-owner')
  `).run(now, now);
  db.prepare(`
    INSERT INTO research_project_professors(project_id,professor_id,role,sort_order,created_at)
    VALUES ('showcase-project','showcase-professor','lead',0,?)
  `).run(now);

  const teacher = getShowcaseDocument('showcase-professor-page', db)!;

  assert.equal(teacher.directions.length, 1, JSON.stringify(teacher.directions));
  assert.equal(teacher.directions[0].href, null, JSON.stringify(teacher.directions));
  assert.ok([...teacher.selectedPapers, ...teacher.otherPapers]
    .every((paper: { href: string | null }) => paper.href === null), JSON.stringify(teacher.selectedPapers));
  assert.deepEqual(teacher.openProjects.map((project: { href: string }) => project.href), [
    '/research#/projects?project=showcase-project',
  ]);

  const direction = getShowcaseDocument('showcase-direction-outside', db)!;
  assert.equal(direction.pageId, null);
  assert.deepEqual(direction.professors.map((professor: { href: string | null }) => professor.href), [
    '/space/showcase-research-scope/page/showcase-professor-page',
  ]);
});
