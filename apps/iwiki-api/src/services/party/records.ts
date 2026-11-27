import type { PartyAccess } from "./access.js";
import {
  choice,
  date,
  fail,
  hours,
  id,
  MILESTONE_STAGE,
  MILESTONE_TYPES,
  nullable,
  object,
  now,
  RECORD_TYPES,
  text,
  version,
  type RecordType,
} from "./contracts.js";
import type { PartyMessages } from "./messages.js";

const MAX_CONTENT = 2000;

/**
 * 党团事务记录（时间节点/学时活动/志愿活动）与审批流。
 * - 普通成员提交 → 本班团支书审批（无团支书时通知老师）；
 * - 团支书本人提交 → 指导老师审批；
 * - 已通过记录再编辑 → 回到待审（旧学时随之作废，统计只认 approved）；
 * - 团支书/老师代改成员记录 → 状态不变，留痕并通知本人；
 * - 时间节点通过审核 → 成员政治面貌自动推进。
 */
export class PartyRecords {
  constructor(
    private access: PartyAccess,
    private messages: PartyMessages,
    /** 删除记录后逐个清理磁盘附件；失败忽略，避免阻塞主流程。 */
    private unlinkFile: (fileId: string) => void = () => {},
  ) {}
  get db() {
    return this.access.db;
  }

  /** 提交记录后的审批通知路由：团支书提交→老师；成员提交→本班团支书（无则老师）。 */
  private notifyReviewers(record: any, submitterName: string) {
    const submitterRole = this.access.role(record.userId);
    const label =
      record.recordType === "milestone"
        ? `时间节点「${record.milestoneType}」`
        : record.recordType === "study"
          ? `学时活动「${record.title}」`
          : `志愿活动「${record.title}」`;
    if (submitterRole === "secretary" || submitterRole === "teacher" || record.recordType === "milestone") {
      this.messages.sendToTeachers(
        "record.pending",
        `团支书${submitterName}提交了${label}待审`,
        "请到党务板块审核。",
        { type: "member", id: record.userId },
      );
      return;
    }
    const secretary = this.db
      .prepare(
        "SELECT userId FROM party_members WHERE classId=? AND memberType='secretary' AND endedAt IS NULL",
      )
      .get(record.classId) as any;
    if (secretary) {
      this.messages.send(
        secretary.userId,
        "record.pending",
        `${submitterName}提交了${label}待审`,
        "请到其时间线审核。",
        { type: "member", id: record.userId },
      );
    } else {
      this.messages.sendToTeachers(
        "record.pending",
        `${submitterName}提交了${label}待审（该班暂无团支书）`,
        "请到党务板块审核。",
        { type: "member", id: record.userId },
      );
    }
  }

  /** 按 PRD 校验三种记录类型的必填组合并归一化字段。 */
  private normalizeFields(body: Record<string, any>): {
    occurredAt: string;
    milestoneType: string | null;
    title: string;
    location: string;
    content: string;
    hours: number | null;
    orgName: string;
    witness: string;
  } {
    const occurredAt = date(body.occurredAt);
    const content = nullable(body.content, MAX_CONTENT) ?? "";
    if (body.recordType === "milestone") {
      return {
        occurredAt,
        milestoneType: choice(body.milestoneType, MILESTONE_TYPES),
        title: "",
        location: "",
        content,
        hours: null,
        orgName: "",
        witness: "",
      };
    }
    if (body.recordType === "study") {
      return {
        occurredAt,
        milestoneType: null,
        title: text(body.title, 100),
        location: nullable(body.location, 100) ?? "",
        content,
        hours: hours(body.hours),
        orgName: "",
        witness: nullable(body.witness, 100) ?? "",
      };
    }
    return {
      occurredAt,
      milestoneType: null,
      title: text(body.title, 100),
      location: "",
      content,
      hours: hours(body.hours),
      orgName: text(body.orgName, 100),
      witness: nullable(body.witness, 100) ?? "",
    };
  }

  create(user: string, value: unknown) {
    this.access.user(user);
    const membership = this.access.membership(user);
    if (!membership) fail(403, "加入行政班后才能记录党团事务");
    const b = object(value, [
      "recordType",
      "occurredAt",
      "milestoneType",
      "title",
      "location",
      "content",
      "hours",
      "orgName",
      "witness",
    ]);
    const recordType = choice(b.recordType, RECORD_TYPES) as RecordType;
    const fields = this.normalizeFields(b);
    const recordId = id();
    const ts = now();
    this.db
      .prepare(
        `INSERT INTO party_records(id,userId,classId,recordType,occurredAt,milestoneType,title,location,content,hours,orgName,witness,status,submittedBy,createdAt,updatedAt)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'pending', ?,?,?)`,
      )
      .run(
        recordId,
        user,
        membership.classId,
        recordType,
        fields.occurredAt,
        fields.milestoneType,
        fields.title,
        fields.location,
        fields.content,
        fields.hours,
        fields.orgName,
        fields.witness,
        user,
        ts,
        ts,
      );
    this.notifyReviewers(
      this.access.record(recordId),
      this.access.user(user).name,
    );
    return this.access.record(recordId);
  }

