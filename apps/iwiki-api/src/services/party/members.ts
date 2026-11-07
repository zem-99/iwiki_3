import type { PartyAccess } from "./access.js";
import {
  choice,
  date,
  fail,
  id,
  now,
  nullable,
  object,
  POLITICAL_STATUSES,
  text,
  version,
} from "./contracts.js";
import type { PartyMessages } from "./messages.js";

/** 年级形如“2023级”：可解析出年级则推算毕业（+4 年），否则视为在校。 */
export function gradeGraduated(grade: string): boolean {
  const m = /^(\d{4})级$/.exec(grade.trim());
  if (!m) return false;
  const graduateYear = Number(m[1]) + 4;
  const nowYear = new Date().getFullYear();
  // 11 月起视为新学年：当年夏天已毕业的年级显示为折叠的历史班级。
  const academicYear = new Date().getMonth() >= 7 ? nowYear : nowYear - 1;
  return graduateYear <= academicYear;
}

export class PartyMembers {
  constructor(
    private access: PartyAccess,
    private messages: PartyMessages,
  ) {}
  get db() {
    return this.access.db;
  }

  /** 班级列表（仅班级骨架，全员可见，用于申请页与图谱结构）。 */
  classes(user: string) {
    this.access.user(user);
    const classes = this.db
      .prepare(
        `SELECT c.*,m.userId AS secretaryUserId,COALESCE(NULLIF(p.realName,''),'未填写实名') AS secretaryName,
          (SELECT count(*) FROM party_members pm WHERE pm.classId=c.id AND pm.endedAt IS NULL) AS memberCount
         FROM party_classes c
         LEFT JOIN party_members m ON m.classId=c.id AND m.memberType='secretary' AND m.endedAt IS NULL
         LEFT JOIN party_profiles p ON p.userId=m.userId
         ORDER BY c.grade,c.sortOrder,c.name`,
      )
      .all() as any[];
    return classes.map((c) => ({
      id: c.id,
      grade: c.grade,
      name: c.name,
      secretary: c.secretaryUserId
        ? { userId: c.secretaryUserId, name: c.secretaryName }
        : null,
      memberCount: c.memberCount,
      graduated: gradeGraduated(c.grade),
      version: c.version,
    }));
  }

  createClass(user: string, value: unknown) {
    this.access.requireTeacher(user);
    const b = object(value, ["grade", "name"]);
    const grade = text(b.grade, 20);
    const name = text(b.name, 50);
    const ts = now();
    try {
      this.db
        .prepare(
          "INSERT INTO party_classes(id,grade,name,createdAt,updatedAt) VALUES (?,?,?,?,?)",
        )
        .run(id(), grade, name, ts, ts);
    } catch (e: any) {
      if (e.code?.startsWith("SQLITE_CONSTRAINT_UNIQUE"))
        fail(409, "同年级下已有同名班级");
      throw e;
    }
    return this.db
      .prepare("SELECT * FROM party_classes WHERE grade=? AND name=?")
      .get(grade, name);
  }

  updateClass(user: string, classId: string, value: unknown) {
    this.access.requireTeacher(user);
    const c = this.access.class(classId);
    const b = object(value, ["grade", "name", "expectedVersion"]);
    const grade = text(b.grade, 20);
    const name = text(b.name, 50);
    const expected = version(b.expectedVersion);
    if (c.version !== expected) fail(409, "班级信息已变化，请刷新后重试");
    try {
      this.db
        .prepare(
          "UPDATE party_classes SET grade=?,name=?,version=version+1,updatedAt=? WHERE id=?",
        )
        .run(grade, name, now(), classId);
    } catch (e: any) {
      if (e.code?.startsWith("SQLITE_CONSTRAINT_UNIQUE"))
        fail(409, "同年级下已有同名班级");
      throw e;
    }
    return this.access.class(classId);
  }

