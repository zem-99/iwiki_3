import type { PartyAccess } from "./access.js";
import { fail, hours, object, POLITICAL_STATUSES, text } from "./contracts.js";
import { gradeGraduated } from "./members.js";

const MONTH_MS = 30 * 24 * 3600 * 1000;

/** 培养进度统计：只认 approved 记录；阶段阈值来自 party_stage_config。 */
export class PartyStats {
  constructor(private access: PartyAccess) {}
  get db() {
    return this.access.db;
  }

  private stageConfig(stage: string) {
    return this.db
      .prepare("SELECT * FROM party_stage_config WHERE stage=?")
      .get(stage) as any;
  }

  stageConfigs(user: string) {
    this.access.requireTeacher(user);
    return this.db.prepare("SELECT * FROM party_stage_config ORDER BY stage").all();
  }

  updateStageConfig(user: string, value: unknown) {
    this.access.requireTeacher(user);
    const b = object(value, ["stage", "studyHours", "volunteerHours", "cultureMonths"]);
    const stage = choiceStage(b.stage);
    const study = hours(b.studyHours);
    const volunteer = hours(b.volunteerHours);
    const months = b.cultureMonths;
    if (
      typeof months !== "number" ||
      !Number.isInteger(months) ||
      months < 0 ||
      months > 120
    )
      fail(400, "培养月数需为 0-120 的整数");
    this.db
      .prepare(
        `INSERT INTO party_stage_config(stage,studyHours,volunteerHours,cultureMonths,updatedBy,updatedAt)
         VALUES (?,?,?,?,?,?)
         ON CONFLICT(stage) DO UPDATE SET studyHours=excluded.studyHours,volunteerHours=excluded.volunteerHours,cultureMonths=excluded.cultureMonths,updatedBy=excluded.updatedBy,updatedAt=excluded.updatedAt`,
      )
      .run(stage, study, volunteer, months, user, new Date().toISOString());
    return this.stageConfig(stage);
  }

  /** 成员统计汇总：学时/志愿时合计、待审数、时间节点里程碑与阶段进度。 */
  memberStats(user: string, targetUserId: string) {
    this.access.requireViewTimeline(user, targetUserId);
    const membership = this.access.membership(targetUserId);
    const sums = this.db
      .prepare(
        `SELECT
          ROUND(COALESCE(sum(CASE WHEN recordType='study' AND status='approved' THEN hours END),0),1) AS studyHours,
          ROUND(COALESCE(sum(CASE WHEN recordType='volunteer' AND status='approved' THEN hours END),0),1) AS volunteerHours,
          (SELECT count(*) FROM party_records WHERE userId=? AND status='pending') AS pendingCount,
          (SELECT count(*) FROM party_records WHERE userId=? AND status='approved') AS approvedCount
         FROM party_records WHERE userId=?`,
      )
      .get(targetUserId, targetUserId, targetUserId) as any;
    const milestones: Record<string, string> = {};
    for (const row of this.db
      .prepare(
        `SELECT milestoneType,min(occurredAt) AS date FROM party_records
         WHERE userId=? AND recordType='milestone' AND status='approved' AND milestoneType IS NOT NULL
         GROUP BY milestoneType`,
      )
      .all(targetUserId) as any[])
      milestones[row.milestoneType] = row.date;
    const stage = membership?.politicalStatus ?? null;
    const progress = this.progress(stage, stage ? this.stageConfig(stage) : null, sums, milestones["确定为入党积极分子"] ?? null);
    return {
      studyHours: sums.studyHours,
      volunteerHours: sums.volunteerHours,
      pendingCount: sums.pendingCount,
      approvedCount: sums.approvedCount,
      milestones,
      progress,
    };
  }

  /** 老师/管理员汇总：批量聚合，避免逐个成员请求；阈值与个人进度保持一致。 */
  cultivationSummary(user: string) {
    this.access.requireTeacher(user);
    const configs = new Map((this.db.prepare('SELECT * FROM party_stage_config').all() as any[]).map(c => [c.stage, c]));
    const rows = this.db.prepare(`
      SELECT m.userId,m.classId,m.memberType,m.politicalStatus,m.studentNo,m.verdict,
        COALESCE(NULLIF(p.realName,''),'未填写实名') AS name,c.grade,c.name AS className,
        COALESCE(r.studyHours,0) AS studyHours,COALESCE(r.volunteerHours,0) AS volunteerHours,r.cultureStart
      FROM party_members m JOIN party_classes c ON c.id=m.classId
      LEFT JOIN party_profiles p ON p.userId=m.userId
      LEFT JOIN (
        SELECT userId,
          ROUND(SUM(CASE WHEN recordType='study' THEN hours ELSE 0 END),1) AS studyHours,
          ROUND(SUM(CASE WHEN recordType='volunteer' THEN hours ELSE 0 END),1) AS volunteerHours,
          MIN(CASE WHEN recordType='milestone' AND milestoneType='确定为入党积极分子' THEN occurredAt END) AS cultureStart
        FROM party_records WHERE status='approved' GROUP BY userId
      ) r ON r.userId=m.userId
      WHERE m.endedAt IS NULL
      ORDER BY c.grade DESC,c.sortOrder,c.name,m.studentNo,m.userId
    `).all() as any[];
    return {
      generatedAt: new Date().toISOString(),
      items: rows.map(({ cultureStart, ...row }) => {
        const progress = this.progress(row.politicalStatus, configs.get(row.politicalStatus), row, cultureStart ?? null);
        const eligibility = !progress.configured ? 'unconfigured' :
          progress.study!.value >= progress.study!.target && progress.volunteer!.value >= progress.volunteer!.target &&
          (progress.culture!.targetMonths === 0 || (progress.culture!.months !== null && progress.culture!.months >= progress.culture!.targetMonths)) ? 'eligible' : 'incomplete';
        return { ...row, graduated: gradeGraduated(row.grade), progress, eligibility };
      }),
    };
  }

  private progress(stage: string | null, config: any, sums: { studyHours: number; volunteerHours: number }, cultureStart: string | null) {
    const months = cultureStart ? Math.max(0, Math.floor((Date.now() - new Date(cultureStart).getTime()) / MONTH_MS)) : null;
    return {
      configured: !!config,
      stage,
      study: config ? { value: sums.studyHours, target: config.studyHours as number } : null,
      volunteer: config ? { value: sums.volunteerHours, target: config.volunteerHours as number } : null,
      culture: config ? { startedAt: cultureStart, months, targetMonths: config.cultureMonths as number } : null,
    };
  }
}

function choiceStage(value: unknown): string {
  const stage = text(value, 20);
  if (!POLITICAL_STATUSES.includes(stage as any) || stage === "共青团员")
    fail(400, "阶段无效（共青团员无需配置要求）");
  return stage;
}
