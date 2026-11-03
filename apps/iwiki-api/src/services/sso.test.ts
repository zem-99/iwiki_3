/**
 * UniSSO 登录安全约束测试：`npx tsx --test src/services/sso.test.ts`。
 *
 * 断言的是「不能省」的部分：
 * - PKCE 必须是 S256，state 一次性；
 * - id_token 必须验签（RS256）、校验 iss/aud/exp/nonce；
 * - 本地账号只按 sub / 显式 sse_sub 关联，绝不按 email 自动合并；
 * - 有 sse_sub 就是集市账号，登录时自动加入 SSE，没有才需要申请审批。
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { exportJWK, SignJWT } from 'jose';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-sso-test-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.IWIKI_ENV_FILE = join(dataDir, 'empty.env');
writeFileSync(process.env.IWIKI_ENV_FILE, '');

const ISSUER = 'https://issuer.sso.test';
const CLIENT_ID = 'client-test';
const KID = 'test-key';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicJwk = { ...(await exportJWK(publicKey)), kid: KID, alg: 'RS256', use: 'sig' };
const jwksBody = JSON.stringify({ keys: [publicJwk] });

let server: Server;
await new Promise<void>((resolve) => {
  server = createServer((req, res) => {
    if (req.url === '/jwks.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(jwksBody);
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1', () => resolve());
});
const jwksUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/jwks.json`;

process.env.UNISSO_ISSUER = ISSUER;
process.env.UNISSO_CLIENT_ID = CLIENT_ID;
process.env.UNISSO_CLIENT_SECRET = 'super-secret';
process.env.UNISSO_REDIRECT_URI = 'http://localhost:5173/oauth/callback';
process.env.UNISSO_AUTHORIZE_URL = `${ISSUER}/authorize`;
process.env.UNISSO_TOKEN_URL = `${ISSUER}/api/oauth/token`;
process.env.UNISSO_USERINFO_URL = `${ISSUER}/api/oauth/userinfo`;
process.env.UNISSO_JWKS_URL = jwksUrl;

const { db, initSchema } = await import('../db/init.js');
initSchema();
const {
  createSsoAuthRequest,
  consumeSsoAuthRequest,
} = await import('./sso-state.js');
const { buildSsoAuthorizeUrl, verifySsoIdToken } = await import('./sso-client.js');
const { upsertSsoUser } = await import('./oauth-user.js');
const { DEFAULT_ORG_ID } = await import('../constants/organization.js');
const { backfillSseSubMembership } = await import('../db/organization-schema.js');

async function signIdToken(claims: Record<string, unknown>, opts: { audience?: string; issuer?: string; expiresIn?: number } = {}) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: KID })
    .setIssuer(opts.issuer ?? ISSUER)
    .setAudience(opts.audience ?? CLIENT_ID)
    .setSubject(String(claims.sub ?? 'sso-sub-1'))
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + (opts.expiresIn ?? 300))
    .sign(privateKey);
}

test('PKCE：S256 challenge 由 verifier 派生，且 state 只能消费一次', () => {
  const req = createSsoAuthRequest('http://localhost:5173/oauth/callback');
  const expected = createHash('sha256').update(req.codeVerifier).digest('base64url');
  assert.equal(req.codeChallenge, expected);
  assert.match(req.state, /^[a-f0-9]{48}$/);
  assert.notEqual(createSsoAuthRequest('x').state, req.state);

  const first = consumeSsoAuthRequest(req.state);
  assert.equal(first?.codeVerifier, req.codeVerifier);
  assert.equal(first?.nonce, req.nonce);
  assert.equal(first?.redirectUri, 'http://localhost:5173/oauth/callback');
  assert.equal(consumeSsoAuthRequest(req.state), null, '重放 state 必须失败');
  assert.equal(consumeSsoAuthRequest('forged-state'), null);
  assert.equal(consumeSsoAuthRequest('A'.repeat(300)), null);
});

test('过期的授权请求不能被消费', () => {
  const req = createSsoAuthRequest('http://localhost:5173/oauth/callback');
  db.prepare('UPDATE sso_auth_requests SET expires_at = ?').run(new Date(Date.now() - 1000).toISOString());
  assert.equal(consumeSsoAuthRequest(req.state), null);
});

test('授权地址：Code + PKCE S256，不带 client_secret', async () => {
  const req = createSsoAuthRequest('http://localhost:5173/oauth/callback');
  const url = new URL(
    await buildSsoAuthorizeUrl({
      state: req.state,
      nonce: req.nonce,
      codeChallenge: req.codeChallenge,
      redirectUri: 'http://localhost:5173/oauth/callback',
    })
  );
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('client_id'), CLIENT_ID);
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:5173/oauth/callback');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), req.codeChallenge);
  assert.equal(url.searchParams.get('state'), req.state);
  assert.equal(url.searchParams.get('nonce'), req.nonce);
  assert.equal(url.searchParams.get('client_secret'), null);
  assert.ok(!url.toString().includes('super-secret'));
});

test('id_token：验签 + iss/aud/nonce 全通过才返回身份', async () => {
  const idToken = await signIdToken({ sub: 'sso-sub-1', nonce: 'n-1', sso_sub: 'sso-sub-1' });
  const payload = await verifySsoIdToken(idToken, 'n-1');
  assert.equal(payload.sub, 'sso-sub-1');
  assert.equal(payload.sso_sub, 'sso-sub-1');
});

test('id_token：nonce / aud / iss / exp 任一不符都拒绝', async () => {
  const valid = await signIdToken({ sub: 'sso-sub-1', nonce: 'n-1' });
  await assert.rejects(() => verifySsoIdToken(valid, 'n-2'), /nonce/);
  await assert.rejects(() => verifySsoIdToken(valid, ''), /nonce/);

  const wrongAud = await signIdToken({ sub: 'sso-sub-1', nonce: 'n-1' }, { audience: 'other-app' });
  await assert.rejects(() => verifySsoIdToken(wrongAud, 'n-1'));

  const wrongIss = await signIdToken({ sub: 'sso-sub-1', nonce: 'n-1' }, { issuer: 'https://evil.test' });
  await assert.rejects(() => verifySsoIdToken(wrongIss, 'n-1'));

  const expired = await signIdToken({ sub: 'sso-sub-1', nonce: 'n-1' }, { expiresIn: -10 });
  await assert.rejects(() => verifySsoIdToken(expired, 'n-1'));

  // 篡改签名
  const [h, p, s] = valid.split('.');
  const tampered = `${h}.${p}.${s!.slice(0, -4)}AAAA`;
  await assert.rejects(() => verifySsoIdToken(tampered, 'n-1'));
});

test('本地账号：只按 sse_sub 精确关联历史用户，不按 email 自动合并', () => {
  db.prepare(
    `INSERT INTO users (id, name, role, oauth_id, email, org_id)
     VALUES ('user-legacy', '老用户', '编辑者', 'legacy-561', 'legacy@example.com', ?)`
  ).run(DEFAULT_ORG_ID);
  db.prepare(
    `INSERT INTO users (id, name, role, oauth_id, email, org_id)
     VALUES ('user-email-twin', '同邮箱用户', '编辑者', 'other-900', 'same@example.com', ?)`
  ).run(DEFAULT_ORG_ID);

  const linked = upsertSsoUser({
    sub: 'sso-legacy',
    ssoSub: 'sso-legacy',
    sseSub: 'legacy-561',
    internal: true,
    name: '老用户',
    email: 'legacy@example.com',
    roles: [],
  });
  assert.equal(linked.id, 'user-legacy', 'sse_sub 命中历史用户时必须沿用原 id');
  const row = db.prepare('SELECT sso_sub, sse_sub FROM users WHERE id = ?').get('user-legacy') as {
    sso_sub: string;
    sse_sub: string;
  };
  assert.equal(row.sso_sub, 'sso-legacy');
  assert.equal(row.sse_sub, 'legacy-561');

  // 同邮箱但无 sse_sub：必须新建账号，不能接管已有账号
  const stranger = upsertSsoUser({
    sub: 'sso-stranger',
    ssoSub: 'sso-stranger',
    internal: false,
    name: '陌生人',
    email: 'same@example.com',
    roles: [],
  });
  assert.notEqual(stranger.id, 'user-email-twin');
  assert.equal(stranger.email, 'same@example.com');

  // 重复登录幂等
  const again = upsertSsoUser({
    sub: 'sso-legacy',
    ssoSub: 'sso-legacy',
    sseSub: 'legacy-561',
    internal: true,
    name: '老用户改名',
    roles: [],
  });
  assert.equal(again.id, 'user-legacy');
  const count = db
    .prepare('SELECT COUNT(*) AS c FROM users WHERE sso_sub = ?')
    .get('sso-legacy') as { c: number };
  assert.equal(count.c, 1, '同一 sub 不能重复建号');
});

test('有 sse_sub 就是集市账号：首次登录自动加入 SSE，无需申请', () => {
  const user = upsertSsoUser({
    sub: 'sso-market-new',
    ssoSub: 'sso-market-new',
    sseSub: '817',
    internal: true,
    name: '集市新用户',
    email: 'new-market@example.com',
    roles: [],
  });
  assert.equal(user.sseSub, '817');
  assert.equal(user.organizationId, DEFAULT_ORG_ID, '有 sse_sub 的新用户应直接拥有 SSE 主组织');

  const member = db
    .prepare('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?')
    .get(DEFAULT_ORG_ID, user.id) as { role: string } | undefined;
  assert.ok(member, '有 sse_sub 的新用户必须写入 org_members');
  assert.equal(member!.role, 'member');

  // 重复登录不能重复插入成员关系
  upsertSsoUser({
    sub: 'sso-market-new',
    ssoSub: 'sso-market-new',
    sseSub: '817',
    internal: true,
    name: '集市新用户改名',
    roles: [],
  });
  const count = db
    .prepare('SELECT COUNT(*) AS c FROM org_members WHERE org_id = ? AND user_id = ?')
    .get(DEFAULT_ORG_ID, user.id) as { c: number };
  assert.equal(count.c, 1);
});

test('没有 sse_sub 的 SSO 用户不自动进 SSE，仍需申请审批', () => {
  const user = upsertSsoUser({
    sub: 'sso-outsider',
    ssoSub: 'sso-outsider',
    internal: false,
    name: '院外用户',
    roles: [],
  });
  const member = db
    .prepare('SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ?')
    .get(DEFAULT_ORG_ID, user.id);
  assert.equal(member, undefined, '没有 sse_sub 不应自动成为 SSE 成员');
  const row = db.prepare('SELECT org_id FROM users WHERE id = ?').get(user.id) as {
    org_id: string | null;
  };
  assert.equal(row.org_id, null);
});

test('存量回填：有 sse_sub 的用户补进 SSE，并自动通过积压申请', () => {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, name, role, sse_sub, org_id)
     VALUES ('user-backfill-sse', '存量集市用户', '编辑者', '999', NULL)`
  ).run();
  db.prepare(
    `INSERT INTO org_join_requests (id, org_id, user_id, message, status, created_at)
     VALUES ('join-backfill-sse', ?, 'user-backfill-sse', '', 'pending', ?)`
  ).run(DEFAULT_ORG_ID, now);

  db.prepare(
    `INSERT INTO users (id, name, role, org_id)
     VALUES ('user-backfill-none', '无 sse 存量用户', '编辑者', NULL)`
  ).run();
  db.prepare(
    `INSERT INTO org_join_requests (id, org_id, user_id, message, status, created_at)
     VALUES ('join-backfill-none', ?, 'user-backfill-none', '', 'pending', ?)`
  ).run(DEFAULT_ORG_ID, now);

  backfillSseSubMembership(db, now);

  const member = db
    .prepare('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?')
    .get(DEFAULT_ORG_ID, 'user-backfill-sse') as { role: string } | undefined;
  assert.equal(member?.role, 'member');
  const orgRow = db.prepare('SELECT org_id FROM users WHERE id = ?').get('user-backfill-sse') as {
    org_id: string | null;
  };
  assert.equal(orgRow.org_id, DEFAULT_ORG_ID);

  const approved = db
    .prepare('SELECT status FROM org_join_requests WHERE id = ?')
    .get('join-backfill-sse') as { status: string };
  assert.equal(approved.status, 'approved');

  // 没有 sse_sub 的积压申请必须原样不动
  const untouched = db
    .prepare('SELECT status FROM org_join_requests WHERE id = ?')
    .get('join-backfill-none') as { status: string };
  assert.equal(untouched.status, 'pending');
  const noMember = db
    .prepare('SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ?')
    .get(DEFAULT_ORG_ID, 'user-backfill-none');
  assert.equal(noMember, undefined);
});

after(() => {
  server?.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});