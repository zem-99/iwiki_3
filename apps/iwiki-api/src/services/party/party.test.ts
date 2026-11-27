import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import AdmZip from "adm-zip";

const directory = realpathSync(mkdtempSync(join(tmpdir(), "party-http-")));
process.env.IWIKI_DATA_DIR = directory;
const { db, initSchema } = await import("../../db/init.js");
initSchema();
const { authMiddleware } = await import("../../middleware/auth.js");
const { createSession } = await import("../session.js");
const { isPlatformAdmin } = await import("../platform-admin.js");
const { ensureUserInOrganization } = await import("../organization.js");
const { DEFAULT_ORG_ID } = await import("../../constants/organization.js");
const routes = await import("../../routes/party.js").catch(() => null);

const users = [
  ["admin", "admin-oauth"],
  ["teacher1", "teacher1"],
  ["teacher2", "teacher2"],
  ["secretary", "secretary"],
  ["member1", "member1"],
  ["member2", "member2"],
  ["outsider", "outsider"],
] as const;
const tokens: Record<string, string> = {};
for (const [id, oauthId] of users) {
  db.prepare("INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)").run(id, id, oauthId);
  ensureUserInOrganization(id, DEFAULT_ORG_ID);
  tokens[id] = createSession(id);
}
db.prepare("INSERT INTO platform_admins(oauth_id,added_at) VALUES ('admin-oauth',datetime('now'))").run();
// 活动文档（万能文档）目标空间：公开团队空间，团支书可建页。
db.prepare("INSERT INTO teams(id,name) VALUES ('party-team','党务')").run();
db.prepare(
  "INSERT INTO spaces(id,team_id,name,description,visibility,updated_at,is_personal) VALUES ('party-space','party-team','党务活动文档','', 'public', datetime('now'),0)",
).run();

