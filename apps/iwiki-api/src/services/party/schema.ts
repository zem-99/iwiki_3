import type Database from "better-sqlite3";

/**
 * 党务板块表结构。命名沿用 heritage 的 camelCase 列风格；
 * 所有表由路由工厂在启动时幂等初始化，不改动既有模块的表。
 */
export function initPartySchema(db: Database.Database) {
  db.exec(`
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
  `);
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
