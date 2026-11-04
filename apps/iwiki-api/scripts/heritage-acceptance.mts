/**
 * 学生组织传承库端到端验收（Task 3，可重复执行）。
 *
 * 用独立的临时 SQLite 数据目录启动真实 heritage 路由（与 src/index.ts:206 相同的
 * createHeritageRouter + 真实 authMiddleware + 真实平台管理员判定），覆盖 PRD 主链路：
 *   申请 → 审批 → 任职入图 → 创建活动 → 成员记录/附件上传 → 公开进书房
 *   → 改为私密立刻消失 → 指导教师任职评价；
 * 并验证组织/部门隔离、匿名与被撤权者不能直读附件。
 *
 * 用法（repo 根目录）：
 *   node --import tsx apps/iwiki-api/scripts/heritage-acceptance.mts
 * 不连接正式数据：数据写在系统临时目录并在结束前删除。
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

// macOS 的 /tmp 是指向 /private/tmp 的符号链接；附件目录的 symlink 防护要求真实路径。
const directory = realpathSync(mkdtempSync(join(tmpdir(), 'heritage-acceptance-')));
process.env.IWIKI_DATA_DIR = directory;
let failures = 0;
const step = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
};

const { db, initSchema } = await import('../src/db/init.js');
initSchema();
const { authMiddleware } = await import('../src/middleware/auth.js');
const { isPlatformAdmin } = await import('../src/services/platform-admin.js');
const { createSession } = await import('../src/services/session.js');
const { ensureUserInOrganization } = await import('../src/services/organization.js');
const { DEFAULT_ORG_ID } = await import('../src/constants/organization.js');
const { createHeritageRouter } = await import('../src/routes/heritage.js');

// 真实账号 + 真实会话（等同一次真实登录的 Bearer token）。
const people: Record<string, string> = {};
for (const [id, oauth] of [
  ['admin', 'acceptance-admin'],
  ['teacher-wang', 'acceptance-wang'],
  ['leader-li', 'acceptance-li'],
  ['chen', 'acceptance-chen'],
  ['zhou', 'acceptance-zhou'],
  ['stranger', 'acceptance-stranger'],
] as const) {
  db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run(id, id, oauth);
  ensureUserInOrganization(id, DEFAULT_ORG_ID);
  people[id] = createSession(id);
}
db.prepare("INSERT INTO platform_admins(oauth_id,added_at) VALUES ('acceptance-admin',datetime('now'))").run();

const app = express();
app.use(
  '/api/heritage',
  createHeritageRouter({
    db,
    privateRoot: join(directory, 'heritage-uploads'),
    authMiddleware,
    isAdmin: isPlatformAdmin,
  }),
);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((r) => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/heritage`;

const call = async (
  path: string,
  who?: string,
  method = 'GET',
  body?: unknown,
  raw?: { contentType: string; filename: string; bytes: Buffer },
) => {
  const headers: Record<string, string> = {};
  if (who) headers.Authorization = `Bearer ${people[who] ?? who}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (raw) {
    headers['Content-Type'] = raw.contentType;
    headers['X-Filename'] = encodeURIComponent(raw.filename);
  }
  return fetch(base + path, {
    method,
    headers,
    body: raw ? raw.bytes : body === undefined ? undefined : JSON.stringify(body),
  });
};
const body = async (r: Response) => (await r.json()) as any;

try {
  // 1. 匿名被挡，且 401 不允许被共享缓存存储。
  const anon = await call('/bootstrap');
  step('匿名访问 bootstrap 被拒', anon.status === 401);
  step('401 响应带 Cache-Control: private, no-store', anon.headers.get('cache-control') === 'private, no-store');

  // 用本人组织实名引导；管理员不能使用集市昵称/账号 ID 搜索他人。
  for (const [who,realName] of [['leader-li','李负责人'],['teacher-wang','王老师']]) {
    step(`保存${realName}的组织实名`,(await call('/profile',who,'PUT',{realName})).status===200);
  }
  const leaderCandidates=await body(await call('/admin/users?q='+encodeURIComponent('李负责人'),'admin'));
  const teacherCandidates=await body(await call('/admin/users?q='+encodeURIComponent('王老师'),'admin'));
  const leaderRef=leaderCandidates[0].id,teacherRef=teacherCandidates[0].id;
  step('管理员查询只返回不可反推人物引用',leaderRef.startsWith('person_')&&teacherRef.startsWith('person_'));
  // 2. 平台管理员引导：授予组织负责人与教师（真实 grants 接口）。
  const grant = await call('/admin/grants', 'admin', 'POST', { userId: leaderRef, role: 'organization_leader', organizationId: 'blue-hub' });
  step('管理员授予组织负责人', grant.status === 200);
  step('管理员授予教师', (await call('/admin/grants', 'admin', 'POST', { userId: teacherRef, role: 'teacher' })).status === 200);

  // 3. 组织负责人维护结构与介绍。
  const desc = await call('/organizations/blue-hub', 'leader-li', 'PUT', { name: 'Blue Hub', description: '创新实践共同体', expectedVersion: 1 });
  step('组织负责人更新组织介绍', desc.status === 200);
  const tech = await call('/departments', 'leader-li', 'POST', { organizationId: 'blue-hub', parentId: null, name: '技术部' });
  const op = await call('/departments', 'leader-li', 'POST', { organizationId: 'blue-hub', parentId: null, name: '运营部' });
  step('创建两个平级部门', tech.status === 201 && op.status === 201);
  const techId = (await body(tech)).id;
  const opId = (await body(op)).id;

  // 4. 申请 → 审批 → 任职入图。
  const appChen = await call('/applications', 'chen', 'POST', { organizationId: 'blue-hub', departmentId: techId, role: 'member', applicantName: '陈同学', admissionYear: 2025 });
  const appZhou = await call('/applications', 'zhou', 'POST', { organizationId: 'blue-hub', departmentId: opId, role: 'member', applicantName: '周同学', admissionYear: 2024 });
  step('两名成员提交申请', appChen.status === 201 && appZhou.status === 201);
  const inbox = await body(await call('/applications?organizationId=blue-hub', 'leader-li'));
  step('负责人审批台看到两条待审', Array.isArray(inbox) && inbox.length === 2, `实际 ${Array.isArray(inbox) ? inbox.length : '非数组'}`);
  const chenApp = inbox.find((a: any) => a.applicantName === '陈同学');
  const chenRef=chenApp.userId;
  step('他人申请身份使用人物引用',chenRef.startsWith('person_') && chenRef!=='chen');
  const decision = await call(`/applications/${chenApp.id}/decision`, 'leader-li', 'POST', { decision: 'approved', expectedVersion: chenApp.version });
  step('审批通过陈同学的申请', decision.status === 200);
  const orgView = await body(await call('/organizations/blue-hub', 'leader-li'));
  step('任职进入组织图谱成员名录', orgView.members.some((m: any) => m.name === '陈同学'));
  const chenBoot = await body(await call('/bootstrap', 'chen'));
  const chenMembership = chenBoot.memberships.find((m: any) => m.organizationId === 'blue-hub');
  step('申请人 bootstrap 出现有效任职', Boolean(chenMembership));

  // 5. 创建活动（部门级 + 组织级）。
  const actTech = await call('/activities', 'leader-li', 'POST', { organizationId: 'blue-hub', departmentId: techId, title: '纳新宣讲', content: '宣讲与摊位', date: '2026-10-11' });
  const actAll = await call('/activities', 'leader-li', 'POST', { organizationId: 'blue-hub', departmentId: null, title: '全体大会', content: '学期规划', date: '2026-10-12' });
  step('创建部门级与组织级活动', actTech.status === 201 && actAll.status === 201);
  const actId = (await body(actTech)).id;

  // 6. 成员记录 + 附件上传（认证下载）。
  const record = await call('/records', 'chen', 'POST', {
    membershipId: chenMembership.id, activityId: actId,
    title: '摊位搭建记录', content: '上午搭台，下午联调音响。', reflection: '分工表要提前一天发。',
    visibility: 'public', tags: ['迎新'],
  });
  step('成员创建公开工作记录', record.status === 201);
  const rec = await body(record);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const upload = await call(`/records/${rec.id}/files`, 'chen', 'POST', undefined, { contentType: 'application/octet-stream', filename: '现场.png', bytes: png });
  step('上传附件（octet-stream + X-Filename）', upload.status === 201);
  const file = await body(upload);
  const empty = await call(`/records/${rec.id}/files`, 'chen', 'POST', undefined, { contentType: 'application/octet-stream', filename: '空.bin', bytes: Buffer.alloc(0) });
  step('空文件被拒绝（400）', empty.status === 400);
  const zhouDownload = await call(`/files/${file.id}`, 'zhou');
  step('同组织成员认证下载附件', zhouDownload.status === 200 && Buffer.from(await zhouDownload.arrayBuffer()).equals(png));

  // 7. 公开进书房；改为私密立刻消失；被撤权者不能直读附件。
  const strangerLibrary = await body(await call('/library', 'stranger'));
  step('书房对已登录陌生人可见 public 记录', strangerLibrary.some((r: any) => r.id === rec.id));
  const withdraw = await call(`/records/${rec.id}`, 'chen', 'PUT', { title: rec.title, content: rec.content, reflection: rec.reflection, visibility: 'private', tags: rec.tags, expectedVersion: rec.version });
  step('作者撤回为私密', withdraw.status === 200);
  const after = await body(await call('/library', 'stranger'));
  step('撤回后书房立刻不可见', !after.some((r: any) => r.id === rec.id));
  const strangerRead = await call(`/records/${rec.id}`, 'stranger');
  const zhouRead = await call(`/records/${rec.id}`, 'zhou');
  // 不可读者统一 404：不向无权者泄露该记录的存在性。
  step('陌生人与他部门成员都无法读取私密记录', strangerRead.status === 404 && zhouRead.status === 404, `stranger ${strangerRead.status}, zhou ${zhouRead.status}`);
  const strangerFile = await call(`/files/${file.id}`, 'stranger');
  step('被撤权者不能直读附件', strangerFile.status === 403 || strangerFile.status === 404, `实际 ${strangerFile.status}`);
  const anonFile = await call(`/files/${file.id}`);
  step('匿名不能直读附件', anonFile.status === 401);
  const selfTimeline = await body(await call(`/members/chen/timeline?organizationId=blue-hub`, 'chen'));
  step('本人时间轴仍含自己的私密记录', selfTimeline.some((r: any) => r.id === rec.id));

  // 8. 组织/部门隔离。
  const crossOrg = await call('/organizations/student-union', 'chen');
  step('跨组织访问图谱被拒', crossOrg.status === 403);
  const enumerate = await call(`/records?organizationId=blue-hub&userId=${chenRef}`, 'zhou');
  step('普通成员不能枚举他人完整时间轴', enumerate.status === 403, `实际 ${enumerate.status}`);

  // 9. 指导教师任职评价；撤权后立即失去评价权。
  const evalOk = await call('/evaluations', 'teacher-wang', 'POST', { membershipId: chenMembership.id, periodStart: '2026-10-01', periodEnd: '2026-12-31', rating: '优秀', comment: '迎新期间表现突出。' });
  step('教师提交任职评价（优秀）', evalOk.status === 200);
  const evalList = await body(await call('/evaluations?organizationId=blue-hub', 'teacher-wang'));
  step('教师能查到该评价', evalList.some((e: any) => e.membershipId === chenMembership.id && e.rating === '优秀'));
  const leaderEval = await call('/evaluations', 'leader-li', 'POST', { membershipId: chenMembership.id, periodStart: '2026-10-01', periodEnd: '2026-12-31', rating: '称职' });
  step('组织负责人无教师评价权（403）', leaderEval.status === 403, `实际 ${leaderEval.status}`);
  const revoke = await call('/admin/grants', 'admin', 'POST', { userId: teacherRef, role: 'teacher', enabled: false });
  const evalAfterRevoke = await call('/evaluations', 'teacher-wang', 'POST', { membershipId: chenMembership.id, periodStart: '2027-01-01', periodEnd: '2027-03-31', rating: '称职' });
  step('撤销教师授权后评价被拒（403）', revoke.status === 200 && evalAfterRevoke.status === 403, `实际 ${evalAfterRevoke.status}`);

  // 10. 测试账号身份切换：真实角色行增删，恢复身份原样写回。
  db.prepare("INSERT INTO heritage_test_accounts(userId,note,createdAt) VALUES ('stranger','acceptance',datetime('now'))").run();
  db.prepare("INSERT INTO heritage_teachers(userId,grantedBy) VALUES ('stranger','admin')").run();
  const flagged = await body(await call('/bootstrap', 'stranger'));
  step('名单内账号 bootstrap 携带 testAccount', flagged.permissions.testAccount === true && flagged.permissions.isTeacher === true);
  const denied = await call('/test/roles', 'chen', 'POST', { target: 'teacher' });
  step('名单外账号切换被拒（403）', denied.status === 403, `实际 ${denied.status}`);
  const asMember = await body(await call('/test/roles', 'stranger', 'POST', { target: 'member:blue-hub' }));
  const strangerBoot = await body(await call('/bootstrap', 'stranger'));
  step('切换为成员后教师视图被摘除', asMember.current === 'member:blue-hub' && strangerBoot.permissions.isTeacher === false
    && strangerBoot.memberships.some((m: any) => m.organizationId === 'blue-hub' && m.role === 'member' && !m.endedAt));
  const restored = await body(await call('/test/roles', 'stranger', 'POST', { target: 'clear' }));
  const naturalBoot = await body(await call('/bootstrap', 'stranger'));
  const teacherRow = db.prepare("SELECT grantedBy FROM heritage_teachers WHERE userId='stranger'").get() as any;
  step('恢复真实身份后教师行原样写回', restored.current === 'clear' && naturalBoot.permissions.isTeacher === true
    && naturalBoot.memberships.length === 0 && teacherRow?.grantedBy === 'admin');
  step('身份台账全部闭合', db.prepare("SELECT COUNT(*) AS c FROM heritage_test_role_log WHERE userId='stranger' AND active=1").get().c === 0);
} finally {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  rmSync(directory, { recursive: true, force: true });
}

console.log(failures === 0 ? '\n全部验收步骤通过。' : `\n${failures} 个验收步骤失败。`);
process.exit(failures === 0 ? 0 : 1);
