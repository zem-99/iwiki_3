import { db } from '../../db/init.js';
import { gzipText } from './gzip.js';
import { loadRevisionText } from './revision-loader.js';
import { MAX_INCREMENTAL_REVS } from './types.js';

/** 保留窗口内最老的那条增量 rev_no —— 清理之后版本链的新起点 */
function keptBoundaryRevNo(pageId: string, keep: number): number | null {
  const row = db
    .prepare(
      `SELECT rev_no FROM wiki_revision
       WHERE page_id = ? AND is_snapshot = 0 AND expire_mark = 0
       ORDER BY rev_no DESC LIMIT 1 OFFSET ?`
    )
    .get(pageId, keep - 1) as { rev_no: number } | undefined;
  return row?.rev_no ?? null;
}

/**
 * 把某一版转成全量快照。
 *
 * 增量清理只保留最近 N 条，更早的会被物理删除。删除之前先把「保留窗口的起点」
 * 转成快照，那么从这一版往后的所有版本都只需要它之后的增量（全在窗口内），
 * 版本链就不会被删掉的增量拖断。
 * 转换失败（这条链本来就已经不完整）就放弃，交给 revision-loader 的完整性检查报错。
 */
function ensureSnapshotAt(pageId: string, revNo: number): boolean {
  const row = db
    .prepare(
      `SELECT is_snapshot FROM wiki_revision WHERE page_id = ? AND rev_no = ? AND expire_mark = 0`
    )
    .get(pageId, revNo) as { is_snapshot: number } | undefined;
  if (!row) return false;
  if (row.is_snapshot === 1) return true;
  try {
    const text = loadRevisionText(pageId, revNo);
    db.prepare(
      `UPDATE wiki_revision SET is_snapshot = 1, full_content = ?, reverse_diff = NULL
       WHERE page_id = ? AND rev_no = ?`
    ).run(gzipText(text), pageId, revNo);
    return true;
  } catch {
    return false;
  }
}

let lastVacuumAt = 0;
const VACUUM_INTERVAL_MS = 6 * 60 * 60 * 1000;

export function cleanupExpiredConflictDraftsStep(now = Date.now()) {
  db.prepare('DELETE FROM wiki_temp_draft WHERE expire_ts < ?').run(now);
}

export function markExpiredIncrementalRevisions() {
  const pages = db.prepare('SELECT DISTINCT page_id AS pageId FROM wiki_revision').all() as {
    pageId: string;
  }[];

  const markStmt = db.prepare(`
    UPDATE wiki_revision
    SET expire_mark = 1
    WHERE page_id = ?
      AND is_snapshot = 0
      AND expire_mark = 0
      AND rev_no NOT IN (
        SELECT rev_no FROM wiki_revision
        WHERE page_id = ? AND is_snapshot = 0 AND expire_mark = 0
        ORDER BY rev_no DESC
        LIMIT ?
      )
  `);

  for (const { pageId } of pages) {
    // 先补快照再标记删除：让保留下来的增量始终能从某个快照出发被还原
    const boundary = keptBoundaryRevNo(pageId, MAX_INCREMENTAL_REVS);
    if (boundary !== null) ensureSnapshotAt(pageId, boundary);
    markStmt.run(pageId, pageId, MAX_INCREMENTAL_REVS);
  }
}

export function deleteMarkedRevisionsBatch(limit = 100): number {
  const result = db.prepare('DELETE FROM wiki_revision WHERE expire_mark = 1 LIMIT ?').run(limit);
  return result.changes;
}

export function maybeVacuum(now = Date.now()) {
  if (now - lastVacuumAt < VACUUM_INTERVAL_MS) return;
  lastVacuumAt = now;
  try {
    db.exec('VACUUM');
    console.log('[wiki-collab] VACUUM completed');
  } catch (e) {
    console.warn('[wiki-collab] VACUUM failed', e);
  }
}

export function runCollabMaintenance() {
  try {
    cleanupExpiredConflictDraftsStep();
    db.prepare('DELETE FROM wiki_edit_lock WHERE expire_ts < ?').run(Date.now());
    markExpiredIncrementalRevisions();
    let deleted = 0;
    do {
      deleted = deleteMarkedRevisionsBatch(100);
    } while (deleted >= 100);
    maybeVacuum();
  } catch (e) {
    console.warn('[wiki-collab] maintenance error', e);
  }
}
