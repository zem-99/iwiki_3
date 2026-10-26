import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-session-test-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.IWIKI_ENV_FILE = join(dataDir, 'empty.env');
writeFileSync(process.env.IWIKI_ENV_FILE, '');

const { db, initSchema } = await import('../db/init.js');
initSchema();
const {
  createSession,
  pinSessionToken,
  verifySession,
  revokeSession,
  revokeSessionById,
  revokeAllSessions,
  listSessions,
  purgeExpiredSessions,
  sessionTtlMs,
  SESSION_TOKEN_PREFIX,
} = await import('./session.js');
const { resolveCredential, resolveUser, authMiddleware } = await import('../middleware/auth.js');
const { createApiToken } = await import('./api-token.js');

const VICTIM = 'user-oauth-561';
const ATTACKER = 'user-oauth-562';
const LIFECYCLE = 'user-oauth-563';
const { ensureUserInOrganization } = await import('./organization.js');
const { DEFAULT_ORG_ID } = await import('../constants/organization.js');
for (const id of [VICTIM, ATTACKER, LIFECYCLE]) {
  db.prepare('INSERT INTO users (id, name, role, oauth_id) VALUES (?, ?, ?, ?)').run(
    id,
    id === VICTIM ? '被冒充的受害者' : `用户 ${id}`,
    '编辑者',
    id.replace('user-oauth-', '')
  );
  // 业务用户必须有组织，否则内容接口会按未归属用户 403
  ensureUserInOrganization(id, DEFAULT_ORG_ID);
}

