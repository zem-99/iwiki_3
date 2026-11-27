import type { Request, Response, NextFunction } from 'express';
import { db } from '../db/init.js';
import { isSpaceInOrganization, isTeamInOrganization } from '../services/organization.js';

/**
 * 组织隔离：URL 里带着资源 id 的接口，一律先确认资源属于「当前进入的组织」。
 *
 * 列表接口已经按组织过滤，这里补的是深链场景：B 组织用户拿到 A 组织的
 * 空间/文档/用户组 id 直接拼 URL 时，不能被认出来（统一 404，不暴露存在性）。
 *
 * 调用约定：必须放在 authMiddleware 之后（依赖 req.organizationId）。
 * 个人空间例外：它属于用户本人，切换组织后仍然可见。
 */

/** /pages 下的静态路径，不是 pageId */
const PAGE_STATIC_SEGMENTS = new Set([
  'trash',
  'mine',
  'hot',
  'search',
  'picker',
  'recent',
  'batch-content',
  'favorites',
]);

/** /teams 下的静态路径，不是 teamId */
const TEAM_STATIC_SEGMENTS = new Set(['discover', 'me', 'invites']);

function firstSegment(req: Request): string {
  const raw = req.path.split('/').filter(Boolean)[0] ?? '';
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function enforceSpaceOrganization(req: Request, res: Response, next: NextFunction) {
  const spaceId = firstSegment(req);
  if (!spaceId) {
    next();
    return;
  }
  if (!isSpaceInOrganization(spaceId, req.organizationId)) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  next();
}

export function enforceTeamOrganization(req: Request, res: Response, next: NextFunction) {
  const segment = firstSegment(req);
  if (!segment || TEAM_STATIC_SEGMENTS.has(segment)) {
    next();
    return;
  }
  if (!isTeamInOrganization(segment, req.organizationId)) {
    res.status(404).json({ error: '用户组不存在' });
    return;
  }
  next();
}

function spaceIdOfPage(pageId: string): { spaceId: string; orgId: string | null; isPersonal: number | null } | undefined {
  return db
    .prepare(
      `SELECT p.space_id AS spaceId, s.org_id AS orgId, s.is_personal AS isPersonal
       FROM pages p JOIN spaces s ON s.id = p.space_id
       WHERE p.id = ?`
    )
    .get(pageId) as { spaceId: string; orgId: string | null; isPersonal: number | null } | undefined;
}

export function enforcePageOrganization(req: Request, res: Response, next: NextFunction) {
  const pageId = firstSegment(req);
  if (!pageId || PAGE_STATIC_SEGMENTS.has(pageId)) {
    next();
    return;
  }
  const row = spaceIdOfPage(pageId);
  // 不存在的文档交给路由自己回 404 / 处理新建
  if (!row) {
    next();
    return;
  }
  if (!isSpaceInOrganization(row.spaceId, req.organizationId)) {
    res.status(404).json({ error: '文档不存在' });
    return;
  }
  next();
}

/** 新建/移动时校验目标空间，body 里的 id 走不了 URL 中间件 */
export function assertSpaceInOrganization(
  spaceId: string | null | undefined,
  orgId: string | undefined,
  res: Response
): boolean {
  if (!spaceId || !spaceId.trim()) return true;
  if (isSpaceInOrganization(spaceId.trim(), orgId)) return true;
  res.status(404).json({ error: '空间不存在' });
  return false;
}