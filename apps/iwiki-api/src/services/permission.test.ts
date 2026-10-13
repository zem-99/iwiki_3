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
const REVIEWER = 'u_reviewer';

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

test('个人空间 private 文档，所有者本人可见', () => {
  const s = makeSpace({ id: 's_personal', isPersonal: true, ownerId: MEMBER, teamId: 'team-default' });
  const p = makePage({ spaceId: 's_personal', visibility: 'private', editorId: MEMBER });
  assert.equal(core(p, s, MEMBER), true);
});

test('泄漏回归：他人个人空间的 private 文档，平台管理员不可见', () => {
  // 管理员放行只覆盖非个人空间；个人空间是「本人的私密文稿」，
  // 连平台管理员也不能凭身份直读（前端镜像判权同样排除个人空间）。
  const s = makeSpace({ id: 's_personal', isPersonal: true, ownerId: MEMBER, teamId: 'team-default' });
  const p = makePage({ spaceId: 's_personal', visibility: 'private', editorId: MEMBER });
  assert.equal(core(p, s, ADMIN, { isAdmin: true }), false);
});

test('个人空间 private 文档：白名单里的他人可见（显式授权穿透）', () => {
  const s = makeSpace({ id: 's_personal', isPersonal: true, ownerId: MEMBER, teamId: 'team-default' });
  const p = makePage({
    spaceId: 's_personal',
    visibility: 'private',
    editorId: MEMBER,
    allowedUserIds: [OUTSIDER],
  });
  assert.equal(core(p, s, OUTSIDER), true);
});

test('个人空间 private 文档：访问申请获批（grant）可越闸门', () => {
  const s = makeSpace({ id: 's_personal', isPersonal: true, ownerId: MEMBER, teamId: 'team-default' });
  const p = makePage({ spaceId: 's_personal', visibility: 'private', editorId: MEMBER });
  assert.equal(core(p, s, OUTSIDER, { granted: ['p1'] }), true);
});

