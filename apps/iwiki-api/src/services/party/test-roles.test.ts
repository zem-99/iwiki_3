import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { PartyAccess } from "./access.js";
import { initPartySchema } from "./schema.js";
import { PartyTestRoles } from "./test-roles.js";

function fixture(options: { heritage?: boolean } = {}) {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('switcher','测试账号'),('admin','老师'),('occupant','团支书');");
  if (options.heritage) {
    db.exec(
      "CREATE TABLE heritage_test_accounts(userId TEXT PRIMARY KEY REFERENCES users(id),note TEXT NOT NULL DEFAULT '',createdAt TEXT NOT NULL);"
      + " INSERT INTO heritage_test_accounts VALUES ('switcher','组织库同步名单','2026-11-01');",
    );
  }
  initPartySchema(db);
  const stamp = "2026-11-04T00:00:00.000Z";
  const insertClass = db.prepare(
    "INSERT INTO party_classes(id,grade,name,sortOrder,version,createdAt,updatedAt) VALUES (?,?,?,?,1,?,?)",
  );
  insertClass.run("class-1", "2024级", "计算机1班", 1, stamp, stamp);
  insertClass.run("class-2", "2024级", "计算机2班", 2, stamp, stamp);
  db.prepare("INSERT INTO party_test_accounts(userId,note,createdAt) VALUES ('switcher','党务测试','2026-11-04') ON CONFLICT(userId) DO NOTHING").run();
  const access = new PartyAccess(db);
  const roles = new PartyTestRoles(access);
  return { db, access, roles, stamp };
}

const activeLogCount = (db: Database.Database) =>
  (db.prepare("SELECT count(*) n FROM party_test_role_log WHERE active=1").get() as any).n;

function insertMemberRow(db: Database.Database, overrides: Record<string, string>) {
  const row = {
    id: "member-row",
    userId: "switcher",
    classId: "class-1",
    memberType: "member",
    politicalStatus: "入党积极分子",
    studentNo: "20240001",
    birthDate: "2005-01-01",
    startedAt: "2026-09-01T00:00:00.000Z",
    ...overrides,
  };
  db.prepare(
    "INSERT INTO party_members(id,userId,classId,memberType,politicalStatus,studentNo,birthDate,startedAt,version,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,1,?,?)",
  ).run(row.id, row.userId, row.classId, row.memberType, row.politicalStatus, row.studentNo, row.birthDate, row.startedAt, row.startedAt, row.startedAt);
  return row;
}

test("初始化时从 heritage_test_accounts 幂等同步测试账号名单", () => {
  const { db } = fixture({ heritage: true });
  try {
    assert.deepEqual(
      db.prepare("SELECT userId,note FROM party_test_accounts ORDER BY userId").all(),
      [{ userId: "switcher", note: "组织库同步名单" }],
    );
    // 名单已存在时不重复写、不改本地备注；组织库新增账号会在下次同步时跟齐。
    initPartySchema(db);
    db.prepare("INSERT INTO users(id,name) VALUES ('extra','新账号')").run();
    db.prepare("INSERT INTO heritage_test_accounts(userId,note,createdAt) VALUES ('extra','新增','2026-11-04')").run();
    initPartySchema(db);
    assert.equal((db.prepare("SELECT count(*) n FROM party_test_accounts").get() as any).n, 2);
  } finally { db.close(); }
});

test("未开通测试切换的账号返回 403", () => {
  const { db, roles } = fixture();
  try {
    assert.throws(() => roles.state("admin"), /未开通测试身份切换/);
    assert.throws(() => roles.switch("admin", { target: "teacher" }), /未开通测试身份切换/);
  } finally { db.close(); }
});

