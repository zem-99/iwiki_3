import { assertManagedPageMutation } from '../services/course-resources/managed-page-policy.js';
import { Router } from 'express';
import { db } from '../db/init.js';
import { authMiddleware } from '../middleware/auth.js';
import { enforcePageOrganization } from '../middleware/org-scope.js';
import {
  canEditPage,
  getSpaceRow,
  mapPage,
  mapSpace,
  normalizeTeamGrants,
  withCreatorAllowed,
} from '../services/permission.js';
import { ensureSpaceQuota } from '../services/space-quota.js';
import type { Visibility, PageType } from '../types.js';
import { normalizePageConfig, parsePageConfig, PAGE_TYPES } from '../services/page-types.js';
import { savePageWithMerge } from '../services/collab/collab-service.js';

const router = Router({ mergeParams: true });

// 草稿挂在文档下：文档必须属于当前组织
router.use(authMiddleware, enforcePageOrganization);

/** 容错解析草稿里的用户组授权 JSON（历史行可能为空/脏） */
function safeParseTeams(raw?: string): { teamId: string; role: 'viewer' | 'editor' }[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? (parsed as { teamId: string; role: 'viewer' | 'editor' }[])
      : [];
  } catch {
    return [];
  }
}

function getPageOr403(pageId: string, userId: string, userRole?: string) {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) return { error: '页面不存在', status: 404 as const };
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) return { error: '空间不存在', status: 404 as const };
  const space = mapSpace(spaceRow);
  if (!canEditPage(page, space, userId, userRole)) {
    return { error: '无权编辑', status: 403 as const };
  }
  return { page, space };
}

router.get('/:pageId/draft', authMiddleware, (req, res) => {
  const check = getPageOr403(req.params.pageId, req.user!.id, req.user!.role);
  if ('error' in check && check.error) {
    res.status(check.status).json({ error: check.error });
    return;
  }
  const draft = db
    .prepare('SELECT * FROM page_drafts WHERE page_id = ? AND user_id = ?')
    .get(req.params.pageId, req.user!.id) as
    | {
        page_id: string;
        user_id: string;
        title: string;
        content: string;
        visibility: Visibility;
        allowed_user_ids: string;
        allowed_teams?: string;
        page_type: PageType;
        page_config: string;
        base_rev_no: number | null;
        updated_at: string;
      }
    | undefined;
  if (!draft) {
    res.json({ draft: null });
    return;
  }
  res.json({
    draft: {
      pageId: draft.page_id,
      userId: draft.user_id,
      title: draft.title,
      content: draft.content,
      visibility: draft.visibility,
      allowedUserIds: JSON.parse(draft.allowed_user_ids) as string[],
      allowedTeams: safeParseTeams(draft.allowed_teams),
      updatedAt: draft.updated_at,
      pageType: draft.page_type,
      pageConfig: parsePageConfig(draft.page_config),
      baseRevNo: draft.base_rev_no ?? undefined,
    },
  });
});

