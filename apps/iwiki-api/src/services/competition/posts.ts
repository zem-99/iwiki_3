import type Database from "better-sqlite3";
import {
  choice,
  fail,
  id,
  now,
  object,
  POST_STATUSES,
  text,
  version,
  type PostStatus,
  type SignupMode,
} from "./contracts.js";
import { LIMITS, type CompetitionMessages } from "./messages.js";

type Row = Record<string, any>;

/** 组队帖DTO：canManage=作者或平台管理员（编辑/完成/恢复/删除）；formShareToken 仅管理者可见。 */
export interface PostDto {
  id: string;
  userId: string;
  userName: string;
  title: string;
  grade: string;
  summary: string;
  rolesNeeded: string[];
  contact: string;
  signupMode: SignupMode;
  formId: string | null;
  formTitle: string | null;
  /** 绑定问卷的状态（draft/collecting/paused/ended），用于前端判断能否发布/申请。 */
  formStatus: string | null;
  formShareToken: string | null;
  status: PostStatus;
  applicationCount: number;
  canManage: boolean;
  canApply: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

const ROLE_SPLIT = /[、,，;；\s]+/;

/**
 * 组队帖：任何登录用户都可发布；编辑/完成/删除为作者或平台管理员。
 * 管理员代改/代删时给作者留一条站内消息（PRD：需通知发起者）。
 */
export class CompetitionPosts {
  constructor(
    private db: Database.Database,
    private messages: CompetitionMessages,
    private isAdmin: (userId: string) => boolean,
  ) {}

  private row(postId: string): Row {
    const row = this.db.prepare("SELECT * FROM competition_posts WHERE id=?").get(postId) as Row | undefined;
    if (!row) fail(404, "组队帖不存在");
    return row;
  }

  private canManage(row: Row, actor: string): boolean {
    return row.userId === actor || this.isAdmin(actor);
  }

  /** 绑定的报名问卷：business_id 指回组队帖（forms 侧维护），formId 列兜底同步。 */
  private boundForm(postId: string): Row | null {
    return (
      (this.db
        .prepare(
          "SELECT id,title,share_token,status FROM form_forms WHERE archived=0 AND business_type='competition-post' AND business_id=? LIMIT 1",
        )
        .get(postId) as Row | undefined) ?? null
    );
  }

