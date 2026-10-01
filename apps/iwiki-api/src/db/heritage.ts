import { db } from './init.js';

export const ACTIVITY_TYPES = [
  '社会实践活动', '文艺演出活动', '体育活动', '技术竞赛活动',
  '讲座活动', '会议活动', '休闲娱乐活动', '其他活动'
];

export const DEPARTMENTS = [
  '实践部主办', '技术部主办', '学职部主办',
  '文体部主办', '青媒部主办', '其他部主办'
];

const DEFAULT_METHOD_TYPES = [
  '资金报销流程', '志愿时上报流程', '场地申请流程',
  '嘉宾对接流程', '活动拍摄方法'
];

export function ensureHeritageTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS heritage_method_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS heritage_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      activity_type TEXT NOT NULL,
      department TEXT NOT NULL,
      file_url TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_ext TEXT NOT NULL,
      file_size INTEGER NOT NULL DEFAULT 0,
      cover_url TEXT,
      archive_url TEXT,
      archive_name TEXT,
      uploader_id INTEGER NOT NULL,
      uploader_name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS heritage_methods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      type_id INTEGER NOT NULL,
      file_url TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_ext TEXT NOT NULL,
      file_size INTEGER NOT NULL DEFAULT 0,
      cover_url TEXT,
      archive_url TEXT,
      archive_name TEXT,
      uploader_id INTEGER NOT NULL,
      uploader_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (type_id) REFERENCES heritage_method_types(id)
    );

    CREATE TABLE IF NOT EXISTS heritage_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      activity_type TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      cover_url TEXT,
      archive_url TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS heritage_media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      media_type TEXT NOT NULL,
      file_url TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_ext TEXT NOT NULL,
      file_size INTEGER NOT NULL DEFAULT 0,
      thumbnail_url TEXT,
      archive_url TEXT,
      archive_name TEXT,
      uploader_id INTEGER NOT NULL,
      uploader_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (event_id) REFERENCES heritage_events(id)
    );

    CREATE TABLE IF NOT EXISTS heritage_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      author_id INTEGER NOT NULL,
      author_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  const count = db.prepare('SELECT COUNT(*) as cnt FROM heritage_method_types').get() as { cnt: number };
  if (count.cnt === 0) {
    const insert = db.prepare(
      'INSERT INTO heritage_method_types (name, sort_order, created_at) VALUES (?, ?, ?)'
    );
    const now = Date.now();
    const tx = db.transaction((names: string[]) => {
      names.forEach((name, i) => insert.run(name, i, now));
    });
    tx(DEFAULT_METHOD_TYPES);
  }
}