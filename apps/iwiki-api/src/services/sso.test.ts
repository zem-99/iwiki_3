/**
 * UniSSO 登录安全约束测试：`npx tsx --test src/services/sso.test.ts`。
 *
 * 断言的是「不能省」的部分：
 * - password/verify 客户端正确分类 200 / 401 / 429 / 不可用；
 * - 身份只按 sub 落库，绝不按 email 自动合并；
 * - internal 或有 sse_sub 自动加入 SSE；两者都没有才需要申请审批。
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-sso-test-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.IWIKI_ENV_FILE = join(dataDir, 'empty.env');
writeFileSync(process.env.IWIKI_ENV_FILE, '');

const ISSUER = 'https://issuer.sso.test';
const CLIENT_ID = 'client-test';
const CLIENT_SECRET = 'super-secret';

let server: Server;
let verifyStatus = 200;
let verifyBody = '';
await new Promise<void>((resolve) => {
  server = createServer((req, res) => {
    if (req.url === '/api/oauth/password/verify') {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const params = new URLSearchParams(raw);
        if (params.get('client_secret') !== CLIENT_SECRET) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_client' }));
          return;
        }
        res.writeHead(verifyStatus, { 'Content-Type': 'application/json' });
        res.end(verifyBody);
      });
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1', () => resolve());
});
const origin = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;

process.env.UNISSO_ISSUER = ISSUER;
process.env.UNISSO_CLIENT_ID = CLIENT_ID;
process.env.UNISSO_CLIENT_SECRET = CLIENT_SECRET;
process.env.UNISSO_PASSWORD_VERIFY_URL = `${origin}/api/oauth/password/verify`;

const { db, initSchema } = await import('../db/init.js');
initSchema();
const { verifySsoPassword, identityFromPasswordVerify } = await import('./sso-client.js');
const { upsertSsoUser } = await import('./oauth-user.js');
const { DEFAULT_ORG_ID } = await import('../constants/organization.js');
const { backfillSseSubMembership } = await import('../db/organization-schema.js');

const okBody = JSON.stringify({
  ok: true,
  user: {
    sub: 'sso-sub-1',
    sso_sub: 'sso-sub-1',
    sse_sub: '561',
    internal: true,
    preferred_username: 'jack',
    name: '杰克',
    email: 'jack@example.com',
    picture: 'https://example.com/a.png',
  },
});

function withVerify(status: number, body: string) {
  verifyStatus = status;
  verifyBody = body;
}

test('identityFromPasswordVerify：字段映射；字符串 "true" 才算 internal；缺 sub 返回 null', () => {
  const identity = identityFromPasswordVerify(JSON.parse(okBody).user);
  assert.ok(identity);
  assert.equal(identity.sub, 'sso-sub-1');
  assert.equal(identity.ssoSub, 'sso-sub-1');
  assert.equal(identity.sseSub, '561');
  assert.equal(identity.internal, true);
  assert.equal(identity.name, '杰克');
  assert.equal(identity.avatarUrl, 'https://example.com/a.png');

  const external = identityFromPasswordVerify({ sub: 'x', internal: 'false' });
  assert.equal(external?.internal, false);
  const noSub = identityFromPasswordVerify({ internal: true });
  assert.equal(noSub, null);
});

test('verifySsoPassword：200 返回身份，且带上 client 凭据', async () => {
  withVerify(200, okBody);
  const result = await verifySsoPassword('jack@example.com', 'pw-123456');
  assert.ok('identity' in result);
  assert.equal(result.identity.sub, 'sso-sub-1');
});

test('verifySsoPassword：401 → invalid_credentials；429 → rate_limited', async () => {
  withVerify(401, JSON.stringify({ error: 'invalid_credentials' }));
  let result = await verifySsoPassword('jack@example.com', 'wrong');
  assert.deepEqual(result, { kind: 'invalid_credentials' });

  withVerify(429, JSON.stringify({ error: 'too_many_attempts' }));
  result = await verifySsoPassword('jack@example.com', 'wrong');
  assert.deepEqual(result, { kind: 'rate_limited' });
});

test('verifySsoPassword：网络不通 / 返回缺 sub → unavailable', async () => {
  const { ssoConfig } = await import('../config/sso.js');
  const realUrl = ssoConfig.passwordVerifyUrl;
  // config 在 import 时已固化：测试里直接改端点字段验证网络失败行为
  (ssoConfig as { passwordVerifyUrl: string }).passwordVerifyUrl =
    'http://127.0.0.1:9/api/oauth/password/verify';
  const down = await verifySsoPassword('jack@example.com', 'pw-123456');
  assert.equal((down as { kind: string }).kind, 'unavailable');

  (ssoConfig as { passwordVerifyUrl: string }).passwordVerifyUrl = realUrl;
  withVerify(200, JSON.stringify({ ok: true, user: { internal: true } }));
  const noSub = await verifySsoPassword('jack@example.com', 'pw-123456');
  assert.equal((noSub as { kind: string }).kind, 'unavailable');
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

test('internal=true 而无 sse_sub：同样自动加入 SSE', () => {
  const user = upsertSsoUser({
    sub: 'sso-internal-only',
    ssoSub: 'sso-internal-only',
    internal: true,
    name: '院内新身份',
    email: 'internal-only@example.com',
    roles: [],
  });
  const member = db
    .prepare('SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ?')
    .get(DEFAULT_ORG_ID, user.id);
  assert.ok(member, 'internal=true 的院内用户应自动成为 SSE 成员');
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