  /** 个人时间线。可见性：本人、老师、团支书（PRD：团支书可见所有人时间线）。 */
  timeline(user: string, targetUserId: string) {
    this.access.requireViewTimeline(user, targetUserId);
    const person = this.access.targetUser(targetUserId);
    const items = this.db
      .prepare(
        `SELECT r.*,COALESCE(NULLIF(p.realName,''),'未填写实名') AS submitterName FROM party_records r
         LEFT JOIN party_profiles p ON p.userId=r.submittedBy
         WHERE r.userId=? ORDER BY r.occurredAt DESC, r.createdAt DESC`,
      )
      .all(targetUserId) as any[];
    const fileCounts = new Map<string, number>(
      (
        this.db
          .prepare(
            "SELECT recordId,count(*) AS n FROM party_record_files GROUP BY recordId",
          )
          .all() as any[]
      ).map((r) => [r.recordId, r.n]),
    );
    return {
      user: { id: person.id, name: person.name },
      items: items.map((r) => ({
        ...r,
        fileCount: fileCounts.get(r.id) ?? 0,
        canDecide: this.access.canDecide(user, r),
        canManage: this.access.canManageRecord(user, r),
      })),
    };
  }

  /** 待审队列：团支书=本班成员提交；老师=全部（不含自己）。 */
  pendingQueue(user: string) {
    this.access.user(user);
    const teacher = this.access.teacher(user);
    const secretaryClassIds = this.access.secretaryClassIds(user);
    if (!teacher && secretaryClassIds.length === 0)
      fail(403, "只有团支书或指导老师可以查看待审记录");
    const rows = this.db
      .prepare(
        `SELECT r.*,COALESCE(NULLIF(p.realName,''),'未填写实名') AS submitterName,c.grade,c.name AS className FROM party_records r
         LEFT JOIN party_profiles p ON p.userId=r.userId JOIN party_classes c ON c.id=r.classId
         WHERE r.status='pending' ORDER BY r.createdAt,r.id`,
      )
      .all() as any[];
    return rows.filter((r) => this.access.canDecide(user, r));
  }

  /** 编辑记录。本人编辑已通过/已驳回记录会重新提交审核；代改留痕并通知。 */
  update(user: string, recordId: string, value: unknown) {
    const record = this.access.record(recordId);
    this.access.requireManageRecord(user, record);
    const b = object(value, [
      "occurredAt",
      "milestoneType",
      "title",
      "location",
      "content",
      "hours",
      "orgName",
      "witness",
      "expectedVersion",
    ]);
    const expected = version(b.expectedVersion);
    if (record.version !== expected) fail(409, "记录已变化，请刷新后重试");
    const merged = {
      recordType: record.recordType,
      occurredAt: b.occurredAt ?? record.occurredAt,
      milestoneType: b.milestoneType ?? record.milestoneType,
      title: b.title ?? record.title,
      location: b.location ?? record.location,
      content: b.content ?? record.content,
      hours: b.hours ?? record.hours,
      orgName: b.orgName ?? record.orgName,
      witness: b.witness ?? record.witness,
    };
    const fields = this.normalizeFields(merged);
    if (record.recordType !== "milestone" && !fields.title)
      fail(400, "请填写活动名称");
    const isOwner = record.userId === user;
    const resubmit = isOwner && record.status !== "pending";
    this.db
      .prepare(
        `UPDATE party_records SET occurredAt=?,milestoneType=?,title=?,location=?,content=?,hours=?,orgName=?,witness=?,
          status=?,reviewerId=NULL,reviewedAt=NULL,reviewNote='',version=version+1,updatedAt=? WHERE id=?`,
      )
      .run(
        fields.occurredAt,
        fields.milestoneType,
        fields.title,
        fields.location,
        fields.content,
        fields.hours,
        fields.orgName,
        fields.witness,
        resubmit ? "pending" : record.status,
        now(),
        recordId,
      );
    if (isOwner && resubmit) {
      this.notifyReviewers(this.access.record(recordId), this.access.user(user).name);
    } else if (!isOwner) {
      this.messages.send(
        record.userId,
        "record.edited",
        `你的${record.recordType === "milestone" ? "时间节点" : record.recordType === "study" ? "学时活动" : "志愿活动"}记录被更新`,
        "如改动有误请联系团支书或指导老师。",
        { type: "record", id: recordId },
      );
      this.access.audit(user, "record.edit", "record", recordId, {
        before: {
          occurredAt: record.occurredAt,
          title: record.title,
          hours: record.hours,
          content: record.content,
        },
        after: fields,
      });
    }
    return this.access.record(recordId);
  }

