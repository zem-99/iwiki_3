import { Router } from 'express';
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { authMiddleware } from '../middleware/auth.js';
import { enforcePageOrganization } from '../middleware/org-scope.js';
import { DEFAULT_ORG_ID } from '../constants/organization.js';
import { isSpaceInOrganization, listOrganizationSpaceIds } from '../services/organization.js';
import {
  buildAccessContext,
  canCreateInSpace,
  canEditPage,
  canViewPage,
  canViewPageInContext,
  canViewSpace,
  getAllowedPageTeamsByPage,
  getAllowedUserIdsByPage,
  getUserNameMap,
  getGrantedPageIds,
  getSpaceRow,
  getSpacesMap,
  mapPage,
  mapPageForList,
  mapPageMetaForList,
  mapPageTreeMeta,
  mapSpace,
  setAllowedPageTeams,
  setAllowedUsers,
  setPageEditors,
  recordPageEditors,
  getPageEditorsForDisplay,
  getPageEditorIdsByPage,
  withCreatorAllowed,
  getTeamMemberRole,
  normalizeTeamGrants,
  resolveInheritedPermission,
  sanitizeUserName,
  getUserById,
} from '../services/permission.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import type { PermissionMode, SpaceAccessRole, Visibility } from '../types.js';
import { deleteOwnPage, publishPageToSpace } from '../services/page-publish.js';
import { getAssignmentEditLock } from './assignments.js';
import { broadcastCatalogChange, broadcastPageContentChange, broadcastPageMetaChange } from '../websocket-server-new.js';
import { syncRoomAfterExternalWrite } from '../collab/room-bridge.js';
import { getRagIndexQueueStatus } from '../services/rag-index.js';
import { emitRagEvent, getRagOutboxStatus } from '../services/rag-outbox.js';
import { setPublished } from '../services/page-state.js';
import { ensureSpaceQuota } from '../services/space-quota.js';
import { getLatestRevNo, listRevisionSummaries, loadRevisionConfig, loadRevisionText } from '../services/collab/revision-loader.js';
import { enqueueWrite } from '../services/collab/write-queue.js';
import { hasActiveCollabRoom, getRoomPresence } from '../collab/yjs-server.js';
import { appendRevision } from '../services/collab/revision-writer.js';
import { hasStructuredConfig, normalizePageConfig, PAGE_TYPES, parsePageType, type PageType } from '../services/page-types.js';
import {
  normalizeMarkdownContent,
  parseEditorMode,
  resolveCreateEditorMode,
} from '../services/markdown-normalize.js';

import { listTrashedPages, restorePageRecursive } from '../services/page-delete.js';
import { getOutgoingLinks, getBacklinks, reindexPageLinks } from '../services/links/link-index.js';

import { assertManagedPageMutation, runHostPageAccessMutation, assertManagedIndexHistoryReadable } from '../services/course-resources/managed-page-policy.js';

const router = Router();

// 组织隔离：URL 里的 pageId 必须属于当前组织（个人文档跟人走）
router.use(authMiddleware, enforcePageOrganization);

function allowManagedMutation(res: import('express').Response, pageId: string, operation: Parameters<typeof assertManagedPageMutation>[1]): boolean {
  try {assertManagedPageMutation(pageId,operation);return true;}
  catch (error) {res.status(409).json({error:(error as Error).message});return false;}
}

function applyHostAccessChange(res: import('express').Response,actor: {userId:string},pageIds:string[],mutate:()=>void): boolean {
  try {runHostPageAccessMutation(actor,pageIds,mutate);return true;}
  catch (error) {res.status((error as {status?:number}).status??500).json({error:(error as Error).message});return false;}
}
router.get('/trash', authMiddleware, (req, res) => {
  const orgSpaceIds = listOrganizationSpaceIds(req.organizationId ?? DEFAULT_ORG_ID);
  res.json({
    pages: listTrashedPages(req.user!.id).filter((p) => orgSpaceIds.has(p.spaceId)),
  });
});

router.post('/:pageId/restore', authMiddleware, (req, res) => {
  try {
    const result = restorePageRecursive(req.params.pageId, req.user!.id);
    const restoredSpaceIds = new Set<string>();
    for (const id of result.restoredIds) {
      const row = db.prepare('SELECT title, content, space_id FROM pages WHERE id = ?').get(id) as { title: string; content: string; space_id: string };
      restoredSpaceIds.add(row.space_id);
      emitRagEvent('page', id);
    }
    for (const spaceId of restoredSpaceIds) broadcastCatalogChange(spaceId, null);
    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : '恢复失败';
    const status = message === '回收站文档不存在' ? 404 : message === '无权恢复该文档' ? 403 : 409;
    res.status(status).json({ error: message });
  }
});

function allPages() {
  return db.prepare('SELECT * FROM pages').all() as Parameters<typeof mapPage>[0][];
}

function accessiblePages(user: { id: string; role: string }, orgId?: string) {
  // 批量装配：一次加载空间/授权/编辑者映射，避免逐页 N+1（搜索、列表、热门共用）
  const ctx = buildAccessContext(user);
  const orgSpaceIds = listOrganizationSpaceIds(orgId);
  return allPages()
    .map((row) => mapPageForList(row, ctx))
    .filter((p) => {
      const space = ctx.spaceMap.get(p.spaceId);
      if (!space) return false;
      // 先按组织隔离，再判权限：别组织的公开文档也不能出现在搜索结果里
      if (!orgSpaceIds.has(space.id)) return false;
      return canViewPageInContext(p, space, ctx);
    });
}

/**
 * 只取元数据列（不含正文）：搜索/热门只需「权限 + 排序」，正文按需再取，
 * 避免每次请求都把整库正文读进 JS。
 */
function pageMetaRows() {
  return db
    .prepare(
      `SELECT id, space_id, parent_id, title, editor_id, visibility, updated_at, deleted_at, editor_mode, published, collab_mode, allow_all_edit, page_type, page_config
       FROM pages`
    )
    .all() as Parameters<typeof mapPageMetaForList>[0][];
}

/** 与 accessiblePages 相同的权限过滤，但不加载正文（正文由 attachContents 按需补齐） */
function accessiblePageMetas(user: { id: string; role: string }, orgId?: string) {
  const ctx = buildAccessContext(user);
  const orgSpaceIds = listOrganizationSpaceIds(orgId);
  return pageMetaRows()
    .map((row) => mapPageMetaForList(row, ctx))
    .filter((p) => {
      const space = ctx.spaceMap.get(p.spaceId);
      if (!space) return false;
      if (!orgSpaceIds.has(space.id)) return false;
      return canViewPageInContext(p, space, ctx);
    });
}