  private map(row: Row, actor: string): PostDto {
    const form = this.boundForm(row.id);
    const applicationCount = (
      this.db.prepare("SELECT count(*) AS n FROM competition_applications WHERE postId=?").get(row.id) as any
    ).n as number;
    const userName = (this.db.prepare("SELECT name FROM users WHERE id=?").get(row.userId) as Row | undefined)?.name ?? "未知用户";
    const canManage = this.canManage(row, actor);
    return {
      id: row.id,
      userId: row.userId,
      userName,
      title: row.title,
      grade: row.grade,
      summary: row.summary,
      rolesNeeded: String(row.rolesNeeded ?? "")
        .split(ROLE_SPLIT)
        .filter(Boolean),
      contact: row.contact,
      signupMode: row.signupMode,
      formId: form?.id ?? null,
      formTitle: form?.title ?? null,
      formStatus: form?.status ?? null,
      // 管理端始终可见填写链接；其他用户仅在问卷已发布收集时可见（申请入队即打开该问卷）。
      formShareToken: canManage || form?.status === "collecting" ? form?.share_token ?? null : null,
      status: row.status,
      applicationCount,
      canManage,
      canApply: row.status === "open" && row.userId !== actor,
      version: Number(row.version),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  list(actor: string, query: Record<string, unknown>) {
    const clauses = ["status <> 'draft'"];
    const params: unknown[] = [];
    const status = query.status;
    if (status === "open" || status === "completed") {
      clauses.push("status = ?");
      params.push(status);
    } else if (status !== undefined && status !== "" && status !== "all") {
      fail(400, "状态筛选无效");
    }
    const q = typeof query.q === "string" ? query.q.trim().slice(0, 50) : "";
    if (q) {
      clauses.push("(title LIKE ? OR summary LIKE ? OR rolesNeeded LIKE ? OR grade LIKE ?)");
      const pattern = `%${q}%`;
      params.push(pattern, pattern, pattern, pattern);
    }
    const where = `WHERE ${clauses.join(" AND ")}`;
    const rows = this.db
      .prepare(
        `SELECT * FROM competition_posts ${where} ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, createdAt DESC LIMIT 200`,
      )
      .all(...params) as Row[];
    return rows.map((row) => this.map(row, actor));
  }

  mine(actor: string, query: Record<string, unknown>) {
    const clauses = ["userId = ?"];
    const params: unknown[] = [actor];
    if (query.status === "open" || query.status === "completed" || query.status === "draft") {
      clauses.push("status = ?");
      params.push(query.status);
    } else if (query.status !== undefined && query.status !== "" && query.status !== "all") {
      fail(400, "状态筛选无效");
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM competition_posts WHERE ${clauses.join(" AND ")} ORDER BY createdAt DESC LIMIT 200`,
      )
      .all(...params) as Row[];
    return rows.map((row) => this.map(row, actor));
  }

  get(postId: string, actor: string): PostDto {
    return this.map(this.row(postId), actor);
  }

  create(actor: string, body: unknown): PostDto {
    const input = object(body as Record<string, unknown>, [
      "title",
      "grade",
      "summary",
      "rolesNeeded",
      "contact",
      "signupMode",
    ]);
    const signupMode = choice(input.signupMode ?? "contact", ["contact", "form"]);
    const postId = id();
    const timestamp = now();
    // 问卷模式：先建草稿，问卷创建并绑定后再发布上架（发布弹窗回流流程）。
    const status: PostStatus = signupMode === "form" ? "draft" : "open";
    this.db
      .prepare(
        `INSERT INTO competition_posts(id,userId,title,grade,summary,rolesNeeded,contact,signupMode,status,version,createdAt,updatedAt)
         VALUES (?,?,?,?,?,?,?,?,?,1,?,?)`,
      )
      .run(
        postId,
        actor,
        text(input.title, LIMITS.title),
        text(input.grade, LIMITS.grade, true),
        text(input.summary, LIMITS.summary, true),
        text(input.rolesNeeded, LIMITS.roles, true),
        text(input.contact, LIMITS.contact, true),
        signupMode,
        status,
        timestamp,
        timestamp,
      );
    return this.get(postId, actor);
  }

  update(actor: string, postId: string, body: unknown): PostDto {
    const input = object(body as Record<string, unknown>, [
      "title",
      "grade",
      "summary",
      "rolesNeeded",
      "contact",
      "expectedVersion",
    ]);
    const row = this.row(postId);
    const isAdminEdits = this.isAdmin(actor) && row.userId !== actor;
    if (!this.canManage(row, actor)) fail(403, "只有发起者或管理员可以编辑组队帖");
    const expected = version(input.expectedVersion);
    if (Number(row.version) !== expected) fail(409, "组队帖已被他人修改，请刷新后重试");
    this.db
      .prepare(
        `UPDATE competition_posts SET title=?,grade=?,summary=?,rolesNeeded=?,contact=?,version=version+1,updatedAt=? WHERE id=?`,
      )
      .run(
        text(input.title ?? row.title, LIMITS.title),
        text(input.grade ?? row.grade, LIMITS.grade, true),
        text(input.summary ?? row.summary, LIMITS.summary, true),
        text(input.rolesNeeded ?? row.rolesNeeded, LIMITS.roles, true),
        text(input.contact ?? row.contact, LIMITS.contact, true),
        now(),
        postId,
      );
    if (isAdminEdits) {
      this.messages.send(
        row.userId,
        "post.edited",
        `你发布的组队帖「${text(row.title, LIMITS.title)}」已被管理员修改`,
        "管理员根据板块规范调整了内容，如疑问请联系管理员。",
        { type: "competition-post", id: postId },
      );
    }
    return this.get(postId, actor);
  }

  /** 草稿发布上架：问卷模式必须已绑定报名问卷。 */
  publish(actor: string, postId: string, body: unknown): PostDto {
    const input = object(body as Record<string, unknown>, ["expectedVersion"]);
    const row = this.row(postId);
    if (row.userId !== actor) fail(403, "只有发起者可以发布组队帖");
    const expected = version(input.expectedVersion);
    if (Number(row.version) !== expected) fail(409, "组队帖已被他人修改，请刷新后重试");
    if (row.status !== "draft") fail(409, "组队帖已发布");
    if (row.signupMode === "form") {
      const form = this.boundForm(postId);
      if (!form) fail(409, "请先创建并绑定报名问卷");
      if (form.status !== "collecting") fail(409, "报名问卷尚未发布，请先在问卷编辑器中发布");
    }
    this.db
      .prepare("UPDATE competition_posts SET status='open',version=version+1,updatedAt=? WHERE id=?")
      .run(now(), postId);
    return this.get(postId, actor);
  }

  /** 完成/恢复：作者或管理员；完成时通知所有留了账号的申请人。 */
  transition(actor: string, postId: string, target: "completed" | "open", body: unknown): PostDto {
    const input = object(body as Record<string, unknown>, ["expectedVersion"]);
    const row = this.row(postId);
    if (!this.canManage(row, actor)) fail(403, "只有发起者或管理员可以变更组队状态");
    const expected = version(input.expectedVersion);
    if (Number(row.version) !== expected) fail(409, "组队帖已被他人修改，请刷新后重试");
    const allowed = target === "completed" ? row.status === "open" : row.status === "completed";
    if (!allowed) fail(409, target === "completed" ? "只有招募中的组队帖可以标记完成" : "只有已完成的组队帖可以恢复招募");
    this.db
      .prepare("UPDATE competition_posts SET status=?,version=version+1,updatedAt=? WHERE id=?")
      .run(target, now(), postId);
    if (target === "completed") {
      const title = text(row.title, LIMITS.title);
      for (const applicant of this.db
        .prepare("SELECT DISTINCT userId FROM competition_applications WHERE postId=? AND userId IS NOT NULL")
        .all(postId) as Row[]) {
        this.messages.send(
          applicant.userId,
          "post.completed",
          `你申请的组队「${title}」已完成组队`,
          "发起者已确认队伍组建完成，可查看组队帖了解后续安排。",
          { type: "competition-post", id: postId },
        );
      }
    }
    return this.get(postId, actor);
  }

  remove(actor: string, postId: string, body: unknown): { ok: true } {
    const input = object(body as Record<string, unknown>, ["expectedVersion"]);
    const row = this.row(postId);
    if (!this.canManage(row, actor)) fail(403, "只有发起者或管理员可以删除组队帖");
    const expected = version(input.expectedVersion);
    if (Number(row.version) !== expected) fail(409, "组队帖已被他人修改，请刷新后重试");
    const isAdminDeletes = this.isAdmin(actor) && row.userId !== actor;
    const title = text(row.title, LIMITS.title);
    this.db.prepare("DELETE FROM competition_applications WHERE postId=?").run(postId);
    this.db.prepare("DELETE FROM competition_posts WHERE id=?").run(postId);
    if (isAdminDeletes) {
      this.messages.send(
        row.userId,
        "post.deleted",
        `你发布的组队帖「${title}」已被管理员删除`,
        "管理员根据板块规范删除了该帖，如疑问请联系管理员。",
        null,
      );
    }
    return { ok: true };
  }
}
