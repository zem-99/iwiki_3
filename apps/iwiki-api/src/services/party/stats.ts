import type { PartyAccess } from "./access.js";
import { fail, hours, object, POLITICAL_STATUSES, text } from "./contracts.js";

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
          COALESCE(sum(CASE WHEN recordType='study' AND status='approved' THEN hours END),0) AS studyHours,
          COALESCE(sum(CASE WHEN recordType='volunteer' AND status='approved' THEN hours END),0) AS volunteerHours,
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
    let progress: {
      configured: boolean;
      stage: string | null;
      study: { value: number; target: number } | null;
      volunteer: { value: number; target: number } | null;
      culture: { startedAt: string | null; months: number | null; targetMonths: number } | null;
    } = { configured: false, stage: null, study: null, volunteer: null, culture: null };
    if (membership) {
      const stage = membership.politicalStatus;
      const config = this.stageConfig(stage);
      progress.stage = stage;
      if (config) {
        const cultureStart = milestones["确定为入党积极分子"] ?? null;
        const monthsElapsed = cultureStart
          ? Math.max(0, Math.floor((Date.now() - new Date(cultureStart).getTime()) / MONTH_MS))
          : null;
        progress = {
          configured: true,
          stage,
          study: { value: sums.studyHours, target: config.studyHours },
          volunteer: { value: sums.volunteerHours, target: config.volunteerHours },
          culture: { startedAt: cultureStart, months: monthsElapsed, targetMonths: config.cultureMonths },
        };
      }
    }
    return {
      studyHours: sums.studyHours,
      volunteerHours: sums.volunteerHours,
      pendingCount: sums.pendingCount,
      approvedCount: sums.approvedCount,
      milestones,
      progress,
    };
  }
}

function choiceStage(value: unknown): string {
  const stage = text(value, 20);
  if (!POLITICAL_STATUSES.includes(stage as any) || stage === "共青团员")
    fail(400, "阶段无效（共青团员无需配置要求）");
  return stage;
}
