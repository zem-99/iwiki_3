import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

/**
 * 党务板块表结构。命名沿用 heritage 的 camelCase 列风格；
 * 所有表由路由工厂在启动时幂等初始化，不改动既有模块的表。
 */
export function initPartySchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS party_profiles(
      userId TEXT PRIMARY KEY REFERENCES users(id),
      realName TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS party_classes(
      id TEXT PRIMARY KEY,
      grade TEXT NOT NULL,
      name TEXT NOT NULL,
      sortOrder INTEGER NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(grade, name)
    );
    CREATE TABLE IF NOT EXISTS party_teachers(
      userId TEXT PRIMARY KEY REFERENCES users(id),
      grantedBy TEXT NOT NULL REFERENCES users(id),
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS party_members(
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id),
      classId TEXT NOT NULL REFERENCES party_classes(id),
      memberType TEXT NOT NULL CHECK(memberType IN ('secretary','member')),
      politicalStatus TEXT NOT NULL CHECK(politicalStatus IN ('共青团员','入党积极分子','发展对象','预备党员')),
      studentNo TEXT NOT NULL DEFAULT '',
      birthDate TEXT NOT NULL DEFAULT '',
      verdict TEXT CHECK(verdict IS NULL OR verdict IN ('符合','不符合')),
      verdictBy TEXT REFERENCES users(id),
      verdictAt TEXT,
      startedAt TEXT NOT NULL,
      endedAt TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS party_members_active ON party_members(userId) WHERE endedAt IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS party_members_secretary ON party_members(classId) WHERE endedAt IS NULL AND memberType='secretary';
    CREATE TABLE IF NOT EXISTS party_applications(
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id),
      classId TEXT NOT NULL REFERENCES party_classes(id),
      memberType TEXT NOT NULL CHECK(memberType IN ('secretary','member')),
      politicalStatus TEXT NOT NULL CHECK(politicalStatus IN ('共青团员','入党积极分子','发展对象','预备党员')),
      note TEXT NOT NULL DEFAULT '',
      realName TEXT NOT NULL DEFAULT '',
      studentNo TEXT NOT NULL DEFAULT '',
      birthDate TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      decidedBy TEXT REFERENCES users(id),
      decidedAt TEXT,
      decisionNote TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS party_applications_pending ON party_applications(userId) WHERE status='pending';
    CREATE TABLE IF NOT EXISTS party_records(
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id),
      classId TEXT NOT NULL REFERENCES party_classes(id),
      recordType TEXT NOT NULL CHECK(recordType IN ('milestone','study','volunteer')),
      occurredAt TEXT NOT NULL,
      milestoneType TEXT CHECK(milestoneType IS NULL OR milestoneType IN ('提交申请书','入党谈话','确定为入党积极分子','确定为发展对象','确定为预备党员')),
      title TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      hours REAL,
      orgName TEXT NOT NULL DEFAULT '',
      witness TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      submittedBy TEXT NOT NULL REFERENCES users(id),
      reviewerId TEXT REFERENCES users(id),
      reviewedAt TEXT,
      reviewNote TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS party_records_user ON party_records(userId,occurredAt);
    CREATE INDEX IF NOT EXISTS party_records_class ON party_records(classId,status);
    CREATE TABLE IF NOT EXISTS party_record_files(
      id TEXT PRIMARY KEY,
      recordId TEXT NOT NULL REFERENCES party_records(id),
      name TEXT NOT NULL,
      mime TEXT NOT NULL DEFAULT '',
      sizeBytes INTEGER NOT NULL,
      createdAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS party_record_files_record ON party_record_files(recordId);
    CREATE TABLE IF NOT EXISTS party_activities(
      id TEXT PRIMARY KEY,
      classId TEXT NOT NULL REFERENCES party_classes(id),
      title TEXT NOT NULL,
      brief TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL CHECK(category IN ('实践学习','理论学习','其他')),
      categoryLabel TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      occurredAt TEXT NOT NULL,
      createdBy TEXT NOT NULL REFERENCES users(id),
      docPageId TEXT,
      docSpaceId TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS party_activities_class ON party_activities(classId,occurredAt);
    CREATE TABLE IF NOT EXISTS party_messages(
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id),
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      linkType TEXT,
      linkId TEXT,
      readAt TEXT,
      createdAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS party_messages_user ON party_messages(userId,createdAt);
    CREATE TABLE IF NOT EXISTS party_audit_log(
      id TEXT PRIMARY KEY,
      actorId TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      targetType TEXT NOT NULL,
      targetId TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '{}',
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS party_meta(
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS party_stage_config(
      stage TEXT PRIMARY KEY,
      studyHours REAL NOT NULL,
      volunteerHours REAL NOT NULL,
      cultureMonths INTEGER NOT NULL,
      updatedBy TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS party_test_accounts(
      userId TEXT PRIMARY KEY REFERENCES users(id),
      note TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS party_test_role_log(
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id),
      target TEXT NOT NULL,
      refTable TEXT NOT NULL,
      refId TEXT NOT NULL,
      original TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      removedAt TEXT
    );
    CREATE INDEX IF NOT EXISTS party_test_role_log_user ON party_test_role_log(userId,active);
    CREATE TABLE IF NOT EXISTS party_test_role_state(
      userId TEXT PRIMARY KEY REFERENCES users(id),
      target TEXT NOT NULL
    );
    /* ---------------- 推优材料报送（B 线：PRD 第二章） ----------------
     * 签名留底：每人仅一条，图片单独落在私有目录 party-signatures/<userId>/，
     * 库里只记文件名；读取接口只允许本人（PRD：连同开发后端在内都不可查阅他人）。
     */
    CREATE TABLE IF NOT EXISTS party_signatures(
      userId TEXT PRIMARY KEY REFERENCES users(id),
      fileName TEXT NOT NULL,
      mime TEXT NOT NULL DEFAULT 'image/png',
      sizeBytes INTEGER NOT NULL,
      updatedAt TEXT NOT NULL
    );
    /* 一次报送批次：一个班一学期一份在途，被退回后可修改重提。 */
    CREATE TABLE IF NOT EXISTS party_submissions(
      id TEXT PRIMARY KEY,
      classId TEXT NOT NULL REFERENCES party_classes(id),
      term TEXT NOT NULL,
      meetingAt TEXT NOT NULL DEFAULT '',
      meetingPlace TEXT NOT NULL DEFAULT '',
      memberTotal INTEGER NOT NULL DEFAULT 0,
      attendCount INTEGER NOT NULL DEFAULT 0,
      newsText TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','returned','archived')),
      receiptNo TEXT,
      submittedBy TEXT REFERENCES users(id),
      submittedAt TEXT,
      archivedBy TEXT REFERENCES users(id),
      archivedAt TEXT,
      returnReason TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(classId, term)
    );
    CREATE INDEX IF NOT EXISTS party_submissions_status ON party_submissions(status,term);
    /* 本批次推优对象：applyMode 区分「已申请待确认」与「未申请代发」。 */
    CREATE TABLE IF NOT EXISTS party_submission_members(
      submissionId TEXT NOT NULL REFERENCES party_submissions(id),
      userId TEXT NOT NULL REFERENCES users(id),
      votes INTEGER NOT NULL DEFAULT 0,
      applyMode TEXT NOT NULL DEFAULT 'confirm' CHECK(applyMode IN ('confirm','proxy')),
      stage TEXT NOT NULL DEFAULT '入党积极分子',
      passed INTEGER,
      PRIMARY KEY(submissionId, userId)
    );
    /* 报送相关文件：签字照 / 会议照片 / 生成的 Word / 打包 zip（生成物待 C 线引擎）。 */
    CREATE TABLE IF NOT EXISTS party_submission_files(
      id TEXT PRIMARY KEY,
      submissionId TEXT NOT NULL REFERENCES party_submissions(id),
      kind TEXT NOT NULL CHECK(kind IN ('signature-sheet','meeting-photo','meeting-docx','personal-docx','zip')),
      ownerUserId TEXT REFERENCES users(id),
      name TEXT NOT NULL,
      mime TEXT NOT NULL DEFAULT '',
      sizeBytes INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS party_submission_files_sub ON party_submission_files(submissionId,kind);
  `);
  // 2026-11 测试反馈：申请表补姓名/学号/出生日期列（老库幂等补齐，新库已在建表语句里）。
  const applicationColumns = new Set(
    (db.prepare("PRAGMA table_info(party_applications)").all() as any[]).map(
      (column) => column.name as string,
    ),
  );
  for (const column of ["realName", "studentNo", "birthDate"]) {
    if (!applicationColumns.has(column))
      db.exec(
        `ALTER TABLE party_applications ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`,
      );
  }
  /* 材料报送自动写出的里程碑要能溯源，老师退回补正时据此回滚（甲方案的配套）。
   * 老库幂等补列；新库随后一条 ALTER 会命中已存在而跳过。 */
  const recordColumns = new Set(
    (db.prepare("PRAGMA table_info(party_records)").all() as any[]).map(
      (column) => column.name as string,
    ),
  );
  /* 团支部名称可手动修改（PRD 2.1 Step1「自动生成团支部名称…均支持手动修改」） */
  const submitColumns = new Set(
    (db.prepare("PRAGMA table_info(party_submissions)").all() as any[]).map(
      (column) => column.name as string,
    ),
  );
  if (!submitColumns.has("branchName"))
    db.exec("ALTER TABLE party_submissions ADD COLUMN branchName TEXT NOT NULL DEFAULT ''");
  /* 提交说明（PRD 2.1 Step5「填写提交说明并提交党务老师」）：此前只进审计日志，
   * 老师端看不到团支书写了什么，这里落库供「材料汇总」展示。 */
  if (!submitColumns.has("note"))
    db.exec("ALTER TABLE party_submissions ADD COLUMN note TEXT NOT NULL DEFAULT ''");
  if (!recordColumns.has("sourceSubmissionId"))
    db.exec("ALTER TABLE party_records ADD COLUMN sourceSubmissionId TEXT");
  db.exec(
    "CREATE INDEX IF NOT EXISTS party_records_submission ON party_records(sourceSubmissionId)",
  );
  db.exec(`INSERT OR IGNORE INTO party_profiles(userId,realName,updatedAt)
    SELECT a.userId,trim(a.realName),a.createdAt FROM party_applications a
    WHERE a.status='approved' AND length(trim(a.realName)) BETWEEN 2 AND 40
      AND a.id=(SELECT b.id FROM party_applications b WHERE b.userId=a.userId AND b.status='approved' ORDER BY b.createdAt DESC,b.id DESC LIMIT 1)`);
  // 行政班自动补齐（2026-11 测试反馈）：无需老师逐个手建；每年 8 月（与 gradeGraduated 学年
  // 口径一致）往后自动新增一个年级 × 4 个班，首次启动补齐 2023 级至今。已建的班级不动。
  db.transaction(() => {
    const ts = new Date().toISOString();
    const nowDate = new Date();
    const latestGrade =
      nowDate.getMonth() >= 7 ? nowDate.getFullYear() : nowDate.getFullYear() - 1;
    const insert = db.prepare(
      "INSERT OR IGNORE INTO party_classes(id,grade,name,sortOrder,createdAt,updatedAt) VALUES (?,?,?,?,?,?)",
    );
    for (let grade = 2023; grade <= latestGrade; grade++) {
      ["一班", "二班", "三班", "四班"].forEach((name, sortOrder) =>
        insert.run(randomUUID(), `${grade}级`, name, sortOrder, ts, ts),
      );
    }
  })();
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM party_meta WHERE key='seed-v1'").get()) return;
    // 阶段要求按 PRD 初始值：积极分子阶段 10 理论/实践学时 + 10 志愿时长，培养考察满 1 年。
    db.prepare(
      "INSERT OR IGNORE INTO party_stage_config(stage,studyHours,volunteerHours,cultureMonths,updatedBy,updatedAt) VALUES ('入党积极分子',10,10,12,'system',?)",
    ).run(new Date().toISOString());
    db.prepare("INSERT INTO party_meta VALUES ('seed-v1','1')").run();
  })();
  // 测试账号名单照抄组织传承库：每次启动幂等同步 heritage_test_accounts，组织库新增即跟齐。
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='heritage_test_accounts'").get()) {
    db.prepare(
      "INSERT OR IGNORE INTO party_test_accounts(userId,note,createdAt) SELECT userId,note,createdAt FROM heritage_test_accounts",
    ).run();
  }
}
