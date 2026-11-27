import type { PartyAccess } from "./access.js";
import { fail, id, now, nullable, object, text, version } from "./contracts.js";
import type { PartyMessages } from "./messages.js";
import type { PartyReportFiles } from "./report-files.js";
import { materialsZipName, meetingDocxName, personalDocxName } from "./report-names.js";
import type { PartySignatures } from "./signature.js";

/**
 * 推优材料报送（PRD 第二章，B 线）。
 *
 * 状态机：draft（自动保存）→ submitted（提交给老师，同时按「甲」方案写入 A 线状态）
 *        → archived（老师归档，此后才合成林老师签名）/ returned（老师退回补正，可改后重提）。
 *
 * 与其它线的边界（PRD 0.3 契约）：
 * - A 线：本文件里的 `applyStageToMembers()` 是 `batchConfirmOrApplyStage(memberIds,stage,date)`
 *   的本地实现，A 线提供真实实现后只需替换这一个方法；
 * - C 线：Word 渲染 / 白底化 / 图片排版 / 打包全部走 `PartyReportEngine` 接口，
 *   当前 `UnavailableEngine` 直接返回「敬请期待」，接上后只换实现。
 */

/** 本次推优的落点阶段（PRD 2.x：团组织推优入党积极分子）。 */
export const REPORT_STAGE = "入党积极分子" as const;
/** 会议有效性门槛：出席团员 ≥ 团员总数 × 2/3（PRD 2.1 Step1）。 */
const QUORUM_DENOMINATOR = 3;
const QUORUM_NUMERATOR = 2;

export type ReportStatus = "draft" | "submitted" | "returned" | "archived";

/** C 线引擎的接入点。现在一律「敬请期待」，不做任何假文档。 */
export interface PartyReportEngine {
  readonly ready: boolean;
  /** 生成会议登记表 / 个人推优表 / 按班打包：一律返回 null 表示未接入 */
  render(): Promise<never>;
}

export class UnavailableEngine implements PartyReportEngine {
  readonly ready = false;
  async render(): Promise<never> {
    fail(501, "在线生成与打包正在接入中，敬请期待");
  }
}

/** 当前学年学期（9 月开学，2 月下学期），形如 2026-2027-1。 */
export function termOf(date = new Date()): string {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const start = month >= 8 ? year : year - 1;
  return `${start}-${start + 1}-${month >= 2 && month < 8 ? 2 : 1}`;
}

function classLabel(row: { grade: string; name: string }) {
  return `${row.grade}${row.name}`;
}

export class PartyReport {
  constructor(
    private access: PartyAccess,
    private messages: PartyMessages,
    private signatures: PartySignatures,
    private files: PartyReportFiles,
    private engine: PartyReportEngine,
  ) {}

  get db() {
    return this.access.db;
  }

  /** 文档引擎（C 线）是否已接入：前端据此把生成/预览/下载显示为「敬请期待」。 */
  get engineReady() {
    return this.engine.ready;
  }

  /** 团支书在本班的报送权；老师不在此列（老师只读、归档、提醒）。 */
  private secretaryClassId(user: string, classId?: unknown) {
    const mine = this.access.secretaryClassIds(user);
    if (!mine.length) fail(403, "只有团支书可以填报本班材料");
    if (classId == null || classId === "") {
      if (mine.length > 1) fail(400, "请先选择班级");
      return mine[0];
    }
    const target = text(classId, 100);
    if (!mine.includes(target)) fail(403, "只能填报本班材料");
    return target;
  }

  private submissionRow(user: string, submissionId: string) {
    const row = this.db
      .prepare("SELECT * FROM party_submissions WHERE id=?")
      .get(submissionId) as any;
    if (!row) fail(404, "报送批次不存在");
    if (this.access.teacher(user)) return row;
    if (!this.access.secretaryClassIds(user).includes(row.classId))
      fail(403, "无权操作该报送批次");
    return row;
  }

  private membersOf(submissionId: string) {
    return this.db
      .prepare(
        `SELECT sm.userId,sm.votes,sm.applyMode,sm.stage,sm.passed,
                COALESCE(NULLIF(p.realName,''),'未填写实名') AS name,
                m.studentNo,m.politicalStatus
         FROM party_submission_members sm
         JOIN party_members m ON m.userId=sm.userId AND m.endedAt IS NULL
         LEFT JOIN party_profiles p ON p.userId=sm.userId
         WHERE sm.submissionId=?
         ORDER BY name`,
      )
      .all(submissionId) as any[];
  }

