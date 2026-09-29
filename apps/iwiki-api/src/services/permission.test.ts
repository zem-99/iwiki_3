/**
 * 权限判定矩阵测试（node:test，`npx tsx --test src/services/permission.test.ts`）。
 *
 * 背景：权限系统历史上出过两个方向的 bug——
 * ① 加了某人可查看却报没权限（授权丢失）；② 未加授权的人凭分享链接看到了
 * 用户组空间的文档（public 穿透空间闸门）。这里把「可见性 × 空间类型 × 身份」
 * 的判定矩阵固化成断言，任何改动都必须让全表通过。
 *
 * canViewPageCore / resolveInheritedPermission 是纯函数（不依赖库内容），
 * 测试直接手造 Space / Page 对象；permission.ts 模块加载时会打开 sqlite，
 * 所以进程入口先把 IWIKI_DATA_DIR 指到临时目录。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-perm-test-'));

const { canViewPageCore, resolveInheritedPermission } = await import('./permission.js');
import type { Page, Space, SpaceAccessRole, Visibility } from '../types.js';

/* ------------------------------------------------------------------ */
/* 夹具                                                                */
/* ------------------------------------------------------------------ */

const TEAM = 'team_real';
const ADMIN = 'u_admin';
const OWNER = 'u_owner';
const MEMBER = 'u_member';
const OUTSIDER = 'u_outsider';

function makeSpace(overrides: Partial<Space> = {}): Space {
  return {
    id: 's_team',
    teamId: TEAM,
    name: '用户组空间',
    description: '',
    updatedAt: '2026-09-30',
    visibility: 'team',
    allowedUserIds: [],
    ownerId: OWNER,
    isPersonal: false,
    ...overrides,
  };
}

function makePage(overrides: Partial<Page> = {}): Page {
  return {
    id: 'p1',
    deletedAt: null,
    spaceId: 's_team',
    parentId: null,
    title: '文档',
    content: '正文',
    updatedAt: '2026-09-30',
    editor: '所有者',
    editorId: OWNER,
    visibility: 'public',
    allowedUserIds: [],
    published: true,
    viewCount: 0,
    ...overrides,
  };
}

type CoreOpts = {
  teamAccess?: SpaceAccessRole;
  spaceVisible?: boolean;
  granted?: string[];
  isAdmin?: boolean;
};

function core(page: Page, space: Space, userId: string, opts: CoreOpts = {}): boolean {
  return canViewPageCore(
    page,
    space,
    userId,
    new Set(opts.granted ?? []),
    opts.teamAccess,
    opts.spaceVisible ?? false,
    opts.isAdmin ?? false
  );
}

/* ------------------------------------------------------------------ */
/* 用户组空间：空间闸门不再被 public 穿透（本次泄漏 bug 的回归断言）        */
/* ------------------------------------------------------------------ */

test('泄漏回归：用户组空间 public 文档，无关登录用户不可见', () => {
  // spaceVisible=false = 与用户组毫无关系的人（非成员、不在白名单、无授权组）
  assert.equal(core(makePage(), makeSpace(), OUTSIDER), false);
});

test('用户组空间 public 文档，组成员可见', () => {
  // 组成员经 canViewSpace（spaces.team_id 团队成员）拿到 spaceVisible
  assert.equal(core(makePage(), makeSpace(), MEMBER, { spaceVisible: true }), true);
});

test('用户组空间 public 文档，平台管理员可见', () => {
  assert.equal(core(makePage(), makeSpace(), ADMIN, { isAdmin: true }), true);
});

test('用户组空间 public 文档，被加进页面白名单的非成员可见', () => {
  const p = makePage({ allowedUserIds: [OUTSIDER] });
  assert.equal(core(p, makeSpace(), OUTSIDER), true);
});

test('用户组空间 public 文档，页面级用户组授权的非成员可见', () => {
  assert.equal(core(makePage(), makeSpace(), OUTSIDER, { teamAccess: 'viewer' }), true);
});

test('公开空间 public 文档，任何登录用户可见（公开语义不变）', () => {
  const s = makeSpace({ id: 's_open', visibility: 'public' });
  assert.equal(core(makePage({ spaceId: 's_open' }), s, OUTSIDER, { spaceVisible: true }), true);
});

/* ------------------------------------------------------------------ */
/* private / restricted：显式收紧语义                                   */
/* ------------------------------------------------------------------ */

test('用户组空间 private 文档，组成员但不在白名单不可见', () => {
  const p = makePage({ visibility: 'private' });
  assert.equal(core(p, makeSpace(), MEMBER, { spaceVisible: true }), false);
});

