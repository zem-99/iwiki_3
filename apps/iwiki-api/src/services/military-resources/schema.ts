import type Database from 'better-sqlite3';
export function initMilitarySchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS military_uploads(
      id TEXT PRIMARY KEY, original_name TEXT NOT NULL, mime TEXT NOT NULL, size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL, uploaded_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
      registration_json TEXT
    );
    CREATE TABLE IF NOT EXISTS military_resources(
      id TEXT PRIMARY KEY, title TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('课件','真题','复习笔记','其他资料')),
      year INTEGER CHECK(year IS NULL OR year BETWEEN 1900 AND 2100), note TEXT NOT NULL,
      upload_id TEXT NOT NULL UNIQUE REFERENCES military_uploads(id), author_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_military_upload_actor ON military_uploads(uploaded_by,created_at);
    CREATE INDEX IF NOT EXISTS idx_military_resources_kind ON military_resources(deleted_at,kind,created_at);
  `);
}