  private filesOf(submissionId: string) {
    return this.db
      .prepare(
        `SELECT id,kind,ownerUserId,name,sizeBytes,createdAt FROM party_submission_files
         WHERE submissionId=? ORDER BY createdAt`,
      )
      .all(submissionId) as any[];
  }

  private dto(row: any) {
    const klass = this.db
      .prepare("SELECT grade,name FROM party_classes WHERE id=?")
      .get(row.classId) as { grade: string; name: string } | undefined;
    return {
      id: row.id,
      classId: row.classId,
      classLabel: klass ? classLabel(klass) : row.classId,
      term: row.term,
      meetingAt: row.meetingAt,
      meetingPlace: row.meetingPlace,
      memberTotal: row.memberTotal,
      attendCount: row.attendCount,
      newsText: row.newsText,
      status: row.status as ReportStatus,
      receiptNo: row.receiptNo ?? null,
      submittedAt: row.submittedAt ?? null,
      archivedAt: row.archivedAt ?? null,
      returnReason: row.returnReason ?? "",
      version: row.version,
      members: this.membersOf(row.id),
      files: this.files.list(row.id),
      /** 统一命名（PRD 2.1 ps2）：文档引擎接入后直接按这些名字产出文件 */
      names: {
        meeting: meetingDocxName(klass ? classLabel(klass) : row.classId, row.term),
        zip: materialsZipName(klass ? classLabel(klass) : row.classId, row.term),
        personal: this.membersOf(row.id).map((m) => ({
          userId: m.userId,
          name: personalDocxName(klass ? classLabel(klass) : row.classId, m.name, row.term),
        })),
      },
      engineReady: this.engine.ready,
    };
  }

  /** 团支书进「材料报送」的第一屏：班级、团员名单、申请联动状态、已有草稿。 */
  context(user: string, query: unknown) {
    const q = object(query, ["classId", "term"]);
    const classId = this.secretaryClassId(user, q.classId);
    const term = q.term ? text(q.term, 20) : termOf();
    const klass = this.access.class(classId);
    const submission = this.db
      .prepare("SELECT * FROM party_submissions WHERE classId=? AND term=?")
      .get(classId, term) as any;
    const roster = this.db
      .prepare(
        `SELECT m.userId,m.studentNo,m.politicalStatus,m.memberType,
                COALESCE(NULLIF(p.realName,''),'未填写实名') AS name
         FROM party_members m LEFT JOIN party_profiles p ON p.userId=m.userId
         WHERE m.classId=? AND m.endedAt IS NULL
         ORDER BY m.memberType='secretary' DESC, name`,
      )
      .all(classId) as any[];
    // 已提交本阶段线上申请（待审批）的成员 → 勾选后走「一键确认」；其余走「代发」
    const pending = new Set(
      (
        this.db
          .prepare(
            "SELECT userId FROM party_applications WHERE classId=? AND status='pending'",
          )
          .all(classId) as any[]
      ).map((r) => r.userId as string),
    );
    const chosen = new Map<string, any>(
      (submission ? this.membersOf(submission.id) : []).map((m) => [m.userId as string, m]),
    );
    return {
      term,
      termOptions: this.termOptions(),
      classes: this.access.secretaryClassIds(user).map((cid) => {
        const c = this.access.class(cid) as any;
        return { id: cid, label: classLabel(c) };
      }),
      classId,
      classLabel: classLabel(klass as any),
      memberTotal: roster.length,
      signature: this.signatures.state(user),
      // 团支书本人签名用于表格签字栏；老师签名在归档时才合成
      submission: submission ? this.dto(submission) : null,
      members: roster.map((m) => ({
        userId: m.userId,
        name: m.name,
        studentNo: m.studentNo,
        politicalStatus: m.politicalStatus,
        isSecretary: m.memberType === "secretary",
        // 只有「共青团员」可以被推优为入党积极分子
        eligible: m.politicalStatus === "共青团员",
        appliedStage: pending.has(m.userId) ? REPORT_STAGE : null,
        applyMode: pending.has(m.userId) ? "confirm" : "proxy",
        selected: chosen.has(m.userId),
        votes: chosen.get(m.userId)?.votes ?? 0,
        stage: REPORT_STAGE,
      })),
    };
  }

  private termOptions() {
    const current = termOf();
    const rows = this.db
      .prepare("SELECT DISTINCT term FROM party_submissions ORDER BY term DESC")
      .all() as { term: string }[];
    return [...new Set([current, ...rows.map((r) => r.term)])].slice(0, 8);
  }