test("party affairs: roles, approvals, hour re-review, audit, attachments, activity docs, export", async (t) => {
  assert.ok(routes, "Party router implementation is required");
  const app = express();
  app.use(
    "/api/party",
    routes.createPartyRouter({
      db,
      privateRoot: join(directory, "private"),
      authMiddleware,
      isAdmin: isPlatformAdmin,
    }),
  );
  const realNames: Record<string,string> = { admin: "王老师", teacher1: "林老师", teacher2: "周老师", secretary: "李支书", member1: "陈一", member2: "王二", outsider: "测一人" };
  for (const [userId, realName] of Object.entries(realNames))
    db.prepare("INSERT INTO party_profiles VALUES (?,?,datetime('now'))").run(userId, realName);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/party`;
  const call = (
    path: string,
    actor = "member1",
    method = "GET",
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ) =>
    fetch(base + path, {
      method,
      headers: {
        Authorization: `Bearer ${tokens[actor] ?? actor}`,
        "Content-Type": "application/json",
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const json = async (path: string, actor = "member1", method = "GET", body?: unknown) => {
    const r = await call(path, actor, method, body);
    const b = await r.json();
    assert.ok(r.ok, `${method} ${path}: ${r.status} ${JSON.stringify(b)}`);
    return b;
  };
  const upload = (path: string, actor: string, filename: string, bytes: Buffer) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tokens[actor]}`,
        "X-Filename": encodeURIComponent(filename),
        "Content-Type": "application/octet-stream",
      },
      body: new Uint8Array(bytes),
    });

  // 1×1 透明 PNG
  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );

  await t.test("session roles: guest/member/teacher boundaries", async () => {
    assert.equal((await fetch(base + "/session")).status, 401);
    const outsider = await json("/session", "outsider");
    assert.equal(outsider.role, "guest");
    assert.equal(outsider.isTeacher, false);
    // 老师身份在下一个子测试授予后生效；此处仅验证初始无角色
    assert.equal((await json("/session", "teacher1")).role, "guest");
    assert.equal((await call("/organization", "outsider")).status, 403);
    assert.equal(
      (await call("/classes", "outsider", "POST", { grade: "2026级", name: "一班" })).status,
      403,
    );
  });

  await t.test("platform admin grants party teachers", async () => {
    assert.equal(
      (await call("/admin/teachers", "teacher1", "POST", { userId: "teacher2", enabled: true })).status,
      403,
    );
    assert.ok(
      (await json("/admin/teachers", "admin", "POST", { userId: "teacher1", enabled: true })).enabled,
    );
    await json("/admin/teachers", "admin", "POST", { userId: "teacher2", enabled: true });
    assert.equal((await json("/session", "teacher1")).role, "teacher");
    const list = await json("/admin/users?q=teacher", "admin");
    assert.ok(list.some((u: any) => u.id === "teacher1"));
    // 党务指导老师不是平台管理员：不能搜索用户/授予老师
    assert.equal((await call("/admin/users?q=teacher", "teacher1")).status, 403);
    assert.equal((await call("/admin/teachers", "teacher1", "POST", { userId: "member1", enabled: true })).status, 403);
  });

  let classA: string;
  let classB: string;
  await t.test("classes managed by teachers", async () => {
    // 启动即自动补齐行政班：2023 级起每年 4 个班（2026-11 测试反馈），老师手动建班在其上叠加。
    const seeded = await json("/classes", "outsider");
    assert.ok(seeded.length >= 16, "应自动补齐 2023-2026 级各 4 个班");
    assert.ok(seeded.some((c: any) => c.grade === "2023级" && c.name === "一班"));
    assert.ok(seeded.every((c: any) => ["一班", "二班", "三班", "四班"].includes(c.name)));
    // 班级名避开自动补齐的默认名（一班~四班），避免撞唯一约束。
    const a = await json("/classes", "teacher1", "POST", { grade: "2023级", name: "软件一班" });
    classA = a.id;
    const b = await json("/classes", "teacher1", "POST", { grade: "2025级", name: "软件一班" });
    classB = b.id;
    await json("/classes", "teacher1", "POST", { grade: "2020级", name: "软件一班" }); // 已毕业年级
    const list = await json("/classes", "outsider");
    assert.equal(list.length, seeded.length + 3);
    const byGrade = new Map(list.map((c: any) => [c.grade, c.graduated]));
    assert.equal(byGrade.get("2023级"), false); // 2023+4=2027 > 2026 学年，尚未毕业
    assert.equal(byGrade.get("2020级"), true); // 2020+4=2024 ≤ 2026，历史班级
    assert.equal((await call("/classes", "teacher1", "POST", { grade: "2023级", name: "软件一班" })).status, 409);
    const renamed = await json(`/classes/${classB}`, "teacher2", "PUT", {
      grade: "2025级",
      name: "软件二班",
      expectedVersion: 1,
    });
    assert.equal(renamed.version, 2);
    assert.equal(
      (await call(`/classes/${classB}`, "teacher1", "PUT", { grade: "x", name: "y", expectedVersion: 1 })).status,
      409,
    );
  });

  await t.test("membership applications decided by teachers", async () => {
    const applyBase = { classId: classA, memberType: "member", politicalStatus: "共青团员", realName: "陈一", studentNo: "20230101", birthDate: "2004-06-01" };
    // 普通成员申请；备注为选填——空串也必须能提交（2026-11 测试反馈 #2）。
    const app1 = await json("/applications", "member1", "POST", { ...applyBase, note: "" });
    assert.equal(app1.status, "pending");
    assert.equal(app1.realName, "陈一");
    assert.equal(app1.studentNo, "20230101");
    assert.equal(
      (await call("/applications", "member1", "POST", applyBase)).status,
      409,
    );
    // 出生日期必须是合法的年月日
    assert.equal(
      (await call("/applications", "member1", "POST", { ...applyBase, birthDate: "2004-13-40" })).status,
      400,
    );
    // 团支书申请
    await json("/applications", "secretary", "POST", {
      classId: classA,
      memberType: "secretary",
      politicalStatus: "共青团员",
      realName: "李支书",
      studentNo: "20230102",
      birthDate: "2003-01-15",
    });
    await json("/applications", "member2", "POST", {
      classId: classB,
      memberType: "member",
      politicalStatus: "入党积极分子",
      realName: "王二",
      studentNo: "20250201",
      birthDate: "2005-09-09",
    });
    const queue = await json("/applications", "teacher1");
    assert.equal(queue.length, 3);
    assert.equal((await call("/applications", "secretary")).status, 403);
    // 自己不能审批自己
    assert.equal((await call(`/applications/${app1.id}/decision`, "member1", "POST", { decision: "approved", expectedVersion: 1 })).status, 403);
    // 驳回需意见
    assert.equal(
      (await call(`/applications/${app1.id}/decision`, "teacher1", "POST", { decision: "rejected", expectedVersion: 1 })).status,
      400,
    );
    const approved = await json(`/applications/${app1.id}/decision`, "teacher1", "POST", {
      decision: "approved",
      expectedVersion: 1,
    });
    assert.equal(approved.status, "approved");
    await json(`/applications/${(await json("/applications/mine", "secretary"))[0].id}/decision`, "teacher1", "POST", {
      decision: "approved",
      expectedVersion: 1,
    });
    await json(`/applications/${(await json("/applications/mine", "member2"))[0].id}/decision`, "teacher2", "POST", {
      decision: "approved",
      expectedVersion: 1,
    });
    const org = await json("/organization", "member1");
    assert.equal(org.role, "member");
    // 普通成员只见本班且只见自己
    assert.equal(org.grades.length, 1);
    assert.equal(org.grades[0].classes[0].members.length, 1);
    assert.equal(org.grades[0].classes[0].members[0].isSelf, true);
    // 团支书/老师可见全部成员
    const orgSecretary = await json("/organization", "secretary");
    const totalMembers = orgSecretary.grades.flatMap((g: any) => g.classes).flatMap((c: any) => c.members);
    assert.equal(totalMembers.length, 3); // member1、secretary（一班）+ member2（二班）
    const classAView = orgSecretary.grades.flatMap((g: any) => g.classes).find((c: any) => c.id === classA);
    assert.equal(classAView.secretary.userId, "secretary");
    // 重复申请/已在任申请被拒
    assert.equal(
      (await call("/applications", "member1", "POST", { classId: classB, memberType: "member", politicalStatus: "共青团员", realName: "陈一", studentNo: "20230101", birthDate: "2004-06-01" })).status,
      409,
    );
    // 审批通过的消息
    const member1Messages = await json("/messages", "member1");
    assert.ok(member1Messages.items.some((m: any) => m.type === "application.decided" && m.title.includes("通过")));
  });

  let milestone: any;
  let study: any;
  await t.test("record submission, secretary approval, milestone stage advance", async () => {
    milestone = await json("/records", "member1", "POST", {
      recordType: "milestone",
      occurredAt: "2026-03-01",
      milestoneType: "确定为入党积极分子",
      content: "支部大会通过",
    });
    assert.equal(milestone.status, "pending");
    study = await json("/records", "member1", "POST", {
      recordType: "study",
      occurredAt: "2026-03-15",
      title: "主题党日活动",
      location: "学院报告厅",
      content: "学习党的理论",
      hours: 3,
      witness: "林老师",
    });
    const volunteer = await json("/records", "member1", "POST", {
      recordType: "volunteer",
      occurredAt: "2026-04-02",
      title: "社区志愿服务",
      orgName: "青年志愿者协会",
      content: "敬老院服务",
      hours: 7,
      witness: "王主任",
    });
    assert.equal((await call("/records", "member1", "POST", { recordType: "study", occurredAt: "2026-03-15", title: "", hours: 2 })).status, 400);
    assert.equal((await call("/records", "member1", "POST", { recordType: "study", occurredAt: "bad-date", title: "x", hours: 2 })).status, 400);
    assert.equal((await call("/records", "member1", "POST", { recordType: "study", occurredAt: "2026-03-15", title: "x", hours: 0 })).status, 400);
    assert.equal((await call("/records", "outsider", "POST", { recordType: "milestone", occurredAt: "2026-03-01", milestoneType: "提交申请书" })).status, 403);
    // 团支书收到待审消息并可查看队列
    const secretaryMessages = await json("/messages", "secretary");
    assert.ok(secretaryMessages.items.some((m: any) => m.type === "record.pending"));
    const queue = await json("/records/pending", "secretary");
    assert.equal(queue.length, 2);
    // 普通成员不能进队列、不能审批
    assert.equal((await call("/records/pending", "member1")).status, 403);
    assert.equal((await call(`/records/${milestone.id}/decision`, "member1", "POST", { decision: "approved" })).status, 403);
    assert.equal(
      (await call(`/records/${milestone.id}/decision`, "secretary", "POST", { decision: "approved" })).status,
      403,
    );
    await json(`/records/${milestone.id}/decision`, "teacher1", "POST", { decision: "approved" });
    // 时间节点通过 → 政治面貌自动推进为积极分子
    const profile = await json("/members/member1", "secretary");
    assert.equal(profile.politicalStatus, "入党积极分子");
    await json(`/records/${study.id}/decision`, "secretary", "POST", { decision: "approved" });
    await json(`/records/${volunteer.id}/decision`, "secretary", "POST", { decision: "approved" });
    const member1Messages = await json("/messages", "member1");
    assert.ok(member1Messages.items.some((m: any) => m.type === "record.decided"));
    assert.ok(member1Messages.unread >= 2);
  });

  await t.test("stats: approved-only hours, stage progress, milestones", async () => {
    const stats = await json("/stats/member1", "member1");
    assert.equal(stats.studyHours, 3);
    assert.equal(stats.volunteerHours, 7);
    assert.equal(stats.pendingCount, 0);
    assert.equal(stats.milestones["确定为入党积极分子"], "2026-03-01");
    assert.equal(stats.progress.configured, true);
    assert.equal(stats.progress.study.target, 10);
    assert.equal(stats.progress.culture.startedAt, "2026-03-01");
    const outsiderStats = await call("/stats/member1", "outsider");
    assert.equal(outsiderStats.status, 403);
  });

  await t.test("editing an approved record re-submits it and voids hours", async () => {
    const current = (await json("/records?userId=member1", "member1")).items.find(
      (r: any) => r.id === study.id,
    );
    const updated = await json(`/records/${study.id}`, "member1", "PUT", {
      hours: 5,
      expectedVersion: current.version,
    });
    assert.equal(updated.status, "pending");
    assert.equal(updated.version, current.version + 1);
    const stats = await json("/stats/member1", "member1");
    assert.equal(stats.studyHours, 0); // 旧学时作废
    const queue = await json("/records/pending", "secretary");
    assert.equal(queue.length, 1);
    await json(`/records/${study.id}/decision`, "secretary", "POST", {
      decision: "approved",
    });
    const stats2 = await json("/stats/member1", "member1");
    assert.equal(stats2.studyHours, 5);
  });

  await t.test("teacher edit on member record keeps status, logs audit, notifies", async () => {
    const before = (await json("/records?userId=member1", "teacher1")).items.find(
      (r: any) => r.id === study.id,
    );
    const updated = await json(`/records/${study.id}`, "teacher1", "PUT", {
      witness: "林老师（代改）",
      expectedVersion: before.version,
    });
    assert.equal(updated.status, "approved");
    assert.equal(updated.witness, "林老师（代改）");
    const audit = await json(`/audit?targetType=record&targetId=${study.id}`, "teacher1");
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actorName, "林老师");
    assert.equal((await call(`/audit?targetType=record&targetId=${study.id}`, "member1")).status, 403);
    const member1Messages = await json("/messages", "member1");
    assert.ok(member1Messages.items.some((m: any) => m.type === "record.edited"));
  });

  await t.test("secretary self-submission is reviewed by teachers only", async () => {
    const own = await json("/records", "secretary", "POST", {
      recordType: "study",
      occurredAt: "2026-05-01",
      title: "团支书培训",
      location: "线上",
      hours: 2,
      witness: "周老师",
    });
    // 自己不能审自己
    assert.equal((await call(`/records/${own.id}/decision`, "secretary", "POST", { decision: "approved" })).status, 403);
    const secretaryQueue = await json("/records/pending", "secretary");
    assert.ok(!secretaryQueue.some((r: any) => r.id === own.id));
    const teacherQueue = await json("/records/pending", "teacher1");
    assert.ok(teacherQueue.some((r: any) => r.id === own.id));
    await json(`/records/${own.id}/decision`, "teacher1", "POST", { decision: "approved" });
    // 驳回需意见
    const own2 = await json("/records", "secretary", "POST", {
      recordType: "milestone",
      occurredAt: "2026-05-02",
      milestoneType: "提交申请书",
    });
    assert.equal(
      (await call(`/records/${own2.id}/decision`, "teacher1", "POST", { decision: "rejected" })).status,
      400,
    );
    await json(`/records/${own2.id}/decision`, "teacher1", "POST", {
      decision: "rejected",
      reviewNote: "日期与档案不符",
    });
    const secretaryMessages = await json("/messages", "secretary");
    assert.ok(secretaryMessages.items.some((m: any) => m.type === "record.decided" && m.title.includes("驳回")));
  });

  await t.test("cross-class isolation", async () => {
    const member2Record = await json("/records", "member2", "POST", {
      recordType: "study",
      occurredAt: "2026-04-10",
      title: "二班学习活动",
      hours: 4,
      witness: "某人",
    });
    // 二班记录由二班/老师审；一班团支书不可见不可审
    assert.equal((await call(`/records/${member2Record.id}/decision`, "secretary", "POST", { decision: "approved" })).status, 403);
    assert.equal((await call(`/records/${member2Record.id}`, "secretary", "PUT", { hours: 9, expectedVersion: member2Record.version })).status, 403);
    const member2Timeline = await call("/records?userId=member1", "member2");
    assert.equal(member2Timeline.status, 403);
    // 老师可跨班审批
    await json(`/records/${member2Record.id}/decision`, "teacher2", "POST", { decision: "approved" });
    // 团支书时间线可见范围：任一团支书可见所有人（PRD）
    assert.equal((await call("/records?userId=member2", "secretary")).status, 200);
    assert.equal((await call("/records?userId=member1", "teacher1")).status, 200);
    assert.equal((await call("/records?userId=member1", "outsider")).status, 403);
    // 本人删除限待审；老师代删留痕
    const pendingOwn = await json("/records", "member1", "POST", {
      recordType: "volunteer",
      occurredAt: "2026-06-01",
      title: "临时记录",
      orgName: "x",
      hours: 1,
    });
    const removed = await json(`/records/${pendingOwn.id}?expectedVersion=${pendingOwn.version}`, "member1", "DELETE");
    assert.equal(removed.ok, true);
    const approved2 = await json("/records", "member1", "POST", {
      recordType: "volunteer",
      occurredAt: "2026-06-02",
      title: "已审志愿",
      orgName: "x",
      hours: 2,
    });
    await json(`/records/${approved2.id}/decision`, "secretary", "POST", { decision: "approved" });
    assert.equal(
      (await call(`/records/${approved2.id}?expectedVersion=${approved2.version}`, "member1", "DELETE")).status,
      409,
    );
  });

  await t.test("attachments: type allowlist, owner-pending rule, scope downloads", async () => {
    const pending = await json("/records", "member1", "POST", {
      recordType: "volunteer",
      occurredAt: "2026-07-01",
      title: "带材料志愿",
      orgName: "y",
      hours: 2,
    });
    const up1 = await upload(`/records/${pending.id}/files`, "member1", "证明.png", pngBytes);
    assert.equal(up1.status, 201);
    const file1 = await up1.json();
    assert.equal((await upload(`/records/${pending.id}/files`, "member1", "bad.exe", Buffer.from("MZ"))).status, 400);
    assert.equal((await upload(`/records/${pending.id}/files`, "member2", "x.png", pngBytes)).status, 403);
    const download = await fetch(`${base}/files/${file1.id}`, {
      headers: { Authorization: `Bearer ${tokens.secretary}` },
    });
    assert.equal(download.status, 200);
    assert.deepEqual(new Uint8Array(await download.arrayBuffer()), new Uint8Array(pngBytes));
    assert.equal((await fetch(`${base}/files/${file1.id}`, { headers: { Authorization: `Bearer ${tokens.member2}` } })).status, 403);
    // 列表与删除
    const list = await json(`/records/${pending.id}/files`, "member1");
    assert.equal(list.length, 1);
    // 已审记录成员不能补材料（须编辑重新提交）；老师可补
    await json(`/records/${pending.id}/decision`, "secretary", "POST", { decision: "approved" });
    assert.equal((await upload(`/records/${pending.id}/files`, "member1", "后补.png", pngBytes)).status, 409);
    const teacherUp = await upload(`/records/${pending.id}/files`, "teacher1", "证明.pdf", Buffer.from("%PDF-1.4 fake"));
    assert.equal(teacherUp.status, 201);
    const member1Messages = await json("/messages", "member1");
    assert.ok(member1Messages.items.some((m: any) => m.body.includes("证明.pdf")));
  });

  await t.test("activities: scoping, doc page creation, version conflicts", async () => {
    assert.equal(
      (await call("/activities", "teacher1", "POST", { classId: classA, title: "x", category: "理论学习", occurredAt: "2026-03-01", createDoc: true })).status,
      409,
    );
    await json("/admin/activity-space", "admin", "POST", { spaceId: "party-space" });
    // 管理界面按名称配置：GET 附带空间名；候选列表只给管理员（2026-11 验收反馈：让管理员认 ID 意义不明）。
    const spaceConfig = await json("/admin/activity-space", "admin");
    assert.equal(spaceConfig.spaceId, "party-space");
    assert.equal(spaceConfig.spaceName, "党务活动文档");
    const spaceOptions = await json("/admin/activity-space-options", "admin");
    assert.ok(
      spaceOptions.spaces.some((s: any) => s.id === "party-space" && s.name === "党务活动文档"),
    );
    assert.equal((await call("/admin/activity-space-options", "teacher1")).status, 403);
    assert.equal(
      (await call("/activities", "member1", "POST", { classId: classA, title: "x", category: "理论学习", occurredAt: "2026-03-01" })).status,
      403,
    );
    assert.equal(
      (await call("/activities", "secretary", "POST", { classId: classB, title: "x", category: "理论学习", occurredAt: "2026-03-01" })).status,
      403,
    );
    const activity = await json("/activities", "teacher1", "POST", {
      classId: classA,
      title: "春季理论学习",
      brief: "集体学习",
      category: "理论学习",
      location: "教学楼",
      occurredAt: "2026-03-20",
      createDoc: true,
    });
    assert.ok(activity.docPageId);
    const pageRow = db.prepare("SELECT * FROM pages WHERE id=?").get(activity.docPageId) as any;
    assert.ok(pageRow);
    assert.equal(pageRow.visibility, "restricted");
    const allowed = db.prepare("SELECT user_id FROM page_allowed_users WHERE page_id=?").all(activity.docPageId) as any[];
    const allowedIds = allowed.map((r) => r.user_id);
    assert.ok(allowedIds.includes("member1"));
    assert.ok(allowedIds.includes("teacher1"));
    // 普通成员可见本班活动；他班成员不可见
    const member1Activities = await json("/activities", "member1");
    assert.equal(member1Activities.length, 1);
    assert.equal(member1Activities[0].title, "春季理论学习");
    const member2Activities = await json("/activities", "member2");
    assert.equal(member2Activities.length, 0);
    assert.equal((await call(`/activities/${activity.id}`, "member2")).status, 404);
    assert.equal(
      (await call(`/activities/${activity.id}`, "teacher1", "PUT", { title: "x", expectedVersion: 99 })).status,
      409,
    );
    const updated = await json(`/activities/${activity.id}`, "teacher1", "PUT", {
      title: "春季理论学习（更新）",
      expectedVersion: activity.version,
    });
    assert.equal(updated.title, "春季理论学习（更新）");
    const secretaryActivities = await json("/activities", "secretary");
    assert.equal(secretaryActivities.length, 1);
  });

  await t.test("messages: mark read and unread counting", async () => {
    const list = await json("/messages", "member1");
    const firstUnread = list.items.find((m: any) => !m.readAt);
    assert.ok(firstUnread);
    await json(`/messages/${firstUnread.id}/read`, "member1", "POST");
    assert.equal((await call(`/messages/${firstUnread.id}/read`, "member2", "POST")).status, 404);
    await json("/messages/read-all", "member1", "POST");
    const after = await json("/messages", "member1");
    assert.equal(after.unread, 0);
    const filtered = await json("/messages?unread=1", "member1");
    assert.equal(filtered.items.length, 0);
  });

  await t.test("stage config managed by teachers", async () => {
    assert.equal(
      (await call("/admin/stage-config", "secretary", "PUT", { stage: "入党积极分子", studyHours: 12, volunteerHours: 8, cultureMonths: 12 })).status,
      403,
    );
    const config = await json("/admin/stage-config", "teacher1", "PUT", {
      stage: "入党积极分子",
      studyHours: 12,
      volunteerHours: 8,
      cultureMonths: 12,
    });
    assert.equal(config.studyHours, 12);
    assert.equal(
      (await call("/admin/stage-config", "teacher1", "PUT", { stage: "共青团员", studyHours: 1, volunteerHours: 1, cultureMonths: 1 })).status,
      400,
    );
    const stats = await json("/stats/member1", "member1");
    assert.equal(stats.progress.study.target, 12);
    assert.equal(stats.progress.volunteer.target, 8);
  });

  await t.test("word export: register table and proof materials", async () => {
    const reg = await fetch(`${base}/export/member1/register-table.docx`, {
      headers: { Authorization: `Bearer ${tokens.teacher1}` },
    });
    assert.equal(reg.status, 200);
    const regBytes = Buffer.from(await reg.arrayBuffer());
    assert.equal(regBytes.subarray(0, 2).toString(), "PK");
    const regZip = new AdmZip(regBytes);
    const regXml = regZip.readAsText("word/document.xml");
    assert.ok(regXml.includes("学时登记表"));
    assert.ok(regXml.includes("申请入党时间"));
    assert.ok(regXml.includes("主题党日活动"));
    // 证明材料汇编（含已嵌入的 PNG）
    const proof = await fetch(`${base}/export/member1/proof-materials.docx`, {
      headers: { Authorization: `Bearer ${tokens.member1}` },
    });
    assert.equal(proof.status, 200);
    const proofZip = new AdmZip(Buffer.from(await proof.arrayBuffer()));
    const proofXml = proofZip.readAsText("word/document.xml");
    assert.ok(proofXml.includes("学时、志愿时证明材料"));
    assert.ok(proofXml.includes("带材料志愿"));
    const media = proofZip.getEntries().filter((e) => e.entryName.startsWith("word/media/"));
    assert.ok(media.length >= 1, "PNG 材料应嵌入 word/media");
    // 他班普通成员无权导出他人
    assert.equal(
      (await fetch(`${base}/export/member1/register-table.docx`, { headers: { Authorization: `Bearer ${tokens.member2}` } })).status,
      403,
    );
    assert.equal(
      (await fetch(`${base}/export/member1/register-table.docx`, { headers: { Authorization: `Bearer ${tokens.outsider}` } })).status,
      403,
    );
    // 团支书可导出成员材料
    assert.equal(
      (await fetch(`${base}/export/member1/proof-materials.docx`, { headers: { Authorization: `Bearer ${tokens.secretary}` } })).status,
      200,
    );
  });

  await t.test("test accounts may approve their own applications (2026-11 feedback #6/#7)", async () => {
    // 复现现场问题：一个账号先以真实身份递交申请，再切到指导老师身份审批——
    // 身份切换不换 userId，旧逻辑的“不能审批自己的申请”把流程彻底堵死。
    // 非测试账号的自审限制保持不变（见上方“自己不能审批自己”403 断言）。
    db.prepare(
      "INSERT INTO party_test_accounts(userId,note,createdAt) VALUES ('outsider','一人分饰多角',datetime('now'))",
    ).run();
    await json("/admin/teachers", "admin", "POST", { userId: "outsider", enabled: true });
    const app = await json("/applications", "outsider", "POST", {
      classId: classA,
      memberType: "member",
      politicalStatus: "共青团员",
      realName: "测一人",
      studentNo: "20239999",
      birthDate: "2004-02-29",
    });
    assert.equal(app.status, "pending");
    // 自己审批自己：测试账号放行，审批通过后申请人的成员任职落库（学号/出生日期随之带入）。
    const decided = await json(`/applications/${app.id}/decision`, "outsider", "POST", {
      decision: "approved",
      expectedVersion: 1,
    });
    assert.equal(decided.status, "approved");
    const membership = db
      .prepare("SELECT * FROM party_members WHERE userId='outsider' AND endedAt IS NULL")
      .get() as any;
    assert.ok(membership, "approved applicant must become a member");
    assert.equal(membership.studentNo, "20239999");
    assert.equal(membership.birthDate, "2004-02-29");
  });

  await t.test("identity switch takes effect for platform admins (2026-11 acceptance feedback)", async () => {
    // 复现验收问题：平台管理员的“老师”来自管理员旁路，切换身份删掉老师行后
    // 旁路仍在，界面永远显示老师。切换生效期间必须停用旁路。
    db.prepare(
      "INSERT INTO party_test_accounts(userId,note,createdAt) VALUES ('admin','验收账号',datetime('now'))",
    ).run();
    assert.equal((await json("/session", "admin")).role, "teacher");
    assert.equal((await json("/session", "admin")).isPlatformAdmin, true);
    const switched = await json("/test/roles", "admin", "POST", { target: `member:${classA}` });
    assert.match(switched.current, /^member:/);
    const memberSession = await json("/session", "admin");
    assert.equal(memberSession.role, "member");
    assert.equal(memberSession.isTeacher, false);
    // 平台管理员是账号级属性，切换期间保持不变（党务管理入口仍按账号判定）。
    assert.equal(memberSession.isPlatformAdmin, true);
    // 旁路停用后，老师专属接口对切换中的管理员返回 403。
    assert.equal(
      (await call("/classes", "admin", "POST", { grade: "2099级", name: "一班" })).status,
      403,
    );
    const cleared = await json("/test/roles", "admin", "POST", { target: "clear" });
    assert.equal(cleared.current, "clear");
    const restored = await json("/session", "admin");
    assert.equal(restored.role, "teacher");
    assert.equal(restored.isTeacher, true);
  });

  await t.test("switched teacher sees and approves own milestone record (2026-11 acceptance feedback)", async () => {
    // 验收问题：成员提交时间节点后切老师身份，待审队列把“自己的记录”过滤掉，
    // 找不到通过入口。canDecide 的自审禁令对测试账号放行后，队列可见且可审批，
    // 通过后阶段照常自动推进。非测试账号的自审限制由上方 403 断言锁定。
    await json("/test/roles", "outsider", "POST", { target: `member:${classA}` });
    const record = await json("/records", "outsider", "POST", {
      recordType: "milestone",
      occurredAt: "2026-11-04",
      milestoneType: "确定为入党积极分子",
      content: "验收自测",
    });
    assert.equal(record.status, "pending");
    // 成员身份没有待审队列权限
    assert.equal((await call("/records/pending", "outsider")).status, 403);
    // 切到老师身份：自己的记录出现在队列里
    await json("/test/roles", "outsider", "POST", { target: "teacher" });
    const queue = await json("/records/pending", "outsider");
    assert.ok(
      queue.some((item: any) => item.id === record.id),
      "switched teacher must see own record in the pending queue",
    );
    const decided = await json(`/records/${record.id}/decision`, "outsider", "POST", {
      decision: "approved",
    });
    assert.equal(decided.status, "approved");
    const membership = db
      .prepare("SELECT politicalStatus FROM party_members WHERE userId='outsider' AND endedAt IS NULL")
      .get() as any;
    assert.equal(membership.politicalStatus, "入党积极分子");
    await json("/test/roles", "outsider", "POST", { target: "clear" });
  });

  await t.test("report: 草稿/提交/归档签名门禁/按班催办/签名锁", async () => {
    // 学期初班级还没有任何批次：老师必须能按 classId 直接催办（PRD 2.2 图 2-14）
    const ctx = await json("/report/context", "secretary");
    assert.equal(ctx.classId, classA);
    assert.equal(ctx.signature.hasSignature, false, "还没上传签名");
    assert.ok(ctx.members.some((m: any) => m.userId === "member1"), "本班在任成员应含陈一");
    const rosterSize = ctx.members.length;
    const reminded = await json(`/report/classes/${classA}/remind`, "teacher1", "POST");
    assert.equal(reminded.ok, true);
    // 非老师不能催办
    assert.equal((await call(`/report/classes/${classA}/remind`, "secretary", "POST")).status, 403);
    // 没有团支书的班级：明确报「无法发送提醒」而不是静默成功
    const seeded = await json("/classes", "teacher1");
    const emptyClass = seeded.find((c: any) => c.grade === "2023级" && c.name === "一班");
    assert.ok(emptyClass, "自动补齐的行政班应存在");
    assert.equal((await call(`/report/classes/${emptyClass.id}/remind`, "teacher1", "POST")).status, 409);

    // 草稿：票数过半判定落库（2/2 出席，2 票 → 过半）
    const draft = await json("/report/draft", "secretary", "PUT", {
      classId: classA,
      term: ctx.term,
      branchName: "2023级软件一班软件工程学院团支部",
      meetingAt: "2026-11-20",
      meetingPlace: "教学楼 A301",
      memberTotal: rosterSize,
      attendCount: rosterSize,
      newsText: "本次推优大会应到全员实到全员。",
      members: [{ userId: "member1", votes: rosterSize, applyMode: "proxy" }],
    });
    assert.equal(draft.submission.status, "draft");
    assert.equal(draft.submission.members[0].passed, 1);
    const draftId = draft.submission.id;

    // 没有团支书签名：会议登记表盖不了章，提交必须 400
    const noSignature = await call(`/report/submissions/${draftId}/submit`, "secretary", "POST", { note: "请老师查收" });
    assert.equal(noSignature.status, 400);

    // 上传签名后再提交
    const signRes = await upload("/signature/me/image", "secretary", "signature.png", pngBytes);
    assert.equal(signRes.status, 200);
    const submitted = await json(`/report/submissions/${draftId}/submit`, "secretary", "POST", {
      note: "请老师查收（含新闻稿）",
    });
    assert.match(submitted.receiptNo, /^TY-\d{8}-\d-\d{3}$/);
    // 提交说明要落库并被老师看到（此前只进审计日志）
    assert.equal(submitted.submission.submitNote, "请老师查收（含新闻稿）");

    const history = await json("/report/history", "secretary");
    assert.equal(history.items[0].receiptNo, submitted.receiptNo);

    // 老师还没签名：归档 400，避免个人推优表缺章
    const beforeSign = await json("/report/submissions", "teacher1");
    assert.equal(beforeSign.signature.hasSignature, false);
    assert.equal((await call(`/report/submissions/${draftId}/archive`, "teacher1", "POST")).status, 400);

    const teacherSign = await upload("/signature/me/image", "teacher1", "teacher.png", pngBytes);
    assert.equal(teacherSign.status, 200);
    const archived = await json(`/report/submissions/${draftId}/archive`, "teacher1", "POST");
    assert.equal(archived.submission.status, "archived");
    assert.equal(archived.submission.submitNote, "请老师查收（含新闻稿）");

    // 已被提交/归档批次引用的签名不能删除（换签名请重新上传覆盖）
    assert.equal((await call("/signature/me", "secretary", "DELETE")).status, 409);
    assert.equal((await call("/signature/me", "teacher1", "DELETE")).status, 409);

    // 签名权限：只有本人那一份，没有按 userId 取图的出口
    assert.equal((await call("/signature/member1")).status, 404);
    assert.equal((await call("/signature/me/image?userId=secretary", "member1")).status, 404);
  });

  server.close();
  rmSync(directory, { recursive: true, force: true });
});
