import { HeritageAccess } from "./access.js";
import { fail, id, nullable, object, text, version } from "./contracts.js";
export class HeritageStructure {
  constructor(private access: HeritageAccess) {}
  get db() {
    return this.access.db;
  }
  updateOrganization(user: string, org: string, value: unknown) {
    const b = object(value, ["name", "description", "expectedVersion"]);
    this.access.organization(org);
    if (!this.access.orgLeader(user, org)) fail(403, "需要组织总负责人权限");
    const result = this.db
      .prepare(
        "UPDATE heritage_organizations SET name=?,description=?,version=version+1 WHERE id=? AND version=?",
      )
      .run(
        text(b.name),
        text(b.description, 2000, true),
        org,
        version(b.expectedVersion),
      );
    if (!result.changes) fail(409, "组织已更新，请刷新");
    return this.access.organization(org);
  }
  save(user: string, value: unknown, departmentId?: string) {
    const b = object(
      value,
      departmentId
        ? ["name", "parentId", "expectedVersion"]
        : ["name", "parentId", "organizationId"],
    );
    const old = departmentId ? this.access.department(departmentId) : null;
    const org = old ? old.organizationId : text(b.organizationId);
    // 更新时省略 parentId 表示“层级不变”；显式传 null 才是移到根级。
    // 否则一次普通改名会被解释成移到根级：部门负责人被 403 挡住、总负责人则静默破坏层级。
    const parent =
      departmentId && b.parentId === undefined
        ? old!.parentId
        : nullable(b.parentId);
    const name = text(b.name);
    this.access.scope(org, parent);
    if (old) this.access.requireLead(user, org, old.id);
    else this.access.requireLead(user, org, parent);
    if (!this.access.orgLeader(user, org) && old && parent !== old.parentId)
      fail(403, "移动部门需要组织总负责人权限");
    let cursor = parent;
    while (cursor) {
      if (cursor === departmentId) fail(400, "不能将部门移入自身或子部门");
      cursor = this.access.department(cursor).parentId;
    }
    if (old) {
      const result = this.db
        .prepare(
          "UPDATE heritage_departments SET name=?,parentId=?,version=version+1 WHERE id=? AND version=?",
        )
        .run(name, parent, old.id, version(b.expectedVersion));
      if (!result.changes) fail(409, "部门已更新，请刷新");
      return this.access.department(old.id);
    }
    const newId = id();
    this.db
      .prepare(
        "INSERT INTO heritage_departments(id,organizationId,parentId,name) VALUES (?,?,?,?)",
      )
      .run(newId, org, parent, name);
    return this.access.department(newId);
  }
  remove(user: string, departmentId: string, expected: number) {
    const dep = this.access.department(departmentId);
    this.access.requireLead(user, dep.organizationId, departmentId);
    if (dep.version !== expected) fail(409, "部门已更新，请刷新");
    for (const [table, column] of [
      ["heritage_departments", "parentId"],
      ["heritage_memberships", "departmentId"],
      ["heritage_applications", "departmentId"],
      ["heritage_activities", "departmentId"],
      ["heritage_records", "departmentId"],
      ["heritage_archived_people", "departmentId"],
    ]) {
      if (
        this.db
          .prepare(`SELECT 1 FROM ${table} WHERE ${column}=? LIMIT 1`)
          .get(departmentId)
      )
        fail(409, "部门仍有成员、子部门或工作资料，不能删除");
    }
    this.db
      .prepare("DELETE FROM heritage_departments WHERE id=?")
      .run(departmentId);
    return { deleted: true };
  }
}