/** 按 id 批量补齐正文：调用方传入的条数有上限（如搜索结果 50 条），不会触发 SQL 变量上限 */
function attachContents<T extends { id: string; content: string }>(pages: T[]): T[] {
  if (!pages.length) return pages;
  const ids = pages.map((p) => p.id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id, content FROM pages WHERE id IN (${placeholders})`)
    .all(...ids) as { id: string; content: string }[];
  const byId = new Map(rows.map((r) => [r.id, r.content]));
  return pages.map((p) => ({ ...p, content: byId.get(p.id) ?? p.content }));
}

/** LIKE 通配符转义（配合 ESCAPE '\' 使用），避免用户输入 % / _ 变成全表匹配 */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** 关键词粗筛上限：词元过多（异常长输入）时退回「随行加载正文」的完整路径，保证召回 */
const SEARCH_PREFILTER_MAX_TOKENS = 16;

/**
 * 关键词粗筛：只用 SQL 找出「标题或正文可能命中」的文档，避免把整库正文搬进 JS。
 * 条件是 searchScore 命中判定（任一词元命中标题或正文）的超集，故不会漏掉得分为正的文档；
 * 命中行的正文随后用于精确打分，未命中行无需加载。
 */
function loadMatchedContents(tokens: string[]): Map<string, string> {
  const map = new Map<string, string>();
  if (!tokens.length) return map;
  const clauses = tokens.map(() => `(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')`);
  const params = tokens.flatMap((token) => {
    const like = `%${escapeLike(token)}%`;
    return [like, like];
  });
  const rows = db
    .prepare(`SELECT id, content FROM pages WHERE ${clauses.join(' OR ')}`)
    .all(...params) as { id: string; content: string }[];
  for (const row of rows) map.set(row.id, row.content);
  return map;
}

router.get('/', authMiddleware, (req, res) => {
  res.json({ pages: accessiblePages(req.user!, req.organizationId) });
});

/** 当前用户创建的全部可见文档，独立于目录懒加载，供「我的文档」使用。 */
router.get('/mine', authMiddleware, (req, res) => {
  const pages = accessiblePageMetas(req.user!, req.organizationId)
    .filter((page) => page.editorId === req.user!.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json({ pages: attachContents(pages) });
});

router.get('/hot', authMiddleware, (req, res) => {
  // 只给最终展示的 8 篇补正文，避免为排序把整库正文读进内存
  const pages = attachContents(
    accessiblePageMetas(req.user!, req.organizationId)
      .sort((a, b) => b.viewCount - a.viewCount)
      .slice(0, 8)
  );
  res.json({ pages });
});

/** 收集空间及其全部后代子空间 id（搜索按空间筛选时含子空间文档） */
function collectSpaceTreeIds(spaceId: string): string[] {
  // 一次性取全量空间建父子索引后 BFS，避免 O(n²) 反复全表扫描
  const childrenByParent = new Map<string, string[]>();
  for (const space of getSpacesMap().values()) {
    if (!space.parentId) continue;
    const list = childrenByParent.get(space.parentId) ?? [];
    list.push(space.id);
    childrenByParent.set(space.parentId, list);
  }
  const ids = new Set<string>();
  const stack = [spaceId];
  while (stack.length) {
    const id = stack.pop()!;
    if (ids.has(id)) continue;
    ids.add(id);
    for (const child of childrenByParent.get(id) ?? []) stack.push(child);
  }
  return [...ids];
}

/** 解析可选的 ISO 时间参数；无效返回 null */
function parseTimeParam(value: string): number | null {
  const t = value ? Date.parse(value) : NaN;
  return Number.isNaN(t) ? null : t;
}

/** 搜索词元：英文/空格切词；中文整体保留参与子串匹配（与 searchScore 口径一致） */
function searchTokens(rawQuery: string): string[] {
  return rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** 搜索打分：标题优先 + 多词 AND 语义 + 词元兜底 */
function searchScore(title: string, content: string, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return -1;
  const t = title.toLowerCase();
  const c = content.toLowerCase();

  const tokens = searchTokens(q);

  const titleHas = t.includes(q);
  const contentHas = c.includes(q);

  let score = 0;
  if (t === q) score += 1000;
  else if (t.startsWith(q)) score += 500;
  else if (titleHas) score += 300;
  if (contentHas) score += 120;

  // 多词：全部命中标题/正文额外加分（AND 语义）
  if (tokens.length > 1) {
    if (tokens.every((tk) => t.includes(tk))) score += 200;
    else if (tokens.every((tk) => c.includes(tk))) score += 80;
  }

  if (titleHas || contentHas) return score;

  // 兜底：部分词元命中（标题权重高）
  const titleHit = tokens.filter((tk) => t.includes(tk)).length;
  const contentHit = tokens.filter((tk) => c.includes(tk)).length;
  return titleHit || contentHit ? titleHit * 20 + contentHit * 5 : -1;
}

router.get('/search', authMiddleware, (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const spaceId = String(req.query.spaceId ?? '').trim();
  const authorId = String(req.query.authorId ?? '').trim();
  const fromMs = parseTimeParam(String(req.query.from ?? ''));
  const toMs = parseTimeParam(String(req.query.to ?? ''));
  // 文档类型筛选：留空=全部；只接受已知类型，未知值忽略而不是报错（前端下拉可能落后于后端）
  const rawType = String(req.query.pageType ?? '').trim();
  const pageTypeFilter = rawType && PAGE_TYPES.includes(rawType as PageType) ? (rawType as PageType) : '';

  const tokens = q ? searchTokens(q) : [];
  /**
   * 正文加载策略：
   * - 无关键词：只按元数据排序，最后给结果补正文；
   * - 词元不多：SQL 粗筛出「标题或正文可能命中」的行，其余正文不加载；
   * - 词元过多（异常长输入）：退回随行加载正文的完整路径，保证召回不劣化。
   */
  const inlineContent = Boolean(q) && tokens.length > SEARCH_PREFILTER_MAX_TOKENS;
  const contentById = q && !inlineContent ? loadMatchedContents(tokens) : null;

  // 1) 权限过滤 + 空间范围（含子空间）
  let candidates = inlineContent
    ? accessiblePages(req.user!, req.organizationId)
    : accessiblePageMetas(req.user!, req.organizationId);
  if (spaceId) {
    const spaceIds = new Set(collectSpaceTreeIds(spaceId));
    candidates = candidates.filter((p) => spaceIds.has(p.spaceId));
  }

  // 2) 作者候选：仅受「权限 + 空间」影响，与关键词/作者/时间无关，保证下拉稳定
  const authorMap = new Map<string, string>();
  for (const p of candidates) authorMap.set(p.editorId, p.editor);
  const authors = [...authorMap.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'));

  // 3) 作者 / 更新时间 / 文档类型过滤
  if (authorId) candidates = candidates.filter((p) => p.editorId === authorId);
  if (fromMs != null) candidates = candidates.filter((p) => Date.parse(p.updatedAt) >= fromMs);
  if (toMs != null) candidates = candidates.filter((p) => Date.parse(p.updatedAt) <= toMs);
  if (pageTypeFilter) {
    candidates = candidates.filter((p) => (p.pageType ?? 'doc') === pageTypeFilter);
  }

  // 4) 无关键词时按筛选浏览：更新时间倒序，最多 50 篇（正文只取这 50 篇）
  if (!q) {
    const ranked = [...candidates]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title, 'zh'))
      .slice(0, 50);
    res.json({ pages: attachContents(ranked), authors });
    return;
  }

  // 5) 关键词打分：粗筛未命中的行正文为空，其得分必然为 -1 被过滤，结果与全量路径一致
  const pages = candidates
    .map((p) => ({
      p,
      score: searchScore(p.title, contentById ? (contentById.get(p.id) ?? '') : p.content, q),
    }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score || a.p.title.localeCompare(b.p.title, 'zh'))
    .slice(0, 50)
    .map((x) => x.p)
    // 命中文档的正文已在粗筛结果里，直接复用，不再回表
    .map((p) => (contentById ? { ...p, content: contentById.get(p.id) ?? '' } : p));
  res.json({ pages, authors });
});

/**
 * 文档选择器（AI 挂载等）：按关键词在服务端搜索可见文档，只返回轻量元数据。
 * 避免前端为了一个下拉框拉取全站文档目录。
 * query: q、spaceId（可选，限定空间及其子空间）、limit
 */
router.get('/picker', authMiddleware, (req, res) => {
  const userId = req.user!.id;
  const q = String(req.query.q ?? '').trim().toLowerCase();
  const spaceId = typeof req.query.spaceId === 'string' ? req.query.spaceId.trim() : '';
  const limitRaw = Number(req.query.limit ?? 40);
  const limit = Number.isFinite(limitRaw) ? Math.min(80, Math.max(1, Math.floor(limitRaw))) : 40;

  const granted = getGrantedPageIds(userId);
  // 空间表一次性读入并复用：既做子空间递归，也做后续逐行的空间解析（消除逐行查询）
  const spaceCache = getSpacesMap();

  // 限定空间：收集可见后代子空间
  let spaceFilter: Set<string> | null = null;
  if (spaceId) {
    if (!spaceCache.has(spaceId)) {
      res.status(404).json({ error: '空间不存在' });
      return;
    }
    const visibleByParent = new Map<string, string[]>();
    for (const s of spaceCache.values()) {
      if (!canViewSpace(s, userId)) continue;
      const key = s.parentId ?? '';
      const list = visibleByParent.get(key) ?? [];
      list.push(s.id);
      visibleByParent.set(key, list);
    }
    spaceFilter = new Set<string>();
    const stack = [spaceId];
    while (stack.length) {
      const id = stack.pop()!;
      if (spaceFilter.has(id)) continue;
      spaceFilter.add(id);
      for (const child of visibleByParent.get(id) ?? []) stack.push(child);
    }
  }

  // 带上 published：未发布草稿要据此判定仅创建者/协同编辑者可见
  const metaRows = db
    .prepare(
      `SELECT id, space_id, parent_id, title, editor_id, visibility, updated_at, deleted_at, editor_mode, published, collab_mode, allow_all_edit
       FROM pages ORDER BY updated_at DESC`
    )
    .all() as Parameters<typeof mapPageTreeMeta>[0][];
  const allowedByPage = getAllowedUserIdsByPage();
  const teamsByPage = getAllowedPageTeamsByPage();
  const userNames = getUserNameMap();
  const out: {
    id: string;
    spaceId: string;
    title: string;
    updatedAt: string;
    spaceName: string;
  }[] = [];
  const orgSpaceIds = listOrganizationSpaceIds(req.organizationId);

  for (const row of metaRows) {
    if (spaceFilter && !spaceFilter.has(row.space_id)) continue;
    const space = spaceCache.get(row.space_id);
    if (!space) continue;
    if (!orgSpaceIds.has(space.id)) continue;
    if (!canViewPage(mapPageTreeMeta(
        row,
        allowedByPage.get(row.id) ?? [],
        teamsByPage.get(row.id) ?? [],
        userNames
      ), space, userId, granted))
      continue;
    if (q && !row.title.toLowerCase().includes(q)) continue;
    out.push({
      id: row.id,
      spaceId: row.space_id,
      title: row.title,
      updatedAt: row.updated_at,
      spaceName: space.name,
    });
    if (out.length >= limit) break;
  }

  res.json({ pages: out });
});

/**
 * 文档面包屑路径：从根到当前文档的祖先链（轻量元数据），
 * 供阅读页在「不整树加载」的前提下显示层级位置。
 */
router.get('/:pageId/path', authMiddleware, (req, res) => {
  const userId = req.user!.id;
  const granted = getGrantedPageIds(userId);
  // 空间表一次性读入：祖先链上每层的空间解析都直接命中，无需逐行查询
  const spaceCache = getSpacesMap();
  const allowedByPage = getAllowedUserIdsByPage();
  const teamsByPage = getAllowedPageTeamsByPage();
  const userNames = getUserNameMap();

  const chain: { id: string; title: string; spaceId: string }[] = [];
  let cursor: string | null = req.params.pageId;
  let guard = 0;
  let rootSpaceId = '';
  while (cursor && guard++ < 100) {
    const row = db
      .prepare(
        `SELECT id, space_id, parent_id, title, editor_id, visibility, updated_at, deleted_at, editor_mode, published, collab_mode, allow_all_edit
         FROM pages WHERE id = ?`
      )
      .get(cursor) as Parameters<typeof mapPageTreeMeta>[0] | undefined;
    if (!row) break;
    const space = spaceCache.get(row.space_id);
    if (!space) break;
    if (
      !canViewPage(mapPageTreeMeta(
        row,
        allowedByPage.get(row.id) ?? [],
        teamsByPage.get(row.id) ?? [],
        userNames
      ), space, userId, granted)
    ) {
      // 祖先不可见时截断路径，避免泄露标题
      break;
    }
    rootSpaceId = row.space_id;
    chain.unshift({ id: row.id, title: row.title, spaceId: row.space_id });
    cursor = row.parent_id;
  }

  if (!chain.length) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const space = spaceCache.get(rootSpaceId);

  // 空间祖先链（含自身）：面包屑第一段用「根知识库」标识当前 wiki
  const spaceAncestors: ReturnType<typeof mapSpace>[] = [];
  let spaceCursor = space;
  let spaceGuard = 0;
  while (spaceCursor && spaceGuard++ < 50) {
    spaceAncestors.unshift(spaceCursor);
    if (!spaceCursor.parentId) break;
    const parent = spaceCache.get(spaceCursor.parentId);
    if (!parent) break;
    spaceCursor = parent;
  }

  res.json({ space: space ?? null, ancestors: chain, spaceAncestors });
});

router.get('/recent', authMiddleware, (req, res) => {
  const rows = db
    .prepare(
      `SELECT pv.page_id, pv.space_id, pv.viewed_at
       FROM page_views pv
       WHERE pv.user_id = ?
       ORDER BY pv.viewed_at DESC
       LIMIT 20`
    )
    .all(req.user!.id) as { page_id: string; space_id: string; viewed_at: string }[];

  // 批量装配：空间/授权/编辑者映射一次读入（旧实现走 mapPage，每篇要额外发 6 次查询）
  const ctx = buildAccessContext(req.user!);
  const pageIds = [...new Set(rows.map((r) => r.page_id))];
  const byId = new Map<string, Parameters<typeof mapPageForList>[0]>();
  if (pageIds.length) {
    const placeholders = pageIds.map(() => '?').join(',');
    // 「最近阅读」列表只用于展示标题/时间/摘要（摘要取前 ~96 个纯文本字符），
    // 返回整篇正文会让这个接口撑到 200KB 量级，手机端每次进站都要白拉一遍。
    // 这里在 SQL 层就把正文截到 800 字，避免整篇正文先进内存再截断。
    const pageRows = db
      .prepare(
        `SELECT id, space_id, parent_id, title, substr(content, 1, 800) AS content,
                visibility, editor_id, view_count, updated_at, deleted_at, editor_mode, published, collab_mode, allow_all_edit
         FROM pages WHERE id IN (${placeholders})`
      )
      .all(...pageIds) as Parameters<typeof mapPageForList>[0][];
    for (const row of pageRows) byId.set(row.id, row);
  }

  const orgSpaceIds = listOrganizationSpaceIds(req.organizationId);
  const records = rows
    .map((r) => {
      const row = byId.get(r.page_id);
      if (!row) return null;
      const page = mapPageForList(row, ctx);
      const space = ctx.spaceMap.get(page.spaceId);
      if (!space) return null;
      if (!orgSpaceIds.has(space.id)) return null;
      // 与 canViewPage 逻辑一致，只是复用预加载的权限数据
      if (!canViewPageInContext(page, space, ctx)) return null;
      return {
        record: { pageId: r.page_id, spaceId: r.space_id, readAt: r.viewed_at },
        page,
        space,
      };
    })
    .filter(Boolean);
  res.json({ records });
});

/**
 * 批量取文档正文（仅返回当前用户可见的文档），供前端在目录加载后预取正文、加快打开速度。
 * 单次上限 200 篇，避免超大 in 列表；可见成员一次性批量读出，无 N+1。
 */
router.post('/batch-content', authMiddleware, (req, res) => {
  const userId = req.user!.id;
  const raw = Array.isArray((req.body as { ids?: unknown })?.ids) ? (req.body as { ids: unknown[] }).ids : [];
  const unique = [
    ...new Set(raw.filter((x): x is string => typeof x === 'string' && Boolean(x))),
  ].slice(0, 200);
  if (!unique.length) {
    res.json({ pages: [] });
    return;
  }

  const granted = getGrantedPageIds(userId);
  const placeholders = unique.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT id, space_id, title, content, visibility, editor_id, updated_at, published, deleted_at
       FROM pages WHERE id IN (${placeholders})`
    )
    .all(...unique) as {
    id: string;
    space_id: string;
    title: string;
    content: string;
    visibility: Visibility;
    editor_id: string;
    updated_at: string;
    published: number | null;
    deleted_at: string | null;
  }[];

  const allowedByPage = getAllowedUserIdsByPage();
  const teamsByPage = getAllowedPageTeamsByPage();
  const editorIdsByPage = getPageEditorIdsByPage();
  const spaceCache = getSpacesMap();
  const out: { id: string; content: string; updatedAt: string }[] = [];
  const orgSpaceIds = listOrganizationSpaceIds(req.organizationId);

  for (const row of rows) {
    const space = spaceCache.get(row.space_id);
    if (!space) continue;
    if (!orgSpaceIds.has(space.id)) continue;
    const page = {
      id: row.id,
      spaceId: row.space_id,
      parentId: null as string | null,
      title: row.title,
      content: row.content,
      updatedAt: row.updated_at,
      editor: '',
      editorId: row.editor_id,
      visibility: row.visibility,
      allowedUserIds: allowedByPage.get(row.id) ?? [],
      allowedTeams: teamsByPage.get(row.id) ?? [],
      // 协同编辑者必须装载：否则 private 文档的协作者在此接口会被误判不可见
      editorUserIds: editorIdsByPage.get(row.id) ?? [],
      editors: [] as { id: string; name: string }[],
      viewCount: 0,
      // 草稿与删除闸门：缺了这两字段，canViewPageCore 的 published/deleted 检查全部短路——
      // 未发布草稿与回收站文档会经此接口泄漏内容
      published: row.published === null || row.published === undefined ? true : Boolean(row.published),
      deletedAt: row.deleted_at,
    };
    if (canViewPage(page, space, userId, granted)) {
      out.push({ id: row.id, content: row.content, updatedAt: row.updated_at });
    }
  }

  res.json({ pages: out });
});

function historyRollbackUnavailable(page: ReturnType<typeof mapPage>): string | null {
  /*
   * 回档的顾虑是「协同状态把恢复的正文又盖回去」。现在这条链路已经收口：
   * 房间落盘前必须与版本链对账、外部写入（含回档）会把新正文同步进活跃房间，
   * 所以普通文档即使历史上产生过 yjs 快照（yjs_docs 行）也不再被锁死——
   * 之前「存在任意 yjs_docs 行就拒绝回档」把一批文档的回档永久禁掉了。
   * 仍在编辑中的共享在线文档保持拒绝（回档会丢掉在线端未发布的输入）。
   */
  if (page.collabMode === 'collab') {
    return '共享在线文档暂不支持历史回滚，以免协作状态覆盖恢复的正文';
  }
  if (hasActiveCollabRoom(page.id)) {
    return '有人正在协同该文档，请等对方离开编辑页后再回档';
  }
  return null;
}

router.get('/:pageId/history', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const granted = getGrantedPageIds(req.user!.id);
  if (!canViewPage(page, space, req.user!.id, granted, req.user!.role)) {
    res.status(403).json({ error: '无权查看' });
    return;
  }
  const limit = Number(req.query.limit ?? 50);
  const revisions = listRevisionSummaries(page.id, Number.isFinite(limit) ? limit : 50);
  const names = getUserNameMap();
  res.json({
    currentRevNo: getLatestRevNo(page.id),
    currentContent: page.content,
    // 普通文档只有正文；结构化页面同一版本内同时快照了配置，可一起还原
    scope: revisions.some((revision) => revision.hasConfig) ? 'content-and-config' : 'markdown-content',
    rollbackUnavailableReason: historyRollbackUnavailable(page),
    revisions: revisions.map((revision) => ({
      ...revision,
      editor: sanitizeUserName(names.get(revision.editorId)),
    })),
  });
});

/** 读取某个历史版本的完整 Markdown 正文（用于历史预览 / diff / 回滚确认） */
router.get('/:pageId/history/:revNo/content', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const granted = getGrantedPageIds(req.user!.id);
  if (!canViewPage(page, space, req.user!.id, granted, req.user!.role)) {
    res.status(403).json({ error: '无权查看' });
    return;
  }
  try {assertManagedIndexHistoryReadable(page.id);}
  catch (error) {res.status(409).json({error:(error as Error).message});return;}
  const revNo = Number(req.params.revNo);
  if (!Number.isInteger(revNo) || revNo <= 0) {
    res.status(400).json({ error: '无效的版本号' });
    return;
  }
  try {
    const content = loadRevisionText(page.id, revNo);
    res.json({ revNo, content });
  } catch (error) {
    res.status(410).json({ error: error instanceof Error ? error.message : '版本内容已过期' });
  }
});

/** 仅恢复普通文档正文；预期基线校验和追加版本在同一写事务内执行。 */
router.post('/:pageId/rollback', authMiddleware, async (req, res) => {
  const { revNo, expectedRevNo } = req.body ?? {};
  if (!Number.isSafeInteger(revNo) || revNo <= 0 ||
      !Number.isSafeInteger(expectedRevNo) || expectedRevNo <= 0) {
    res.status(400).json({ error: '必须提供有效的目标版本和预期当前版本' });
    return;
  }
  try {
    const result = await enqueueWrite(() => db.transaction(() => {
      const fail = (status: number, message: string): never => {
        throw Object.assign(new Error(message), { status });
      };
      const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
        | Parameters<typeof mapPage>[0] | undefined;
      if (!row || row.deleted_at) return fail(404, '页面不存在');
      const page = mapPage(row);
      const spaceRow = getSpaceRow(page.spaceId);
      if (!spaceRow) return fail(404, '空间不存在');
      if (!canEditPage(page, mapSpace(spaceRow), req.user!.id, req.user!.role)) {
        return fail(403, '无权编辑该页面');
      }
      assertManagedPageMutation(page.id, 'restore');
      const unavailable = historyRollbackUnavailable(page);
      if (unavailable) return fail(409, unavailable);
      const lock = db.prepare('SELECT user_id FROM wiki_edit_lock WHERE page_id = ? AND expire_ts >= ?')
        .get(page.id, Date.now()) as { user_id: string } | undefined;
      if (lock && lock.user_id !== req.user!.id) return fail(409, '其他用户正在编辑，请稍后重试');
      if (getLatestRevNo(page.id) !== expectedRevNo) return fail(409, '页面已有新版本，请刷新历史后重试');
      let content: string;
      try { content = loadRevisionText(page.id, revNo); }
      catch (error) { return fail(410, error instanceof Error ? error.message : '版本内容已过期'); }
      // 结构化页面：目标版本的配置快照与正文一起还原；旧版本没有快照时保持当前配置不动。
      // 只带「字体」这类呈现配置的文档不算结构化，否则回滚会因为找不到快照直接失败。
      const structured = !['doc', 'md'].includes(page.pageType ?? 'doc') || hasStructuredConfig(page.pageConfig);
      const configSnapshot = structured ? loadRevisionConfig(page.id, revNo) : null;
      if (structured && !configSnapshot) {
        return fail(409, '该历史版本未包含结构化配置快照（可能是升级前的旧版本），无法还原页面配置');
      }
      const { newRevNo } = appendRevision(page.id, req.user!.id, content, configSnapshot ?? undefined);
      if (configSnapshot) {
        db.prepare('UPDATE pages SET page_config = ? WHERE id = ?')
          .run(JSON.stringify(configSnapshot), page.id);
      }
      // 版本链已提交：让活跃协同房间就地收敛（回档同样不允许被房间状态盖回去）
      syncRoomAfterExternalWrite(page.id, content, newRevNo, 'rollback');
      const updated = mapPage(db.prepare('SELECT * FROM pages WHERE id = ?').get(page.id) as Parameters<typeof mapPage>[0]);
      return { newRevNo, page: updated };
    }).immediate());
    emitRagEvent('page', result.page.id);
    broadcastCatalogChange(result.page.spaceId, result.page.parentId ?? null);
    // 正文被换成历史版本：打开该文档的阅读页/编辑页重拉正文（meta 广播不含正文）
    broadcastPageContentChange(result.page.id, result.newRevNo, 'rollback');
    res.json({ ok: true, ...result });
  } catch (error) {
    const status = (error as { status?: number }).status ?? 500;
    res.status(status).json({ error: error instanceof Error ? error.message : '回滚失败' });
  }
});

router.get('/:pageId/meta', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const granted = getGrantedPageIds(req.user!.id);
  if (!canViewPage(page, space, req.user!.id, granted, req.user!.role)) {
    res.status(403).json({ error: '无权查看' });
    return;
  }
  res.json({
    page: {
      id: page.id,
      spaceId: page.spaceId,
      title: page.title,
      updatedAt: page.updatedAt,
      visibility: page.visibility,
      allowAllEdit: page.allowAllEdit ?? false,
      collabMode: page.collabMode,
      // 字体实时同步：page_meta_change 后前端拉这份 meta，只取 pageConfig.font
      pageType: page.pageType ?? 'doc',
      pageConfig: page.pageConfig ?? {},
      // 阅读数实时同步：view 计数广播后，打开端通过本接口拿到最新值
      viewCount: page.viewCount,
      // 轻量详情：目录元数据只有创建者、没有协作者，弹窗（编辑人/权限）按需补全
      editorId: page.editorId,
      editor: page.editor,
      editors: page.editors ?? [],
      editorUserIds: page.editorUserIds ?? [],
      allowedUserIds: page.allowedUserIds ?? [],
      allowedTeams: page.allowedTeams ?? [],
    },
  });
});

/* ---------------- 文档收藏 / 置顶（按用户维度，与文档权限解耦） ---------------- */

/** 收藏动作前的统一校验：文档存在且当前用户可见；返回 null 表示不可操作 */
function viewablePageForFavorite(user: { id: string; role: string }, pageId: string) {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) return null;
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) return null;
  const granted = getGrantedPageIds(user.id);
  if (!canViewPage(page, mapSpace(spaceRow), user.id, granted, user.role)) return null;
  return page;
}

/** 我的收藏：置顶优先，其次按收藏时间倒序；权限变化后自动从列表消失 */
router.get('/favorites', authMiddleware, (req, res) => {
  const rows = db
    .prepare(
      `SELECT page_id, space_id, pinned, favorited_at, pinned_at
       FROM page_favorites
       WHERE user_id = ?
       ORDER BY pinned DESC, COALESCE(pinned_at, favorited_at) DESC, favorited_at DESC`
    )
    .all(req.user!.id) as {
    page_id: string;
    space_id: string;
    pinned: number;
    favorited_at: string;
    pinned_at: string | null;
  }[];

  // 与「最近阅读」一致：批量装配权限数据，正文在 SQL 层截断，避免整篇正文进内存
  const ctx = buildAccessContext(req.user!);
  const pageIds = [...new Set(rows.map((r) => r.page_id))];
  const byId = new Map<string, Parameters<typeof mapPageForList>[0]>();
  if (pageIds.length) {
    const placeholders = pageIds.map(() => '?').join(',');
    const pageRows = db
      .prepare(
        `SELECT id, space_id, parent_id, title, substr(content, 1, 800) AS content,
                visibility, editor_id, view_count, updated_at, deleted_at, editor_mode, published, collab_mode, allow_all_edit
         FROM pages WHERE id IN (${placeholders})`
      )
      .all(...pageIds) as Parameters<typeof mapPageForList>[0][];
    for (const row of pageRows) byId.set(row.id, row);
  }

  const orgSpaceIds = listOrganizationSpaceIds(req.organizationId);
  const favorites = rows
    .map((r) => {
      const row = byId.get(r.page_id);
      if (!row) return null;
      const page = mapPageForList(row, ctx);
      const space = ctx.spaceMap.get(page.spaceId);
      if (!space) return null;
      if (!orgSpaceIds.has(space.id)) return null;
      if (!canViewPageInContext(page, space, ctx)) return null;
      return {
        record: {
          pageId: r.page_id,
          spaceId: r.space_id,
          pinned: Boolean(r.pinned),
          favoritedAt: r.favorited_at,
          pinnedAt: r.pinned_at ?? null,
        },
        page,
        space,
      };
    })
    .filter(Boolean);

  res.json({ favorites });
});

/** 收藏文档（已收藏时幂等，可顺带指定是否置顶） */
router.post('/:pageId/favorite', authMiddleware, (req, res) => {
  const page = viewablePageForFavorite(req.user!, req.params.pageId);
  if (!page) {
    res.status(404).json({ error: '文档不存在或无权访问' });
    return;
  }
  const pinned = req.body?.pinned === true;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO page_favorites (user_id, page_id, space_id, pinned, favorited_at, pinned_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, page_id) DO UPDATE SET
       pinned = excluded.pinned,
       pinned_at = CASE WHEN excluded.pinned = 1 THEN excluded.pinned_at ELSE NULL END`
  ).run(req.user!.id, page.id, page.spaceId, pinned ? 1 : 0, now, pinned ? now : null);
  res.json({
    ok: true,
    favorite: {
      pageId: page.id,
      spaceId: page.spaceId,
      pinned,
      favoritedAt: now,
      pinnedAt: pinned ? now : null,
    },
  });
});

/** 置顶 / 取消置顶（仅对已收藏的文档生效） */
router.patch('/:pageId/favorite', authMiddleware, (req, res) => {
  const page = viewablePageForFavorite(req.user!, req.params.pageId);
  if (!page) {
    res.status(404).json({ error: '文档不存在或无权访问' });
    return;
  }
  const pinned = req.body?.pinned === true;
  const pinnedAt = pinned ? new Date().toISOString() : null;
  const info = db
    .prepare(
      `UPDATE page_favorites SET pinned = ?, pinned_at = ?
       WHERE user_id = ? AND page_id = ?`
    )
    .run(pinned ? 1 : 0, pinnedAt, req.user!.id, page.id);
  if (!info.changes) {
    res.status(404).json({ error: '尚未收藏该文档' });
    return;
  }
  res.json({
    ok: true,
    favorite: { pageId: page.id, spaceId: page.spaceId, pinned, pinnedAt },
  });
});

/** 取消收藏（未收藏时同样返回 ok，幂等） */
router.delete('/:pageId/favorite', authMiddleware, (req, res) => {
  db.prepare('DELETE FROM page_favorites WHERE user_id = ? AND page_id = ?').run(
    req.user!.id,
    req.params.pageId
  );
  res.json({ ok: true });
});

router.get('/:pageId', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const granted = getGrantedPageIds(req.user!.id);
  if (!canViewPage(page, space, req.user!.id, granted, req.user!.role)) {
    res.status(403).json({ error: '无权查看', page: { id: page.id, visibility: page.visibility } });
    return;
  }
  res.json({ page, space });
});

/**
 * 出链（FM 规范 v1 §6）：当前文档的全部 [[…]] 及其解析结果。
 * 渲染层用它把 wikilink 预解析为标准链接（sse-ui 不感知文档目录）；
 * 断链也返回（target=null），前端渲染为纯文本。
 */
router.get('/:pageId/links', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const granted = getGrantedPageIds(req.user!.id);
  if (!canViewPage(page, space, req.user!.id, granted, req.user!.role)) {
    res.status(403).json({ error: '无权查看' });
    return;
  }
  res.json({ links: getOutgoingLinks(page.id) });
});

/**
 * 反向链接：谁链接到本文档。源文档按查看者权限过滤（能看目标页 ≠ 能看全部来源页）。
 */
router.get('/:pageId/backlinks', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const granted = getGrantedPageIds(req.user!.id);
  if (!canViewPage(page, space, req.user!.id, granted, req.user!.role)) {
    res.status(403).json({ error: '无权查看' });
    return;
  }
  res.json({ backlinks: getBacklinks(page.id, req.user!.id) });
});

