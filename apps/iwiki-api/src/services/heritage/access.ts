import type Database from "better-sqlite3";
import { fail } from "./contracts.js";
export class HeritageAccess {
  constructor(
    public db: Database.Database,
    public isAdmin: (id: string) => boolean = () => false,
  ) {}
  user(userId: string) {
    const row = this.lookupUser(userId);
    if (!row) fail(401, "登录状态失效，请重新登录");
    return row;
  }
  /** 授权等引用“目标用户”的场景：用户不存在应为 404，而不是误报成会话失效。 */
  targetUser(userId: string) {
    const row = this.lookupUser(userId);
    if (!row) fail(404, "用户不存在");
    return row;
  }
  private lookupUser(userId: string) {
    return this.db
      .prepare("SELECT id,name FROM users WHERE id=?")
      .get(userId) as any;
  }
  teacher(userId: string) {
    return !!this.db
      .prepare("SELECT 1 FROM heritage_teachers WHERE userId=?")
      .get(userId);
  }
  memberships(userId: string) {
    return this.db
      .prepare(
        "SELECT * FROM heritage_memberships WHERE userId=? AND endedAt IS NULL ORDER BY startedAt,id",
      )
      .all(userId) as any[];
  }
  organization(id: string) {
    const o = this.db
      .prepare("SELECT * FROM heritage_organizations WHERE id=?")
      .get(id);
    if (!o) fail(404, "组织不存在");
    return o;
  }
  department(id: string) {
    const d = this.db
      .prepare("SELECT * FROM heritage_departments WHERE id=?")
      .get(id) as any;
    if (!d) fail(404, "部门不存在");
    return d;
  }
  scope(org: string, departmentId: string | null) {
    this.organization(org);
    if (departmentId && this.department(departmentId).organizationId !== org)
      fail(400, "部门不属于所选组织");
  }
  member(user: string, org: string) {
    return this.memberships(user).some((m) => m.organizationId === org);
  }
  leads(user: string, org: string, dep: string | null) {
    return this.memberships(user).some(
      (m) =>
        m.organizationId === org &&
        (m.role === "organization_leader" ||
          (dep !== null &&
            m.departmentId === dep &&
            m.role === "department_leader")),
    );
  }
  orgLeader(user: string, org: string) {
    return this.memberships(user).some(
      (m) => m.organizationId === org && m.role === "organization_leader",
    );
  }
  requireLead(user: string, org: string, dep: string | null) {
    if (!this.leads(user, org, dep)) fail(403, "需要对应组织或部门负责人权限");
  }
  canHistory(user: string, target: string, org: string, dep?: string | null) {
    if (user === target || this.teacher(user) || this.orgLeader(user, org))
      return true;
    return this.memberships(target).some(
      (m) =>
        m.organizationId === org &&
        (!dep || m.departmentId === dep) &&
        this.leads(user, org, m.departmentId),
    );
  }
  canRead(user: string, row: any) {
    if (row.deletedAt) return false;
    if (row.userId === user) return true;
    if (row.visibility === "private") return false;
    if (row.visibility === "public") return true;
    return this.teacher(user) || this.member(user, row.organizationId);
  }
  canActivity(user: string, row: any) {
    return (
      this.teacher(user) ||
      this.orgLeader(user, row.organizationId) ||
      this.memberships(user).some(
        (m) =>
          m.organizationId === row.organizationId &&
          (!row.departmentId || m.departmentId === row.departmentId),
      )
    );
  }
  record(user: string, id: string) {
    const r = this.db
      .prepare("SELECT * FROM heritage_records WHERE id=?")
      .get(id) as any;
    if (!r || !this.canRead(user, r)) fail(404, "记录不存在或无权查看");
    return r;
  }
  owner(user: string, id: string) {
    const r = this.record(user, id);
    if (r.userId !== user) fail(403, "只能修改自己的工作记录");
    return r;
  }
}
