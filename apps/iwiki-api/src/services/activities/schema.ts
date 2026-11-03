import type Database from 'better-sqlite3';

export function initActivitySchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS activity_series (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      typical_month INTEGER CHECK(typical_month BETWEEN 1 AND 12),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_series_org ON activity_series(organization_id, typical_month);

    CREATE TABLE IF NOT EXISTS activities (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      series_id TEXT NOT NULL REFERENCES activity_series(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL DEFAULT '',
      source_message_id TEXT UNIQUE REFERENCES dingtalk_robot_messages(message_id) ON DELETE SET NULL,
      starts_at TEXT,
      ends_at TEXT,
      edition_year INTEGER,
      awards_json TEXT NOT NULL DEFAULT '{}',
      links_json TEXT NOT NULL DEFAULT '[]',
      edited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      edited_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activities_org_dates ON activities(organization_id, ends_at, starts_at);
    CREATE INDEX IF NOT EXISTS idx_activities_series ON activities(series_id, edition_year DESC);

    CREATE TABLE IF NOT EXISTS activity_processing (
      message_id TEXT PRIMARY KEY REFERENCES dingtalk_robot_messages(message_id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK(status IN ('pending','ready','ignored','failed')),
      activity_id TEXT REFERENCES activities(id) ON DELETE SET NULL,
      error TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_processing_status ON activity_processing(status, updated_at);

    CREATE TABLE IF NOT EXISTS activity_favorites (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_type TEXT NOT NULL CHECK(target_type IN ('activity','series')),
      target_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(user_id, target_type, target_id)
    );
    CREATE INDEX IF NOT EXISTS idx_activity_favorites_user ON activity_favorites(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS activity_comments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      target_type TEXT NOT NULL CHECK(target_type IN ('activity','series')),
      target_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES activity_comments(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_comments_target ON activity_comments(target_type, target_id, created_at);

    CREATE TABLE IF NOT EXISTS activity_reminders (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      notified_at TEXT,
      PRIMARY KEY(user_id, activity_id)
    );
    CREATE INDEX IF NOT EXISTS idx_activity_reminders_due ON activity_reminders(notified_at);

    CREATE TABLE IF NOT EXISTS activity_edit_history (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      editor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_edit_history_activity ON activity_edit_history(activity_id, created_at DESC);
  `);
  const columns = new Set(db.prepare('PRAGMA table_info(activities)').all().map((row) => (row as { name: string }).name));
  if (!columns.has('edited_by')) db.exec('ALTER TABLE activities ADD COLUMN edited_by TEXT REFERENCES users(id) ON DELETE SET NULL');
  if (!columns.has('edited_at')) db.exec('ALTER TABLE activities ADD COLUMN edited_at TEXT');
}
