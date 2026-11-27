import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import AdmZip from "adm-zip";

const directory = realpathSync(mkdtempSync(join(tmpdir(), "heritage-reports-")));
process.env.IWIKI_DATA_DIR = directory;
const { db, initSchema } = await import("../../db/init.js");
initSchema();
const { authMiddleware } = await import("../../middleware/auth.js");
const { createSession } = await import("../session.js");
const { ensureUserInOrganization } = await import("../organization.js");
const { DEFAULT_ORG_ID } = await import("../../constants/organization.js");
const { createHeritageRouter } = await import("../../routes/heritage.js");
const tokens: Record<string, string> = {};
for (const user of ["teacher", "teacher2", "member", "admin"] ) {
  db.prepare("INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)").run(user, user, user);
  ensureUserInOrganization(user, DEFAULT_ORG_ID);
  tokens[user] = createSession(user);
}
const app = express();
app.use("/api/heritage", createHeritageRouter({ db, privateRoot: join(directory, "private"), authMiddleware, isAdmin: id => id === "admin" }));
for (const teacher of ["teacher", "teacher2"]) db.prepare("INSERT INTO heritage_teachers VALUES (?,?)").run(teacher, "admin");
db.prepare("INSERT INTO heritage_departments(id,organizationId,name) VALUES ('report-dept','blue-hub','策划部'),('report-dept2','blue-hub','技术部')").run();
// 夹具里的 displayName 模拟审批时已确认的姓名（nameVerified=1）；未核实旧名的遮蔽行为由 v1-feedback 套件覆盖。
const member = db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,displayName,nameVerified,role,startedAt,endedAt) VALUES (?,'member',?,?,?,1,?,?,?)");
member.run("active", "blue-hub", "report-dept", '=HYPERLINK("bad")<&\u0001', "member", "2026-09-01T08:00:00Z", null);
member.run("ended", "blue-hub", "report-dept", "曾任", "department_leader", "2025-01-01", "2026-09-01T00:00:00Z");
member.run("second", "blue-hub", "report-dept2", "第二任职", "member", "2026-09-01", null);
member.run("other", "sports", null, "跨组织", "member", "2026-09-01", null);
member.run("before", "blue-hub", "report-dept", "往期任职", "member", "2024-01-01", "2026-08-31");
member.run("future", "blue-hub", "report-dept", "未来任职", "organization_leader", "2027-02-01", null);
const evaluation = db.prepare("INSERT INTO heritage_evaluations(id,membershipId,teacherId,periodStart,periodEnd,rating,comment,updatedAt) VALUES (?,?,'teacher2',?,?,'优秀',?,?)");
evaluation.run("old", "active", "2026-02-01", "2026-08-31", "上期", "2026-10-20");
evaluation.run("a", "active", "2026-09-01", "2026-12-31", "较早结束", "2028-01-01");
evaluation.run("b", "active", "2026-09-01", "2027-01-31", "旧更新", "2026-10-01");
evaluation.run("y", "active", "2026-09-02", "2027-01-31", "旧排序", "2026-10-02");
evaluation.run("z", "active", "2026-09-03", "2027-01-31", '=SUM(1,2) <&"\n多行\u0002', "2026-10-02");
evaluation.run("ended-eval", "ended", "2026-08-01", "2026-09-01", "边界有交集", "2026-10-02");
evaluation.run("previous-only", "second", "2026-02-01", "2026-08-31", "不计本期", "2026-10-20");
db.prepare("INSERT INTO heritage_archived_people(id,organizationId,departmentId,name,contextLabel,importedBy,batchId,createdAt,roleTitle,termLabel) VALUES ('archive','blue-hub','report-dept','历史人物','历史','admin','batch','2026-10-20','部长（推定）','2020届（待确认）'),('unrated','sports',NULL,'未评级档案','历史','admin','batch','2026-10-20','干事(推断)','2021届(未确认)')").run();
db.prepare("INSERT INTO heritage_archived_evaluations VALUES ('ar','archive','teacher2','称职','不应导出的档案私密备注','2026-10-20','2026-10-20')").run();
const period = { periodStart: "2026-09-01", periodEnd: "2027-01-31" };
const query = (value: Record<string,string> = period) => new URLSearchParams(value).toString();

