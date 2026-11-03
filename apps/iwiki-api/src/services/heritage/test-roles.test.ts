import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { HeritageAccess } from "./access.js";
import { initHeritageSchema } from "./schema.js";
import { HeritageStructure } from "./structure.js";
import { HeritageTestRoles } from "./test-roles.js";
import { HeritageMembership } from "./membership.js";

function fixture() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('switcher','测试账号'),('admin','管理员');");
  initHeritageSchema(db);
  db.exec("INSERT INTO heritage_teachers VALUES ('switcher','admin'); INSERT INTO heritage_test_accounts VALUES ('switcher','测试','2026-10-20'); INSERT INTO heritage_activities(id,organizationId,title,content,date,createdBy) VALUES ('activity','student-union','活动','原活动','2026-10-20','admin');");
  const access = new HeritageAccess(db);
  const roles = new HeritageTestRoles(access);
  return { db, access, roles, structure: new HeritageStructure(access) };
}

function addHistory(db: Database.Database, membershipId: string, kinds: string[], suffix = "") {
  if (kinds.includes("record")) db.prepare("INSERT INTO heritage_records(id,userId,membershipId,activityId,organizationId,title,content,reflection,visibility,createdAt,updatedAt) VALUES (?,'switcher',?,'activity','student-union','记录','原内容','原复盘','private','2026-10-20','2026-10-20')").run(`record${suffix}`, membershipId);
  if (kinds.includes("evaluation")) db.prepare("INSERT INTO heritage_evaluations(id,membershipId,teacherId,periodStart,periodEnd,rating,comment,updatedAt) VALUES (?,?,'admin','2026-09-01','2027-01-31','称职','原评价','2026-10-20')").run(`evaluation${suffix}`, membershipId);
}

test("switching referenced temporary member and leader appointments to teacher preserves history and removes permissions", async t => {
  for (const role of ["member", "leader"]) {
    for (const kinds of [["record"], ["evaluation"], ["record", "evaluation"]]) {
      await t.test(`${role} with ${kinds.join(" and ")}`, () => {
        const { db, access, roles } = fixture();
        try {
          roles.switch("switcher", { target: `${role}:student-union` });
          const original = access.memberships("switcher")[0];
          addHistory(db, original.id, kinds);
          const records = db.prepare("SELECT * FROM heritage_records").all();
          const evaluations = db.prepare("SELECT * FROM heritage_evaluations").all();
          assert.equal(access.teacher("switcher"), false);
          assert.equal(roles.switch("switcher", { target: "teacher" }).current, "teacher");
          const ended = db.prepare("SELECT * FROM heritage_memberships WHERE id=?").get(original.id) as any;
          assert.ok(ended.endedAt);
          const { endedAt, version, ...preserved } = ended;
          const { endedAt: previousEnd, version: previousVersion, ...expected } = original;
          assert.equal(version,previousVersion+1);
          assert.deepEqual(preserved, expected);
          assert.equal(access.memberships("switcher").length, 0);
          assert.equal(access.member("switcher", "student-union"), false);
          assert.equal(access.orgLeader("switcher", "student-union"), false);
          assert.equal(access.teacher("switcher"), true);
          assert.deepEqual(db.prepare("SELECT * FROM heritage_records").all(), records);
          assert.deepEqual(db.prepare("SELECT * FROM heritage_evaluations").all(), evaluations);
          assert.equal((db.prepare("SELECT count(*) n FROM heritage_test_role_log WHERE active=1").get() as any).n, 0);
          roles.switch("switcher", { target: "leader:sports" });
          roles.switch("switcher", { target: "clear" });
          assert.equal(access.memberships("switcher").length, 0);
          assert.deepEqual(db.prepare("SELECT * FROM heritage_teachers").all(), [{ userId: "switcher", grantedBy: "admin" }]);
          assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
        } finally { db.close(); }
      });
    }
  }
});

