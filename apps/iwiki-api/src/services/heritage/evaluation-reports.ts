import { HeritageAccess } from "./access.js";
import { date, fail, id, now, object, page, text } from "./contracts.js";

export interface EvaluationReportRow {
  membershipId: string;
  userId: string;
  name: string;
  organizationId: string;
  organizationName: string;
  departmentId: string | null;
  departmentName: string;
  role: string;
  startedAt: string;
  endedAt: string | null;
  evaluation: null | { id: string; periodStart: string; periodEnd: string; rating: string; comment: string; teacherName: string; updatedAt: string };
}
export interface ArchiveEvaluationReportRow {
  personId: string;
  name: string;
  organizationName: string;
  departmentName: string;
  roleTitle: string;
  termLabel: string;
  ratings: Array<{ rating: string; teacherName: string; updatedAt: string }>;
}
export interface EvaluationReportPreview {
  periodStart: string;
  periodEnd: string;
  organizationId: string | null;
  organizationName: string;
  departmentId: string | null;
  departmentName: string;
  rows: EvaluationReportRow[];
  archives: ArchiveEvaluationReportRow[];
  total: number;
  evaluated: number;
  missing: number;
}
export interface SavedEvaluationReport extends EvaluationReportPreview {
  id: string;
  createdAt: string;
  teacherName: string;
}
const filterKeys = ["periodStart", "periodEnd", "organizationId", "departmentId"];