test("teacher evaluation report HTTP/SQLite workflow", async t => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(r => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/heritage`;
  const call = (path: string, actor = "teacher", method = "GET", body?: unknown) => fetch(base + path, { method, headers: { Authorization: `Bearer ${tokens[actor] ?? actor}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = async (path: string, actor = "teacher", method = "GET", body?: unknown) => {
    const response = await call(path, actor, method, body);
    const result = await response.json();
    assert.ok(response.ok, `${response.status} ${JSON.stringify(result)}`);
    return result;
  };
  let saved: any;
  try {
    await t.test("preview preserves exact overlapping appointments, latest period ordering and undated archive separation", async () => {
      const report = await json(`/evaluation-reports/preview?${query()}`);
      assert.deepEqual([report.total, report.evaluated, report.missing], [4, 2, 2]);
      assert.deepEqual(report.rows.map((r: any) => r.membershipId).sort(), ["active", "ended", "other", "second"]);
      assert.equal(report.organizationId, null);
      assert.equal(report.departmentId, null);
      const active = report.rows.find((r: any) => r.membershipId === "active");
      assert.equal(active.evaluation.id, "z");
      assert.equal(active.evaluation.periodStart, "2026-09-03");
      assert.equal(active.evaluation.teacherName, "未填写实名");
      assert.deepEqual(Object.keys(active).sort(), ["membershipId", "userId", "name", "organizationId", "organizationName", "departmentId", "departmentName", "role", "startedAt", "endedAt", "evaluation"].sort());
      assert.deepEqual(Object.keys(active.evaluation).sort(), ["id", "periodStart", "periodEnd", "rating", "comment", "teacherName", "updatedAt"].sort());
      assert.equal(report.rows.find((r: any) => r.membershipId === "second").evaluation, null);
      assert.equal(report.archives.length, 2);
      assert.equal(report.archives.find((a: any) => a.personId === "archive").ratings[0].rating, "称职");
      assert.ok(!JSON.stringify(report).includes("不应导出的档案私密备注"));
      const scoped = await json(`/evaluation-reports/preview?${query({ ...period, organizationId: "blue-hub", departmentId: "report-dept" })}`);
      assert.deepEqual([scoped.total, scoped.evaluated, scoped.missing], [2, 2, 0]);
      assert.equal(scoped.archives.length, 1);
      assert.equal(scoped.organizationName, "Blue Hub");
      assert.equal(scoped.departmentName, "策划部");
    });
    await t.test("validates dates and scope, requires real teachers and explicit incomplete consent", async () => {
      for (const suffix of ["", "?periodStart=2026-02-30&periodEnd=2026-09-01", `?${query({ periodStart: "2027-01-31", periodEnd: "2026-09-01" })}`, `?${query({ ...period, departmentId: "report-dept" })}`, `?${query({ ...period, organizationId: "sports", departmentId: "report-dept" })}`]) assert.equal((await call(`/evaluation-reports/preview${suffix}`)).status, 400);
      for (const actor of ["member", "admin"]) assert.equal((await call(`/evaluation-reports/preview?${query()}`, actor)).status, 403);
      assert.equal((await fetch(base + `/evaluation-reports/preview?${query()}`)).status, 401);
      for (const allowIncomplete of [undefined, false]) assert.equal((await call("/evaluation-reports", "teacher", "POST", { ...period, allowIncomplete })).status, 409);
      assert.equal((await call("/evaluation-reports", "teacher", "POST", { ...period, allowIncomplete: "true" })).status, 400);
      assert.equal((await call("/evaluation-reports", "teacher", "POST", { ...period, organizationId: "turing", allowIncomplete: true })).status, 400);
      const response = await call("/evaluation-reports", "teacher", "POST", { ...period, allowIncomplete: true });
      assert.equal(response.status, 201);
      saved = await response.json();
      assert.ok(saved.id);
      assert.equal(saved.teacherName, "未填写实名");
    });
    await t.test("snapshots stay unchanged after source edits, history is paginated and reports are owner-only", async () => {
      assert.ok(saved);
      db.prepare("UPDATE heritage_evaluations SET rating='不称职',comment='后来修改' WHERE id='z'").run();
      db.prepare("UPDATE heritage_memberships SET displayName='后来改名' WHERE id='active'").run();
      db.prepare("UPDATE users SET name='教师新名字' WHERE id='teacher'").run();
      assert.deepEqual(await json(`/evaluation-reports/${saved.id}`), saved);
      const history = await json("/evaluation-reports?limit=1&offset=0");
      assert.equal(history.length, 1);
      assert.ok(!("rows" in history[0]));
      assert.ok(!("archives" in history[0]));
      assert.equal(history[0].total, 4);
      assert.deepEqual(await json("/evaluation-reports?limit=1&offset=1"), []);
      assert.equal((await call("/evaluation-reports?limit=0")).status, 400);
      assert.deepEqual(await json("/evaluation-reports", "teacher2"), []);
      for (const suffix of ["", "/workbook"]) assert.equal((await call(`/evaluation-reports/${saved.id}${suffix}`, "teacher2")).status, 404);
      assert.equal((await call("/evaluation-reports/missing")).status, 404);
    });
    await t.test("workbook contains two safe inline-string sheets, period summary and usable layout", async () => {
      assert.ok(saved);
      const response = await call(`/evaluation-reports/${saved.id}/workbook`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type")!, /spreadsheetml/);
      assert.match(response.headers.get("content-disposition")!, /^attachment; filename="evaluation-report-/);
      assert.match(response.headers.get("cache-control")!, /no-store/);
      const bytes = Buffer.from(await response.arrayBuffer());
      const zip = new AdmZip(bytes);
      const workbook = zip.readAsText("xl/workbook.xml");
      assert.match(workbook, /历史档案评级（不计本期考核）/);
      const current = zip.readAsText("xl/worksheets/sheet1.xml");
      const archived = zip.readAsText("xl/worksheets/sheet2.xml");
      assert.match(current, /2026-09-01/);
      assert.match(current, /2027-01-31/);
      assert.match(current, /=HYPERLINK\(&quot;bad&quot;\)&lt;&amp;/);
      assert.match(current, /=SUM\(1,2\) &lt;&amp;&quot;/);
      assert.match(current, /未评价/);
      assert.ok(!current.includes("后来修改"));
      assert.ok(!current.includes("\u0001") && !current.includes("\u0002"));
      for (const sheet of [current, archived]) {
        assert.match(sheet, /t="inlineStr"/);
        assert.ok(!/<f[ >]/.test(sheet));
        assert.match(sheet, /state="frozen"/);
        assert.match(sheet, /autoFilter/);
        assert.match(sheet, /customWidth="1"/);
      }
      assert.match(zip.readAsText("xl/styles.xml"), /wrapText="1"/);
      assert.ok(!archived.includes("不应导出的档案私密备注"));
      assert.ok(!/推定|推断|待确认|未确认/.test(archived), "archive role/term labels hide import commentary");
      assert.match(archived, />部长</);
      assert.match(archived, />2020届</);
      assert.match(archived, />干事</);
      assert.match(archived, />2021届</);
      const snapshot = await json(`/evaluation-reports/${saved.id}`);
      assert.equal(snapshot.archives.find((a: any) => a.personId === "archive").roleTitle, "部长（推定）");
      assert.equal(snapshot.archives.find((a: any) => a.personId === "archive").termLabel, "2020届（待确认）");
      assert.deepEqual(snapshot, saved, "workbook presentation must not mutate the saved source");
      const artifacts = process.env.IWIKI_EVALUATION_TEST_ARTIFACT_DIR;
      if (artifacts) { mkdirSync(artifacts, { recursive: true }); writeFileSync(join(artifacts, "evaluation-report-fixture.xlsx"), bytes); }
    });
    await t.test("complete scopes and archive-only scopes save without incomplete consent", async () => {
      const complete = await call("/evaluation-reports", "teacher2", "POST", { ...period, organizationId: "blue-hub", departmentId: "report-dept", allowIncomplete: false });
      assert.equal(complete.status, 201);
      const report = await complete.json();
      assert.deepEqual([report.total, report.evaluated, report.missing], [2, 2, 0]);
      const archiveOnly = await call("/evaluation-reports", "teacher2", "POST", { periodStart: "2025-01-01", periodEnd: "2025-06-30", organizationId: "sports" });
      assert.equal(archiveOnly.status, 201);
      const archived = await archiveOnly.json();
      assert.deepEqual([archived.total, archived.evaluated, archived.missing, archived.rows.length, archived.archives.length], [0, 0, 0, 0, 1]);
      assert.equal(archived.archives[0].personId, "unrated");
      assert.deepEqual(archived.archives[0].ratings, []);
    });
    await t.test("ended appointment lookup includes exact owner and current teacher revocation blocks every operation", async () => {
      const ended = await json("/evaluation-memberships/ended");
      assert.equal(ended.id, "ended");
      assert.match(ended.userId, /^person_/);
      assert.equal(ended.name, "曾任");
      assert.equal(ended.canViewTimeline, true);
      assert.ok(ended.endedAt);
      assert.equal((await call("/evaluation-memberships/ended", "member")).status, 403);
      assert.equal((await call("/evaluation-memberships/missing")).status, 404);
      db.prepare("DELETE FROM heritage_teachers WHERE userId='teacher'").run();
      for (const path of [`/evaluation-reports/preview?${query()}`, "/evaluation-reports", `/evaluation-reports/${saved.id}`, `/evaluation-reports/${saved.id}/workbook`, "/evaluation-memberships/ended"]) assert.equal((await call(path)).status, 403);
      assert.equal((await call("/evaluation-reports", "teacher", "POST", { ...period, allowIncomplete: true })).status, 403);
    });
    await t.test("preview is never truncated by the existing 1000-member roster limit", async () => {
      db.transaction(() => { for (let i = 0; i < 1005; i++) member.run(`large-${i}`, "turing", null, `成员${i}`, "member", "2026-01-01", "2027-01-01"); })();
      const report = await json(`/evaluation-reports/preview?${query({ ...period, organizationId: "turing" })}`, "teacher2");
      assert.equal(report.total, 1005);
      assert.equal(report.rows.length, 1005);
      assert.equal(report.missing, 1005);
    });
  } finally {
    server.closeAllConnections();
    await new Promise<void>(r => server.close(() => r()));
  }
});
test.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }); });
