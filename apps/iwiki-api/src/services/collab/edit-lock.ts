import { db } from '../../db/init.js';
import { LOCK_TTL_MS } from './types.js';

export function cleanupExpiredLocks(now = Date.now()) {
  db.prepare('DELETE FROM wiki_edit_lock WHERE expire_ts < ?').run(now);
}

export type LockInfo = {
  locked: boolean;
  lockedByMe: boolean;
  lockedByUserId?: string;
  expireTs?: number;
};

export function acquireEditLock(pageId: string, userId: string): LockInfo {
  cleanupExpiredLocks();
  const now = Date.now();
  const expireTs = now + LOCK_TTL_MS;

  const existing = db
    .prepare('SELECT user_id, expire_ts FROM wiki_edit_lock WHERE page_id = ?')
    .get(pageId) as { user_id: string; expire_ts: number } | undefined;

  if (existing && existing.expire_ts >= now && existing.user_id !== userId) {
    return {
      locked: true,
      lockedByMe: false,
      lockedByUserId: existing.user_id,
      expireTs: existing.expire_ts,
    };
  }

  db.prepare(
    `INSERT INTO wiki_edit_lock (page_id, user_id, expire_ts)
     VALUES (?, ?, ?)
     ON CONFLICT(page_id) DO UPDATE SET user_id = excluded.user_id, expire_ts = excluded.expire_ts`
  ).run(pageId, userId, expireTs);

  return { locked: true, lockedByMe: true, expireTs };
}

export function refreshEditLock(pageId: string, userId: string) {
  const now = Date.now();
  db.prepare('UPDATE wiki_edit_lock SET expire_ts = ? WHERE page_id = ? AND user_id = ?').run(
    now + LOCK_TTL_MS,
    pageId,
    userId
  );
}

export function releaseEditLock(pageId: string, userId: string) {
  db.prepare('DELETE FROM wiki_edit_lock WHERE page_id = ? AND user_id = ?').run(pageId, userId);
}