test('用户组空间 private 文档，白名单内可见', () => {
  const p = makePage({ visibility: 'private', allowedUserIds: [MEMBER] });
  assert.equal(core(p, makeSpace(), MEMBER, { spaceVisible: true }), true);
});

test('用户组空间 restricted 文档，非成员不可见', () => {
  const p = makePage({ visibility: 'restricted' });
  assert.equal(core(p, makeSpace(), OUTSIDER), false);
});

test('用户组空间 restricted 文档，页面级用户组授权可见', () => {
  const p = makePage({ visibility: 'restricted' });
  assert.equal(core(p, makeSpace(), OUTSIDER, { teamAccess: 'viewer' }), true);
});

test('访问申请获批（grant）可越过空间与页面限制', () => {
  const p = makePage({ visibility: 'private' });
  assert.equal(core(p, makeSpace(), OUTSIDER, { granted: ['p1'] }), true);
});

/* ------------------------------------------------------------------ */
/* 个人空间：public 公开分享语义保留                                    */
/* ------------------------------------------------------------------ */

test('个人空间 public 文档，无关登录用户可见（个人空间公开分享）', () => {
  const s = makeSpace({ id: 's_personal', isPersonal: true, ownerId: MEMBER, teamId: 'team-default' });
  const p = makePage({ spaceId: 's_personal', editorId: MEMBER });
  assert.equal(core(p, s, OUTSIDER), true);
});

test('个人空间 private 文档，无关登录用户不可见', () => {
  const s = makeSpace({ id: 's_personal', isPersonal: true, ownerId: MEMBER, teamId: 'team-default' });
  const p = makePage({ spaceId: 's_personal', visibility: 'private', editorId: MEMBER });
  assert.equal(core(p, s, OUTSIDER), false);
});

/* ------------------------------------------------------------------ */
/* 草稿与删除                                                           */
/* ------------------------------------------------------------------ */

test('未发布草稿，非创建者（即使组成员）不可见', () => {
  const p = makePage({ published: false, editorId: OWNER });
  assert.equal(core(p, makeSpace(), MEMBER, { spaceVisible: true }), false);
});

test('已删除文档一律不可见', () => {
  const p = makePage({ deletedAt: '2026-09-30' });
  assert.equal(core(p, makeSpace(), MEMBER, { spaceVisible: true }), false);
});

/* ------------------------------------------------------------------ */
/* 权限继承（快照物化）：用户组空间必须挂上所属用户组                      */
/* ------------------------------------------------------------------ */

test('继承：用户组空间物化为 restricted + 所属用户组授权（修组成员看不到自己的文档）', () => {
  const result = resolveInheritedPermission({ space: makeSpace() });
  assert.equal(result.visibility, 'restricted');
  assert.deepEqual(result.allowedTeams, [{ teamId: TEAM, role: 'viewer' }]);
});

test('继承：空间已有用户组授权时优先用空间的授权列表', () => {
  const s = makeSpace({
    allowedTeams: [
      { teamId: 'team_other', role: 'editor' },
      { teamId: TEAM, role: 'viewer' },
    ],
  });
  const result = resolveInheritedPermission({ space: s });
  assert.equal(result.allowedTeams.length, 2);
  assert.deepEqual(result.allowedTeams[0], { teamId: 'team_other', role: 'editor' });
});

test('继承：个人空间物化为全私密', () => {
  const s = makeSpace({ id: 's_personal', isPersonal: true, ownerId: MEMBER, teamId: 'team-default' });
  const result = resolveInheritedPermission({ space: s });
  assert.equal(result.visibility, 'private');
  assert.deepEqual(result.allowedUserIds, []);
  assert.deepEqual(result.allowedTeams, []);
});

test('继承：占位 team-default 不当作真实用户组挂授权', () => {
  const s = makeSpace({ visibility: 'restricted', teamId: 'team-default' });
  const result = resolveInheritedPermission({ space: s });
  assert.deepEqual(result.allowedTeams, []);
});

test('继承：共享空间保持 restricted 语义', () => {
  const s = makeSpace({ teamId: 'team-default', visibility: 'restricted', allowedUserIds: [MEMBER] });
  const result = resolveInheritedPermission({ space: s });
  assert.equal(result.visibility, 'restricted');
  assert.deepEqual(result.allowedUserIds, [MEMBER]);
});

test('继承：Visibility 未知值回落 private', () => {
  const s = makeSpace({ visibility: 'bogus' as Visibility });
  const result = resolveInheritedPermission({ space: s });
  assert.equal(result.visibility, 'private');
});
