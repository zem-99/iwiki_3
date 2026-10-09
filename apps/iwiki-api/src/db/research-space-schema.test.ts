import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const testDataDir = mkdtempSync(join(tmpdir(), 'iwiki-research-schema-'));
process.env.IWIKI_DATA_DIR = testDataDir;

const { db, initSchema, resetDatabase } = await import('./init.js');

const RESEARCH_TABLES = [
  'research_meetings',
  'research_professors',
  'research_directions',
  'research_professor_directions',
  'research_groups',
  'research_group_professors',
  'research_meeting_schedules',
  'research_competitions',
  'research_activities',
  'research_projects',
  'research_project_professors',
  'research_recruitments',
  'research_team_posts',
  'research_team_post_roles',
  'research_professor_document_bindings',
  'research_space_admins',
  'research_knowledge_refs',
  'research_managed_sections',
  'research_domain_events',
  'research_sync_logs',
  'research_import_runs',
  // C13R additive permission/catalog extension (see domain-contract.md).
  'research_space_role_memberships',
  'research_space_publishers',
  'research_competition_catalog',
  'research_catalog_import_state',
] as const;

after(() => {
  db.close();
  rmSync(testDataDir, { recursive: true, force: true });
});

test('empty database initialization creates research tables and preserves course, organization and military schemas', () => {
  initSchema();
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'research_%'")
    .all() as Array<{ name: string }>;
  assert.deepEqual(new Set(tables.map((row) => row.name)), new Set(RESEARCH_TABLES));

  for (const table of ['course_courses','organization_members','military_resources']) {
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table),table);
  }
  const legacyTables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'spaces', 'pages')")
    .all() as Array<{ name: string }>;
  assert.deepEqual(new Set(legacyTables.map((row) => row.name)), new Set(['users', 'spaces', 'pages']));
});

test('initialization is idempotent and does not alter existing pages or spaces', () => {
  const now = '2026-10-04T00:00:00.000Z';
  db.prepare('INSERT INTO users (id, name) VALUES (?, ?)').run('user_schema', 'Schema User');
  db.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team_schema', 'Schema Team');
  db.prepare('INSERT INTO spaces (id, team_id, name, updated_at) VALUES (?, ?, ?, ?)')
    .run('space_schema', 'team_schema', 'Existing Space', now);
  db.prepare('INSERT INTO pages (id, space_id, title, editor_id, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run('page_schema', 'space_schema', 'Existing Page', 'user_schema', now);

  initSchema();
  initSchema();

  assert.equal((db.prepare('SELECT name FROM spaces WHERE id = ?').get('space_schema') as { name: string }).name, 'Existing Space');
  assert.equal((db.prepare('SELECT title FROM pages WHERE id = ?').get('page_schema') as { title: string }).title, 'Existing Page');
});

test('critical unique, foreign-key and primary-direction constraints are enforced', () => {
  const now = '2026-10-04T00:00:00.000Z';
  const insertProfessor = db.prepare(`
    INSERT INTO research_professors
      (id, user_id, name, source_system, external_key, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  insertProfessor.run('prof_schema_1', 'user_schema', 'Professor One', 'test', 'prof-1', now, now);
  assert.throws(
    () => insertProfessor.run('prof_schema_2', 'user_schema', 'Professor Two', 'test', 'prof-2', now, now),
    /UNIQUE constraint failed/,
  );
  assert.throws(
    () => insertProfessor.run('prof_schema_3', null, 'Professor Three', 'test', 'prof-1', now, now),
    /UNIQUE constraint failed/,
  );
  insertProfessor.run('prof_schema_4', null, 'Professor Four', 'test', 'prof-4', now, now);

  db.prepare(`
    INSERT INTO research_directions (id, name, created_at, updated_at)
    VALUES ('direction_schema_1', 'Direction One', ?, ?), ('direction_schema_2', 'Direction Two', ?, ?)
  `).run(now, now, now, now);
  db.prepare(`
    INSERT INTO research_professor_directions (professor_id, direction_id, is_primary, created_at)
    VALUES ('prof_schema_1', 'direction_schema_1', 1, ?)
  `).run(now);
  assert.throws(
    () => db.prepare(`
      INSERT INTO research_professor_directions (professor_id, direction_id, is_primary, created_at)
      VALUES ('prof_schema_1', 'direction_schema_2', 1, ?)
    `).run(now),
    /UNIQUE constraint failed/,
  );
  assert.throws(
    () => db.prepare(`
      INSERT INTO research_professor_directions (professor_id, direction_id, is_primary, created_at)
      VALUES ('missing_professor', 'direction_schema_2', 0, ?)
    `).run(now),
    /FOREIGN KEY constraint failed/,
  );

  db.prepare(`
    INSERT INTO research_professor_document_bindings
      (professor_id, document_id, created_at, updated_at)
    VALUES ('prof_schema_1', 'page_schema', ?, ?)
  `).run(now, now);
  assert.throws(
    () => db.prepare(`
      INSERT INTO research_professor_document_bindings
        (professor_id, document_id, created_at, updated_at)
      VALUES ('prof_schema_4', 'page_schema', ?, ?)
    `).run(now, now),
    /UNIQUE constraint failed/,
  );
});

test('meeting schedule rejects malformed time and accepts a valid HH:mm value', () => {
  const now = '2026-10-04T00:00:00.000Z';
  db.prepare(`
    INSERT INTO research_groups (id, kind, name, created_at, updated_at)
    VALUES ('group_schema', 'research_group', 'Schema Group', ?, ?)
  `).run(now, now);
  const insertMeeting = db.prepare(`
    INSERT INTO research_meeting_schedules
      (id, group_id, weekday, start_time, end_time, meeting_mode, meeting_code, created_at, updated_at)
    VALUES (?, 'group_schema', 1, ?, ?, 'online', '123456', ?, ?)
  `);
  assert.throws(() => insertMeeting.run('meeting_bad', 'ab:cd', '10:00', now, now), /CHECK constraint failed/);
  assert.doesNotThrow(() => insertMeeting.run('meeting_good', '09:30', '10:30', now, now));
});

test('deleting a KnowledgeRef target page degrades to a retained missing binding', () => {
  const now = '2026-10-04T00:00:00.000Z';
  db.prepare('INSERT INTO pages (id, space_id, title, editor_id, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run('page_knowledge', 'space_schema', 'Knowledge Target', 'user_schema', now);
  db.prepare(`
    INSERT INTO research_knowledge_refs
      (id, ref_type, ref_key, label, target_kind, target_document_id, created_at, updated_at)
    VALUES ('knowledge_schema', 'technology', 'sqlite', 'SQLite', 'document', 'page_knowledge', ?, ?)
  `).run(now, now);

  db.prepare('DELETE FROM pages WHERE id = ?').run('page_knowledge');
  const row = db.prepare(`
    SELECT target_kind, target_document_id FROM research_knowledge_refs WHERE id = 'knowledge_schema'
  `).get() as { target_kind: string | null; target_document_id: string | null };
  assert.deepEqual(row, { target_kind: 'document', target_document_id: null });
});

test('resetDatabase clears research rows together with legacy business data', () => {
  resetDatabase();
  for (const table of RESEARCH_TABLES) {
    const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number };
    assert.equal(row.count, 0, `${table} should be empty after reset`);
  }
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM pages').get() as { count: number }).count, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM spaces').get() as { count: number }).count, 0);
});
