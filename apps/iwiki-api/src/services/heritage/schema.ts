import type Database from "better-sqlite3";
export function initHeritageSchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS heritage_organizations(
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS heritage_departments(
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL REFERENCES heritage_organizations(id),
      parentId TEXT REFERENCES heritage_departments(id),
      name TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS heritage_teachers(
      userId TEXT PRIMARY KEY REFERENCES users(id),
      grantedBy TEXT NOT NULL REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS heritage_memberships(
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id),
      organizationId TEXT NOT NULL REFERENCES heritage_organizations(id),
      departmentId TEXT REFERENCES heritage_departments(id),
      displayName TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK(role IN ('member','department_leader','organization_leader')),
      startedAt TEXT NOT NULL,
      endedAt TEXT
    );
 CREATE UNIQUE INDEX IF NOT EXISTS heritage_membership_unique ON heritage_memberships(userId,organizationId,COALESCE(departmentId,''),role) WHERE endedAt IS NULL;
    CREATE TABLE IF NOT EXISTS heritage_applications(
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id),
      organizationId TEXT NOT NULL REFERENCES heritage_organizations(id),
      departmentId TEXT REFERENCES heritage_departments(id),
      applicantName TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      createdAt TEXT NOT NULL,
      decidedBy TEXT REFERENCES users(id),
      version INTEGER NOT NULL DEFAULT 1
    );
 CREATE UNIQUE INDEX IF NOT EXISTS heritage_application_pending ON heritage_applications(userId,organizationId,COALESCE(departmentId,''),role) WHERE status='pending';
    CREATE TABLE IF NOT EXISTS heritage_activities(
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL REFERENCES heritage_organizations(id),
      departmentId TEXT REFERENCES heritage_departments(id),
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      date TEXT NOT NULL,
      createdBy TEXT NOT NULL REFERENCES users(id),
      version INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS heritage_records(
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id),
      membershipId TEXT NOT NULL REFERENCES heritage_memberships(id),
      activityId TEXT NOT NULL REFERENCES heritage_activities(id),
      organizationId TEXT NOT NULL REFERENCES heritage_organizations(id),
      departmentId TEXT REFERENCES heritage_departments(id),
      tags TEXT NOT NULL DEFAULT '[]',
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      reflection TEXT NOT NULL,
      visibility TEXT NOT NULL CHECK(visibility IN ('private','organization','public')),
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      deletedAt TEXT,
      version INTEGER NOT NULL DEFAULT 1
    );
 CREATE INDEX IF NOT EXISTS heritage_records_scope ON heritage_records(organizationId,userId,deletedAt);
    CREATE TABLE IF NOT EXISTS heritage_files(
      id TEXT PRIMARY KEY,
      recordId TEXT NOT NULL REFERENCES heritage_records(id),
      name TEXT NOT NULL,
      sizeBytes INTEGER NOT NULL,
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS heritage_evaluations(
      id TEXT PRIMARY KEY,
      membershipId TEXT NOT NULL REFERENCES heritage_memberships(id),
      teacherId TEXT NOT NULL REFERENCES users(id),
      periodStart TEXT NOT NULL,
      periodEnd TEXT NOT NULL,
      rating TEXT NOT NULL CHECK(rating IN ('优秀','称职','不称职')),
      comment TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      UNIQUE(membershipId,periodStart,periodEnd)
    );
    CREATE TABLE IF NOT EXISTS heritage_evaluation_reports(
      id TEXT PRIMARY KEY,
      teacherId TEXT NOT NULL REFERENCES users(id),
      createdAt TEXT NOT NULL,
      snapshot TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS heritage_evaluation_reports_owner ON heritage_evaluation_reports(teacherId,createdAt DESC,id DESC);
    CREATE TABLE IF NOT EXISTS heritage_test_accounts(
      userId TEXT PRIMARY KEY REFERENCES users(id),
      note TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS heritage_test_role_log(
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
    CREATE INDEX IF NOT EXISTS heritage_test_role_log_user ON heritage_test_role_log(userId,active);
    CREATE TABLE IF NOT EXISTS heritage_archive_documents(
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL REFERENCES heritage_organizations(id),
      departmentId TEXT REFERENCES heritage_departments(id),
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      fileKind TEXT NOT NULL CHECK(fileKind IN ('docx','doc','pdf','txt','md','other')),
      fileName TEXT NOT NULL,
      sha256 TEXT NOT NULL UNIQUE,
      sizeBytes INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      createdBy TEXT NOT NULL REFERENCES users(id),
      createdAt TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS heritage_archive_documents_org ON heritage_archive_documents(organizationId,departmentId);
    CREATE TABLE IF NOT EXISTS heritage_archived_evaluations(
      id TEXT PRIMARY KEY,
      personId TEXT NOT NULL REFERENCES heritage_archived_people(id),
      teacherId TEXT NOT NULL REFERENCES users(id),
      rating TEXT NOT NULL CHECK(rating IN ('优秀','称职','不称职')),
      comment TEXT NOT NULL DEFAULT '',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(personId,teacherId)
    );
    CREATE TABLE IF NOT EXISTS heritage_meta(
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS heritage_archived_people(
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL REFERENCES heritage_organizations(id),
      departmentId TEXT REFERENCES heritage_departments(id),
      name TEXT NOT NULL,
      contextLabel TEXT NOT NULL,
      importedBy TEXT NOT NULL REFERENCES users(id),
      batchId TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS heritage_archived_entries(
      id TEXT PRIMARY KEY,
      personId TEXT NOT NULL REFERENCES heritage_archived_people(id),
      title TEXT NOT NULL,
      date TEXT,
      dateLabel TEXT NOT NULL,
      evidenceKind TEXT NOT NULL CHECK(evidenceKind IN ('planned','reported','authored')),
      content TEXT NOT NULL,
      sources TEXT NOT NULL,
      importedBy TEXT NOT NULL REFERENCES users(id),
      batchId TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS heritage_archived_entries_person ON heritage_archived_entries(personId,date);
 `);
  // Additive migration: a person exists independently of a login account.
  const profileColumns = new Set((db.prepare('PRAGMA table_info(heritage_archived_people)').all() as any[]).map(c => c.name));
  for (const [name, definition] of [
    ['linkedUserId', 'TEXT REFERENCES users(id)'],
    ['roleTitle', "TEXT NOT NULL DEFAULT ''"],
    ['termLabel', "TEXT NOT NULL DEFAULT ''"],
    ['version', 'INTEGER NOT NULL DEFAULT 1'],
  ]) {
    if (!profileColumns.has(name)) db.exec(`ALTER TABLE heritage_archived_people ADD COLUMN ${name} ${definition}`);
  }
  const additions: Record<string, Array<[string,string]>> = {
    heritage_evaluation_reports:[['privacyVersion','INTEGER NOT NULL DEFAULT 0']],
    heritage_memberships: [['version','INTEGER NOT NULL DEFAULT 1'],['nameVerified','INTEGER NOT NULL DEFAULT 0'],['positionTitle',"TEXT NOT NULL DEFAULT ''"],['admissionYear','INTEGER']],
    heritage_applications: [['kind',"TEXT NOT NULL DEFAULT 'join'"],['membershipId','TEXT REFERENCES heritage_memberships(id)'],['admissionYear','INTEGER'],['positionTitle',"TEXT NOT NULL DEFAULT ''"]],
    heritage_archived_people: [['endedAt','TEXT'],['admissionYear','INTEGER']],
    heritage_archive_documents: [['sourceDate','TEXT'],['sourceAcademicYear','INTEGER']],
  };
  for (const [table, columns] of Object.entries(additions)) {
    const existing = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as any[]).map(c=>c.name));
    for (const [name,definition] of columns) if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS heritage_document_time_history(id TEXT PRIMARY KEY,documentId TEXT NOT NULL REFERENCES heritage_archive_documents(id),editorId TEXT NOT NULL REFERENCES users(id),editedAt TEXT NOT NULL,version INTEGER NOT NULL,sourceDate TEXT,sourceAcademicYear INTEGER);
    CREATE TABLE IF NOT EXISTS heritage_profiles(userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,realName TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS heritage_person_refs(userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,reference TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS heritage_record_history(id TEXT PRIMARY KEY,recordId TEXT NOT NULL REFERENCES heritage_records(id),editorId TEXT NOT NULL REFERENCES users(id),editorName TEXT NOT NULL,editedAt TEXT NOT NULL,version INTEGER NOT NULL,title TEXT NOT NULL,content TEXT NOT NULL,reflection TEXT NOT NULL,tags TEXT NOT NULL,visibility TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS heritage_test_role_state(userId TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,target TEXT NOT NULL);
  `);
  // Preserve the existing reflection text while giving both live and historical records their own title.
  for (const table of ['heritage_records', 'heritage_record_history']) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as any[];
    if (!columns.some(column => column.name === 'reflectionTitle')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN reflectionTitle TEXT NOT NULL DEFAULT ''`);
      db.exec(`UPDATE ${table} SET reflectionTitle=title WHERE reflection<>''`);
    }
  }
  if (!(db.prepare('PRAGMA table_info(heritage_profiles)').all() as any[]).some(c=>c.name==='admissionYear'))
    db.exec('ALTER TABLE heritage_profiles ADD COLUMN admissionYear INTEGER');
  // 旧任职姓名的来源无法追溯：仅当其与本人档案实名一致时才补记为可信，其余保持未核实状态。
  db.exec("UPDATE heritage_memberships SET nameVerified=1 WHERE nameVerified=0 AND displayName<>'' AND displayName=(SELECT realName FROM heritage_profiles WHERE userId=heritage_memberships.userId)");
  db.exec("DROP INDEX IF EXISTS heritage_application_pending; CREATE UNIQUE INDEX heritage_application_pending ON heritage_applications(userId,organizationId,COALESCE(departmentId,''),role,kind) WHERE status='pending'");
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS heritage_profile_account ON heritage_archived_people(organizationId,linkedUserId) WHERE linkedUserId IS NOT NULL');
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM heritage_meta WHERE key='seed-v1'").get())
      return;
    const orgs = [
      ["turing", "图灵科竞协会"],
      ["sports", "院体育队"],
      ["student-union", "院学生会"],
      ["classes", "行政班"],
      ["blue-hub", "Blue Hub"],
    ];
    for (const [id, name] of orgs)
      db.prepare(
        "INSERT INTO heritage_organizations(id,name) VALUES (?,?)",
      ).run(id, name);
    const add = (
      id: string,
      organizationId: string,
      name: string,
      parentId: string | null = null,
    ) =>
      db
        .prepare(
          "INSERT INTO heritage_departments(id,organizationId,name,parentId) VALUES (?,?,?,?)",
        )
        .run(id, organizationId, name, parentId);
    [
      "龙舟队",
      "男子篮球队",
      "女子篮球队",
      "排球队",
      "羽毛球队",
      "乒乓球队",
      "网球队",
    ].forEach((name, i) => add(`sports-${i}`, "sports", name));
    add("union-presidium", "student-union", "主席团");
    ["Sparklabs", "青媒", "实践部", "文体部", "学职", "学业发展中心"].forEach(
      (name, i) => add(`union-${i}`, "student-union", name, "union-presidium"),
    );
    for (const year of [2023, 2024, 2025, 2026]) {
      add(`class-${year}`, "classes", `${year}级`);
      ["一班", "二班", "三班", "四班"].forEach((name, i) =>
        add(`class-${year}-${i}`, "classes", name, `class-${year}`),
      );
    }
    db.prepare("INSERT INTO heritage_meta VALUES ('seed-v1','1')").run();
  })();
}
