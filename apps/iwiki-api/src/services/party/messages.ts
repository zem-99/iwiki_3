import type { PartyAccess } from "./access.js";
import { fail, id, now, object, page, text } from "./contracts.js";

export type MessageType =
  | "record.pending"
  | "record.decided"
  | "record.edited"
  | "application.pending"
  | "application.decided"
  /* 推优材料报送（B 线）：提交给老师 / 老师归档 / 退回补正 / 老师催办 / 学生侧确认 */
  | "report.submitted"
  | "report.archived"
  | "report.returned"
  | "report.remind"
  | "report.confirmed";

/** 站内消息：审批请求、审批结果、编辑留痕通知。复用 course_messages 的极简形态。 */
export class PartyMessages {
  constructor(private access: PartyAccess) {}
  get db() {
    return this.access.db;
  }
  send(
    userId: string,
    type: MessageType,
    title: string,
    body = "",
    link: { type: string; id: string } | null = null,
  ) {
    this.db
      .prepare(
        "INSERT INTO party_messages(id,userId,type,title,body,linkType,linkId,createdAt) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run(id(), userId, type, title, body, link?.type ?? null, link?.id ?? null, now());
  }
  sendToTeachers(type: MessageType, title: string, body: string, link: { type: string; id: string } | null) {
    for (const row of this.db.prepare("SELECT userId FROM party_teachers").all() as any[])
      this.send(row.userId, type, title, body, link);
  }
  unreadCount(userId: string) {
    return (
      this.db
        .prepare("SELECT count(*) AS n FROM party_messages WHERE userId=? AND readAt IS NULL")
        .get(userId) as any
    ).n as number;
  }
  list(user: string, query: Record<string, unknown>) {
    const { limit, offset } = page(query, ["unread"]);
    const unreadOnly = query.unread === "1" || query.unread === "true";
    return {
      total: (
        this.db
          .prepare(
            `SELECT count(*) AS n FROM party_messages WHERE userId=?${unreadOnly ? " AND readAt IS NULL" : ""}`,
          )
          .get(user) as any
      ).n as number,
      unread: this.unreadCount(user),
      items: this.db
        .prepare(
          `SELECT * FROM party_messages WHERE userId=?${unreadOnly ? " AND readAt IS NULL" : ""} ORDER BY createdAt DESC, id LIMIT ? OFFSET ?`,
        )
        .all(user, limit, offset),
    };
  }
  markRead(user: string, messageId: string) {
    const row = this.db
      .prepare("SELECT * FROM party_messages WHERE id=?")
      .get(messageId) as any;
    if (!row || row.userId !== user) fail(404, "消息不存在");
    if (!row.readAt)
      this.db.prepare("UPDATE party_messages SET readAt=? WHERE id=?").run(now(), messageId);
    return { ok: true };
  }
  markAllRead(user: string) {
    this.db
      .prepare("UPDATE party_messages SET readAt=? WHERE userId=? AND readAt IS NULL")
      .run(now(), user);
    return { ok: true };
  }
  /** 审计日志（老师/管理员可查，本版本仅开放给老师用于追溯编辑留痕）。 */
  auditLog(user: string, query: Record<string, unknown>) {
    this.access.requireTeacher(user);
    const { limit, offset } = page(query, ["targetType", "targetId"]);
    const targetType = text(query.targetType as string, 50);
    const targetId = text(query.targetId as string, 100);
    return this.db
      .prepare(
        `SELECT a.*,COALESCE(NULLIF(p.realName,''),'未填写实名') AS actorName FROM party_audit_log a LEFT JOIN party_profiles p ON p.userId=a.actorId
         WHERE a.targetType=? AND a.targetId=? ORDER BY a.createdAt DESC, a.id LIMIT ? OFFSET ?`,
      )
      .all(targetType, targetId, limit, offset);
  }
}