test("切换教师身份：临时教师行可归还，真实教师行保留", () => {
  const { db, access, roles } = fixture();
  try {
    assert.equal(roles.state("switcher").current, "clear");
    assert.equal(roles.switch("switcher", { target: "teacher" }).current, "teacher");
    assert.equal(access.teacher("switcher"), true);
    assert.equal(access.role("switcher"), "teacher");
    roles.switch("switcher", { target: "clear" });
    assert.equal(access.teacher("switcher"), false);
    assert.equal((db.prepare("SELECT count(*) n FROM party_teachers WHERE userId='switcher'").get() as any).n, 0);
    // 真实教师切换走再恢复，grantedBy 原样写回。
    db.exec("INSERT INTO party_teachers(userId,grantedBy,createdAt) VALUES ('switcher','admin','2026-01-01')");
    roles.switch("switcher", { target: "member:class-1" });
    assert.equal(access.teacher("switcher"), false);
    assert.equal(access.role("switcher"), "member");
    roles.switch("switcher", { target: "clear" });
    assert.deepEqual(
      db.prepare("SELECT userId,grantedBy FROM party_teachers WHERE userId='switcher'").all(),
      [{ userId: "switcher", grantedBy: "admin" }],
    );
    assert.equal(access.membership("switcher"), undefined);
    assert.equal(activeLogCount(db), 0);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally { db.close(); }
});

test("团支书/成员临时任职随切换置换，恢复真实身份后清空", () => {
  const { db, access, roles } = fixture();
  try {
    roles.switch("switcher", { target: "secretary:class-1" });
    let current = access.membership("switcher") as any;
    assert.equal(current.memberType, "secretary");
    assert.equal(current.classId, "class-1");
    assert.equal(access.role("switcher"), "secretary");
    assert.deepEqual(access.secretaryClassIds("switcher"), ["class-1"]);
    roles.switch("switcher", { target: "member:class-2" });
    current = access.membership("switcher") as any;
    assert.equal(current.memberType, "member");
    assert.equal(current.classId, "class-2");
    assert.equal(access.role("switcher"), "member");
    const rows = db.prepare("SELECT * FROM party_members WHERE userId='switcher'").all() as any[];
    assert.equal(rows.filter(row => row.endedAt === null).length, 1, "只保留一条在任任职");
    roles.switch("switcher", { target: "clear" });
    assert.equal(access.membership("switcher"), undefined);
    assert.equal(access.role("switcher"), "guest");
    assert.equal(activeLogCount(db), 0);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally { db.close(); }
});

test("真实任职被托管后按原行恢复（同 id 同字段）", () => {
  const { db, access, roles } = fixture();
  try {
    const real = insertMemberRow(db, {});
    roles.switch("switcher", { target: "secretary:class-2" });
    const temporary = access.membership("switcher") as any;
    assert.equal(temporary.memberType, "secretary");
    assert.equal(temporary.politicalStatus, real.politicalStatus, "临时任职沿用真实政治面貌");
    assert.notEqual(temporary.id, real.id);
    assert.equal((db.prepare("SELECT count(*) n FROM party_members WHERE id='member-row'").get() as any).n, 0, "真实行被整行托管");
    roles.switch("switcher", { target: "clear" });
    const restored = db.prepare("SELECT * FROM party_members WHERE id='member-row'").get() as any;
    assert.ok(restored, "真实行按原 id 回填");
    assert.equal(restored.userId, real.userId);
    assert.equal(restored.classId, real.classId);
    assert.equal(restored.memberType, real.memberType);
    assert.equal(restored.politicalStatus, real.politicalStatus);
    assert.equal(restored.studentNo, real.studentNo);
    assert.equal(restored.startedAt, real.startedAt);
    assert.equal(restored.endedAt, null);
    assert.equal((access.membership("switcher") as any)?.id, real.id, "清空后真实任职重新生效");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally { db.close(); }
});

test("同键真实身份直接沿用，不重复托管", () => {
  const { db, access, roles } = fixture();
  try {
    const real = insertMemberRow(db, { memberType: "secretary", classId: "class-1", id: "real-secretary" });
    const state = roles.switch("switcher", { target: "secretary:class-1" });
    assert.equal(state.current, "secretary:class-1");
    const current = access.membership("switcher") as any;
    assert.equal(current.id, real.id, "沿用真实任职行");
    assert.equal((db.prepare("SELECT count(*) n FROM party_test_role_log WHERE refTable='party_members'").get() as any).n, 0);
    roles.switch("switcher", { target: "clear" });
    assert.ok(db.prepare("SELECT 1 FROM party_members WHERE id='real-secretary'").get(), "恢复后真实行仍在");
  } finally { db.close(); }
});

test("班级已有在任团支书时切换失败且不留半截状态", () => {
  const { db, access, roles } = fixture();
  try {
    insertMemberRow(db, { userId: "occupant", memberType: "secretary", id: "occupant-row" });
    assert.throws(
      () => roles.switch("switcher", { target: "secretary:class-1" }),
      /该班级已有在任团支书/,
    );
    assert.equal(access.membership("switcher"), undefined);
    assert.equal(activeLogCount(db), 0);
    // 成员身份不受团支书占位影响。
    assert.equal(roles.switch("switcher", { target: "member:class-1" }).current, "member:class-1");
    assert.equal(access.role("switcher"), "member");
  } finally { db.close(); }
});

test("未知目标与不存在的班级被拒绝", () => {
  const { db, roles } = fixture();
  try {
    assert.throws(() => roles.switch("switcher", { target: "leader:class-1" }), /未知的测试身份/);
    assert.throws(() => roles.switch("switcher", { target: "member:no-such" }), /班级不存在/);
    assert.equal(roles.switch("switcher", { target: "clear" }).current, "clear");
  } finally { db.close(); }
});
