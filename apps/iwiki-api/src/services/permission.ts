import { CourseAccess } from './course-resources/access.js';
import { db } from '../db/init.js';
import { DEFAULT_TEAM_ID } from './default-team.js';
import { getAssignmentViewerPageIds, getAssignmentViewerRole } from './assignments.js';
import type { Page, Space, SpaceAccessRole, TeamMemberRole, User, Visibility } from '../types.js';
import { isPlatformAdmin } from './platform-admin.js';
import { parseEditorMode } from './markdown-normalize.js';
import { parsePageConfig, parsePageType } from './page-types.js';
import { getBoundProfessorDocumentEditorEligibility } from './research-space/document-acl.js';

/**
 * 姓名清洗。
 * OAuth 同步历史上会把源站的 "NULL"/"null"/空白落库（真实存在这样的行），
 * 直接渲染会出现「名字是 NULL」或「编辑人：空」。这里统一兜底。
 */
export function sanitizeUserName(raw: string | null | undefined, fallback = '未知用户'): string {
  const text = (raw ?? '').trim();
  if (!text) return fallback;
  if (/^(null|undefined|nil|none|-|--)$/i.test(text)) return fallback;
  return text;
}

/**
 * 用户 id → 显示名。目录/列表元数据一次要映射几十上百行，
 * 逐行查 users 会造成 N+1，这里整表缓存（users 量级很小）。
 */
let userNameMapCache: Map<string, string> | null = null;

export function invalidateUserNameMap(): void {
  userNameMapCache = null;
}

export function getUserNameMap(): Map<string, string> {
  if (userNameMapCache) return userNameMapCache;
  const rows = db.prepare('SELECT id, name FROM users').all() as { id: string; name: string }[];
  userNameMapCache = new Map(rows.map((r) => [r.id, sanitizeUserName(r.name)]));
  return userNameMapCache;
}

function getPageEditorIds(pageId: string): string[] {
  return (
    db.prepare('SELECT user_id FROM page_editors WHERE page_id = ?').all(pageId) as {
      user_id: string;
    }[]
  ).map((r) => r.user_id);
}

export function getAllowedUserIds(table: 'space' | 'page', id: string): string[] {
  const sql =
    table === 'space'
      ? 'SELECT user_id FROM space_allowed_users WHERE space_id = ?'
      : 'SELECT user_id FROM page_allowed_users WHERE page_id = ?';
  return (db.prepare(sql).all(id) as { user_id: string }[]).map((r) => r.user_id);
}

export function getAllowedTeams(spaceId: string): { teamId: string; role: SpaceAccessRole }[] {
  return (db.prepare('SELECT team_id, access_role FROM space_allowed_teams WHERE space_id = ?').all(spaceId) as { team_id: string; access_role: SpaceAccessRole }[])
    .map((row) => ({ teamId: row.team_id, role: row.access_role }));
}

/** 文档级用户组授权列表 */
export function getAllowedPageTeams(pageId: string): { teamId: string; role: SpaceAccessRole }[] {
  return (db.prepare('SELECT team_id, access_role FROM page_allowed_teams WHERE page_id = ?').all(pageId) as { team_id: string; access_role: SpaceAccessRole }[])
    .map((row) => ({ teamId: row.team_id, role: row.access_role }));
}

/**
 * 当前用户在某个文档上「经由用户组」获得的最高权限。
 * editor 优先于 viewer；无授权返回 undefined。
 */
export function getPageTeamAccess(pageId: string, userId: string): SpaceAccessRole | undefined {
  return (db.prepare(`SELECT pat.access_role AS role FROM page_allowed_teams pat
    JOIN team_members tm ON tm.team_id = pat.team_id
    WHERE pat.page_id = ? AND tm.user_id = ?
    ORDER BY CASE pat.access_role WHEN 'editor' THEN 0 ELSE 1 END LIMIT 1`)
    .get(pageId, userId) as { role: SpaceAccessRole } | undefined)?.role;
}

/** 判定用户是否为某用户组成员（用于前端可见性判断/批量授权校验） */
export function isTeamMember(teamId: string, userId: string): boolean {
  return Boolean(getTeamMemberRole(teamId, userId));
}

