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
        this.db.prepare("UPDATE heritage_memberships SET endedAt=?,version=version+1 WHERE id=? AND endedAt IS NULL").run(stamp, appointment.id);
        const newId = id();
        this.db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,displayName,role,startedAt,nameVerified,positionTitle) VALUES (?,?,?,?,?,?,?,?,?)")
          .run(newId, appointment.userId, org, target, appointment.displayName, appointment.role, stamp,appointment.nameVerified,appointment.positionTitle);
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
  /** A role change is a new appointment; old records keep their original membership. */
  updateAppointment(user:string,org:string,memberId:string,value:unknown) {
    const b=object(value,['departmentId','expectedDepartmentId','positionTitle','role','expectedVersion']);
    if(b.departmentId===undefined || b.expectedDepartmentId===undefined) fail(400,'需要当前部门和目标部门');
    const dep=nullable(b.departmentId), expectedDep=nullable(b.expectedDepartmentId);
    const role=choice(b.role,['member','department_leader','organization_leader']);
    const positionTitle=text(b.positionTitle,100,true);
    this.access.scope(org,dep);
    return this.db.transaction(()=>{
      const old=this.db.prepare('SELECT * FROM heritage_memberships WHERE id=? AND organizationId=? AND endedAt IS NULL').get(memberId,org) as any;
      if(!old) fail(409,'任职已变化，请刷新');
      this.access.requireLead(user,org,old.departmentId);
      this.access.requireLead(user,org,dep);
      if(role==='organization_leader' && !this.access.orgLeader(user,org)) fail(403,'只有组织总负责人可调整总负责人权限');
      if((role==='organization_leader' && dep) || (role==='department_leader' && !dep)) fail(400,'权限角色与部门不匹配');
      if(old.version!==version(b.expectedVersion) || old.departmentId!==expectedDep) fail(409,'任职已变化，请刷新');
      if(this.db.prepare('SELECT 1 FROM heritage_memberships WHERE userId=? AND organizationId=? AND departmentId IS ? AND role=? AND endedAt IS NULL AND id<>?').get(old.userId,org,dep,role,old.id)) fail(409,'已有该部门权限角色，请核对独立任职');
      if(old.departmentId===dep && old.role===role) {
        // 范围不变的岗位名称补正原位生效：任职 id 与历史贡献的归属保持不变。
        if(old.positionTitle===positionTitle) return this.access.present(user,old);
        this.db.prepare('UPDATE heritage_memberships SET positionTitle=?,version=version+1 WHERE id=? AND version=? AND endedAt IS NULL')
          .run(positionTitle,old.id,old.version);
        return this.access.present(user,this.db.prepare('SELECT * FROM heritage_memberships WHERE id=?').get(old.id));
      }
      const stamp=now(),newId=id();
      this.db.prepare('UPDATE heritage_memberships SET endedAt=?,version=version+1 WHERE id=? AND version=? AND endedAt IS NULL').run(stamp,old.id,old.version);
      this.db.prepare('INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,displayName,nameVerified,role,positionTitle,startedAt) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(newId,old.userId,org,dep,old.displayName,old.nameVerified,role,positionTitle,stamp);
      this.ownTemporaryReplacement(old,newId,stamp);
      return this.access.present(user,this.db.prepare('SELECT * FROM heritage_memberships WHERE id=?').get(newId));
    })();
  }
  private ownTemporaryReplacement(old:any,newId:string,stamp:string) {
    const temporary=this.db.prepare("SELECT * FROM heritage_test_role_log WHERE refTable='heritage_memberships' AND refId=? AND active=1").get(old.id) as any;
    if(temporary) this.db.prepare("INSERT INTO heritage_test_role_log(id,userId,target,refTable,refId,original,active,createdAt) VALUES (?,?,?,'heritage_memberships',?,NULL,1,?)")
      .run(id(),old.userId,temporary.target,newId,stamp);
  }
  private revocationTarget(user:string,org:string,memberId:string,kind:string) {
    const row=this.db.prepare(`SELECT * FROM ${kind==='membership'?'heritage_memberships':'heritage_archived_people'} WHERE id=? AND organizationId=?`).get(memberId,org) as any;
    if(!row) fail(404,'人员或任职不存在');
    this.access.requireLead(user,org,row.departmentId);
    const target=kind==='membership'?row.userId:row.linkedUserId;
    if(!target) fail(409,'该实名档案未关联账号，没有可撤销的账号权限；请使用名录编辑');
    return {row,target};
  }
  private revocationState(user:string,org:string,memberId:string,kind:string,dep:string|null) {
    this.access.scope(org,dep);
    this.access.requireLead(user,org,dep);
    const {row,target}=this.revocationTarget(user,org,memberId,kind);
    const appointments=(this.db.prepare('SELECT * FROM heritage_memberships WHERE userId=? AND organizationId=? AND endedAt IS NULL ORDER BY id').all(target,org) as any[])
      .filter(m=>!dep || this.access.descendant(org,dep,m.departmentId));
    if(!appointments.length) fail(409,'所选范围内没有有效任职可撤销');
    const selected=new Set(appointments.map(m=>m.id));
    const remaining=(this.db.prepare('SELECT * FROM heritage_memberships WHERE organizationId=? AND endedAt IS NULL').all(org) as any[]).filter(m=>!selected.has(m.id));
    return {row,target,appointments,public:{organizationId:org,departmentId:dep,
      scope:{organizationId:org,departmentId:dep},name:this.access.realName(target),
      appointments:appointments.map(m=>({id:m.id,departmentId:m.departmentId,role:m.role,positionTitle:m.positionTitle,version:m.version})),
      endsOwnAccess:user===target && !remaining.some(m=>m.userId===user),
      lastOrganizationLeader:appointments.some(m=>m.role==='organization_leader')&&!remaining.some(m=>m.role==='organization_leader')}};
  }
  revocationPreview(user:string,org:string,memberId:string,query:Record<string,unknown>) {
    const b=object(query,['kind','departmentId']);
    const kind=choice(b.kind,['membership','archive']);
    return this.revocationState(user,org,memberId,kind,nullable(b.departmentId)).public;
  }
  revokePerson(user:string,org:string,memberId:string,value:unknown) {
    const b=object(value,['kind','departmentId','expectedMemberships']);
    const kind=choice(b.kind,['membership','archive']);
    if(b.departmentId===undefined || !Array.isArray(b.expectedMemberships) || !b.expectedMemberships.length || b.expectedMemberships.length>1000) fail(400,'请先确认将结束的任职和范围');
    const expected=b.expectedMemberships.map((item:unknown)=>{
      const m=object(item,['id','version']);return {id:text(m.id),version:version(m.version)};
    });
    if(new Set(expected.map(m=>m.id)).size!==expected.length) fail(400,'任职确认列表不能重复');
    return this.db.transaction(()=>{
      const state=this.revocationState(user,org,memberId,kind,nullable(b.departmentId));
      if(state.appointments.length!==expected.length || state.appointments.some(m=>!expected.some(e=>e.id===m.id&&e.version===m.version))) fail(409,'任职已变化，请重新确认撤销范围');
      const stamp=now();
      for(const m of state.appointments) {
        if(!this.db.prepare('UPDATE heritage_memberships SET endedAt=?,version=version+1 WHERE id=? AND version=? AND endedAt IS NULL').run(stamp,m.id,m.version).changes) fail(409,'任职已变化，请刷新');
      }
      return {...state.public,endedCount:state.appointments.length,endedAt:stamp,removed:true};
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
      const {row}=this.revocationTarget(user,org,memberId,kind);
      if(row.departmentId!==dep || (b.expectedVersion!==undefined && row.version!==version(b.expectedVersion))) fail(409,'成员归属已变化，请刷新');
      if(kind==='archive') {
        if(b.expectedVersion===undefined) fail(400,'需要有效版本，请刷新');
        const state=this.revocationState(user,org,memberId,kind,dep);
        return this.revokePerson(user,org,memberId,{kind,departmentId:dep,expectedMemberships:state.public.appointments.map(m=>({id:m.id,version:m.version}))});
      }
      if(row.endedAt) fail(409,'任职已结束，请刷新');
      const stamp=now();
      this.db.prepare('UPDATE heritage_memberships SET endedAt=?,version=version+1 WHERE id=? AND version=? AND endedAt IS NULL').run(stamp,memberId,row.version);
      return {id:memberId,removed:true,endedCount:1,endedAt:stamp,scope:{organizationId:org,departmentId:dep}};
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
      ["heritage_archive_documents", "departmentId"],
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
