import { db } from './init.js';

const NOTIFICATION_COLUMNS: Array<{ name: string; ddl: string }> = [
  { name: 'priority', ddl: "ADD COLUMN priority INTEGER NOT NULL DEFAULT 1" },
  { name: 'expires_at', ddl: 'ADD COLUMN expires_at TEXT' },
  { name: 'status', ddl: "ADD COLUMN status TEXT NOT NULL DEFAULT 'created'" },
  { name: 'updated_at', ddl: 'ADD COLUMN updated_at TEXT' },
  { name: 'error_message', ddl: 'ADD COLUMN error_message TEXT' },
];

/**
 * 确保通知表存在，且结构与 notification/storage 使用到的列一致。
 * 老库缺列时通过 ALTER TABLE 补齐，避免 "no such column" 运行时错误。
 */
export function ensureNotificationsTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      related_id TEXT,
      related_type TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      read_at TEXT,
      metadata TEXT,
      priority INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT,
      status TEXT NOT NULL DEFAULT 'created',
      updated_at TEXT,
      error_message TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(user_id, is_read, created_at DESC);
  `);

  const existing = new Set(
    db.prepare('PRAGMA table_info(notifications)').all().map((c: any) => c.name as string),
  );
  for (const col of NOTIFICATION_COLUMNS) {
    if (!existing.has(col.name)) {
      db.exec(`ALTER TABLE notifications ${col.ddl}`);
    }
  }
}
