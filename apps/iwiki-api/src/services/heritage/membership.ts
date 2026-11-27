import { HeritageAccess } from "./access.js";
import {
  admissionYear,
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
  profile(user: string) {
    return this.access.present(user,{
      realName:(this.db.prepare('SELECT realName FROM heritage_profiles WHERE userId=?').get(user) as any)?.realName ?? '',
      admissionYear:(this.db.prepare('SELECT admissionYear FROM heritage_profiles WHERE userId=?').get(user) as any)?.admissionYear ?? null,
      memberships:(this.db.prepare('SELECT * FROM heritage_memberships WHERE userId=? ORDER BY startedAt DESC,id').all(user) as any[]).map(m=>({...m,personKey:this.access.personRef(m.userId)})),
      applications:this.db.prepare('SELECT * FROM heritage_applications WHERE userId=? ORDER BY createdAt DESC,id').all(user),
    });
  }
  updateProfile(user: string,value:unknown) {
    const b=object(value,['realName','admissionYear']); const realName=text(b.realName,50);
    const cohort=b.admissionYear===undefined?(this.db.prepare('SELECT admissionYear FROM heritage_profiles WHERE userId=?').get(user) as any)?.admissionYear??null:b.admissionYear===null?null:admissionYear(b.admissionYear);
    if (['未填写实名','匿名','未填写','请选择','成员'].includes(realName)) fail(400,'请填写真实姓名');
    this.db.prepare('INSERT INTO heritage_profiles(userId,realName,admissionYear) VALUES (?,?,?) ON CONFLICT(userId) DO UPDATE SET realName=excluded.realName,admissionYear=excluded.admissionYear').run(user,realName,cohort);
    return this.profile(user);
  }
  leave(user:string,membershipId:string,value:unknown) {
    object(value,[]);
    const m=this.db.prepare('SELECT * FROM heritage_memberships WHERE id=? AND userId=? AND endedAt IS NULL').get(membershipId,user) as any;
    if (!m) fail(404,'有效任职不存在');
    if (this.db.prepare("SELECT 1 FROM heritage_applications WHERE membershipId=? AND kind='leave' AND status='pending'").get(m.id)) fail(409,'已有待审批退出申请');
    const applicationId=id();
    this.db.prepare("INSERT INTO heritage_applications(id,userId,organizationId,departmentId,role,applicantName,createdAt,kind,membershipId,positionTitle) VALUES (?,?,?,?,?,?,?,'leave',?,?)")
      .run(applicationId,user,m.organizationId,m.departmentId,m.role,this.access.realName(user),now(),m.id,m.positionTitle);
    return this.access.present(user,this.db.prepare('SELECT * FROM heritage_applications WHERE id=?').get(applicationId));
  }
  bootstrap(user: string) {
    return {
      user: this.access.user(user),
      realName:(this.db.prepare('SELECT realName FROM heritage_profiles WHERE userId=?').get(user) as any)?.realName ?? '',
      admissionYear:(this.db.prepare('SELECT admissionYear FROM heritage_profiles WHERE userId=?').get(user) as any)?.admissionYear ?? null,
      pendingApprovalCount: this.pendingApprovalCount(user).count,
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
      departments: this.access.currentDepartments(),
      memberships: this.access.memberships(user).map(m=>({...m,personKey:this.access.personRef(m.userId)})),
      linkedProfiles: this.db.prepare('SELECT id,name,organizationId,departmentId,contextLabel,roleTitle,termLabel,admissionYear,linkedUserId,version FROM heritage_archived_people WHERE linkedUserId=? ORDER BY name,id').all(user) as any[],
      applications: this.db
        .prepare(
          "SELECT * FROM heritage_applications WHERE userId=? ORDER BY createdAt DESC LIMIT 100",
        )
        .all(user),
    };
  }
  organization(user: string, org: string, query:Record<string,unknown> = {}) {
    object(query,['academicYear']);
    const year=this.access.academicYear(query.academicYear);
    const organization = this.access.organization(org);
    if (
      !this.access.teacher(user) &&
      !this.access.member(user, org) &&
      !this.access.isAdmin(user)
    )
      fail(403, "加入组织后可查看组织成员");
    const structure=this.access.structures.read(org,year??undefined);
    const departmentMap=new Map(structure.nodes.map(d=>[d.id,d]));
    const memberships = this.db
      .prepare(
        `SELECT m.*,COALESCE(NULLIF(m.displayName,''),u.name) AS name FROM heritage_memberships m JOIN users u ON u.id=m.userId WHERE organizationId=? AND (? IS NULL AND endedAt IS NULL OR ? IS NOT NULL AND julianday(startedAt)<julianday(?) AND (endedAt IS NULL OR julianday(endedAt)>julianday(?))) ORDER BY startedAt DESC,m.id LIMIT 1000`,
      )
      .all(org,year,year,`${year!+1}-09-01`,`${year}-09-01`) as any[];
    const profiles = (this.db.prepare('SELECT * FROM heritage_archived_people WHERE organizationId=?').all(org) as any[])
      .filter(p => this.access.archiveInYear(p,year));
    const people = new Set(memberships.map(m=>`account:${m.userId}`));
    for (const p of profiles) people.add(p.linkedUserId ? `account:${p.linkedUserId}` : `archive:${p.id}`);
    const rosterCount = people.size;
    return {
      rosterCount,
      academicYear:year,
      organization,
      structureAcademicYear:structure.academicYear,
      structureCanManage:this.access.orgLeader(user,org) || (structure.academicYear===new Date().getFullYear()-(new Date().getMonth()<8?1:0) && this.access.memberships(user).some(m=>m.organizationId===org && m.role==='department_leader')),
      structureYears:this.access.structures.years(org),
      departments:structure.nodes,
      members: memberships.map((m) => this.access.present(user,({
        ...m,
        personKey:this.access.personRef(m.userId),
        name:this.access.realName(m.userId),
        roleLabel:m.role==='department_leader' && m.departmentId && departmentMap.get(m.departmentId)?.parentId ? '子部门负责人' : m.role==='department_leader'?'部门负责人':m.role==='organization_leader'?'总负责人':'成员',
        canManage:!m.endedAt && this.access.leads(user,org,m.departmentId),
        canDelete:!m.endedAt && this.access.leads(user,org,m.departmentId),
        canViewTimeline: this.access.canHistory(
          user,
          m.userId,
          org,
          m.departmentId,
        ),
      }))),
    };
  }
  users(user: string, query: Record<string, unknown>) {
    if (!this.access.isAdmin(user)) fail(403, "需要平台管理员权限");
    const { limit, offset } = page(query, ["q"]);
    const q = text(query.q, 100);
    return (this.db
      .prepare(
        "SELECT u.id FROM users u LEFT JOIN heritage_profiles p ON p.userId=u.id LEFT JOIN heritage_person_refs r ON r.userId=u.id WHERE instr(COALESCE(p.realName,''),?)>0 OR instr(COALESCE(r.reference,''),?)>0 ORDER BY p.realName,u.id LIMIT ? OFFSET ?",
      )
      .all(q, q, limit, offset) as any[]).map(u=>({id:this.access.personRef(u.id),name:this.access.realName(u.id)}));
  }
  grant(user: string, value: unknown) {
    if (!this.access.isAdmin(user)) fail(403, "需要平台管理员权限");
    const b = object(value, ["userId", "role", "organizationId", "enabled"]);
    const reference=text(b.userId);
    const userId = this.access.resolvePerson(user,reference);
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
    if (enabled) fail(403,'负责人须本人提交申请，再由平台管理员审批');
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
      "realName",
      "admissionYear",
      "positionTitle",
    ]);
    const cohort = admissionYear(b.admissionYear);
    const org = text(b.organizationId),
      dep = nullable(b.departmentId);
    const role = choice(b.role, [
      "member",
      "department_leader",
      "organization_leader",
    ]);
    this.access.scopeCurrent(org, dep);
    if (org==='student-union' && dep && (dep==='union-presidium' || this.access.department(dep).name==='主席团'))
      fail(400,'主席团属于组织负责人，请选择组织负责人职务');
    const positionTitle=text(b.positionTitle??'',100,true);
    if (org==='classes') {
      this.requireClass(dep);
      if (role==='organization_leader' || (role==='department_leader' && !['班长','团支书','副班长','学习委员','组织委员','文娱委员','体育委员','生活委员'].includes(positionTitle)) || (role==='member' && positionTitle))
        fail(400,'请选择有效的班级职务');
    }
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
    const saved=(this.db.prepare('SELECT realName FROM heritage_profiles WHERE userId=?').get(user) as any)?.realName;
    const applicantName=text(b.realName ?? b.applicantName ?? saved,50);
    if (['未填写实名','匿名','未填写','请选择','成员'].includes(applicantName)) fail(400,'请填写真实姓名');
    this.updateProfile(user,{realName:applicantName,admissionYear:cohort});
    const applicationId = id();
    try {
      this.db
        .prepare(
          "INSERT INTO heritage_applications(id,userId,organizationId,departmentId,role,createdAt,applicantName,admissionYear,positionTitle) VALUES (?,?,?,?,?,?,?,?,?)",
        )
        .run(applicationId, user, org, dep, role, now(), applicantName, cohort, positionTitle);
    } catch (e: any) {
      if (e.code?.startsWith("SQLITE_CONSTRAINT_UNIQUE"))
        fail(409, "已有待审批申请");
      throw e;
    }
    return this.access.present(user,this.db.prepare("SELECT * FROM heritage_applications WHERE id=?").get(applicationId));
  }
  canApprove(user: string, a: any) {
    if (a.role === 'organization_leader' || a.role === 'department_leader') {
      const testAccount=!!this.db.prepare('SELECT 1 FROM heritage_test_accounts WHERE userId=?').get(user);
      const state=testAccount?this.db.prepare('SELECT target FROM heritage_test_role_state WHERE userId=?').get(user) as {target:string}|undefined:undefined;
      // An admin testing a member/leader identity must not retain the admin review bypass.
      const admin=this.access.isAdmin(user) && (!state || state.target==='clear' || state.target==='teacher');
      const organizationLeader=a.role==='department_leader' && this.access.orgLeader(user,a.organizationId);
      if (!this.access.teacher(user) && !admin && !organizationLeader) return false;
      if (user !== a.userId) return true;
      // A whitelisted single-account tester may submit as a member, then review as a teacher.
      return testAccount && state?.target==='teacher' && this.access.teacher(user);
    }
    if (user === a.userId) {
      if(!this.db.prepare('SELECT 1 FROM heritage_test_accounts WHERE userId=?').get(user)) return false;
      const state=this.db.prepare('SELECT target FROM heritage_test_role_state WHERE userId=?').get(user) as any;
      if(!state || state.target==='clear') return false;
      if(a.role==='organization_leader' || !this.access.leads(user,a.organizationId,a.departmentId)) return false;
      if(state.target===`leader:${a.organizationId}`) return true;
      if(state.target.startsWith('department:') && a.departmentId) {
        const dep=state.target.slice(11);
        return this.access.descendant(a.organizationId,dep,a.departmentId);
      }
      return false;
    }
    return this.access.leads(user,a.organizationId,a.departmentId);
  }
  private requireClass(departmentId:string|null) {
    const nodes=this.access.structures.read('classes').nodes;
    const classroom=nodes.find(d=>d.id===departmentId);
    const grade=nodes.find(d=>d.id===classroom?.parentId);
    if (!classroom || !grade || grade.parentId || nodes.some(d=>d.parentId===classroom.id))
      fail(400,'请选择班级所属年级下的有效班级');
  }
  private pendingApplications(user: string, org: string | null = null) {
    return (this.db.prepare("SELECT a.*,COALESCE(NULLIF(a.applicantName,''),u.name) AS name FROM heritage_applications a JOIN users u ON a.userId=u.id WHERE a.status='pending' AND (? IS NULL OR a.organizationId=?) ORDER BY a.createdAt,a.id").all(org,org) as any[])
      .filter(a=>this.canApprove(user,a));
  }
  pendingApprovalCount(user: string) {
    return { count: this.pendingApplications(user).length };
  }
  applications(user: string, query: Record<string, unknown>) {
    const { limit, offset } = page(query, ["organizationId"]);
    const org = query.organizationId === undefined ? null : text(query.organizationId);
    return this.pendingApplications(user,org).slice(offset,offset+limit).map(a=>this.access.present(user,a));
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
      if (decision === 'approved' && a.kind === 'leave') {
        const changed=this.db.prepare('UPDATE heritage_memberships SET endedAt=?,version=version+1 WHERE id=? AND userId=? AND organizationId=? AND departmentId IS ? AND endedAt IS NULL')
          .run(now(),a.membershipId,a.userId,a.organizationId,a.departmentId);
        if(!changed.changes) fail(409,'任职已变化，请刷新');
      } else if (decision === "approved") {
        // 旧申请的年级允许留空，继续审批；新申请仍在 apply() 强制填写。
        if (a.admissionYear !== null && (!Number.isInteger(a.admissionYear) || a.admissionYear < 1900 || a.admissionYear > 2200))
          fail(409, "申请的入学年级无效，请刷新后重试");
        this.access.scopeCurrent(a.organizationId,a.departmentId);
        if (a.organizationId==='classes') this.requireClass(a.departmentId);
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
        // 姓名可信以档案为准：新申请在 apply() 时已同步档案实名，旧数据的 applicantName
        // 来源无法追溯，仅当其与本人档案实名一致时才标记为可信，避免旧昵称升格成可信姓名。
        const verified =
          a.applicantName ===
          (this.db
            .prepare('SELECT realName FROM heritage_profiles WHERE userId=?')
            .get(a.userId) as any)?.realName
            ? 1
            : 0;
        this.db
          .prepare(
            "INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt,displayName,nameVerified,admissionYear,positionTitle) VALUES (?,?,?,?,?,?,?,?,?,?)",
          )
          .run(
            id(),
            a.userId,
            a.organizationId,
            a.departmentId,
            a.role,
            now(),
            a.applicantName,
            verified,
            a.admissionYear,
            a.positionTitle,
          );
      }
      this.db
        .prepare(
          "UPDATE heritage_applications SET status=?,decidedBy=?,version=version+1 WHERE id=?",
        )
        .run(decision, user, applicationId);
      return this.access.present(user,this.db.prepare("SELECT * FROM heritage_applications WHERE id=?").get(applicationId));
    })();
  }
}