  /**
   * 组织图谱。团支书与老师可见全部成员（按政治面貌分组由前端处理）；
   * 普通成员仅见本班结构与自己（PRD：除自己内容外不可见他人内容）。
   */
  organization(user: string) {
    this.access.user(user);
    const role = this.access.role(user);
    if (role === "guest") fail(403, "加入行政班后可查看党团组织");
    const canSeeAllMembers = role === "teacher" || role === "secretary";
    const own = this.access.membership(user);
    const classes = this.classes(user);
    const byGrade = new Map<string, any[]>();
    for (const c of classes) {
      const visibleClass = canSeeAllMembers || (own && own.classId === c.id);
      if (!visibleClass) continue;
      const members = visibleClass
        ? (
            this.db
              .prepare(
                `SELECT m.id,m.userId,m.memberType,m.politicalStatus,m.verdict,m.version,COALESCE(NULLIF(m.studentNo,''),'') AS studentNo,COALESCE(NULLIF(p.realName,''),'未填写实名') AS name
                 FROM party_members m LEFT JOIN party_profiles p ON p.userId=m.userId
                 WHERE m.classId=? AND m.endedAt IS NULL ORDER BY p.realName,m.id`,
              )
              .all(c.id) as any[]
          ).map((m) => ({
            memberId: m.id,
            userId: m.userId,
            name: m.name,
            memberType: m.memberType,
            politicalStatus: m.politicalStatus,
            verdict: m.verdict,
            studentNo: m.studentNo,
            version: m.version,
            isSelf: m.userId === user,
          }))
        : [];
      const filtered = canSeeAllMembers ? members : members.filter((m) => m.isSelf);
      const grade = c.grade;
      if (!byGrade.has(grade)) byGrade.set(grade, []);
      byGrade.get(grade)!.push({ ...c, members: filtered });
    }
    const grades = [...byGrade.entries()]
      .map(([grade, classList]) => ({ grade, graduated: gradeGraduated(grade), classes: classList }))
      .sort((a, b) => a.grade.localeCompare(b.grade));
    return {
      role,
      canSeeAllMembers,
      myMembership: own
        ? { classId: own.classId, memberType: own.memberType, politicalStatus: own.politicalStatus }
        : null,
      grades,
    };
  }

  /** 成员档案（时间线入口页头部）。可见性同时间线：本人、老师、团支书。 */
  profile(user: string, targetUserId: string) {
    this.access.requireViewTimeline(user, targetUserId);
    const person = this.access.targetUser(targetUserId);
    const membership = this.access.membership(targetUserId);
    if (!membership) fail(404, "该用户尚未加入行政班");
    const klass = this.access.class(membership.classId);
    const secretary = this.db
      .prepare(
        `SELECT m.userId,COALESCE(NULLIF(p.realName,''),'未填写实名') AS name FROM party_members m LEFT JOIN party_profiles p ON p.userId=m.userId
         WHERE m.classId=? AND m.memberType='secretary' AND m.endedAt IS NULL`,
      )
      .get(membership.classId) as any;
    return {
      userId: targetUserId,
      name: person.name,
      memberId: membership.id,
      class: { id: klass.id, grade: klass.grade, name: klass.name },
      secretary: secretary ? { userId: secretary.userId, name: secretary.name } : null,
      memberType: membership.memberType,
      politicalStatus: membership.politicalStatus,
      studentNo: membership.studentNo,
      birthDate: membership.birthDate,
      verdict: membership.verdict,
      startedAt: membership.startedAt,
      version: membership.version,
    };
  }