  /** 草稿自动保存（Step1/Step2 每次改动都落库，防误退出）。 */
  saveDraft(user: string, value: unknown) {
    const b = object(value, [
      "classId",
      "term",
      "meetingAt",
      "meetingPlace",
      "memberTotal",
      "attendCount",
      "newsText",
      "members",
      "expectedVersion",
    ]);
    const classId = this.secretaryClassId(user, b.classId);
    const term = b.term ? text(b.term, 20) : termOf();
    const meetingAt = nullable(b.meetingAt, 20) ?? "";
    if (meetingAt && !/^\d{4}-\d{2}-\d{2}$/.test(meetingAt)) fail(400, "推优日期格式无效");
    const meetingPlace = nullable(b.meetingPlace, 120) ?? "";
    const newsText = nullable(b.newsText, 4000) ?? "";
    const count = (v: unknown, label: string) => {
      if (v == null || v === "") return 0;
      if (!Number.isSafeInteger(v) || Number(v) < 0 || Number(v) > 500)
        fail(400, `${label}无效`);
      return Number(v);
    };
    const memberTotal = count(b.memberTotal, "团员总数");
    const attendCount = count(b.attendCount, "出席人数");
    const members = Array.isArray(b.members) ? b.members : [];
    if (members.length > 500) fail(400, "推优人数超出上限");

    return this.db.transaction(() => {
      let row = this.db
        .prepare("SELECT * FROM party_submissions WHERE classId=? AND term=?")
        .get(classId, term) as any;
      if (row && (row.status === "submitted" || row.status === "archived"))
        fail(409, "已提交的材料不能再修改，请等待老师归档或退回");
      if (row && b.expectedVersion != null && version(b.expectedVersion) !== row.version)
        fail(409, "材料已在其他页面修改，请刷新后重试");
      const ts = now();
      if (!row) {
        row = {
          id: id(),
          classId,
          term,
          version: 1,
          status: "draft",
          createdAt: ts,
          updatedAt: ts,
        };
        this.db
          .prepare(
            `INSERT INTO party_submissions(id,classId,term,meetingAt,meetingPlace,memberTotal,attendCount,newsText,status,version,createdAt,updatedAt)
             VALUES (?,?,?,?,?,?,?,?,'draft',1,?,?)`,
          )
          .run(row.id, classId, term, meetingAt, meetingPlace, memberTotal, attendCount, newsText, ts, ts);
      } else {
        this.db
          .prepare(
            `UPDATE party_submissions SET meetingAt=?,meetingPlace=?,memberTotal=?,attendCount=?,newsText=?,
               status='draft',returnReason='',version=version+1,updatedAt=? WHERE id=?`,
          )
          .run(meetingAt, meetingPlace, memberTotal, attendCount, newsText, ts, row.id);
      }
      this.db.prepare("DELETE FROM party_submission_members WHERE submissionId=?").run(row.id);
      const insert = this.db.prepare(
        "INSERT OR REPLACE INTO party_submission_members(submissionId,userId,votes,applyMode,stage,passed) VALUES (?,?,?,?,?,NULL)",
      );
      const roster = new Set(
        (
          this.db
            .prepare("SELECT userId FROM party_members WHERE classId=? AND endedAt IS NULL")
            .all(classId) as any[]
        ).map((r) => r.userId as string),
      );
      for (const raw of members) {
        const m = object(raw, ["userId", "votes", "applyMode", "stage"]);
        const userId = text(m.userId, 100);
        if (!roster.has(userId)) fail(400, "推优对象必须是本班在任团员");
        const votes = count(m.votes, "票数");
        if (votes > attendCount && attendCount > 0) fail(400, "票数不能超过出席人数");
        const applyMode = m.applyMode === "proxy" ? "proxy" : "confirm";
        insert.run(row.id, userId, votes, applyMode, REPORT_STAGE);
      }
      return { submission: this.dto(this.db.prepare("SELECT * FROM party_submissions WHERE id=?").get(row.id)) };
    })();
  }

