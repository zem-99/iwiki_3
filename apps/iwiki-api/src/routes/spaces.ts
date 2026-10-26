import { runHostSpaceAccessMutation } from '../services/course-resources/managed-page-policy.js';
import { Router } from 'express';
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { authMiddleware } from '../middleware/auth.js';
import { enforceSpaceOrganization } from '../middleware/org-scope.js';
import { DEFAULT_ORG_ID } from '../constants/organization.js';
import { isSpaceInOrganization, isTeamInOrganization } from '../services/organization.js';
import { broadcastCatalogChange } from '../websocket-server-new.js';
import { getDefaultTeamId } from '../services/default-team.js';
import {
  canCreateInSpace,
  canCreateSubSpace,
  canDeleteSpace,
  canManageSpace,
  canViewPage,
  canViewSpace,
  getAllowedPageTeamsByPage,
  getAllowedUserIdsByPage,
  getUserNameMap,
  getGrantedPageIds,
  getParentIdsWithChildren,
  getSpaceRow,
  mapPage,
  mapPageTreeMeta,
  mapSpace,
  getTeamMemberRole,
  setAllowedTeams,
  setAllowedUsers,
  withCreatorAllowed,
} from '../services/permission.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { buildSpaceExport } from '../services/projection/export.js';
import { ingestZip } from '../services/projection/ingest.js';
import { raw } from 'express';
import {
  collectSpaceSubtreeIds,
  countVisiblePagesByRoot,
  deleteSpaceCascade,
  invalidateCatalogAfterMove,
  rootOfSpace,
} from '../services/space-tree.js';
import { getSpaceQuotaInfo, setSpaceQuota } from '../services/space-quota.js';
import type { SpaceMemberAccess, Visibility } from '../types.js';

const router = Router();

// 组织隔离：先鉴权（拿到 req.organizationId），再校验 URL 里的 spaceId 属于当前组织
router.use(authMiddleware, enforceSpaceOrganization);

const DEFAULT_CATALOG_LIMIT = 12;
const MAX_CATALOG_LIMIT = 100;
const DEFAULT_DOC_LIST_LIMIT = 20;
const MAX_DOC_LIST_LIMIT = 100;
/** 单次最多扫描的文档行数：超大知识库下避免把整库元数据读进内存 */
const MAX_DOC_SCAN = 5000;

router.get('/', authMiddleware, (req, res) => {
  // 只列当前组织的共享空间 + 本人可见的个人空间；历史空值归 SSE
  const orgId = req.organizationId ?? DEFAULT_ORG_ID;
  const rows = db
    .prepare(
      `SELECT * FROM spaces
       WHERE is_personal = 1 OR COALESCE(NULLIF(org_id, ''), ?) = ?
       ORDER BY updated_at DESC`
    )
    .all(DEFAULT_ORG_ID, orgId) as Parameters<typeof mapSpace>[0][];
  const spaces = rows.map(mapSpace).filter((s) => canViewSpace(s, req.user!.id));

  // 可见文档数：一次聚合查询，避免前端为「空间卡片」拉取整棵文档树。
  // 口径与 bootstrap 一致：递归含全部后代子空间。
  const userId = req.user!.id;
  const granted = getGrantedPageIds(userId);
  const countBySpace = countVisiblePagesByRoot(spaces, userId, granted);

  res.json({
    spaces: spaces.map((s) => ({ ...s, pageCount: countBySpace.get(s.id) ?? 0 })),
  });
});

/**
 * 按需目录：某空间下一层子空间 + 根级/指定父文档的子页（仅元数据，无正文）
 * query: limit, offset, parentPageId（空=空间根文档）
 */
