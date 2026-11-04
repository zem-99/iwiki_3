import { PartyAccess } from "./access.js";
import { fail, id, now, object, text } from "./contracts.js";
/**
 * 测试账号身份切换（与组织传承库同机制）：切换是真实的角色行增删（不是伪装的权限层），
 * 因此被切换后的每个界面与真实老师/团支书/成员完全一致。
 * 每次被置换的原始行都会记入 party_test_role_log，「恢复真实身份」原样写回。
 * 与 heritage 的差异：party_members 有「每用户仅一条在任任职」唯一索引，切换前需把真实任职整行托管；
 * 记录/申请引用的是 userId+classId 而非任职行，临时任职可直接删除不留占位行。
 */
export class PartyTestRoles {
  constructor(private access: PartyAccess) {}
  private get db() {
    return this.access.db;
  }
  private requireEnabled(user: string) {
    if (
      !this.db
        .prepare("SELECT 1 FROM party_test_accounts WHERE userId=?")
        .get(user)
    )
      fail(403, "此账号未开通测试身份切换");
  }
  state(user: string) {
    this.requireEnabled(user);
    const row = this.db
      .prepare("SELECT target FROM party_test_role_state WHERE userId=?")
      .get(user) as any;
    return {
      /** 当前生效的测试身份；clear 表示真实身份。 */
      current: (row?.target as string) ?? "clear",
      classes: this.db
        .prepare("SELECT id,grade,name FROM party_classes ORDER BY sortOrder,id")
        .all(),
    };
  }
  switch(user: string, value: unknown) {
    this.requireEnabled(user);
    const b = object(value, ["target"]);
    const target = text(b.target, 100);
    let classId = "";
    let memberType = "";
    if (target !== "clear" && target !== "teacher") {
      const match = /^(secretary|member):(.+)$/.exec(target);
      if (!match) fail(400, "未知的测试身份");
      memberType = match[1];
      classId = match[2];
      this.access.class(classId);
    }
    const insertLog = this.db.prepare(
      "INSERT INTO party_test_role_log(id,userId,target,refTable,refId,original,active,createdAt) VALUES (?,?,?,?,?,?,1,?)",
    );
    this.db.transaction(() => {
      // 1) 归还所有测试托管行：先清临时任职，再回填被托管的原始行，避免触发在任唯一索引。
      const active = this.db
        .prepare(
          "SELECT * FROM party_test_role_log WHERE userId=? AND active=1 ORDER BY createdAt,id",
        )
        .all(user) as any[];
      for (const row of active) {
        if (row.refTable === "party_teachers") {
          this.db.prepare("DELETE FROM party_teachers WHERE userId=?").run(user);
          if (row.original) {
            const original = JSON.parse(row.original);
            this.db
              .prepare("INSERT INTO party_teachers(userId,grantedBy,createdAt) VALUES (?,?,?)")
              .run(user, original.grantedBy, row.createdAt);
          }
        } else if (!row.original) {
          // 临时任职直接删除；已提交的记录/申请以 userId 归属，恢复真实身份后仍可见。
          this.db.prepare("DELETE FROM party_members WHERE id=?").run(row.refId);
        }
        this.db
          .prepare(
            "UPDATE party_test_role_log SET active=0,removedAt=? WHERE id=?",
          )
          .run(now(), row.id);
      }
      for (const row of active) {
        if (row.refTable !== "party_members" || !row.original) continue;
        const original = JSON.parse(row.original);
        this.db
          .prepare(
            `INSERT INTO party_members(id,userId,classId,memberType,politicalStatus,studentNo,birthDate,verdict,verdictBy,verdictAt,startedAt,endedAt,version,createdAt,updatedAt)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET userId=excluded.userId,classId=excluded.classId,memberType=excluded.memberType,
               politicalStatus=excluded.politicalStatus,studentNo=excluded.studentNo,birthDate=excluded.birthDate,
               verdict=excluded.verdict,verdictBy=excluded.verdictBy,verdictAt=excluded.verdictAt,
               startedAt=excluded.startedAt,endedAt=excluded.endedAt,version=excluded.version,
               createdAt=excluded.createdAt,updatedAt=excluded.updatedAt`,
          )
          .run(
            original.id,
            original.userId,
            original.classId,
            original.memberType,
            original.politicalStatus,
            original.studentNo,
            original.birthDate,
            original.verdict ?? null,
            original.verdictBy ?? null,
            original.verdictAt ?? null,
            original.startedAt,
            original.endedAt ?? null,
            original.version,
            original.createdAt,
            original.updatedAt,
          );
      }
      // 2) 应用目标身份。非教师目标必须摘掉教师行：teacher 在 role() 里优先级最高，会掩盖团支书/成员视图。
      if (target === "teacher") {
        if (!this.db.prepare("SELECT 1 FROM party_teachers WHERE userId=?").get(user)) {
          this.db
            .prepare("INSERT INTO party_teachers(userId,grantedBy,createdAt) VALUES (?,?,?)")
            .run(user, user, now());
          insertLog.run(id(), user, target, "party_teachers", user, null, now());
        }
      } else if (target !== "clear") {
        const teacher = this.db
          .prepare("SELECT userId,grantedBy FROM party_teachers WHERE userId=?")
          .get(user) as any;
        if (teacher) {
          insertLog.run(
            id(), user, target, "party_teachers", user,
            JSON.stringify(teacher), now(),
          );
          this.db.prepare("DELETE FROM party_teachers WHERE userId=?").run(user);
        }
        // 同键真实在任任职已存在时不再托管插行，直接沿用真实身份。
        const real = this.access.membership(user);
        const sameKey = !!real && real.classId === classId && real.memberType === memberType;
        if (real && !sameKey) {
          insertLog.run(
            id(), user, target, "party_members", real.id,
            JSON.stringify(real), now(),
          );
          this.db.prepare("DELETE FROM party_members WHERE id=?").run(real.id);
        }
        if (!sameKey) {
          if (memberType === "secretary") {
            // 每班仅一位在任团支书（部分唯一索引），已被他人占位时给出可理解的失败。
            const occupant = this.db
              .prepare(
                "SELECT userId FROM party_members WHERE classId=? AND memberType='secretary' AND endedAt IS NULL",
              )
              .get(classId) as any;
            if (occupant && occupant.userId !== user)
              fail(400, "该班级已有在任团支书，请改用其他测试身份");
          }
          const temporaryId = id();
          this.db
            .prepare(
              "INSERT INTO party_members(id,userId,classId,memberType,politicalStatus,studentNo,birthDate,startedAt,version,createdAt,updatedAt) VALUES (?,?,?,?,?,?, '', ?, 1, ?, ?)",
            )
            .run(
              temporaryId,
              user,
              classId,
              memberType,
              real?.politicalStatus ?? "共青团员",
              real?.studentNo ?? "",
              now(),
              now(),
              now(),
            );
          // 记录临时任职以便归还；original 为 null 表示整行都是临时的。
          insertLog.run(id(), user, target, "party_members", temporaryId, null, now());
        }
      }
      this.db
        .prepare(
          "INSERT INTO party_test_role_state(userId,target) VALUES (?,?) ON CONFLICT(userId) DO UPDATE SET target=excluded.target",
        )
        .run(user, target);
      // target === "clear"：只归还，不补行，即恢复真实身份。
    })();
    return this.state(user);
  }
}