/** 获取文章读者列表（仅 owner / admin 可见） */
router.get('/:pageId/readers', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const userId = req.user!.id;
  const granted = getGrantedPageIds(userId);

  if (!canViewPage(page, space, userId, granted)) {
    res.status(403).json({ error: '无权查看' });
    return;
  }
  // 权限：owner / admin / 平台管理员
  const isOwner = page.editorId === userId;
  const teamRole = getTeamMemberRole(space.teamId, userId);
  const isTeamAdmin = teamRole === 'owner' || teamRole === 'admin';
  const isAdmin = isPlatformAdmin(userId);
  if (!isOwner && !isTeamAdmin && !isAdmin) {
    res.status(403).json({ error: '仅文档所有者或管理员可查看读者列表' });
    return;
  }

  const readers = db
    .prepare(
      `SELECT pv.user_id, pv.viewed_at, u.name, u.avatar_url
       FROM page_views pv
       LEFT JOIN users u ON u.id = pv.user_id
       WHERE pv.page_id = ?
       ORDER BY pv.viewed_at DESC
       LIMIT 50`
    )
    .all(page.id) as { user_id: string; viewed_at: string; name: string | null; avatar_url: string | null }[];

  res.json({
    readers: readers.map((r) => ({
      userId: r.user_id,
      name: sanitizeUserName(r.name),
      avatarUrl: r.avatar_url?.trim() || undefined,
      readAt: r.viewed_at,
    })),
  });
});

