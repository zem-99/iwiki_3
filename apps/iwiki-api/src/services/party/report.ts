import type { PartyAccess } from "./access.js";
import { fail, id, now, nullable, object, text, version } from "./contracts.js";
import type { PartyMessages } from "./messages.js";
import type { PartyRecords } from "./records.js";
import type { PartyReportFiles } from "./report-files.js";
import { defaultBranchName, materialsZipName, meetingDocxName, personalDocxName } from "./report-names.js";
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

/** 个人推优表里的两段固定意见（PRD 2.1 Step4 原文，随引擎一起产出） */
export const REPORT_OPINIONS = {
  branch: (name: string) =>
    `经团支部团员大会讨论与投票，认为${name}同学符合推优基本条件和要求，同意推荐其成为入党积极分子`,
  group: (name: string) => `经审核团支部推优情况，同意推荐${name}为入党积极分子`,
};

/** 投票是否通过的口径：票数必须超过出席人数的一半（后端唯一判定处） */
export function isPassedByVotes(votes: number, attendCount: number): boolean | null {
  if (attendCount <= 0) return null;
  return votes * 2 > attendCount;
}

/**
 * C 线文档引擎的接入点（PRD 0.3 的 4 个契约方法）。
 * 现在一律 501「敬请期待」，不做任何假文档；C 交付后换成实现即可，前端不用改。
 */
export interface PartyReportEngine {
  readonly ready: boolean;
  readonly capabilities: {
    signatureWhiteBg: boolean;
    photoLayout: boolean;
    renderDocs: boolean;
    packZip: boolean;
  };
  /** ① 手写签名 / 出席团员签字照自动纯白底化 */
  processSignatureWhiteBg(files: unknown): Promise<never>;
  /** ② 会议照片等比例缩放排版 */
  layoutMeetingPhotos(files: unknown): Promise<never>;
  /** ③ 会议登记表（严格 2 页）/ 个人推优表 Word 生成与在线预览 */
  renderDocx(payload: unknown): Promise<never>;
  /** ④ 按班打包 ZIP（统一命名） */
  packClassMaterialsZip(classId: string, fileIds: string[]): Promise<never>;
}

