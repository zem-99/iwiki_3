import { HeritageAccess } from "./access.js";
import {
  choice,
  date,
  fail,
  id,
  now,
  object,
  page,
  text,
  version,
} from "./contracts.js";
export class HeritageEvaluations {
  constructor(private access: HeritageAccess) {}
  get db() {
    return this.access.db;
  }
  list(user: string, query: Record<string, unknown>) {
    const { limit, offset } = page(query, ["membershipId", "organizationId"]);
    const membershipId =
      query.membershipId === undefined ? null : text(query.membershipId);
    const org =
      query.organizationId === undefined ? null : text(query.organizationId);
    return (this.db
      .prepare(
        `SELECT e.*,m.userId,m.organizationId,m.departmentId,m.role,u.name AS memberName FROM heritage_evaluations e JOIN heritage_memberships m ON e.membershipId=m.id JOIN users u ON m.userId=u.id WHERE (? OR m.userId=?) AND (? IS NULL OR e.membershipId=?) AND (? IS NULL OR m.organizationId=?) ORDER BY e.periodEnd DESC,e.id LIMIT ? OFFSET ?`,
      )
      .all(
        this.access.teacher(user) ? 1 : 0,
        user,
        membershipId,
        membershipId,
        org,
        org,
        limit,
        offset,
      ) as any[]).map(row=>this.access.present(user,row));
  }
  save(user: string, value: unknown) {
    if (!this.access.teacher(user)) fail(403, "只有已授权指导教师可以评价");
    const b = object(value, [
      "membershipId",
      "periodStart",
      "periodEnd",
      "rating",
      "comment",
      "expectedVersion",
    ]);
    const membershipId = text(b.membershipId),
      start = date(b.periodStart),
      end = date(b.periodEnd);
    if (start > end) fail(400, "评价结束日期不能早于开始日期");
    const membership = this.db
      .prepare("SELECT * FROM heritage_memberships WHERE id=?")
      .get(membershipId) as any;
    if (!membership) fail(404, "任职不存在");
    if (
      end < membership.startedAt.slice(0, 10) ||
      (membership.endedAt && start > membership.endedAt.slice(0, 10))
    )
      fail(400, "评价期间与任职期间没有交集");
    const rating = choice(b.rating, ["优秀", "称职", "不称职"]),
      comment = text(b.comment, 5000, true);
    return this.access.present(user,this.db.transaction(() => {
      const old = this.db
        .prepare(
          "SELECT * FROM heritage_evaluations WHERE membershipId=? AND periodStart=? AND periodEnd=?",
        )
        .get(membershipId, start, end) as any;
      if (old) {
        if (b.expectedVersion === undefined)
          fail(409, "该任职期间已有评价，请刷新后编辑");
        if (old.version !== version(b.expectedVersion))
          fail(409, "评价已更新，请刷新");
        this.db
          .prepare(
            "UPDATE heritage_evaluations SET teacherId=?,rating=?,comment=?,updatedAt=?,version=version+1 WHERE id=?",
          )
          .run(user, rating, comment, now(), old.id);
        return this.db
          .prepare("SELECT * FROM heritage_evaluations WHERE id=?")
          .get(old.id);
      }
      if (b.expectedVersion !== undefined) fail(409, "评价不存在，请重新创建");
      const newId = id();
      this.db
        .prepare(
          "INSERT INTO heritage_evaluations(id,membershipId,teacherId,periodStart,periodEnd,rating,comment,updatedAt) VALUES (?,?,?,?,?,?,?,?)",
        )
        .run(newId, membershipId, user, start, end, rating, comment, now());
      return this.db
        .prepare("SELECT * FROM heritage_evaluations WHERE id=?")
        .get(newId);
    })());
  }
}
