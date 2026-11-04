/**
 * 组织（租户）体系测试：`npx tsx --test src/services/organization.test.ts`。
 *
 * 覆盖多组织登录最关键的三条约束：
 * 1. 历史用户/空间默认归入 SSE，不能因为改造丢数据；
 * 2. 组织隔离：主页面/根页面/根空间只能指向本组织内容；
 * 3. 多组织登录的 pending token 只能消费一次，且只能进入用户所属组织。
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-org-test-'));
process.env.IWIKI_DATA_DIR = dataDir;
process.env.IWIKI_ENV_FILE = join(dataDir, 'empty.env');
writeFileSync(process.env.IWIKI_ENV_FILE, '');

const { db, initSchema } = await import('../db/init.js');
// 旧库中「学生组织工作」模块已占用 organization_members（字段完全不同）。
// 租户体系必须用自己的表名，否则 CREATE TABLE IF NOT EXISTS 会被静默跳过，
// 后续在旧表上建 org_id 索引时直接让服务启动失败。
db.exec(
  `CREATE TABLE IF NOT EXISTS organization_members (
     user_id TEXT PRIMARY KEY REFERENCES users(id),
     enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
     updated_by TEXT,
     updated_at TEXT NOT NULL
   )`
);
initSchema();
const {
  createOrganization,
  getOrganization,
  getOrganizationHome,
  listUserOrganizations,
  addOrganizationMember,
  removeOrganizationMember,
  createPendingOrgLogin,
  peekPendingOrgLogin,
  consumePendingOrgLogin,
  resolveActiveOrganizationId,
  isSpaceInOrganization,
  isTeamInOrganization,
  updateOrganization,
  searchJoinableOrganizations,
  createOrgJoinRequest,
  listUserJoinRequests,
  listOrgJoinRequests,
  decideOrgJoinRequest,
  cancelOrgJoinRequest,
  isOrganizationMember,
  listOrganizationSpaceIds,
} = await import('./organization.js');
const { upsertSsoUser } = await import('./oauth-user.js');
const { DEFAULT_ORG_ID } = await import('../constants/organization.js');
const { ensureOrganizationSchema } = await import('../db/organization-schema.js');

for (const id of ['user-owner', 'user-member', 'user-late']) {
  db.prepare('INSERT INTO users (id, name, role, oauth_id) VALUES (?, ?, ?, ?)').run(
    id,
    id,
    '编辑者',
    id
  );
}

test('历史用户、团队、空间默认归入 SSE 组织', () => {
  // 模拟升级前的旧库：用户先于本次迁移存在，回填只跑一次
  db.prepare("DELETE FROM schema_migrations WHERE name = 'org-sse-backfill-v1'").run();
  ensureOrganizationSchema(db);

  const user = db.prepare('SELECT org_id FROM users WHERE id = ?').get('user-owner') as {
    org_id: string;
  };
  assert.equal(user.org_id, DEFAULT_ORG_ID);
  assert.deepEqual(
    listUserOrganizations('user-owner').map((org) => org.id),
    [DEFAULT_ORG_ID]
  );

  db.prepare("INSERT OR IGNORE INTO teams (id, name, description) VALUES ('team-default', '', '')").run();
  db.prepare("UPDATE teams SET org_id = NULL WHERE id = 'team-default'").run();
  // 历史空组织字段按默认组织处理，避免改造前的内容突然不可见
  assert.equal(isTeamInOrganization('team-default', DEFAULT_ORG_ID), true);
  assert.equal(isTeamInOrganization('team-default', 'org-other'), false);
});

test('创建组织：自动生成根空间 + 首页文档，创建者是 owner', () => {
  const { organization, rootSpaceCreated } = createOrganization({
    name: '测试实验室',
    description: '隔离测试',
    themeColor: '#123456',
    createdBy: 'user-owner',
  });

  assert.equal(rootSpaceCreated, true);
  assert.equal(organization.name, '测试实验室');
  assert.equal(organization.homeMode, 'page');
  assert.ok(organization.homePageId);
  assert.equal(organization.rootPageId, organization.homePageId);
  assert.ok(organization.rootSpaceId);

  const home = getOrganizationHome(organization.id);
  assert.ok(home.homePage);
  assert.equal(home.homePage.id, organization.homePageId);
  assert.ok(home.rootPage);
  assert.equal(home.rootSpace?.id, organization.rootSpaceId);
  assert.ok(home.rootSpaces.some((space) => space.id === organization.rootSpaceId));

  assert.deepEqual(
    listUserOrganizations('user-owner').map((org) => org.id),
    [DEFAULT_ORG_ID, organization.id]
  );
  assert.equal(resolveActiveOrganizationId('user-owner', organization.id), organization.id);
  // 非成员不能把别的组织当作当前组织
  assert.equal(resolveActiveOrganizationId('user-member', organization.id), DEFAULT_ORG_ID);
});

test('组织隔离：主页/根页面/根空间不能指向别的组织内容', () => {
  const a = createOrganization({ name: '组织 A', createdBy: 'user-owner' }).organization;
  const b = createOrganization({ name: '组织 B', createdBy: 'user-owner' }).organization;

  assert.throws(
    () => updateOrganization(a.id, { homePageId: b.homePageId, actorId: 'user-owner' }),
    /本组织/
  );
  assert.throws(
    () => updateOrganization(a.id, { rootPageId: b.rootPageId, actorId: 'user-owner' }),
    /本组织/
  );
  assert.throws(
    () => updateOrganization(a.id, { rootSpaceId: b.rootSpaceId, actorId: 'user-owner' }),
    /本组织/
  );

  const updated = updateOrganization(a.id, {
    homePageId: a.homePageId,
    rootPageId: a.rootPageId,
    rootSpaceId: a.rootSpaceId,
    actorId: 'user-owner',
  });
  assert.equal(updated.homePageId, a.homePageId);
});

test('空间归属：本组织可见，别的组织不可见', () => {
  const org = createOrganization({ name: '空间归属测试', createdBy: 'user-owner' }).organization;
  assert.equal(isSpaceInOrganization(org.rootSpaceId!, org.id), true);
  assert.equal(isSpaceInOrganization(org.rootSpaceId!, DEFAULT_ORG_ID), false);

  // 旧数据 org_id 为空：按默认组织处理
  db.prepare('UPDATE spaces SET org_id = NULL WHERE id = ?').run(org.rootSpaceId);
  assert.equal(isSpaceInOrganization(org.rootSpaceId!, DEFAULT_ORG_ID), true);
  assert.equal(isSpaceInOrganization(org.rootSpaceId!, org.id), false);
});

test('多组织 pending token：只能消费一次，且只暴露用户所属组织', () => {
  const org = createOrganization({ name: '多组织测试', createdBy: 'user-owner' }).organization;
  addOrganizationMember(org.id, 'user-member', 'member');

  const token = createPendingOrgLogin('user-member');
  assert.equal(token.length, 64);

  const peeked = peekPendingOrgLogin(token);
  assert.equal(peeked?.userId, 'user-member');
  assert.deepEqual(peeked?.orgIds.slice().sort(), [DEFAULT_ORG_ID, org.id].sort());

  assert.equal(consumePendingOrgLogin(token), 'user-member');
  assert.equal(consumePendingOrgLogin(token), null, '重放必须失败');
  assert.equal(peekPendingOrgLogin(token), null);

  assert.equal(peekPendingOrgLogin('not-a-token'), null);
  assert.equal(peekPendingOrgLogin(''), null);
});

test('移除成员后不能再用该组织作为当前组织', () => {
  const org = createOrganization({ name: '移除成员测试', createdBy: 'user-owner' }).organization;
  addOrganizationMember(org.id, 'user-member');
  assert.equal(resolveActiveOrganizationId('user-member', org.id), org.id);

  removeOrganizationMember(org.id, 'user-member');
  assert.equal(resolveActiveOrganizationId('user-member', org.id), DEFAULT_ORG_ID);
  assert.equal(getOrganization(org.id)?.id, org.id);
});

test('新 SSO 用户不自动加入 SSE；重启回填也不能再把他塞进去', () => {
  const user = upsertSsoUser({
    sub: 'sso-new-1',
    ssoSub: 'sso-new-1',
    internal: false,
    name: '新同学',
    roles: [],
  });
  assert.equal(listUserOrganizations(user.id).length, 0);
  assert.equal(resolveActiveOrganizationId(user.id), undefined);
  const row = db.prepare('SELECT org_id FROM users WHERE id = ?').get(user.id) as {
    org_id: string | null;
  };
  assert.equal(row.org_id, null);

  // 再跑一次迁移（等价于服务重启）：不能把未归属用户回填进 SSE
  ensureOrganizationSchema(db);
  assert.equal(listUserOrganizations(user.id).length, 0);
});

test('申请加入组织：搜索 → 申请 → 管理员审批 → 成为成员', () => {
  const org = createOrganization({ name: '审批测试组织', createdBy: 'user-owner' }).organization;
  const applicant = upsertSsoUser({
    sub: 'sso-applicant',
    ssoSub: 'sso-applicant',
    internal: false,
    name: '申请人',
    roles: [],
  });

  const found = searchJoinableOrganizations(applicant.id, '审批测试');
  const target = found.find((o) => o.id === org.id);
  assert.ok(target);
  assert.equal(target.isMember, false);
  assert.equal(target.pendingRequestId, null);

  const request = createOrgJoinRequest(org.id, applicant.id, '想加入');
  assert.equal(request.status, 'pending');
  assert.throws(() => createOrgJoinRequest(org.id, applicant.id, '再申请'), /等待管理员审批/);

  const withPending = searchJoinableOrganizations(applicant.id, '审批测试').find(
    (o) => o.id === org.id
  );
  assert.equal(withPending?.pendingRequestId, request.id);
  assert.equal(listUserJoinRequests(applicant.id)[0]?.status, 'pending');

  const pending = listOrgJoinRequests(org.id, 'pending');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].userId, applicant.id);

  const approved = decideOrgJoinRequest(org.id, request.id, 'user-owner', true);
  assert.equal(approved.status, 'approved');
  assert.equal(isOrganizationMember(applicant.id, org.id), true);
  assert.deepEqual(
    listUserOrganizations(applicant.id).map((o) => o.id),
    [org.id]
  );
  assert.throws(() => createOrgJoinRequest(org.id, applicant.id, '我是成员了'), /已经是/);
});

test('申请拒绝后可重新申请，待审批申请可自行撤销', () => {
  const org = createOrganization({ name: '拒绝测试组织', createdBy: 'user-owner' }).organization;
  const applicant = upsertSsoUser({
    sub: 'sso-applicant-2',
    ssoSub: 'sso-applicant-2',
    internal: false,
    name: '申请人二',
    roles: [],
  });

  const first = createOrgJoinRequest(org.id, applicant.id);
  const rejected = decideOrgJoinRequest(org.id, first.id, 'user-owner', false);
  assert.equal(rejected.status, 'rejected');
  assert.equal(isOrganizationMember(applicant.id, org.id), false);

  const second = createOrgJoinRequest(org.id, applicant.id);
  assert.equal(second.status, 'pending');
  assert.equal(cancelOrgJoinRequest(second.id, applicant.id), true);
  assert.equal(listUserJoinRequests(applicant.id).find((r) => r.id === second.id)?.status, 'cancelled');

  const third = createOrgJoinRequest(org.id, applicant.id);
  assert.equal(third.status, 'pending');
  assert.equal(decideOrgJoinRequest(org.id, third.id, 'user-owner', true).status, 'approved');
  assert.throws(
    () => decideOrgJoinRequest(org.id, third.id, 'user-owner', true),
    /已处理/
  );
});

test('未归属组织时按失败关闭：只有个人空间可见', () => {
  const org = createOrganization({ name: '失败关闭测试', createdBy: 'user-owner' }).organization;
  assert.equal(isSpaceInOrganization(org.rootSpaceId!, undefined), false);
  const ids = listOrganizationSpaceIds(undefined);
  assert.equal(ids.has(org.rootSpaceId!), false);

  const user = upsertSsoUser({
    sub: 'sso-personal-only',
    ssoSub: 'sso-personal-only',
    internal: false,
    name: '个人空间用户',
    roles: [],
  });
  const personalId = `space-personal-${user.id}`;
  assert.equal(isSpaceInOrganization(personalId, undefined), true);
  assert.equal(listOrganizationSpaceIds(undefined).has(personalId), true);
});

test('删号后遗留的个人空间不会让 /bootstrap 修复流程崩掉', async () => {
  const { repairPersonalSpaces } = await import('./personal-space.js');
  db.pragma('foreign_keys = OFF');
  db.prepare(
    `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
     VALUES ('space-personal-ghost-user', 'team-default', '幽灵空间', '个人私密文稿', 'private', '2026-01-01', 'ghost-user', 1)`
  ).run();
  db.pragma('foreign_keys = ON');
  assert.doesNotThrow(() => repairPersonalSpaces());
  assert.ok(db.prepare("SELECT 1 FROM spaces WHERE id='space-personal-ghost-user'").get());
});

after(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});