after(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const iso = (ms: number) => new Date(ms).toISOString();
/** 每个用例从干净的会话集开始，避免用例之间互相影响 */
const clearSessions = (userId: string) =>
  db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(userId);
const activeIds = (userId: string) =>
  (db.prepare('SELECT id FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL').all(userId) as { id: string }[]).map((r) => r.id);
const expiresAtOf = (userId: string) =>
  (db.prepare('SELECT expires_at FROM user_sessions WHERE user_id = ? AND revoked_at IS NULL').all(userId) as { expires_at: string }[]).map((r) => r.expires_at);

test('会话 token 是随机不透明串，与用户 ID 无关', () => {
  clearSessions(VICTIM);
  const token = createSession(VICTIM);
  assert.ok(token.startsWith(SESSION_TOKEN_PREFIX));
  assert.ok(token.length >= 40, 'token 要有足够的随机长度');
  assert.notEqual(token, VICTIM);
  assert.ok(!token.includes('561'), 'token 不该由用户 ID 派生');
  assert.notEqual(createSession(VICTIM), token, '两次签发的 token 必须不同');
});

test('库里只存哈希：读出 token_hash 也拿不出可用凭证', () => {
  clearSessions(VICTIM);
  const token = createSession(VICTIM);
  const row = db
    .prepare('SELECT token_hash FROM user_sessions WHERE user_id = ?')
    .get(VICTIM) as { token_hash: string };
  assert.notEqual(row.token_hash, token);
  assert.match(row.token_hash, /^[0-9a-f]{64}$/);
  assert.ok(!row.token_hash.includes(SESSION_TOKEN_PREFIX));
});

test('回归：把用户 ID 当 Bearer 用不再等于登录（旧漏洞）', () => {
  // 旧实现 resolveUser 回退到 getUserById(bearer)，猜到 id 就能冒充对方。
  assert.equal(resolveUser(VICTIM), undefined);
  assert.equal(resolveCredential(VICTIM), undefined);
  for (const guess of [ATTACKER, 'user-e2e-agent', 'admin', '561', '']) {
    assert.equal(resolveUser(guess), undefined, `${guess} 不应被接受`);
  }
});

test('authMiddleware：用户 ID 凭证 401，会话凭证放行，改一个字符也 401', async () => {
  const app = express();
  app.get('/probe', authMiddleware, (req, res) => res.json({ id: req.user!.id }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const forged = await fetch(`${base}/probe`, { headers: { Authorization: `Bearer ${VICTIM}` } });
    assert.equal(forged.status, 401);
    assert.match(String((await forged.json()).error), /重新登录/);

    const token = createSession(VICTIM);
    const ok = await fetch(`${base}/probe`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).id, VICTIM);

    const tampered = await fetch(`${base}/probe`, {
      headers: { Authorization: `Bearer ${token.slice(0, -1)}0` },
    });
    assert.equal(tampered.status, 401);

    const anonymous = await fetch(`${base}/probe`);
    assert.equal(anonymous.status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test('会话归属正确：A 的 token 解析成 A，不会串到 B', () => {
  clearSessions(VICTIM);
  clearSessions(ATTACKER);
  const tokenA = createSession(VICTIM);
  const tokenB = createSession(ATTACKER);
  assert.equal(resolveUser(tokenA)?.id, VICTIM);
  assert.equal(resolveUser(tokenB)?.id, ATTACKER);
});

test('过期会话被拒并标记吊销', () => {
  clearSessions(LIFECYCLE);
  const expiring = createSession(LIFECYCLE);
  db.prepare('UPDATE user_sessions SET expires_at = ? WHERE user_id = ?').run(
    iso(Date.now() - 1000),
    LIFECYCLE
  );
  assert.equal(verifySession(expiring), null);
  const row = db
    .prepare('SELECT revoked_at FROM user_sessions WHERE user_id = ?')
    .get(LIFECYCLE) as { revoked_at: string | null };
  assert.notEqual(row.revoked_at, null, '过期即标记吊销，避免同一 token 反复命中');
});

test('剩余寿命不足一半时滑动续期，接近满寿命时不写库', () => {
  clearSessions(LIFECYCLE);
  const sliding = createSession(LIFECYCLE);
  const ttl = sessionTtlMs();
  db.prepare('UPDATE user_sessions SET expires_at = ?, last_used_at = ? WHERE user_id = ?').run(
    iso(Date.now() + ttl / 2 - 60000),
    iso(Date.now() - 70000),
    LIFECYCLE
  );
  assert.ok(verifySession(sliding), '未过期会话应通过');
  const [extended] = expiresAtOf(LIFECYCLE);
  assert.ok(
    new Date(extended).getTime() >= Date.now() + ttl - 5000,
    '剩余寿命不足一半时应补满有效期'
  );

  // 寿命还长时不该续期（否则每个请求都写一次库）
  clearSessions(LIFECYCLE);
  const fresh = createSession(LIFECYCLE);
  const before = expiresAtOf(LIFECYCLE)[0];
  assert.ok(verifySession(fresh));
  assert.equal(expiresAtOf(LIFECYCLE)[0], before, '剩余寿命超过一半时不应续期');
});

test('吊销：单会话下线、按 id 下线（不能吊销别人的）、全端下线', () => {
  clearSessions(ATTACKER);
  const token = createSession(ATTACKER);
  assert.ok(verifySession(token));
  assert.equal(revokeSession(token), true);
  assert.equal(verifySession(token), null);
  assert.equal(revokeSession(token), false, '重复吊销应返回 false');

  const other = createSession(ATTACKER);
  const sessionId = verifySession(other)!.sessionId;
  assert.equal(revokeSessionById(VICTIM, sessionId), false, '不能吊销别人的会话');
  assert.equal(revokeSessionById(ATTACKER, sessionId), true);
  assert.equal(verifySession(other), null);

  createSession(ATTACKER);
  createSession(ATTACKER);
  assert.ok(revokeAllSessions(ATTACKER) >= 1);
  assert.equal(activeIds(ATTACKER).length, 0);
});

test('会话列表不泄露 token 本身', () => {
  clearSessions(VICTIM);
  const token = createSession(VICTIM);
  const sessions = listSessions(VICTIM);
  assert.ok(sessions.length >= 1);
  assert.ok(sessions.every((s) => !('token' in s) && !('token_hash' in s)));
  assert.ok(!JSON.stringify(sessions).includes(token));
  assert.ok(sessions[0].id.startsWith('sess-'));
});

test('并发会话有上限，超出时淘汰最旧的', () => {
  clearSessions(ATTACKER);
  const tokens: string[] = [];
  for (let i = 0; i < 25; i++) tokens.push(createSession(ATTACKER));
  assert.ok(activeIds(ATTACKER).length <= 20, `活跃会话应不超过上限，实际 ${activeIds(ATTACKER).length}`);
  assert.equal(verifySession(tokens[0]), null, '最旧的会话应被淘汰');
  assert.ok(verifySession(tokens[tokens.length - 1]), '最新签发的会话应有效');
});

test('purgeExpiredSessions 清掉过期与已吊销行', () => {
  clearSessions(LIFECYCLE);
  const expired = createSession(LIFECYCLE);
  db.prepare('UPDATE user_sessions SET expires_at = ? WHERE user_id = ?').run(
    iso(Date.now() - 1000),
    LIFECYCLE
  );
  const revoked = createSession(LIFECYCLE);
  revokeSession(revoked);
  const alive = createSession(LIFECYCLE);
  assert.ok(purgeExpiredSessions() >= 2);
  assert.equal(verifySession(expired), null);
  assert.equal(verifySession(revoked), null);
  assert.ok(verifySession(alive));
});

test('iwk_ API Token 语义不变：仍按 api_tokens 校验并带 scope', () => {
  const { token } = createApiToken(VICTIM, '测试 token', 'read');
  const credential = resolveCredential(token);
  assert.ok(credential);
  assert.equal(credential!.kind, 'api');
  assert.equal(credential!.scope, 'read');
  assert.equal(credential!.user.id, VICTIM);
  assert.equal(resolveCredential(`${token}tampered`), undefined);
});

test('自测固定凭证（pinSessionToken）走同一条校验路径', () => {
  pinSessionToken(VICTIM, 'fixed-e2e-credential');
  const credential = resolveCredential('fixed-e2e-credential');
  assert.ok(credential);
  assert.equal(credential!.kind, 'session');
  assert.equal(credential!.scope, 'full');
  assert.equal(revokeSession('fixed-e2e-credential'), true);
  assert.equal(resolveCredential('fixed-e2e-credential'), undefined);
});
