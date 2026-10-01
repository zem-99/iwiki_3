import { db } from '../../db/init.js';
import { gzipText } from './gzip.js';
import { buildReverseDiffPatch } from './diff-generator.js';
import { getLatestRevNo, loadRevisionText } from './revision-loader.js';
import { SNAPSHOT_INTERVAL } from './types.js';
import { normalizeMarkdownContent } from '../markdown-normalize.js';

/** 若页面尚无版本，从 pages.content 初始化 rev 1 快照 */
export function ensureInitialRevision(pageId: string, editorUid: string): number {
  const existing = db.prepare('SELECT deleted_at FROM pages WHERE id = ?').get(pageId) as
    | { deleted_at: string | null }
    | undefined;
  if (!existing || existing.deleted_at) {
    throw Object.assign(new Error('页面不存在或已删除'), { status: 404 });
  }
  const latest = getLatestRevNo(pageId);
  if (latest > 0) return latest;

  const page = db.prepare('SELECT content, page_config FROM pages WHERE id = ?').get(pageId) as
    | { content: string; page_config: string | null }
    | undefined;
  if (!page) throw new Error('页面不存在');

  const now = Date.now();
  const content = page.content ?? '';
  // 初始版本也记录当时的页面配置，结构化文档的第一个版本才能回滚
  db.prepare(
    `INSERT INTO wiki_revision
      (page_id, rev_no, editor_uid, is_snapshot, full_content, reverse_diff, config_snapshot, create_ts, expire_mark)
     VALUES (?, 1, ?, 1, ?, NULL, ?, ?, 0)`
  ).run(pageId, editorUid, gzipText(content), page.page_config ?? null, now);

  db.prepare('UPDATE pages SET latest_rev_no = 1 WHERE id = ?').run(pageId);
  return 1;
}

export function appendRevision(
  pageId: string,
  editorUid: string,
  newText: string,
  config?: Record<string, unknown>
): { newRevNo: number } {
  const normalized = normalizeMarkdownContent(newText);
  const prevRevNo = ensureInitialRevision(pageId, editorUid);
  const prevText = loadRevisionText(pageId, prevRevNo);
  const newRevNo = prevRevNo + 1;
  const now = Date.now();
  const isSnapshot = newRevNo % SNAPSHOT_INTERVAL === 0;
  // 结构化配置随每一个版本快照保存，回滚时才能与正文一起还原。
  const configSnapshot = config === undefined ? null : JSON.stringify(config);

  if (isSnapshot) {
    db.prepare(
      `INSERT INTO wiki_revision
        (page_id, rev_no, editor_uid, is_snapshot, full_content, reverse_diff, config_snapshot, create_ts, expire_mark)
       VALUES (?, ?, ?, 1, ?, NULL, ?, ?, 0)`
    ).run(pageId, newRevNo, editorUid, gzipText(normalized), configSnapshot, now);
  } else {
    const patch = buildReverseDiffPatch(prevText, normalized);
    db.prepare(
      `INSERT INTO wiki_revision
        (page_id, rev_no, editor_uid, is_snapshot, full_content, reverse_diff, config_snapshot, create_ts, expire_mark)
       VALUES (?, ?, ?, 0, NULL, ?, ?, ?, 0)`
    ).run(pageId, newRevNo, editorUid, patch, configSnapshot, now);
  }

  const updatedAt = new Date().toISOString().slice(0, 10);
  db.prepare('UPDATE pages SET content = ?, latest_rev_no = ?, updated_at = ? WHERE id = ?').run(
    normalized,
    newRevNo,
    updatedAt,
    pageId
  );

  return { newRevNo };
}
