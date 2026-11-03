import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initCourseSchema } from './schema.js';
import { createCourseRecord, getCourse, listResourceRows, updateCourse } from './repository.js';
import { createTestDb, course, seedLibrary } from './test-fixtures.js';

test('migration_is_additive_and_idempotent', () => {
  const db = createTestDb();
  try {
    const hostSnapshot = () => ['pages', 'spaces', 'page_allowed_users', 'wiki_revision'].map(t => db.prepare(`SELECT * FROM ${t}`).all());
    const before = hostSnapshot();
    initCourseSchema(db);
    const schema = db.prepare("SELECT type,name,sql FROM sqlite_master ORDER BY type,name").all();
    initCourseSchema(db);
    assert.deepEqual(db.prepare("SELECT type,name,sql FROM sqlite_master ORDER BY type,name").all(), schema);
    assert.deepEqual(hostSnapshot(), before);
    assert.equal((db.prepare('SELECT count(*) n FROM course_libraries').get() as { n: number }).n, 0);
    seedLibrary(db);
    assert.deepEqual(db.prepare('SELECT enabled,attachment_mode,version FROM course_libraries').get(), { enabled: 0, attachment_mode: 'blocked', version: 1 });
    createCourseRecord(db, { userId: 'u1' }, { ...course, name: ' 高等数学 ' });
    assert.throws(() => createCourseRecord(db, { userId: 'u1' }, { ...course, id: 'c2', indexPageId: 'index2' }));
    assert.equal((db.prepare('SELECT count(*) n FROM course_courses').get() as { n: number }).n, 1);
    db.prepare(`INSERT INTO course_resources
      (id,course_id,page_id,teacher_id,year,semester,kind,title,sequence,note,original_name,mime,size_bytes,download_name,filename,duplicate_key,contributor_id,created_at,status)
      VALUES ('r1','c1','resource1',NULL,2026,'秋','真题','合成题',NULL,'','原始.pdf','application/pdf',10,'合成.pdf','fake.pdf','[]','u1','2026-10-03T00:00:00.000Z','removed')`).run();
    initCourseSchema(db);
    assert.equal(listResourceRows(db, 'c1')[0].originalName, '原始.pdf');
    assert.equal(listResourceRows(db, 'c1')[0].status, 'removed');
    assert.equal(listResourceRows(db, 'c1')[0].filename, 'fake.pdf');
    assert.throws(() => db.prepare("DELETE FROM course_libraries WHERE id='l1'").run());
  } finally { db.close(); }
});

test('repository uses existing pages and preserves atomic CAS/history/projection versions', () => {
  const db = createTestDb();
  try {
    initCourseSchema(db); seedLibrary(db);
    assert.throws(() => createCourseRecord(db, { userId: 'u1' }, { ...course, indexPageId: 'missing' }));
    assert.equal(getCourse(db, 'c1'), null);
    createCourseRecord(db, { userId: 'u1' }, { ...course, teacherIds: ['t1'] });
    const updated = updateCourse(db, { userId: 'u1' }, 'c1', 1, { introduction: '新介绍', teacherIds: [] });
    assert.equal(updated.version, 2);
    assert.deepEqual(updated.teacherIds, []);
    assert.throws(() => updateCourse(db, { userId: 'u1' }, 'c1', 1, { name: '过期改名' }), { code: 'CONFLICT' });
    assert.equal(getCourse(db, 'c1')!.name, '高等数学');
    assert.deepEqual(db.prepare('SELECT version,actor_id FROM course_history ORDER BY version').all(), [{ version: 1, actor_id: 'u1' }, { version: 2, actor_id: 'u1' }]);
    assert.deepEqual(db.prepare('SELECT desired_version,applied_version,status FROM course_index_sync').get(), { desired_version: 2, applied_version: 0, status: 'pending' });
    assert.throws(() => updateCourse(db, { userId: 'u1' }, 'c1', 2, { teacherIds: ['missing'] }));
    assert.equal(getCourse(db, 'c1')!.version, 2);
    assert.equal((db.prepare('SELECT count(*) n FROM course_history').get() as { n: number }).n, 2);
    assert.throws(() => updateCourse(db, { userId: 'u1' }, 'c1', 2, { contributorId: 'forged' } as never));
  } finally { db.close(); }
});

test('course uniqueness is library scoped and teachers cannot cross libraries', () => {
  const db = createTestDb();
  try {
    initCourseSchema(db); seedLibrary(db);
    db.prepare("INSERT INTO course_libraries (id,root_space_id) VALUES ('l2','s1')").run();
    db.prepare("INSERT INTO course_teachers (id,library_id,name) VALUES ('t2','l2','外库教师')").run();
    assert.throws(() => createCourseRecord(db, { userId: 'u1' }, { ...course, teacherIds: ['t2'] }));
    createCourseRecord(db, { userId: 'u1' }, course);
    createCourseRecord(db, { userId: 'u1' }, { ...course, id: 'c2', libraryId: 'l2', indexPageId: 'index2' });
    assert.equal(getCourse(db, 'c2')!.libraryId, 'l2');
    assert.throws(() => createCourseRecord(db, { userId: 'u1' }, { ...course, id: 'c3', indexPageId: 'ordinary', normalizedName: 'bypass', name: ' Ａ ' }));
  } finally { db.close(); }
});

