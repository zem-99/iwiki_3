import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import type { Page, PermissionMode, SpaceAccessRole, Visibility } from '../types.js';
import { broadcastCatalogChange } from '../websocket-server-new.js';
import { normalizeMarkdownContent, resolveCreateEditorMode } from './markdown-normalize.js';
import { normalizePageConfig, parsePageType } from './page-types.js';
import {
  canCreateInSpace,
  canViewPage,
  getGrantedPageIds,
  getSpaceRow,
  mapPage,
  mapSpace,
  normalizeTeamGrants,
  recordPageEditors,
  resolveInheritedPermission,
  setAllowedPageTeams,
  setAllowedUsers,
  withCreatorAllowed,
} from './permission.js';
import { indexPageAsync } from './rag-index.js';
import { assertSpaceQuota } from './space-quota.js';

export interface CreatePageInput {
  actorUserId: string;
  actorUserRole?: string;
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
}

function pageCreateError(message: string, status: number): never {
  throw Object.assign(new Error(message), { status });
}

/**
 * 建页的数据库部分。调用方可把它放进更大的事务（例如导师文档 binding 事务）。
 * 外部广播与异步索引由 finalizeCreatedPage 在事务提交后执行。
 */
export function createPageRecord(input: CreatePageInput): Page {
  const spaceId = input.spaceId?.trim();
  const title = input.title?.trim();
  if (!spaceId || !title) pageCreateError('缺少 spaceId 或 title', 400);

  const spaceRow = getSpaceRow(spaceId);
  if (!spaceRow) pageCreateError('空间不存在', 404);
  const space = mapSpace(spaceRow);
  if (!canCreateInSpace(space, input.actorUserId, input.actorUserRole)) {
    pageCreateError('无权在该空间创建文档', 403);
  }

  const parentId = input.parentId ?? null;
  if (parentId) {
    const parentRow = db.prepare('SELECT * FROM pages WHERE id = ?').get(parentId) as
      | Parameters<typeof mapPage>[0]
      | undefined;
    if (
      !parentRow ||
      parentRow.space_id !== spaceId ||
      !canViewPage(
        mapPage(parentRow),
        space,
        input.actorUserId,
        getGrantedPageIds(input.actorUserId),
      )
    ) {
      pageCreateError('父文档不存在或无权访问', 400);
    }
  }

  const inherited = resolveInheritedPermission({ parentPageId: parentId, space });
  const visibility: Visibility =
    input.visibility ?? (inherited.visibility === 'public' ? 'private' : inherited.visibility);
  const permissionMode: PermissionMode =
    input.visibility === undefined && visibility === inherited.visibility ? 'inherit' : 'custom';
  const allowedUserIds =
    visibility === 'public'
      ? []
      : withCreatorAllowed(
          input.actorUserId,
          Array.isArray(input.allowedUserIds) ? input.allowedUserIds : inherited.allowedUserIds,
        );
  const allowedTeams = normalizeTeamGrants(
    Array.isArray(input.allowedTeams) ? input.allowedTeams : inherited.allowedTeams,
  );

  const rawContent = typeof input.content === 'string' ? input.content : '';
  const content = normalizeMarkdownContent(rawContent);
  const editorMode = resolveCreateEditorMode(input.editorMode, content);
  const pageType = parsePageType(input.pageType ?? (editorMode === 'markdown' ? 'md' : 'doc'));
  const pageConfig = normalizePageConfig(pageType, input.pageConfig);
  const collabMode = input.collabMode === 'normal' ? 'normal' : 'collab';
  const published = input.published ?? true;

  assertSpaceQuota(spaceId, {
    pages: 1,
    bytes: Buffer.byteLength(content, 'utf8'),
  });

  const id = `page-${nanoid(8)}`;
  const now = new Date().toISOString().slice(0, 10);
  db.prepare(
    `INSERT INTO pages (
       id, space_id, parent_id, title, content, visibility, editor_id, view_count,
       updated_at, editor_mode, published, collab_mode, page_type, page_config,
       allow_all_edit, permission_mode
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    spaceId,
    parentId,
    title,
    content,
    visibility,
    input.actorUserId,
    now,
    editorMode,
    published ? 1 : 0,
    collabMode,
    pageType,
    JSON.stringify(pageConfig),
    input.allowAllEdit ? 1 : 0,
    permissionMode,
  );
  setAllowedUsers('page', id, allowedUserIds);
  setAllowedPageTeams(id, allowedTeams);
  recordPageEditors(
    id,
    input.actorUserId,
    input.actorUserId,
    input.editorUserIds ?? [],
  );
  db.prepare('UPDATE spaces SET updated_at = ? WHERE id = ?').run(now, spaceId);

  return mapPage(
    db.prepare('SELECT * FROM pages WHERE id = ?').get(id) as Parameters<typeof mapPage>[0],
  );
}

export function finalizeCreatedPage(page: Page): void {
  if (page.content.trim()) indexPageAsync(page.id, page.title, page.content);
  broadcastCatalogChange(page.spaceId, page.parentId ?? null);
}

/** Existing POST /api/pages and internal adapters share this behavior-preserving entry point. */
export function createPage(input: CreatePageInput): Page {
  const page = db.transaction(() => createPageRecord(input)).immediate();
  finalizeCreatedPage(page);
  return page;
}