router.put('/:pageId/draft', authMiddleware, (req, res) => {
  const check = getPageOr403(req.params.pageId, req.user!.id, req.user!.role);
  if ('error' in check && check.error) {
    res.status(check.status).json({ error: check.error });
    return;
  }
  const { title, content, visibility, allowedUserIds = [], allowedTeams = [], pageType, pageConfig, baseRevNo } = req.body as {
    title: string;
    content: string;
    visibility: Visibility;
    pageType?: PageType;
    pageConfig?: Record<string, unknown>;
    baseRevNo?: number;
    allowedUserIds?: string[];
    allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
  };
  if ((pageType !== undefined && !PAGE_TYPES.includes(pageType)) ||
      (pageConfig !== undefined && (!pageConfig || typeof pageConfig !== 'object' || Array.isArray(pageConfig))) ||
      (baseRevNo !== undefined && (!Number.isSafeInteger(baseRevNo) || baseRevNo < 1))) {
    res.status(400).json({ error: '无效的页面类型、配置或基线版本' });
    return;
  }
  try {
    assertManagedPageMutation(req.params.pageId,'content');
    if (title !== check.page!.title) assertManagedPageMutation(req.params.pageId,'title');
  } catch (error) {res.status(409).json({error:(error as Error).message});return;}
  const type = pageType ?? check.page!.pageType ?? 'doc';
  const config = pageConfig === undefined ? check.page!.pageConfig ?? {} : normalizePageConfig(type, pageConfig);
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO page_drafts (page_id, user_id, title, content, visibility, allowed_user_ids, allowed_teams, updated_at, page_type, page_config, base_rev_no)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(page_id, user_id) DO UPDATE SET
      title = excluded.title,
      content = excluded.content,
      visibility = excluded.visibility,
      allowed_user_ids = excluded.allowed_user_ids,
      allowed_teams = excluded.allowed_teams,
      updated_at = excluded.updated_at,
      page_type = excluded.page_type,
      page_config = excluded.page_config,
      base_rev_no = excluded.base_rev_no
  `).run(
    req.params.pageId,
    req.user!.id,
    title,
    content,
    visibility,
    JSON.stringify(allowedUserIds),
    JSON.stringify(normalizeTeamGrants(allowedTeams)),
    now,
    type,
    JSON.stringify(config),
    baseRevNo ?? null
  );
  res.json({ ok: true, updatedAt: now });
});

router.post('/:pageId/draft/publish', authMiddleware, async (req, res) => {
  const check = getPageOr403(req.params.pageId, req.user!.id, req.user!.role);
  if ('error' in check && check.error) {
    res.status(check.status).json({ error: check.error });
    return;
  }
  const draft = db
    .prepare('SELECT * FROM page_drafts WHERE page_id = ? AND user_id = ?')
    .get(req.params.pageId, req.user!.id) as
    | {
        title: string;
        content: string;
        visibility: Visibility;
        allowed_user_ids: string;
        allowed_teams?: string;
        page_type: PageType;
        page_config: string;
        base_rev_no: number | null;
      }
    | undefined;

  const body = req.body as {
    title?: string;
    content?: string;
    pageType?: PageType;
    pageConfig?: Record<string, unknown>;
    baseRevNo?: number;
    visibility?: Visibility;
    allowedUserIds?: string[];
    allowedTeams?: { teamId: string; role: 'viewer' | 'editor' }[];
  };

  const title = body.title ?? draft?.title ?? check.page!.title;
  const content = body.content ?? draft?.content ?? check.page!.content;
  const vis = body.visibility ?? draft?.visibility ?? check.page!.visibility;
  const allowed =
    vis === 'public'
      ? []
      : withCreatorAllowed(
          check.page!.editorId,
          body.allowedUserIds ??
            (draft ? (JSON.parse(draft.allowed_user_ids) as string[]) : check.page!.allowedUserIds)
        );
  const teams = normalizeTeamGrants(
    body.allowedTeams ?? safeParseTeams(draft?.allowed_teams)
  );

  const sizeDelta = Math.max(0, Buffer.byteLength(content, 'utf8') - Buffer.byteLength(check.page!.content, 'utf8'));
  if (!ensureSpaceQuota(res, check.page!.spaceId, { bytes: sizeDelta })) return;
  // Publishing drafts uses the same revision/config contract as the editor.
  // Missing historic baselines must not turn an old draft into a current edit.
  try {
    const result = await savePageWithMerge({
      pageId: req.params.pageId,
      userId: req.user!.id,
      userRole: req.user!.role,
      baseRevNo: body.baseRevNo ?? draft?.base_rev_no ?? 0,
      draftContent: content,
      title,
      visibility: vis,
      allowedUserIds: allowed,
      allowedTeams: teams,
      pageType: body.pageType ?? draft?.page_type ?? check.page!.pageType,
      pageConfig: body.pageConfig ?? (draft ? parsePageConfig(draft.page_config) : check.page!.pageConfig),
    });
    if (result.code === 409) {
      res.status(409).json(result);
      return;
    }
    res.json({ page: result.page });
  } catch (e) {
    const err = e as Error & { status?: number };
    res.status(err.status ?? 500).json({ error: err.message });
  }
});

router.delete('/:pageId/draft', authMiddleware, (req, res) => {
  db.prepare('DELETE FROM page_drafts WHERE page_id = ? AND user_id = ?').run(
    req.params.pageId,
    req.user!.id
  );
  res.json({ ok: true });
});

export default router;
