import bcrypt from 'bcryptjs';
import { db } from '../db/init.js';

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const BCRYPT_ROUNDS = 10;

/** 用户不存在时也跑一次 bcrypt，避免用响应时间枚举邮箱 */
const DUMMY_HASH = bcrypt.hashSync('iwiki-local-fallback-dummy', BCRYPT_ROUNDS);

export function normalizeLocalEmail(value: string): string {
  return value.trim().toLowerCase();
}

/** 返回错误文案；合法返回 null */
export function validateLocalPassword(password: unknown): string | null {
  if (typeof password !== 'string') return '密码格式不正确';
  if (password.length < MIN_PASSWORD_LENGTH) return `密码至少 ${MIN_PASSWORD_LENGTH} 位`;
  if (password.length > MAX_PASSWORD_LENGTH) return `密码不能超过 ${MAX_PASSWORD_LENGTH} 位`;
  return null;
}

export function hasLocalPassword(userId: string): boolean {
  const row = db
    .prepare('SELECT 1 AS ok FROM local_credentials WHERE user_id = ?')
    .get(userId) as { ok: number } | undefined;
  return Boolean(row);
}

export async function setLocalPassword(userId: string, password: string): Promise<string> {
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const updatedAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO local_credentials (user_id, password_hash, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       password_hash = excluded.password_hash,
       updated_at = excluded.updated_at`
  ).run(userId, hash, updatedAt);
  return updatedAt;
}

function findUserIdsByEmail(email: string): string[] {
  const rows = db
    .prepare('SELECT id FROM users WHERE LOWER(TRIM(email)) = ?')
    .all(email) as { id: string }[];
  return rows.map((row) => row.id);
}

/**
 * 校验本地备用密码，成功返回用户 id。
 * 邮箱重复或没有备用密码时一律返回 null，不区分原因。
 */
export async function verifyLocalLogin(email: string, password: string): Promise<string | null> {
  const ids = findUserIdsByEmail(normalizeLocalEmail(email));
  if (ids.length !== 1) {
    await bcrypt.compare(password, DUMMY_HASH);
    return null;
  }
  const row = db
    .prepare('SELECT password_hash FROM local_credentials WHERE user_id = ?')
    .get(ids[0]) as { password_hash: string } | undefined;
  if (!row) {
    await bcrypt.compare(password, DUMMY_HASH);
    return null;
  }
  const ok = await bcrypt.compare(password, row.password_hash);
  return ok ? ids[0] : null;
}
