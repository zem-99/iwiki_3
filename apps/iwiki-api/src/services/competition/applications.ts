import type Database from "better-sqlite3";
import { fail, id, now } from "./contracts.js";
import { LIMITS, type CompetitionMessages } from "./messages.js";
import type { PostDto } from "./posts.js";

type Row = Record<string, any>;

/** forms onSubmitted 钩子事件：表单开启业务关联（business_type='competition-post'）时由提交端点发出。 */
export interface FormSubmittedEvent {
  formId: string;
  formTitle: string;
  businessType: string;
  businessId: string;
  responseId: string;
  submitterId: string | null;
  applicantName: string;
}

export interface ApplicationDto {
  id: string;
  postId: string;
  postTitle: string;
  postStatus: string;
  formId: string;
  responseId: string;
  userId: string | null;
  applicantName: string;
  createdAt: string;
}

/**
 * 入队申请：由 forms 提交钩子自动落库（组队发起者预设的报名问卷每收到一份答卷，
 * 就给组队帖记一条申请并提醒发起者）。仅 open 状态的组队帖收申请，按答卷去重。
 */
export class CompetitionApplications {
  constructor(
    private db: Database.Database,
    private messages: CompetitionMessages,
  ) {}

  /** 问卷提交后的登记入口（index.ts 接线 forms onSubmitted）。钩子异常不能影响答卷提交本身。 */
  recordFromForm(event: FormSubmittedEvent): void {
    try {
      if (event.businessType !== "competition-post" || !event.businessId) return;
      const post = this.db.prepare("SELECT * FROM competition_posts WHERE id=?").get(event.businessId) as
        | Row
        | undefined;
      if (!post || post.status !== "open") return;
      if (this.db.prepare("SELECT 1 FROM competition_applications WHERE responseId=?").get(event.responseId)) return;
      const applicantName =
        (event.applicantName && event.applicantName.slice(0, 50)) ||
        (event.submitterId
          ? ((this.db.prepare("SELECT name FROM users WHERE id=?").get(event.submitterId) as Row | undefined)?.name ?? "")
          : "") ||
        "匿名同学";
      this.db
        .prepare(
          `INSERT INTO competition_applications(id,postId,formId,responseId,userId,applicantName,createdAt)
           VALUES (?,?,?,?,?,?,?)`,
        )
        .run(id(), post.id, event.formId, event.responseId, event.submitterId ?? null, applicantName, now());
      this.messages.send(
        post.userId,
        "application.received",
        `你发布的「${String(post.title).slice(0, LIMITS.title)}」收到 1 份新报名`,
        `申请人：${applicantName}；打开报名汇总查看完整信息。`,
        { type: "competition-post", id: post.id },
      );
    } catch (error) {
      console.error("[competition] 登记入队申请失败:", error);
    }
  }

  private map(row: Row): ApplicationDto {
    return {
      id: row.id,
      postId: row.postId,
      postTitle: row.postTitle,
      postStatus: row.postStatus,
      formId: row.formId,
      responseId: row.responseId,
      userId: row.userId,
      applicantName: row.applicantName,
      createdAt: row.createdAt,
    };
  }

  /** 报名汇总：组队发起者或管理员可见（PRD：累计报名 N 份 → 查看报名）。 */
  forPost(actor: string, postId: string, canManage: (row: Row, actor: string) => boolean): ApplicationDto[] {
    const post = this.db.prepare("SELECT * FROM competition_posts WHERE id=?").get(postId) as Row | undefined;
    if (!post) fail(404, "组队帖不存在");
    if (!canManage(post, actor)) fail(403, "只有发起者或管理员可以查看报名汇总");
    const rows = this.db
      .prepare(
        `SELECT a.*,p.title AS postTitle,p.status AS postStatus FROM competition_applications a
         JOIN competition_posts p ON p.id=a.postId WHERE a.postId=? ORDER BY a.createdAt DESC, a.id`,
      )
      .all(postId) as Row[];
    return rows.map((row) => this.map(row));
  }

  /** 我的申请：按账号关联（问卷实名模式提交时落 userId）。 */
  mine(actor: string): ApplicationDto[] {
    const rows = this.db
      .prepare(
        `SELECT a.*,p.title AS postTitle,p.status AS postStatus FROM competition_applications a
         JOIN competition_posts p ON p.id=a.postId WHERE a.userId=? ORDER BY a.createdAt DESC, a.id`,
      )
      .all(actor) as Row[];
    return rows.map((row) => this.map(row));
  }
}