  /** 审批。通过的时间节点自动推进成员政治面貌。 */
  decide(user: string, recordId: string, value: unknown) {
    const record = this.access.record(recordId);
    this.access.requireDecide(user, record);
    const b = object(value, ["decision", "reviewNote"]);
    const decision = choice(b.decision, ["approved", "rejected"]);
    const reviewNote = nullable(b.reviewNote, 300) ?? "";
    if (decision === "rejected" && !reviewNote) fail(400, "驳回需填写意见");
    const updated = this.db.transaction(() => {
      this.db
        .prepare(
          "UPDATE party_records SET status=?,reviewerId=?,reviewedAt=?,reviewNote=?,version=version+1,updatedAt=? WHERE id=?",
        )
        .run(decision, user, now(), reviewNote, now(), recordId);
      if (decision === "approved" && record.recordType === "milestone") {
        const stage = MILESTONE_STAGE[record.milestoneType as keyof typeof MILESTONE_STAGE];
        if (stage) {
          const membership = this.access.membership(record.userId);
          if (membership && membership.politicalStatus !== stage) {
            this.db
              .prepare(
                "UPDATE party_members SET politicalStatus=?,version=version+1,updatedAt=? WHERE id=?",
              )
              .run(stage, now(), membership.id);
            this.access.audit(user, "member.stage", "member", membership.id, {
              from: membership.politicalStatus,
              to: stage,
              recordId,
            });
          }
        }
      }
      return this.access.record(recordId);
    })();
    const kind =
      record.recordType === "milestone"
        ? "时间节点"
        : record.recordType === "study"
          ? "学时活动"
          : "志愿活动";
    this.messages.send(
      record.userId,
      "record.decided",
      decision === "approved"
        ? `你的${kind}「${record.title || record.milestoneType}」已通过审核`
        : `你的${kind}「${record.title || record.milestoneType}」被驳回`,
      decision === "approved" ? "" : `意见：${reviewNote}`,
      { type: "record", id: recordId },
    );
    return updated;
  }

  /**
   * 推优材料报送的批量阶段确认（B 线唯一可用入口）。
   *
   * PRD 0.3 契约写明「禁止 B 直接修改 A 的数据表」，所以材料报送不自己写 SQL，
   * 一律调这里。语义等价于「团支书给自己名下这条『确定为入党积极分子』点通过」：
   * 落一条 approved 里程碑（带 sourceSubmissionId 溯源）→ 推进政治面貌 →
   * 关掉他待审的线上申请 → 通知本人。
   */
  applyStageForMembers(
    actor: string,
    targets: { userId: string }[],
    occurredAt: string,
    submissionId: string,
    stage: string = "入党积极分子",
  ): number {
    const milestoneType = `确定为${stage}`;
    const insert = this.db.prepare(
      `INSERT INTO party_records(id,userId,classId,recordType,occurredAt,milestoneType,title,location,content,
         status,submittedBy,reviewerId,reviewedAt,reviewNote,version,createdAt,updatedAt,sourceSubmissionId)
       VALUES (?,?,?,'milestone',?,?,'支部推优材料报送','','', 'approved',?,?,?,'材料报送提交时自动确认',1,?,?,?)`,
    );
    let written = 0;
    const result = this.db.transaction(() => {
      for (const target of targets) {
        const membership = this.access.membership(target.userId);
        if (!membership) continue;
        const exists = this.db
          .prepare(
            `SELECT 1 FROM party_records WHERE userId=? AND recordType='milestone'
               AND milestoneType=? AND status='approved' LIMIT 1`,
          )
          .get(target.userId, milestoneType);
        if (exists) continue;
        insert.run(
          id(),
          target.userId,
          membership.classId,
          occurredAt,
          milestoneType,
          actor,
          actor,
          occurredAt,
          now(),
          now(),
          submissionId,
        );
        const nextStage = MILESTONE_STAGE[milestoneType as keyof typeof MILESTONE_STAGE];
        if (nextStage && membership.politicalStatus !== nextStage) {
          this.db
            .prepare("UPDATE party_members SET politicalStatus=?,version=version+1,updatedAt=? WHERE id=?")
            .run(nextStage, now(), membership.id);
          this.access.audit(actor, "member.stage", "member", membership.id, {
            from: membership.politicalStatus,
            to: nextStage,
            via: "party_report",
            submissionId,
          });
        }
        this.db
          .prepare(
            `UPDATE party_applications SET status='approved',decidedBy=?,decidedAt=?,decisionNote=?,version=version+1
             WHERE userId=? AND classId=? AND status='pending'`,
          )
          .run(actor, now(), "支部推优材料报送时确认", target.userId, membership.classId);
        this.messages.send(
          target.userId,
          "report.confirmed",
          `你的${stage}申请已确认`,
          `经支部推优大会表决并报送，${occurredAt} 确定为${stage}。`,
          { type: "member", id: target.userId },
        );
        written += 1;
      }
      return written;
    })();
    return result;
  }