router.post('/:pageId/view', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const granted = getGrantedPageIds(req.user!.id);
  if (!canViewPage(page, mapSpace(spaceRow), req.user!.id, granted, req.user!.role)) {
    res.status(403).json({ error: '无权查看' });
    return;
  }
  const now = new Date().toISOString();
  // 阅读数去重：同一用户 24 小时内重复阅读同一篇不再累计，
  // 但 page_views 仍刷新时间，保证「最近阅读」顺序正确。
  const previousView = db
    .prepare('SELECT viewed_at FROM page_views WHERE user_id = ? AND page_id = ?')
    .get(req.user!.id, page.id) as { viewed_at: string } | undefined;
  const shouldCount =
    !previousView || Date.now() - new Date(previousView.viewed_at).getTime() > 24 * 3600 * 1000;
  if (shouldCount) {
    db.prepare('UPDATE pages SET view_count = view_count + 1 WHERE id = ?').run(page.id);
  }
  db.prepare('DELETE FROM page_views WHERE user_id = ? AND page_id = ?').run(req.user!.id, page.id);
  db.prepare(
    'INSERT INTO page_views (user_id, page_id, space_id, viewed_at) VALUES (?, ?, ?, ?)'
  ).run(req.user!.id, page.id, page.spaceId, now);
  // 阅读数实际变化才广播：其他打开该文档的客户端通过 page_meta_change 重拉 meta，保证「次阅读」各端一致
  if (shouldCount) broadcastPageMetaChange(page.id);
  res.json({ ok: true, viewCount: page.viewCount + (shouldCount ? 1 : 0) });
});