test('个人空间 public 文档，平台管理员可见（公开分享语义不变）', () => {
  const s = makeSpace({ id: 's_personal', isPersonal: true, ownerId: MEMBER, teamId: 'team-default' });
  const p = makePage({ spaceId: 's_personal', editorId: MEMBER });
  assert.equal(core(p, s, ADMIN, { isAdmin: true }), true);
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

/* ================================================================== */
/* 集成测试：真实 sqlite 链路（seed → mapPage 装载 → canViewPage 判定）      */
/* 目的：纯函数矩阵测试绕过了 mapPage 的字段装载，这里用真实库验证            */
/* 「添加了就能看 / 没添加就不能看 / 删了就失去」的双向正确性                  */
/* ================================================================== */

const { initSchema } = await import('../db/init.js');
initSchema(); // 在临时 IWIKI_DATA_DIR 里跑完整迁移

const { mapPage, canEditPage, mapSpace, canViewPage } = await import('./permission.js');
const dbi = (await import('../db/init.js')).db;

// 老师 = 张老师；学生 A / 学生 B 是班级成员；路人不在组里
const T_TEACHER = 'u_teacher';
const T_STUDENT_A = 'u_stua';
const T_STUDENT_B = 'u_stub';
const T_OUTSIDER = 'u_out2';
const T_CLASS = 'team_class';
const S_CLASS = 's_class_hw';
const S_PER_A = 's_per_a';

function seed() {
  const insUser = dbi.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)');
  insUser.run(T_TEACHER, '张老师', '编辑者');
  insUser.run(T_STUDENT_A, '学生A', '编辑者');
  insUser.run(T_STUDENT_B, '学生B', '编辑者');
  insUser.run(T_OUTSIDER, '路人', '编辑者');
  // 平台管理员的判定走 oauth_id + platform_admins（见 platform-admin.ts）
  insUser.run(ADMIN, '平台管理员', '平台管理员');
  dbi.prepare('UPDATE users SET oauth_id = ? WHERE id = ?').run('oa_admin', ADMIN);
  dbi.prepare('INSERT INTO platform_admins (oauth_id, added_at) VALUES (?, ?)').run('oa_admin', '2026-09-30');

  // 批改同学（课代表）：可看全部作业但不可编辑
  insUser.run(REVIEWER, '课代表', '编辑者');

  dbi.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run(T_CLASS, '软件工程1班');
  // 线上个人空间 / 无主共享空间的 team_id 都指向这个占位组（见 default-team.ts）
  dbi.prepare('INSERT INTO teams (id, name) VALUES (?, ?)').run('team-default', '默认');
  const insMember = dbi.prepare(
    'INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)'
  );
  insMember.run(T_CLASS, T_TEACHER, 'owner', '2026-09-01');
  insMember.run(T_CLASS, T_STUDENT_A, 'member', '2026-09-01');
  insMember.run(T_CLASS, T_STUDENT_B, 'member', '2026-09-01');
  insMember.run(T_CLASS, REVIEWER, 'member', '2026-09-01');

  const insSpace = dbi.prepare(
    'INSERT INTO spaces (id, team_id, name, visibility, updated_at, owner_id, is_personal) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  insSpace.run(S_CLASS, T_CLASS, '课程空间', 'team', '2026-09-30', T_TEACHER, 0);
  insSpace.run(S_PER_A, 'team-default', '学生A的个人空间', 'private', '2026-09-30', T_STUDENT_A, 1);

  const insPage = dbi.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, 0, '2026-09-30')`
  );
  insPage.run('p_notice', S_CLASS, '班级公告', '公告正文', 'public', T_TEACHER);
  insPage.run('p_hw_a', S_CLASS, '学生A的作业', 'A 的解答', 'private', T_STUDENT_A);
  insPage.run('p_per_public', S_PER_A, 'A 的公开笔记', '笔记', 'public', T_STUDENT_A);
  insPage.run('p_per_private', S_PER_A, 'A 的私密笔记', '私密正文', 'private', T_STUDENT_A);

  // 学生A的作业白名单只有自己；登记提交记录；张老师是指定老师
  dbi.prepare('INSERT INTO page_allowed_users (page_id, user_id) VALUES (?, ?)').run('p_hw_a', T_STUDENT_A);
  dbi.prepare(
    `INSERT INTO assignment_collections (id, space_id, title, description, due_at, created_by, created_at)
     VALUES ('c_hw1', ?, '第一次作业', '', NULL, ?, '2026-09-30T10:00:00.000Z')`
  ).run(S_CLASS, T_TEACHER);
  dbi.prepare(
    `INSERT INTO assignment_submissions (id, collection_id, page_id, student_id, submitted_at, updated_at)
     VALUES ('sub_a', 'c_hw1', 'p_hw_a', ?, '2026-09-30T10:05:00.000Z', '2026-09-30T10:05:00.000Z')`
  ).run(T_STUDENT_A);
  dbi.prepare('INSERT INTO space_assignment_roles (space_id, user_id, role) VALUES (?, ?, ?)').run(S_CLASS, T_TEACHER, 'teacher');
  dbi.prepare('INSERT INTO space_assignment_roles (space_id, user_id, role) VALUES (?, ?, ?)').run(S_CLASS, REVIEWER, 'reviewer');
}
seed();

/** 从库里读原始行 → mapPage 装载 → canViewPage 判定（与线上 GET /pages/:id 完全同构） */
function canViewReal(pageId: string, userId: string): boolean {
  const row = dbi.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as Parameters<typeof mapPage>[0];
  const page = mapPage(row);
  const space = mapSpace(dbi.prepare('SELECT * FROM spaces WHERE id = ?').get(page.spaceId) as Parameters<typeof mapSpace>[0]);
  return canViewPage(page, space, userId, []);
}

test('集成：学生A能看到自己的作业（本人白名单）', () => {
  assert.equal(canViewReal('p_hw_a', T_STUDENT_A), true);
});

test('集成：学生B（普通同学）看不到学生A的作业（互相不可见）', () => {
  assert.equal(canViewReal('p_hw_a', T_STUDENT_B), false);
});

test('集成：指定老师能看到学生作业（动态放行，无需改白名单）', () => {
  assert.equal(canViewReal('p_hw_a', T_TEACHER), true);
});

test('集成：与班级无关的路人看不到作业', () => {
  assert.equal(canViewReal('p_hw_a', T_OUTSIDER), false);
});

test('集成：组空间 public 的班级公告，组成员可见', () => {
  assert.equal(canViewReal('p_notice', T_STUDENT_A), true);
});

test('泄漏回归：组空间 public 的班级公告，无关路人不可见', () => {
  assert.equal(canViewReal('p_notice', T_OUTSIDER), false);
});

test('泄漏回归：组空间 public 的班级公告，平台管理员可见', () => {
  assert.equal(canViewReal('p_notice', ADMIN), true);
});

test('个人空间 public 文档：非成员可看（个人空间公开分享语义）', () => {
  assert.equal(canViewReal('p_per_public', T_TEACHER), true);
});

test('集成：个人空间 private 文档，所有者本人可见', () => {
  assert.equal(canViewReal('p_per_private', T_STUDENT_A), true);
});

test('泄漏回归：他人个人空间的 private 文档，平台管理员也不可见（本轮泄漏）', () => {
  // 复现路径：平台管理员打开他人个人空间的文档链接 → 页面显示「无权查看此文档」，
  // 但 AI 浮窗的 read_current_doc 与 search_kb 仍能读到内容（管理员放行排在个人空间闸门之前）。
  assert.equal(canViewReal('p_per_private', ADMIN), false);
});

test('集成：他人个人空间的 private 文档，同组同学不可见', () => {
  assert.equal(canViewReal('p_per_private', T_STUDENT_B), false);
});

test('集成：mapPage 正确装载白名单（防装载回归）', () => {
  const row = dbi.prepare('SELECT * FROM pages WHERE id = ?').get('p_hw_a') as Parameters<typeof mapPage>[0];
  const page = mapPage(row);
  assert.deepEqual(page.allowedUserIds, [T_STUDENT_A]);
});

test('集成：动态添加白名单后立即可见，移除后立即失效（双向）', () => {
  // 「添加了就能看」
  dbi.prepare('INSERT INTO page_allowed_users (page_id, user_id) VALUES (?, ?)').run('p_notice', T_OUTSIDER);
  assert.equal(canViewReal('p_notice', T_OUTSIDER), true);
  // 「删了就失效」
  dbi.prepare('DELETE FROM page_allowed_users WHERE page_id = ? AND user_id = ?').run('p_notice', T_OUTSIDER);
  assert.equal(canViewReal('p_notice', T_OUTSIDER), false);
});

test('集成：编辑权限——学生A能改自己的作业', () => {
  const hwRow = dbi.prepare('SELECT * FROM pages WHERE id = ?').get('p_hw_a') as Parameters<typeof mapPage>[0];
  const hw = mapPage(hwRow);
  const space = mapSpace(dbi.prepare('SELECT * FROM spaces WHERE id = ?').get(S_CLASS) as Parameters<typeof mapSpace>[0]);
  assert.equal(canEditPage(hw, space, T_STUDENT_A), true);
});

test('集成：编辑权限——学生B（普通同学）不能改别人的作业', () => {
  const hwRow = dbi.prepare('SELECT * FROM pages WHERE id = ?').get('p_hw_a') as Parameters<typeof mapPage>[0];
  const hw = mapPage(hwRow);
  const space = mapSpace(dbi.prepare('SELECT * FROM spaces WHERE id = ?').get(S_CLASS) as Parameters<typeof mapSpace>[0]);
  assert.equal(canEditPage(hw, space, T_STUDENT_B), false);
});

test('集成：批改同学（非组管理）不能编辑学生作业', () => {
  const hwRow = dbi.prepare('SELECT * FROM pages WHERE id = ?').get('p_hw_a') as Parameters<typeof mapPage>[0];
  const hw = mapPage(hwRow);
  const space = mapSpace(dbi.prepare('SELECT * FROM spaces WHERE id = ?').get(S_CLASS) as Parameters<typeof mapSpace>[0]);
  assert.equal(canEditPage(hw, space, REVIEWER), false);
});

test('集成：批改同学能看到学生作业（动态放行）', () => {
  assert.equal(canViewReal('p_hw_a', REVIEWER), true);
});

test('集成：组 owner（老师）本就拥有空间内文档的管理编辑权（组管理语义，非作业功能所授）', () => {
  const hwRow = dbi.prepare('SELECT * FROM pages WHERE id = ?').get('p_hw_a') as Parameters<typeof mapPage>[0];
  const hw = mapPage(hwRow);
  const space = mapSpace(dbi.prepare('SELECT * FROM spaces WHERE id = ?').get(S_CLASS) as Parameters<typeof mapSpace>[0]);
  assert.equal(canEditPage(hw, space, T_TEACHER), true);
});

/* ---- 空间级「全员可编辑」（open_edit，公共知识库开放共建） ---- */

test('集成：open_edit 空间里，任何登录用户可编辑 public 文档（开放共建）', () => {
  dbi.prepare(
    `INSERT INTO spaces (id, team_id, name, visibility, updated_at, is_personal, open_edit)
     VALUES ('s_open', 'team-default', '公共知识库', 'public', '2026-10-01', 0, 1)`
  ).run();
  dbi.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at)
     VALUES ('p_open_pub', 's_open', NULL, '公共笔记', '正文', 'public', 'u_stua', 0, '2026-10-01')`
  ).run();
  const pub = mapPage(dbi.prepare('SELECT * FROM pages WHERE id = ?').get('p_open_pub') as Parameters<typeof mapPage>[0]);
  const openSpace = mapSpace(dbi.prepare('SELECT * FROM spaces WHERE id = ?').get('s_open') as Parameters<typeof mapSpace>[0]);
  // 路人（非空间成员、非编辑者）也能编辑
  assert.equal(canEditPage(pub, openSpace, T_OUTSIDER), true);
});

