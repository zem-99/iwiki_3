import { createHash, randomBytes } from 'crypto';
import type Database from 'better-sqlite3';
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';

/**
 * 登录会话（session）——「谁在调用 API」的服务端凭证。
 *
 * 历史实现把 users.id 直接当 Bearer token 用（`Authorization: Bearer user-oauth-561`），
 * 而 users.id 来自 OAuth 源站的 user_id（递增整数）、且 /api/auth/users/search 会把 id
 * 返回给任意登录用户 —— 也就是说凭证本身是可猜、可枚举的公开信息，拿到别人的 id 就等于
 * 登录成别人，鉴权形同虚设。
 *
 * 现在登录态改为服务端签发的**随机不透明 token**：
 * - 32 字节随机数（256 bit），前缀 `iwks_` 便于日志里一眼分辨「会话凭证 / API Token」；
 * - 库里只存 SHA-256（与 api_tokens 同一套做法），库被读到也拿不出可用凭证；
 * - 校验走 token_hash 唯一索引，不认识的 token 一律 401，无法枚举、无法伪造；
 * - 30 天滑动过期（每次用到剩余寿命不足一半就补满），可单独吊销，也可全端下线。
 *
 * `iwk_` 前缀的 API Token（api_tokens 表）语义不变，仍是给 Obsidian / MCP 等第三方
 * 集成的长期凭证，带 read / read-write / full 分级。
 */

/** 仅用于人类可读的日志区分；校验不依赖前缀（见 verifySession）。 */
export const SESSION_TOKEN_PREFIX = 'iwks_';

const TOKEN_BYTES = 32;
const DEFAULT_TTL_DAYS = 30;
/** last_used_at 写库节流：1 分钟内不重复写 */
const TOUCH_THROTTLE_MS = 60 * 1000;
/** 单用户并发会话上限，超出时淘汰最旧的一个，避免设备越注册越多导致无法登录 */
const MAX_ACTIVE_SESSIONS_PER_USER = 20;
/** 兜底：异常超长输入直接拒绝，避免无意义的哈希与日志噪音 */
const MAX_TOKEN_LEN = 256;

export type SessionMeta = { userAgent?: string; ip?: string; orgId?: string };

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/**
 * 会话有效期（天）。用函数而非模块常量：loadEnvFile() 在模块导入之后才执行，
 * 顶层读 process.env 会读不到 .env 里的值。
 */
export function sessionTtlMs(): number {
  const raw = Number(process.env.IWIKI_SESSION_TTL_DAYS);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 365) return raw * 86400000;
  return DEFAULT_TTL_DAYS * 86400000;
}

type SessionRow = {
  id: string;
  user_id: string;
  token_hash: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string;
  revoked_at: string | null;
  user_agent: string;
  ip: string;
  org_id: string | null;
};

