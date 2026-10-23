import { HeritageAccess } from "./access.js";
import { fail, id, now, object, text } from "./contracts.js";
/**
 * 测试账号身份切换：切换是真实的角色行增删（不是伪装的权限层），
 * 因此被切换后的每个界面与真实负责人/成员/教师完全一致。
 * 每次被置换的原始行都会记入 heritage_test_role_log，「恢复真实身份」原样写回。
 */
export class HeritageTestRoles {
  constructor(private access: HeritageAccess) {}
  private get db() {
    return this.access.db;
  }
  private requireEnabled(user: string) {
    if (
      !this.db
        .prepare("SELECT 1 FROM heritage_test_accounts WHERE userId=?")
        .get(user)
    )
      fail(403, "此账号未开通测试身份切换");
  }
  state(user: string) {
    this.requireEnabled(user);
    const row=this.db.prepare('SELECT target FROM heritage_test_role_state WHERE userId=?').get(user) as any;
    return {
      /** 当前生效的测试身份；clear 表示真实身份。 */
      current: (row?.target as string) ?? "clear",
      departments:this.access.currentDepartments(),
      organizations: this.db
        .prepare("SELECT id,name FROM heritage_organizations ORDER BY name")
        .all(),
    };
  }
  switch(user: string, value: unknown) {
    this.requireEnabled(user);
    const b = object(value, ["target"]);
    const target = text(b.target, 100);
    let orgId = "";
    let departmentId:string|null=null;
    if (target !== "clear" && target !== "teacher") {
      const match = /^(leader|member|department):(.+)$/.exec(target);
      if (!match) fail(400, "未知的测试身份");
      if(match[1]==='department') { const dep=this.access.department(match[2]); this.access.scopeCurrent(dep.organizationId,dep.id); departmentId=dep.id; orgId=dep.organizationId; } else orgId = match[2];
      this.access.organization(orgId);
    }
    const me = this.access.user(user);
    const insertLog = this.db.prepare(
      "INSERT INTO heritage_test_role_log(id,userId,target,refTable,refId,original,active,createdAt) VALUES (?,?,?,?,?,?,1,?)",
    );
    this.db.transaction(() => {
      // 1) 归还所有测试托管行；已产生足迹、评价或申请的临时任职仅结束，保留历史引用。
      for (const row of this.db
        .prepare(
          "SELECT * FROM heritage_test_role_log WHERE userId=? AND active=1 ORDER BY createdAt,id",
        )
        .all(user) as any[]) {
        if (row.refTable === "heritage_teachers") {
          this.db.prepare("DELETE FROM heritage_teachers WHERE userId=?").run(user);
          if (row.original) {
            const original = JSON.parse(row.original);
            this.db
              .prepare("INSERT INTO heritage_teachers(userId,grantedBy) VALUES (?,?)")
              .run(user, original.grantedBy);
          }
        } else {
          if (!row.original) {
            // A pending exit belongs to this temporary appointment only. Closing it
            // prevents later approval from reviving a discarded test workflow.
            this.db.prepare("UPDATE heritage_applications SET status='rejected',decidedBy=?,version=version+1 WHERE membershipId=? AND status='pending'")
              .run(user,row.refId);
          }
          if (row.original) {
            const original = JSON.parse(row.original);
            this.db
              .prepare(
                `INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,displayName,role,startedAt,endedAt) VALUES (?,?,?,?,?,?,?,?)
                 ON CONFLICT(id) DO UPDATE SET userId=excluded.userId,organizationId=excluded.organizationId,
                   departmentId=excluded.departmentId,displayName=excluded.displayName,role=excluded.role,
                   startedAt=excluded.startedAt,endedAt=excluded.endedAt`,
              )
              .run(
                original.id,
                original.userId,
                original.organizationId,
                original.departmentId,
                original.displayName,
                original.role,
                original.startedAt,
                original.endedAt,
              );
          } else if (
            this.db.prepare("SELECT 1 FROM heritage_records WHERE membershipId=? LIMIT 1").get(row.refId) ||
            this.db.prepare("SELECT 1 FROM heritage_evaluations WHERE membershipId=? LIMIT 1").get(row.refId) ||
            this.db.prepare("SELECT 1 FROM heritage_applications WHERE membershipId=? LIMIT 1").get(row.refId)
          ) {
            // endedAt 排除当前权限；不改任职 ID，记录和评价仍能定位原任职。
            this.db.prepare("UPDATE heritage_memberships SET endedAt=?,version=version+1 WHERE id=? AND endedAt IS NULL").run(now(), row.refId);
          } else {
            this.db.prepare("DELETE FROM heritage_memberships WHERE id=?").run(row.refId);
          }
        }
        this.db
          .prepare(
            "UPDATE heritage_test_role_log SET active=0,removedAt=? WHERE id=?",
          )
          .run(now(), row.id);
      }
      // 2) 应用目标身份。非教师目标必须摘掉教师行：教师可见全部组织与完整时间轴，会掩盖成员/负责人视图。
      if (target === "teacher") {
        if (!this.db.prepare("SELECT 1 FROM heritage_teachers WHERE userId=?").get(user)) {
          this.db
            .prepare("INSERT INTO heritage_teachers(userId,grantedBy) VALUES (?,?)")
            .run(user, user);
          insertLog.run(id(), user, target, "heritage_teachers", user, null, now());
        }
      } else if (target !== "clear") {
        const teacher = this.db
          .prepare("SELECT userId,grantedBy FROM heritage_teachers WHERE userId=?")
          .get(user) as any;
        if (teacher) {
          insertLog.run(
            id(), user, target, "heritage_teachers", user,
            JSON.stringify(teacher), now(),
          );
          this.db.prepare("DELETE FROM heritage_teachers WHERE userId=?").run(user);
        }
        const role = target.startsWith("leader:") ? "organization_leader" : target.startsWith("department:")?"department_leader":"member";
        // 同键真实任职已存在时不再托管插行，直接沿用真实身份。
        const exists = this.db
          .prepare(
            "SELECT 1 FROM heritage_memberships WHERE userId=? AND organizationId=? AND departmentId IS ? AND role=? AND endedAt IS NULL",
          )
          .get(user, orgId, departmentId, role);
        if (!exists) {
          const membershipId = id();
          this.db
            .prepare(
              "INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,displayName,role,startedAt) VALUES (?,?,?,?,?,?,?)",
            )
            .run(membershipId, user, orgId, departmentId, this.access.realName(user)==='未填写实名'?'测试身份':this.access.realName(user), role, now());
          insertLog.run(
            id(), user, target, "heritage_memberships", membershipId, null, now(),
          );
        }
      }
      this.db.prepare("INSERT INTO heritage_test_role_state(userId,target) VALUES (?,?) ON CONFLICT(userId) DO UPDATE SET target=excluded.target").run(user,target);
      // target === "clear"：只归还，不补行，即恢复真实身份。
    })();
    return this.state(user);
  }
}