test('schema rejects cross-library teacher links and conflicting managed document IDs', () => {
  const db = createTestDb();
  try {
    initCourseSchema(db); seedLibrary(db);
    createCourseRecord(db, { userId: 'u1' }, course);
    db.prepare("INSERT INTO course_libraries (id,root_space_id) VALUES ('l2','s1')").run();
    db.prepare("INSERT INTO course_teachers (id,library_id,name) VALUES ('t2','l2','外库教师')").run();
    assert.throws(() => db.prepare("INSERT INTO course_course_teachers VALUES ('c1','t2')").run());
    const insert = db.prepare(`INSERT INTO course_resources
      (id,course_id,page_id,teacher_id,year,semester,kind,title,sequence,original_name,mime,size_bytes,download_name,filename,duplicate_key,contributor_id,created_at)
      VALUES (?, 'c1', ?, ?, 2026, '秋', '真题', '合成题', NULL, '原始.pdf','application/pdf',10,'合成.pdf','fake.pdf','[]','u1','2026-10-03T00:00:00.000Z')`);
    assert.throws(() => insert.run('cross', 'resource1', 't2'));
    assert.throws(() => insert.run('index-conflict', 'index1', null));
    insert.run('r1', 'resource1', null);
    assert.throws(() => createCourseRecord(db, { userId: 'u1' }, { ...course, id: 'c2', name: '另一课程', normalizedName: '另一课程', indexPageId: 'resource1' }));
    assert.throws(() => db.prepare("UPDATE course_resources SET teacher_id='t2' WHERE id='r1'").run());
    assert.throws(() => db.prepare("UPDATE course_resources SET page_id='index1' WHERE id='r1'").run());
  } finally { db.close(); }
});

test('host init mounts the additive schema with no library/page side effects', async () => {
  process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-t1-host-mount-'));
  const { db, initSchema } = await import('../../db/init.js');
  try {
    initSchema(); initSchema();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'course_%' ORDER BY name").all() as { name: string }[];
    assert.deepEqual(tables.map(r => r.name), ['course_applications','course_course_teachers','course_courses','course_download_history','course_grants','course_history','course_idempotency','course_index_sync','course_lessons','course_libraries','course_messages','course_ocr_cache','course_reports','course_resources','course_saved_courses','course_teachers','course_test_roles','course_upload_attempts','course_uploads']);
    assert.deepEqual(db.prepare('SELECT (SELECT count(*) FROM course_libraries) libraries,(SELECT count(*) FROM spaces) spaces,(SELECT count(*) FROM pages) pages').get(), { libraries: 0, spaces: 0, pages: 0 });
  } finally { db.close(); }
});

test('duplicate revisions remain allowed and idempotency is unique per actor/key', () => {
  const db = createTestDb();
  try {
    initCourseSchema(db); seedLibrary(db); createCourseRecord(db, { userId: 'u1' }, course);
    db.prepare("INSERT INTO users VALUES ('u2')").run();
    db.prepare("INSERT INTO pages VALUES ('resource2','s1','合成资料2','public','{}',1)").run();
    const insert = db.prepare(`INSERT INTO course_resources
      (id,course_id,page_id,teacher_id,year,semester,kind,title,sequence,original_name,mime,size_bytes,download_name,filename,duplicate_key,contributor_id,created_at)
      VALUES (?, 'c1', ?, NULL, 2026, '秋', '真题', '合成题', NULL, '原始.pdf','application/pdf',10,'合成.pdf','fake.pdf','same-key','u1','2026-10-03T00:00:00.000Z')`);
    insert.run('r1', 'resource1'); insert.run('r2', 'resource2');
    assert.equal(listResourceRows(db, 'c1').length, 2);
    const replay = db.prepare(`INSERT INTO course_idempotency (actor_id,key,request_digest,resource_id,result_json,created_at)
      VALUES (?,'k1',?,'r1','{}','2026-10-03T00:00:00.000Z')`);
    replay.run('u1', 'digest1');
    assert.throws(() => replay.run('u1', 'digest2'));
    assert.doesNotThrow(() => replay.run('u2', 'digest1'));
    assert.throws(() => db.prepare("UPDATE course_courses SET version=1.5 WHERE id='c1'").run());
    assert.throws(() => db.prepare("UPDATE course_resources SET sequence=0 WHERE id='r1'").run());
  } finally { db.close(); }
});