  /**
   * 撤回某次报送写出的阶段（老师退回补正时调用）：删里程碑、必要时回退政治面貌、申请回到待审。
   * 只有「本批次写出的」记录会被动到，别人另经审核的同阶段记录不受影响。
   */
  rollbackStageForSubmission(actor: string, submissionId: string): number {
    const rows = this.db
      .prepare(
        "SELECT id,userId,milestoneType FROM party_records WHERE sourceSubmissionId=? AND recordType='milestone'",
      )
      .all(submissionId) as { id: string; userId: string; milestoneType: string }[];
    if (!rows.length) return 0;
    return this.db.transaction(() => {
      const ts = now();
      for (const row of rows) {
        this.db.prepare("DELETE FROM party_records WHERE id=?").run(row.id);
        const remain = this.db
          .prepare(
            `SELECT 1 FROM party_records WHERE userId=? AND recordType='milestone'
               AND milestoneType=? AND status='approved' LIMIT 1`,
          )
          .get(row.userId, row.milestoneType);
        if (!remain) {
          const stage = MILESTONE_STAGE[row.milestoneType as keyof typeof MILESTONE_STAGE];
          if (stage)
            this.db
              .prepare(
                "UPDATE party_members SET politicalStatus='共青团员',version=version+1,updatedAt=? WHERE userId=? AND endedAt IS NULL AND politicalStatus=?",
              )
              .run(ts, row.userId, stage);
        }
        this.db
          .prepare(
            `UPDATE party_applications SET status='pending',decidedBy=NULL,decidedAt=NULL,decisionNote='',version=version+1
             WHERE userId=? AND status='approved' AND decisionNote='支部推优材料报送时确认'`,
          )
          .run(row.userId);
        this.messages.send(
          row.userId,
          "report.returned",
          "推优材料被退回，阶段确认已撤回",
          "党务老师退回了本批次材料，相关确认将重新审核。",
          { type: "member", id: row.userId },
        );
        this.access.audit(actor, "member.stage.rollback", "member", row.userId, {
          submissionId,
          milestoneType: row.milestoneType,
        });
      }
      return rows.length;
    })();
  }

  /** 删除：本人限待审记录；团支书/老师范围内可删并留痕通知。 */
  remove(user: string, recordId: string, expectedVersion: number) {
    const record = this.access.record(recordId);
    const isOwner = record.userId === user;
    if (isOwner && !this.access.teacher(user)) {
      if (record.status !== "pending")
        fail(409, "已审核的记录不能自行删除，请联系团支书或指导老师");
    } else {
      this.access.requireManageRecord(user, record);
    }
    if (record.version !== expectedVersion) fail(409, "记录已变化，请刷新后重试");
    let fileIds: string[] = [];
    this.db.transaction(() => {
      fileIds = (
        this.db
          .prepare("SELECT id FROM party_record_files WHERE recordId=?")
          .all(recordId) as any[]
      ).map((r) => r.id);
      this.db.prepare("DELETE FROM party_record_files WHERE recordId=?").run(recordId);
      this.db.prepare("DELETE FROM party_records WHERE id=?").run(recordId);
      if (!isOwner) {
        this.access.audit(user, "record.remove", "record", recordId, {
          title: record.title,
          recordType: record.recordType,
          ownerUserId: record.userId,
        });
        this.messages.send(
          record.userId,
          "record.edited",
          "你的一条党团事务记录被删除",
          "如有疑问请联系团支书或指导老师。",
          null,
        );
      }
    })();
    for (const fileId of fileIds) {
      try {
        this.unlinkFile(fileId);
      } catch {
        /* 磁盘清理失败不回滚已确认的删除，遗留文件可在运维时回收 */
      }
    }
    return { ok: true };
  }
}