test('集成：open_edit 不越界——private 文档与关闭开关后均恢复原权限', () => {
  dbi.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at)
     VALUES ('p_open_priv', 's_open', NULL, '私有笔记', '正文', 'private', 'u_stua', 0, '2026-10-01')`
  ).run();
  const priv = mapPage(dbi.prepare('SELECT * FROM pages WHERE id = ?').get('p_open_priv') as Parameters<typeof mapPage>[0]);
  let openSpace = mapSpace(dbi.prepare('SELECT * FROM spaces WHERE id = ?').get('s_open') as Parameters<typeof mapSpace>[0]);
  // private 文档不受 open_edit 影响：只有编辑者本人可编辑
  assert.equal(canEditPage(priv, openSpace, T_OUTSIDER), false);
  assert.equal(canEditPage(priv, openSpace, 'u_stua'), true);

  // 关闭 open_edit 后，public 文档恢复默认（路人不可编辑）
  dbi.prepare('UPDATE spaces SET open_edit = 0 WHERE id = ?').run('s_open');
  openSpace = mapSpace(dbi.prepare('SELECT * FROM spaces WHERE id = ?').get('s_open') as Parameters<typeof mapSpace>[0]);
  const pub = mapPage(dbi.prepare('SELECT * FROM pages WHERE id = ?').get('p_open_pub') as Parameters<typeof mapPage>[0]);
  assert.equal(canEditPage(pub, openSpace, T_OUTSIDER), false);
});

test('集成：知识板块空间（含年级子空间）不对普通用户开放直建（内容由公共库汇聚）', async () => {
  const { canCreateInSpace, isKnowledgeModuleSpace } = await import('./permission.js');
  // 板块根空间「课程教学资源库」+ 年级子空间「大一」
  dbi.prepare(
    `INSERT INTO spaces (id, team_id, name, visibility, updated_at, is_personal, is_root, parent_id)
     VALUES ('s_mod_root', 'team-default', '课程教学资源库', 'public', '2026-10-01', 0, 1, NULL)`
  ).run();
  dbi.prepare(
    `INSERT INTO spaces (id, team_id, name, visibility, updated_at, is_personal, is_root, parent_id)
     VALUES ('s_mod_grade1', 'team-default', '大一', 'public', '2026-10-01', 0, 0, 's_mod_root')`
  ).run();
  const root = mapSpace(dbi.prepare('SELECT * FROM spaces WHERE id = ?').get('s_mod_root') as Parameters<typeof mapSpace>[0]);
  const grade = mapSpace(dbi.prepare('SELECT * FROM spaces WHERE id = ?').get('s_mod_grade1') as Parameters<typeof mapSpace>[0]);
  assert.equal(isKnowledgeModuleSpace(root), true);
  assert.equal(isKnowledgeModuleSpace(grade), true, '年级子空间沿父链命中板块');
  // 路人不能直建（MCP/网页/API 三通道共用此判定）
  assert.equal(canCreateInSpace(root, T_OUTSIDER), false);
  assert.equal(canCreateInSpace(grade, T_OUTSIDER), false);
  // 平台管理员仍可（汇聚操作）
  assert.equal(canCreateInSpace(root, ADMIN), true);
  // 非板块公开空间保持低门槛直建
  const openSpace = mapSpace(dbi.prepare('SELECT * FROM spaces WHERE id = ?').get('s_open') as Parameters<typeof mapSpace>[0]);
  assert.equal(canCreateInSpace(openSpace, T_OUTSIDER), true);
});
