import type Database from 'better-sqlite3';

/** Additive only; caller supplies the host connection. Creates no library/space/page. */
export function initCourseSchema(db: Database.Database): void {
  db.transaction(() => {
    db.exec(`
    CREATE TABLE IF NOT EXISTS course_libraries (
      id TEXT PRIMARY KEY,
      root_space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE RESTRICT,
      grade_space_ids TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(grade_space_ids) AND json_type(grade_space_ids)='object'),
      enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
      attachment_mode TEXT NOT NULL DEFAULT 'blocked' CHECK(attachment_mode IN ('blocked','verified')),
      maintainer_ids TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(maintainer_ids) AND json_type(maintainer_ids)='array'),
      version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version>=1)
    );
    CREATE TABLE IF NOT EXISTS course_courses (
      id TEXT PRIMARY KEY,
      library_id TEXT NOT NULL REFERENCES course_libraries(id) ON DELETE RESTRICT,
      index_page_id TEXT NOT NULL UNIQUE REFERENCES pages(id) ON DELETE RESTRICT,
      name TEXT NOT NULL CHECK(length(trim(name))>0),
      normalized_name TEXT NOT NULL CHECK(length(trim(normalized_name))>0),
      grade TEXT NOT NULL CHECK(grade IN ('大一','大二','大三','大四','其他')),
      introduction TEXT NOT NULL DEFAULT '',
      cover_url TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version>=1),
      UNIQUE(library_id,normalized_name)
    );
    CREATE TABLE IF NOT EXISTS course_teachers (
      id TEXT PRIMARY KEY,
      library_id TEXT NOT NULL REFERENCES course_libraries(id) ON DELETE RESTRICT,
      name TEXT NOT NULL CHECK(length(trim(name))>0),
      page_id TEXT REFERENCES pages(id) ON DELETE RESTRICT
    );
    CREATE INDEX IF NOT EXISTS idx_course_teachers_library ON course_teachers(library_id,name);
    CREATE TABLE IF NOT EXISTS course_course_teachers (
      course_id TEXT NOT NULL REFERENCES course_courses(id) ON DELETE RESTRICT,
      teacher_id TEXT NOT NULL REFERENCES course_teachers(id) ON DELETE RESTRICT,
      PRIMARY KEY(course_id,teacher_id)
    );
    CREATE TABLE IF NOT EXISTS course_uploads (
      filename TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES course_courses(id) ON DELETE RESTRICT,
      uploader_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      original_name TEXT NOT NULL,
      mime TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK(typeof(size_bytes)='integer' AND size_bytes>0 AND size_bytes<=52428800),
      sha256 TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_course_uploads_course ON course_uploads(course_id);
    CREATE TABLE IF NOT EXISTS course_upload_attempts (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_course_upload_attempts_actor ON course_upload_attempts(actor_id,created_at);
    CREATE TABLE IF NOT EXISTS course_resources (
      id TEXT PRIMARY KEY,
      course_id TEXT NOT NULL REFERENCES course_courses(id) ON DELETE RESTRICT,
      page_id TEXT NOT NULL UNIQUE REFERENCES pages(id) ON DELETE RESTRICT,
      teacher_id TEXT REFERENCES course_teachers(id) ON DELETE RESTRICT,
      year INTEGER NOT NULL CHECK(typeof(year)='integer' AND year BETWEEN 1000 AND 9999),
      semester TEXT NOT NULL CHECK(semester IN ('春','秋','其他')),
      kind TEXT NOT NULL CHECK(kind IN ('课件','真题','其他')),
      title TEXT NOT NULL CHECK(length(trim(title))>0),
      sequence INTEGER CHECK(sequence IS NULL OR (typeof(sequence)='integer' AND sequence>0)),
      note TEXT NOT NULL DEFAULT '',
      original_name TEXT NOT NULL CHECK(length(trim(original_name))>0),
      mime TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK(typeof(size_bytes)='integer' AND size_bytes>=0),
      download_name TEXT NOT NULL,
      filename TEXT NOT NULL,
      duplicate_key TEXT NOT NULL,
      contributor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version>=1),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','removed')),
      CHECK(kind!='课件' OR (teacher_id IS NOT NULL AND sequence IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS idx_course_resources_course ON course_resources(course_id,status);
    CREATE INDEX IF NOT EXISTS idx_course_resources_duplicate ON course_resources(course_id,duplicate_key);
    CREATE TABLE IF NOT EXISTS course_reports (
      id TEXT PRIMARY KEY,
      resource_id TEXT NOT NULL REFERENCES course_resources(id) ON DELETE RESTRICT,
      actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      reason TEXT NOT NULL CHECK(length(trim(reason))>0),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','dismissed')),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_course_reports_resource ON course_reports(resource_id,status);
    CREATE TABLE IF NOT EXISTS course_history (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('course','resource')),
      entity_id TEXT NOT NULL,
      before_json TEXT CHECK(before_json IS NULL OR json_valid(before_json)),
      after_json TEXT NOT NULL CHECK(json_valid(after_json)),
      version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>=1),
      actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      UNIQUE(entity_type,entity_id,version)
    );
    CREATE TABLE IF NOT EXISTS course_idempotency (
      actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      key TEXT NOT NULL,
      request_digest TEXT NOT NULL,
      resource_id TEXT NOT NULL REFERENCES course_resources(id) ON DELETE RESTRICT,
      result_json TEXT NOT NULL CHECK(json_valid(result_json)),
      created_at TEXT NOT NULL,
      PRIMARY KEY(actor_id,key)
    );
    CREATE TABLE IF NOT EXISTS course_index_sync (
      course_id TEXT PRIMARY KEY REFERENCES course_courses(id) ON DELETE RESTRICT,
      desired_version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(desired_version)='integer' AND desired_version>=1),
      applied_version INTEGER NOT NULL DEFAULT 0 CHECK(typeof(applied_version)='integer' AND applied_version>=0 AND applied_version<=desired_version),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','failed','synced')),
      attempts INTEGER NOT NULL DEFAULT 0 CHECK(typeof(attempts)='integer' AND attempts>=0),
      next_attempt_at TEXT,
      actor_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT
    );
    CREATE INDEX IF NOT EXISTS idx_course_sync_pending ON course_index_sync(status,next_attempt_at);
    `);
    const reportColumns = new Set((db.prepare('PRAGMA table_info(course_reports)').all() as {name:string}[]).map(row=>row.name));
    if (!reportColumns.has('processed_by')) db.exec('ALTER TABLE course_reports ADD COLUMN processed_by TEXT REFERENCES users(id) ON DELETE RESTRICT');
    if (!reportColumns.has('processed_at')) db.exec('ALTER TABLE course_reports ADD COLUMN processed_at TEXT');
    // IDs are unique across both managed page roles; teacher links are library scoped.
    // All triggers concern new module tables only, never host pages/spaces.
    for (const event of ['INSERT', 'UPDATE'] as const) {
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS course_teacher_library_${event.toLowerCase()}
        BEFORE ${event} ON course_course_teachers
        WHEN (SELECT library_id FROM course_courses WHERE id=NEW.course_id)
          != (SELECT library_id FROM course_teachers WHERE id=NEW.teacher_id)
        BEGIN SELECT RAISE(ABORT,'teacher library mismatch'); END;
        CREATE TRIGGER IF NOT EXISTS course_resource_teacher_library_${event.toLowerCase()}
        BEFORE ${event} ON course_resources
        WHEN NEW.teacher_id IS NOT NULL AND
          (SELECT library_id FROM course_courses WHERE id=NEW.course_id)
          != (SELECT library_id FROM course_teachers WHERE id=NEW.teacher_id)
        BEGIN SELECT RAISE(ABORT,'teacher library mismatch'); END;
        CREATE TRIGGER IF NOT EXISTS course_index_page_unique_${event.toLowerCase()}
        BEFORE ${event} ON course_courses
        WHEN EXISTS(SELECT 1 FROM course_resources WHERE page_id=NEW.index_page_id)
        BEGIN SELECT RAISE(ABORT,'page already registered as resource'); END;
        CREATE TRIGGER IF NOT EXISTS course_resource_page_unique_${event.toLowerCase()}
        BEFORE ${event} ON course_resources
        WHEN EXISTS(SELECT 1 FROM course_courses WHERE index_page_id=NEW.page_id)
        BEGIN SELECT RAISE(ABORT,'page already registered as course index'); END;
      `);
    }
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS course_teacher_library_change
      BEFORE UPDATE OF library_id ON course_teachers
      WHEN EXISTS(SELECT 1 FROM course_course_teachers ct JOIN course_courses c ON c.id=ct.course_id
        WHERE ct.teacher_id=NEW.id AND c.library_id!=NEW.library_id)
        OR EXISTS(SELECT 1 FROM course_resources r JOIN course_courses c ON c.id=r.course_id
        WHERE r.teacher_id=NEW.id AND c.library_id!=NEW.library_id)
      BEGIN SELECT RAISE(ABORT,'teacher library mismatch'); END;
      CREATE TRIGGER IF NOT EXISTS course_course_library_change
      BEFORE UPDATE OF library_id ON course_courses
      WHEN EXISTS(SELECT 1 FROM course_course_teachers ct JOIN course_teachers t ON t.id=ct.teacher_id
        WHERE ct.course_id=NEW.id AND t.library_id!=NEW.library_id)
        OR EXISTS(SELECT 1 FROM course_resources r JOIN course_teachers t ON t.id=r.teacher_id
        WHERE r.course_id=NEW.id AND t.library_id!=NEW.library_id)
      BEGIN SELECT RAISE(ABORT,'teacher library mismatch'); END;
    `);
    db.exec(`
      CREATE TABLE IF NOT EXISTS course_grants (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), library_id TEXT NOT NULL REFERENCES course_libraries(id),
        role TEXT NOT NULL CHECK(role IN ('teacher','assistant')), real_name TEXT NOT NULL, course_id TEXT REFERENCES course_courses(id),
        teacher_name TEXT NOT NULL DEFAULT '', expires_at TEXT, revoked_at TEXT, granted_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
        CHECK((role='teacher' AND course_id IS NULL AND expires_at IS NULL) OR (role='assistant' AND course_id IS NOT NULL AND expires_at IS NOT NULL))
      );
      CREATE INDEX IF NOT EXISTS course_grants_actor ON course_grants(user_id,library_id,revoked_at,expires_at);
      CREATE TABLE IF NOT EXISTS course_applications (
        id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),library_id TEXT NOT NULL REFERENCES course_libraries(id),
        role TEXT NOT NULL CHECK(role IN ('teacher','assistant')),real_name TEXT NOT NULL,course_name TEXT NOT NULL DEFAULT '',teacher_name TEXT NOT NULL DEFAULT '',
        grade TEXT NOT NULL DEFAULT '其他',category TEXT NOT NULL DEFAULT '其他',status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
        reason TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,reviewed_at TEXT,reviewed_by TEXT REFERENCES users(id),version INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS course_applications_pending ON course_applications(library_id,status,created_at);
      CREATE TABLE IF NOT EXISTS course_test_roles(user_id TEXT NOT NULL REFERENCES users(id),library_id TEXT NOT NULL REFERENCES course_libraries(id),target TEXT NOT NULL CHECK(target IN ('teacher','assistant','member')),course_id TEXT REFERENCES course_courses(id),PRIMARY KEY(user_id,library_id));
      CREATE TABLE IF NOT EXISTS course_lessons(course_id TEXT NOT NULL REFERENCES course_courses(id),year INTEGER NOT NULL,semester TEXT NOT NULL CHECK(semester IN ('春','秋','其他')),week INTEGER NOT NULL CHECK(week BETWEEN 1 AND 30),introduction TEXT NOT NULL DEFAULT '',lesson_date TEXT,version INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(course_id,year,semester,week));
      CREATE TABLE IF NOT EXISTS course_saved_courses(user_id TEXT NOT NULL REFERENCES users(id),course_id TEXT NOT NULL REFERENCES course_courses(id),created_at TEXT NOT NULL,PRIMARY KEY(user_id,course_id));
      CREATE TABLE IF NOT EXISTS course_download_history(user_id TEXT NOT NULL REFERENCES users(id),resource_id TEXT NOT NULL REFERENCES course_resources(id),created_at TEXT NOT NULL,PRIMARY KEY(user_id,resource_id));
      CREATE TABLE IF NOT EXISTS course_messages(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),library_id TEXT NOT NULL REFERENCES course_libraries(id),title TEXT NOT NULL,page_id TEXT REFERENCES pages(id),created_at TEXT NOT NULL,read_at TEXT);
      CREATE INDEX IF NOT EXISTS course_messages_actor ON course_messages(user_id,library_id,created_at);
    `);
    const addColumn = (table:string,name:string,definition:string) => {
      if (!(db.prepare(`PRAGMA table_info(${table})`).all() as {name:string}[]).some(c=>c.name===name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    };
    addColumn('course_courses','category',"TEXT NOT NULL DEFAULT '其他' CHECK(category IN ('专必','专选','公必','其他'))");
    addColumn('course_resources','week','INTEGER CHECK(week IS NULL OR week BETWEEN 1 AND 30)');
    addColumn('course_resources','lesson_date','TEXT');
    addColumn('course_uploads','storage_filename','TEXT');
    addColumn('course_uploads','content_signature','TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS course_uploads_hash ON course_uploads(sha256,size_bytes)');
    // NULL needs_ocr marks legacy rows whose OCR eligibility is not yet determined; backfill decides later.
    addColumn('course_uploads','needs_ocr','INTEGER');
    // Extraction cache keyed by content identity + engine identity; hits stay visible-scope free.
    db.exec(`
      CREATE TABLE IF NOT EXISTS course_ocr_cache (
        sha256 TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        provider_id TEXT NOT NULL,
        provider_version TEXT NOT NULL,
        config_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('queued','processing','success','failed')),
        ocr_signature TEXT CHECK(ocr_signature IS NULL OR json_valid(ocr_signature)),
        text_chars INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
        task_id TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(sha256,size_bytes,provider_id,provider_version,config_hash)
      );
      CREATE INDEX IF NOT EXISTS course_ocr_cache_active ON course_ocr_cache(status,updated_at);
    `);
    // Existing uploads remain available; only new known assistant uploads gain assistant-management rights.
    addColumn('course_resources','contributor_role',"TEXT NOT NULL DEFAULT 'teacher' CHECK(contributor_role IN ('teacher','assistant'))");
  })();
}
