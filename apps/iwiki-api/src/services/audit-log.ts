import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import type { AuditLog } from '../types.js';

/** 保留的最大条数：超出后淘汰最旧的，避免日志表无限增长 */
const MAX_AUDIT_LOGS = 20000;
/** 每 N 次写入才做一次淘汰检查，避免每次写都 count 一遍 */
const PRUNE_INTERVAL = 200;
let writesSincePrune = 0;

export interface AuditLogInput {
  userId?: string;
  userName?: string;
  method: string;
  path: string;
  action: string;
  targetType?: string;
  targetId?: string;
  status: number;
  ip?: string;
  detail?: string;
  durationMs?: number;
}

export interface AuditLogQuery {
  userId?: string;
  action?: string;
  q?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

interface AuditLogRow {
  id: string;
  user_id: string;
  user_name: string;
  method: string;
  path: string;
  action: string;
  target_type: string;
  target_id: string;
  status: number;
  ip: string;
  detail: string;
  duration_ms: number;
  created_at: string;
}

function mapAuditLog(row: AuditLogRow): AuditLog {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    method: row.method,
    path: row.path,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    status: row.status,
    ip: row.ip,
    detail: row.detail,
    durationMs: row.duration_ms,
    createdAt: row.created_at,
  };
}

function pruneAuditLogs() {
  const row = db.prepare('SELECT COUNT(*) AS c FROM audit_logs').get() as { c: number };
  const overflow = row.c - MAX_AUDIT_LOGS;
  if (overflow <= 0) return;
  db.prepare(
    `DELETE FROM audit_logs WHERE id IN (
       SELECT id FROM audit_logs ORDER BY created_at ASC LIMIT ?
     )`
  ).run(overflow);
}

/** 写入一条审计日志；调用方无需关心失败（记不上日志不应影响主流程） */
export function insertAuditLog(input: AuditLogInput) {
  db.prepare(
    `INSERT INTO audit_logs
       (id, user_id, user_name, method, path, action, target_type, target_id,
        status, ip, detail, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    nanoid(),
    input.userId ?? '',
    input.userName ?? '',
    input.method,
    input.path,
    input.action,
    input.targetType ?? '',
    input.targetId ?? '',
    input.status,
    input.ip ?? '',
    input.detail ?? '',
    input.durationMs ?? 0,
    new Date().toISOString()
  );

  if (++writesSincePrune >= PRUNE_INTERVAL) {
    writesSincePrune = 0;
    pruneAuditLogs();
  }
}

export function listAuditLogs(query: AuditLogQuery) {
  const where: string[] = [];
  const params: (string | number)[] = [];

  if (query.userId) {
    where.push('user_id = ?');
    params.push(query.userId);
  }
  if (query.action) {
    where.push('action = ?');
    params.push(query.action);
  }
  if (query.from) {
    where.push('created_at >= ?');
    params.push(query.from);
  }
  if (query.to) {
    where.push('created_at <= ?');
    params.push(query.to);
  }
  if (query.q) {
    where.push(
      '(user_name LIKE ? OR action LIKE ? OR path LIKE ? OR detail LIKE ? OR target_id LIKE ?)'
    );
    const like = `%${query.q}%`;
    params.push(like, like, like, like, like);
  }

  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 200);
  const page = Math.max(query.page ?? 1, 1);

  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM audit_logs ${clause}`).get(...params) as { c: number }
  ).c;
  const rows = db
    .prepare(
      `SELECT * FROM audit_logs ${clause}
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize) as AuditLogRow[];

  return { logs: rows.map(mapAuditLog), total, page, pageSize };
}

/** 已出现过的动作类型（供管理端筛选项） */
export function listAuditActions() {
  return db
    .prepare(
      `SELECT action, COUNT(*) AS count
       FROM audit_logs
       GROUP BY action
       ORDER BY count DESC, action ASC`
    )
    .all() as { action: string; count: number }[];
}

/** 已产生过操作的用户（供管理端筛选项） */
export function listAuditUsers(limit = 200) {
  return db
    .prepare(
      `SELECT user_id AS userId, user_name AS userName, COUNT(*) AS count
       FROM audit_logs
       WHERE user_id <> ''
       GROUP BY user_id, user_name
       ORDER BY count DESC
       LIMIT ?`
    )
    .all(limit) as { userId: string; userName: string; count: number }[];
}
