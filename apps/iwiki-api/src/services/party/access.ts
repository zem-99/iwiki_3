import type Database from "better-sqlite3";
import { fail, id, now, object, text } from "./contracts.js";

export type PartyRole = "teacher" | "secretary" | "member" | "guest";

/**
 * 党务板块访问控制。
 * 权限分层（依据 PRD）：
 * - teacher（林老师/周老师/平台管理员）：全库可见可编辑，可评“符合/不符合”。
 * - secretary（团支书，在任）：可看所有人时间线；仅本班成员的待审记录可审批、
 *   仅可移除本班成员；本人提交的记录由老师审核。
 * - member（普通成员）：只能看/改自己的内容；组织图谱仅见本班结构与自己。
 * - guest：仅可提交申请。
 */
export class PartyAccess {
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
  realName(userId: string): string {
    return (this.db.prepare("SELECT realName FROM party_profiles WHERE userId=?").get(userId) as any)?.realName ?? "";
  }
  requireRealName(userId: string) {
    if (!this.realName(userId)) fail(403, "请先填写本人真实姓名后使用党团模块");
  }
  saveRealName(userId: string, value: unknown) {
    const b = object(value, ["realName"]);
    const realName = text(b.realName, 40);
    if (realName.length < 2 || !/^[\p{L}\p{M}]+(?:[ ·•・'-][\p{L}\p{M}]+)*$/u.test(realName) ||
        ["匿名", "未填写", "未填写实名", "请选择", "成员", "同学", "真实姓名"].includes(realName))
      fail(400, "请填写本人真实姓名，不能使用昵称或占位文字");
    this.db.prepare("INSERT INTO party_profiles(userId,realName,updatedAt) VALUES (?,?,?) ON CONFLICT(userId) DO UPDATE SET realName=excluded.realName,updatedAt=excluded.updatedAt")
      .run(userId, realName, now());
    return { realName };
  }
  private lookupUser(userId: string) {
    return this.db
      .prepare("SELECT u.id,COALESCE(NULLIF(p.realName,''),'未填写实名') AS name FROM users u LEFT JOIN party_profiles p ON p.userId=u.id WHERE u.id=?")
      .get(userId) as any;
  }
  teacher(userId: string) {
    // 身份切换生效期间按真实角色行计算：旁路停用让切换对学生/团支书身份真正生效；
    // 恢复真实身份（clear）或显式切到老师身份后，平台管理员旁路照常。
    if (this.testSwitchActive(userId))
      return !!this.db.prepare("SELECT 1 FROM party_teachers WHERE userId=?").get(userId);
    return (
      !!this.db.prepare("SELECT 1 FROM party_teachers WHERE userId=?").get(userId) ||
      this.isAdmin(userId)
    );
  }
  requireTeacher(userId: string) {
    if (!this.teacher(userId)) fail(403, "需要指导老师权限");
  }
  /** 测试账号（一人分饰多角）判定：自审限制对其放行，见 decideApplication。 */
  isTestAccount(userId: string) {
    return !!this.db
      .prepare("SELECT 1 FROM party_test_accounts WHERE userId=?")
      .get(userId);
  }
  /** 测试账号正切换在非老师身份期间：管理员旁路一并停用（否则平台管理员切到学生/团支书仍是老师，2026-11 验收反馈）。 */
  private testSwitchActive(userId: string) {
    if (!this.isTestAccount(userId)) return false;
    const row = this.db
      .prepare("SELECT target FROM party_test_role_state WHERE userId=?")
      .get(userId) as any;
    const target = (row?.target as string) ?? "clear";
    return target !== "clear" && target !== "teacher";
  }
  requireAdmin(userId: string) {
    if (!this.isAdmin(userId)) fail(403, "需要平台管理员权限");
  }
  /** 在任成员资格（团支书或普通成员）。 */
  membership(userId: string) {
    return this.db
      .prepare(
        "SELECT * FROM party_members WHERE userId=? AND endedAt IS NULL",
      )
      .get(userId) as any;
  }
  secretaryClassIds(userId: string) {
    return (
      this.db
        .prepare(
          "SELECT classId FROM party_members WHERE userId=? AND memberType='secretary' AND endedAt IS NULL",
        )
        .all(userId) as any[]
    ).map((r) => r.classId as string);
  }
  role(userId: string): PartyRole {
    if (this.teacher(userId)) return "teacher";
    const m = this.membership(userId);
    if (!m) return "guest";
    return m.memberType === "secretary" ? "secretary" : "member";
  }
  class(id: string) {
    const c = this.db.prepare("SELECT * FROM party_classes WHERE id=?").get(id) as any;
    if (!c) fail(404, "班级不存在");
    return c;
  }
  memberRow(id: string) {
    const m = this.db.prepare("SELECT * FROM party_members WHERE id=?").get(id) as any;
    if (!m) fail(404, "成员不存在");
    return m;
  }
  memberByUser(userId: string) {
    return this.membership(userId);
  }
  /**
   * 时间线可见性：本人、老师、任一团支书可看全部（PRD：团支书能看到所有人时间线）。
   */
  canViewTimeline(user: string, target: string) {
    if (user === target) return true;
    if (this.teacher(user)) return true;
    return this.secretaryClassIds(user).length > 0;
  }
  requireViewTimeline(user: string, target: string) {
    if (!this.canViewTimeline(user, target))
      fail(403, "只能查看自己的党团事务记录");
  }
  /** 资料编辑范围：老师、管理员全库。 */
  canEditMemberData(user: string, targetUserId: string) {
    if (this.teacher(user)) return true;
    return false;
  }
  requireEditMemberData(user: string, targetUserId: string) {
    if (user !== targetUserId && !this.canEditMemberData(user, targetUserId))
      fail(403, "只能修改自己的内容");
  }
  record(id: string) {
    const r = this.db.prepare("SELECT * FROM party_records WHERE id=?").get(id) as any;
    if (!r) fail(404, "记录不存在");
    return r;
  }
  /** 待审记录审批权：老师、管理员全部；团支书限本班普通成员学时/志愿时长。 */
  canDecide(user: string, record: any) {
    if (record.status !== "pending") return false;
    if (this.teacher(user)) return true;
    if (user === record.userId || record.recordType === "milestone") return false;
    const target = this.membership(record.userId);
    return !!target && target.memberType === "member" &&
      target.classId === record.classId && !this.teacher(record.userId) &&
      this.secretaryClassIds(user).includes(target.classId);
  }
  canDecideApplication(user: string, application: any) {
    if (this.teacher(user)) return true;
    return user !== application.userId && application.memberType === "member" &&
      this.secretaryClassIds(user).includes(application.classId);
  }
  canRemoveMember(user: string, targetUserId: string) {
    if (this.teacher(user)) return true;
    const target = this.membership(targetUserId);
    return !!target && this.secretaryClassIds(user).includes(target.classId);
  }
  requireDecide(user: string, record: any) {
    if (!this.canDecide(user, record))
      fail(403, "无权审批该记录，或不能审批自己的记录");
  }
  /** 记录编辑/附件维护范围：本人；老师、管理员全库。 */
  canManageRecord(user: string, record: any) {
    if (record.userId === user) return true;
    if (this.teacher(user)) return true;
    return false;
  }
  requireManageRecord(user: string, record: any) {
    if (!this.canManageRecord(user, record)) fail(403, "无权操作该记录");
  }
  /** 附件列表可见范围：管理范围之外，本班团支书在审批记录时也需要查看证明材料。 */
  canViewRecordFiles(user: string, record: any) {
    if (this.canManageRecord(user, record)) return true;
    return this.secretaryClassIds(user).includes(record.classId);
  }
  requireViewRecordFiles(user: string, record: any) {
    if (!this.canViewRecordFiles(user, record)) fail(403, "无权查看该记录附件");
  }
  activity(id: string) {
    const a = this.db
      .prepare("SELECT * FROM party_activities WHERE id=?")
      .get(id) as any;
    if (!a) fail(404, "活动不存在");
    return a;
  }
  /** 活动可见：老师、团支书全部；普通成员限本班。 */
  canViewActivity(user: string, activity: any) {
    if (this.teacher(user)) return true;
    const role = this.role(user);
    if (role === "secretary") return true;
    const m = this.membership(user);
    return !!m && m.classId === activity.classId;
  }
  requireViewActivity(user: string, activity: any) {
    if (!this.canViewActivity(user, activity)) fail(404, "活动不存在或无权查看");
  }
  canManageActivity(user: string, _activity: any) {
    return this.teacher(user);
  }
  requireManageActivity(user: string, activity: any) {
    if (!this.canManageActivity(user, activity))
      fail(403, "只有指导老师或管理员可以管理活动");
  }

  audit(actorId: string, action: string, targetType: string, targetId: string, detail: unknown) {
    this.db
      .prepare(
        "INSERT INTO party_audit_log(id,actorId,action,targetType,targetId,detail,createdAt) VALUES (?,?,?,?,?,?,?)",
      )
      .run(id(), actorId, action, targetType, targetId, JSON.stringify(detail ?? {}), new Date().toISOString());
  }
}
