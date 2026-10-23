import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { fail } from "./contracts.js";
import { HeritageYearStructures, currentAcademicYear } from "./year-structures.js";
import { sourceChronology } from "./chronology.js";
export class HeritageAccess {
  readonly structures:HeritageYearStructures;
  constructor(
    public db: Database.Database,
    public isAdmin: (id: string) => boolean = () => false,
  ) { this.structures=new HeritageYearStructures(db); }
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
    const memberships = this.db
      .prepare(
        "SELECT * FROM heritage_memberships WHERE userId=? AND endedAt IS NULL ORDER BY startedAt,id",
      )
      .all(userId) as any[];
    const state=this.db.prepare('SELECT target FROM heritage_test_role_state WHERE userId=?').get(userId) as any;
    if(!state || state.target==='clear') return memberships;
    if(state.target==='teacher') return [];
    const [role,target]=state.target.split(':');
    return memberships.filter(m=>role==='department'?m.role==='department_leader' && m.departmentId===target : m.organizationId===target && m.departmentId===null && m.role===(role==='leader'?'organization_leader':'member'));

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
  currentDepartments() {
    return (this.db.prepare('SELECT id FROM heritage_organizations ORDER BY name,id').all() as any[])
      .flatMap(o=>this.structures.read(o.id).nodes);
  }
  scopeCurrent(org:string,departmentId:string|null) {
    this.scope(org,departmentId);
    if(departmentId && !this.structures.read(org).nodes.some(d=>d.id===departmentId)) fail(400,'请选择当前学年的有效部门');
  }
  descendant(org: string, ancestor: string, department: string | null, year=currentAcademicYear()) {
    const nodes=new Map(this.structures.read(org,year).nodes.map(d=>[d.id,d]));
    const visited = new Set<string>();
    while (department && !visited.has(department)) {
      visited.add(department);
      const d=nodes.get(department);
      if (!d) return false;
      if (department === ancestor) return true;
      department = d.parentId;
    }
    return false;
  }
  leads(user: string, org: string, dep: string | null) {
    return this.memberships(user).some(m => m.organizationId===org &&
      (m.role==='organization_leader' || (m.role==='department_leader' && this.descendant(org,m.departmentId,dep))));
  }
  realName(user: string) {
    // 姓名来源必须可信：本人档案实名，或审批时确认过的任职姓名；旧数据里的昵称副本一律视为未核实。
    return (this.db.prepare('SELECT realName FROM heritage_profiles WHERE userId=?').get(user) as any)?.realName ||
      (this.db.prepare("SELECT displayName FROM heritage_memberships WHERE userId=? AND nameVerified=1 AND displayName<>'' ORDER BY startedAt DESC LIMIT 1").get(user) as any)?.displayName || '未填写实名';
  }
  personRef(user: string) {
    const found = this.db.prepare('SELECT reference FROM heritage_person_refs WHERE userId=?').get(user) as any;
    if (found) return found.reference as string;
    const reference = 'person_' + randomUUID();
    this.db.prepare('INSERT INTO heritage_person_refs(userId,reference) VALUES (?,?)').run(user,reference);
    return reference;
  }
  resolvePerson(actor: string, reference: string) {
    if (reference === actor) return actor;
    const row = this.db.prepare('SELECT userId FROM heritage_person_refs WHERE reference=?').get(reference) as any;
    if (!row) fail(404,'人物引用不存在');
    return row.userId as string;
  }
  /** Central defense for JSON and stored report snapshots, including legacy data. */
  present(actor: string, value: any): any {
    if (Array.isArray(value)) return value.map(v=>this.present(actor,v));
    if (!value || typeof value!=='object' || Buffer.isBuffer(value)) return value;
    const out: any = {};
    const identity = ['userId','teacherId','createdBy','decidedBy','importedBy','editorId','grantedBy'];
    for (const [key,item] of Object.entries(value)) {
      if (['linkedUserId','linkedUserName','avatar','avatarUrl','oauth_id'].includes(key)) continue;
      if (identity.includes(key) && typeof item==='string' && this.db.prepare('SELECT 1 FROM users WHERE id=?').get(item)) out[key]=item===actor?actor:this.personRef(item);
      else out[key]=this.present(actor,item);
    }
    // 姓名字段统一改写为可信实名：任何人的集市昵称（现用名或历史副本）都不出现在第三方响应里。
    for (const [name,source] of [['name','userId'],['memberName','userId'],['authorName','userId'],['applicantName','userId'],['displayName','userId'],['teacherName','teacherId'],['editorName','editorId']]) {
      if (name in value && typeof value[source]==='string' && this.db.prepare('SELECT 1 FROM users WHERE id=?').get(value[source])) out[name]=name==='name' && value.nameVerified && value.displayName ? value.displayName : this.realName(value[source]);
    }
    return out;
  }
  academicYear(value: unknown): number | null {
    if (value === undefined) return null;
    if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d{4}$/.test(String(value))) fail(400,'学年无效');
    const year = Number(value);
    if (year < 1900 || year > 2200) fail(400,'学年无效');
    return year;
  }
  archiveYears(person: any): number[] {
    const label = `${person.termLabel ?? ''} ${person.contextLabel ?? ''}`;
    const years = new Set<number>();
    const ranges = [...label.matchAll(/(19\d{2}|20\d{2}|21\d{2})\s*[—–~至－-]\s*(19\d{2}|20\d{2}|21\d{2})\s*(?:学年|学年度)?/g)];
    for (const range of ranges) {
      const start = Number(range[1]), end = Number(range[2]);
      if (end > start && end-start <= 10) for(let year=start;year<end;year++) years.add(year);
    }
    if (!ranges.length) {
      for (const match of label.matchAll(/(19\d{2}|20\d{2}|21\d{2})\s*(?:年)?\s*(春|秋|上半年|下半年|学年)/g)) {
        years.add(Number(match[1]) - (match[2] === '春' || match[2] === '上半年' ? 1 : 0));
      }
    }
    const fromLabel=(label:string) => {
      const time=sourceChronology({termLabel:label});
      if(time.sourceAcademicYear!==null) years.add(time.sourceAcademicYear);
      // A calendar year intersects both adjacent academic years; no month is invented.
      else if(time.sourceCalendarYear!==null) {years.add(time.sourceCalendarYear-1);years.add(time.sourceCalendarYear);}
    };
    // An explicit appointment term is stronger evidence than a work date outside it.
    if(!years.size && person.termLabel) fromLabel(person.termLabel);
    if(!years.size) for(const row of this.db.prepare('SELECT date,dateLabel FROM heritage_archived_entries WHERE personId=?').all(person.id) as any[]) {
      const time=sourceChronology({entries:[row]});
      if(time.sourceAcademicYear!==null) years.add(time.sourceAcademicYear);
      else if(time.sourceCalendarYear!==null) {years.add(time.sourceCalendarYear-1);years.add(time.sourceCalendarYear);}
    }
    return [...years].sort((a,b)=>b-a);
  }
  archiveInYear(person: any, year: number | null) {
    const years = this.archiveYears(person);
    if (year !== null) return years.includes(year);
    const today = new Date();
    const current = today.getFullYear() - (today.getMonth() < 8 ? 1 : 0);
    return years.length ? years.includes(current) && !person.endedAt : !person.endedAt;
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
    return (this.db.prepare('SELECT * FROM heritage_memberships WHERE userId=?').all(target) as any[]).some(
      (m) =>
        m.organizationId === org &&
        (!dep || this.descendant(org,dep,m.departmentId)) &&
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
          (!row.departmentId || m.departmentId === row.departmentId || this.leads(user,row.organizationId,row.departmentId)),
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
  activeRecordMembership(user: string, row: any) {
    return row.userId === user && this.memberships(user).some(m => m.id === row.membershipId);
  }
  canEdit(user: string, row: any) {
    if (row.userId === user) return this.activeRecordMembership(user,row);
    return row.visibility !== 'private' && this.leads(user,row.organizationId,row.departmentId);
  }
  owner(user: string, id: string) {
    const r = this.record(user, id);
    if (r.userId !== user) fail(403, "只能修改自己的工作记录");
    if (!this.activeRecordMembership(user,r)) fail(403,'该任职已结束，只能回看历史贡献');
    return r;
  }
}
