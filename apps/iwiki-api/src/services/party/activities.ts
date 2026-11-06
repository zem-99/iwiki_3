import type Database from "better-sqlite3";
import { createPageRecord, finalizeCreatedPage } from "../page-create.js";
import type { PartyAccess } from "./access.js";
import {
  ACTIVITY_CATEGORIES,
  choice,
  date,
  fail,
  id,
  nullable,
  now,
  object,
  text,
  version,
} from "./contracts.js";

/**
 * 党团活动与「万能文档」：活动卡片对应一篇平台文档（复用既有页面编辑器/权限）。
 * 文档创建走 createPageRecord（课程模块同款受控入口），空间由管理员在
 * party_meta.activity_space_id 配置；班级成员可看，创建的团支书与老师可编辑。
 */
export class PartyActivities {
  constructor(
    private access: PartyAccess,
    private db: Database.Database,
  ) {}

  private activitySpaceId(): string | null {
    const row = this.db
      .prepare("SELECT value FROM party_meta WHERE key='activity_space_id'")
      .get() as any;
    return row?.value ?? null;
  }

  setActivitySpace(user: string, spaceId: string | null) {
    this.access.requireAdmin(user);
    if (this.activitySpaceId() === null && spaceId === null) return { ok: true };
    if (spaceId === null) {
      this.db.prepare("DELETE FROM party_meta WHERE key='activity_space_id'").run();
      return { ok: true };
    }
    this.db
      .prepare(
        "INSERT INTO party_meta(key,value) VALUES ('activity_space_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(text(spaceId, 100));
    return { ok: true };
  }

  private requireSpaceConfigured(): string {
    const spaceId = this.activitySpaceId();
    if (!spaceId) fail(409, "尚未配置党务活动文档空间，请联系管理员配置后再创建文档");
    return spaceId;
  }

  /** 班级成员 + 全部老师的授权名单（文档可见范围）。 */
  private docAudience(classId: string, creatorId: string) {
    const memberIds = (
      this.db
        .prepare("SELECT userId FROM party_members WHERE classId=? AND endedAt IS NULL")
        .all(classId) as any[]
    ).map((r) => r.userId);
    const teacherIds = (
      this.db.prepare("SELECT userId FROM party_teachers").all() as any[]
    ).map((r) => r.userId);
    return {
      allowedUserIds: [...new Set([...memberIds, ...teacherIds, creatorId])],
      editorUserIds: [...new Set([creatorId, ...teacherIds])],
    };
  }

  private createDocPage(user: string, activity: {
    title: string;
    brief: string;
    occurredAt: string;
    classId: string;
  }) {
    const spaceId = this.requireSpaceConfigured();
    const audience = this.docAudience(activity.classId, user);
    const page = createPageRecord({
      actorUserId: user,
      spaceId,
      title: `${activity.title}（${activity.occurredAt}）`,
      content: activity.brief,
      visibility: "restricted",
      allowedUserIds: audience.allowedUserIds,
      editorUserIds: audience.editorUserIds,
    });
    return page;
  }

  list(user: string, query: Record<string, unknown>) {
    this.access.user(user);
    object(query, ["classId", "year"]);
    const role = this.access.role(user);
    const membership = this.access.membership(user);
    const requested = typeof query.classId === "string" && query.classId ? query.classId : null;
    let classFilter: string | null = null;
    if (role === "teacher" || role === "secretary") {
      classFilter = requested;
      if (role === "secretary") {
        const own = this.access.secretaryClassIds(user);
        // 团支书可看全部活动图谱（与时间线同权），查询限定本人班级时无需额外校验。
        void own;
      }
    } else {
      if (!membership) fail(403, "加入行政班后可查看活动图谱");
      if (requested && requested !== membership.classId)
        fail(403, "普通成员仅可查看本班活动");
      classFilter = membership.classId;
    }
    const year =
      typeof query.year === "string" && /^\d{4}$/.test(query.year) ? query.year : null;
    const items = this.db
      .prepare(
        `SELECT a.*,COALESCE(NULLIF(p.realName,''),'未填写实名') AS creatorName,c.grade,c.name AS className FROM party_activities a
         LEFT JOIN party_profiles p ON p.userId=a.createdBy JOIN party_classes c ON c.id=a.classId
         WHERE (? IS NULL OR a.classId=?) AND (? IS NULL OR substr(a.occurredAt,1,4)=?)
         ORDER BY a.occurredAt DESC, a.createdAt DESC`,
      )
      .all(classFilter, classFilter, year, year) as any[];
    return items;
  }

  create(user: string, value: unknown) {
    this.access.user(user);
    const b = object(value, [
      "classId",
      "title",
      "brief",
      "category",
      "categoryLabel",
      "location",
      "occurredAt",
      "createDoc",
    ]);
    const klass = this.access.class(text(b.classId));
    const isTeacher = this.access.teacher(user);
    if (!isTeacher) fail(403, "只有指导老师或管理员可以新增活动");
    const title = text(b.title, 100);
    const brief = nullable(b.brief, 2000) ?? "";
    const category = choice(b.category, ACTIVITY_CATEGORIES);
    const categoryLabel =
      category === "其他" ? text(b.categoryLabel ?? "", 30) : "";
    if (category === "其他" && !categoryLabel)
      fail(400, "自定义类别需填写类别名称");
    const location = nullable(b.location, 100) ?? "";
    const occurredAt = date(b.occurredAt);
    const createDoc = b.createDoc === true;
    const activityId = id();
    const ts = now();
    let page: ReturnType<typeof createPageRecord> | null = null;
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO party_activities(id,classId,title,brief,category,categoryLabel,location,occurredAt,createdBy,createdAt,updatedAt)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          activityId,
          klass.id,
          title,
          brief,
          category,
          categoryLabel,
          location,
          occurredAt,
          user,
          ts,
          ts,
        );
      if (createDoc) {
        page = this.createDocPage(user, {
          title,
          brief,
          occurredAt,
          classId: klass.id,
        });
        this.db
          .prepare(
            "UPDATE party_activities SET docPageId=?,docSpaceId=?,version=version+1 WHERE id=?",
          )
          .run(page.id, page.spaceId, activityId);
      }
    })();
    if (page) finalizeCreatedPage(page);
    return this.activity(user, activityId);
  }

  activity(user: string, activityId: string) {
    const row = this.access.activity(activityId);
    this.access.requireViewActivity(user, row);
    return row;
  }

  update(user: string, activityId: string, value: unknown) {
    const row = this.access.activity(activityId);
    this.access.requireManageActivity(user, row);
    const b = object(value, [
      "title",
      "brief",
      "category",
      "categoryLabel",
      "location",
      "occurredAt",
      "createDoc",
      "expectedVersion",
    ]);
    const expected = version(b.expectedVersion);
    if (row.version !== expected) fail(409, "活动信息已变化，请刷新后重试");
    const title = b.title !== undefined ? text(b.title, 100) : row.title;
    const brief = b.brief !== undefined ? nullable(b.brief, 2000) ?? "" : row.brief;
    const category =
      b.category !== undefined ? choice(b.category, ACTIVITY_CATEGORIES) : row.category;
    let categoryLabel = row.categoryLabel;
    if (b.category !== undefined || b.categoryLabel !== undefined) {
      categoryLabel = category === "其他" ? text(b.categoryLabel ?? row.categoryLabel, 30) : "";
      if (category === "其他" && !categoryLabel) fail(400, "自定义类别需填写类别名称");
    }
    const location = b.location !== undefined ? nullable(b.location, 100) ?? "" : row.location;
    const occurredAt = b.occurredAt !== undefined ? date(b.occurredAt) : row.occurredAt;
    let page: ReturnType<typeof createPageRecord> | null = null;
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE party_activities SET title=?,brief=?,category=?,categoryLabel=?,location=?,occurredAt=?,version=version+1,updatedAt=? WHERE id=?`,
        )
        .run(title, brief, category, categoryLabel, location, occurredAt, now(), activityId);
      if (b.createDoc === true && !row.docPageId) {
        page = this.createDocPage(user, {
          title,
          brief,
          occurredAt,
          classId: row.classId,
        });
        this.db
          .prepare("UPDATE party_activities SET docPageId=?,docSpaceId=? WHERE id=?")
          .run(page.id, page.spaceId, activityId);
      }
    })();
    if (page) finalizeCreatedPage(page);
    return this.activity(user, activityId);
  }
  remove(user: string, activityId: string, expected: number) {
    return this.db.transaction(() => {
      const activity = this.access.activity(activityId);
      this.access.requireManageActivity(user, activity);
      if (activity.version !== expected) fail(409, "活动信息已变化，请刷新后重试");
      this.db.prepare("DELETE FROM party_activities WHERE id=?").run(activityId);
      this.access.audit(user, "activity.remove", "activity", activityId, { title: activity.title, docPageId: activity.docPageId });
      return { ok: true };
    })();
  }

}
