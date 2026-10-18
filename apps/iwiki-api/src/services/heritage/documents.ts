import { HeritageAccess } from "./access.js";
import {
  choice,
  date,
  fail,
  id,
  now,
  nullable,
  object,
  page,
  text,
  version,
} from "./contracts.js";
export class HeritageDocuments {
  constructor(private access: HeritageAccess) {}
  get db() {
    return this.access.db;
  }
  activity(user: string, activityId: string) {
    const a = this.db
      .prepare("SELECT * FROM heritage_activities WHERE id=?")
      .get(activityId) as any;
    if (!a || !this.access.canActivity(user, a))
      fail(404, "活动不存在或不在任职范围");
    return {
      ...a,
      canManage: this.access.leads(user, a.organizationId, a.departmentId),
      contributions: this.list(user, { activityId, limit: "100" }),
    };
  }
  activities(user: string, query: Record<string, unknown>) {
    const { limit, offset } = page(query, ["organizationId", "departmentId"]);
    const org =
      query.organizationId === undefined ? null : text(query.organizationId);
    const dep =
      query.departmentId === undefined ? null : text(query.departmentId);
    return (
      this.db
        .prepare(
          "SELECT * FROM heritage_activities WHERE (? IS NULL OR organizationId=?) AND (? IS NULL OR departmentId IS NULL OR departmentId=?) ORDER BY date DESC,id",
        )
        .all(org, org, dep, dep) as any[]
    )
      .filter((a) => this.access.canActivity(user, a))
      .slice(offset, offset + limit)
      .map((a) => ({
        ...a,
        canManage: this.access.leads(user, a.organizationId, a.departmentId),
      }));
  }
  saveActivity(user: string, value: unknown, activityId?: string) {
    const b = object(
      value,
      activityId
        ? ["title", "content", "date", "expectedVersion"]
        : ["organizationId", "departmentId", "title", "content", "date"],
    );
    const old = activityId
      ? (this.db
          .prepare("SELECT * FROM heritage_activities WHERE id=?")
          .get(activityId) as any)
      : null;
    if (activityId && !old) fail(404, "活动不存在");
    const org = old ? old.organizationId : text(b.organizationId),
      dep = old ? old.departmentId : nullable(b.departmentId);
    this.access.scope(org, dep);
    this.access.requireLead(user, org, dep);
    const title = text(b.title),
      content = text(b.content, 100000, true),
      activityDate = date(b.date);
    if (old) {
      if (
        !this.db
          .prepare(
            "UPDATE heritage_activities SET title=?,content=?,date=?,version=version+1 WHERE id=? AND version=?",
          )
          .run(
            title,
            content,
            activityDate,
            activityId,
            version(b.expectedVersion),
          ).changes
      )
        fail(409, "活动已更新，请刷新后重试");
      return this.activity(user, activityId!);
    }
    const newId = id();
    this.db
      .prepare(
        "INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES (?,?,?,?,?,?,?)",
      )
      .run(newId, org, dep, title, content, activityDate, user);
    return this.activity(user, newId);
  }
  dto(user: string, row: any) {
    const membership = this.db
      .prepare("SELECT displayName FROM heritage_memberships WHERE id=?")
      .get(row.membershipId) as any;
    return {
      ...row,
      tags: JSON.parse(row.tags),
      authorName: membership.displayName || this.access.user(row.userId).name,
      canManage: row.userId === user,
      activityTitle: (
        this.db
          .prepare("SELECT title FROM heritage_activities WHERE id=?")
          .get(row.activityId) as any
      ).title,
      files: this.db
        .prepare(
          "SELECT id,recordId,name,sizeBytes,createdAt FROM heritage_files WHERE recordId=? ORDER BY createdAt,id",
        )
        .all(row.id),
    };
  }
  detail(user: string, recordId: string) {
    return this.dto(user, this.access.record(user, recordId));
  }
  list(
    user: string,
    query: Record<string, unknown>,
    publicOnly = false,
    reflectionOnly = false,
  ) {
    const { limit, offset } = page(query, [
      "organizationId",
      "departmentId",
      "activityId",
      "userId",
      "membershipId",
      "search",
      "tag",
    ]);
    const filters = ["r.deletedAt IS NULL"];
    const values: any[] = [];
    if (publicOnly) filters.push("r.visibility='public'");
    else {
      filters.push(
        "(r.userId=? OR r.visibility='public' OR (r.visibility='organization' AND (? OR EXISTS(SELECT 1 FROM heritage_memberships m WHERE m.userId=? AND m.organizationId=r.organizationId AND m.endedAt IS NULL))))",
      );
      values.push(user, this.access.teacher(user) ? 1 : 0, user);
    }
    // Ordinary users may browse shared documents, but cannot enumerate someone else's complete timeline.
    if (query.userId !== undefined && text(query.userId) !== user) {
      const org =
        query.organizationId === undefined ? null : text(query.organizationId);
      if (!org || !this.access.canHistory(user, text(query.userId), org))
        fail(403, "没有查看他人完整时间轴的权限");
    }
    if (query.membershipId !== undefined) {
      const membership = this.db
        .prepare("SELECT * FROM heritage_memberships WHERE id=?")
        .get(text(query.membershipId)) as any;
      if (!membership) fail(404, "任职不存在");
      if (
        membership.userId !== user &&
        !this.access.teacher(user) &&
        !this.access.leads(
          user,
          membership.organizationId,
          membership.departmentId,
        )
      )
        fail(403, "没有查看该任职完整时间轴的权限");
    }
    if (
      (query.userId !== undefined && query.userId !== user) ||
      query.membershipId !== undefined
    ) {
      if (!this.access.teacher(user)) {
        filters.push(
          `(r.userId=? OR EXISTS(SELECT 1 FROM heritage_memberships scope WHERE scope.userId=? AND scope.organizationId=r.organizationId AND scope.endedAt IS NULL AND (scope.role='organization_leader' OR (scope.role='department_leader' AND scope.departmentId=r.departmentId))))`,
        );
        values.push(user, user);
      }
    }
    for (const key of [
      "organizationId",
      "departmentId",
      "activityId",
      "userId",
      "membershipId",
    ])
      if (query[key] !== undefined) {
        filters.push(`r.${key}=?`);
        values.push(text(query[key]));
      }
    if (query.search !== undefined) {
      filters.push("(instr(r.title,?)>0 OR instr(r.content,?)>0)");
      // 契约：检索词最长 100 字，超出部分截断而非拒绝。
      const search =
        typeof query.search === "string" ? query.search.trim().slice(0, 100) : fail(400, "搜索词无效");
      values.push(search, search);
    }
    if (query.tag !== undefined) {
      filters.push("EXISTS(SELECT 1 FROM json_each(r.tags) WHERE value=?)");
      values.push(text(query.tag, 30));
    }
    if (reflectionOnly) filters.push("r.reflection<>''");
    const rows = this.db
      .prepare(
        `SELECT r.* FROM heritage_records r WHERE ${filters.join(" AND ")} ORDER BY r.createdAt DESC,r.id LIMIT ? OFFSET ?`,
      )
      .all(...values, limit, offset) as any[];
    return rows.map((r) => this.dto(user, r));
  }
  timeline(user: string, target: string, query: Record<string, unknown>) {
    page(query, ["organizationId", "departmentId", "membershipId"]);
    const org = text(query.organizationId);
    if (
      !this.access.canHistory(
        user,
        target,
        org,
        query.departmentId ? text(query.departmentId) : null,
      )
    )
      fail(403, "没有查看他人完整时间轴的权限");
    const rows = this.list(user, { ...query, userId: target });
    return rows.filter(
      (r) =>
        user === target ||
        this.access.teacher(user) ||
        this.access.orgLeader(user, org) ||
        this.access.leads(user, org, r.departmentId),
    );
  }
  save(user: string, value: unknown, recordId?: string) {
    const b = object(
      value,
      recordId
        ? [
            "title",
            "content",
            "reflection",
            "visibility",
            "tags",
            "expectedVersion",
          ]
        : [
            "membershipId",
            "activityId",
            "title",
            "content",
            "reflection",
            "visibility",
            "tags",
          ],
    );
    const title = text(b.title),
      content = text(b.content, 100000, true),
      reflection = text(b.reflection, 20000, true);
    const visibility = choice(b.visibility, [
      "private",
      "organization",
      "public",
    ]);
    if (b.tags !== undefined && (!Array.isArray(b.tags) || b.tags.length > 8))
      fail(400, "标签最多 8 个");
    const tags =
      b.tags === undefined
        ? null
        : JSON.stringify([
            ...new Set(b.tags.map((tag: unknown) => text(tag, 30))),
          ]);
    if (recordId) {
      const old = this.access.owner(user, recordId);
      if (
        !this.db
          .prepare(
            "UPDATE heritage_records SET tags=?,title=?,content=?,reflection=?,visibility=?,updatedAt=?,version=version+1 WHERE id=? AND version=? AND deletedAt IS NULL",
          )
          .run(
            tags ?? old.tags,
            title,
            content,
            reflection,
            visibility,
            now(),
            recordId,
            version(b.expectedVersion),
          ).changes
      )
        fail(409, "记录已更新，请刷新后重试");
      return this.detail(user, recordId);
    }
    const membership = this.access
      .memberships(user)
      .find((m) => m.id === text(b.membershipId));
    if (!membership) fail(403, "请选择自己的有效任职");
    const activity = this.db
      .prepare("SELECT * FROM heritage_activities WHERE id=?")
      .get(text(b.activityId)) as any;
    if (
      !activity ||
      activity.organizationId !== membership.organizationId ||
      (activity.departmentId &&
        activity.departmentId !== membership.departmentId)
    )
      fail(403, "活动不属于当前任职范围");
    const newId = id(),
      stamp = now();
    this.db
      .prepare(
        "INSERT INTO heritage_records(id,userId,membershipId,activityId,organizationId,departmentId,title,content,reflection,visibility,createdAt,updatedAt,tags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        newId,
        user,
        membership.id,
        activity.id,
        membership.organizationId,
        membership.departmentId,
        title,
        content,
        reflection,
        visibility,
        stamp,
        stamp,
        tags ?? "[]",
      );
    return this.detail(user, newId);
  }
  remove(user: string, recordId: string, expected: number) {
    this.access.owner(user, recordId);
    if (
      !this.db
        .prepare(
          "UPDATE heritage_records SET deletedAt=?,updatedAt=?,version=version+1 WHERE id=? AND version=? AND deletedAt IS NULL",
        )
        .run(now(), now(), recordId, expected).changes
    )
      fail(409, "记录已更新，请刷新");
    return { deleted: true };
  }
}
