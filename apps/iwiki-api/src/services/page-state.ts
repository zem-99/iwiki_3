import { db } from '../db/init.js';

/**
 * 文档发布状态：0=未发布草稿（仅创建者/协同编辑者可见），1=已发布。
 * 旧数据该列为 NULL/缺省，读取时按已发布处理，不在这里做回填，避免启动时全表扫描。
 */
export function isPublished(pageId: string): boolean {
  const row = db.prepare('SELECT published FROM pages WHERE id = ?').get(pageId) as
    | { published?: number | null }
    | undefined;
  if (!row) return false;
  return row.published === undefined || row.published === null ? true : Boolean(row.published);
}

export function setPublished(pageId: string, published: boolean) {
  db.prepare('UPDATE pages SET published = ? WHERE id = ?').run(published ? 1 : 0, pageId);
}