  /** 提交给老师：校验会议有效性 → 生成回执号 → 按「甲」写入 A 线状态 → 通知老师。 */
  submit(user: string, submissionId: string, value: unknown) {
    const b = object(value, ["note"]);
    const note = nullable(b.note, 500) ?? "";
    const row = this.submissionRow(user, submissionId);
    if (row.status === "submitted" || row.status === "archived")
      fail(409, "该批次已提交，请勿重复提交");
    const members = this.membersOf(row.id);
    if (!members.length) fail(400, "请先勾选至少一名推优对象");
    if (!row.meetingAt) fail(400, "请先填写推优时间");
    if (!row.attendCount) fail(400, "请先填写出席团员大会人数");
    if (row.memberTotal > 0) {
      const need = Math.ceil((row.memberTotal * QUORUM_NUMERATOR) / QUORUM_DENOMINATOR);
      if (row.attendCount < need)
        fail(400, `出席人数不足团员总数的 2/3（应到 ${row.memberTotal} 人，至少 ${need} 人），会议无效`);
      if (row.attendCount > row.memberTotal) fail(400, "出席人数不能超过团员总数");
    }
    const receiptNo = this.nextReceiptNo(row.term);

    const result = this.db.transaction(() => {
      const ts = now();
      this.db
        .prepare(
          `UPDATE party_submissions SET status='submitted',receiptNo=?,submittedBy=?,submittedAt=?,
             returnReason='',version=version+1,updatedAt=? WHERE id=?`,
        )
        .run(receiptNo, user, ts, ts, row.id);
      // 甲方案：提交即写 A 线状态（老师退回时按批次回滚，见返回给老师的 returnSubmission 占位）
      const written = this.applyStageToMembers(row.id, user, row.meetingAt);
      return { receiptNo, written };
    })();

    this.access.audit(user, "report.submit", "party_submission", row.id, {
      receiptNo,
      count: members.length,
      note,
      applyStage: result.written,
    });
    this.messages.sendToTeachers(
      "report.submitted",
      `${this.className(row.classId)}提交了推优材料`,
      `共 ${members.length} 名推优对象，回执编号 ${receiptNo}。`,
      { type: "submission", id: row.id },
    );
    return {
      submission: this.dto(this.db.prepare("SELECT * FROM party_submissions WHERE id=?").get(row.id)),
      receiptNo,
      appliedStage: result.written,
    };
  }

  private className(classId: string) {
    const c = this.db
      .prepare("SELECT grade,name FROM party_classes WHERE id=?")
      .get(classId) as { grade: string; name: string } | undefined;
    return c ? classLabel(c) : "本班";
  }

  private nextReceiptNo(term: string) {
    // 2026-2027-1 → TY-20262027-1（学年连写 + 学期，避免 202620271 这种读不出来的串）
    const readable = term.replace(/^(\d{4})-(\d{4})-(\d)$/, "$1$2-$3");
    const prefix = `TY-${readable}`;
    const row = this.db
      .prepare(
        "SELECT count(*) AS n FROM party_submissions WHERE receiptNo LIKE ?",
      )
      .get(`${prefix}-%`) as { n: number };
    return `${prefix}-${String(row.n + 1).padStart(3, "0")}`;
  }

  /**
   * A 线契约 `batchConfirmOrApplyStage(memberIds, stage, date)` 的本地实现。
   *
   * 语义：把本批次勾选为「已申请·一键确认」的同学，在时间轴上落一条已通过的
   * 「确定为入党积极分子」里程碑，并推进其政治面貌；同时把他们待审批的线上申请置为通过。
   * 「未申请·代发」的同学同样落里程碑（代发即替其建档），差别只在是否有关联申请单。
   * A 线提供真实实现后，替换本方法即可，表结构与调用点不动。
   */
  private applyStageToMembers(submissionId: string, actor: string, occurredAt: string) {
    const rows = this.membersOf(submissionId);
    const ts = now();
    const insertRecord = this.db.prepare(
      `INSERT INTO party_records(id,userId,classId,recordType,occurredAt,milestoneType,title,location,content,
         status,submittedBy,reviewerId,reviewedAt,reviewNote,version,createdAt,updatedAt,sourceSubmissionId)
       VALUES (?,?,?,'milestone',?,'确定为入党积极分子','支部推优材料报送','','', 'approved',?,?,?,'材料报送提交时自动确认',1,?,?,?)`,
    );
    const decideApp = this.db.prepare(
      `UPDATE party_applications SET status='approved',decidedBy=?,decidedAt=?,decisionNote=?,version=version+1
       WHERE userId=? AND classId=? AND status='pending'`,
    );
    let written = 0;
    for (const member of rows) {
      const exists = this.db
        .prepare(
          `SELECT 1 FROM party_records WHERE userId=? AND recordType='milestone'
             AND milestoneType='确定为入党积极分子' AND status='approved' LIMIT 1`,
        )
        .get(member.userId);
      if (exists) continue;
      const klass = this.db
        .prepare("SELECT classId FROM party_members WHERE userId=? AND endedAt IS NULL")
        .get(member.userId) as { classId: string } | undefined;
      if (!klass) continue;
      insertRecord.run(id(), member.userId, klass.classId, occurredAt, actor, actor, ts, ts, ts, submissionId);
      this.db
        .prepare(
          `UPDATE party_members SET politicalStatus='入党积极分子',version=version+1,updatedAt=? WHERE userId=? AND endedAt IS NULL`,
        )
        .run(ts, member.userId);
      decideApp.run(actor, ts, "支部推优材料报送时确认", member.userId, klass.classId);
      this.messages.send(
        member.userId,
        "report.confirmed",
        "你的入党积极分子申请已确认",
        `经支部推优大会表决并报送，${occurredAt} 确定为入党积极分子。`,
        { type: "member", id: member.userId },
      );
      written += 1;
    }
    return written;
  }