router.post('/', authMiddleware, (req, res) => {
  const {
    spaceId,
    title,
    parentId = null,
    // 不给 visibility 默认值：未显式指定时走「继承父文档/所属空间」，
    // 否则继承分支是死代码，裸 API 建出来的文档一律 public（越权泄漏面）
    visibility,
    allowedUserIds,
    allowedTeams,
    editorUserIds = [],
    content = '',
    editorMode,
    collabMode,
    pageType,
    pageConfig,
    allowAllEdit = false,
    published = true,
  } = req.body as {
    spaceId?: string;
    title?: string;
    parentId?: string | null;
    visibility?: Visibility;
    allowedUserIds?: string[];
    allowedTeams?: { teamId: string; role: SpaceAccessRole }[];
    editorUserIds?: string[];
    content?: string;
    editorMode?: string;
    collabMode?: string;
    pageType?: string;
    pageConfig?: unknown;
    allowAllEdit?: boolean;
    published?: boolean;
  };
  if (!spaceId || !title?.trim()) {
    res.status(400).json({ error: '缺少 spaceId 或 title' });
    return;
  }
  const spaceRow = getSpaceRow(spaceId);
  if (!spaceRow || !isSpaceInOrganization(spaceRow.id, req.organizationId)) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const userId = req.user!.id;
  if (!canCreateInSpace(space, userId, req.user!.role)) {
    res.status(403).json({ error: '无权在该空间创建文档' });
    return;
  }
  if (parentId) {
    const parentRow = db.prepare('SELECT * FROM pages WHERE id = ?').get(parentId) as Parameters<typeof mapPage>[0] | undefined;
    if (!parentRow || parentRow.space_id !== spaceId || !canViewPage(mapPage(parentRow), space, userId, getGrantedPageIds(userId))) {
      res.status(400).json({ error: '父文档不存在或无权访问' });
      return;
    }
  }
  /*
   * 权限继承（快照式）+ 新建默认私密，两套语义合并：
   * - 显式传了 visibility：按显式来，标记 custom（模板/导入/创建菜单带权限等旧流程）。
   * - 没传：继承父文档/所属空间（私密/指定成员空间里新建的文档继承限制，
   *   不再莫名其妙变成公开——master 的权限继承）；继承结果是 public 时
   *   回落为 private（对标腾讯文档：新建默认「仅我可见」，进入文档后由用户
   *   在分享/权限弹窗里改——C 的产品决定）。真正继承了限制的标记为 inherit，
   *   移动时跟随目标位置重算；套用默认私密的标记为 custom，移动不再覆盖。
   */
  const inherited = resolveInheritedPermission({ parentPageId: parentId, space });
  const vis: Visibility =
    visibility ?? (inherited.visibility === 'public' ? 'private' : inherited.visibility);
  const permissionMode: PermissionMode =
    visibility === undefined && vis === inherited.visibility ? 'inherit' : 'custom';
  /*
   * 区分「没传」与「传了空数组」：前端建文档不应再固定传 allowedUserIds=[]，
   * 那会把继承来的白名单 / 用户组授权静默清空——组成员自己都看不了
   * （历史反向 bug 的根源）。只有显式传了数组才覆盖继承值。
   */
  const allowed =
    vis === 'public'
      ? []
      : withCreatorAllowed(userId, Array.isArray(allowedUserIds) ? allowedUserIds : inherited.allowedUserIds);
  const teams = normalizeTeamGrants(
    Array.isArray(allowedTeams) ? allowedTeams : inherited.allowedTeams
  );
  const rawContent = typeof content === 'string' ? content : '';
  const normalizedContent = normalizeMarkdownContent(rawContent);
  const mode = resolveCreateEditorMode(editorMode, normalizedContent);
  const type = parsePageType(pageType ?? (mode === 'markdown' ? 'md' : 'doc'));
  const config = normalizePageConfig(type, pageConfig);
  const collab = collabMode === 'normal' ? 'normal' : 'collab';
  // 空间配额：新增文档占用 1 篇 + 正文字节数（含祖先空间配额）
  if (
    !ensureSpaceQuota(res, spaceId, {
      pages: 1,
      bytes: Buffer.byteLength(normalizedContent, 'utf8'),
    })
  ) {
    return;
  }
  const id = `page-${nanoid(8)}`;
  const now = new Date().toISOString().slice(0, 10);
  // 去发布化：新建即落库且默认 published=1（靠权限控制谁能看，对标腾讯文档）。
  // 显式传 published=false 仍可创建未发布草稿（模板/导入等旧流程兼容）。
  db.prepare(`
    INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, editor_mode, published, collab_mode, page_type, page_config, allow_all_edit, permission_mode)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    spaceId,
    parentId,
    title.trim(),
    normalizedContent,
    vis,
    req.user!.id,
    now,
    mode,
    published ? 1 : 0,
    collab,
    type,
    JSON.stringify(config),
    allowAllEdit ? 1 : 0,
    permissionMode
  );
  setAllowedUsers('page', id, allowed);
  setAllowedPageTeams(id, teams);
  recordPageEditors(id, userId, userId, editorUserIds);
  db.prepare('UPDATE spaces SET updated_at = ? WHERE id = ?').run(now, spaceId);
  const page = mapPage(
    db.prepare('SELECT * FROM pages WHERE id = ?').get(id) as Parameters<typeof mapPage>[0]
  );
  if (normalizedContent.trim()) {
    emitRagEvent('page', page.id);
  }
  // 通知其他在线客户端刷新该空间的文档列表/目录树
  broadcastCatalogChange(page.spaceId, page.parentId ?? null);
  res.status(201).json({ page });
});

/**
 * 文档成员面板（人人可见，只要 canViewPage）：
 * 返回所有者 / 可编辑成员 / 可查看成员（含头像）+ 可见性档位。
 * 在线状态（谁在看/谁在编）由实时通道与 GET /presence 提供。
 */
router.get('/:pageId/members', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row || row.deleted_at) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  if (!canViewPage(page, space, req.user!.id, getGrantedPageIds(req.user!.id))) {
    res.status(403).json({ error: '无权查看' });
    return;
  }
  const owner = getUserById(page.editorId);
  const editors = getPageEditorsForDisplay(page.editorId, page.id);
  const viewerIds = page.allowedUserIds.filter((id) => id !== page.editorId);
  const viewers = [...new Set(viewerIds)].map((id) => {
    const u = getUserById(id);
    return { id, name: sanitizeUserName(u?.name ?? id), avatarUrl: u?.avatarUrl };
  });
  const canEdit = canEditPage(page, space, req.user!.id, req.user!.role);
  res.json({
    pageId: page.id,
    visibility: page.visibility,
    allowAllEdit: page.allowAllEdit ?? false,
    canEdit,
    owner: {
      id: page.editorId,
      name: sanitizeUserName(owner?.name ?? page.editor),
      avatarUrl: owner?.avatarUrl,
    },
    editors,
    viewers,
  });
});

/** 在线状态：谁在线看 / 谁在线编辑（来自协同房间 awareness）。 */
router.get('/:pageId/presence', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row || row.deleted_at) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  if (!canViewPage(page, space, req.user!.id, getGrantedPageIds(req.user!.id))) {
    res.status(403).json({ error: '无权查看' });
    return;
  }
  res.json({ users: getRoomPresence(page.id) });
});

/**
 * 显式设置文档可编辑成员（成员管理 UI「完成」时调用）。
 * 与发布路径不同：这里是覆盖式写入，允许移除成员。始终保留创建者与本次操作者。
 */
router.put('/:pageId/members', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  if (!canEditPage(page, space, req.user!.id, req.user!.role)) {
    res.status(403).json({ error: '无权管理该文档成员' });
    return;
  }
  const { editorUserIds } = req.body as { editorUserIds?: unknown };
  if (!Array.isArray(editorUserIds)) {
    res.status(400).json({ error: '缺少 editorUserIds' });
    return;
  }
  const ids = [...new Set([page.editorId, req.user!.id, ...editorUserIds.filter((x): x is string => typeof x === 'string' && Boolean(x))])];
  if (!applyHostAccessChange(res,{userId:req.user!.id},[page.id],()=>{
  setPageEditors(page.id, ids);
  })) return;
  const updated = mapPage(
    db.prepare('SELECT * FROM pages WHERE id = ?').get(page.id) as Parameters<typeof mapPage>[0]
  );
  res.json({ page: updated });
});

/**
 * 仅切换可见性 / 可见成员。
 * 阅读页「分享」下拉用它，避免走 PUT /:pageId 的「保存即发布」语义：
 * 只改授权，不发布未发布草稿、不写修订、不清云草稿、不动标题正文。
 */
router.put('/:pageId/visibility', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row || row.deleted_at) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  if (!canEditPage(page, space, req.user!.id, req.user!.role)) {
    res.status(403).json({ error: '无权修改该文档权限' });
    return;
  }
  const { visibility, allowedUserIds, allowedTeams } = req.body as {
    visibility?: unknown;
    allowedUserIds?: string[];
    allowedTeams?: { teamId: string; role: SpaceAccessRole }[];
  };
  if (visibility !== 'public' && visibility !== 'private' && visibility !== 'restricted') {
    res.status(400).json({ error: '无效的可见性' });
    return;
  }
  // 公开即对空间开放，不再保留成员白名单；私密/指定成员始终保留创建者
  // 允许一次带上白名单：阅读页「分享 → 指定成员」改完可见性就能把人一起加进来
  if (!applyHostAccessChange(res,{userId:req.user!.id},[page.id],()=>{
  if (visibility === 'public') {
    // 不传即不动：缺省 allowAllEdit 时保留原值
    const allowBody = (req.body as { allowAllEdit?: unknown }).allowAllEdit;
    const nextAllowAllEdit =
      allowBody === undefined ? Boolean(page.allowAllEdit) : Boolean(allowBody);
    db.prepare('UPDATE pages SET visibility = ?, allow_all_edit = ? WHERE id = ?').run(
      visibility,
      nextAllowAllEdit ? 1 : 0,
      page.id
    );
    setAllowedUsers('page', page.id, []);
  } else {
    db.prepare('UPDATE pages SET visibility = ?, allow_all_edit = 0 WHERE id = ?').run(
      visibility,
      page.id
    );
    const current = Array.isArray(allowedUserIds)
      ? allowedUserIds
      : getAllowedUserIdsByPage().get(page.id) ?? [];
    setAllowedUsers('page', page.id, withCreatorAllowed(page.editorId, current));
  }
  if (allowedTeams !== undefined) {
    setAllowedPageTeams(page.id, normalizeTeamGrants(allowedTeams));
  }
  // 手动改过可见性就不再是「跟随空间」的文档
  db.prepare("UPDATE pages SET permission_mode = 'custom' WHERE id = ?").run(page.id);
  })) return;
  const updated = mapPage(
    db.prepare('SELECT * FROM pages WHERE id = ?').get(page.id) as Parameters<typeof mapPage>[0]
  );
  broadcastCatalogChange(updated.spaceId, updated.parentId ?? null);
  res.json({ page: updated });
});

/**
 * 手动重建当前文档的 RAG 向量索引（阅读页「更新检索」按钮）。
 * 写路径的异步索引是尽力而为：队列打满 / 进程重启 / 上游限流都可能漏掉，
 * 这里让用户主动把当前文档重新排队索引，不必等每日校准任务。
 * 2026-10-12 起顺带重建链接索引（wikilink 出链，FM 规范 §6）—— 同一按钮语义：
 * 「把这篇文档的派生数据全部刷新」。
 */
router.post('/:pageId/reindex', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  if (!canEditPage(page, space, req.user!.id, req.user!.role)) {
    res.status(403).json({ error: '无权编辑该文档' });
    return;
  }
  const linksIndexed = reindexPageLinks(page.id);
  emitRagEvent('page', page.id);
  res.json({ queued: true, linksIndexed, queue: getRagIndexQueueStatus(), outbox: getRagOutboxStatus() });
});

/**
 * 一次提交文档权限弹窗里的全部设置：可见性 + 可查看成员 + 可编辑成员 + 用户组授权。
 *
 * 原先弹窗点「完成」只调 PUT /members（只写可编辑成员），另外三项要等到
 * 用户下一次「保存 / 发布」才落库——用户以为设好了，刷新一看全没了。
 * 这里让弹窗自己就能把四件事一次写完。
 */
router.put('/:pageId/permissions', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  if (!canEditPage(page, space, req.user!.id, req.user!.role)) {
    res.status(403).json({ error: '无权修改该文档权限' });
    return;
  }
  const { visibility, allowedUserIds, editorUserIds, allowedTeams, allowAllEdit } = req.body as {
    visibility?: Visibility;
    allowedUserIds?: string[];
    editorUserIds?: string[];
    allowedTeams?: { teamId: string; role: SpaceAccessRole }[];
    allowAllEdit?: boolean;
  };
  const vis = visibility ?? page.visibility;
  if (vis !== 'public' && vis !== 'private' && vis !== 'restricted') {
    res.status(400).json({ error: '无效的可见性' });
    return;
  }

  // allowAllEdit 仅对 public 有意义、不传即不动（与 /meta 路由同一套语义）
  const nextAllowAllEdit =
    allowAllEdit === undefined ? Boolean(page.allowAllEdit) : Boolean(allowAllEdit);
  if (!applyHostAccessChange(res,{userId:req.user!.id},[page.id],()=>{
  db.prepare(
    `UPDATE pages SET visibility = ?, permission_mode = ?,
       allow_all_edit = CASE WHEN ? = 'public' THEN ? ELSE 0 END
     WHERE id = ?`
  ).run(vis, 'custom', vis, nextAllowAllEdit ? 1 : 0, page.id);
  setAllowedUsers(
    'page',
    page.id,
    vis === 'public'
      ? []
      : withCreatorAllowed(page.editorId, allowedUserIds ?? page.allowedUserIds)
  );
  if (allowedTeams !== undefined) {
    setAllowedPageTeams(page.id, normalizeTeamGrants(allowedTeams));
  }
  if (editorUserIds !== undefined) {
    recordPageEditors(page.id, page.editorId, req.user!.id, editorUserIds);
  }
  db.prepare('UPDATE spaces SET updated_at = ? WHERE id = ?').run(
    new Date().toISOString().slice(0, 10),
    page.spaceId
  );

  })) return;
  const updated = mapPage(
    db.prepare('SELECT * FROM pages WHERE id = ?').get(page.id) as Parameters<typeof mapPage>[0]
  );
  broadcastCatalogChange(updated.spaceId, updated.parentId ?? null);
  res.json({ page: updated });
});

/**
 * 元数据轻量自动保存（去发布化）：只改标题 / 可见性 / 所有人可编辑 / pageConfig，
 * 不动正文、不写版本、不广播目录刷新（标题变更仍广播，因为目录树要实时显示新标题）。
 * 配合前端防抖，正文走 Yjs 协同房自动落盘，这里管标题等元数据。
 */
router.patch('/:pageId/meta', authMiddleware, (req, res) => {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row || row.deleted_at) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  if (!canEditPage(page, space, req.user!.id, req.user!.role)) {
    res.status(403).json({ error: '无权修改该文档' });
    return;
  }
  const { title, visibility, allowAllEdit, pageConfig } = req.body as {
    title?: unknown;
    visibility?: unknown;
    allowAllEdit?: unknown;
    pageConfig?: Record<string, unknown>;
  };
  if (pageConfig !== undefined && !allowManagedMutation(res,page.id,'content')) return;
  const nextTitle = typeof title === 'string' && title.trim() ? title.trim() : page.title;
  if (nextTitle !== page.title && !allowManagedMutation(res,page.id,'title')) return;
  const vis =
    visibility === 'public' || visibility === 'private' || visibility === 'restricted'
      ? visibility
      : page.visibility;
  // 不传即不动：缺省时保留原值，避免局部更新把「全部人可编辑」清掉
  const nextAllowAllEdit =
    allowAllEdit === undefined ? Boolean(page.allowAllEdit) : Boolean(allowAllEdit);
  if (!applyHostAccessChange(res,{userId:req.user!.id},[page.id],()=>{
  db.prepare(
    `UPDATE pages SET title = ?, visibility = ?,
       allow_all_edit = CASE WHEN ? = 'public' THEN ? ELSE 0 END
     WHERE id = ?`
  ).run(nextTitle, vis, vis, nextAllowAllEdit ? 1 : 0, page.id);
  if (pageConfig !== undefined) {
    const nextConfig = normalizePageConfig(page.pageType ?? 'doc', pageConfig);
    db.prepare('UPDATE pages SET page_config = ? WHERE id = ?').run(
      JSON.stringify(nextConfig),
      page.id
    );
  }
  if (vis === 'public') {
    setAllowedUsers('page', page.id, []);
  } else {
    const current = getAllowedUserIdsByPage().get(page.id) ?? [];
    setAllowedUsers('page', page.id, withCreatorAllowed(page.editorId, current));
  }
  })) return;
  const updated = mapPage(
    db.prepare('SELECT * FROM pages WHERE id = ?').get(page.id) as Parameters<typeof mapPage>[0]
  );
  // 标题/可见性/所有人可编辑变化 → 其他端列表实时刷新（谁能看到这篇是列表级信息）
  if (
    nextTitle !== page.title ||
    vis !== page.visibility ||
    nextAllowAllEdit !== Boolean(page.allowAllEdit)
  ) {
    broadcastCatalogChange(updated.spaceId, updated.parentId ?? null);
  }
  // pageConfig（文档字体等）变化 → 打开该文档的端实时应用
  if (pageConfig !== undefined) {
    broadcastPageMetaChange(page.id);
  }
  res.json({ page: updated });
});

router.put('/:pageId', authMiddleware, async (req, res) => {
  // 作业收集：截止修改时间过后，学生不能再修改自己的作业（指定老师不受限）
  const assignmentLock = getAssignmentEditLock(req.params.pageId, req.user!.id);
  if (assignmentLock.locked) {
    res.status(403).json({ error: assignmentLock.reason });
    return;
  }
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  if (!canEditPage(page, space, req.user!.id, req.user!.role)) {
    res.status(403).json({ error: '无权编辑' });
    return;
  }

  const { title, content, visibility, allowedUserIds, allowedTeams, editorUserIds, editorMode, allowAllEdit } = req.body as {
    title?: string;
    content?: string;
    visibility?: Visibility;
    allowedUserIds?: string[];
    allowedTeams?: { teamId: string; role: SpaceAccessRole }[];
    editorUserIds?: string[];
    editorMode?: string;
    allowAllEdit?: boolean;
  };
  if (!allowManagedMutation(res,page.id,'content')) return;
  if (title != null && title !== page.title && !allowManagedMutation(res,page.id,'title')) return;
  const vis = visibility ?? page.visibility;
  // 不传即不动：改名等局部更新缺省 allowAllEdit 时保留原值，避免清掉「全部人可编辑」
  const nextAllowAllEdit =
    allowAllEdit === undefined ? Boolean(page.allowAllEdit) : Boolean(allowAllEdit);
  const allowed =
    vis === 'public'
      ? []
      : withCreatorAllowed(req.user!.id, allowedUserIds ?? page.allowedUserIds);
  const now = new Date().toISOString().slice(0, 10);
  const nextContent =
    content !== undefined
      ? normalizeMarkdownContent(typeof content === 'string' ? content : '')
      : page.content;
  const mode = parseEditorMode(editorMode) ?? page.editorMode ?? 'rich';
  // 空间配额：只校验「增量字节」，改小正文不受影响（含祖先空间配额）
  const sizeDelta = Math.max(
    0,
    Buffer.byteLength(nextContent, 'utf8') - Buffer.byteLength(page.content, 'utf8')
  );
  if (!ensureSpaceQuota(res, page.spaceId, { bytes: sizeDelta })) return;
  const contentChanged = nextContent !== page.content;
  /*
   * 正文写入 + 版本追加放进写队列，与协同房间的落盘串行化：
   * 否则「PUT 改正文」与「房间按旧正文写版本」可能交错，后者会把这次的改动盖回去。
   */
  await enqueueWrite(() => {
    let savedRevNo: number | undefined;
    const accessChanged = applyHostAccessChange(res,{userId:req.user!.id},[page.id],()=>{
    // PUT 是「正式保存」：无论之前是不是未发布草稿，保存即发布（published=1）
    db.prepare(`
      UPDATE pages SET title = ?, content = ?, visibility = ?, updated_at = ?, editor_mode = ?, published = 1,
        allow_all_edit = CASE WHEN ? = 'public' THEN ? ELSE 0 END
      WHERE id = ?
    `).run(
      title ?? page.title,
      nextContent,
      vis,
      now,
      mode,
      vis,
      nextAllowAllEdit ? 1 : 0,
      page.id
    );
    /*
     * 正文改了必须同步建版本：编辑页打开的是版本链（getLatestPageText 读版本链顶部），
     * 只改 pages.content 会让「文档正文」和「版本链」分叉——用户下次进编辑页看到的还是
     * 版本链里的旧正文，一保存就把这次的改动无声覆盖回去。
     */
    if (contentChanged) {
      savedRevNo = appendRevision(page.id, req.user!.id, nextContent).newRevNo;
    }
  setAllowedUsers('page', page.id, allowed);
  if (allowedTeams !== undefined) setAllowedPageTeams(page.id, normalizeTeamGrants(allowedTeams));
  recordPageEditors(page.id, page.editorId, req.user!.id, editorUserIds);
  db.prepare('DELETE FROM page_drafts WHERE page_id = ? AND user_id = ?').run(
    page.id,
    req.user!.id
  );
  db.prepare('UPDATE spaces SET updated_at = ? WHERE id = ?').run(now, page.spaceId);
    });
    if (accessChanged && savedRevNo !== undefined) {
      syncRoomAfterExternalWrite(page.id, nextContent, savedRevNo, 'put-content');
      broadcastPageContentChange(page.id, savedRevNo, 'put-content');
    }
  });
  if (res.headersSent) return;
  const updated = mapPage(
    db.prepare('SELECT * FROM pages WHERE id = ?').get(page.id) as Parameters<typeof mapPage>[0]
  );
  emitRagEvent('page', updated.id);
  // 正式保存可能改名/改可见性/改所有人可编辑 → 其他端目录实时刷新
  broadcastCatalogChange(updated.spaceId, updated.parentId ?? null);
  res.json({ page: updated });
});

router.delete('/:pageId', authMiddleware, (req, res) => {
  try {
    // 作业收集：截止后学生不能删除自己的作业提交（防止截止前误删、截止后毁证）
    const assignmentLock = getAssignmentEditLock(req.params.pageId, req.user!.id);
    if (assignmentLock.locked) {
      res.status(403).json({ error: assignmentLock.reason });
      return;
    }
    const result = deleteOwnPage(req.params.pageId, req.user!.id);
    res.json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : '删除失败';
    const status = message === '文档不存在' ? 404 : message === '无权删除该文档' ? 403 : 400;
    res.status(status).json({ error: message });
  }
});

/**
 * 移动文档（目录树拖拽）：改父文档 / 跨空间移动。
 * 权限：源空间可编辑 + 目标空间可创建；防环（不能移到自己后代下）。
 */
router.patch('/:pageId/move', authMiddleware, (req, res) => {
  const { targetSpaceId, targetParentPageId } = req.body as {
    targetSpaceId?: string | null;
    targetParentPageId?: string | null;
  };

  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(req.params.pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);

  // 目标父文档校验（同空间内才能挂到文档下）
  let nextParentId: string | null = null;
  if (targetParentPageId) {
    const parentRow = db
      .prepare('SELECT * FROM pages WHERE id = ?')
      .get(targetParentPageId) as Parameters<typeof mapPage>[0] | undefined;
    if (!parentRow) {
      res.status(404).json({ error: '目标父文档不存在' });
      return;
    }
    const parent = mapPage(parentRow);
    const parentSpaceRow = getSpaceRow(parent.spaceId);
    if (!parentSpaceRow || !canViewPage(parent, mapSpace(parentSpaceRow), req.user!.id, getGrantedPageIds(req.user!.id)) || (targetSpaceId && targetSpaceId !== parent.spaceId)) {
      res.status(400).json({ error: '目标父文档不可访问或不属于目标空间' });
      return;
    }
    // 防环：目标不能是自己或自己的后代
    const ancestorIds = new Set<string>();
    let cursor: string | null = parent.id;
    let guard = 0;
    while (cursor && guard++ < 100) {
      if (cursor === page.id) {
        res.status(400).json({ error: '不能移动到自己的子文档下' });
        return;
      }
      ancestorIds.add(cursor);
      const pRow = db.prepare('SELECT parent_id FROM pages WHERE id = ?').get(cursor) as
        | { parent_id: string | null }
        | undefined;
      cursor = pRow?.parent_id ?? null;
    }
    nextParentId = parent.id;
    // 目标父文档所在空间即目标空间
    if (!targetSpaceId) {
      const targetSpaceRow = getSpaceRow(parent.spaceId);
      if (!targetSpaceRow || !canCreateInSpace(mapSpace(targetSpaceRow), req.user!.id)) {
        res.status(403).json({ error: '无权在目标位置创建文档' });
        return;
      }
    }
  }

  // 跨空间移动：需要目标空间可创建
  const nextSpaceId = targetSpaceId?.trim() || page.spaceId;
  if (nextSpaceId !== page.spaceId) {
    const targetSpaceRow = getSpaceRow(nextSpaceId);
    if (!targetSpaceRow || !isSpaceInOrganization(targetSpaceRow.id, req.organizationId)) {
      res.status(404).json({ error: '目标空间不存在' });
      return;
    }
    if (!canCreateInSpace(mapSpace(targetSpaceRow), req.user!.id)) {
      res.status(403).json({ error: '无权在目标空间创建文档' });
      return;
    }
    // 跨空间移动相当于在目标空间新增一篇（含祖先空间配额）
    if (
      !ensureSpaceQuota(res, nextSpaceId, {
        pages: 1,
        bytes: Buffer.byteLength(page.content, 'utf8'),
      })
    ) {
      return;
    }
  }

  // 源空间需要可编辑（移动 = 编辑目录结构）
  const sourceSpaceRow = getSpaceRow(page.spaceId);
  if (!sourceSpaceRow || !canEditPage(page, mapSpace(sourceSpaceRow), req.user!.id, req.user!.role)) {
    res.status(403).json({ error: '无权移动该文档' });
    return;
  }

  if (!allowManagedMutation(res,page.id,'move')) return;
  const now = new Date().toISOString().slice(0, 10);
  if (!applyHostAccessChange(res,{userId:req.user!.id},[page.id],()=>{
  db.prepare('UPDATE pages SET space_id = ?, parent_id = ?, updated_at = ? WHERE id = ?').run(
    nextSpaceId,
    nextParentId,
    now,
    page.id
  );
  /*
   * 权限跟随目标位置：inherit 的文档按「目标父文档 / 目标空间」重算权限，
   * 于是把一篇私密文档拖进公开空间后别人立刻就能看到——
   * 之前只改 space_id，权限字段原封不动，移到公开空间也仍然没人看得见。
   * 用户在权限弹窗里手动改过的（custom）保持不动，不被迁移覆盖。
   */
  if (page.permissionMode === 'inherit') {
    const targetSpaceRow = getSpaceRow(nextSpaceId);
    if (targetSpaceRow) {
      const inherited = resolveInheritedPermission({
        parentPageId: nextParentId,
        space: mapSpace(targetSpaceRow),
      });
      db.prepare('UPDATE pages SET visibility = ? WHERE id = ?').run(inherited.visibility, page.id);
      setAllowedUsers(
        'page',
        page.id,
        inherited.visibility === 'public'
          ? []
          : withCreatorAllowed(page.editorId, inherited.allowedUserIds)
      );
      setAllowedPageTeams(page.id, normalizeTeamGrants(inherited.allowedTeams));
    }
  }
  // 目录结构变了：两边空间的 catalog 缓存都要失效（bump updated_at 让前端刷新）
  db.prepare('UPDATE spaces SET updated_at = ? WHERE id IN (?, ?)').run(now, page.spaceId, nextSpaceId);

  })) return;
  const updated = mapPage(
    db.prepare('SELECT * FROM pages WHERE id = ?').get(page.id) as Parameters<typeof mapPage>[0]
  );
  // 源空间与目标空间都要刷新目录
  broadcastCatalogChange(page.spaceId, null);
  if (nextSpaceId !== page.spaceId) broadcastCatalogChange(nextSpaceId, null);
  res.json({ page: updated });
});

router.post('/:pageId/publish-to-space', authMiddleware, (req, res) => {
  const { targetSpaceId, visibility = 'public', allowedUserIds = [] } = req.body as {
    targetSpaceId?: string;
    visibility?: Visibility;
    allowedUserIds?: string[];
  };
  if (!targetSpaceId?.trim()) {
    res.status(400).json({ error: '缺少 targetSpaceId' });
    return;
  }
  // 只能发布到当前组织的共享空间
  const targetSpaceRow = getSpaceRow(targetSpaceId.trim());
  if (!targetSpaceRow || !isSpaceInOrganization(targetSpaceRow.id, req.organizationId)) {
    res.status(404).json({ error: '目标空间不存在' });
    return;
  }
  try {
    const beforeSpaceId = (
      db.prepare('SELECT space_id FROM pages WHERE id = ?').get(req.params.pageId) as
        | { space_id: string }
        | undefined
    )?.space_id;
    const page = publishPageToSpace(
      req.params.pageId,
      req.user!.id,
      targetSpaceId.trim(),
      visibility,
      allowedUserIds
    );
    // 发布到空间 = 正式发布：未发布草稿同时转为已发布
    setPublished(req.params.pageId, true);
    // 源空间与目标空间的列表都要实时刷新
    broadcastCatalogChange(page.spaceId, page.parentId ?? null);
    if (beforeSpaceId && beforeSpaceId !== page.spaceId) {
      broadcastCatalogChange(beforeSpaceId, null);
    }
    res.json({ page });
  } catch (e) {
    const message = e instanceof Error ? e.message : '发布失败';
    const status = message === '文档不存在' ? 404 : message === '无权发布该文档' ? 403 : 400;
    res.status(status).json({ error: message });
  }
});

export default router;
