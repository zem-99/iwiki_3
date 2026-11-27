import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';

export type AnnouncementDisplayMode = 'every_visit' | 'once_per_version';
export type AnnouncementStatus = 'offline' | 'published';

export interface AnnouncementDto {
  id: string;
  title: string;
  content: string;
  displayMode: AnnouncementDisplayMode;
  status: AnnouncementStatus;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

interface AnnouncementRow {
  id: string;
  title: string;
  content: string;
  display_mode: AnnouncementDisplayMode;
  status: AnnouncementStatus;
  created_at: string;
  updated_at: string;
  published_at: string | null;
}

export interface AnnouncementInput {
  title: string;
  content: string;
  displayMode: AnnouncementDisplayMode;
}

export function initAnnouncementSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS splash_announcements (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      display_mode TEXT NOT NULL CHECK(display_mode IN ('every_visit','once_per_version')),
      status TEXT NOT NULL CHECK(status IN ('offline','published')),
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      published_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_splash_announcements_status ON splash_announcements(status, updated_at DESC);
  `);
}

function mapAnnouncement(row: AnnouncementRow): AnnouncementDto {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    displayMode: row.display_mode,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
  };
}

function inputValue(input: Partial<AnnouncementInput>): AnnouncementInput {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const content = typeof input.content === 'string' ? input.content.trim() : '';
  if (!title || title.length > 100) throw Object.assign(new Error('公告标题必填且不能超过 100 字'), { status: 400 });
  if (!content || content.length > 20000) throw Object.assign(new Error('公告内容必填且不能超过 20000 字'), { status: 400 });
  if (input.displayMode !== 'every_visit' && input.displayMode !== 'once_per_version') {
    throw Object.assign(new Error('公告展示频率无效'), { status: 400 });
  }
  return { title, content, displayMode: input.displayMode };
}

function getAnnouncement(db: Database.Database, id: string): AnnouncementDto {
  const row = db.prepare('SELECT * FROM splash_announcements WHERE id=?').get(id) as AnnouncementRow | undefined;
  if (!row) throw Object.assign(new Error('公告不存在'), { status: 404 });
  return mapAnnouncement(row);
}

export function listActiveAnnouncements(db: Database.Database): AnnouncementDto[] {
  const rows = db.prepare("SELECT * FROM splash_announcements WHERE status='published' ORDER BY updated_at DESC").all() as AnnouncementRow[];
  return rows.map(mapAnnouncement);
}

export function listAllAnnouncements(db: Database.Database): AnnouncementDto[] {
  const rows = db.prepare('SELECT * FROM splash_announcements ORDER BY updated_at DESC').all() as AnnouncementRow[];
  return rows.map(mapAnnouncement);
}

export function createAnnouncement(db: Database.Database, creatorId: string, input: AnnouncementInput): AnnouncementDto {
  const value = inputValue(input);
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO splash_announcements(id,title,content,display_mode,status,created_by,created_at,updated_at)
    VALUES(?,?,?,?,'offline',?,?,?)`).run(id, value.title, value.content, value.displayMode, creatorId, now, now);
  return getAnnouncement(db, id);
}

export function updateAnnouncement(
  db: Database.Database,
  id: string,
  input: Partial<AnnouncementInput> & { status?: AnnouncementStatus },
): AnnouncementDto {
  const existing = getAnnouncement(db, id);
  const value = inputValue({
    title: input.title ?? existing.title,
    content: input.content ?? existing.content,
    displayMode: input.displayMode ?? existing.displayMode,
  });
  if (input.status !== undefined && input.status !== 'offline' && input.status !== 'published') {
    throw Object.assign(new Error('公告状态无效'), { status: 400 });
  }
  const status = input.status ?? existing.status;
  const now = new Date().toISOString();
  const publishedAt = status === 'published' ? existing.publishedAt ?? now : null;
  db.prepare(`UPDATE splash_announcements
    SET title=?,content=?,display_mode=?,status=?,updated_at=?,published_at=? WHERE id=?`)
    .run(value.title, value.content, value.displayMode, status, now, publishedAt, id);
  return getAnnouncement(db, id);
}