  /**
   * 退回补正时回滚「甲」方案写入的 A 线状态。
   *
   * 只回滚本批次自己写出的里程碑（`sourceSubmissionId` 溯源），并且：
   * - 该成员没有别的「确定为入党积极分子」里程碑时才回退政治面貌（防止误降已另经审核的人）；
   * - 因本批次而被置为 approved 的申请回到 pending，`decisionNote` 一并清掉。
   */
  private rollbackStageWrites(submissionId: string) {
    const records = this.db
      .prepare(
        "SELECT id,userId FROM party_records WHERE sourceSubmissionId=? AND recordType='milestone'",
      )
      .all(submissionId) as { id: string; userId: string }[];
    if (!records.length) return 0;
    const ts = now();
    for (const record of records) {
      this.db.prepare("DELETE FROM party_records WHERE id=?").run(record.id);
      const remain = this.db
        .prepare(
          `SELECT 1 FROM party_records WHERE userId=? AND recordType='milestone'
             AND milestoneType='确定为入党积极分子' AND status='approved' LIMIT 1`,
        )
        .get(record.userId);
      if (!remain)
        this.db
          .prepare(
            "UPDATE party_members SET politicalStatus='共青团员',version=version+1,updatedAt=? WHERE userId=? AND endedAt IS NULL AND politicalStatus='入党积极分子'",
          )
          .run(ts, record.userId);
      this.db
        .prepare(
          `UPDATE party_applications SET status='pending',decidedBy=NULL,decidedAt=NULL,decisionNote='',version=version+1
           WHERE userId=? AND status='approved' AND decisionNote='支部推优材料报送时确认'`,
        )
        .run(record.userId);
      this.messages.send(
        record.userId,
        "report.returned",
        "推优材料被退回，入党积极分子确认已撤回",
        "党务老师退回了本批次材料，你的相关确认将重新审核。",
        { type: "member", id: record.userId },
      );
    }
    return records.length;
  }

  /** 团支书：本班历次报送（含已归档），供「报送记录」查询。 */
  history(user: string, query: unknown) {
    const q = object(query, ["classId"]);
    const classId = this.secretaryClassId(user, q.classId);
    const rows = this.db
      .prepare(
        "SELECT * FROM party_submissions WHERE classId=? ORDER BY term DESC,updatedAt DESC",
      )
      .all(classId) as any[];
    return {
      classId,
      items: rows.map((row) => ({
        id: row.id,
        term: row.term,
        status: row.status as ReportStatus,
        receiptNo: row.receiptNo ?? null,
        submittedAt: row.submittedAt ?? null,
        archivedAt: row.archivedAt ?? null,
        returnReason: row.returnReason ?? "",
        memberCount: this.membersOf(row.id).length,
        fileCount: this.filesOf(row.id).length,
      })),
    };
  }

