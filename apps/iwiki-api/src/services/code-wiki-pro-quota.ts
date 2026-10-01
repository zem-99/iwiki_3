import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { isPlatformAdmin } from './platform-admin.js';

/** CodeWiki 内 DeepSeek V4 Pro 次数限额（新建 + 更新合计） */
export const CODE_WIKI_PRO_MODEL = 'deepseek-v4-pro';
export const CODE_WIKI_PRO_LIMIT = 3;

export function isCodeWikiProModel(modelId: string | null | undefined): boolean {
  return (modelId || '').trim() === CODE_WIKI_PRO_MODEL;
}

export type CodeWikiProQuotaInfo = {
  used: number;
  /** null = 无上限（管理员） */
  limit: number | null;
  remaining: number | null;
  unlimited: boolean;
};

/** 计入限额的用量：已预留 + 已消耗（取消排队会删 reserved） */
export function countCodeWikiProUsage(userId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS c FROM code_wiki_pro_usage
       WHERE user_id = ? AND status IN ('reserved', 'consumed')`
    )
    .get(userId) as { c: number };
  return Number(row?.c ?? 0);
}

export function getCodeWikiProQuota(userId: string): CodeWikiProQuotaInfo {
  if (isPlatformAdmin(userId)) {
    return { used: 0, limit: null, remaining: null, unlimited: true };
  }
  const used = countCodeWikiProUsage(userId);
  return {
    used,
    limit: CODE_WIKI_PRO_LIMIT,
    remaining: Math.max(0, CODE_WIKI_PRO_LIMIT - used),
    unlimited: false,
  };
}

/** 选用 Pro 时校验；非 Pro 直接放行 */
export function assertCanUseCodeWikiPro(userId: string, modelId: string | null | undefined) {
  if (!isCodeWikiProModel(modelId)) return getCodeWikiProQuota(userId);
  const info = getCodeWikiProQuota(userId);
  if (info.unlimited) return info;
  if ((info.used ?? 0) >= CODE_WIKI_PRO_LIMIT) {
    throw Object.assign(
      new Error(
        `DeepSeek V4 Pro 在 CodeWiki 中最多使用 ${CODE_WIKI_PRO_LIMIT} 次（新建与更新合计），已用完。请改选 Flash 或联系管理员。`
      ),
      { status: 403 }
    );
  }
  return info;
}

/** 入队时预留一次 Pro 额度；取消排队未开跑可退还 */
export function reserveCodeWikiProUsage(opts: {
  userId: string;
  codeWikiId: string;
  mode: string;
  jobId?: string | null;
}) {
  if (!opts.userId || !opts.codeWikiId) return null;
  const id = `cwpu-${nanoid(10)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO code_wiki_pro_usage (
      id, user_id, code_wiki_id, job_id, mode, status, created_at, consumed_at
    ) VALUES (?, ?, ?, ?, ?, 'reserved', ?, NULL)`
  ).run(id, opts.userId, opts.codeWikiId, opts.jobId ?? null, opts.mode, now);
  return id;
}

/** 任务真正开始跑时，把预留标为已消耗 */
export function consumeCodeWikiProUsage(codeWikiId: string, jobId?: string | null) {
  const now = new Date().toISOString();
  if (jobId) {
    const r = db
      .prepare(
        `UPDATE code_wiki_pro_usage SET status = 'consumed', consumed_at = ?, job_id = COALESCE(job_id, ?)
         WHERE code_wiki_id = ? AND status = 'reserved' AND (job_id IS NULL OR job_id = ?)`
      )
      .run(now, jobId, codeWikiId, jobId);
    if ((r.changes ?? 0) > 0) return;
  }
  db.prepare(
    `UPDATE code_wiki_pro_usage SET status = 'consumed', consumed_at = ?
     WHERE id = (
       SELECT id FROM code_wiki_pro_usage
       WHERE code_wiki_id = ? AND status = 'reserved'
       ORDER BY created_at DESC LIMIT 1
     )`
  ).run(now, codeWikiId);
}

/** 取消排队：退还尚未消耗的预留 */
export function refundCodeWikiProUsage(codeWikiId: string) {
  const result = db
    .prepare(
      `DELETE FROM code_wiki_pro_usage WHERE code_wiki_id = ? AND status = 'reserved'`
    )
    .run(codeWikiId);
  return result.changes ?? 0;
}
