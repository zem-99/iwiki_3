import { createHash, randomBytes } from 'crypto';
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { DEFAULT_ORG_ID } from '../constants/organization.js';
import { getDefaultTeamId } from './default-team.js';
import { isPlatformAdmin } from './platform-admin.js';

export type OrganizationRole = 'owner' | 'admin' | 'member';
export type OrganizationHomeMode = 'portal' | 'page';

export type Organization = {
  id: string;
  slug: string;
  name: string;
  description: string;
  themeColor: string;
  homeMode: OrganizationHomeMode;
  homePageId: string | null;
  rootPageId: string | null;
  rootSpaceId: string | null;
  isDefault: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

type OrganizationRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  theme_color: string;
  home_mode: string;
  home_page_id: string | null;
  root_page_id: string | null;
  root_space_id: string | null;
  is_default: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type OrganizationMembership = Organization & { role: OrganizationRole };

const ROLE_RANK: Record<OrganizationRole, number> = { owner: 3, admin: 2, member: 1 };

function mapOrganization(row: OrganizationRow): Organization {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    themeColor: row.theme_color,
    homeMode: row.home_mode === 'page' ? 'page' : 'portal',
    homePageId: row.home_page_id,
    rootPageId: row.root_page_id,
    rootSpaceId: row.root_space_id,
    isDefault: Boolean(row.is_default),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeRole(value: unknown): OrganizationRole {
  return value === 'owner' || value === 'admin' ? value : 'member';
}

export function getOrganization(id: string): Organization | undefined {
  const row = db.prepare('SELECT * FROM organizations WHERE id = ?').get(id) as
    | OrganizationRow
    | undefined;
  return row ? mapOrganization(row) : undefined;
}

export function getDefaultOrganization(): Organization {
  return getOrganization(DEFAULT_ORG_ID)!;
}

export function getUserMembership(
  userId: string,
  orgId: string
): { orgId: string; role: OrganizationRole } | undefined {
  const row = db
    .prepare('SELECT org_id, role FROM org_members WHERE user_id = ? AND org_id = ?')
    .get(userId, orgId) as { org_id: string; role: OrganizationRole } | undefined;
  return row ? { orgId: row.org_id, role: normalizeRole(row.role) } : undefined;
}

export function isOrganizationMember(userId: string, orgId: string): boolean {
  return Boolean(getUserMembership(userId, orgId));
}

export function listUserOrganizations(userId: string): OrganizationMembership[] {
  const rows = db
    .prepare(
      `SELECT o.*, m.role
       FROM org_members m
       JOIN organizations o ON o.id = m.org_id
       WHERE m.user_id = ?
       ORDER BY o.is_default DESC, o.created_at ASC`
    )
    .all(userId) as (OrganizationRow & { role: string })[];
  return rows.map((row) => ({ ...mapOrganization(row), role: normalizeRole(row.role) }));
}

export function getUserOrganizationIds(userId: string): string[] {
  return (
    db.prepare('SELECT org_id FROM org_members WHERE user_id = ?').all(userId) as {
      org_id: string;
    }[]
  ).map((row) => row.org_id);
}

/**
 * 用户当前可进入的组织必须以成员表为准；主组织字段只是缺省值。
 * 非成员（且不是平台管理员）返回 undefined。
 */
export function resolveActiveOrganizationId(
  userId: string,
  preferredOrgId?: string | null
): string | undefined {
  if (preferredOrgId && isOrganizationMember(userId, preferredOrgId)) return preferredOrgId;
  const membership = db
    .prepare(
      `SELECT m.org_id
       FROM org_members m JOIN organizations o ON o.id = m.org_id
       WHERE m.user_id = ?
       ORDER BY o.is_default DESC, m.created_at ASC
       LIMIT 1`
    )
    .get(userId) as { org_id: string } | undefined;
  if (membership) return membership.org_id;

  // 没有任何组织：保持未归属状态。
  // 新用户必须通过「申请加入组织 + 管理员审批」获得成员身份，不能自动进 SSE。
  return undefined;
}

export function canManageOrganization(userId: string, orgId: string): boolean {
  if (isPlatformAdmin(userId)) return true;
  const membership = getUserMembership(userId, orgId);
  return Boolean(membership && ROLE_RANK[membership.role] >= ROLE_RANK.admin);
}

export function canOwnOrganization(userId: string, orgId: string): boolean {
  if (isPlatformAdmin(userId)) return true;
  return getUserMembership(userId, orgId)?.role === 'owner';
}

export function ensureUserInOrganization(
  userId: string,
  orgId: string = DEFAULT_ORG_ID,
  role: OrganizationRole = 'member'
): void {
  db.prepare(
    `INSERT OR IGNORE INTO org_members (org_id, user_id, role, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(orgId, userId, role, new Date().toISOString());
  db.prepare('UPDATE users SET org_id = COALESCE(NULLIF(org_id, \'\'), ?) WHERE id = ?').run(
    orgId,
    userId
  );
}

export function addOrganizationMember(
  orgId: string,
  userId: string,
  role: OrganizationRole = 'member'
): void {
  if (!getOrganization(orgId)) throw new Error('组织不存在');
  const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
  if (!user) throw new Error('用户不存在');
  db.prepare(
    `INSERT INTO org_members (org_id, user_id, role, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(org_id, user_id) DO UPDATE SET role = excluded.role`
  ).run(orgId, userId, normalizeRole(role), new Date().toISOString());
}

export function removeOrganizationMember(orgId: string, userId: string): void {
  const membership = getUserMembership(userId, orgId);
  if (!membership) return;
  if (membership.role === 'owner') {
    const owners = db
      .prepare("SELECT COUNT(*) AS c FROM org_members WHERE org_id = ? AND role = 'owner'")
      .get(orgId) as { c: number };
    if (owners.c <= 1 && !isPlatformAdmin(userId)) {
      throw new Error('至少保留一名组织所有者');
    }
  }
  db.prepare('DELETE FROM org_members WHERE org_id = ? AND user_id = ?').run(orgId, userId);
}

export function setOrganizationMemberRole(
  orgId: string,
  userId: string,
  role: OrganizationRole
): void {
  addOrganizationMember(orgId, userId, role);
}

export function listOrganizationMembers(orgId: string) {
  const rows = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.avatar_url, u.oauth_id, u.sso_sub, m.role, m.created_at
       FROM org_members m JOIN users u ON u.id = m.user_id
       WHERE m.org_id = ?
       ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
                u.name COLLATE NOCASE ASC`
    )
    .all(orgId) as {
    id: string;
    name: string;
    email: string;
    avatar_url: string;
    oauth_id: string | null;
    sso_sub: string | null;
    role: string;
    created_at: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email || undefined,
    avatarUrl: row.avatar_url || undefined,
    oauthId: row.oauth_id || undefined,
    ssoSub: row.sso_sub || undefined,
    role: normalizeRole(row.role),
    joinedAt: row.created_at,
  }));
}

export function listAllOrganizations() {
  const rows = db
    .prepare(
      `SELECT o.*,
              (SELECT COUNT(*) FROM org_members m WHERE m.org_id = o.id) AS member_count,
              (SELECT COUNT(*) FROM spaces s WHERE s.org_id = o.id) AS space_count
       FROM organizations o ORDER BY o.is_default DESC, o.created_at ASC`
    )
    .all() as (OrganizationRow & { member_count: number; space_count: number })[];
  return rows.map((row) => ({
    ...mapOrganization(row),
    memberCount: row.member_count,
    spaceCount: row.space_count,
  }));
}

function slugify(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

/** 显式传入的 slug 必须合法；中文组织名派生不出 slug 时自动生成 */
function normalizeSlug(raw: string): string {
  const slug = slugify(raw);
  if (slug.length < 2) throw new Error('组织标识至少 2 个字符（字母/数字/短横线）');
  return slug;
}

function deriveSlug(name: string): string {
  const slug = slugify(name);
  if (slug.length >= 2) return slug;
  // 纯中文等无法转写的名称：生成一个稳定可读的随机标识
  return `org-${nanoid(6).toLowerCase()}`;
}

function validateName(raw: string): string {
  const name = raw.trim();
  if (!name) throw new Error('组织名称不能为空');
  if (name.length > 60) throw new Error('组织名称不能超过 60 个字符');
  return name;
}

function validateColor(raw: string | undefined): string {
  const color = (raw ?? '').trim();
  if (!color) return '#3370ff';
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('主题色必须是 #RRGGBB');
  return color;
}

export type CreateOrganizationInput = {
  name: string;
  slug?: string;
  description?: string;
  themeColor?: string;
  createdBy: string;
  /** 建组织时同步创建根空间与根页面（默认 true） */
  createRootSpace?: boolean;
};

export type OrganizationHome = {
  homePage: { id: string; title: string; spaceId: string; content: string } | null;
  rootPage: { id: string; title: string; spaceId: string } | null;
  rootSpace: { id: string; name: string; description: string } | null;
  rootSpaces: { id: string; name: string; description: string }[];
};

function pageInOrganization(pageId: string | null, orgId: string) {
  if (!pageId) return undefined;
  return db
    .prepare(
      `SELECT p.id, p.title, p.content, p.space_id
       FROM pages p JOIN spaces s ON s.id = p.space_id
       WHERE p.id = ? AND s.org_id = ? AND p.deleted_at IS NULL`
    )
    .get(pageId, orgId) as
    | { id: string; title: string; content: string; space_id: string }
    | undefined;
}

function spaceInOrganization(spaceId: string | null, orgId: string) {
  if (!spaceId) return undefined;
  return db
    .prepare(
      'SELECT id, name, description FROM spaces WHERE id = ? AND org_id = ? AND is_personal != 1'
    )
    .get(spaceId, orgId) as { id: string; name: string; description: string } | undefined;
}

export function getOrganizationHome(orgId: string): OrganizationHome {
  const org = getOrganization(orgId);
  if (!org) throw new Error('组织不存在');
  const homeRow = pageInOrganization(org.homePageId, orgId);
  const rootPageRow = pageInOrganization(org.rootPageId, orgId);
  const rootSpaceRow = spaceInOrganization(org.rootSpaceId, orgId);
  const rootSpaces = db
    .prepare(
      `SELECT id, name, description FROM spaces
       WHERE org_id = ? AND is_root = 1 AND is_personal != 1
       ORDER BY name COLLATE NOCASE`
    )
    .all(orgId) as { id: string; name: string; description: string }[];
  return {
    homePage: homeRow
      ? {
          id: homeRow.id,
          title: homeRow.title,
          spaceId: homeRow.space_id,
          content: homeRow.content,
        }
      : null,
    rootPage: rootPageRow
      ? { id: rootPageRow.id, title: rootPageRow.title, spaceId: rootPageRow.space_id }
      : null,
    rootSpace: rootSpaceRow ?? null,
    rootSpaces,
  };
}

function createRootSpaceForOrganization(
  orgId: string,
  orgName: string,
  createdBy: string
): { spaceId: string; pageId: string } {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const spaceId = `space-org-${nanoid(8)}`;
  const pageId = `page-org-${nanoid(10)}`;
  const teamId = getDefaultTeamId();
  const content = [
    `# 欢迎来到 ${orgName}`,
    '',
    '这里是本组织的知识空间根页面，可在「平台管理 → 组织管理」中把它替换为任意文档。',
    '',
    '## 从这里开始',
    '',
    '- 在左侧知识库中新建文档或子空间',
    '- 邀请组织成员加入',
    '- 把组织的主页面 / 根页面指向已经写好的文档',
  ].join('\n');

  db.prepare(
    `INSERT INTO spaces
       (id, team_id, name, description, visibility, updated_at, owner_id, is_root, org_id)
     VALUES (?, ?, ?, ?, 'public', ?, ?, 1, ?)`
  ).run(spaceId, teamId, `${orgName} 知识空间`, `${orgName} 的组织知识空间`, today, createdBy, orgId);

  db.prepare(
    `INSERT INTO pages
       (id, space_id, parent_id, title, content, visibility, editor_id, updated_at,
        published, editor_mode, collab_mode, page_type, page_config, latest_rev_no)
     VALUES (?, ?, NULL, '首页', ?, 'public', ?, ?, 1, 'markdown', 'collab', 'doc', '{}', 1)`
  ).run(pageId, spaceId, content, createdBy, today);

  db.prepare('INSERT OR IGNORE INTO page_editors (page_id, user_id) VALUES (?, ?)').run(
    pageId,
    createdBy
  );
  return { spaceId, pageId };
}

export function createOrganization(input: CreateOrganizationInput) {
  const name = validateName(input.name);
  const explicitSlug = input.slug?.trim();
  const slug = explicitSlug ? normalizeSlug(explicitSlug) : deriveSlug(name);
  if (getOrganizationBySlug(slug)) throw new Error('组织标识已被占用');
  const id = `org-${nanoid(8)}`;
  const now = new Date().toISOString();
  const themeColor = validateColor(input.themeColor);

  return db.transaction(() => {
    db.prepare(
      `INSERT INTO organizations
         (id, slug, name, description, theme_color, home_mode, is_default, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'portal', 0, ?, ?, ?)`
    ).run(id, slug, name, (input.description ?? '').trim(), themeColor, input.createdBy, now, now);

    let rootSpaceCreated = false;
    if (input.createRootSpace !== false) {
      const { spaceId, pageId } = createRootSpaceForOrganization(id, name, input.createdBy);
      db.prepare(
        `UPDATE organizations
         SET home_mode = 'page', home_page_id = ?, root_page_id = ?, root_space_id = ?, updated_at = ?
         WHERE id = ?`
      ).run(pageId, pageId, spaceId, now, id);
      rootSpaceCreated = true;
    }

    // 创建者默认成为组织所有者；其他用户由管理员后续添加
    db.prepare(
      `INSERT INTO org_members (org_id, user_id, role, created_at)
       VALUES (?, ?, 'owner', ?)`
    ).run(id, input.createdBy, now);

    return { organization: getOrganization(id)!, rootSpaceCreated };
  })();
}

function validatePageBelongsToOrg(pageId: string | null | undefined, orgId: string): string | null {
  if (!pageId) return null;
  const page = pageInOrganization(pageId, orgId);
  if (!page) throw new Error('主页面 / 根页面必须是本组织知识空间内的文档');
  return page.id;
}

function validateRootSpace(spaceId: string | null | undefined, orgId: string): string | null {
  if (!spaceId) return null;
  if (!spaceInOrganization(spaceId, orgId)) throw new Error('根空间必须是本组织的共享知识空间');
  return spaceId;
}

export type UpdateOrganizationInput = {
  name?: string;
  description?: string;
  themeColor?: string;
  homeMode?: OrganizationHomeMode;
  homePageId?: string | null;
  rootPageId?: string | null;
  rootSpaceId?: string | null;
  /** 同步创建默认根空间（组织为空时管理员可一键补建） */
  createRootSpace?: boolean;
  /** 操作者：补建根空间时作为页面作者（必须是有效用户，否则外键失败） */
  actorId?: string;
};

export function updateOrganization(orgId: string, input: UpdateOrganizationInput) {
  const org = getOrganization(orgId);
  if (!org) throw new Error('组织不存在');

  let rootSpaceId = org.rootSpaceId;
  let homePageId = org.homePageId;
  let rootPageId = org.rootPageId;

  if (input.createRootSpace && !org.rootSpaceId) {
    const author = input.actorId ?? org.createdBy;
    if (!author) throw new Error('缺少操作者，无法创建根页面');
    const { spaceId, pageId } = createRootSpaceForOrganization(orgId, org.name, author);
    rootSpaceId = spaceId;
    homePageId = pageId;
    rootPageId = pageId;
  }
  if (input.rootSpaceId !== undefined) rootSpaceId = validateRootSpace(input.rootSpaceId, orgId);
  if (input.homePageId !== undefined) homePageId = validatePageBelongsToOrg(input.homePageId, orgId);
  if (input.rootPageId !== undefined) rootPageId = validatePageBelongsToOrg(input.rootPageId, orgId);

  const name = input.name === undefined ? org.name : validateName(input.name);
  const description = input.description === undefined ? org.description : input.description.trim();
  const themeColor = input.themeColor === undefined ? org.themeColor : validateColor(input.themeColor);
  const homeMode = input.homeMode === undefined ? org.homeMode : input.homeMode;
  if (homeMode !== 'portal' && homeMode !== 'page') throw new Error('未知的首页模式');
  if (homeMode === 'page' && !homePageId) throw new Error('使用自定义主页面时必须指定主页面');

  db.prepare(
    `UPDATE organizations
     SET name = ?, description = ?, theme_color = ?, home_mode = ?, home_page_id = ?,
         root_page_id = ?, root_space_id = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    name,
    description,
    themeColor,
    homeMode,
    homePageId,
    rootPageId,
    rootSpaceId,
    new Date().toISOString(),
    orgId
  );
  return getOrganization(orgId)!;
}

export function getOrganizationBySlug(slug: string): Organization | undefined {
  const row = db.prepare('SELECT * FROM organizations WHERE slug = ?').get(slug) as
    | OrganizationRow
    | undefined;
  return row ? mapOrganization(row) : undefined;
}

export function getSpaceOrganizationId(spaceId: string): string | undefined {
  return (
    db.prepare('SELECT org_id FROM spaces WHERE id = ?').get(spaceId) as
      | { org_id: string | null }
      | undefined
  )?.org_id ?? undefined;
}

export function getTeamOrganizationId(teamId: string): string | undefined {
  return (
    db.prepare('SELECT org_id FROM teams WHERE id = ?').get(teamId) as
      | { org_id: string | null }
      | undefined
  )?.org_id ?? undefined;
}

/**
 * 资源是否属于当前组织。
 * - 个人空间属于用户本人，切换组织后继续可见；
 * - 组织字段为空视为历史数据，归默认组织 SSE（迁移已回填，这里只是兜底）。
 */
export function isSpaceInOrganization(spaceId: string, orgId: string | undefined): boolean {
  const row = db
    .prepare('SELECT org_id, is_personal FROM spaces WHERE id = ?')
    .get(spaceId) as { org_id: string | null; is_personal: number | null } | undefined;
  if (!row) return false;
  if (row.is_personal) return true;
  // 没有当前组织 = 未归属用户：不给他看任何组织内容（失败关闭）
  if (!orgId) return false;
  return (row.org_id || DEFAULT_ORG_ID) === orgId;
}

/**
 * 当前组织可见的空间 id 集合（含个人空间）。
 * 列表页一次查出，避免逐篇调用 isSpaceInOrganization 造成 N+1 查询。
 */
export function listOrganizationSpaceIds(orgId: string | undefined): Set<string> {
  const rows = db
    .prepare('SELECT id, org_id, is_personal FROM spaces')
    .all() as { id: string; org_id: string | null; is_personal: number | null }[];
  const ids = new Set<string>();
  for (const row of rows) {
    // 未归属用户只能看个人空间；组织空间一个都不给
    if (row.is_personal || (orgId && (row.org_id || DEFAULT_ORG_ID) === orgId)) {
      ids.add(row.id);
    }
  }
  return ids;
}

export function isTeamInOrganization(teamId: string, orgId: string | undefined): boolean {
  const row = db.prepare('SELECT org_id FROM teams WHERE id = ?').get(teamId) as
    | { org_id: string | null }
    | undefined;
  if (!row) return false;
  if (!orgId) return false;
  return (row.org_id || DEFAULT_ORG_ID) === orgId;
}

/** 组织根空间下新建子空间/文档时，必须落在同一个组织 */
export function stampSpaceOrganization(spaceId: string, orgId: string | undefined) {
  if (!orgId) return;
  db.prepare('UPDATE spaces SET org_id = ? WHERE id = ? AND (org_id IS NULL OR org_id = \'\')').run(
    orgId,
    spaceId
  );
}

// ---------------------------------------------------------------------------
// 多组织登录：SSO 成功但尚未选择进入哪个组织
// ---------------------------------------------------------------------------

const PENDING_TTL_MS = 5 * 60 * 1000;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createPendingOrgLogin(userId: string): string {
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  db.prepare('DELETE FROM pending_org_logins WHERE expires_at <= ?').run(new Date(now).toISOString());
  db.prepare(
    `INSERT INTO pending_org_logins (token_hash, user_id, created_at, expires_at)
     VALUES (?, ?, ?, ?)`
  ).run(
    hashToken(token),
    userId,
    new Date(now).toISOString(),
    new Date(now + PENDING_TTL_MS).toISOString()
  );
  return token;
}

export function peekPendingOrgLogin(token: string): { userId: string; orgIds: string[] } | null {
  if (!token || token.length > 256) return null;
  const row = db
    .prepare('SELECT user_id, expires_at FROM pending_org_logins WHERE token_hash = ?')
    .get(hashToken(token)) as { user_id: string; expires_at: string } | undefined;
  if (!row || new Date(row.expires_at).getTime() <= Date.now()) return null;
  return { userId: row.user_id, orgIds: getUserOrganizationIds(row.user_id) };
}

export function consumePendingOrgLogin(token: string): string | null {
  if (!token || token.length > 256) return null;
  const row = db
    .prepare('SELECT user_id, expires_at FROM pending_org_logins WHERE token_hash = ?')
    .get(hashToken(token)) as { user_id: string; expires_at: string } | undefined;
  if (!row) return null;
  db.prepare('DELETE FROM pending_org_logins WHERE token_hash = ?').run(hashToken(token));
  if (new Date(row.expires_at).getTime() <= Date.now()) return null;
  return row.user_id;
}
// ---------------------------------------------------------------------------
// 申请加入组织（新用户不再自动进 SSE，必须由组织管理员审批）
// ---------------------------------------------------------------------------

export type OrgJoinRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export type JoinableOrganization = Organization & {
  memberCount: number;
  isMember: boolean;
  pendingRequestId: string | null;
  role?: OrganizationRole;
};

export type UserJoinRequest = {
  id: string;
  orgId: string;
  orgName: string;
  orgSlug: string;
  orgThemeColor: string;
  message: string;
  status: OrgJoinRequestStatus;
  createdAt: string;
  decidedAt: string | null;
};

export type OrgJoinRequestForAdmin = UserJoinRequest & {
  userId: string;
  userName: string;
  userEmail: string;
  userAvatarUrl: string;
};

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** 可申请加入的组织（登录即可搜索；不含需要保密的内部字段） */
export function searchJoinableOrganizations(
  userId: string,
  query = ''
): JoinableOrganization[] {
  const keyword = query.trim();
  const like = `%${escapeLike(keyword)}%`;
  const rows = db
    .prepare(
      `SELECT o.*,
              (SELECT COUNT(*) FROM org_members m WHERE m.org_id = o.id) AS member_count,
              (SELECT m.role FROM org_members m
                WHERE m.org_id = o.id AND m.user_id = ? LIMIT 1) AS my_role,
              (SELECT r.id FROM org_join_requests r
                WHERE r.org_id = o.id AND r.user_id = ? AND r.status = 'pending'
                LIMIT 1) AS pending_request_id
       FROM organizations o
       WHERE ? = ''
          OR o.name LIKE ? ESCAPE '\\'
          OR o.slug LIKE ? ESCAPE '\\'
          OR o.description LIKE ? ESCAPE '\\'
       ORDER BY o.is_default DESC, o.name COLLATE NOCASE ASC
       LIMIT 100`
    )
    .all(userId, userId, keyword, like, like, like) as (OrganizationRow & {
    member_count: number;
    my_role: string | null;
    pending_request_id: string | null;
  })[];

  return rows.map((row) => ({
    ...mapOrganization(row),
    memberCount: row.member_count,
    isMember: Boolean(row.my_role),
    pendingRequestId: row.pending_request_id,
    ...(row.my_role ? { role: normalizeRole(row.my_role) } : {}),
  }));
}

export function getOrgJoinRequest(requestId: string) {
  return db
    .prepare(
      `SELECT r.*, o.name AS org_name, o.slug AS org_slug, o.theme_color AS org_theme_color,
              u.name AS user_name, u.email AS user_email, u.avatar_url AS user_avatar_url
       FROM org_join_requests r
       JOIN organizations o ON o.id = r.org_id
       JOIN users u ON u.id = r.user_id
       WHERE r.id = ?`
    )
    .get(requestId) as
    | {
        id: string;
        org_id: string;
        user_id: string;
        message: string;
        status: OrgJoinRequestStatus;
        created_at: string;
        decided_by: string | null;
        decided_at: string | null;
        org_name: string;
        org_slug: string;
        org_theme_color: string;
        user_name: string;
        user_email: string;
        user_avatar_url: string;
      }
    | undefined;
}

/** 提交加入申请；已是成员或已有待审批申请时拒绝 */
export function createOrgJoinRequest(
  orgId: string,
  userId: string,
  message = ''
): UserJoinRequest {
  const org = getOrganization(orgId);
  if (!org) throw new Error('组织不存在');
  if (isOrganizationMember(userId, orgId)) throw new Error('你已经是该组织成员');
  const pending = db
    .prepare(
      `SELECT id FROM org_join_requests
       WHERE org_id = ? AND user_id = ? AND status = 'pending'`
    )
    .get(orgId, userId) as { id: string } | undefined;
  if (pending) throw new Error('你已提交过申请，请等待管理员审批');

  const id = `join-${nanoid(10)}`;
  const now = new Date().toISOString();
  try {
    db.prepare(
      `INSERT INTO org_join_requests (id, org_id, user_id, message, status, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?)`
    ).run(id, orgId, userId, message.trim().slice(0, 500), now);
  } catch (e) {
    if (String(e).includes('UNIQUE')) throw new Error('你已提交过申请，请等待管理员审批');
    throw e;
  }
  return {
    id,
    orgId,
    orgName: org.name,
    orgSlug: org.slug,
    orgThemeColor: org.themeColor,
    message: message.trim().slice(0, 500),
    status: 'pending',
    createdAt: now,
    decidedAt: null,
  };
}

export function listUserJoinRequests(userId: string): UserJoinRequest[] {
  const rows = db
    .prepare(
      `SELECT r.id, r.org_id, r.message, r.status, r.created_at, r.decided_at,
              o.name AS org_name, o.slug AS org_slug, o.theme_color AS org_theme_color
       FROM org_join_requests r JOIN organizations o ON o.id = r.org_id
       WHERE r.user_id = ?
       ORDER BY r.created_at DESC
       LIMIT 50`
    )
    .all(userId) as {
    id: string;
    org_id: string;
    message: string;
    status: OrgJoinRequestStatus;
    created_at: string;
    decided_at: string | null;
    org_name: string;
    org_slug: string;
    org_theme_color: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    orgId: row.org_id,
    orgName: row.org_name,
    orgSlug: row.org_slug,
    orgThemeColor: row.org_theme_color,
    message: row.message,
    status: row.status,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
  }));
}

/** 申请人撤销自己的待审批申请 */
export function cancelOrgJoinRequest(requestId: string, userId: string): boolean {
  const result = db
    .prepare(
      `UPDATE org_join_requests
       SET status = 'cancelled', decided_at = ?
       WHERE id = ? AND user_id = ? AND status = 'pending'`
    )
    .run(new Date().toISOString(), requestId, userId);
  return result.changes > 0;
}

export function listOrgJoinRequests(
  orgId: string,
  status: OrgJoinRequestStatus = 'pending'
): OrgJoinRequestForAdmin[] {
  const rows = db
    .prepare(
      `SELECT r.id, r.org_id, r.user_id, r.message, r.status, r.created_at, r.decided_at,
              o.name AS org_name, o.slug AS org_slug, o.theme_color AS org_theme_color,
              u.name AS user_name, u.email AS user_email, u.avatar_url AS user_avatar_url
       FROM org_join_requests r
       JOIN organizations o ON o.id = r.org_id
       JOIN users u ON u.id = r.user_id
       WHERE r.org_id = ? AND r.status = ?
       ORDER BY r.created_at ASC
       LIMIT 200`
    )
    .all(orgId, status) as {
    id: string;
    org_id: string;
    user_id: string;
    message: string;
    status: OrgJoinRequestStatus;
    created_at: string;
    decided_at: string | null;
    org_name: string;
    org_slug: string;
    org_theme_color: string;
    user_name: string;
    user_email: string;
    user_avatar_url: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    orgId: row.org_id,
    orgName: row.org_name,
    orgSlug: row.org_slug,
    orgThemeColor: row.org_theme_color,
    message: row.message,
    status: row.status,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    userId: row.user_id,
    userName: row.user_name,
    userEmail: row.user_email,
    userAvatarUrl: row.user_avatar_url,
  }));
}

/**
 * 审批加入申请。通过后：加入组织 + 主组织为空时设为该组织 +
 * 把尚未绑定组织的会话切到该组织，这样申请人刷新即进入。
 */
export function decideOrgJoinRequest(
  orgId: string,
  requestId: string,
  actorId: string,
  approve: boolean
): UserJoinRequest {
  return db.transaction(() => {
    const request = db
      .prepare(
        `SELECT r.*, o.name AS org_name, o.slug AS org_slug, o.theme_color AS org_theme_color
         FROM org_join_requests r JOIN organizations o ON o.id = r.org_id
         WHERE r.id = ? AND r.org_id = ?`
      )
      .get(requestId, orgId) as
      | {
          id: string;
          org_id: string;
          user_id: string;
          message: string;
          status: OrgJoinRequestStatus;
          created_at: string;
          org_name: string;
          org_slug: string;
          org_theme_color: string;
        }
      | undefined;
    if (!request) throw new Error('申请不存在');
    if (request.status !== 'pending') throw new Error('该申请已处理');

    const now = new Date().toISOString();
    if (approve) {
      addOrganizationMember(orgId, request.user_id, 'member');
      db.prepare(
        `UPDATE users SET org_id = ? WHERE id = ? AND (org_id IS NULL OR org_id = '')`
      ).run(orgId, request.user_id);
      db.prepare(
        `UPDATE user_sessions SET org_id = ?
         WHERE user_id = ? AND (org_id IS NULL OR org_id = '')`
      ).run(orgId, request.user_id);
    }
    db.prepare(
      `UPDATE org_join_requests SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?`
    ).run(approve ? 'approved' : 'rejected', actorId, now, requestId);

    return {
      id: request.id,
      orgId: request.org_id,
      orgName: request.org_name,
      orgSlug: request.org_slug,
      orgThemeColor: request.org_theme_color,
      message: request.message,
      status: (approve ? 'approved' : 'rejected') as OrgJoinRequestStatus,
      createdAt: request.created_at,
      decidedAt: now,
    };
  })();
}