export class HeritageEvaluationReports {
  constructor(private access: HeritageAccess) {}
  private requireTeacher(user: string) {
    this.access.user(user);
    if (!this.access.teacher(user)) fail(403, "只有已授权指导教师可以导出评价");
  }
  private filter(value: unknown) {
    const b = object(value, filterKeys);
    const periodStart = date(b.periodStart), periodEnd = date(b.periodEnd);
    if (periodStart > periodEnd) fail(400, "考核结束日期不能早于开始日期");
    const organizationId = b.organizationId === undefined ? null : text(b.organizationId);
    const departmentId = b.departmentId === undefined ? null : text(b.departmentId);
    if (departmentId && !organizationId) fail(400, "选择部门前需要选择组织");
    if (organizationId) this.access.scope(organizationId, departmentId);
    return { periodStart, periodEnd, organizationId, departmentId };
  }
  private build(value: unknown): EvaluationReportPreview {
    const filter = this.filter(value);
    const { periodStart, periodEnd, organizationId, departmentId } = filter;
    const members = this.access.db.prepare(`
      SELECT m.id AS membershipId,m.userId,CASE WHEN m.nameVerified=1 AND m.displayName<>'' THEN m.displayName ELSE COALESCE((SELECT realName FROM heritage_profiles WHERE userId=m.userId),'未填写实名') END AS name,
        m.organizationId,o.name AS organizationName,m.departmentId,COALESCE(d.name,'') AS departmentName,
        m.role,m.startedAt,m.endedAt,e.id AS evaluationId,e.periodStart,e.periodEnd,e.rating,e.comment,
        COALESCE((SELECT realName FROM heritage_profiles WHERE userId=e.teacherId),'未填写实名') AS teacherName,e.updatedAt
      FROM heritage_memberships m JOIN users u ON u.id=m.userId
      JOIN heritage_organizations o ON o.id=m.organizationId
      LEFT JOIN heritage_departments d ON d.id=m.departmentId
      LEFT JOIN heritage_evaluations e ON e.id=(
        SELECT candidate.id FROM heritage_evaluations candidate
        WHERE candidate.membershipId=m.id AND candidate.periodStart<=? AND candidate.periodEnd>=?
        ORDER BY candidate.periodEnd DESC,candidate.updatedAt DESC,candidate.id DESC LIMIT 1
      )
      LEFT JOIN users t ON t.id=e.teacherId
      WHERE substr(m.startedAt,1,10)<=? AND (m.endedAt IS NULL OR substr(m.endedAt,1,10)>=?)
        AND (? IS NULL OR m.organizationId=?) AND (? IS NULL OR m.departmentId=?)
      ORDER BY o.name,departmentName,name,m.startedAt,m.id
    `).all(periodEnd, periodStart, periodEnd, periodStart, organizationId, organizationId, departmentId, departmentId) as any[];
    const rows: EvaluationReportRow[] = members.map(m => ({
      membershipId: m.membershipId, userId: this.access.personRef(m.userId), name: m.name,
      organizationId: m.organizationId, organizationName: m.organizationName,
      departmentId: m.departmentId, departmentName: m.departmentName,
      role: m.role, startedAt: m.startedAt, endedAt: m.endedAt,
      evaluation: m.evaluationId ? { id: m.evaluationId, periodStart: m.periodStart, periodEnd: m.periodEnd, rating: m.rating, comment: m.comment, teacherName: m.teacherName, updatedAt: m.updatedAt } : null,
    }));
    const archiveRows = this.access.db.prepare(`
      SELECT p.id AS personId,p.name,o.name AS organizationName,COALESCE(d.name,'') AS departmentName,
        p.roleTitle,p.termLabel,e.id AS ratingId,e.rating,COALESCE((SELECT realName FROM heritage_profiles WHERE userId=e.teacherId),'未填写实名') AS teacherName,e.updatedAt
      FROM heritage_archived_people p JOIN heritage_organizations o ON o.id=p.organizationId
      LEFT JOIN heritage_departments d ON d.id=p.departmentId
      LEFT JOIN heritage_archived_evaluations e ON e.personId=p.id LEFT JOIN users t ON t.id=e.teacherId
      WHERE (? IS NULL OR p.organizationId=?) AND (? IS NULL OR p.departmentId=?)
      ORDER BY o.name,departmentName,p.name,p.id,e.updatedAt DESC,e.id DESC
    `).all(organizationId, organizationId, departmentId, departmentId) as any[];
    const archives: ArchiveEvaluationReportRow[] = [];
    const profiles = new Map<string, ArchiveEvaluationReportRow>();
    for (const a of archiveRows) {
      let profile = profiles.get(a.personId);
      if (!profile) {
        profile = { personId: a.personId, name: a.name, organizationName: a.organizationName, departmentName: a.departmentName, roleTitle: a.roleTitle, termLabel: a.termLabel, ratings: [] };
        profiles.set(a.personId, profile);
        archives.push(profile);
      }
      if (a.ratingId) profile.ratings.push({ rating: a.rating, teacherName: a.teacherName, updatedAt: a.updatedAt });
    }
    const evaluated = rows.filter(r => r.evaluation !== null).length;
    return { ...filter,
      organizationName: organizationId ? (this.access.organization(organizationId) as any).name : "全部组织",
      departmentName: departmentId ? this.access.department(departmentId).name : "全部部门",
      rows, archives, total: rows.length, evaluated, missing: rows.length - evaluated,
    };
  }
  preview(user: string, query: unknown) {
    this.requireTeacher(user);
    return this.access.db.transaction(() => this.build(query))();
  }
  create(user: string, value: unknown): SavedEvaluationReport {
    this.requireTeacher(user);
    const { allowIncomplete, ...filter } = object(value, [...filterKeys, "allowIncomplete"]);
    if (allowIncomplete !== undefined && typeof allowIncomplete !== "boolean") fail(400, "漏评确认状态无效");
    return this.access.db.transaction(() => {
      const preview = this.build(filter);
      if (!preview.rows.length && !preview.archives.length) fail(400, "所选范围没有可导出的成员或历史档案");
      if (preview.missing && allowIncomplete !== true) fail(409, "仍有任职未评价，请明确确认后生成报告");
      const report = { ...preview, id: id(), createdAt: now(), teacherName: this.access.realName(user) };
      this.access.db.prepare("INSERT INTO heritage_evaluation_reports(id,teacherId,createdAt,snapshot,privacyVersion) VALUES (?,?,?,?,1)").run(report.id, user, report.createdAt, JSON.stringify(report));
      return report;
    })();
  }
  list(user: string, query: Record<string, unknown>) {
    this.requireTeacher(user);
    const { limit, offset } = page(query);
    return (this.access.db.prepare("SELECT snapshot FROM heritage_evaluation_reports WHERE teacherId=? ORDER BY createdAt DESC,id DESC LIMIT ? OFFSET ?").all(user, limit, offset) as Array<{ snapshot: string }>).map(row => {
      const { rows, archives, ...summary } = JSON.parse(row.snapshot) as SavedEvaluationReport;
      return {...summary,teacherName:this.access.realName(user)};
    });
  }
  detail(user: string, reportId: string): SavedEvaluationReport {
    this.requireTeacher(user);
    const report = this.access.db.prepare("SELECT snapshot,privacyVersion FROM heritage_evaluation_reports WHERE id=? AND teacherId=?").get(text(reportId), user) as { snapshot: string;privacyVersion:number } | undefined;
    if (!report) fail(404, "报告不存在或无权查看");
    const snapshot=JSON.parse(report.snapshot) as SavedEvaluationReport;
    if(report.privacyVersion===1) return snapshot;
    // Rehydrate legacy identity labels from current heritage names, never users.name.
    snapshot.teacherName=this.access.realName(user);
    snapshot.rows=snapshot.rows.map(row=>{
      const m=this.access.db.prepare('SELECT userId FROM heritage_memberships WHERE id=?').get(row.membershipId) as any;
      if(m) { row.userId=this.access.personRef(m.userId); row.name=this.access.realName(m.userId); }
      if(row.evaluation) {
        const e=this.access.db.prepare('SELECT teacherId FROM heritage_evaluations WHERE id=?').get(row.evaluation.id) as any;
        row.evaluation.teacherName=e?this.access.realName(e.teacherId):'未填写实名';
      }
      return row;
    });
    for(const archive of snapshot.archives) for(const rating of archive.ratings) rating.teacherName='指导教师';
    return this.access.present(user,snapshot);
  }
  membership(user: string, membershipId: string) {
    this.requireTeacher(user);
    const membership = this.access.db.prepare("SELECT m.*,COALESCE(NULLIF(m.displayName,''),u.name) AS name FROM heritage_memberships m JOIN users u ON u.id=m.userId WHERE m.id=?").get(text(membershipId));
    if (!membership) fail(404, "任职不存在");
    return this.access.present(user,{ ...membership, canViewTimeline: true });
  }
}