export function getTeamMemberRole(teamId: string, userId: string): TeamMemberRole | undefined {
  return (db.prepare('SELECT role FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, userId) as { role: TeamMemberRole } | undefined)?.role;
}

/** 当前用户所在全部用户组 id（前端判断「文档级用户组授权」是否命中） */
export function getMyTeamIds(userId: string): string[] {
  return (
    db.prepare('SELECT team_id FROM team_members WHERE user_id = ?').all(userId) as {
      team_id: string;
    }[]
  ).map((r) => r.team_id);
}

function getExtraTeamAccess(space: Space, userId: string): SpaceAccessRole | undefined {
  return (db.prepare(`SELECT sat.access_role AS role FROM space_allowed_teams sat
    JOIN team_members tm ON tm.team_id = sat.team_id
    WHERE sat.space_id = ? AND tm.user_id = ?
    ORDER BY CASE sat.access_role WHEN 'editor' THEN 0 ELSE 1 END LIMIT 1`).get(space.id, userId) as { role: SpaceAccessRole } | undefined)?.role;
}

export function getUserById(id: string): User | undefined {
  const row = db.prepare(
    'SELECT id, name, role, email, avatar_url, oauth_id, sso_sub, sse_sub, org_id, onboarding_completed, onboarding_step FROM users WHERE id = ?'
  ).get(id) as
    | {
        id: string;
        name: string;
        role: string;
        email?: string;
        avatar_url?: string;
        oauth_id?: string;
        sso_sub?: string;
        sse_sub?: string;
        org_id?: string;
        onboarding_completed?: number;
        onboarding_step?: number;
      }
    | undefined;
  if (!row) return undefined;
  return {
    id: row.id,
    name: sanitizeUserName(row.name),
    role: row.role,
    email: row.email,
    avatarUrl: row.avatar_url?.trim() || undefined,
    oauthId: row.oauth_id,
    ssoSub: row.sso_sub || undefined,
    sseSub: row.sse_sub || undefined,
    organizationId: row.org_id || undefined,
    onboardingCompleted: Boolean(row.onboarding_completed),
    onboardingStep: Math.max(0, Math.min(6, Math.trunc(row.onboarding_step ?? 0))),
  };
}

export function getSpaceRow(id: string) {
  return db.prepare('SELECT * FROM spaces WHERE id = ?').get(id) as
    | {
        id: string;
        team_id: string;
        name: string;
        description: string;
        visibility: Visibility;
        updated_at: string;
        owner_id?: string | null;
        is_personal?: number | null;
        parent_id?: string | null;
        is_root?: number | null;
        member_access?: string | null;
        open_edit?: number | null;
      }
    | undefined;
}

export function mapSpace(row: NonNullable<ReturnType<typeof getSpaceRow>>): Space {
  const ownerFromId = row.id.startsWith('space-personal-')
    ? row.id.slice('space-personal-'.length)
    : undefined;
  const isPersonal =
    Boolean(row.is_personal) ||
    row.id.startsWith('space-personal-') ||
    row.description === '个人私密文稿';

  return {
    id: row.id,
    teamId: row.team_id,
    name: row.name,
    description: row.description,
    updatedAt: row.updated_at,
    visibility: row.visibility,
    allowedUserIds: getAllowedUserIds('space', row.id),
    allowedTeams: getAllowedTeams(row.id),
    ownerId: row.owner_id ?? ownerFromId ?? undefined,
    isPersonal,
    parentId: row.parent_id ?? null,
    // 严格读列：is_root 由迁移回填 + 管理员/创建者手动配置决定，不做运行时兜底，
    // 否则「从知识库列表移除根标记」会被这里的兜底覆盖掉。
    isRoot: Boolean(row.is_root),
    memberAccess: row.member_access === 'viewer' ? 'viewer' : 'editor',
    openEdit: Boolean(row.open_edit),
  };
}

function getPageDeletedAt(pageId: string): string | null {
  return (db.prepare('SELECT deleted_at FROM pages WHERE id = ?').get(pageId) as { deleted_at: string | null } | undefined)?.deleted_at ?? null;
}

export function mapPage(row: {
  id: string;
  space_id: string;
  parent_id: string | null;
  title: string;
  content: string;
  visibility: Visibility;
  editor_id: string;
  view_count: number;
  updated_at: string;
  editor_mode?: string | null;
  published?: number | null;
  collab_mode?: string | null;
  allow_all_edit?: number | null;
  page_type?: string | null;
  page_config?: string | null;
  deleted_at?: string | null;
  permission_mode?: string | null;
  latest_rev_no?: number | null;
}): Page {
  const editor = getUserById(row.editor_id);
  const editorUserIds = getPageEditorIds(row.id);
  const editorMode = parseEditorMode(row.editor_mode) ?? 'rich';
  const collabMode = row.collab_mode === 'normal' ? 'normal' : 'collab';
  return {
    id: row.id,
    deletedAt: row.deleted_at === undefined ? getPageDeletedAt(row.id) : row.deleted_at,
    spaceId: row.space_id,
    parentId: row.parent_id,
    title: row.title,
    content: row.content,
    visibility: row.visibility,
    editorId: row.editor_id,
    editor: sanitizeUserName(editor?.name),
    viewCount: row.view_count,
    updatedAt: row.updated_at,
    allowAllEdit: Boolean(row.allow_all_edit),
    allowedUserIds: getAllowedUserIds('page', row.id),
    allowedTeams: getAllowedPageTeams(row.id),
    editorUserIds,
    editors: getPageEditorsForDisplay(row.editor_id, row.id),
    editorMode,
    collabMode,
    pageType: parsePageType(row.page_type),
    pageConfig: parsePageConfig(row.page_config),
    published: row.published === undefined || row.published === null ? true : Boolean(row.published),
    permissionMode: row.permission_mode === 'inherit' ? 'inherit' : 'custom',
    latestRevNo: row.latest_rev_no ?? undefined,
  };
}

/** 目录树专用轻量映射：不加载正文，也不做 editor 名称等 N+1 查询（allowedUserIds 由调用方批量传入） */
export function mapPageTreeMeta(
  row: {
    id: string;
    space_id: string;
    parent_id: string | null;
    title: string;
    editor_id: string;
    visibility: Visibility;
    updated_at: string;
    editor_mode?: string | null;
    published?: number | null;
    collab_mode?: string | null;
    allow_all_edit?: number | null;
    page_type?: string | null;
    page_config?: string | null;
    deleted_at?: string | null;
  },
  allowedUserIds: string[],
  allowedTeams: { teamId: string; role: SpaceAccessRole }[] = [],
  /**
   * 用户 id → 名称（调用方用 getUserNameMap() 批量传入，避免 N+1）。
   * 不传则 editor 为空：前端「编辑人」会显示空白，所以各调用点都应传入。
   */
  userNames?: Map<string, string>
): Page {
  return {
    id: row.id,
    deletedAt: row.deleted_at === undefined ? getPageDeletedAt(row.id) : row.deleted_at,
    spaceId: row.space_id,
    parentId: row.parent_id,
    title: row.title,
    content: '',
    updatedAt: row.updated_at,
    editor: userNames ? sanitizeUserName(userNames.get(row.editor_id)) : '',
    editorId: row.editor_id,
    visibility: row.visibility,
    allowAllEdit: Boolean(row.allow_all_edit),
    allowedUserIds,
    allowedTeams,
    editorUserIds: [],
    editors: [],
    viewCount: 0,
    editorMode: parseEditorMode(row.editor_mode) ?? 'rich',
    collabMode: row.collab_mode === 'normal' ? 'normal' : 'collab',
    pageType: parsePageType(row.page_type),
    pageConfig: parsePageConfig(row.page_config),
    published:
      row.published === undefined || row.published === null ? true : Boolean(row.published),
  };
}

/** 批量读取「存在子文档」的父文档 id，供目录按层懒加载时标注可展开 */
export function getParentIdsWithChildren(pageIds: string[]): Set<string> {
  if (!pageIds.length) return new Set();
  const placeholders = pageIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT DISTINCT parent_id AS id FROM pages WHERE deleted_at IS NULL AND parent_id IN (${placeholders})`
    )
    .all(...pageIds) as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

/** SQLite 变量上限保护：IN (...) 列表超过此值就分批查询 */
const SQL_VAR_CHUNK = 500;

/** 导出供 RAG 索引查询复用（pageIds 全量传入时会超 SQLite 变量上限） */
export function chunkIds(ids: string[]): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += SQL_VAR_CHUNK) chunks.push(ids.slice(i, i + SQL_VAR_CHUNK));
  return chunks;
}

/**
 * 一次性读取页面可见成员，避免目录树逐页 N+1 查询。
 * 传 pageIds 时只读这些文档：列表接口按空间子树限定范围，避免整表读进内存。
 */
export function getAllowedUserIdsByPage(pageIds?: string[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const rows = (pageIds
    ? chunkIds(pageIds).flatMap(
        (ids) =>
          db
            .prepare(
              `SELECT page_id, user_id FROM page_allowed_users WHERE page_id IN (${ids
                .map(() => '?')
                .join(',')})`
            )
            .all(...ids) as { page_id: string; user_id: string }[]
      )
    : db.prepare('SELECT page_id, user_id FROM page_allowed_users').all()) as {
    page_id: string;
    user_id: string;
  }[];
  for (const r of rows) {
    const list = map.get(r.page_id) ?? [];
    list.push(r.user_id);
    map.set(r.page_id, list);
  }
  return map;
}

/** 一次性读取文档级用户组授权；传 pageIds 时只读这些文档（同上，避免整表进内存） */
export function getAllowedPageTeamsByPage(
  pageIds?: string[]
): Map<string, { teamId: string; role: SpaceAccessRole }[]> {
  const map = new Map<string, { teamId: string; role: SpaceAccessRole }[]>();
  const rows = (pageIds
    ? chunkIds(pageIds).flatMap(
        (ids) =>
          db
            .prepare(
              `SELECT page_id, team_id, access_role FROM page_allowed_teams
               WHERE page_id IN (${ids.map(() => '?').join(',')})`
            )
            .all(...ids) as {
            page_id: string;
            team_id: string;
            access_role: SpaceAccessRole;
          }[]
      )
    : db.prepare('SELECT page_id, team_id, access_role FROM page_allowed_teams').all()) as {
    page_id: string;
    team_id: string;
    access_role: SpaceAccessRole;
  }[];
  for (const r of rows) {
    const list = map.get(r.page_id) ?? [];
    list.push({ teamId: r.team_id, role: r.access_role });
    map.set(r.page_id, list);
  }
  return map;
}

export function getGrantedPageIds(userId: string): string[] {
  return (
    db.prepare('SELECT page_id FROM access_grants WHERE user_id = ?').all(userId) as {
      page_id: string;
    }[]
  ).map((r) => r.page_id);
}

/** 一次性读取全部文档编辑者，避免列表/搜索逐页 N+1 */
export function getPageEditorIdsByPage(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const rows = db.prepare('SELECT page_id, user_id FROM page_editors').all() as {
    page_id: string;
    user_id: string;
  }[];
  for (const r of rows) {
    const list = map.get(r.page_id) ?? [];
    list.push(r.user_id);
    map.set(r.page_id, list);
  }
  return map;
}

/** 一次性读取全部空间（含授权），避免列表/搜索逐页查空间的 N+1 */
export function getSpacesMap(): Map<string, Space> {
  const rows = db.prepare('SELECT * FROM spaces').all() as NonNullable<
    ReturnType<typeof getSpaceRow>
  >[];
  return new Map(rows.map((row) => [row.id, mapSpace(row)]));
}

/**
 * 当前用户经由用户组获得的最高文档权限（editor 优先），一次查询覆盖全部文档。
 * 与 getPageTeamAccess 语义一致，供列表/搜索等批处理场景使用。
 */
export function getPageTeamAccessByUser(userId: string): Map<string, SpaceAccessRole> {
  const rows = db
    .prepare(
      `SELECT pat.page_id AS page_id, pat.access_role AS role
       FROM page_allowed_teams pat
       JOIN team_members tm ON tm.team_id = pat.team_id
       WHERE tm.user_id = ?`
    )
    .all(userId) as { page_id: string; role: SpaceAccessRole }[];

  const map = new Map<string, SpaceAccessRole>();
  for (const r of rows) {
    const prev = map.get(r.page_id);
    if (prev === 'editor') continue;
    map.set(r.page_id, r.role === 'editor' ? 'editor' : (prev ?? r.role));
  }
  return map;
}

/** 批量权限上下文：一次加载鉴权所需的全部映射，避免列表/搜索逐页 N+1 */
export type AccessContext = {
  userId: string;
  deletedPageIds: Set<string>;
  isAdmin: boolean;
  granted: Set<string>;
  spaceMap: Map<string, Space>;
  visibleSpaceIds: Set<string>;
  allowedUserIdsByPage: Map<string, string[]>;
  allowedTeamsByPage: Map<string, { teamId: string; role: SpaceAccessRole }[]>;
  editorIdsByPage: Map<string, string[]>;
  teamAccessByPage: Map<string, SpaceAccessRole>;
  userNames: Map<string, string>;
};

export function buildAccessContext(user: { id: string }): AccessContext {
  const spaceMap = getSpacesMap();
  const visibleSpaceIds = new Set<string>();
  for (const space of spaceMap.values()) {
    if (canViewSpace(space, user.id)) visibleSpaceIds.add(space.id);
  }
  return {
    userId: user.id,
    deletedPageIds: new Set((db.prepare('SELECT id FROM pages WHERE deleted_at IS NOT NULL').all() as { id: string }[]).map((row) => row.id)),
    isAdmin: isPlatformAdmin(user.id),
    granted: new Set(getGrantedPageIds(user.id)),
    spaceMap,
    visibleSpaceIds,
    allowedUserIdsByPage: getAllowedUserIdsByPage(),
    allowedTeamsByPage: getAllowedPageTeamsByPage(),
    editorIdsByPage: getPageEditorIdsByPage(),
    teamAccessByPage: (() => {
      const map = getPageTeamAccessByUser(user.id);
      // 作业收集：老师 / 批改同学对其空间内学生作业的动态查看权
      for (const [pageId, role] of getAssignmentViewerPageIds(user.id)) {
        if (!map.has(pageId)) map.set(pageId, role);
      }
      return map;
    })(),
    userNames: getUserNameMap(),
  };
}

/** 批量场景下的 Page 装配：字段与 mapPage 一致，但复用上下文中的批量映射 */
export function mapPageForList(
  row: {
    id: string;
    space_id: string;
    parent_id: string | null;
    title: string;
    content: string;
    visibility: Visibility;
    editor_id: string;
    view_count: number;
    updated_at: string;
    editor_mode?: string | null;
    published?: number | null;
    allow_all_edit?: number | null;
    collab_mode?: string | null;
    page_type?: string | null;
    page_config?: string | null;
    deleted_at?: string | null;
  },
  ctx: AccessContext
): Page {
  const editorUserIds = ctx.editorIdsByPage.get(row.id) ?? [];
  const editorIds = [...new Set([row.editor_id, ...editorUserIds])].filter(Boolean);
  return {
    id: row.id,
    deletedAt: row.deleted_at ?? (ctx.deletedPageIds.has(row.id) ? 'deleted' : null),
    spaceId: row.space_id,
    parentId: row.parent_id,
    title: row.title,
    content: row.content,
    visibility: row.visibility,
    allowAllEdit: Boolean(row.allow_all_edit),
    collabMode: row.collab_mode === 'normal' ? 'normal' : 'collab',
    editorId: row.editor_id,
    editor: sanitizeUserName(ctx.userNames.get(row.editor_id)),
    viewCount: row.view_count,
    updatedAt: row.updated_at,
    allowedUserIds: ctx.allowedUserIdsByPage.get(row.id) ?? [],
    allowedTeams: ctx.allowedTeamsByPage.get(row.id) ?? [],
    editorUserIds,
    editors: editorIds.map((id) => ({ id, name: sanitizeUserName(ctx.userNames.get(id)) })),
    editorMode: parseEditorMode(row.editor_mode) ?? 'rich',
    pageType: parsePageType(row.page_type),
    pageConfig: parsePageConfig(row.page_config),
    published:
      row.published === undefined || row.published === null ? true : Boolean(row.published),
  };
}

/**
 * 批量场景下的轻量 Page 装配：字段与 mapPageForList 完全一致，但不加载正文（content 置空）。
 * 供搜索/热门等「先鉴权排序、再按需取正文」的链路使用，避免把整库正文搬进内存。
 */
export function mapPageMetaForList(
  row: Omit<Parameters<typeof mapPageForList>[0], 'content'>,
  ctx: AccessContext
): Page {
  return mapPageForList({ ...row, content: '' }, ctx);
}

/** 批量场景下的可见性判定：逻辑与 canViewPage 完全一致，只是复用预加载数据 */
export function canViewPageInContext(page: Page, space: Space, ctx: AccessContext): boolean {
  return canViewPageCore(
    page,
    space,
    ctx.userId,
    ctx.granted,
    ctx.teamAccessByPage.get(page.id),
    ctx.visibleSpaceIds.has(space.id),
    ctx.isAdmin
  );
}

export function canViewSpace(space: Space, userId: string, _userRole?: string): boolean {
  if (space.isPersonal) return space.ownerId === userId;
  if (isPlatformAdmin(userId)) return true;
  if (space.visibility === 'public') return true;
  if (getTeamMemberRole(space.teamId, userId)) return true;
  if (getExtraTeamAccess(space, userId)) return true;
  if (space.visibility === 'team') return space.allowedUserIds.includes(userId);
  if (space.visibility === 'private') return space.allowedUserIds.includes(userId);
  if (space.visibility === 'restricted') {
    return space.allowedUserIds.includes(userId);
  }
  return false;
}

/**
 * 五大知识板块空间判定（服务端，与 web constants/home-sections.ts 的 spaceNames 对齐）：
 * 板块内容由管理员从公共知识库汇聚（迁移），不开放全员直建——网页「新建文档」/ REST / MCP 三通道一致。
 * 课程年级等板块子空间沿父链归入。军理是路由级模块（无空间），不在此列。
 */
const MODULE_SPACE_NAMES = new Set([
  '科研与项目知识空间',
  '科研与项目',
  '课程教学资源库',
  '课程资料库',
  '学生成长经验库',
  '学生工作知识空间',
  '学生工作 / 组织工作知识空间',
  '学生组织知识空间',
  '成长经验',
]);

export function isKnowledgeModuleSpace(space: Space): boolean {
  if (space.isPersonal) return false;
  let cur: Space | undefined = space;
  let guard = 0;
  while (cur && guard++ < 20) {
    const isRoot = cur.isRoot ?? !cur.parentId;
    if (isRoot && MODULE_SPACE_NAMES.has(cur.name.trim())) return true;
    if (!cur.parentId) break;
    const parentRow: ReturnType<typeof getSpaceRow> = getSpaceRow(cur.parentId);
    cur = parentRow ? mapSpace(parentRow) : undefined;
  }
  return false;
}

export function canCreateInSpace(space: Space, userId: string, _userRole?: string): boolean {
  if (space.isPersonal) return space.ownerId === userId;
  if (isPlatformAdmin(userId)) return true;
  const role = getTeamMemberRole(space.teamId, userId);
  if (role === 'owner' || role === 'admin') return true;
  if (getExtraTeamAccess(space, userId) === 'editor') return true;
  // 团队成员（role=member）的写权限由空间自己决定（member_access，缺省 editor）
  if (role === 'member' && space.memberAccess !== 'viewer') return true;
  // 公开空间允许任意登录用户创建文档（低门槛贡献）；知识板块空间除外（内容由公共库汇聚）
  if (space.visibility === 'public' && !isKnowledgeModuleSpace(space)) return true;
  return false;
}

/** 在当前空间下新建子空间 */
export function canCreateSubSpace(space: Space, userId: string): boolean {
  if (!canViewSpace(space, userId)) return false;
  if (space.isPersonal) return space.ownerId === userId;
  const role = getTeamMemberRole(space.teamId, userId);
  return isPlatformAdmin(userId) || role === 'owner' || role === 'admin';
}

/**
 * 重命名/编辑空间：
 * - 个人根空间：仅所有者可改名
 * - 个人下的子空间：所有者可改
 * - 共享空间：平台管理员
 */
export function canManageSpace(space: Space, userId: string): boolean {
  if (space.isPersonal) {
    return space.ownerId === userId;
  }
  const role = getTeamMemberRole(space.teamId, userId);
  return isPlatformAdmin(userId) || role === 'owner' || role === 'admin';
}

/**
 * 删除空间：
 * - 个人根空间不可删
 * - 个人子空间：所有者可删
 * - 共享空间：平台管理员
 */
export function canDeleteSpace(space: Space, userId: string): boolean {
  if (space.isPersonal && !space.parentId) return false;
  return canManageSpace(space, userId);
}

/**
 * 可见性判定的唯一实现：入参把「用户组授权 / 空间是否可见 / 是否平台管理员」
 * 这些可能触发额外查询的值外置，便于批量场景复用（避免逐页 N+1）。
 */
/** 判权唯一实现（导出供权限矩阵测试使用） */
export function canViewPageCore(
  page: Page,
  space: Space,
  userId: string,
  granted: Set<string>,
  teamAccess: SpaceAccessRole | undefined,
  spaceVisible: boolean,
  isAdmin: boolean
): boolean {
  if (page.deletedAt) return false;
  // 未发布草稿：仅创建者 / 协同编辑者可见（平台管理员也看不到别人的草稿，除非被加为编辑者）
  if (page.published === false) {
    const isDraftOwner =
      page.editorId === userId ||
      Boolean(page.editorUserIds?.includes(userId)) ||
      teamAccess === 'editor';
    if (!isDraftOwner) return false;
  }
  // 文档级授权：访问申请审批通过后写入 access_grants，
  // 被授权用户可越过空间/页面可见性限制查看该文档（不含编辑权）
  const isGranted = granted.has(page.id);
  /*
   * 文档自身的**显式授权**（权限弹窗把某人加进白名单、把某个用户组授权到页面）
   * 要能突破「空间对这个人不可见」——否则权限弹窗里的设置形同虚设。
   * 但 visibility=public 不属于显式授权：它只表达「空间内所有人可见」，
   * 不能再代表「全平台可见」。原先 public 计入穿透条件，导致用户组空间里
   * 任何一篇 public 文档都能被非组成员凭分享链接打开（越权泄漏）。
   * 个人空间例外保留 public 穿透：个人空间的「公开分享」是产品上有意的语义。
   */
  const explicitlyAllowed =
    page.allowedUserIds.includes(userId) || Boolean(teamAccess);
  const pageAllowsSelf = page.visibility === 'public' || explicitlyAllowed;
  if (space.isPersonal && space.ownerId !== userId && !isGranted && !pageAllowsSelf) return false;
  /*
   * 平台管理员可见**非个人空间**里的一切已发布内容（草稿除外，见上）。
   * 必须排在个人空间闸门之后：个人空间是「本人的私密文稿」，连平台管理员也
   * 不能凭身份直读——否则管理员打开他人个人空间的文档链接时，页面（前端镜像
   * 判权同样排除个人空间）显示「无权查看此文档」，而 AI 浮窗的 read_current_doc
   * 与 search_kb 却能读到全文。放行排在闸门之后不影响共享空间：非个人空间的
   * 空间闸门本来就对管理员放行（canViewSpace 对平台管理员返回 true）。
   */
  if (isAdmin) return true;
  if (!space.isPersonal && !isGranted && !spaceVisible && !explicitlyAllowed) return false;
  if (page.editorId === userId) return true;
  if (page.editorUserIds?.includes(userId)) return true;
  if (teamAccess) return true;
  if (isGranted) return true;
  if (page.visibility === 'public') return true;
  if (page.visibility === 'private') return page.allowedUserIds.includes(userId);
  if (page.visibility === 'restricted') {
    return page.allowedUserIds.includes(userId) || isGranted;
  }
  return false;
}

export function canViewPage(
  page: Page,
  space: Space,
  userId: string,
  grantedIds: string[],
  _userRole?: string
): boolean {
  return canViewPageCore(
    page,
    space,
    userId,
    new Set(grantedIds),
    // 用户组授权（动态）：editor 组视为编辑者，viewer/editor 组均可见；
    // 作业收集：指定老师 / 批改同学对学生作业的动态查看权（两者均只读）
    getPageTeamAccess(page.id, userId) ?? getAssignmentViewerRole(page.id, userId),
    canViewSpace(space, userId),
    isPlatformAdmin(userId)
  );
}

function courseNativeReadable(page:Page,space:Space,userId:string):boolean{
  return canViewPageCore(page,space,userId,new Set(getGrantedPageIds(userId)),getPageTeamAccess(page.id,userId)??getAssignmentViewerRole(page.id,userId),canViewSpace(space,userId),isPlatformAdmin(userId));
}

export function canEditPage(page: Page, space: Space, userId: string, _userRole?: string): boolean {
  if (page.deletedAt) return false;
  if (!canViewSpace(space, userId)) return false;
  const registered=db.prepare("SELECT 1 FROM sqlite_master WHERE name='course_resources'").get()?db.prepare('SELECT id FROM course_resources WHERE page_id=?').get(page.id) as {id:string}|undefined:undefined;
  if(registered){if(!courseNativeReadable(page,space,userId))return false;try{new CourseAccess(db,isPlatformAdmin).assertResource(userId,registered.id);return true;}catch{return false;}}
  const courseIndex=db.prepare("SELECT 1 FROM sqlite_master WHERE name='course_courses'").get()?db.prepare('SELECT library_id FROM course_courses WHERE index_page_id=?').get(page.id) as {library_id:string}|undefined:undefined;
  if(courseIndex){try{new CourseAccess(db,isPlatformAdmin).assertTeacher(userId,courseIndex.library_id);return courseNativeReadable(page,space,userId);}catch{return false;}}
  if (isPlatformAdmin(userId)) return true;
  const researchEligibility = getBoundProfessorDocumentEditorEligibility(page.id, userId);
  if (researchEligibility !== undefined) {
    return researchEligibility && (page.editorId === userId || Boolean(page.editorUserIds?.includes(userId)));
  }
  // 「所有人可编辑」：公开文档 + 能进入该空间的人皆可编辑（对标腾讯文档）
  if (page.allowAllEdit && page.visibility === 'public') return true;
  // 空间级开放共建（公共知识库）：空间内 public 文档任何登录用户可编辑
  if (space.openEdit && page.visibility === 'public') return true;
  if (page.editorId === userId) return true;
  if (page.editorUserIds?.includes(userId)) return true;
  if (isPlatformAdmin(userId)) return true;
  if (getPageTeamAccess(page.id, userId) === 'editor') return true;
  const teamRole = getTeamMemberRole(space.teamId, userId);
  if (teamRole === 'owner' || teamRole === 'admin') return true;
  if (getExtraTeamAccess(space, userId) === 'editor') return true;
  return false;
}

export function canDeletePage(page: Page, space: Space, userId: string): boolean {
  if (page.deletedAt) return false;
  if (space.isPersonal && space.ownerId !== userId) return false;
  const registered=db.prepare("SELECT 1 FROM sqlite_master WHERE name='course_resources'").get()?db.prepare('SELECT id FROM course_resources WHERE page_id=?').get(page.id) as {id:string}|undefined:undefined;
  if(registered){if(!courseNativeReadable(page,space,userId))return false;try{new CourseAccess(db,isPlatformAdmin).assertResource(userId,registered.id);return true;}catch{return false;}}
  const courseIndex=db.prepare("SELECT 1 FROM sqlite_master WHERE name='course_courses'").get()?db.prepare('SELECT library_id FROM course_courses WHERE index_page_id=?').get(page.id) as {library_id:string}|undefined:undefined;
  if(courseIndex){try{new CourseAccess(db,isPlatformAdmin).assertTeacher(userId,courseIndex.library_id);return courseNativeReadable(page,space,userId);}catch{return false;}}
  if (isPlatformAdmin(userId)) return true;
  if (!canViewSpace(space, userId)) return false;
  return page.editorId === userId;
}

export function withCreatorAllowed(userId: string, allowedUserIds: string[] = []) {
  return [...new Set([userId, ...allowedUserIds])];
}

export type InheritedPermission = {
  visibility: Visibility;
  allowedUserIds: string[];
  allowedTeams: { teamId: string; role: SpaceAccessRole }[];
};

function parseVisibilityValue(value: unknown): Visibility {
  return value === 'public' || value === 'private' || value === 'restricted' || value === 'team'
    ? value
    : 'private';
}

/**
 * 新建 / 移动文档时算出「应该继承到的权限」。
 *
 * 采用**快照式**继承：把父文档（没有父文档就取所属空间）的权限在当下物化到文档
 * 自己的字段上，之后判权就是一次普通判定，不必每次向上遍历祖先链。
 * 用户对「创建时默认继承」「移动后默认跟着变」的预期正是这个时机语义。
 */
export function resolveInheritedPermission(args: {
  parentPageId?: string | null;
  space: Space;
}): InheritedPermission {
  const { parentPageId, space } = args;
  // 1) 有父文档 → 继承父文档（子文档默认跟父文档一致）
  if (parentPageId) {
    const row = db.prepare('SELECT visibility FROM pages WHERE id = ?').get(parentPageId) as
      | { visibility: string }
      | undefined;
    if (row) {
      return {
        visibility: parseVisibilityValue(row.visibility),
        allowedUserIds: getAllowedUserIds('page', parentPageId),
        allowedTeams: getAllowedPageTeams(parentPageId),
      };
    }
  }
  // 2) 否则继承空间；个人空间对 owner 之外一律私密（除非 owner 之后手动改文档权限）
  if (space.isPersonal) {
    return { visibility: 'private', allowedUserIds: [], allowedTeams: [] };
  }
  // 空间的 team 可见性在文档上没有对应分支，落到 restricted
  const visibility =
    space.visibility === 'team' ? 'restricted' : parseVisibilityValue(space.visibility);
  /*
   * 用户组空间里的文档必须「默认只有用户组（和空间白名单）能看到」：
   * 把空间所属的用户组物化成页面级授权——否则 restricted + 空白名单会让
   * 组成员自己都看不了（历史反向 bug），而组外的人却可能经 public 穿透看到。
   * 占位的 team-default（个人空间 / 无主共享空间）不是真实用户组，不挂。
   */
  const spaceTeamGrant =
    space.teamId && space.teamId !== DEFAULT_TEAM_ID
      ? [{ teamId: space.teamId, role: 'viewer' as SpaceAccessRole }]
      : [];
  const allowedTeams = space.allowedTeams?.length ? space.allowedTeams : spaceTeamGrant;
  return {
    visibility,
    allowedUserIds: space.allowedUserIds,
    allowedTeams,
  };
}

export function addPageEditor(pageId: string, userId: string) {
  if (!userId) return;
  db.prepare('INSERT OR IGNORE INTO page_editors (page_id, user_id) VALUES (?, ?)').run(
    pageId,
    userId
  );
}

export function setPageEditors(pageId: string, userIds: string[]) {
  db.prepare('DELETE FROM page_editors WHERE page_id = ?').run(pageId);
  const ins = db.prepare('INSERT INTO page_editors (page_id, user_id) VALUES (?, ?)');
  for (const uid of [...new Set(userIds.filter(Boolean))]) {
    ins.run(pageId, uid);
  }
}

/**
 * 记录文档可编辑成员。
 * - 显式传入 explicitIds（成员管理 UI 保存）：以传入列表为准（始终保留创建者与本次保存者），可移除成员；
 * - 未传入：保持累积语义，把本次保存者记入编辑者。
 */
export function recordPageEditors(
  pageId: string,
  creatorId: string,
  publishingUserId: string,
  explicitIds?: string[]
) {
  // 空数组视为「不显式覆盖」：走累积路径保留现有编辑者。
  // 否则发布者未携带成员列表（前端 filter 掉创建者后为 []）时会误删其他协同编辑者。
  if (explicitIds && explicitIds.length) {
    setPageEditors(pageId, [...new Set([creatorId, publishingUserId, ...explicitIds])]);
    return;
  }
  const existing = getPageEditorIds(pageId);
  setPageEditors(pageId, [...new Set([creatorId, publishingUserId, ...existing])]);
}

export function getPageEditorsForDisplay(
  creatorId: string,
  pageId: string
): { id: string; name: string }[] {
  const ids = [...new Set([creatorId, ...getPageEditorIds(pageId)])];
  const names = getUserNameMap();
  return ids
    .filter((id) => Boolean(id))
    .map((id) => ({ id, name: sanitizeUserName(names.get(id)) }));
}

export function setAllowedUsers(table: 'space' | 'page', id: string, userIds: string[]) {
  const del =
    table === 'space'
      ? db.prepare('DELETE FROM space_allowed_users WHERE space_id = ?')
      : db.prepare('DELETE FROM page_allowed_users WHERE page_id = ?');
  const ins =
    table === 'space'
      ? db.prepare('INSERT INTO space_allowed_users (space_id, user_id) VALUES (?, ?)')
      : db.prepare('INSERT INTO page_allowed_users (page_id, user_id) VALUES (?, ?)');
  del.run(id);
  for (const uid of userIds) ins.run(id, uid);
}

export function setAllowedTeams(spaceId: string, teams: { teamId: string; role: SpaceAccessRole }[]) {
  db.prepare('DELETE FROM space_allowed_teams WHERE space_id = ?').run(spaceId);
  const insert = db.prepare('INSERT INTO space_allowed_teams (space_id, team_id, access_role) VALUES (?, ?, ?)');
  const seen = new Set<string>();
  for (const item of teams) {
    if (!item.teamId || seen.has(item.teamId) || !['viewer', 'editor'].includes(item.role)) continue;
    seen.add(item.teamId);
    insert.run(spaceId, item.teamId, item.role);
  }
}

/** 覆盖式写入文档级用户组授权（去重、只接受 viewer/editor） */
export function setAllowedPageTeams(pageId: string, teams: { teamId: string; role: SpaceAccessRole }[]) {
  db.prepare('DELETE FROM page_allowed_teams WHERE page_id = ?').run(pageId);
  const insert = db.prepare('INSERT INTO page_allowed_teams (page_id, team_id, access_role) VALUES (?, ?, ?)');
  const seen = new Set<string>();
  for (const item of teams) {
    if (!item.teamId || seen.has(item.teamId) || !['viewer', 'editor'].includes(item.role)) continue;
    seen.add(item.teamId);
    insert.run(pageId, item.teamId, item.role);
  }
}

/**
 * 规范化用户组授权入参：去重、role 仅允许 viewer/editor、过滤掉不存在的用户组
 * （避免外键报错）。供创建/保存/协同保存三条入口复用。
 */
export function normalizeTeamGrants(
  teams: { teamId: string; role: SpaceAccessRole }[] | undefined
): { teamId: string; role: SpaceAccessRole }[] {
  if (!teams?.length) return [];
  const exists = db.prepare('SELECT 1 FROM teams WHERE id = ?');
  const seen = new Set<string>();
  const out: { teamId: string; role: SpaceAccessRole }[] = [];
  for (const item of teams) {
    if (!item?.teamId || seen.has(item.teamId)) continue;
    if (item.role !== 'viewer' && item.role !== 'editor') continue;
    if (!exists.get(item.teamId)) continue;
    seen.add(item.teamId);
    out.push({ teamId: item.teamId, role: item.role });
  }
  return out;
}