test("restoring a logged original appointment updates the same referenced identity", () => {
  const { db, access, roles } = fixture();
  try {
    db.exec("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,displayName,role,startedAt) VALUES ('original','switcher','student-union',NULL,'真实姓名','member','2026-09-01');");
    const original = access.memberships("switcher")[0];
    addHistory(db, original.id, ["record", "evaluation"]);
    const records = db.prepare("SELECT * FROM heritage_records").all();
    const evaluations = db.prepare("SELECT * FROM heritage_evaluations").all();
    db.exec("UPDATE heritage_memberships SET displayName='临时姓名',departmentId='union-3',role='department_leader' WHERE id='original'");
    db.prepare("INSERT INTO heritage_test_role_log(id,userId,target,refTable,refId,original,active,createdAt) VALUES ('restore','switcher','member:student-union','heritage_memberships','original',?,1,'2026-10-20')").run(JSON.stringify(original));
    roles.switch("switcher", { target: "clear" });
    assert.deepEqual(access.memberships("switcher"), [original]);
    assert.deepEqual(db.prepare("SELECT * FROM heritage_records").all(), records);
    assert.deepEqual(db.prepare("SELECT * FROM heritage_evaluations").all(), evaluations);
    assert.equal(access.leads("switcher", "student-union", "union-3"), false);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally { db.close(); }
});

test("moved temporary appointments retain each referenced membership when restoring real identity", () => {
  const { db, access, roles, structure } = fixture();
  try {
    roles.switch("switcher", { target: "member:student-union" });
    const original = access.memberships("switcher")[0];
    addHistory(db, original.id, ["record", "evaluation"]);
    db.exec("INSERT INTO heritage_memberships(id,userId,organizationId,role,startedAt) VALUES ('admin-lead','admin','student-union','organization_leader','2026-09-01')");
    const moved = structure.moveMember("admin", "student-union", original.id, { kind: "membership", departmentId: "union-3", expectedDepartmentId: null });
    addHistory(db, moved.id, ["record", "evaluation"], "-moved");
    const rows = db.prepare("SELECT * FROM heritage_records ORDER BY id").all();
    const evaluations = db.prepare("SELECT * FROM heritage_evaluations ORDER BY id").all();
    roles.switch("switcher", { target: "clear" });
    assert.equal(access.teacher("switcher"), true);
    assert.deepEqual(access.memberships("switcher"), []);
    const memberships = db.prepare("SELECT * FROM heritage_memberships WHERE userId='switcher'").all() as any[];
    assert.equal(memberships.length, 2);
    assert.ok(memberships.every(m => m.endedAt));
    assert.deepEqual(db.prepare("SELECT * FROM heritage_records ORDER BY id").all(), rows);
    assert.deepEqual(db.prepare("SELECT * FROM heritage_evaluations ORDER BY id").all(), evaluations);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally { db.close(); }
});


test("restoring real identity closes pending temporary exit applications and retains their appointment history", () => {
  const {db,access,roles}=fixture();
  const membership=new HeritageMembership(access);
  try {
    db.exec("INSERT INTO heritage_memberships(id,userId,organizationId,role,startedAt) VALUES ('real-sport','switcher','sports','member','2026-09-01')");
    const realLeave=membership.leave('switcher','real-sport',{}) as any;
    roles.switch('switcher',{target:'member:student-union'});
    const temporary=access.memberships('switcher')[0];
    const pending=membership.leave('switcher',temporary.id,{}) as any;
    assert.equal(pending.status,'pending');
    assert.equal(roles.switch('switcher',{target:'clear'}).current,'clear');
    const saved=db.prepare('SELECT * FROM heritage_memberships WHERE id=?').get(temporary.id) as any;
    assert.ok(saved.endedAt);
    assert.equal(saved.version,temporary.version+1);
    const closed=db.prepare('SELECT * FROM heritage_applications WHERE id=?').get(pending.id) as any;
    assert.equal(closed.status,'rejected');
    assert.equal(closed.version,pending.version+1);
    assert.equal(closed.membershipId,temporary.id);
    assert.equal((db.prepare('SELECT status FROM heritage_applications WHERE id=?').get(realLeave.id) as any).status,'pending');
    assert.equal((db.prepare("SELECT endedAt FROM heritage_memberships WHERE id='real-sport'").get() as any).endedAt,null);
    assert.equal(access.memberships('switcher').length,1);
    assert.equal(access.member('switcher','student-union'),false);
    assert.equal(access.teacher('switcher'),true);
    assert.equal((db.prepare('SELECT count(*) n FROM heritage_test_role_log WHERE active=1').get() as any).n,0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    roles.switch('switcher',{target:'member:student-union'});
    assert.notEqual(access.memberships('switcher')[0].id,temporary.id);
    roles.switch('switcher',{target:'clear'});
    assert.equal((db.prepare('SELECT version FROM heritage_applications WHERE id=?').get(pending.id) as any).version,closed.version);
  } finally {db.close();}
});

test("approved or rejected temporary exit requests remain historical while later role switches restore cleanly", () => {
  for(const status of ['approved','rejected']) {
    const {db,access,roles}=fixture();
    try {
      roles.switch('switcher',{target:'member:student-union'});
      const temporary=access.memberships('switcher')[0];
      const application=new HeritageMembership(access).leave('switcher',temporary.id,{}) as any;
      db.prepare("UPDATE heritage_applications SET status=?,version=2,decidedBy='admin' WHERE id=?").run(status,application.id);
      if(status==='approved') db.prepare("UPDATE heritage_memberships SET endedAt='2026-10-21',version=2 WHERE id=?").run(temporary.id);
      const before=db.prepare('SELECT * FROM heritage_applications WHERE id=?').get(application.id);
      assert.equal(roles.switch('switcher',{target:'teacher'}).current,'teacher');
      assert.ok((db.prepare('SELECT endedAt FROM heritage_memberships WHERE id=?').get(temporary.id) as any).endedAt);
      assert.deepEqual(db.prepare('SELECT * FROM heritage_applications WHERE id=?').get(application.id),before);
      assert.equal(access.member('switcher','student-union'),false);
      assert.equal((db.prepare('SELECT count(*) n FROM heritage_test_role_log WHERE active=1').get() as any).n,0);
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    } finally {db.close();}
  }
});
