import { currentAcademicYear } from "./year-structures.js";
import { HeritageAccess } from "./access.js";
import { admissionYear, choice, fail, id, now, nullable, object, text, version } from "./contracts.js";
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
    const b=object(value,departmentId?['name','parentId','expectedVersion','academicYear']:['name','parentId','organizationId','academicYear']);
    const registry=departmentId?this.access.department(departmentId):null;
    const org=registry?registry.organizationId:text(b.organizationId);
    this.access.organization(org);
    const year=this.access.academicYear(b.academicYear)??currentAcademicYear();
    if(year!==currentAcademicYear() && !this.access.orgLeader(user,org)) fail(403,'编辑往届架构需要组织总负责人权限');
    return this.db.transaction(()=>{
      const snapshot=this.access.structures.read(org,year);
      const old=departmentId?snapshot.nodes.find(d=>d.id===departmentId):undefined;
      if(departmentId && !old) fail(404,'所选学年不存在此部门');
      const parent=old && b.parentId===undefined?old.parentId:nullable(b.parentId);
      const name=old && b.name===undefined?old.name:text(b.name);
      if(parent && !snapshot.nodes.some(d=>d.id===parent)) fail(400,'上级部门在所选学年不存在');
      if(year===currentAcademicYear()) {
        this.access.requireLead(user,org,old?.id??parent);
        if(old && parent!==old.parentId) this.access.requireLead(user,org,parent);
      }
      let cursor=parent;
      const visited=new Set<string>();
      while(cursor) {
        if(cursor===departmentId || visited.has(cursor)) fail(400,'不能将部门移入自身或子部门');
        visited.add(cursor);cursor=snapshot.nodes.find(d=>d.id===cursor)?.parentId??null;
      }
      if(old && old.version!==version(b.expectedVersion)) fail(409,'部门已更新，请刷新');
      const node={id:old?.id??id(),organizationId:org,parentId:parent,name,version:old?old.version+1:1};
      const nodes=old?snapshot.nodes.map(d=>d.id===old.id?node:d):[...snapshot.nodes,node];
      // Keep the stable registry for historical record references. Only the current
      // year's edits update its compatibility projection; historical trees stay isolated.
      if(!old) this.db.prepare('INSERT INTO heritage_departments(id,organizationId,parentId,name,version) VALUES (?,?,?,?,?)').run(node.id,org,parent,name,node.version);
      else if(year===currentAcademicYear()) this.db.prepare('UPDATE heritage_departments SET name=?,parentId=?,version=? WHERE id=?').run(name,parent,node.version,node.id);
      this.access.structures.write(org,year,nodes,snapshot.version);
      return node;
    })();
  }
  /** Placement changes do not rewrite past appointments, records or evaluations. */
  moveMember(user: string, org: string, memberId: string, value: unknown) {
    if(!this.access.memberships(user).some(m=>m.organizationId===org && m.role!=='member')) fail(403,'需要对应负责人权限');
    const b = object(value, ["kind", "departmentId", "expectedDepartmentId", "expectedVersion", "admissionYear"]);
    const kind = choice(b.kind, ["membership", "archive"]);
    if (b.departmentId === undefined || b.expectedDepartmentId === undefined)
      fail(400, "需要目标部门和当前部门，请刷新后重试");
    const target = nullable(b.departmentId);
    const expectedDepartment = nullable(b.expectedDepartmentId);
    this.access.scopeCurrent(org, target);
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
      const cohort=b.admissionYear===undefined?current.admissionYear??null:b.admissionYear===null?null:admissionYear(b.admissionYear);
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
      if (target === current.departmentId) {
        if(cohort!==current.admissionYear) this.db.prepare(`UPDATE ${profile?'heritage_archived_people':'heritage_memberships'} SET admissionYear=?,version=version+1 WHERE id=? AND version=?`).run(cohort,memberId,current.version);
        return { id: memberId, departmentId: target, admissionYear:cohort };
      }
      const stamp = now();
      let resultId = memberId;
      for (const appointment of appointments) {
        this.db.prepare("UPDATE heritage_memberships SET endedAt=?,version=version+1 WHERE id=? AND endedAt IS NULL").run(stamp, appointment.id);
        const newId = id();
        this.db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,displayName,role,startedAt,nameVerified,positionTitle,admissionYear) VALUES (?,?,?,?,?,?,?,?,?,?)")
          .run(newId, appointment.userId, org, target, appointment.displayName, appointment.role, stamp,appointment.nameVerified,appointment.positionTitle,cohort);
        if (membership?.id === appointment.id) resultId = newId;
        // Temporary role switching must also own the replacement row, so restoring
        // the real identity removes every synthetic appointment after repeated moves.
        const temporary = this.db.prepare("SELECT * FROM heritage_test_role_log WHERE refTable='heritage_memberships' AND refId=? AND active=1").get(appointment.id) as any;
        if (temporary) this.db.prepare("INSERT INTO heritage_test_role_log(id,userId,target,refTable,refId,original,active,createdAt) VALUES (?,?,?,'heritage_memberships',?,NULL,1,?)")
          .run(id(), appointment.userId, temporary.target, newId, stamp);
      }
      if (profile) this.db.prepare("UPDATE heritage_archived_people SET departmentId=?,admissionYear=?,version=version+1 WHERE id=?").run(target,cohort,memberId);
      return { id: resultId, departmentId: target, admissionYear:cohort };
    })();
  }
  /** A role change is a new appointment; old records keep their original membership. */
  updateAppointment(user:string,org:string,memberId:string,value:unknown) {
    const b=object(value,['departmentId','expectedDepartmentId','positionTitle','role','expectedVersion','admissionYear']);
    if(b.departmentId===undefined || b.expectedDepartmentId===undefined) fail(400,'需要当前部门和目标部门');
    const dep=nullable(b.departmentId), expectedDep=nullable(b.expectedDepartmentId);
    const role=choice(b.role,['member','department_leader','organization_leader']);
    const positionTitle=text(b.positionTitle,100,true);
    this.access.scopeCurrent(org,dep);
    return this.db.transaction(()=>{
      const old=this.db.prepare('SELECT * FROM heritage_memberships WHERE id=? AND organizationId=? AND endedAt IS NULL').get(memberId,org) as any;
      if(!old) fail(409,'任职已变化，请刷新');
      const cohort=b.admissionYear===undefined?old.admissionYear??null:b.admissionYear===null?null:admissionYear(b.admissionYear);
      if ((role==='organization_leader' && old.role!=='organization_leader') || (role==='department_leader' && old.role==='member'))
        fail(403,'负责人须本人提交申请，再由指导老师或平台管理员审批');
      this.access.requireLead(user,org,old.departmentId);
      this.access.requireLead(user,org,dep);
      if(role==='organization_leader' && !this.access.orgLeader(user,org)) fail(403,'只有组织总负责人可调整总负责人权限');
      if((role==='organization_leader' && dep) || (role==='department_leader' && !dep)) fail(400,'权限角色与部门不匹配');
      if(old.version!==version(b.expectedVersion) || old.departmentId!==expectedDep) fail(409,'任职已变化，请刷新');
      if(this.db.prepare('SELECT 1 FROM heritage_memberships WHERE userId=? AND organizationId=? AND departmentId IS ? AND role=? AND endedAt IS NULL AND id<>?').get(old.userId,org,dep,role,old.id)) fail(409,'已有该部门权限角色，请核对独立任职');
      if(old.departmentId===dep && old.role===role) {
        // 范围不变的岗位名称补正原位生效：任职 id 与历史贡献的归属保持不变。
        if(old.positionTitle===positionTitle && old.admissionYear===cohort) return this.access.present(user,old);
        this.db.prepare('UPDATE heritage_memberships SET positionTitle=?,admissionYear=?,version=version+1 WHERE id=? AND version=? AND endedAt IS NULL')
          .run(positionTitle,cohort,old.id,old.version);
        return this.access.present(user,this.db.prepare('SELECT * FROM heritage_memberships WHERE id=?').get(old.id));
      }
      const stamp=now(),newId=id();
      this.db.prepare('UPDATE heritage_memberships SET endedAt=?,version=version+1 WHERE id=? AND version=? AND endedAt IS NULL').run(stamp,old.id,old.version);
      this.db.prepare('INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,displayName,nameVerified,role,positionTitle,startedAt,admissionYear) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(newId,old.userId,org,dep,old.displayName,old.nameVerified,role,positionTitle,stamp,cohort);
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
  remove(user: string, departmentId: string, expected: number, academicYear?:unknown) {
    const registry=this.access.department(departmentId), org=registry.organizationId;
    const year=this.access.academicYear(academicYear)??currentAcademicYear();
    if(year!==currentAcademicYear() && !this.access.orgLeader(user,org)) fail(403,'编辑往届架构需要组织总负责人权限');
    if(year===currentAcademicYear()) this.access.requireLead(user,org,departmentId);
    return this.db.transaction(()=>{
      const snapshot=this.access.structures.read(org,year);
      const dep=snapshot.nodes.find(d=>d.id===departmentId);
      if(!dep) fail(404,'所选学年不存在此部门');
      if(dep.version!==expected) fail(409,'部门已更新，请刷新');
      const occupied=snapshot.nodes.some(d=>d.parentId===departmentId) ||
        this.db.prepare(`SELECT 1 FROM heritage_memberships WHERE departmentId=? AND julianday(startedAt)<julianday(?) AND (endedAt IS NULL OR julianday(endedAt)>julianday(?)) LIMIT 1`).get(departmentId,`${year+1}-09-01`,`${year}-09-01`) ||
        (this.db.prepare('SELECT * FROM heritage_archived_people WHERE departmentId=?').all(departmentId) as any[]).some(p=>this.access.archiveInYear(p,year===currentAcademicYear()?null:year));
      const pending=year===currentAcademicYear() && this.db.prepare("SELECT 1 FROM heritage_applications WHERE departmentId=? AND status='pending' LIMIT 1").get(departmentId);
      const activities=this.db.prepare("SELECT 1 FROM heritage_activities WHERE departmentId=? AND date>=? AND date<? LIMIT 1").get(departmentId,`${year}-09-01`,`${year+1}-09-01`);
      if(occupied || pending || activities) fail(409,'部门仍有成员、子部门或工作资料，不能删除');
      this.access.structures.write(org,year,snapshot.nodes.filter(d=>d.id!==departmentId),snapshot.version);
      return {deleted:true};
    })();
  }
}