router.get('/:spaceId/catalog', authMiddleware, (req, res) => {
  const spaceRow = getSpaceRow(req.params.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const userId = req.user!.id;
  if (!canViewSpace(space, userId)) {
    res.status(403).json({ error: '无权查看该空间' });
    return;
  }

  const limitRaw = Number(req.query.limit ?? DEFAULT_CATALOG_LIMIT);
  const offsetRaw = Number(req.query.offset ?? 0);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(MAX_CATALOG_LIMIT, Math.max(1, Math.floor(limitRaw)))
    : DEFAULT_CATALOG_LIMIT;
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;
  const parentPageId =
    typeof req.query.parentPageId === 'string' && req.query.parentPageId.trim()
      ? req.query.parentPageId.trim()
      : null;

  const granted = getGrantedPageIds(userId);

  // 仅空间根层（无 parentPageId）返回子空间
  let childSpaces: ReturnType<typeof mapSpace>[] = [];
  if (!parentPageId) {
    const childRows = db
      .prepare(
        `SELECT * FROM spaces
         WHERE parent_id = ? AND (is_personal = 1 OR COALESCE(NULLIF(org_id, ''), ?) = ?)
         ORDER BY name COLLATE NOCASE ASC`
      )
      .all(space.id, DEFAULT_ORG_ID, req.organizationId ?? DEFAULT_ORG_ID) as Parameters<
      typeof mapSpace
    >[0][];
    childSpaces = childRows.map(mapSpace).filter((s) => canViewSpace(s, userId));
  }

  // 轻量元数据 + 批量可见成员：避免逐页 N+1（正文不取）
  const metaRows = (
    parentPageId
      ? db
          .prepare(
            `SELECT id, space_id, parent_id, title, editor_id, visibility, updated_at, editor_mode, published, collab_mode, allow_all_edit, page_type, page_config
             FROM pages WHERE deleted_at IS NULL AND space_id = ? AND parent_id = ? ORDER BY title COLLATE NOCASE ASC`
          )
          .all(space.id, parentPageId)
      : db
          .prepare(
            `SELECT id, space_id, parent_id, title, editor_id, visibility, updated_at, editor_mode, published, collab_mode, allow_all_edit, page_type, page_config
             FROM pages WHERE deleted_at IS NULL AND space_id = ? AND parent_id IS NULL ORDER BY title COLLATE NOCASE ASC`
          )
          .all(space.id)
  ) as Parameters<typeof mapPageTreeMeta>[0][];
  const allowedByPage = getAllowedUserIdsByPage();
  const teamsByPage = getAllowedPageTeamsByPage();
  const userNames = getUserNameMap();
  const visiblePages = metaRows
    .map((row) =>
      mapPageTreeMeta(row, allowedByPage.get(row.id) ?? [], teamsByPage.get(row.id) ?? [], userNames)
    )
    .filter((p) => canViewPage(p, space, userId, granted));

  // 子空间 + 文档合并后按 limit 截断（空间根层）
  type Entry =
    | { kind: 'space'; space: (typeof childSpaces)[0] }
    | { kind: 'page'; page: (typeof visiblePages)[0] };

  const entries: Entry[] = parentPageId
    ? visiblePages.map((page) => ({ kind: 'page' as const, page }))
    : [
        ...childSpaces.map((s) => ({ kind: 'space' as const, space: s })),
        ...visiblePages.map((page) => ({ kind: 'page' as const, page })),
      ];

  const total = entries.length;
  const slice = entries.slice(offset, offset + limit);
  const hasMore = offset + slice.length < total;

  const slicePages = slice.filter((e) => e.kind === 'page').map((e) => e.page);
  const parentsWithChildren = getParentIdsWithChildren(slicePages.map((p) => p.id));

  res.json({
    space,
    childSpaces: slice.filter((e) => e.kind === 'space').map((e) => e.space),
    pages: slicePages.map((p) => ({ ...p, hasChildren: parentsWithChildren.has(p.id) })),
    parentPageId,
    total,
    limit,
    offset,
    hasMore,
  });
});

type DocListSort = 'recent' | 'updated' | 'size' | 'title';
type DocListPublished = 'all' | 'published' | 'draft';
type DocListFavorited = 'all' | 'yes' | 'no';

/**
 * 知识库文档列表（含全部后代子空间，仅元数据无正文）：排序 / 筛选 / 搜索。
 * - sort=recent（最近一次访问，未读的排最后，同档按最近更新）/ updated / size（正文 UTF-8 字节数）/ title
 * - published=all|published|draft；favorited=all|yes|no（收藏为当前用户维度）
 * - q：同时匹配文档标题与作者名
 */
router.get('/:spaceId/documents', authMiddleware, (req, res) => {
  const spaceRow = getSpaceRow(req.params.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const userId = req.user!.id;
  if (!canViewSpace(space, userId)) {
    res.status(403).json({ error: '无权查看该空间' });
    return;
  }

  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(String(value) as T) ? (String(value) as T) : fallback;

  const sort = pick(req.query.sort, ['recent', 'updated', 'size', 'title'] as const, 'recent');
  const published = pick(req.query.published, ['all', 'published', 'draft'] as const, 'all');
  const favorited = pick(req.query.favorited, ['all', 'yes', 'no'] as const, 'all');
  const q = String(req.query.q ?? '').trim().toLowerCase();
  const limitRaw = Number(req.query.limit ?? DEFAULT_DOC_LIST_LIMIT);
  const offsetRaw = Number(req.query.offset ?? 0);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(MAX_DOC_LIST_LIMIT, Math.max(1, Math.floor(limitRaw)))
    : DEFAULT_DOC_LIST_LIMIT;
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;

  // 可见子空间（含自身）：既限定查询范围，也用于逐篇按所属空间判权
  const spaceRows = db
    .prepare(
      `SELECT * FROM spaces
       WHERE is_personal = 1 OR COALESCE(NULLIF(org_id, ''), ?) = ?`
    )
    .all(DEFAULT_ORG_ID, req.organizationId ?? DEFAULT_ORG_ID) as Parameters<typeof mapSpace>[0][];
  const visibleByParent = new Map<string, ReturnType<typeof mapSpace>[]>();
  for (const row of spaceRows) {
    const s = mapSpace(row);
    if (!canViewSpace(s, userId)) continue;
    const key = s.parentId ?? '';
    const list = visibleByParent.get(key) ?? [];
    list.push(s);
    visibleByParent.set(key, list);
  }
  const subtree: ReturnType<typeof mapSpace>[] = [space];
  const collect = (parentId: string) => {
    for (const s of visibleByParent.get(parentId) ?? []) {
      subtree.push(s);
      collect(s.id);
    }
  };
  collect(space.id);
  const spaceById = new Map(subtree.map((s) => [s.id, s] as const));

  type DocRow = Parameters<typeof mapPageTreeMeta>[0] & {
    size_bytes: number | null;
    ai_note?: number | null;
    last_viewed_at: string | null;
    pinned: number | null;
  };

  // 子空间可能很多，IN (...) 的占位符数量有上限，分批查询并按扫描上限提前收手
  const rows: DocRow[] = [];
  for (let i = 0; i < subtree.length && rows.length <= MAX_DOC_SCAN; i += 400) {
    const ids = subtree.slice(i, i + 400).map((s) => s.id);
    const remaining = MAX_DOC_SCAN + 1 - rows.length;
    const chunkRows = db
      .prepare(
        `SELECT p.id, p.space_id, p.parent_id, p.title, p.editor_id, p.visibility, p.updated_at,
                p.editor_mode, p.published, p.collab_mode, p.allow_all_edit, p.page_type, p.page_config,
                length(CAST(p.content AS BLOB)) AS size_bytes,
                CASE WHEN p.content LIKE '> 🤖%' THEN 1 ELSE 0 END AS ai_note,
                pv.viewed_at AS last_viewed_at,
                pf.pinned AS pinned
         FROM pages p
         LEFT JOIN page_views pv ON pv.page_id = p.id AND pv.user_id = ?
         LEFT JOIN page_favorites pf ON pf.page_id = p.id AND pf.user_id = ?
         WHERE p.deleted_at IS NULL AND p.space_id IN (${ids.map(() => '?').join(',')})
         LIMIT ?`
      )
      .all(userId, userId, ...ids, remaining) as DocRow[];
    rows.push(...chunkRows);
  }

  // 命中扫描上限时截断并告知前端，避免静默少数据
  const truncated = rows.length > MAX_DOC_SCAN;
  const scanRows = truncated ? rows.slice(0, MAX_DOC_SCAN) : rows;

  const granted = getGrantedPageIds(userId);
  // 只取本批文档的授权数据：不发全表读取，避免大库下整表进内存
  const scannedPageIds = scanRows.map((r) => r.id);
  const allowedByPage = getAllowedUserIdsByPage(scannedPageIds);
  const teamsByPage = getAllowedPageTeamsByPage(scannedPageIds);
  const userNames = getUserNameMap();

  let docs = scanRows
    .map((row) => ({
      page: mapPageTreeMeta(
        row,
        allowedByPage.get(row.id) ?? [],
        teamsByPage.get(row.id) ?? [],
        userNames
      ),
      spaceName: spaceById.get(row.space_id)?.name ?? '',
      sizeBytes: Number(row.size_bytes ?? 0),
      // AI note 徽标：正文以 AI 标记头部开头（与 agent write_note 约定一致），不读全文
      aiGenerated: row.ai_note === 1,
      lastViewedAt: row.last_viewed_at ?? '',
      // pf 未命中时 pinned 为 null：据此区分「未收藏」与「收藏但未置顶」
      favorited: row.pinned !== null,
      pinned: Boolean(row.pinned),
    }))
    .filter((d) => canViewPage(d.page, spaceById.get(d.page.spaceId)!, userId, granted));

  if (published === 'draft') docs = docs.filter((d) => d.page.published === false);
  else if (published === 'published') docs = docs.filter((d) => d.page.published !== false);
  if (favorited === 'yes') docs = docs.filter((d) => d.favorited);
  else if (favorited === 'no') docs = docs.filter((d) => !d.favorited);
  if (q) {
    docs = docs.filter(
      (d) =>
        d.page.title.toLowerCase().includes(q) || (d.page.editor ?? '').toLowerCase().includes(q)
    );
  }

  switch (sort) {
    case 'size':
      docs.sort((a, b) => b.sizeBytes - a.sizeBytes || a.page.title.localeCompare(b.page.title, 'zh'));
      break;
    case 'updated':
      docs.sort((a, b) => b.page.updatedAt.localeCompare(a.page.updatedAt));
      break;
    case 'title':
      docs.sort((a, b) => a.page.title.localeCompare(b.page.title, 'zh'));
      break;
    default:
      // 最近访问：读过的时间倒序，没读过的沉底（用更新时间兜底排序）
      docs.sort(
        (a, b) =>
          b.lastViewedAt.localeCompare(a.lastViewedAt) ||
          b.page.updatedAt.localeCompare(a.page.updatedAt)
      );
  }

  const total = docs.length;
  const slice = docs.slice(offset, offset + limit);

  res.json({
    spaceId: space.id,
    sort,
    published,
    favorited,
    q,
    total,
    limit,
    offset,
    hasMore: offset + slice.length < total,
    truncated,
    documents: slice.map((d) => ({
      id: d.page.id,
      spaceId: d.page.spaceId,
      spaceName: d.spaceName,
      parentId: d.page.parentId,
      title: d.page.title,
      editorId: d.page.editorId,
      editorName: d.page.editor,
      updatedAt: d.page.updatedAt,
      published: d.page.published !== false,
      collabMode: d.page.collabMode,
      sizeBytes: d.sizeBytes,
      aiGenerated: d.aiGenerated,
      lastViewedAt: d.lastViewedAt,
      favorited: d.favorited,
      pinned: d.pinned,
    })),
  });
});

/** 读取空间配额（含本级用量与祖先配额）；空间管理者或平台管理员可见 */
router.get('/:spaceId/quota', authMiddleware, (req, res) => {
  const spaceRow = getSpaceRow(req.params.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  if (!canManageSpace(space, req.user!.id)) {
    res.status(403).json({ error: '无权查看该空间配额' });
    return;
  }
  res.json(getSpaceQuotaInfo(space.id));
});

/** 设置空间配额：留空 / null 表示不限，两项都为空等于取消配额 */
router.put('/:spaceId/quota', authMiddleware, (req, res) => {
  const spaceRow = getSpaceRow(req.params.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  if (!canManageSpace(space, req.user!.id)) {
    res.status(403).json({ error: '无权设置该空间配额' });
    return;
  }
  const { maxPages, maxBytes } = req.body as { maxPages?: unknown; maxBytes?: unknown };
  const limits = setSpaceQuota(space.id, { maxPages, maxBytes }, req.user!.id);
  res.json({ ...getSpaceQuotaInfo(space.id), limits });
});

/** 取消空间配额（回到不限） */
router.delete('/:spaceId/quota', authMiddleware, (req, res) => {
  const spaceRow = getSpaceRow(req.params.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  if (!canManageSpace(space, req.user!.id)) {
    res.status(403).json({ error: '无权修改该空间配额' });
    return;
  }
  setSpaceQuota(space.id, { maxPages: null, maxBytes: null }, req.user!.id);
  res.json(getSpaceQuotaInfo(space.id));
});

/**
 * 整棵目录：一次性返回空间 + 全部可见后代子空间 + 全部可见文档（仅元数据，无正文）。
 * 每个子空间/文档带 kind 标记（'space' | 'page'），供前端区分渲染。
 */
/**
 * 空间导出（FM 规范 §8 / 总体计划 M3）：zip 下载，现场序列化 + 按查看者权限过滤，
 * 产物可直接作为 Obsidian 文件夹打开（含 assets）。文件树投影不直接暴露。
 */
router.get('/:spaceId/export', authMiddleware, (req, res) => {
  const result = buildSpaceExport(req.params.spaceId, req.user!.id);
  if (!result.ok) {
    res.status(result.error === '空间不存在' ? 404 : 403).json({ error: result.error });
    return;
  }
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`);
  res.send(result.buffer);
});

/**
 * 空间导入（FM 规范 §7 / M4）：上传 Obsidian 兼容 zip → 解析 → 新建/更新/冲突报告。
 * 新建走 createPage、更新走三路合并（版本链可回滚），四道闸全过；安全闸见 ingest.ts。
 */
router.post(
  '/:spaceId/import',
  authMiddleware,
  raw({ type: 'application/zip', limit: 60 * 1024 * 1024 }),
  async (req, res) => {
    const spaceRow = getSpaceRow(req.params.spaceId);
    if (!spaceRow) {
      res.status(404).json({ error: '空间不存在' });
      return;
    }
    const space = mapSpace(spaceRow);
    const userId = req.user!.id;
    if (!canCreateInSpace(space, userId, req.user!.role)) {
      res.status(403).json({ error: '无权在该空间创建文档' });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: '请上传 zip 文件（Content-Type: application/zip）' });
      return;
    }
    const result = await ingestZip(req.body, space.id, userId, req.user!.role);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ report: result.report });
  }
);

router.get('/:spaceId/tree', authMiddleware, (req, res) => {
  const spaceRow = getSpaceRow(req.params.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const userId = req.user!.id;
  if (!canViewSpace(space, userId)) {
    res.status(403).json({ error: '无权查看该空间' });
    return;
  }

  const granted = getGrantedPageIds(userId);

  // 当前用户可见的全部空间，按 parentId 分组，用于递归收集后代子空间
  const spaceRows = db
    .prepare(
      `SELECT * FROM spaces
       WHERE is_personal = 1 OR COALESCE(NULLIF(org_id, ''), ?) = ?`
    )
    .all(DEFAULT_ORG_ID, req.organizationId ?? DEFAULT_ORG_ID) as Parameters<
    typeof mapSpace
  >[0][];
  const visibleByParent = new Map<string, ReturnType<typeof mapSpace>[]>();
  for (const row of spaceRows) {
    const s = mapSpace(row);
    if (!canViewSpace(s, userId)) continue;
    const key = s.parentId ?? '';
    const list = visibleByParent.get(key) ?? [];
    list.push(s);
    visibleByParent.set(key, list);
  }

  const childSpaces: ReturnType<typeof mapSpace>[] = [];
  const collect = (parentId: string) => {
    for (const s of visibleByParent.get(parentId) ?? []) {
      childSpaces.push(s);
      collect(s.id);
    }
  };
  collect(space.id);

  const spaceIds = new Set([space.id, ...childSpaces.map((s) => s.id)]);
  const spaceById = new Map<string, ReturnType<typeof mapSpace>>([
    ...childSpaces.map((s) => [s.id, s] as const),
    [space.id, space],
  ]);

  // 轻量取整库页面元数据（不加载正文 content，避免大字段拖慢进站），
  // 可见成员一次性批量读出，避免逐页 N+1 查询导致目录加载卡顿
  const pageRows = db
    .prepare(
      'SELECT id, space_id, parent_id, title, editor_id, visibility, updated_at, editor_mode, published, collab_mode, allow_all_edit, page_type, page_config FROM pages WHERE deleted_at IS NULL'
    )
    .all() as Parameters<typeof mapPageTreeMeta>[0][];
  const allowedByPage = getAllowedUserIdsByPage();
  const teamsByPage = getAllowedPageTeamsByPage();
  const userNames = getUserNameMap();
  const pages = pageRows
    .filter((row) => spaceIds.has(row.space_id))
    .map((row) =>
      mapPageTreeMeta(row, allowedByPage.get(row.id) ?? [], teamsByPage.get(row.id) ?? [], userNames)
    )
    .filter((p) => canViewPage(p, spaceById.get(p.spaceId)!, userId, granted))
    .map((p) => ({ ...p, kind: 'page' as const }))
    .sort((a, b) => a.title.localeCompare(b.title, 'zh'));

  // 结果确定化：子空间按名称排序，避免依赖 DB 插入顺序导致刷新顺序变化
  childSpaces.sort((a, b) => a.name.localeCompare(b.name, 'zh'));

  res.json({
    space,
    childSpaces: childSpaces.map((s) => ({ ...s, kind: 'space' as const })),
    pages,
  });
});

router.post('/', authMiddleware, (req, res) => {
  const {
    name,
    description,
    visibility = 'public',
    allowedUserIds = [],
    allowedTeams = [],
    teamId: requestedTeamId,
    parentId = null,
    isRoot,
    memberAccess,
    openEdit = false,
  } = req.body as {
    name?: string;
    description?: string;
    visibility?: Visibility;
    allowedUserIds?: string[];
    allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
    teamId?: string;
    parentId?: string | null;
    isRoot?: boolean;
    memberAccess?: SpaceMemberAccess;
    openEdit?: boolean;
  };

  const trimmedName = name?.trim() ?? '';
  if (!trimmedName) {
    res.status(400).json({ error: '缺少空间名称' });
    return;
  }
  if (/^(知识库|未命名知识库|新建知识库)$/u.test(trimmedName)) {
    res.status(400).json({ error: '请使用一个能区分内容的知识库名称' });
    return;
  }

  const userId = req.user!.id;
  let effectiveVisibility = visibility;
  let effectiveAllowed = allowedUserIds;
  let effectiveAllowedTeams = allowedTeams;
  let parent_id: string | null = parentId?.trim() || null;
  let teamId = requestedTeamId?.trim() || getDefaultTeamId();
  let ownerId: string | null = null;
  let isPersonal = 0;
  // 根空间判定：显式 isRoot 优先；作为顶级空间创建（无 parent）即视为根知识库
  let isRootFlag = isRoot ?? true;

  if (parent_id) {
    const parentRow = getSpaceRow(parent_id);
    // 深链防护：父空间必须属于当前组织（个人空间例外）
    if (!parentRow || !isSpaceInOrganization(parent_id, req.organizationId)) {
      res.status(404).json({ error: '父空间不存在' });
      return;
    }
    const parent = mapSpace(parentRow);
    if (!canCreateSubSpace(parent, userId)) {
      res.status(403).json({ error: '无权在该空间下创建子空间' });
      return;
    }
    effectiveVisibility = parent.visibility;
    effectiveAllowed =
      parent.visibility === 'public' ? [] : withCreatorAllowed(userId, parent.allowedUserIds);
    effectiveAllowedTeams = parent.allowedTeams ?? [];
    teamId = parent.teamId;
    isRootFlag = false; // 有父空间必然不是根
    if (parent.isPersonal) {
      ownerId = parent.ownerId ?? userId;
      isPersonal = 1;
      effectiveVisibility = 'private';
      effectiveAllowed = withCreatorAllowed(userId, parent.allowedUserIds);
      effectiveAllowedTeams = [];
    }
  } else if (!isPlatformAdmin(userId)) {
    // 多根空间模式：普通用户可创建自己的「私密知识库」（根空间）。
    // 创建共享公开知识库仍需管理员/用户组管理员权限。
    const wantsPersonal =
      effectiveVisibility === 'private' || effectiveVisibility === 'restricted';
    if (!wantsPersonal) {
      const teamRole = requestedTeamId ? getTeamMemberRole(teamId, userId) : undefined;
      if (teamRole !== 'owner' && teamRole !== 'admin') {
        res.status(403).json({ error: '仅平台管理员或用户组管理员可创建共享知识库；个人知识库请选择私密可见性' });
        return;
      }
    }
    // 个人知识库：创建者拥有，仅自己（可加协作者）可见
    if (wantsPersonal) {
      ownerId = userId;
      effectiveVisibility = effectiveVisibility === 'restricted' ? 'restricted' : 'private';
      effectiveAllowed = withCreatorAllowed(userId, effectiveAllowed);
      effectiveAllowedTeams = [];
    }
  }

  if (requestedTeamId && !db.prepare('SELECT 1 FROM teams WHERE id = ?').get(teamId)) {
    res.status(404).json({ error: '用户组不存在' });
    return;
  }
  // 用户组也必须属于当前组织：不能把空间挂到别的组织的用户组下
  if (requestedTeamId && !isTeamInOrganization(teamId, req.organizationId)) {
    res.status(404).json({ error: '用户组不存在' });
    return;
  }
  const id = `space-${nanoid(8)}`;
  const now = new Date().toISOString().slice(0, 10);
  const orgId = req.organizationId ?? DEFAULT_ORG_ID;
  const effectiveMemberAccess: SpaceMemberAccess = memberAccess === 'viewer' ? 'viewer' : 'editor';
  // 开放共建只对管理员/用户组管理员创建的共享空间生效（个人/子空间一律忽略）
  const effectiveOpenEdit = openEdit && !parent_id && !isPersonal ? 1 : 0;
  db.prepare(
    `INSERT INTO spaces
       (id, team_id, name, description, visibility, updated_at, parent_id, owner_id, is_personal, is_root, member_access, open_edit, org_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    teamId,
    trimmedName,
    description?.trim() ?? '',
    effectiveVisibility,
    now,
    parent_id,
    ownerId,
    isPersonal,
    isRootFlag && !parent_id ? 1 : 0,
    effectiveMemberAccess,
    effectiveOpenEdit,
    orgId
  );

  const allowed =
    effectiveVisibility === 'public'
      ? effectiveAllowed
      : withCreatorAllowed(userId, effectiveAllowed);
  setAllowedUsers('space', id, allowed);
  setAllowedTeams(id, effectiveAllowedTeams.filter((item) => item.teamId !== teamId));

  const row = db.prepare('SELECT * FROM spaces WHERE id = ?').get(id);
  res.status(201).json({ space: mapSpace(row as Parameters<typeof mapSpace>[0]) });
});

router.put('/:spaceId', authMiddleware, (req, res) => {
  const row = getSpaceRow(req.params.spaceId);
  if (!row) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(row);
  const userId = req.user!.id;
  if (!canManageSpace(space, userId)) {
    res.status(403).json({ error: '无权编辑该空间' });
    return;
  }

  const { name, description, visibility, allowedUserIds, allowedTeams, isRoot, memberAccess, openEdit } = req.body as {
    name?: string;
    description?: string;
    visibility?: Visibility;
    allowedUserIds?: string[];
    allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
    isRoot?: boolean;
    memberAccess?: SpaceMemberAccess;
    openEdit?: boolean;
  };
  if (
    !name?.trim() &&
    description === undefined &&
    visibility === undefined &&
    allowedUserIds === undefined &&
    allowedTeams === undefined &&
    isRoot === undefined &&
    memberAccess === undefined &&
    openEdit === undefined
  ) {
    res.status(400).json({ error: '缺少要更新的字段' });
    return;
  }
  if (isRoot && space.parentId) {res.status(400).json({error:'该空间已有父空间，请先迁移为顶级空间再设为根空间'});return;}
  try {runHostSpaceAccessMutation({userId},space.id,()=>{
  if (name?.trim()) {
    db.prepare('UPDATE spaces SET name = ? WHERE id = ?').run(name.trim(), space.id);
  }
  if (description !== undefined) {
    db.prepare('UPDATE spaces SET description = ? WHERE id = ?').run(
      description.trim(),
      space.id
    );
  }
  if (visibility !== undefined) {
    db.prepare('UPDATE spaces SET visibility = ? WHERE id = ?').run(visibility, space.id);
  }
  if (allowedUserIds !== undefined) {
    setAllowedUsers('space', space.id, visibility === 'public' ? [] : withCreatorAllowed(userId, allowedUserIds));
  }
  if (allowedTeams !== undefined) {
    setAllowedTeams(space.id, allowedTeams.filter((item) => item.teamId !== space.teamId));
  }
  if (isRoot !== undefined) {
    // 手动配置是否为根空间（管理员/创建者）。设为根时不能同时有父级。
    db.prepare('UPDATE spaces SET is_root = ? WHERE id = ?').run(isRoot ? 1 : 0, space.id);
  }
  if (memberAccess !== undefined) {
    // 团队成员写权限：editor=可编辑 / viewer=只读
    db.prepare('UPDATE spaces SET member_access = ? WHERE id = ?').run(
      memberAccess === 'viewer' ? 'viewer' : 'editor',
      space.id
    );
  }
  if (openEdit !== undefined) {
    // 空间级「全员可编辑」：仅共享空间可开（个人空间无意义，强制忽略）
    db.prepare('UPDATE spaces SET open_edit = ? WHERE id = ?').run(
      openEdit && !space.isPersonal ? 1 : 0,
      space.id
    );
  }
  db.prepare('UPDATE spaces SET updated_at = ? WHERE id = ?').run(
    new Date().toISOString().slice(0, 10),
    space.id
  );
  });} catch (error) {res.status((error as {status?:number}).status??500).json({error:(error as Error).message});return;}
  // 权限相关字段变化 → 其他端目录/列表实时刷新（可见范围变了，列表内容会变）
  if (
    visibility !== undefined ||
    allowedUserIds !== undefined ||
    allowedTeams !== undefined ||
    memberAccess !== undefined ||
    openEdit !== undefined
  ) {
    broadcastCatalogChange(space.id, space.parentId ?? null);
  }
  const updated = db.prepare('SELECT * FROM spaces WHERE id = ?').get(space.id);
  res.json({ space: mapSpace(updated as Parameters<typeof mapSpace>[0]) });
});

router.delete('/:spaceId', authMiddleware, (req, res) => {
  const row = getSpaceRow(req.params.spaceId);
  if (!row) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(row);
  const userId = req.user!.id;
  if (!canDeleteSpace(space, userId)) {
    res.status(403).json({
      error: space.isPersonal && !space.parentId ? '个人根空间不可删除' : '无权删除该空间',
    });
    return;
  }

  // 级联删除：空间本身 + 全部后代子空间 + 各空间内全部文档（含子文档）。
  // 外键已开启 ON DELETE CASCADE，删 space 行会连带清掉 page 相关子表数据。
  let result: ReturnType<typeof deleteSpaceCascade>;
  try {result=deleteSpaceCascade(space.id);}
  catch (error) {
    if ((error as {status?:number}).status !== 409) throw error;
    res.status(409).json({error:(error as Error).message});return;
  }
  // 通知其他在线客户端刷新：被删空间本身与父级空间的目录
  broadcastCatalogChange(space.id, null);
  if (space.parentId) broadcastCatalogChange(space.parentId, null);
  res.json({
    ok: true,
    deletedSpaces: result.spaceIds.length,
    deletedPages: result.pageIds.length,
  });
});

/** 迁移成根空间：当前空间脱离父级，整棵子空间树随之下移，成为独立根知识库 */
router.post('/:spaceId/make-root', authMiddleware, (req, res) => {
  const row = getSpaceRow(req.params.spaceId);
  if (!row) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(row);
  const userId = req.user!.id;
  if (!canManageSpace(space, userId)) {
    res.status(403).json({ error: '仅管理员或空间创建者可迁移空间' });
    return;
  }
  if (!space.parentId) {
    res.status(400).json({ error: '该空间已是顶级空间' });
    return;
  }

  const oldRoot = rootOfSpace(space);
  try {runHostSpaceAccessMutation({userId},space.id,()=>{
  db.prepare('UPDATE spaces SET parent_id = NULL, is_root = 1, updated_at = ? WHERE id = ?').run(
    new Date().toISOString().slice(0, 10),
    space.id
  );
  });} catch (error) {res.status((error as {status?:number}).status??500).json({error:(error as Error).message});return;}
  invalidateCatalogAfterMove(space.id);
  res.json({ space: mapSpace(getSpaceRow(space.id) as Parameters<typeof mapSpace>[0]), detachedFrom: oldRoot?.id ?? null });
});

/** 迁移至空间：把当前空间（连同其全部子空间与文档）移动到另一个空间之下 */
router.post('/:spaceId/move', authMiddleware, (req, res) => {
  const { targetSpaceId = null } = req.body as { targetSpaceId?: string | null };
  const row = getSpaceRow(req.params.spaceId);
  if (!row) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(row);
  const userId = req.user!.id;
  if (!canManageSpace(space, userId)) {
    res.status(403).json({ error: '仅管理员或空间创建者可迁移空间' });
    return;
  }

  let targetParentId: string | null = null;
  if (targetSpaceId && targetSpaceId.trim()) {
    const targetRow = getSpaceRow(targetSpaceId.trim());
    if (!targetRow || !isSpaceInOrganization(targetRow.id, req.organizationId)) {
      res.status(404).json({ error: '目标空间不存在' });
      return;
    }
    const target = mapSpace(targetRow);
    if (!canManageSpace(target, userId)) {
      res.status(403).json({ error: '无权管理目标空间' });
      return;
    }
    // 防环：目标空间不能是自身或自己的后代
    if (target.id === space.id) {
      res.status(400).json({ error: '不能迁移到自身' });
      return;
    }
    if (collectSpaceSubtreeIds(space.id).includes(target.id)) {
      res.status(400).json({ error: '不能迁移到自己的子空间下' });
      return;
    }
    targetParentId = target.id;
  } else if (!isPlatformAdmin(userId)) {
    res.status(403).json({ error: '仅平台管理员可迁移为顶级空间（可用「迁移成根空间」）' });
    return;
  }

  const wasRoot = Boolean(space.isRoot);
  try {runHostSpaceAccessMutation({userId},space.id,()=>{
  db.prepare('UPDATE spaces SET parent_id = ?, is_root = 0, updated_at = ? WHERE id = ?').run(
    targetParentId,
    new Date().toISOString().slice(0, 10),
    space.id
  );
  });} catch (error) {res.status((error as {status?:number}).status??500).json({error:(error as Error).message});return;}
  invalidateCatalogAfterMove(space.id);
  res.json({
    space: mapSpace(getSpaceRow(space.id) as Parameters<typeof mapSpace>[0]),
    wasRoot,
  });
});

export default router;
