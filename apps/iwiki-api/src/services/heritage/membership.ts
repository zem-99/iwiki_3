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
  profile(user: string) {
    return this.access.present(user,{
      realName:(this.db.prepare('SELECT realName FROM heritage_profiles WHERE userId=?').get(user) as any)?.realName ?? '',
      memberships:this.db.prepare('SELECT * FROM heritage_memberships WHERE userId=? ORDER BY startedAt DESC,id').all(user),
      applications:this.db.prepare('SELECT * FROM heritage_applications WHERE userId=? ORDER BY createdAt DESC,id').all(user),
    });
  }
  updateProfile(user: string,value:unknown) {
    const b=object(value,['realName']); const realName=text(b.realName,50);
    if (['未填写实名','匿名','未填写','请选择','成员'].includes(realName)) fail(400,'请填写真实姓名');
    this.db.prepare('INSERT INTO heritage_profiles VALUES (?,?) ON CONFLICT(userId) DO UPDATE SET realName=excluded.realName').run(user,realName);
    return this.profile(user);
  }
  leave(user:string,membershipId:string,value:unknown) {
    object(value,[]);
    const m=this.db.prepare('SELECT * FROM heritage_memberships WHERE id=? AND userId=? AND endedAt IS NULL').get(membershipId,user) as any;
    if (!m) fail(404,'有效任职不存在');
    if (this.db.prepare("SELECT 1 FROM heritage_applications WHERE membershipId=? AND kind='leave' AND status='pending'").get(m.id)) fail(409,'已有待审批退出申请');
    const applicationId=id();
    this.db.prepare("INSERT INTO heritage_applications(id,userId,organizationId,departmentId,role,applicantName,createdAt,kind,membershipId) VALUES (?,?,?,?,?,?,?,'leave',?)")
      .run(applicationId,user,m.organizationId,m.departmentId,m.role,this.access.realName(user),now(),m.id);
    return this.access.present(user,this.db.prepare('SELECT * FROM heritage_applications WHERE id=?').get(applicationId));
  }
  bootstrap(user: string) {
    return {
      user: this.access.user(user),
      realName:(this.db.prepare('SELECT realName FROM heritage_profiles WHERE userId=?').get(user) as any)?.realName ?? '',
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
  organization(user: string, org: string, query:Record<string,unknown> = {}) {
    object(query,['academicYear']);
    const year=query.academicYear===undefined?null:Number(query.academicYear);
    if(year!==null && (!Number.isInteger(year) || year<1900 || year>2200)) fail(400,'学年无效');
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
        `SELECT m.*,COALESCE(NULLIF(m.displayName,''),u.name) AS name FROM heritage_memberships m JOIN users u ON u.id=m.userId WHERE organizationId=? AND (? IS NULL AND endedAt IS NULL OR ? IS NOT NULL AND julianday(startedAt)<julianday(?) AND (endedAt IS NULL OR julianday(endedAt)>julianday(?))) ORDER BY startedAt DESC,m.id LIMIT 1000`,
      )
      .all(org,year,year,`${year!+1}-09-01`,`${year}-09-01`) as any[];
    const profiles = this.db.prepare('SELECT linkedUserId,departmentId FROM heritage_archived_people WHERE organizationId=? AND endedAt IS NULL').all(org) as any[];
    // 学年快照只统计当期实际任职：档案关联没有日期证据，只保留在当前视图；当前视图里档案与任职按同一个人合并计数。
    let rosterCount: number;
    if (year === null) {
      const pairedMemberships = new Set<string>();
      const pairedProfiles = new Set<string>();
      for (const p of profiles)
        for (const m of memberships)
          if (p.linkedUserId === m.userId && p.departmentId === m.departmentId) {
            pairedMemberships.add(m.id);
            pairedProfiles.add(`${p.linkedUserId}|${p.departmentId ?? ''}`);
          }
      rosterCount = memberships.filter(m => !pairedMemberships.has(m.id)).length
        + profiles.filter(p => !pairedProfiles.has(`${p.linkedUserId}|${p.departmentId ?? ''}`)).length;
    } else rosterCount = memberships.length;
    return {
      rosterCount,
      academicYear:year,
      organization,
      departments: this.db
        .prepare(
          "SELECT * FROM heritage_departments WHERE organizationId=? ORDER BY name",
        )
        .all(org),
      members: memberships.map((m) => this.access.present(user,({
        ...m,
        name:this.access.realName(m.userId),
        roleLabel:m.role==='department_leader' && m.departmentId && this.access.department(m.departmentId).parentId ? '子部门负责人' : m.role==='department_leader'?'部门负责人':m.role==='organization_leader'?'总负责人':'成员',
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
      "realName",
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
    const saved=(this.db.prepare('SELECT realName FROM heritage_profiles WHERE userId=?').get(user) as any)?.realName;
    const applicantName=text(b.realName ?? b.applicantName ?? saved,50);
    if (['未填写实名','匿名','未填写','请选择','成员'].includes(applicantName)) fail(400,'请填写真实姓名');
    this.updateProfile(user,{realName:applicantName});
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
    return this.access.present(user,this.db.prepare("SELECT * FROM heritage_applications WHERE id=?").get(applicationId));
  }
  canApprove(user: string, a: any) {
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
    if (a.role === 'organization_leader') return this.access.isAdmin(user);
    return this.access.leads(user,a.organizationId,a.departmentId);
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
      .slice(offset, offset + limit).map(a=>this.access.present(user,a));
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
            "INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt,displayName,nameVerified) VALUES (?,?,?,?,?,?,?,?)",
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