  /** 老师端：分班汇总（含未提交班级），供「消息」卡片与「材料汇总」共用。 */
  listForTeacher(user: string, query: unknown) {
    this.access.requireTeacher(user);
    const q = object(query, ["term"]);
    const term = q.term ? text(q.term, 20) : termOf();
    const classes = this.db
      .prepare("SELECT * FROM party_classes ORDER BY grade,sortOrder,name")
      .all() as any[];
    const submissions = new Map<string, any>(
      (
        this.db.prepare("SELECT * FROM party_submissions WHERE term=?").all(term) as any[]
      ).map((row) => [row.classId as string, row]),
    );
    const rows = classes.map((c) => {
      const sub = submissions.get(c.id);
      const secretary = this.db
        .prepare(
          `SELECT m.userId,COALESCE(NULLIF(p.realName,''),'未填写实名') AS name
           FROM party_members m LEFT JOIN party_profiles p ON p.userId=m.userId
           WHERE m.classId=? AND m.memberType='secretary' AND m.endedAt IS NULL`,
        )
        .get(c.id) as { userId: string; name: string } | undefined;
      return {
        classId: c.id,
        classLabel: classLabel(c),
        status: (sub?.status ?? "missing") as ReportStatus | "missing",
        submissionId: sub?.id ?? null,
        receiptNo: sub?.receiptNo ?? null,
        submittedAt: sub?.submittedAt ?? null,
        archivedAt: sub?.archivedAt ?? null,
        returnReason: sub?.returnReason ?? "",
        memberCount: sub ? this.membersOf(sub.id).length : 0,
        fileCount: sub ? this.filesOf(sub.id).length : 0,
        secretary: secretary ?? null,
      };
    });
    return {
      term,
      termOptions: this.termOptions(),
      summary: {
        submitted: rows.filter((r) => r.status === "submitted").length,
        archived: rows.filter((r) => r.status === "archived").length,
        missing: rows.filter((r) => r.status === "missing" || r.status === "draft").length,
        total: rows.length,
      },
      classes: rows,
    };
  }

  detail(user: string, submissionId: string) {
    const row = this.submissionRow(user, submissionId);
    return { submission: this.dto(row) };
  }

  /** 老师：给未提交班级的团支书发提醒。 */
  remind(user: string, submissionId: string) {
    this.access.requireTeacher(user);
    const row = this.submissionRow(user, submissionId);
    const secretary = this.db
      .prepare(
        "SELECT userId FROM party_members WHERE classId=? AND memberType='secretary' AND endedAt IS NULL",
      )
      .get(row.classId) as { userId: string } | undefined;
    if (!secretary) fail(409, "该班尚未设置团支书，无法发送提醒");
    this.messages.send(
      secretary.userId,
      "report.remind",
      `${this.className(row.classId)}推优材料待提交`,
      "请尽快完成推优会议材料填报并提交给党务老师。",
      { type: "submission", id: row.id },
    );
    this.access.audit(user, "report.remind", "party_submission", row.id, {});
    return { ok: true };
  }

  /** 老师：归档。林老师签名只在此之后合成（PRD 建议），现在仅落状态。 */
  archive(user: string, submissionId: string) {
    this.access.requireTeacher(user);
    const row = this.submissionRow(user, submissionId);
    if (row.status !== "submitted") fail(409, "只有已提交的材料可以归档");
    const ts = now();
    this.db
      .prepare(
        "UPDATE party_submissions SET status='archived',archivedBy=?,archivedAt=?,version=version+1,updatedAt=? WHERE id=?",
      )
      .run(user, ts, ts, row.id);
    this.access.audit(user, "report.archive", "party_submission", row.id, {});
    this.messages.send(
      row.submittedBy,
      "report.archived",
      `${this.className(row.classId)}推优材料已归档`,
      "党务老师已归档本批次材料。",
      { type: "submission", id: row.id },
    );
    return { submission: this.dto(this.db.prepare("SELECT * FROM party_submissions WHERE id=?").get(row.id)) };
  }

  /** 老师：退回补正（供后续接入，退回后团支书可改后重提）。 */
  returnForFix(user: string, submissionId: string, value: unknown) {
    this.access.requireTeacher(user);
    const b = object(value, ["reason"]);
    const reason = text(b.reason, 500);
    const row = this.submissionRow(user, submissionId);
    if (row.status !== "submitted") fail(409, "只有已提交的材料可以退回");
    const ts = now();
    this.db
      .prepare(
        "UPDATE party_submissions SET status='returned',returnReason=?,version=version+1,updatedAt=? WHERE id=?",
      )
      .run(reason, ts, row.id);
    const rolledBack = this.rollbackStageWrites(row.id);
    this.access.audit(user, "report.return", "party_submission", row.id, { reason, rolledBack });
    if (row.submittedBy)
      this.messages.send(
        row.submittedBy,
        "report.returned",
        `${this.className(row.classId)}推优材料被退回`,
        reason,
        { type: "submission", id: row.id },
      );
    return { submission: this.dto(this.db.prepare("SELECT * FROM party_submissions WHERE id=?").get(row.id)) };
  }
}