export class UnavailableEngine implements PartyReportEngine {
  readonly ready = false;
  readonly capabilities = {
    signatureWhiteBg: false,
    photoLayout: false,
    renderDocs: false,
    packZip: false,
  };
  private async unavailable(): Promise<never> {
    fail(501, "文档渲染 / 白底化 / 打包正在接入中，敬请期待");
  }
  processSignatureWhiteBg = () => this.unavailable();
  layoutMeetingPhotos = () => this.unavailable();
  renderDocx = () => this.unavailable();
  packClassMaterialsZip = () => this.unavailable();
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
    private records: PartyRecords,
    private engine: PartyReportEngine,
  ) {}

  get db() {
    return this.access.db;
  }

  /** 文档引擎（C 线）是否已接入：前端据此把生成/预览/下载显示为「敬请期待」。 */
  get engineReady() {
    return this.engine.ready;
  }

  /** 四件能力分别是否可用（白底化 / 排版 / 渲染 / 打包），前端按位控制按钮。 */
  get engineCapabilities() {
    return this.engine.capabilities;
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
      /** 团支部名称（PRD：自动生成但可手动改） */
      branchName: row.branchName || defaultBranchName(klass ? classLabel(klass) : row.classId),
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
      /** 团支书写给党务老师的提交说明（Step5） */
      submitNote: row.note ?? "",
      returnReason: row.returnReason ?? "",
      version: row.version,
      members: this.membersOf(row.id),
      files: this.files.list(row.id),
      /** 统一命名（PRD 2.1 ps2）：文档引擎接入后直接按这些名字产出文件 */
      names: {
        meeting: meetingDocxName(
          row.branchName || defaultBranchName(klass ? classLabel(klass) : row.classId),
          row.term,
        ),
        zip: materialsZipName(klass ? classLabel(klass) : row.classId, row.term),
      },
      /** 个人推优表清单：只含投票通过者（PRD：未通过不生成个人表），意见文案一并给出 */
      personalDocs: this.membersOf(row.id)
        .filter((m) => m.passed !== 0)
        .map((m) => ({
          userId: m.userId,
          studentName: m.name,
          votes: m.votes,
          fileName: personalDocxName(
            row.branchName || defaultBranchName(klass ? classLabel(klass) : row.classId),
            m.name,
            row.term,
          ),
          branchOpinion: REPORT_OPINIONS.branch(m.name),
          groupOpinion: REPORT_OPINIONS.group(m.name),
        })),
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
      branchName: submission?.branchName || defaultBranchName(classLabel(klass as any)),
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
        passed: chosen.get(m.userId)?.passed ?? null,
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
      "branchName",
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
    const klassRow = this.access.class(classId) as any;
    const branchName = nullable(b.branchName, 80) ?? defaultBranchName(classLabel(klassRow));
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
            `INSERT INTO party_submissions(id,classId,term,branchName,meetingAt,meetingPlace,memberTotal,attendCount,newsText,status,version,createdAt,updatedAt)
             VALUES (?,?,?,?,?,?,?,?,?,'draft',1,?,?)`,
          )
          .run(row.id, classId, term, branchName, meetingAt, meetingPlace, memberTotal, attendCount, newsText, ts, ts);
      } else {
        this.db
          .prepare(
            `UPDATE party_submissions SET branchName=?,meetingAt=?,meetingPlace=?,memberTotal=?,attendCount=?,newsText=?,
               status='draft',returnReason='',version=version+1,updatedAt=? WHERE id=?`,
          )
          .run(branchName, meetingAt, meetingPlace, memberTotal, attendCount, newsText, ts, row.id);
      }
      this.db.prepare("DELETE FROM party_submission_members WHERE submissionId=?").run(row.id);
      const insert = this.db.prepare(
        "INSERT OR REPLACE INTO party_submission_members(submissionId,userId,votes,applyMode,stage,passed) VALUES (?,?,?,?,?,?)",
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
        const passed = isPassedByVotes(votes, attendCount);
        insert.run(row.id, userId, votes, applyMode, REPORT_STAGE, passed === null ? null : passed ? 1 : 0);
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
    const passedMembers = members.filter((m) => m.passed !== 0);
    if (!passedMembers.length)
      fail(400, "没有任何推优对象票数过半，无法生成个人推优表；请核对票数后重新提交");
    // 会议登记表必须有团支书签字，缺签名直接阻断（PRD 2.1：签名由系统自动插入）
    if (!this.signatures.state(user).hasSignature)
      fail(400, "请先在「电子签名」上传你的签名，生成的会议登记表需要自动盖章");
    if (!row.meetingAt) fail(400, "请先填写推优时间");
    if (!row.meetingPlace.trim()) fail(400, "请先填写推优地点");
    if (!row.attendCount) fail(400, "请先填写出席团员大会人数");
    // 会议登记表第 2 页的正文就是新闻稿，空着=表格不完整（前端 Step3 的关卡在这里兜底）
    if (!row.newsText.trim()) fail(400, "请先填写新闻稿 / 会议纪要（会议登记表第 2 页的内容）");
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
             note=?,returnReason='',version=version+1,updatedAt=? WHERE id=?`,
        )
        .run(receiptNo, user, ts, note, ts, row.id);
      // 甲方案：提交即写 A 线状态（老师退回时按批次回滚，见返回给老师的 returnSubmission 占位）
      // PRD 0.3：B 不直接改 A 的表，统一调 records 的批量阶段确认；未通过者不推进
      const written = this.records.applyStageForMembers(
        user,
        passedMembers.map((m) => ({ userId: m.userId })),
        row.meetingAt,
        row.id,
        REPORT_STAGE,
      );
      return { receiptNo, written };
    })();

    this.access.audit(user, "report.submit", "party_submission", row.id, {
      receiptNo,
      count: members.length,
      passedCount: passedMembers.length,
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

  /* A 线的阶段写入与回滚都在 `records.ts`（applyStageForMembers / rollbackStageForSubmission），
   * 本文件不再直接写 party_records / party_members / party_applications 三张表。 */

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
        passedCount: this.membersOf(row.id).filter((m) => m.passed !== 0).length,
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
      /** 老师本人的签名状态：归档要把他的签名合成进个人推优表，缺签名时前端提前提示 */
      signature: this.signatures.state(user),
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

  /** 老师：给未提交班级的团支书发提醒（按已存在的报送批次）。 */
  remind(user: string, submissionId: string) {
    this.access.requireTeacher(user);
    const row = this.submissionRow(user, submissionId);
    return this.remindClassOf(user, row.classId, row.id);
  }

  /**
   * 老师：按班级催办。PRD 2.2 图 2-14「未提交班级发送提醒」——学期初的班级往往连草稿都没有，
   * 没有 submissionId 可传，必须能直接按 classId 发提醒，否则大多数「未提交」班级根本催不动。
   */
  remindClass(user: string, classId: string) {
    this.access.requireTeacher(user);
    const target = text(classId, 100);
    this.access.class(target); // 班级不存在 → 404
    const existing = this.db
      .prepare("SELECT id FROM party_submissions WHERE classId=? AND term=?")
      .get(target, termOf()) as { id: string } | undefined;
    return this.remindClassOf(user, target, existing?.id ?? null);
  }

  private remindClassOf(user: string, classId: string, submissionId: string | null) {
    const secretary = this.db
      .prepare(
        "SELECT userId FROM party_members WHERE classId=? AND memberType='secretary' AND endedAt IS NULL",
      )
      .get(classId) as { userId: string } | undefined;
    if (!secretary) fail(409, "该班尚未设置团支书，无法发送提醒");
    this.messages.send(
      secretary.userId,
      "report.remind",
      `${this.className(classId)}推优材料待提交`,
      "请尽快完成推优会议材料填报并提交给党务老师。",
      { type: "submission", id: submissionId ?? classId },
    );
    // 还没有批次时没有 submission 可挂，按班级留痕
    this.access.audit(
      user,
      "report.remind",
      submissionId ? "party_submission" : "party_class",
      submissionId ?? classId,
      { classId },
    );
    return { ok: true };
  }

  /** 老师：归档。林老师签名只在此之后合成（PRD 建议），现在仅落状态。 */
  archive(user: string, submissionId: string) {
    this.access.requireTeacher(user);
    const row = this.submissionRow(user, submissionId);
    if (row.status !== "submitted") fail(409, "只有已提交的材料可以归档");
    // 个人推优表要盖党务老师的章：归档前必须已有签名，否则归档后合成不出来（PRD 2.1 Step4）
    if (!this.signatures.state(user).hasSignature)
      fail(400, "请先在「电子签名」上传你的签名——归档时要把老师签名合成到个人推优表");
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
    const rolledBack = this.records.rollbackStageForSubmission(user, row.id);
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
