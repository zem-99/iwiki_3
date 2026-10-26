import { createHash, randomBytes } from 'crypto';
import { db } from '../db/init.js';

/**
 * 一次授权请求的短期状态（state / nonce / PKCE verifier / redirect_uri）。
 *
 * 服务端保存 verifier，浏览器只拿到 state；回调时按 state 取回并立即删除，
 * 因此 state 只能用一次，重放或伪造都查不到记录。
 */
export type SsoAuthRequest = {
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
};

const TTL_MS = 10 * 60 * 1000;

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

export function purgeExpiredSsoStates(): number {
  return db
    .prepare('DELETE FROM sso_auth_requests WHERE expires_at <= ?')
    .run(iso(Date.now())).changes;
}

export function createSsoAuthRequest(redirectUri: string): {
  state: string;
  nonce: string;
  codeChallenge: string;
  codeVerifier: string;
} {
  purgeExpiredSsoStates();
  const state = randomBytes(24).toString('hex');
  const nonce = randomBytes(16).toString('hex');
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  const now = Date.now();
  db.prepare(
    `INSERT INTO sso_auth_requests (state_hash, nonce, code_verifier, redirect_uri, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(hash(state), nonce, codeVerifier, redirectUri, iso(now), iso(now + TTL_MS));
  return { state, nonce, codeChallenge, codeVerifier };
}

/** 一次性消费 state：命中即删除；过期/不存在返回 null。 */
export function consumeSsoAuthRequest(state: string): SsoAuthRequest | null {
  if (!/^[a-f0-9]{32,128}$/i.test(state)) return null;
  const row = db
    .prepare(
      'SELECT nonce, code_verifier, redirect_uri, expires_at FROM sso_auth_requests WHERE state_hash = ?'
    )
    .get(hash(state)) as
    | { nonce: string; code_verifier: string; redirect_uri: string; expires_at: string }
    | undefined;
  if (!row) return null;
  db.prepare('DELETE FROM sso_auth_requests WHERE state_hash = ?').run(hash(state));
  if (new Date(row.expires_at).getTime() <= Date.now()) return null;
  return {
    nonce: row.nonce,
    codeVerifier: row.code_verifier,
    redirectUri: row.redirect_uri,
  };
}