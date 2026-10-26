import type Database from 'better-sqlite3';
import {
  DEFAULT_ORG_ID,
  DEFAULT_ORG_NAME,
  DEFAULT_ORG_SLUG,
} from '../constants/organization.js';

type DB = Database.Database;

function tableExists(db: DB, name: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
  );
}

function columnNames(db: DB, table: string): Set<string> {
  return new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name)
  );
}

/**
 * 组织（租户）体系：组织、成员关系、各会话当前进入的组织。
 *
 * 组织与现有「学生组织工作」模块的 organization_* 表无关：这里是产品侧的
 * 租户/组织划分，用来隔离知识空间、用户组和首页。
 */
export function ensureOrganizationSchema(db: DB) {
  const now = new Date().toISOString();

  db.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      theme_color TEXT NOT NULL DEFAULT '#3370ff',
      /* portal=沿用 SSE 门户首页；page=用配置的主页面渲染 */
      home_mode TEXT NOT NULL DEFAULT 'portal' CHECK (home_mode IN ('portal', 'page')),
      /* 组织主页面 / 根页面（文档 id），以及知识库根空间 */
      home_page_id TEXT,
      root_page_id TEXT,
      root_space_id TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_by TEXT REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS organization_members (
      org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
      created_at TEXT NOT NULL,
      PRIMARY KEY (org_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_org_members_user ON organization_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_org_members_org ON organization_members(org_id, role);

    /* OAuth/OIDC 授权请求（state、nonce、PKCE verifier） */
    CREATE TABLE IF NOT EXISTS sso_auth_requests (
      state_hash TEXT PRIMARY KEY,
      nonce TEXT NOT NULL,
      code_verifier TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sso_auth_expiry ON sso_auth_requests(expires_at);

    /* 多组织用户登录时，已通过 SSO 但尚未选择进入哪个组织的短期凭证 */
    CREATE TABLE IF NOT EXISTS pending_org_logins (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pending_org_login_expiry ON pending_org_logins(expires_at);
  `);

  // users：SSO 身份与默认组织
  const userCols = columnNames(db, 'users');
  if (!userCols.has('sso_sub')) db.exec('ALTER TABLE users ADD COLUMN sso_sub TEXT');
  if (!userCols.has('sse_sub')) db.exec('ALTER TABLE users ADD COLUMN sse_sub TEXT');
  if (!userCols.has('org_id')) db.exec('ALTER TABLE users ADD COLUMN org_id TEXT');
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_sso_sub ON users(sso_sub) WHERE sso_sub IS NOT NULL'
  );

  // 团队 / 空间归属组织（历史数据全部是 SSE）
  const teamCols = columnNames(db, 'teams');
  if (!teamCols.has('org_id')) db.exec('ALTER TABLE teams ADD COLUMN org_id TEXT');
  const spaceCols = columnNames(db, 'spaces');
  if (!spaceCols.has('org_id')) db.exec('ALTER TABLE spaces ADD COLUMN org_id TEXT');

  // 会话进入的组织
  if (tableExists(db, 'user_sessions')) {
    const sessionCols = columnNames(db, 'user_sessions');
    if (!sessionCols.has('org_id')) db.exec('ALTER TABLE user_sessions ADD COLUMN org_id TEXT');
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_teams_org ON teams(org_id);
    CREATE INDEX IF NOT EXISTS idx_spaces_org ON spaces(org_id);
  `);

  // 默认组织 SSE：改造前的用户、团队、空间全部归入，行为保持不变
  db.prepare(
    `INSERT OR IGNORE INTO organizations
       (id, slug, name, description, theme_color, home_mode, is_default, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'portal', 1, ?, ?)`
  ).run(
    DEFAULT_ORG_ID,
    DEFAULT_ORG_SLUG,
    DEFAULT_ORG_NAME,
    'SSE 学院知识库（原有用户与内容）',
    '#3370ff',
    now,
    now
  );

  // 所有历史用户 → SSE 成员；主组织字段补齐
  db.prepare(`UPDATE users SET org_id = ? WHERE org_id IS NULL OR org_id = ''`).run(DEFAULT_ORG_ID);
  db.prepare(
    `INSERT OR IGNORE INTO organization_members (org_id, user_id, role, created_at)
     SELECT ?, id, 'member', ? FROM users`
  ).run(DEFAULT_ORG_ID, now);

  // 历史团队 / 空间 → SSE
  db.prepare(`UPDATE teams SET org_id = ? WHERE org_id IS NULL OR org_id = ''`).run(DEFAULT_ORG_ID);
  db.prepare(`UPDATE spaces SET org_id = ? WHERE org_id IS NULL OR org_id = ''`).run(DEFAULT_ORG_ID);

  // 旧会话没有组织：回落到用户主组织
  if (tableExists(db, 'user_sessions')) {
    db.prepare(
      `UPDATE user_sessions
       SET org_id = COALESCE((SELECT u.org_id FROM users u WHERE u.id = user_sessions.user_id), ?)
       WHERE org_id IS NULL OR org_id = ''`
    ).run(DEFAULT_ORG_ID);
  }

  // 清理过期短期凭证
  db.prepare('DELETE FROM sso_auth_requests WHERE expires_at <= ?').run(now);
  db.prepare('DELETE FROM pending_org_logins WHERE expires_at <= ?').run(now);
}