function insertSession(
  userId: string,
  token: string,
  meta: SessionMeta,
  database: Database.Database = db
): string {
  const ttl = sessionTtlMs();
  const now = Date.now();
  const id = `sess-${nanoid(8)}`;
  database.prepare(
    `INSERT INTO user_sessions (id, user_id, token_hash, created_at, last_used_at, expires_at, user_agent, ip, org_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    userId,
    hashToken(token),
    iso(now),
    iso(now),
    iso(now + ttl),
    String(meta.userAgent ?? '').slice(0, 300),
    String(meta.ip ?? '').slice(0, 100),
    meta.orgId ?? null
  );
  // 超出上限：按 created_at 淘汰最旧的（刚插入的这条最晚，不会被淘汰）
  const active = database
    .prepare('SELECT COUNT(*) as c FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL')
    .get(userId) as { c: number };
  if (active.c > MAX_ACTIVE_SESSIONS_PER_USER) {
    database.prepare(
      `DELETE FROM user_sessions
       WHERE user_id = ? AND revoked_at IS NULL
         AND id IN (
           SELECT id FROM user_sessions
           WHERE user_id = ? AND revoked_at IS NULL
           ORDER BY created_at ASC
           LIMIT ?
         )`
    ).run(userId, userId, active.c - MAX_ACTIVE_SESSIONS_PER_USER);
  }
  return id;
}

/** 签发新会话，返回明文 token（仅此一次，库里只存哈希）。 */
export function createSession(userId: string, meta: SessionMeta = {}): string {
  const token = `${SESSION_TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString('hex')}`;
  insertSession(userId, token, meta);
  return token;
}

/**
 * 用固定 token 建会话——**只给自动化测试与内网自测脚本**固定凭证用。
 * 生产登录流程必须走 createSession 的随机 token；固定值熵为零，可被猜到。
 */
export function pinSessionToken(
  userId: string,
  token: string,
  meta: SessionMeta = {},
  database: Database.Database = db
): string {
  if (!token || token.length > MAX_TOKEN_LEN) throw new Error('固定 token 长度非法');
  const existing = database
    .prepare('SELECT id FROM user_sessions WHERE token_hash = ?')
    .get(hashToken(token)) as { id: string } | undefined;
  if (existing) {
    database
      .prepare('UPDATE user_sessions SET user_id = ?, revoked_at = NULL WHERE id = ?')
      .run(userId, existing.id);
    return existing.id;
  }
  return insertSession(userId, token, meta, database);
}

/**
 * 校验会话凭证：命中返回所属用户与会话 id，并滑动续期 / 节流更新 last_used_at。
 * 不依赖前缀——这样测试里固定的凭证（pinSessionToken）也能走同一条校验路径。
 */
export function verifySession(
  token: string
): { userId: string; sessionId: string; orgId: string | null } | null {
  if (!token || token.length > MAX_TOKEN_LEN) return null;
  const row = db
    .prepare(
      'SELECT id, user_id, org_id, expires_at, last_used_at FROM user_sessions WHERE token_hash = ? AND revoked_at IS NULL'
    )
    .get(hashToken(token)) as {
    id: string;
    user_id: string;
    org_id: string | null;
    expires_at: string;
    last_used_at: string | null;
  } | undefined;
  if (!row) return null;

  const now = Date.now();
  const expiresAt = new Date(row.expires_at).getTime();
  if (!Number.isFinite(expiresAt) || expiresAt <= now) {
    // 过期即作废（顺手标记，避免同一 token 反复命中）
    db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ?').run(iso(now), row.id);
    return null;
  }

  const ttl = sessionTtlMs();
  if (expiresAt - now < ttl / 2) {
    db.prepare('UPDATE user_sessions SET expires_at = ?, last_used_at = ? WHERE id = ?').run(
      iso(now + ttl),
      iso(now),
      row.id
    );
  } else if (!row.last_used_at || now - new Date(row.last_used_at).getTime() > TOUCH_THROTTLE_MS) {
    db.prepare('UPDATE user_sessions SET last_used_at = ? WHERE id = ?').run(iso(now), row.id);
  }

  return { userId: row.user_id, sessionId: row.id, orgId: row.org_id };
}

/** 切换当前会话进入的组织（只影响这一个设备/会话） */
export function setSessionOrganization(sessionId: string, orgId: string): boolean {
  const result = db
    .prepare('UPDATE user_sessions SET org_id = ? WHERE id = ? AND revoked_at IS NULL')
    .run(orgId, sessionId);
  return result.changes > 0;
}

/** 吊销当前会话（退出登录）。token 不存在或已吊销返回 false。 */
export function revokeSession(token: string): boolean {
  if (!token || token.length > MAX_TOKEN_LEN) return false;
  const result = db
    .prepare('UPDATE user_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
    .run(iso(Date.now()), hashToken(token));
  return result.changes > 0;
}

/** 吊销本人某个会话（下线某台设备）；非本人或不存在返回 false。 */
export function revokeSessionById(userId: string, sessionId: string): boolean {
  const result = db
    .prepare(
      'UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL'
    )
    .run(iso(Date.now()), sessionId, userId);
  return result.changes > 0;
}

/** 吊销某用户的全部会话（全端下线）。返回被吊销的数量。 */
export function revokeAllSessions(userId: string): number {
  const result = db
    .prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
    .run(iso(Date.now()), userId);
  return result.changes;
}

/** 本人可见的活跃会话列表（不含 token 本身，只含设备信息与时间）。 */
export function listSessions(userId: string) {
  const rows = db
    .prepare(
      `SELECT id, created_at, last_used_at, expires_at, user_agent, ip
       FROM user_sessions
       WHERE user_id = ? AND revoked_at IS NULL
       ORDER BY created_at DESC`
    )
    .all(userId) as Pick<SessionRow, 'id' | 'created_at' | 'last_used_at' | 'expires_at' | 'user_agent' | 'ip'>[];
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
    expiresAt: r.expires_at,
    userAgent: r.user_agent,
    ip: r.ip,
  }));
}

/** 清理过期与已吊销的会话；启动时与每日巡检调用。返回删除行数。 */
export function purgeExpiredSessions(): number {
  const result = db
    .prepare('DELETE FROM user_sessions WHERE revoked_at IS NOT NULL OR expires_at <= ?')
    .run(iso(Date.now()));
  return result.changes;
}
