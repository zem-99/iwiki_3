import { db } from '../../db/init.js';
import { gzipJson, gzipText, gunzipJson, gunzipText } from './gzip.js';
import { CONFLICT_DRAFT_TTL_MS } from './types.js';
import type { ConflictItem } from './types.js';

export function cleanupExpiredConflictDrafts(now = Date.now()) {
  db.prepare('DELETE FROM wiki_temp_draft WHERE expire_ts < ?').run(now);
}

export function saveConflictDraft(
  pageId: string,
  userId: string,
  baseRevNo: number,
  mergedText: string,
  conflictList: ConflictItem[]
) {
  const now = Date.now();
  db.prepare(
    `INSERT INTO wiki_temp_draft
      (page_id, user_id, base_rev_no, conflict_draft, conflict_json, create_ts, expire_ts)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(page_id, user_id) DO UPDATE SET
       base_rev_no = excluded.base_rev_no,
       conflict_draft = excluded.conflict_draft,
       conflict_json = excluded.conflict_json,
       create_ts = excluded.create_ts,
       expire_ts = excluded.expire_ts`
  ).run(
    pageId,
    userId,
    baseRevNo,
    gzipText(mergedText),
    gzipJson(conflictList),
    now,
    now + CONFLICT_DRAFT_TTL_MS
  );
}

export function getConflictDraft(pageId: string, userId: string) {
  cleanupExpiredConflictDrafts();
  const row = db
    .prepare(
      `SELECT base_rev_no, conflict_draft, conflict_json, expire_ts
       FROM wiki_temp_draft WHERE page_id = ? AND user_id = ? AND expire_ts >= ?`
    )
    .get(pageId, userId, Date.now()) as
    | {
        base_rev_no: number;
        conflict_draft: Buffer;
        conflict_json: Buffer;
        expire_ts: number;
      }
    | undefined;

  if (!row) return null;

  return {
    baseRevNo: row.base_rev_no,
    mergedDraft: gunzipText(row.conflict_draft),
    conflictList: gunzipJson<ConflictItem[]>(row.conflict_json),
    expireTs: row.expire_ts,
  };
}

export function deleteConflictDraft(pageId: string, userId: string) {
  db.prepare('DELETE FROM wiki_temp_draft WHERE page_id = ? AND user_id = ?').run(pageId, userId);
}
