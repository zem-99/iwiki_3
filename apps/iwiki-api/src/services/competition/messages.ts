import { fail, id, now, page, text } from "./contracts.js";

export type CompetitionMessageType =
  | "application.received"
  | "post.edited"
  | "post.deleted"
  | "post.completed";

/** 板块内消息：新报名提醒、管理员改帖/删帖留痕、组队完成提醒。形态与 party_messages 一致。 */
export class CompetitionMessages {
  constructor(private db: { prepare: (sql: string) => any }) {}
  send(
    userId: string,
    type: CompetitionMessageType,
    title: string,
    body = "",
    link: { type: string; id: string } | null = null,
  ) {
    this.db
      .prepare(
        "INSERT INTO competition_messages(id,userId,type,title,body,linkType,linkId,createdAt) VALUES (?,?,?,?,?,?,?,?)",
      )
      .run(id(), userId, type, title, body, link?.type ?? null, link?.id ?? null, now());
  }
  unreadCount(userId: string) {
    return (
      this.db
        .prepare("SELECT count(*) AS n FROM competition_messages WHERE userId=? AND readAt IS NULL")
        .get(userId) as any
    ).n as number;
  }
  list(user: string, query: Record<string, unknown>) {
    const { limit, offset } = page(query, ["unread"]);
    const unreadOnly = query.unread === "1" || query.unread === "true";
    const where = `WHERE userId=?${unreadOnly ? " AND readAt IS NULL" : ""}`;
    return {
      total: (this.db.prepare(`SELECT count(*) AS n FROM competition_messages ${where}`).get(user) as any)
        .n as number,
      unread: this.unreadCount(user),
      items: this.db
        .prepare(
          `SELECT * FROM competition_messages ${where} ORDER BY createdAt DESC, id LIMIT ? OFFSET ?`,
        )
        .all(user, limit, offset),
    };
  }
  markRead(user: string, messageId: string) {
    const row = this.db.prepare("SELECT * FROM competition_messages WHERE id=?").get(messageId) as any;
    if (!row || row.userId !== user) fail(404, "消息不存在");
    if (!row.readAt)
      this.db.prepare("UPDATE competition_messages SET readAt=? WHERE id=?").run(now(), messageId);
    return { ok: true };
  }
  markAllRead(user: string) {
    this.db
      .prepare("UPDATE competition_messages SET readAt=? WHERE userId=? AND readAt IS NULL")
      .run(now(), user);
    return { ok: true };
  }
}

/** 板块内文本统一的长度上限：标题 50、年级 20、简介 500、角色 100、联系方式 100。 */
export const LIMITS = { title: 50, grade: 20, summary: 500, roles: 100, contact: 100, body: 500 } as const;
export function shortText(value: unknown, max: number, empty = false): string {
  return text(value, max, empty);
}
