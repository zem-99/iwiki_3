import { HeritageAccess } from "./access.js";
import { choice, fail, id, now, nullable, object, text, version } from "./contracts.js";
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
    const name = old && b.name === undefined ? old.name : text(b.name);
    this.access.scope(org, parent);
    if (old) this.access.requireLead(user, org, old.id);
    else this.access.requireLead(user, org, parent);
    if (old && parent !== old.parentId) this.access.requireLead(user,org,parent);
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
  /** Placement changes do not rewrite past appointments, records or evaluations. */
  moveMember(user: string, org: string, memberId: string, value: unknown) {
    if(!this.access.memberships(user).some(m=>m.organizationId===org && m.role!=='member')) fail(403,'需要对应负责人权限');
    const b = object(value, ["kind", "departmentId", "expectedDepartmentId", "expectedVersion"]);
    const kind = choice(b.kind, ["membership", "archive"]);
    if (b.departmentId === undefined || b.expectedDepartmentId === undefined)
      fail(400, "需要目标部门和当前部门，请刷新后重试");
    const target = nullable(b.departmentId);
    const expectedDepartment = nullable(b.expectedDepartmentId);
    this.access.scope(org, target);
    this.access.requireLead(user,org,target);
    return this.db.transaction(() => {
      const profile = kind === "archive"
        ? this.db.prepare("SELECT * FROM heritage_archived_people WHERE id=? AND organizationId=?").get(memberId, org) as any
        : undefined;
      const membership = kind === "membership"
        ? this.db.prepare("SELECT * FROM heritage_memberships WHERE id=? AND organizationId=? AND endedAt IS NULL").get(memberId, org) as any
        : undefined;
      if (!profile && !membership) fail(409, "成员归属已变化，请刷新后重试");
      const current = profile ?? membership;
      this.access.requireLead(user,org,current.departmentId);
      if (current.departmentId !== expectedDepartment || (b.expectedVersion!==undefined && current.version!==version(b.expectedVersion)) || (profile && b.expectedVersion===undefined))
        fail(409, "成员归属已变化，请刷新后重试");
      // Each selection changes only that appointment or archive association.
      const appointments: any[] = membership ? [membership] : [];
      for (const appointment of appointments) {
        if (appointment.role === "organization_leader") fail(400, "组织负责人保留在组织级，无需分配部门");
        if (appointment.role === "department_leader" && !target) fail(400, "部门负责人必须属于一个部门");
        if (this.db.prepare("SELECT 1 FROM heritage_memberships WHERE userId=? AND organizationId=? AND departmentId IS ? AND role=? AND endedAt IS NULL AND id<>?")
          .get(appointment.userId, org, target, appointment.role, appointment.id))
          fail(409, "该成员已在目标部门任职，请先核对成员归属");
      }
      if (target === current.departmentId) return { id: memberId, departmentId: target };
      const stamp = now();
      let resultId = memberId;
      for (const appointment of appointments) {
        this.db.prepare("UPDATE heritage_memberships SET endedAt=? WHERE id=? AND endedAt IS NULL").run(stamp, appointment.id);
        const newId = id();
        this.db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,displayName,role,startedAt) VALUES (?,?,?,?,?,?,?)")
          .run(newId, appointment.userId, org, target, appointment.displayName, appointment.role, stamp);
        if (membership?.id === appointment.id) resultId = newId;
        // Temporary role switching must also own the replacement row, so restoring
        // the real identity removes every synthetic appointment after repeated moves.
        const temporary = this.db.prepare("SELECT * FROM heritage_test_role_log WHERE refTable='heritage_memberships' AND refId=? AND active=1").get(appointment.id) as any;
        if (temporary) this.db.prepare("INSERT INTO heritage_test_role_log(id,userId,target,refTable,refId,original,active,createdAt) VALUES (?,?,?,'heritage_memberships',?,NULL,1,?)")
          .run(id(), appointment.userId, temporary.target, newId, stamp);
      }
      if (profile) this.db.prepare("UPDATE heritage_archived_people SET departmentId=?,version=version+1 WHERE id=?").run(target,memberId);
      return { id: resultId, departmentId: target };
    })();
  }
  removeMember(user:string,org:string,memberId:string,value:unknown) {
    const b=object(value,['kind','expectedDepartmentId','expectedVersion']);
    const kind=choice(b.kind,['membership','archive']);
    if(b.expectedDepartmentId===undefined) fail(400,'需要当前部门，请刷新');
    const dep=nullable(b.expectedDepartmentId);
    this.access.scope(org,dep);
    this.access.requireLead(user,org,dep);
    return this.db.transaction(()=>{
      const table=kind==='membership'?'heritage_memberships':'heritage_archived_people';
      const row=this.db.prepare(`SELECT * FROM ${table} WHERE id=? AND organizationId=? AND endedAt IS NULL`).get(memberId,org) as any;
      if(!row) fail(409,'成员任职已变化，请刷新');
      this.access.requireLead(user,org,row.departmentId);
      if(row.departmentId!==dep || (b.expectedVersion!==undefined && row.version!==version(b.expectedVersion))) fail(409,'成员归属已变化，请刷新');
      if(kind==='archive' && b.expectedVersion===undefined) fail(400,'需要有效版本，请刷新');
      this.db.prepare(`UPDATE ${table} SET endedAt=?,version=version+1 WHERE id=?`).run(now(),memberId);
      return {id:memberId,removed:true};
    })();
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
