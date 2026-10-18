import { HeritageAccess } from "./access.js";
import {
  choice,
  fail,
  id,
  now,
  nullable,
  object,
  page,
  text,
  version,
} from "./contracts.js";
export class HeritageMembership {
  constructor(private access: HeritageAccess) {}
  get db() {
    return this.access.db;
  }
  bootstrap(user: string) {
    return {
      user: this.access.user(user),
      permissions: {
        isTeacher: this.access.teacher(user),
        isPlatformAdmin: this.access.isAdmin(user),
        testAccount: !!this.db
          .prepare("SELECT 1 FROM heritage_test_accounts WHERE userId=?")
          .get(user),
      },
      organizations: this.db
        .prepare("SELECT * FROM heritage_organizations ORDER BY name")
        .all(),
      departments: this.db
        .prepare("SELECT * FROM heritage_departments ORDER BY name")
        .all(),
      memberships: this.access.memberships(user),
      linkedProfiles: this.db.prepare('SELECT id,name,organizationId,departmentId,contextLabel,roleTitle,termLabel,linkedUserId,version FROM heritage_archived_people WHERE linkedUserId=? ORDER BY name,id').all(user) as any[],
      applications: this.db
        .prepare(
          "SELECT * FROM heritage_applications WHERE userId=? ORDER BY createdAt DESC LIMIT 100",
        )
        .all(user),
    };
  }
  organization(user: string, org: string) {
    const organization = this.access.organization(org);
    if (
      !this.access.teacher(user) &&
      !this.access.member(user, org) &&
      !this.access.isAdmin(user) &&
      !this.db.prepare('SELECT 1 FROM heritage_archived_people WHERE organizationId=? AND linkedUserId=?').get(org,user)
    )
      fail(403, "加入组织后可查看组织成员");
    const memberships = this.db
      .prepare(
        `SELECT m.*,COALESCE(NULLIF(m.displayName,''),u.name) AS name FROM heritage_memberships m JOIN users u ON u.id=m.userId WHERE organizationId=? AND endedAt IS NULL ORDER BY u.name,m.id LIMIT 1000`,
      )
      .all(org) as any[];
    const profiles = this.db.prepare('SELECT linkedUserId,departmentId FROM heritage_archived_people WHERE organizationId=?').all(org) as any[];
    return {
      rosterCount: profiles.length + memberships.filter(m => !profiles.some(p => p.linkedUserId===m.userId && p.departmentId===m.departmentId)).length,
      organization,
      departments: this.db
        .prepare(
          "SELECT * FROM heritage_departments WHERE organizationId=? ORDER BY name",
        )
        .all(org),
      members: memberships.map((m) => ({
        ...m,
        canViewTimeline: this.access.canHistory(
          user,
          m.userId,
          org,
          m.departmentId,
        ),
      })),
    };
  }
  users(user: string, query: Record<string, unknown>) {
    if (!this.access.isAdmin(user)) fail(403, "需要平台管理员权限");
    const { limit, offset } = page(query, ["q"]);
    const q = text(query.q, 100);
    return this.db
      .prepare(
        "SELECT id,name FROM users WHERE instr(name,?)>0 OR instr(id,?)>0 ORDER BY name,id LIMIT ? OFFSET ?",
      )
      .all(q, q, limit, offset);
  }
  grant(user: string, value: unknown) {
    if (!this.access.isAdmin(user)) fail(403, "需要平台管理员权限");
    const b = object(value, ["userId", "role", "organizationId", "enabled"]);
    const userId = text(b.userId);
    this.access.targetUser(userId);
    if (userId === user) fail(403, "不能授予或变更自己的组织权限");
    const role = choice(b.role, ["teacher", "organization_leader"]);
    if (b.enabled !== undefined && typeof b.enabled !== "boolean")
      fail(400, "授权状态无效");
    const enabled = b.enabled !== false;
    if (role === "teacher") {
      if (b.organizationId !== undefined) fail(400, "教师权限不绑定单个组织");
      if (enabled)
        this.db
          .prepare("INSERT OR IGNORE INTO heritage_teachers VALUES (?,?)")
          .run(userId, user);
      else
        this.db
          .prepare("DELETE FROM heritage_teachers WHERE userId=?")
          .run(userId);
      return { userId, role, enabled };
    }
    const org = text(b.organizationId);
    this.access.organization(org);
    if (enabled)
      this.db
        .prepare(
          `INSERT OR IGNORE INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES (?,?,?,NULL,?,?)`,
        )
        .run(id(), userId, org, role, now());
    else
      this.db
        .prepare(
          "UPDATE heritage_memberships SET endedAt=? WHERE userId=? AND organizationId=? AND role='organization_leader' AND endedAt IS NULL",
        )
        .run(now(), userId, org);
    return { userId, role, organizationId: org, enabled };
  }
  apply(user: string, value: unknown) {
    const b = object(value, [
      "organizationId",
      "departmentId",
      "role",
      "applicantName",
    ]);
    const org = text(b.organizationId),
      dep = nullable(b.departmentId);
    const role = choice(b.role, [
      "member",
      "department_leader",
      "organization_leader",
    ]);
    this.access.scope(org, dep);
    if (
      (role === "department_leader" && !dep) ||
      (role === "organization_leader" && dep)
    )
      fail(400, "所选职务与部门不匹配");
    if (
      this.access
        .memberships(user)
        .some(
          (m) =>
            m.organizationId === org &&
            m.departmentId === dep &&
            m.role === role,
        )
    )
      fail(409, "已有该任职，无需重复申请");
    const applicantName =
      b.applicantName === undefined
        ? this.access.user(user).name
        : text(b.applicantName, 50);
    const applicationId = id();
    try {
      this.db
        .prepare(
          "INSERT INTO heritage_applications(id,userId,organizationId,departmentId,role,createdAt,applicantName) VALUES (?,?,?,?,?,?,?)",
        )
        .run(applicationId, user, org, dep, role, now(), applicantName);
    } catch (e: any) {
      if (e.code?.startsWith("SQLITE_CONSTRAINT_UNIQUE"))
        fail(409, "已有待审批申请");
      throw e;
    }
    return this.db
      .prepare("SELECT * FROM heritage_applications WHERE id=?")
      .get(applicationId);
  }
  canApprove(user: string, a: any) {
    if (user === a.userId) return false;
    if (a.role === "organization_leader") return this.access.isAdmin(user);
    return (
      this.access.orgLeader(user, a.organizationId) ||
      (a.role === "member" &&
        !!a.departmentId &&
        this.access.leads(user, a.organizationId, a.departmentId))
    );
  }
  applications(user: string, query: Record<string, unknown>) {
    const { limit, offset } = page(query, ["organizationId"]);
    const org =
      query.organizationId === undefined ? null : text(query.organizationId);
    return (
      this.db
        .prepare(
          `SELECT a.*,COALESCE(NULLIF(a.applicantName,''),u.name) AS name FROM heritage_applications a JOIN users u ON a.userId=u.id WHERE a.status='pending' AND (? IS NULL OR a.organizationId=?) ORDER BY a.createdAt,a.id`,
        )
        .all(org, org) as any[]
    )
      .filter((a) => this.canApprove(user, a))
      .slice(offset, offset + limit);
  }
  decide(user: string, applicationId: string, value: unknown) {
    const b = object(value, ["decision", "expectedVersion"]);
    const decision = choice(b.decision, ["approved", "rejected"]);
    const expected = version(b.expectedVersion);
    return this.db.transaction(() => {
      const a = this.db
        .prepare("SELECT * FROM heritage_applications WHERE id=?")
        .get(applicationId) as any;
      if (!a) fail(404, "申请不存在");
      if (!this.canApprove(user, a)) fail(403, "无权审批此申请或不能自审");
      if (a.status !== "pending" || a.version !== expected)
        fail(409, "申请已处理，请刷新");
      if (decision === "approved") {
        if (
          this.access
            .memberships(a.userId)
            .some(
              (m) =>
                m.organizationId === a.organizationId &&
                m.departmentId === a.departmentId &&
                m.role === a.role,
            )
        )
          fail(409, "该任职已存在");
        this.db
          .prepare(
            "INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt,displayName) VALUES (?,?,?,?,?,?,?)",
          )
          .run(
            id(),
            a.userId,
            a.organizationId,
            a.departmentId,
            a.role,
            now(),
            a.applicantName,
          );
      }
      this.db
        .prepare(
          "UPDATE heritage_applications SET status=?,decidedBy=?,version=version+1 WHERE id=?",
        )
        .run(decision, user, applicationId);
      return this.db
        .prepare("SELECT * FROM heritage_applications WHERE id=?")
        .get(applicationId);
    })();
  }
}
