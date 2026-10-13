import { createHash, randomBytes } from 'crypto';
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';

export const API_TOKEN_PREFIX = 'iwk_';
const MAX_ACTIVE_TOKENS_PER_USER = 10;
/** last_used_at 更新节流：1 分钟内不重复写库 */
const LAST_USED_THROTTLE_MS = 60 * 1000;

export type ApiTokenRow = {
  id: string;
  user_id: string;
  name: string;
  token_hash: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function isApiToken(value: string): boolean {
  return value.startsWith(API_TOKEN_PREFIX);
}

/** token 权限范围（MCP 安全模型 L0-L3）：read 只读 / read-write 含写 / full 全量 */
export type ApiTokenScope = 'read' | 'read-write' | 'full';
const SCOPES: ApiTokenScope[] = ['read', 'read-write', 'full'];

export function normalizeScope(v: unknown): ApiTokenScope {
  return SCOPES.includes(v as ApiTokenScope) ? (v as ApiTokenScope) : 'read-write';
}

/** 创建 token，返回明文（仅此一次）；超出上限抛错。默认可写（Obsidian 一键开源开箱即用），可显式降级只读 */
export function createApiToken(
  userId: string,
  name: string,
  scope: ApiTokenScope = 'read-write'
): { id: string; token: string; createdAt: string } {
  const active = db
    .prepare('SELECT COUNT(*) as c FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL')
    .get(userId) as { c: number };
  if (active.c >= MAX_ACTIVE_TOKENS_PER_USER) {
    throw new Error(`每个用户最多创建 ${MAX_ACTIVE_TOKENS_PER_USER} 个有效 Token，请先吊销不用的 Token`);
  }
  const token = `${API_TOKEN_PREFIX}${randomBytes(24).toString('hex')}`;
  const id = `tok-${nanoid(8)}`;
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO api_tokens (id, user_id, name, token_hash, created_at, scope) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, userId, name, hashToken(token), createdAt, scope);
  return { id, token, createdAt };
}

export function listApiTokens(userId: string) {
  const rows = db
    .prepare(
      `SELECT id, name, scope, created_at, last_used_at FROM api_tokens
       WHERE user_id = ? AND revoked_at IS NULL
       ORDER BY created_at DESC`
    )
    .all(userId) as { id: string; name: string; scope: string; created_at: string; last_used_at: string | null }[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    scope: normalizeScope(r.scope),
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
  }));
}

/** 吊销本人 token；不存在或非本人返回 false */
export function revokeApiToken(userId: string, tokenId: string): boolean {
  const result = db
    .prepare(
      `UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
    )
    .run(new Date().toISOString(), tokenId, userId);
  return result.changes > 0;
}

/** 校验明文 token，命中返回所属 user_id 与 scope，并节流更新 last_used_at */
export function verifyApiToken(token: string): { userId: string; scope: ApiTokenScope } | null {
  const row = db
    .prepare(
      `SELECT id, user_id, scope, last_used_at FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL`
    )
    .get(hashToken(token)) as
    | { id: string; user_id: string; scope: string; last_used_at: string | null }
    | undefined;
  if (!row) return null;
  const now = Date.now();
  if (!row.last_used_at || now - new Date(row.last_used_at).getTime() > LAST_USED_THROTTLE_MS) {
    db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(
      new Date(now).toISOString(),
      row.id
    );
  }
  return { userId: row.user_id, scope: normalizeScope(row.scope) };
}
