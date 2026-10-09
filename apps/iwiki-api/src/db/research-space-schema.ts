import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import catalogSource from '../research-assets/competition-catalog.json' with { type: 'json' };

/**
 * 科研与项目空间 V1 的幂等 schema 初始化。
 *
 * 该领域沿用仓库现有的启动时 ensure 模式，不引入 ORM 或独立 migration。
 * 跨行/跨表业务规则（例如项目至少一位 lead、不可删除最后一位科研管理员）
 * 无法由 SQLite CHECK 表达，必须由后续领域 service 在事务中校验。
 */
export function importCompetitionCatalog(database: Database.Database, source = catalogSource): void {
  const timestamp = new Date().toISOString();
  const insert = database.prepare(`INSERT INTO research_competition_catalog
    (category,competition_name,organizer,class_level,bonus_level,award,previous_event_date,note,group_key,group_order,award_order,source_system)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,'competition-workbook')
    ON CONFLICT(category,group_key,award_order) DO UPDATE SET
      competition_name=excluded.competition_name,organizer=excluded.organizer,class_level=excluded.class_level,
      bonus_level=excluded.bonus_level,award=excluded.award,previous_event_date=excluded.previous_event_date,
      note=excluded.note,group_order=excluded.group_order,source_system=excluded.source_system`);
  const importState = database.prepare(`INSERT INTO research_catalog_import_state(source_system,digest,imported_at)
    VALUES ('competition-workbook',?,?) ON CONFLICT(source_system) DO UPDATE SET digest=excluded.digest,imported_at=excluded.imported_at`);
  const rows = (['科技类', '非科技类'] as const).flatMap((category) => source[category].flatMap((group, groupIndex) => {
    // Business identity excludes presentation/order metadata so workbook reorder or class-level edits do not retarget team posts.
    const stableIdentity = `${category}\0${group.competitionName.trim().normalize('NFKC')}\0${group.organizer.trim().normalize('NFKC')}`;
    const groupKey = `${category}:${createHash('sha256').update(stableIdentity).digest('hex').slice(0, 20)}`;
    const awards = group.awards.length ? group.awards : [{ bonusLevel: '', award: '' }];
    return awards.map((award, awardIndex) => ({ category, group, groupKey, groupIndex, award, awardIndex }));
  }));
  const digest = createHash('sha256').update(JSON.stringify(source)).digest('hex');
  const run = database.transaction(() => {
    const current = database.prepare("SELECT digest FROM research_catalog_import_state WHERE source_system='competition-workbook'").get() as { digest?: string } | undefined;
    if (current?.digest === digest) return;
    for (const { category, group, groupKey, groupIndex, award, awardIndex } of rows) {
      insert.run(category, group.competitionName, group.organizer, group.classLevel,
        award.bonusLevel || group.bonusLevel, award.award, group.previousEventDate, group.note,
        groupKey, groupIndex + 1, awardIndex + 1);
    }
    const keys = new Set(rows.map((row) => `${row.category}\0${row.groupKey}\0${row.awardIndex + 1}`));
    const stale = database.prepare("SELECT category,group_key,award_order FROM research_competition_catalog WHERE source_system='competition-workbook'").all() as Array<{category:string;group_key:string;award_order:number}>;
    const remove = database.prepare("DELETE FROM research_competition_catalog WHERE category=? AND group_key=? AND award_order=?");
    for (const row of stale) if (!keys.has(`${row.category}\0${row.group_key}\0${row.award_order}`)) remove.run(row.category,row.group_key,row.award_order);
    importState.run(digest, timestamp);
  });
  run();
}