  /**
   * 更新成员资料。老师、管理员可改全部字段；团支书仅可移除本班成员。
   * 非本人操作一律留痕并通知成员本人。
   */
  updateMember(user: string, targetUserId: string, value: unknown) {
    const membership = this.access.membership(targetUserId);
    if (!membership) fail(404, "该用户尚未加入行政班");
    const isTeacher = this.access.teacher(user);
    const canRemove = this.access.canRemoveMember(user, targetUserId);
    // 成员资料（含政治面貌）由团支书/老师维护；普通成员的“自己的内容”指时间线记录，
    // 政治面貌应随时间节点审核自动推进，不开放自助修改。
    if (!isTeacher && !canRemove) fail(403, "无权管理该成员");
    const b = object(value, [
      "politicalStatus",
      "studentNo",
      "birthDate",
      "verdict",
      "ended",
      "expectedVersion",
    ]);
    if (!isTeacher && Object.keys(b).some(key => key !== "ended" && key !== "expectedVersion"))
      fail(403, "团支书仅可移除本班成员，成员资料由指导老师或管理员维护");
    const expected = version(b.expectedVersion);
    if (membership.version !== expected) fail(409, "成员资料已变化，请刷新后重试");
    const updates: string[] = [];
    const args: any[] = [];
    if (b.politicalStatus !== undefined) {
      const status = choice(b.politicalStatus, POLITICAL_STATUSES);
      updates.push("politicalStatus=?");
      args.push(status);
    }
    if (b.studentNo !== undefined) {
      if (!isTeacher) fail(403, "学号仅指导老师可维护");
      updates.push("studentNo=?");
      args.push(text(b.studentNo, 50, true));
    }
    if (b.birthDate !== undefined) {
      if (!isTeacher) fail(403, "出生年月仅指导老师可维护");
      updates.push("birthDate=?");
      args.push(text(b.birthDate, 20, true));
    }
    if (b.verdict !== undefined) {
      if (!isTeacher) fail(403, "只有指导老师可以评价培养情况");
      if (b.verdict === null || b.verdict === "") {
        updates.push("verdict=NULL,verdictBy=NULL,verdictAt=NULL");
      } else {
        updates.push("verdict=?,verdictBy=?,verdictAt=?");
        args.push(choice(b.verdict, ["符合", "不符合"]), user, now());
      }
    }
    if (b.ended !== undefined) {
      // 移出班级：老师可移出任何人；团支书限本班普通成员（不能移出自己或另一位团支书）
      // 2026-11 正式站紧急反馈：团支书此前完全没有移出成员的能力。
      if (!isTeacher) {
        if (!canRemove) fail(403, "移除成员需要指导老师或本班团支书权限");
        if (membership.memberType === "secretary" || membership.userId === user)
          fail(403, "团支书不能移出团支书或自己");
      }
      if (b.ended === true) {
        updates.push("endedAt=?");
        args.push(now());
      } else if (b.ended !== false) {
        fail(400, "ended 取值无效");
      }
    }
    if (!updates.length) fail(400, "没有需要更新的字段");
    this.db
      .prepare(
        `UPDATE party_members SET ${updates.join(",")},version=version+1,updatedAt=? WHERE id=?`,
      )
      .run(...args, now(), membership.id);
    if (user !== targetUserId) {
      const changed = [
        b.politicalStatus !== undefined && "政治面貌",
        b.studentNo !== undefined && "学号",
        b.birthDate !== undefined && "出生年月",
        b.verdict !== undefined && "培养评价",
        b.ended === true && "移出班级",
      ].filter(Boolean) as string[];
      this.messages.send(
        targetUserId,
        "record.edited",
        `你的成员资料被更新（${changed.join("、")}）`,
        "如有疑问请联系团支书或指导老师。",
        { type: "member", id: targetUserId },
      );
      this.access.audit(user, "member.update", "member", membership.id, {
        fields: changed,
        before: { politicalStatus: membership.politicalStatus, verdict: membership.verdict },
      });
    }
    return this.access.memberRow(membership.id);
  }

  /** 提交加入申请：行政班 + 成员类型（团支书/普通成员）+ 当前政治面貌 + 姓名/学号/出生日期。 */
  apply(user: string, value: unknown) {
    const b = object(value, [
      "classId",
      "memberType",
      "politicalStatus",
      "note",
      "realName",
      "studentNo",
      "birthDate",
    ]);
    const klass = this.access.class(text(b.classId));
    const memberType = choice(b.memberType, ["secretary", "member"]);
    const politicalStatus = choice(b.politicalStatus, POLITICAL_STATUSES);
    const note = nullable(b.note, 300) ?? "";
    const realName = this.access.realName(user);
    this.access.requireRealName(user);
    if (b.realName !== undefined && text(b.realName, 40) !== realName)
      fail(400, "申请姓名须与本人实名一致，请先更新实名资料");
    const studentNo = text(b.studentNo, 20);
    const birthDate = date(b.birthDate);
    if (this.access.membership(user)) fail(409, "你已在任，无需重复申请");
    const applicationId = id();
    try {
      this.db
        .prepare(
          "INSERT INTO party_applications(id,userId,classId,memberType,politicalStatus,note,realName,studentNo,birthDate,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          applicationId,
          user,
          klass.id,
          memberType,
          politicalStatus,
          note,
          realName,
          studentNo,
          birthDate,
          now(),
        );
    } catch (e: any) {
      if (e.code?.startsWith("SQLITE_CONSTRAINT_UNIQUE"))
        fail(409, "已有待审批的申请，请耐心等待");
      throw e;
    }
    if (memberType === "member") {
      const secretary = this.db.prepare("SELECT userId FROM party_members WHERE classId=? AND memberType='secretary' AND endedAt IS NULL").get(klass.id) as any;
      if (secretary) this.messages.send(secretary.userId, "application.pending", `${realName}申请加入${klass.grade}${klass.name}`, "请到审批中心处理本班入班申请。", { type: "application", id: applicationId });
    }
    this.messages.sendToTeachers(
      "application.pending",
      `新的${memberType === "secretary" ? "团支书" : "成员"}申请：${klass.grade}${klass.name}`,
      "请到党务板块审批。",
      { type: "application", id: applicationId },
    );
    return this.db
      .prepare("SELECT * FROM party_applications WHERE id=?")
      .get(applicationId);
  }

