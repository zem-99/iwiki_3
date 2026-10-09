import type Database from 'better-sqlite3';
import { getResearchDocumentConfig } from './config.js';
import { validationError } from './errors.js';

export type ResearchScopedPage = { id: string; space_id: string };

/**
 * Research document bindings are meaningful only when their configured Space is
 * itself a shared, public research Space. Keep this predicate in one place so
 * writes, imports, read projections and showcase links cannot drift apart.
 */
export function findResearchScopedPage(
  pageId: string | null | undefined,
  database: Database.Database,
): ResearchScopedPage | null {
  const scope = getResearchDocumentConfig().professorSpaceId;
  if (!scope || typeof pageId !== 'string' || !pageId) return null;
  return database.prepare(`
    SELECT p.id,p.space_id
      FROM pages p
      JOIN spaces s ON s.id=p.space_id
     WHERE p.id=? AND p.space_id=? AND p.page_type='universal'
       AND p.visibility='public' AND p.deleted_at IS NULL
       AND s.visibility='public' AND s.is_personal=0
  `).get(pageId, scope) as ResearchScopedPage | null ?? null;
}

export function assertResearchScopedPage(
  pageId: string,
  database: Database.Database,
): ResearchScopedPage {
  const page = findResearchScopedPage(pageId, database);
  if (!page) throw validationError('pageId 必须指向科研空间内的公开万能文档');
  return page;
}

export function researchPageHref(
  pageId: string | null | undefined,
  database: Database.Database,
): string | null {
  const page = findResearchScopedPage(pageId, database);
  return page ? `/space/${encodeURIComponent(page.space_id)}/page/${encodeURIComponent(page.id)}` : null;
}