export function ensureResearchSpaceSchema(database: Database.Database): void {
  database.exec(`
    /* ---- 导师与研究方向 ---- */
    CREATE TABLE IF NOT EXISTS research_professors (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      organization TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      profile_summary TEXT NOT NULL DEFAULT '',
      homepage_url TEXT,
      contact_summary TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      source_system TEXT NOT NULL DEFAULT 'manual',
      external_key TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_professors_user
      ON research_professors(user_id) WHERE user_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_professors_source_external
      ON research_professors(source_system, external_key) WHERE external_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_research_professors_status_sort_name
      ON research_professors(status, sort_order, name);
    CREATE INDEX IF NOT EXISTS idx_research_professors_name_nocase
      ON research_professors(name COLLATE NOCASE);

    CREATE TABLE IF NOT EXISTS research_directions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      plain_description TEXT NOT NULL DEFAULT '',
      undergraduate_work TEXT NOT NULL DEFAULT '',
      prerequisites TEXT NOT NULL DEFAULT '',
      keywords_json TEXT NOT NULL DEFAULT '[]',
      is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
      is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      source_system TEXT NOT NULL DEFAULT 'manual',
      external_key TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_directions_source_external
      ON research_directions(source_system, external_key) WHERE external_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_research_directions_enabled_featured_sort_name
      ON research_directions(is_enabled, is_featured DESC, sort_order, name);

    CREATE TABLE IF NOT EXISTS research_professor_directions (
      professor_id TEXT NOT NULL REFERENCES research_professors(id) ON DELETE CASCADE,
      direction_id TEXT NOT NULL REFERENCES research_directions(id) ON DELETE CASCADE,
      is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (professor_id, direction_id)
    );
    CREATE INDEX IF NOT EXISTS idx_research_professor_directions_direction
      ON research_professor_directions(direction_id, sort_order, professor_id);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_professor_directions_primary
      ON research_professor_directions(professor_id) WHERE is_primary = 1;

    /* ---- 课题组与组会 ---- */
    CREATE TABLE IF NOT EXISTS research_groups (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('research_group', 'lab')),
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      source_system TEXT NOT NULL DEFAULT 'manual',
      external_key TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_groups_source_external
      ON research_groups(source_system, external_key) WHERE external_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_research_groups_status_sort_name
      ON research_groups(status, sort_order, name);

    CREATE TABLE IF NOT EXISTS research_group_professors (
      group_id TEXT NOT NULL REFERENCES research_groups(id) ON DELETE CASCADE,
      professor_id TEXT NOT NULL REFERENCES research_professors(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('lead', 'member')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (group_id, professor_id)
    );
    CREATE INDEX IF NOT EXISTS idx_research_group_professors_professor
      ON research_group_professors(professor_id, sort_order, group_id);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_group_professors_lead
      ON research_group_professors(group_id) WHERE role = 'lead';

    CREATE TABLE IF NOT EXISTS research_meeting_schedules (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES research_groups(id) ON DELETE CASCADE,
      professor_id TEXT REFERENCES research_professors(id) ON DELETE SET NULL,
      subgroup_name TEXT NOT NULL DEFAULT '',
      topic TEXT NOT NULL DEFAULT '',
      weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
      meeting_mode TEXT NOT NULL CHECK (meeting_mode IN ('online', 'offline', 'hybrid')),
      location TEXT,
      meeting_code TEXT,
      join_url TEXT,
      join_note TEXT NOT NULL DEFAULT '',
      audience_note TEXT NOT NULL DEFAULT '',
      is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
      valid_from TEXT,
      valid_until TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      source_system TEXT NOT NULL DEFAULT 'manual',
      external_key TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      CHECK (
        length(start_time) = 5 AND start_time GLOB '[0-9][0-9]:[0-9][0-9]'
        AND CAST(substr(start_time, 1, 2) AS INTEGER) BETWEEN 0 AND 23
        AND CAST(substr(start_time, 4, 2) AS INTEGER) BETWEEN 0 AND 59
        AND length(end_time) = 5 AND end_time GLOB '[0-9][0-9]:[0-9][0-9]'
        AND CAST(substr(end_time, 1, 2) AS INTEGER) BETWEEN 0 AND 23
        AND CAST(substr(end_time, 4, 2) AS INTEGER) BETWEEN 0 AND 59
        AND start_time < end_time
      ),
      CHECK (valid_until IS NULL OR valid_from IS NULL OR valid_from <= valid_until),
      CHECK (
        meeting_mode <> 'online'
        OR trim(COALESCE(meeting_code, '')) <> ''
        OR trim(COALESCE(join_url, '')) <> ''
      )
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_meeting_schedules_source_external
      ON research_meeting_schedules(source_system, external_key) WHERE external_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_research_meetings_public_schedule
      ON research_meeting_schedules(status, is_public, weekday, start_time);
    CREATE INDEX IF NOT EXISTS idx_research_meetings_group
      ON research_meeting_schedules(group_id, status, weekday, start_time);
    CREATE INDEX IF NOT EXISTS idx_research_meetings_professor
      ON research_meeting_schedules(professor_id, status, weekday, start_time);

    /* ---- 项目、竞赛、活动、招募与组队 ---- */
    CREATE TABLE IF NOT EXISTS research_competitions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      typical_schedule TEXT NOT NULL DEFAULT '',
      bonus_info TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      official_url TEXT,
      is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      source_system TEXT NOT NULL DEFAULT 'manual',
      external_key TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_competitions_source_external
      ON research_competitions(source_system, external_key) WHERE external_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_research_competitions_status_featured_sort_name
      ON research_competitions(status, is_featured DESC, sort_order, name);

    CREATE TABLE IF NOT EXISTS research_competition_catalog (
      id INTEGER PRIMARY KEY,
      category TEXT NOT NULL CHECK (category IN ('科技类','非科技类')),
      competition_name TEXT NOT NULL,
      organizer TEXT NOT NULL DEFAULT '',
      class_level TEXT NOT NULL DEFAULT '',
      bonus_level TEXT NOT NULL DEFAULT '',
      award TEXT NOT NULL DEFAULT '',
      previous_event_date TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      group_key TEXT NOT NULL,
      group_order INTEGER NOT NULL,
      award_order INTEGER NOT NULL,
      source_system TEXT NOT NULL DEFAULT 'competition-workbook',
      UNIQUE(category, group_key, award_order)
    );
    CREATE INDEX IF NOT EXISTS idx_research_competition_catalog_category_order
      ON research_competition_catalog(category, group_order, award_order);

    CREATE TABLE IF NOT EXISTS research_space_publishers (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS research_space_role_memberships (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('research_admin','meeting_publisher','content_publisher','professor_manager')),
      added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(user_id,role)
    );
    CREATE INDEX IF NOT EXISTS idx_research_space_role_memberships_role ON research_space_role_memberships(role,user_id);

    CREATE TABLE IF NOT EXISTS research_catalog_import_state (
      source_system TEXT PRIMARY KEY,
      digest TEXT NOT NULL,
      imported_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS research_activities (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      activity_type TEXT NOT NULL CHECK (activity_type IN ('competition', 'activity', 'lecture', 'other')),
      source_name TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      detail_url TEXT,
      page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      starts_at TEXT,
      ends_at TEXT,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'ended', 'cancelled')),
      cancelled_from_status TEXT CHECK (cancelled_from_status IN ('draft', 'published', 'ended')),
      published_at TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      source_system TEXT NOT NULL DEFAULT 'manual',
      external_key TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      CHECK (ends_at IS NULL OR starts_at IS NULL OR starts_at <= ends_at)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_activities_source_external
      ON research_activities(source_system, external_key) WHERE external_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_research_activities_status_time
      ON research_activities(status, starts_at, ends_at);
    CREATE INDEX IF NOT EXISTS idx_research_activities_source
      ON research_activities(source_name, status, starts_at);

    CREATE TABLE IF NOT EXISTS research_projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'completed', 'cancelled')),
      starts_on TEXT,
      ends_on TEXT,
      detail_url TEXT,
      page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      source_system TEXT NOT NULL DEFAULT 'manual',
      external_key TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      CHECK (ends_on IS NULL OR starts_on IS NULL OR starts_on <= ends_on)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_projects_source_external
      ON research_projects(source_system, external_key) WHERE external_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_research_projects_status_sort_updated
      ON research_projects(status, sort_order, updated_at DESC);

    CREATE TABLE IF NOT EXISTS research_project_professors (
      project_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
      professor_id TEXT NOT NULL REFERENCES research_professors(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('lead', 'member')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      PRIMARY KEY (project_id, professor_id)
    );
    CREATE INDEX IF NOT EXISTS idx_research_project_professors_professor
      ON research_project_professors(professor_id, role, project_id);

    CREATE TABLE IF NOT EXISTS research_recruitments (
      id TEXT PRIMARY KEY,
      professor_id TEXT NOT NULL REFERENCES research_professors(id) ON DELETE RESTRICT,
      project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
      competition_id TEXT REFERENCES research_competitions(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      requirements TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      needed_roles_json TEXT NOT NULL DEFAULT '[]',
      deadline_at TEXT,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'ended', 'withdrawn')),
      published_at TEXT,
      ended_at TEXT,
      withdrawn_at TEXT,
      source_system TEXT NOT NULL DEFAULT 'manual',
      external_key TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_recruitments_source_external
      ON research_recruitments(source_system, external_key) WHERE external_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_research_recruitments_status_deadline
      ON research_recruitments(status, deadline_at);
    CREATE INDEX IF NOT EXISTS idx_research_recruitments_professor_status_updated
      ON research_recruitments(professor_id, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_research_recruitments_project
      ON research_recruitments(project_id, status);
    CREATE INDEX IF NOT EXISTS idx_research_recruitments_competition
      ON research_recruitments(competition_id, status);

    CREATE TABLE IF NOT EXISTS research_team_posts (
      id TEXT PRIMARY KEY,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      target_type TEXT NOT NULL CHECK (target_type IN ('competition', 'project', 'other', 'CATALOG_COMPETITION', 'ACTIVITY_POST')),
      association_type TEXT CHECK (association_type IN ('CATALOG_COMPETITION','ACTIVITY_POST')),
      target_id TEXT,
      competition_id TEXT REFERENCES research_competitions(id) ON DELETE SET NULL,
      project_id TEXT REFERENCES research_projects(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      initiator_grade TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed', 'withdrawn')),
      expires_at TEXT,
      source_system TEXT NOT NULL DEFAULT 'manual',
      external_key TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      CHECK (
        (target_type IN ('CATALOG_COMPETITION','ACTIVITY_POST') AND target_id IS NOT NULL AND competition_id IS NULL AND project_id IS NULL)
        OR
        (target_type = 'competition' AND competition_id IS NOT NULL AND project_id IS NULL)
        OR (target_type = 'project' AND project_id IS NOT NULL AND competition_id IS NULL)
        OR (target_type = 'other' AND competition_id IS NULL AND project_id IS NULL)
      )
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_team_posts_source_external
      ON research_team_posts(source_system, external_key) WHERE external_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_research_team_posts_status_expiry
      ON research_team_posts(status, expires_at, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_research_team_posts_created_by
      ON research_team_posts(created_by, updated_at DESC);

    CREATE TABLE IF NOT EXISTS research_team_post_roles (
      team_post_id TEXT NOT NULL REFERENCES research_team_posts(id) ON DELETE CASCADE,
      role_key TEXT NOT NULL,
      label TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (team_post_id, role_key)
    );

    /* ---- 文档绑定、业务权限、知识链接与同步 ---- */
    CREATE TABLE IF NOT EXISTS research_professor_document_bindings (
      professor_id TEXT PRIMARY KEY REFERENCES research_professors(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL UNIQUE REFERENCES pages(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'soft_deleted', 'unavailable')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS research_space_admins (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS research_knowledge_refs (
      id TEXT PRIMARY KEY,
      ref_type TEXT NOT NULL CHECK (ref_type IN ('course', 'research_direction', 'technology', 'lab', 'other')),
      ref_key TEXT NOT NULL,
      label TEXT NOT NULL,
      definition TEXT NOT NULL DEFAULT '',
      target_kind TEXT CHECK (target_kind IN ('document', 'route')),
      target_document_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      target_route TEXT,
      is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
      source_system TEXT NOT NULL DEFAULT 'manual',
      external_key TEXT,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      UNIQUE (ref_type, ref_key),
      CHECK (
        (target_kind IS NULL AND target_document_id IS NULL AND target_route IS NULL)
        /* ON DELETE SET NULL 后保留 document kind，resolver 可返回 missing/deleted 安全态。 */
        OR (target_kind = 'document' AND target_route IS NULL)
        OR (target_kind = 'route' AND target_document_id IS NULL AND target_route IS NOT NULL)
      )
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_research_knowledge_refs_source_external
      ON research_knowledge_refs(source_system, external_key) WHERE external_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_research_knowledge_refs_enabled_type_key
      ON research_knowledge_refs(is_enabled, ref_type, ref_key);
    CREATE INDEX IF NOT EXISTS idx_research_knowledge_refs_document
      ON research_knowledge_refs(target_document_id) WHERE target_document_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS research_managed_sections (
      id TEXT PRIMARY KEY,
      professor_id TEXT NOT NULL REFERENCES research_professors(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      section_key TEXT NOT NULL CHECK (section_key IN ('recruitments', 'projects')),
      last_render_hash TEXT,
      last_source_watermark TEXT,
      last_synced_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (document_id, section_key),
      UNIQUE (professor_id, section_key)
    );

    CREATE TABLE IF NOT EXISTS research_domain_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL CHECK (event_type IN (
        'recruitment.published', 'recruitment.updated', 'recruitment.ended',
        'recruitment.withdrawn', 'project.activated', 'project.updated',
        'project.completed', 'project.cancelled', 'professor.renamed'
      )),
      aggregate_type TEXT NOT NULL,
      aggregate_id TEXT NOT NULL,
      aggregate_version INTEGER NOT NULL CHECK (aggregate_version >= 1),
      professor_id TEXT NOT NULL REFERENCES research_professors(id) ON DELETE CASCADE,
      operation TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'processed', 'failed')),
      attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
      available_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      processed_at TEXT,
      last_error TEXT,
      UNIQUE (event_type, aggregate_type, aggregate_id, aggregate_version, professor_id)
    );
    CREATE INDEX IF NOT EXISTS idx_research_domain_events_poll
      ON research_domain_events(status, available_at, created_at);
    CREATE INDEX IF NOT EXISTS idx_research_domain_events_professor
      ON research_domain_events(professor_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS research_sync_logs (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES research_domain_events(id) ON DELETE CASCADE,
      idempotency_key TEXT NOT NULL UNIQUE,
      professor_id TEXT REFERENCES research_professors(id) ON DELETE SET NULL,
      document_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      section_key TEXT NOT NULL CHECK (section_key IN ('recruitments', 'projects')),
      actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      source_version INTEGER NOT NULL CHECK (source_version >= 1),
      operation TEXT NOT NULL,
      result TEXT NOT NULL DEFAULT 'pending' CHECK (result IN ('pending', 'succeeded', 'failed', 'skipped')),
      attempt_no INTEGER NOT NULL DEFAULT 1 CHECK (attempt_no >= 1),
      before_hash TEXT,
      after_hash TEXT,
      error_code TEXT,
      error_message TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_research_sync_logs_professor_time
      ON research_sync_logs(professor_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_research_sync_logs_source_version
      ON research_sync_logs(source_type, source_id, source_version);
    CREATE INDEX IF NOT EXISTS idx_research_sync_logs_event
      ON research_sync_logs(event_id, attempt_no);

    CREATE TABLE IF NOT EXISTS research_import_runs (
      id TEXT PRIMARY KEY,
      source_system TEXT NOT NULL,
      schema_version INTEGER NOT NULL CHECK (schema_version >= 1),
      dry_run INTEGER NOT NULL DEFAULT 1 CHECK (dry_run IN (0, 1)),
      status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
      summary_json TEXT NOT NULL DEFAULT '{}',
      error_json TEXT,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_research_import_runs_source_created
      ON research_import_runs(source_system, created_at DESC);
  `);

  // Idempotent source import; workbook rows retain a stable parent key so the API
  // can return award groups without repeating the competition name.
  const hasColumn = (table: string, column: string) =>
    (database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((item) => item.name === column);
  if (!hasColumn('research_activities', 'page_id')) database.exec('ALTER TABLE research_activities ADD COLUMN page_id TEXT REFERENCES pages(id) ON DELETE SET NULL');
  if (!hasColumn('research_activities', 'cancelled_from_status')) database.exec("ALTER TABLE research_activities ADD COLUMN cancelled_from_status TEXT CHECK (cancelled_from_status IN ('draft', 'published', 'ended'))");
  if (!hasColumn('research_projects', 'page_id')) database.exec('ALTER TABLE research_projects ADD COLUMN page_id TEXT REFERENCES pages(id) ON DELETE SET NULL');
  if (!hasColumn('research_team_posts', 'target_id')) database.exec('ALTER TABLE research_team_posts ADD COLUMN target_id TEXT');
  if (!hasColumn('research_team_posts', 'association_type')) database.exec("ALTER TABLE research_team_posts ADD COLUMN association_type TEXT CHECK (association_type IN ('CATALOG_COMPETITION','ACTIVITY_POST'))");
  database.prepare(`INSERT OR IGNORE INTO research_space_role_memberships(user_id,role,added_by,created_at)
    SELECT user_id,'content_publisher',added_by,created_at FROM research_space_publishers`).run();
  importCompetitionCatalog(database);
}