  myApplications(user: string) {
    this.access.user(user);
    return this.db
      .prepare(
        "SELECT * FROM party_applications WHERE userId=? ORDER BY createdAt DESC LIMIT 50",
      )
      .all(user);
  }

  /** 待审申请：老师、管理员全部；团支书仅本班普通成员入班申请。 */
  applications(user: string) {
    if (!this.access.teacher(user) && !this.access.secretaryClassIds(user).length)
      fail(403, "只有团支书、指导老师或管理员可审核申请");
    const rows = this.db
      .prepare(
        `SELECT a.*,a.realName AS applicantName,c.grade,c.name AS className FROM party_applications a
         JOIN users u ON u.id=a.userId JOIN party_classes c ON c.id=a.classId
         WHERE a.status='pending' ORDER BY a.createdAt,a.id`,
      )
      .all() as any[];
    return rows.filter(a => this.access.canDecideApplication(user, a));
  }

  decideApplication(user: string, applicationId: string, value: unknown) {
    const b = object(value, ["decision", "decisionNote", "expectedVersion"]);
    const decision = choice(b.decision, ["approved", "rejected"]);
    const decisionNote = nullable(b.decisionNote, 300) ?? "";
    if (decision === "rejected" && !decisionNote) fail(400, "驳回申请需填写意见");
    return this.db.transaction(() => {
      const a = this.db
        .prepare("SELECT * FROM party_applications WHERE id=?")
        .get(applicationId) as any;
      if (!a) fail(404, "申请不存在");
      if (!this.access.canDecideApplication(user, a)) fail(403, "无权审核该申请；团支书申请仅指导老师或管理员可审核");
      // 自审禁止；测试账号（一人分饰多角）放行——身份切换不换 userId，否则老师身份永远
      // 批不了同一账号递交的申请，审批流程无法测试（2026-11 测试反馈 #6/#7）。
      if (user === a.userId && !this.access.isTestAccount(user))
        fail(403, "不能审批自己的申请");
      if (a.status !== "pending" || a.version !== version(b.expectedVersion))
        fail(409, "申请已处理，请刷新");
      if (decision === "approved") {
        if (this.access.membership(a.userId))
          fail(409, "申请人已在任，请驳回并联系其先退出原班级");
        try {
          const ts = now();
          this.db
            .prepare(
              "INSERT INTO party_members(id,userId,classId,memberType,politicalStatus,studentNo,birthDate,startedAt,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?)",
            )
            .run(
              id(),
              a.userId,
              a.classId,
              a.memberType,
              a.politicalStatus,
              // 老申请行可能没有学号/出生日期（列为后补），落库时留空。
              a.studentNo ?? "",
              a.birthDate ?? "",
              ts,
              ts,
              ts,
            );
        } catch (e: any) {
          if (e.code?.startsWith("SQLITE_CONSTRAINT_UNIQUE")) {
            const msg = /party_members_secretary/.test(e.message)
              ? "该班已有团支书，请先处理原团支书任职"
              : "申请人已在任，请先处理其原任职";
            fail(409, msg);
          }
          throw e;
        }
      }
      this.db
        .prepare(
          "UPDATE party_applications SET status=?,decidedBy=?,decidedAt=?,decisionNote=?,version=version+1 WHERE id=?",
        )
        .run(decision, user, now(), decisionNote, applicationId);
      this.messages.send(
        a.userId,
        "application.decided",
        decision === "approved" ? "你的申请已通过" : "你的申请被驳回",
        decision === "approved"
          ? "欢迎加入。现在可以维护个人党团事务记录了。"
          : `意见：${decisionNote}`,
        { type: "application", id: applicationId },
      );
      return this.db
        .prepare("SELECT * FROM party_applications WHERE id=?")
        .get(applicationId);
    })();
  }
}
