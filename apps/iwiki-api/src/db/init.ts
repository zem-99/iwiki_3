import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import * as sqliteVec from 'sqlite-vec';
import { initCourseSchema } from '../services/course-resources/schema.js';
import { initResearchMeetingSchema } from '../services/research-meetings.js';
import { initOrganizationSchema } from '../services/organization-work/schema.js';
import { ensureResearchSpaceSchema } from './research-space-schema.js';
import { initMilitarySchema } from '../services/military-resources/schema.js';
import { ensureOrganizationSchema } from './organization-schema.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.IWIKI_DATA_DIR ?? join(__dirname, '../../data');
mkdirSync(dataDir, { recursive: true });

const dbPath = join(dataDir, 'iwiki.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// 加载 sqlite-vec 扩展（可选能力；失败则向量召回回退余弦全量，功能不中断）
let vec0Available = false;
try {
  sqliteVec.load(db);
  db.prepare('SELECT vec_version()').get();
  vec0Available = true;
} catch (e) {
  console.warn(
    '[rag] sqlite-vec 不可用，向量召回回退余弦全量:',
    e instanceof Error ? e.message : e
  );
}

export function isVec0Available(): boolean {
  return vec0Available;
}

export function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT '编辑者',
      onboarding_completed INTEGER NOT NULL DEFAULT 0,
      onboarding_step INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT ''
    );

    /* ---- 作业收集：老师发起收集，学生在收集下各写一篇文档提交 ---- */
    CREATE TABLE IF NOT EXISTS assignment_collections (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      /* 截止修改时间（ISO 字符串）；NULL = 不限时。过期后学生不能再提交/修改 */
      due_at TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      /* 可选：模板文档（发起者选一篇文档，提交时其内容作为作业初始内容） */
      template_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL
    );
    /* 一篇文档即一份作业；每人每收集只有一份（重复提交=更新同一篇） */
    CREATE TABLE IF NOT EXISTS assignment_submissions (
      id TEXT PRIMARY KEY,
      collection_id TEXT NOT NULL REFERENCES assignment_collections(id) ON DELETE CASCADE,
      page_id TEXT NOT NULL UNIQUE REFERENCES pages(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES users(id),
      submitted_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_assignment_submissions_collection
      ON assignment_submissions(collection_id);
    /* 空间级作业角色：谁是指定老师、谁是批改同学（teacher 隐含 reviewer） */
    CREATE TABLE IF NOT EXISTS space_assignment_roles (
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      role TEXT NOT NULL CHECK (role IN ('teacher', 'reviewer')),
      PRIMARY KEY (space_id, user_id, role)
    );
    /*
     * 定时提醒：老师给「还没交的人」设一个提醒时间，到点自动催。
     * 一次性任务（status: pending → sent / canceled），到点扫描时幂等领取（条件 UPDATE）。
     */
    CREATE TABLE IF NOT EXISTS assignment_reminders (
      id TEXT PRIMARY KEY,
      collection_id TEXT NOT NULL REFERENCES assignment_collections(id) ON DELETE CASCADE,
      /* 提醒时间（epoch ms） */
      remind_at INTEGER NOT NULL,
      /* 渠道：JSON { inApp: boolean, email: boolean } */
      channels TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL,
      sent_at INTEGER,
      sent_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_assignment_reminders_due
      ON assignment_reminders(status, remind_at);
    CREATE INDEX IF NOT EXISTS idx_assignment_submissions_page
      ON assignment_submissions(page_id);
    CREATE INDEX IF NOT EXISTS idx_assignment_roles_space
      ON space_assignment_roles(space_id);

    /* ---- Agent 用户独有记忆：跨会话的用户画像，让 Agent 越用越顺手 ---- */
    CREATE TABLE IF NOT EXISTS agent_user_memories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      /* 一句第三人称描述，如「用户希望回复先给结论」 */
      content TEXT NOT NULL,
      /* preference=偏好 / fact=长期事实 / habit=工作习惯 / goal=目标 */
      kind TEXT NOT NULL DEFAULT 'preference',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      /* 同一用户不存重复内容（重复调用 = 更新） */
      UNIQUE(user_id, content)
    );
    CREATE INDEX IF NOT EXISTS idx_agent_memories_user
      ON agent_user_memories(user_id, updated_at);

    CREATE TABLE IF NOT EXISTS document_templates (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      editor_mode TEXT NOT NULL DEFAULT 'rich' CHECK (editor_mode IN ('rich', 'markdown')),
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_document_templates_team
      ON document_templates(team_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS spaces (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id),
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      visibility TEXT NOT NULL DEFAULT 'public',
      updated_at TEXT NOT NULL,
      owner_id TEXT REFERENCES users(id),
      is_personal INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS space_allowed_users (
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY (space_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS space_quotas (
      space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
      max_pages INTEGER,
      max_bytes INTEGER,
      updated_at TEXT NOT NULL,
      updated_by TEXT
    );

    CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      visibility TEXT NOT NULL DEFAULT 'public',
      editor_id TEXT NOT NULL REFERENCES users(id),
      view_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      allow_all_edit INTEGER NOT NULL DEFAULT 0,
      published INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS page_allowed_users (
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY (page_id, user_id)
    );

    -- 目录/配额/统计都按 space_id 过滤文档，缺索引会退化成全表扫描
    CREATE INDEX IF NOT EXISTS idx_pages_space ON pages(space_id);

    CREATE TABLE IF NOT EXISTS page_drafts (
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      visibility TEXT NOT NULL DEFAULT 'public',
      allowed_user_ids TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (page_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS access_requests (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS access_grants (
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      granted_at TEXT NOT NULL,
      PRIMARY KEY (page_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS page_views (
      user_id TEXT NOT NULL REFERENCES users(id),
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      space_id TEXT NOT NULL,
      viewed_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_page_views_user ON page_views(user_id, viewed_at DESC);

    CREATE TABLE IF NOT EXISTS page_favorites (
      user_id TEXT NOT NULL REFERENCES users(id),
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      space_id TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      favorited_at TEXT NOT NULL,
      pinned_at TEXT,
      PRIMARY KEY (user_id, page_id)
    );

    CREATE INDEX IF NOT EXISTS idx_page_favorites_user
      ON page_favorites(user_id, pinned DESC, favorited_at DESC);

    -- 文档评论（Markdown 正文）
    CREATE TABLE IF NOT EXISTS page_comments (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      parent_id TEXT REFERENCES page_comments(id) ON DELETE CASCADE,
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_page_comments_page
      ON page_comments(page_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_page_comments_parent
      ON page_comments(parent_id);

    -- 按文档可调的评论/批注上限（作者或平台管理员设置；缺省回落默认值）
    CREATE TABLE IF NOT EXISTS page_comment_settings (
      page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
      max_comments INTEGER,
      max_annotations INTEGER,
      updated_at TEXT NOT NULL,
      updated_by TEXT
    );

    -- 行内批注：quote + 前后文用于在渲染结果里重新定位；comment_id 为空表示批注文档正文
    CREATE TABLE IF NOT EXISTS page_annotations (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      comment_id TEXT REFERENCES page_comments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      quote TEXT NOT NULL,
      prefix TEXT NOT NULL DEFAULT '',
      suffix TEXT NOT NULL DEFAULT '',
      start_offset INTEGER NOT NULL DEFAULT -1,
      end_offset INTEGER NOT NULL DEFAULT -1,
      body TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_page_annotations_page
      ON page_annotations(page_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT '',
      user_name TEXT NOT NULL DEFAULT '',
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL DEFAULT '',
      target_id TEXT NOT NULL DEFAULT '',
      status INTEGER NOT NULL DEFAULT 0,
      ip TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action, created_at DESC);

    CREATE TABLE IF NOT EXISTS user_posts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_admins (
      oauth_id TEXT PRIMARY KEY,
      added_by TEXT REFERENCES users(id),
      added_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      updated_by TEXT REFERENCES users(id)
    );
  `);
  ensureUserOAuthColumns();
  ensureUserOnboardingColumns();
  ensurePlatformAdminsTable();
  ensureCommentParentColumn();
  ensureDiscussionSchema();
  ensurePlatformSettingsTable();
  ensureSpacePersonalColumns();
  ensureTeamAccessTables();
  // parent_id 必须先于 is_root 建立：ensureSpaceIsRootColumn 的回填依赖 parent_id
  ensureSpaceParentColumn();
  ensureSpaceIsRootColumn();
  backfillPersonalSubSpaces();
  ensurePageEditorsTable();
  ensurePageEditorModeColumn();
  ensurePagePermissionModeColumn();
  ensurePageTrashColumn();
  ensureAssignmentColumns();
  // 注意：存量 Agent 笔记的私有化迁移（ensureAgentNotesPrivate）不在启动时执行，
  // 由管理员在「平台管理 → RAG 知识库检索」手动触发（POST /admin/rag/fix-agent-notes）。
  ensurePageTypeColumns();
  ensurePageDraftTeamsColumn();
  ensurePageRagChunksTable();
  ensureRagFileTables();
  ensureWikiCollabTables();
  ensureAccessRequestColumns();
  ensureEmailActionTokensTable();
  ensureApiTokensTable();
  ensureUserSessionsTable();
  ensureLocalCredentialsTable();
  // 组织体系依赖 users / teams / spaces / user_sessions，必须放在这些表补齐之后
  ensureOrganizationSchema(db);
  ensureCodeWikiTables();
  ensureCodeWikiQuotaRequestTable();
  ensureCodeWikiProUsageTable();
  ensureTeamJoinTables();
  ensureGlossaryTermsTable();
  ensureLinkTables();
  ensureProjectionManifestTable();
  initCourseSchema(db);
  initResearchMeetingSchema(db);
  initOrganizationSchema(db);
  initMilitarySchema(db);
  ensureResearchSpaceSchema(db);
}

/**
 * 链接索引（FM 规范 v1 §6）—— wikilink 的写入时预解析存储。
 *
 * 设计对照 MediaWiki pagelinks：断链是一等行（target_page_id 为 NULL，不丢弃），
 * 但解析改为写入时预解析到 id（MediaWiki 是查询期按标题 JOIN）——id 寻址使
 * 目标文档改名对已解析链接零影响，反链查询退化为纯索引扫描。
 * raw_text 不含 #锚点与 |别名（二者单列），断链回填按 raw_text 精确匹配。
 *
 * 表达式唯一索引用 IFNULL 归一 NULL：SQLite 唯一索引视 NULL 互不相等，
 * 直接建在可空列上无法起到「同页同链接去重」作用。
 */
function ensureLinkTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS page_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_page_id TEXT NOT NULL,
      target_page_id TEXT NULL,
      raw_text TEXT NOT NULL,
      display_text TEXT,
      heading TEXT,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_page_links_unique
      ON page_links(source_page_id, raw_text, IFNULL(heading, ''), IFNULL(display_text, ''));
    CREATE INDEX IF NOT EXISTS idx_page_links_target
      ON page_links(target_page_id, source_page_id);
    CREATE INDEX IF NOT EXISTS idx_page_links_broken
      ON page_links(target_page_id, raw_text);

    CREATE TABLE IF NOT EXISTS page_title_aliases (
      page_id TEXT NOT NULL,
      alias TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(page_id, alias)
    );
    CREATE INDEX IF NOT EXISTS idx_page_title_alias ON page_title_aliases(alias);

    /*
     * 标题别名触发器（FM 规范 §3.5）：任何写路径改标题（协同保存 / PATCH meta /
     * 课件宿主页同步 / 未来同步引擎）都自动记录旧标题。用触发器而非散落挂钩，
     * 因为标题变更点有 8+ 处且会继续增加；触发器是唯一能全覆盖且不被绕过的位置。
     * wiki_revision 不存标题，历史改名无法回填——别名自部署起开始记录。
     */
    CREATE TRIGGER IF NOT EXISTS trg_pages_title_alias
    AFTER UPDATE OF title ON pages
    WHEN NEW.title != OLD.title AND NEW.deleted_at IS NULL
    BEGIN
      INSERT OR IGNORE INTO page_title_aliases (page_id, alias, created_at)
      VALUES (NEW.id, OLD.title, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    END;
  `);
}

/**
 * 投影清单（FM 规范 §8 / M3）：文件树投影的状态账本。
 * rev_key = latest_rev_no + 内容 hash 前缀——变更检测的最小充分量。
 * 一致性顺序铁律：先写文件、后记清单（崩溃窗口=文件新/清单旧，对账自愈）。
 */
function ensureProjectionManifestTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projection_manifest (
      page_id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      rev_key TEXT NOT NULL,
      content_sha TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_projection_space ON projection_manifest(space_id);
    CREATE INDEX IF NOT EXISTS idx_projection_relpath ON projection_manifest(rel_path);
  `);
  // 摄取透传字段（FM 规范原则 7）：未知 frontmatter 字段原文往返，导出时写回
  const cols = db.prepare('PRAGMA table_info(pages)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'fm_extra')) {
    db.exec(`ALTER TABLE pages ADD COLUMN fm_extra TEXT`);
  }
}

/**
 * 评论区「楼中楼」：page_comments.parent_id 指向顶层评论。
 * 新库在建表语句里已包含该列，这里只为「上一版已建过评论表」的库补列。
 */
function ensureCommentParentColumn() {
  const cols = db.prepare('PRAGMA table_info(page_comments)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'parent_id')) {
    db.exec(
      'ALTER TABLE page_comments ADD COLUMN parent_id TEXT REFERENCES page_comments(id) ON DELETE CASCADE'
    );
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_page_comments_parent ON page_comments(parent_id)');
}

/** Additive migration: legacy comments remain ordinary comments. */
function ensureDiscussionSchema() {
  const cols = db.prepare('PRAGMA table_info(page_comments)').all() as { name: string }[];
  if (!cols.some((column) => column.name === 'comment_type')) {
    db.exec("ALTER TABLE page_comments ADD COLUMN comment_type TEXT NOT NULL DEFAULT 'comment' CHECK (comment_type IN ('comment', 'question'))");
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_page_comments_questions ON page_comments(comment_type, created_at DESC);
    CREATE TABLE IF NOT EXISTS topic_discussions (
      id TEXT PRIMARY KEY,
      topic TEXT NOT NULL CHECK (topic IN ('research', 'postgraduate', 'career')),
      hash TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      quote TEXT NOT NULL DEFAULT '',
      anchor_json TEXT NOT NULL DEFAULT '',
      resolved INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
      comment_type TEXT NOT NULL DEFAULT 'comment' CHECK (comment_type IN ('comment', 'question')),
      parent_id TEXT REFERENCES topic_discussions(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_topic_discussions_topic ON topic_discussions(topic, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_topic_discussions_parent ON topic_discussions(parent_id);
    CREATE INDEX IF NOT EXISTS idx_topic_discussions_questions ON topic_discussions(comment_type, created_at DESC);
  `);
}

/**
 * 团队加入机制：
 * - teams.join_mode：open=免审批直接加入 / approval=需管理员审批 / closed=仅管理员添加
 * - team_invites：邀请码（可指定角色、有效期、使用次数）
 * - team_join_requests：自助申请入组记录
 * - spaces.member_access：团队成员（role=member）在该空间的写权限：editor=可编辑 / viewer=只读
 */
function ensureTeamJoinTables() {
  const teamCols = db.prepare('PRAGMA table_info(teams)').all() as { name: string }[];
  if (!teamCols.some((c) => c.name === 'join_mode')) {
    // 默认「需审批」：存量团队保持保守策略，由管理员显式开放
    db.exec(`ALTER TABLE teams ADD COLUMN join_mode TEXT NOT NULL DEFAULT 'approval'`);
  }

  const spaceCols = db.prepare('PRAGMA table_info(spaces)').all() as { name: string }[];
  if (!spaceCols.some((c) => c.name === 'member_access')) {
    // 默认「可编辑」：团队空间面向协作，成员进来就能写（原先硬性只读不符合直觉）
    db.exec(`ALTER TABLE spaces ADD COLUMN member_access TEXT NOT NULL DEFAULT 'editor'`);
  }
  if (!spaceCols.some((c) => c.name === 'open_edit')) {
    // 空间级「全员可编辑」（公共知识库开放共建）：开启后任何登录用户可编辑空间内 public 文档
    db.exec(`ALTER TABLE spaces ADD COLUMN open_edit INTEGER NOT NULL DEFAULT 0`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS team_invites (
      code TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      expires_at TEXT,
      max_uses INTEGER,
      used_count INTEGER NOT NULL DEFAULT 0,
      revoked INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_team_invites_team ON team_invites(team_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS team_join_requests (
      id TEXT PRIMARY KEY,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      created_at TEXT NOT NULL,
      decided_at TEXT,
      decided_by TEXT REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_team_join_requests_team ON team_join_requests(team_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_team_join_requests_user ON team_join_requests(user_id, created_at DESC);
  `);
}

function ensureTeamAccessTables() {
  const teamCols = db.prepare('PRAGMA table_info(teams)').all() as { name: string }[];
  const teamNames = new Set(teamCols.map((c) => c.name));
  if (!teamNames.has('created_by')) db.exec(`ALTER TABLE teams ADD COLUMN created_by TEXT REFERENCES users(id)`);
  if (!teamNames.has('created_at')) db.exec(`ALTER TABLE teams ADD COLUMN created_at TEXT`);
  if (!teamNames.has('updated_at')) db.exec(`ALTER TABLE teams ADD COLUMN updated_at TEXT`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS team_members (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
      joined_at TEXT NOT NULL,
      added_by TEXT REFERENCES users(id),
      PRIMARY KEY (team_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members(user_id, team_id);

    CREATE TABLE IF NOT EXISTS space_allowed_teams (
      space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      access_role TEXT NOT NULL DEFAULT 'viewer' CHECK (access_role IN ('viewer', 'editor')),
      PRIMARY KEY (space_id, team_id)
    );
    CREATE INDEX IF NOT EXISTS idx_space_allowed_teams_team ON space_allowed_teams(team_id, space_id);

    -- 文档级「用户组授权」：以用户组（team）为主体整组授权，组成员动态生效
    -- （新入组成员自动获得对应权限，退出自动失去）。与空间级 space_allowed_teams 同一套语义。
    CREATE TABLE IF NOT EXISTS page_allowed_teams (
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      access_role TEXT NOT NULL DEFAULT 'viewer' CHECK (access_role IN ('viewer', 'editor')),
      PRIMARY KEY (page_id, team_id)
    );
    CREATE INDEX IF NOT EXISTS idx_page_allowed_teams_team ON page_allowed_teams(team_id, page_id);
  `);
}

/** rich = 所见即所得；markdown = 源码双栏。Skill/API 带正文创建默认 markdown */
function ensurePageEditorModeColumn() {
  const cols = db.prepare('PRAGMA table_info(pages)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'editor_mode')) {
    db.exec(`ALTER TABLE pages ADD COLUMN editor_mode TEXT NOT NULL DEFAULT 'rich'`);
  }
  // 草稿态：0=未发布（仅创建者可见的草稿），1=已发布。
  // 旧数据全部视为已发布，避免存量文档突然消失。
  if (!cols.some((c) => c.name === 'published')) {
    db.exec(`ALTER TABLE pages ADD COLUMN published INTEGER NOT NULL DEFAULT 1`);
  }
}

/**
 * 权限来源：inherit=跟随父文档 / 所属空间（创建、移动时自动重算），
 * custom=用户在权限弹窗里手动改过。存量文档一律置 custom——
 * 只让新建与移动走继承，不动任何现有文档的权限，避免一次性放开。
 */
function ensurePagePermissionModeColumn() {
  const cols = db.prepare('PRAGMA table_info(pages)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'permission_mode')) {
    db.exec(`ALTER TABLE pages ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'custom'`);
  }
}

/** 软删除：回收站保留页面及其版本/权限数据，恢复前不出现在目录。 */
function ensurePageTrashColumn() {
  const cols = db.prepare('PRAGMA table_info(pages)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'deleted_at')) {
    db.exec(`ALTER TABLE pages ADD COLUMN deleted_at TEXT DEFAULT NULL`);
  }
  if (!cols.some((c) => c.name === 'deletion_batch_id')) {
    db.exec(`ALTER TABLE pages ADD COLUMN deletion_batch_id TEXT DEFAULT NULL`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_pages_deleted_at ON pages(deleted_at)');
}

/** 作业收集表加列：模板文档 / 收集空间（存量库兼容） */
function ensureAssignmentColumns() {
  const hasTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='assignment_collections'").get();
  if (!hasTable) return;
  const cols = db.prepare('PRAGMA table_info(assignment_collections)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'template_page_id')) {
    db.exec(`ALTER TABLE assignment_collections ADD COLUMN template_page_id TEXT REFERENCES pages(id) DEFAULT NULL`);
  }
  /* 收集空间：发起收集时自动创建，提交文档都落在里面；删除收集即整空间清理 */
  if (!cols.some((c) => c.name === 'collection_space_id')) {
    db.exec(`ALTER TABLE assignment_collections ADD COLUMN collection_space_id TEXT REFERENCES spaces(id) DEFAULT NULL`);
  }
  /* 上次提醒时间（手动/定时共用）：界面上显示「上次提醒」，也避免误以为没发出去 */
  if (!cols.some((c) => c.name === 'last_reminder_at')) {
    db.exec(`ALTER TABLE assignment_collections ADD COLUMN last_reminder_at INTEGER DEFAULT NULL`);
  }
}

/**
 * 【数据迁移】Agent 生成的笔记一律私有。
 *
 * 历史 write_note 曾把共享空间的笔记默认设为 public —— AI 笔记是个人知识
 * 沉淀，public 会让全平台用户（包括无该空间权限者）在检索与直链中看到，
 * 即「无权限文档被 RAG 到」的根因。此迁移按笔记固定署名头精确识别：
 * - visibility 收敛为 private；
 * - 白名单收敛为创建者本人（清掉历史遗留的其他人白名单，防白名单污染）。
 * 幂等：仅处理仍为 public 的 Agent 笔记；用户手动公开的非 Agent 文档不受影响。
 */
/** Actorless migrations must preserve registered source access until an authenticated repair. */
export function assertActorlessCourseAccessRepair(pageIds: string[]): void {
  if (!pageIds.length || !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='course_courses'").get()) return;
  const referenced=db.prepare(`SELECT 1 FROM course_courses WHERE index_page_id=?
    UNION ALL SELECT 1 FROM course_resources WHERE page_id=?
    UNION ALL SELECT 1 FROM course_teachers WHERE page_id=? LIMIT 1`);
  if (pageIds.some(id=>referenced.get(id,id,id))) {
    throw Object.assign(new Error('自动权限修复涉及课程登记或教师引用，请由真实操作账号执行安全修复或迁移；修改未保存'),{status:409,code:'CONFLICT'});
  }
}
export function ensureAgentNotesPrivate(onAccessChanged?: (pageIds:string[])=>void): number {
  // 识别所有 Agent 笔记（按固定署名头，不限可见性——private+白名单污染同样处理）
  const notes = db
    .prepare(
      `SELECT p.id, p.editor_id, s.is_personal
       FROM pages p JOIN spaces s ON s.id = p.space_id
       WHERE p.deleted_at IS NULL AND p.content LIKE '%由 AI Agent 生成于%'`
    )
    .all() as { id: string; editor_id: string; is_personal: number }[];
  if (!notes.length) return 0;

  const ids = notes.map((n) => n.id);
  const changedIds=notes.filter(note=>Boolean(db.prepare(`SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id
    WHERE p.id=? AND (p.visibility != CASE WHEN s.is_personal=1 THEN 'private' ELSE 'public' END
      OR EXISTS(SELECT 1 FROM page_allowed_users a WHERE a.page_id=p.id AND (s.is_personal!=1 OR a.user_id!=p.editor_id))
      OR (s.is_personal=1 AND NOT EXISTS(SELECT 1 FROM page_allowed_users a WHERE a.page_id=p.id AND a.user_id=p.editor_id))
      OR EXISTS(SELECT 1 FROM page_allowed_teams a WHERE a.page_id=p.id)
      OR EXISTS(SELECT 1 FROM access_grants a WHERE a.page_id=p.id))`).get(note.id))).map(note=>note.id);
  if (!onAccessChanged) assertActorlessCourseAccessRepair(changedIds);
  const inClauses = ids.map(() => '?').join(',');
  const args = [...ids];

  // 可见性按空间语义归位（与页面端一致）：个人空间→private；组/公共空间→组内可见
  const setVis = db.prepare(
    `UPDATE pages SET visibility = (
       SELECT CASE WHEN s.is_personal = 1 THEN 'private' ELSE 'public' END
       FROM spaces s WHERE s.id = pages.space_id
     )
     WHERE id = ?`
  );
  // 页面级例外授权全部清掉：可见性回归空间闸门决定
  const cleanWhitelist = db.prepare(`DELETE FROM page_allowed_users WHERE page_id IN (${inClauses})`);
  const cleanTeams = db.prepare(`DELETE FROM page_allowed_teams WHERE page_id IN (${inClauses})`);
  const cleanGrants = db.prepare(`DELETE FROM access_grants WHERE page_id IN (${inClauses})`);
  // 个人空间的笔记恢复创建者白名单（空间私有语义下的唯一可见者）
  const restoreOwner = db.prepare(
    `INSERT OR IGNORE INTO page_allowed_users (page_id, user_id)
     SELECT p.id, p.editor_id FROM pages p
     JOIN spaces s ON s.id = p.space_id
     WHERE p.id = ? AND s.is_personal = 1`
  );

  const run = db.transaction(() => {
    cleanWhitelist.run(...args);
    cleanTeams.run(...args);
    cleanGrants.run(...args);
    for (const note of notes) {
      setVis.run(note.id);
      restoreOwner.run(note.id);
    }
    onAccessChanged?.(changedIds);
  });
  run();
  console.log(`[migrate] ${notes.length} 篇 Agent 笔记已按空间语义收敛：页面级例外授权清空，个人空间笔记仅创建者可见`);
  return notes.length;
}

/** 页面类型配置：旧页面统一视为富文档，结构化配置与正文分离。 */
function ensurePageTypeColumns() {
  const pageCols = db.prepare('PRAGMA table_info(pages)').all() as { name: string }[];
  if (!pageCols.some((c) => c.name === 'page_type')) {
    db.exec(`ALTER TABLE pages ADD COLUMN page_type TEXT NOT NULL DEFAULT 'doc'`);
  }
  if (!pageCols.some((c) => c.name === 'page_config')) {
    db.exec(`ALTER TABLE pages ADD COLUMN page_config TEXT NOT NULL DEFAULT '{}'`);
  }
  const draftCols = db.prepare('PRAGMA table_info(page_drafts)').all() as { name: string }[];
  if (!draftCols.some((c) => c.name === 'base_rev_no')) {
    db.exec('ALTER TABLE page_drafts ADD COLUMN base_rev_no INTEGER DEFAULT NULL');
  }
  if (!draftCols.some((c) => c.name === 'page_type')) {
    db.exec(`ALTER TABLE page_drafts ADD COLUMN page_type TEXT NOT NULL DEFAULT 'doc'`);
  }
  if (!draftCols.some((c) => c.name === 'page_config')) {
    db.exec(`ALTER TABLE page_drafts ADD COLUMN page_config TEXT NOT NULL DEFAULT '{}'`);
  }
}

/** 云草稿里的用户组授权（JSON 数组），与 allowed_user_ids 同寿命 */
function ensurePageDraftTeamsColumn() {
  const cols = db.prepare('PRAGMA table_info(page_drafts)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'allowed_teams')) {
    db.exec(`ALTER TABLE page_drafts ADD COLUMN allowed_teams TEXT NOT NULL DEFAULT '[]'`);
  }
}

function ensureCodeWikiTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS code_wikis (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      repo_url TEXT NOT NULL,
      repo_url_norm TEXT NOT NULL,
      repo_name TEXT NOT NULL DEFAULT '',
      default_branch TEXT,
      head_commit TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      progress INTEGER NOT NULL DEFAULT 0,
      stage_message TEXT NOT NULL DEFAULT '',
      root_page_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      space_id TEXT NOT NULL,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, repo_url_norm)
    );
    CREATE INDEX IF NOT EXISTS idx_code_wikis_user ON code_wikis(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_code_wikis_status ON code_wikis(status);

    CREATE TABLE IF NOT EXISTS code_wiki_files (
      code_wiki_id TEXT NOT NULL REFERENCES code_wikis(id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      page_id TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (code_wiki_id, path)
    );
  `);
  const cols = db.prepare('PRAGMA table_info(code_wikis)').all() as { name: string }[];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('model_id')) {
    db.exec(`ALTER TABLE code_wikis ADD COLUMN model_id TEXT`);
  }
  if (!names.has('progress_detail')) {
    db.exec(`ALTER TABLE code_wikis ADD COLUMN progress_detail TEXT`);
  }
  if (!names.has('wiki_space_id')) {
    db.exec(`ALTER TABLE code_wikis ADD COLUMN wiki_space_id TEXT`);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS code_wiki_jobs (
      id TEXT PRIMARY KEY,
      code_wiki_id TEXT NOT NULL REFERENCES code_wikis(id) ON DELETE CASCADE,
      mode TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      attempts INTEGER NOT NULL DEFAULT 0,
      locked_at TEXT,
      locked_by TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_code_wiki_jobs_poll
      ON code_wiki_jobs(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_code_wiki_jobs_wiki
      ON code_wiki_jobs(code_wiki_id, status);
  `);
}

function ensureCodeWikiProUsageTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS code_wiki_pro_usage (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      code_wiki_id TEXT NOT NULL,
      job_id TEXT,
      mode TEXT NOT NULL DEFAULT 'generate',
      status TEXT NOT NULL DEFAULT 'reserved',
      created_at TEXT NOT NULL,
      consumed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_code_wiki_pro_usage_user
      ON code_wiki_pro_usage(user_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_code_wiki_pro_usage_wiki
      ON code_wiki_pro_usage(code_wiki_id, status);
  `);
}

function ensureApiTokensTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS api_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);
  `);
  // MCP 权限分级（总体计划 M5 / 安全模型 L0-L3）：read=只读 / read-write=个人+有权限写 /
  // full=写。既有 token 迁移为 read（最小权限原则；需要写的用户在管理页显式升级）。
  const cols = db.prepare('PRAGMA table_info(api_tokens)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'scope')) {
    db.exec(`ALTER TABLE api_tokens ADD COLUMN scope TEXT NOT NULL DEFAULT 'read'`);
  }
}

/**
 * 登录会话表：users.id 不再当 Bearer token 用（可枚举 → 可冒充），
 * 改为服务端签发的随机 token，库里只存 SHA-256。详见 services/session.ts。
 */
function ensureUserSessionsTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      user_agent TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_expiry ON user_sessions(expires_at);
  `);
}

/** 故障兜底：本地备用密码，只在 UniSSO 不可用时允许登录 */
function ensureLocalCredentialsTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS local_credentials (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      password_hash TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

/** 公共词库：全局术语表。doc_id 指向关联文档（文档删除时置空，词条本身保留）。 */
function ensureGlossaryTermsTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS glossary_terms (
      id TEXT PRIMARY KEY,
      term TEXT NOT NULL,
      /* 别名：JSON 数组字符串，如 ["权限点","权限位"] */
      aliases TEXT NOT NULL DEFAULT '[]',
      definition TEXT NOT NULL DEFAULT '',
      doc_id TEXT REFERENCES pages(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      created_by TEXT REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_glossary_terms_term ON glossary_terms(term);
  `);
}

function ensureAccessRequestColumns() {
  const cols = db.prepare('PRAGMA table_info(access_requests)').all() as { name: string }[];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('type')) {
    db.exec(`ALTER TABLE access_requests ADD COLUMN type TEXT NOT NULL DEFAULT 'view'`);
  }
  if (!names.has('message')) {
    db.exec(`ALTER TABLE access_requests ADD COLUMN message TEXT NOT NULL DEFAULT ''`);
  }
  if (!names.has('last_notified_at')) {
    db.exec(`ALTER TABLE access_requests ADD COLUMN last_notified_at TEXT`);
  }
}

function ensureEmailActionTokensTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS email_action_tokens (
      token_hash TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      action TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'access',
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_email_action_tokens_request ON email_action_tokens(request_id);
  `);

  // 旧版可能带 REFERENCES access_requests，无法写入配额申请 id → 重建去外键
  const meta = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='email_action_tokens'`)
    .get() as { sql?: string } | undefined;
  if (meta?.sql?.includes('REFERENCES')) {
    db.exec(`
      CREATE TABLE email_action_tokens_v2 (
        token_hash TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        action TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'access',
        expires_at TEXT NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      INSERT INTO email_action_tokens_v2 (token_hash, request_id, action, kind, expires_at, used, created_at)
        SELECT token_hash, request_id, action, 'access', expires_at, used, created_at
        FROM email_action_tokens;
      DROP TABLE email_action_tokens;
      ALTER TABLE email_action_tokens_v2 RENAME TO email_action_tokens;
      CREATE INDEX IF NOT EXISTS idx_email_action_tokens_request ON email_action_tokens(request_id);
    `);
  } else {
    const cols = db.prepare('PRAGMA table_info(email_action_tokens)').all() as { name: string }[];
    if (!cols.some((c) => c.name === 'kind')) {
      db.exec(`ALTER TABLE email_action_tokens ADD COLUMN kind TEXT NOT NULL DEFAULT 'access'`);
    }
  }
}

function ensureCodeWikiQuotaRequestTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS code_wiki_quota_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      requested_quota INTEGER NOT NULL,
      current_quota INTEGER,
      used INTEGER NOT NULL DEFAULT 0,
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      last_notified_at TEXT,
      decided_by TEXT REFERENCES users(id),
      decided_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_cw_quota_req_user
      ON code_wiki_quota_requests(user_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_cw_quota_req_pending
      ON code_wiki_quota_requests(status, created_at DESC);
  `);
}

function ensureWikiCollabTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS wiki_revision (
      rev_id INTEGER PRIMARY KEY AUTOINCREMENT,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      rev_no INTEGER NOT NULL,
      editor_uid TEXT NOT NULL,
      is_snapshot INTEGER NOT NULL DEFAULT 0,
      full_content BLOB NULL,
      reverse_diff BLOB NULL,
      /* 结构化页面（表格/流程图/PPT/简历/画布）的配置快照，与正文同版本保存 */
      config_snapshot TEXT NULL,
      create_ts INTEGER NOT NULL,
      expire_mark INTEGER NOT NULL DEFAULT 0,
      UNIQUE(page_id, rev_no)
    );
    CREATE INDEX IF NOT EXISTS idx_rev_page_no ON wiki_revision(page_id, rev_no);
    CREATE INDEX IF NOT EXISTS idx_rev_expire ON wiki_revision(expire_mark);

    CREATE TABLE IF NOT EXISTS wiki_edit_lock (
      lock_id INTEGER PRIMARY KEY AUTOINCREMENT,
      page_id TEXT NOT NULL UNIQUE REFERENCES pages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      expire_ts INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wiki_temp_draft (
      draft_id INTEGER PRIMARY KEY AUTOINCREMENT,
      page_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      base_rev_no INTEGER NOT NULL,
      conflict_draft BLOB NOT NULL,
      conflict_json BLOB NOT NULL,
      create_ts INTEGER NOT NULL,
      expire_ts INTEGER NOT NULL,
      UNIQUE(page_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_draft_expire ON wiki_temp_draft(expire_ts);

    /*
     * 实时协同编辑：Yjs 文档二进制状态（CRDT），随文档存废。
     *
     * base_rev_no 契约：这份快照的正文对应「哪个版本」。
     * - = N：快照正文与 rev N 一致，或由 rev N 派生（rev N 之上叠加了会话内的客户端编辑）；
     * - NULL：未知（升级前的旧行），由 createRoom 运行时判定并就地修正，不做离线回填。
     * 房间落盘时与快照同事务写入；版本链是唯一权威，快照落后时以版本链为准收敛。
     */
    CREATE TABLE IF NOT EXISTS yjs_docs (
      page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
      ydoc_state BLOB NOT NULL,
      updated_at INTEGER NOT NULL,
      base_rev_no INTEGER NULL
    );
  `);

  const cols = db.prepare('PRAGMA table_info(pages)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'latest_rev_no')) {
    db.exec(`ALTER TABLE pages ADD COLUMN latest_rev_no INTEGER NOT NULL DEFAULT 0`);
  }
  // 协作模式：collab=共享在线文档（Yjs 实时协作，最后发布者为准）；normal=普通文档（单人编辑，三路合并）
  if (!cols.some((c) => c.name === 'collab_mode')) {
    db.exec(`ALTER TABLE pages ADD COLUMN collab_mode TEXT NOT NULL DEFAULT 'collab'`);
  }
  // 「所有人可编辑」档位：visibility=public 时置 1 = 能进入该空间的人皆可编辑
  if (!cols.some((c) => c.name === 'allow_all_edit')) {
    db.exec(`ALTER TABLE pages ADD COLUMN allow_all_edit INTEGER NOT NULL DEFAULT 0`);
  }
  // 结构化配置快照：已有库补列，兼容旧修订记录（旧版本该列为 NULL）
  const revCols = db.prepare('PRAGMA table_info(wiki_revision)').all() as { name: string }[];
  if (!revCols.some((c) => c.name === 'config_snapshot')) {
    db.exec(`ALTER TABLE wiki_revision ADD COLUMN config_snapshot TEXT NULL`);
  }
  // 批注锚点：评论锚定正文时的结构化锚点（协同文档存 Yjs 相对位置，JSON 字符串）
  const annotationCols = db.prepare('PRAGMA table_info(page_annotations)').all() as { name: string }[];
  if (!annotationCols.some((c) => c.name === 'anchor_json')) {
    db.exec(`ALTER TABLE page_annotations ADD COLUMN anchor_json TEXT NOT NULL DEFAULT ''`);
  }
  // 协同快照对应的版本号（见上方 yjs_docs 的表注释契约）；老库补列，历史行为 NULL=未知
  const yjsCols = db.prepare('PRAGMA table_info(yjs_docs)').all() as { name: string }[];
  if (!yjsCols.some((c) => c.name === 'base_rev_no')) {
    db.exec(`ALTER TABLE yjs_docs ADD COLUMN base_rev_no INTEGER NULL`);
  }
}

function ensurePageRagChunksTable() {
  db.exec(`
    -- QA caches vectors only. Current source text and permissions are read on every search.
    CREATE TABLE IF NOT EXISTS qa_rag_embeddings (
      document_id TEXT PRIMARY KEY,
      content_hash TEXT NOT NULL,
      model TEXT NOT NULL,
      embedding TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS page_rag_chunks (
      id TEXT PRIMARY KEY,
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      embedding TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_page_rag_chunks_page ON page_rag_chunks(page_id);
  `);
  const cols = db.prepare('PRAGMA table_info(page_rag_chunks)').all() as { name: string }[];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('heading')) {
    db.exec(`ALTER TABLE page_rag_chunks ADD COLUMN heading TEXT NOT NULL DEFAULT ''`);
  }
  if (!names.has('chunk_version')) {
    db.exec(`ALTER TABLE page_rag_chunks ADD COLUMN chunk_version INTEGER NOT NULL DEFAULT 1`);
  }
  // 多内容源（2026-10 设计）：body = 文档正文；file = 附件 OCR 派生（file_sha + 页号锚点）
  if (!names.has('source_type')) {
    db.exec(`ALTER TABLE page_rag_chunks ADD COLUMN source_type TEXT NOT NULL DEFAULT 'body'`);
  }
  if (!names.has('file_sha')) {
    db.exec(`ALTER TABLE page_rag_chunks ADD COLUMN file_sha TEXT`);
  }
  if (!names.has('page_no')) {
    db.exec(`ALTER TABLE page_rag_chunks ADD COLUMN page_no INTEGER`);
  }
  if (!names.has('page_count')) {
    db.exec(`ALTER TABLE page_rag_chunks ADD COLUMN page_count INTEGER`);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_page_rag_chunks_file ON page_rag_chunks(file_sha)`);
}

/**
 * 多内容知识库底层（2026-10-12 设计方案）：
 * - rag_files        文件实体登记（sha256 内容寻址，OCR 状态机）
 * - file_page_texts  OCR 逐页产物（(sha, page) 两段主键，chunk 生成与页级引用的唯一依据）
 * - rag_outbox       RAG 事件表（写路径与索引解耦；desired_v 同实体单调递增，旧事件自然作废）
 */
function ensureRagFileTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rag_files (
      file_sha    TEXT PRIMARY KEY,
      mime        TEXT NOT NULL DEFAULT '',
      ext         TEXT NOT NULL DEFAULT '',
      origin      TEXT NOT NULL DEFAULT 'course',
      store_key   TEXT NOT NULL DEFAULT '',
      source_page TEXT,
      display_name TEXT NOT NULL DEFAULT '',
      size_bytes  INTEGER NOT NULL DEFAULT 0,
      page_count  INTEGER,
      ocr_state   TEXT NOT NULL DEFAULT 'pending',
      ocr_error   TEXT,
      ocr_task    TEXT,
      attempts    INTEGER NOT NULL DEFAULT 0,
      updated_at  TEXT NOT NULL,
      created_at  TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS file_page_texts (
      file_sha   TEXT NOT NULL,
      page_no    INTEGER NOT NULL,
      page_count INTEGER NOT NULL,
      text_md    TEXT NOT NULL,
      text_hash  TEXT NOT NULL,
      ocr_meta   TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (file_sha, page_no)
    );
    CREATE TABLE IF NOT EXISTS rag_outbox (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      entity     TEXT NOT NULL,
      entity_id  TEXT NOT NULL,
      op         TEXT NOT NULL,
      desired_v  INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      done_at    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_rag_outbox_pending ON rag_outbox(done_at, id);
    CREATE INDEX IF NOT EXISTS idx_rag_outbox_entity ON rag_outbox(entity, entity_id, desired_v);
  `);
}

function ensurePageEditorsTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS page_editors (
      page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY (page_id, user_id)
    );
  `);
  db.exec(`
    INSERT OR IGNORE INTO page_editors (page_id, user_id)
    SELECT id, editor_id FROM pages WHERE editor_id IS NOT NULL AND editor_id != ''
  `);
}

function ensureSpaceParentColumn() {
  const cols = db.prepare('PRAGMA table_info(spaces)').all() as { name: string }[];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('parent_id')) {
    db.exec(`ALTER TABLE spaces ADD COLUMN parent_id TEXT REFERENCES spaces(id) ON DELETE CASCADE`);
  }
}

function ensureSpacePersonalColumns() {
  const cols = db.prepare('PRAGMA table_info(spaces)').all() as { name: string }[];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('owner_id')) {
    db.exec(`ALTER TABLE spaces ADD COLUMN owner_id TEXT REFERENCES users(id)`);
  }
  if (!names.has('is_personal')) {
    db.exec(`ALTER TABLE spaces ADD COLUMN is_personal INTEGER NOT NULL DEFAULT 0`);
  }
}

/** 多根空间：1=根知识库（出现在左侧知识库列表/首页），0=挂在某根下的子空间。旧数据缺省时由一次性回填修正。 */
function ensureSpaceIsRootColumn() {
  const cols = db.prepare('PRAGMA table_info(spaces)').all() as { name: string }[];
  if (cols.some((c) => c.name === 'is_root')) return;

  db.exec(`ALTER TABLE spaces ADD COLUMN is_root INTEGER NOT NULL DEFAULT 0`);

  // 一次性回填（仅迁移时执行，之后 is_root 以显式配置为准，重启不覆盖管理员手动调整）：
  // 兼容旧模式——旧模式只有「顶级空间」这一层概念，parent_id 为空的全部视为根知识库，
  // 有父空间的全部视为子空间。
  db.exec(`UPDATE spaces SET is_root = 1 WHERE parent_id IS NULL`);
  db.exec(`UPDATE spaces SET is_root = 0 WHERE parent_id IS NOT NULL`);
}

/** 旧版本创建个人子空间时没有继承个人空间标记，启动时自动修正整棵子树。 */
function backfillPersonalSubSpaces() {
  // This repair has no operation actor. Reject only real access changes to module references.
  const changedSpaces=db.prepare(`WITH RECURSIVE personal_tree(id,owner_id) AS (
    SELECT id,owner_id FROM spaces WHERE is_personal=1 AND parent_id IS NULL AND owner_id IS NOT NULL
    UNION ALL SELECT child.id,personal_tree.owner_id FROM spaces child JOIN personal_tree ON child.parent_id=personal_tree.id
  ) SELECT s.id FROM spaces s JOIN personal_tree t ON t.id=s.id WHERE s.parent_id IS NOT NULL
    AND (s.is_personal!=1 OR s.visibility!='private' OR s.owner_id IS NOT t.owner_id)`).all() as {id:string}[];
  assertActorlessCourseAccessRepair(changedSpaces.flatMap(space=>(db.prepare('SELECT id FROM pages WHERE space_id=?').all(space.id) as {id:string}[]).map(page=>page.id)));
  db.exec(`
    WITH RECURSIVE personal_tree(id, owner_id) AS (
      SELECT id, owner_id
      FROM spaces
      WHERE is_personal = 1 AND parent_id IS NULL AND owner_id IS NOT NULL
      UNION ALL
      SELECT child.id, personal_tree.owner_id
      FROM spaces child
      JOIN personal_tree ON child.parent_id = personal_tree.id
    )
    UPDATE spaces
    SET is_personal = 1,
        owner_id = (SELECT owner_id FROM personal_tree WHERE personal_tree.id = spaces.id),
        visibility = 'private'
    WHERE id IN (SELECT id FROM personal_tree)
      AND parent_id IS NOT NULL
  `);
}

function ensurePlatformSettingsTable() {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='platform_settings'")
    .get();
  if (!tables) {
    db.exec(`
      CREATE TABLE platform_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        updated_by TEXT REFERENCES users(id)
      );
    `);
  }
}

function ensurePlatformAdminsTable() {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='platform_admins'").get();
  if (!tables) {
    db.exec(`
      CREATE TABLE platform_admins (
        oauth_id TEXT PRIMARY KEY,
        added_by TEXT REFERENCES users(id),
        added_at TEXT NOT NULL
      );
    `);
  }
}

function ensureUserOAuthColumns() {
  const cols = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('oauth_id')) {
    db.exec(`ALTER TABLE users ADD COLUMN oauth_id TEXT`);
    db.exec(`ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''`);
    db.exec(`ALTER TABLE users ADD COLUMN avatar_url TEXT NOT NULL DEFAULT ''`);
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_oauth_id ON users(oauth_id) WHERE oauth_id IS NOT NULL`);
  }
}

function ensureUserOnboardingColumns() {
  const cols = db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('onboarding_completed')) {
    db.exec(`ALTER TABLE users ADD COLUMN onboarding_completed INTEGER NOT NULL DEFAULT 0`);
  }
  if (!names.has('onboarding_step')) {
    db.exec(`ALTER TABLE users ADD COLUMN onboarding_step INTEGER NOT NULL DEFAULT 0`);
  }
}

export function isSeeded(): boolean {
  const row = db.prepare('SELECT COUNT(*) as c FROM platform_admins').get() as { c: number };
  return row.c > 0;
}

/** 清空全部业务数据（保留表结构） */
export function resetDatabase() {
  db.exec('PRAGMA foreign_keys = OFF');
  const tables = [
    'research_sync_logs',
    'research_domain_events',
    'research_managed_sections',
    'research_knowledge_refs',
    'research_space_admins',
    'research_professor_document_bindings',
    'research_team_post_roles',
    'research_team_posts',
    'research_recruitments',
    'research_project_professors',
    'research_projects',
    'research_activities',
    'research_competitions',
    'research_meeting_schedules',
    'research_group_professors',
    'research_groups',
    'research_professor_directions',
    'research_directions',
    'research_professors',
    'research_import_runs',
    'research_catalog_import_state',
    'research_competition_catalog',
    'research_space_role_memberships',
    'research_space_publishers',

    'military_resources',
    'military_uploads',
    'organization_item_files',
    'organization_items',
    'organization_method_types',
    'organization_activities',
    'organization_files',
    'organization_blobs',
    'organization_leaders',
    'organization_access_requests',
    'organization_members',
    'audit_logs',
    'research_meetings',
    'page_annotations',
    'page_comments',
    'page_comment_settings',
    'page_favorites',
    'page_views',
    'user_sessions',
    'local_credentials',
    'pending_org_logins',
    'sso_auth_requests',
    'org_members',
    'organizations',
    'api_tokens',
    'email_action_tokens',
    'code_wiki_quota_requests',
    'code_wiki_pro_usage',
    'code_wiki_jobs',
    'code_wiki_files',
    'code_wikis',
    'access_grants',
    'access_requests',
    'page_drafts',
    'yjs_docs',
    'wiki_temp_draft',
    'wiki_edit_lock',
    'wiki_revision',
    'page_rag_chunks',
    'glossary_terms',
    'page_editors',
    'page_allowed_users',
    'page_allowed_teams',
    'assignment_submissions',
    'assignment_collections',
    'space_assignment_roles',
    'agent_user_memories',
    'pages',
    'space_quotas',
    'space_allowed_users',
    'space_allowed_teams',
    'spaces',
    'user_posts',
    'platform_admins',
    'platform_settings',
    'team_join_requests',
    'team_invites',
    'team_members',
    'document_templates',
    'teams',
    'users',
  ];
  for (const table of tables) {
    db.exec(`DELETE FROM ${table}`);
  }
  db.exec('PRAGMA foreign_keys = ON');
  ensureOrganizationSchema(db);
  initOrganizationSchema(db);
  initMilitarySchema(db);
  console.log('Database cleared.');
}
