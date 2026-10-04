import Database from 'better-sqlite3';
import type { Course, Resource, ResourceInput } from './contracts.js';

// Synthetic host rows only. No production init import or on-disk database.
export function createTestDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY);
    CREATE TABLE spaces (id TEXT PRIMARY KEY);
    CREATE TABLE pages (id TEXT PRIMARY KEY, space_id TEXT REFERENCES spaces(id),
      content TEXT, visibility TEXT, page_config TEXT, version INTEGER);
    CREATE TABLE page_allowed_users (page_id TEXT REFERENCES pages(id), user_id TEXT REFERENCES users(id));
    CREATE TABLE wiki_revision (id TEXT PRIMARY KEY, page_id TEXT REFERENCES pages(id), rev_no INTEGER, content TEXT);
    INSERT INTO users VALUES ('u1');
    INSERT INTO spaces VALUES ('s1');
    INSERT INTO pages VALUES ('ordinary','s1','旧正文','private','{"original":true}',7);
    INSERT INTO page_allowed_users VALUES ('ordinary','u1');
    INSERT INTO wiki_revision VALUES ('rev1','ordinary',7,'旧版本');
    INSERT INTO pages VALUES ('index1','s1','合成索引','public','{}',1);
    INSERT INTO pages VALUES ('index2','s1','合成索引2','public','{}',1);
    INSERT INTO pages VALUES ('resource1','s1','合成资料正文','public','{}',1);
  `);
  return db;
}

export const course: Course & { normalizedName: string } = {
  id: 'c1', libraryId: 'l1', indexPageId: 'index1', name: '高等数学',
  normalizedName: '高等数学', grade: '大一', introduction: '合成介绍',
  coverUrl: null, teacherIds: [], version: 1,
};
export const slides: ResourceInput = {
  courseId: 'c1', teacherId: 't1', year: 2026, semester: '秋',
  kind: '课件', title: '极限', sequence: 2, note: '',
};
export function resource(patch: Partial<Resource> = {}): Resource {
  return { ...slides, id: 'r1', pageId: 'resource1', originalName: '原始.pdf',
    mime: 'application/pdf', sizeBytes: 10, downloadName: '合成.pdf', contributorId: 'u1',
    createdAt: '2026-10-03T00:00:00.000Z', version: 1, status: 'active', ...patch };
}

export function seedLibrary(db: Database.Database) {
  db.prepare('INSERT INTO course_libraries (id, root_space_id) VALUES (?, ?)').run('l1', 's1');
  db.prepare('INSERT INTO course_teachers (id, library_id, name) VALUES (?, ?, ?)').run('t1', 'l1', '张老师');
}
