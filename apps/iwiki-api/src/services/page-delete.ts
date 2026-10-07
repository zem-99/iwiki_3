import { assertManagedPagesCanPurge, invalidateAffectedCourseIndexes } from './course-resources/managed-page-policy.js';
import { randomUUID } from 'node:crypto';
import { db } from '../db/init.js';
import { discardCollabRoom } from '../collab/yjs-server.js';
import { broadcastCatalogChange } from '../websocket-server-new.js';
import { canDeletePage, canViewPage, getGrantedPageIds, getSpaceRow, mapPage, mapSpace } from './permission.js';

type PageRow = Parameters<typeof mapPage>[0] & { deletion_batch_id?: string | null };
function getRow(id: string): PageRow | undefined {
  return db.prepare('SELECT * FROM pages WHERE id = ?').get(id) as PageRow | undefined;
}

/** 子节点在前、根在后；防止损坏的目录环造成无限递归。 */
export function collectPageSubtreeIds(pageId: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  function walk(id: string) {
    if (seen.has(id)) return;
    seen.add(id);
    const children = db.prepare('SELECT id FROM pages WHERE parent_id = ?').all(id) as { id: string }[];
    for (const child of children) walk(child.id);
    ids.push(id);
  }
  if (getRow(pageId)) walk(pageId);
  return ids;
}

/** 仅供删除空间等显式销毁操作使用，普通文档删除必须走回收站。 */
export function deletePageRecursive(pageId: string) {
  const ids = collectPageSubtreeIds(pageId);
  assertManagedPagesCanPurge(ids);
  const delDraft = db.prepare('DELETE FROM wiki_temp_draft WHERE page_id = ?');
  const delPage = db.prepare('DELETE FROM pages WHERE id = ?');
  db.transaction(() => {
    for (const id of ids) {
      delDraft.run(id);
      delPage.run(id);
    }
  })();
}

/** 只沿本次操作覆盖的连续子树遍历，不穿过先前删除的分支。 */
function collectMatchingSubtree(root: PageRow, matches: (row: PageRow) => boolean): PageRow[] {
  const rows: PageRow[] = [];
  const seen = new Set<string>();
  function walk(row: PageRow) {
    if (seen.has(row.id) || !matches(row)) return;
    seen.add(row.id);
    const children = db.prepare('SELECT * FROM pages WHERE parent_id = ?').all(row.id) as PageRow[];
    for (const child of children) walk(child);
    rows.push(row);
  }
  walk(root);
  return rows;
}

function canManageTrashedRow(row: PageRow, userId: string): boolean {
  const space = getSpaceRow(row.space_id);
  return Boolean(space && canDeletePage({ ...mapPage(row), deletedAt: null }, mapSpace(space), userId));
}

/** 原先已删除的后代保留原批次，恢复时不会被顺带复活。 */
export function trashPageRecursive(pageId: string, userId?: string): string[] {
  const deletedIds = db.transaction(() => {
    const root = getRow(pageId);
    if (!root || root.deleted_at) throw new Error('文档不存在');
    const rows = collectPageSubtreeIds(pageId).map((id) => getRow(id)!).filter((row) => !row.deleted_at);
    if (userId && rows.some((row) => !canManageTrashedRow(row, userId))) {
      throw new Error('无权删除该文档');
    }
    const now = new Date().toISOString();
    const batch = randomUUID();
    const mark = db.prepare('UPDATE pages SET deleted_at = ?, deletion_batch_id = ? WHERE id = ? AND deleted_at IS NULL');
    for (const row of rows) mark.run(now, batch, row.id);
    invalidateAffectedCourseIndexes(rows.map(row=>row.id),userId?{userId}:undefined);
    return rows.map((row) => row.id);
  })();
  for (const id of deletedIds) discardCollabRoom(id);
  for (const spaceId of new Set(deletedIds.map((id) => getRow(id)!.space_id))) {
    broadcastCatalogChange(spaceId, null);
  }
  return deletedIds;
}

export function purgePageRecursive(pageId: string) {
  deletePageRecursive(pageId);
}

function parentCanAcceptRestore(row: PageRow, userId: string): boolean {
  const seen = new Set<string>([row.id]);
  let parentId = row.parent_id;
  while (parentId) {
    if (seen.has(parentId)) return false;
    seen.add(parentId);
    const parent = getRow(parentId);
    if (!parent || parent.deleted_at || parent.space_id !== row.space_id) return false;
    const space = getSpaceRow(parent.space_id);
    if (!space || !canViewPage(mapPage(parent), mapSpace(space), userId, getGrantedPageIds(userId))) return false;
    parentId = parent.parent_id;
  }
  return true;
}

export function listTrashedPages(userId: string) {
  const rows = db.prepare('SELECT * FROM pages WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id').all() as PageRow[];
  return rows.filter((row) => canManageTrashedRow(row, userId)).map((row) => ({
    id: row.id, title: row.title, spaceId: row.space_id,
    spaceName: getSpaceRow(row.space_id)!.name, parentId: row.parent_id,
    deletedAt: row.deleted_at!, canRestore: parentCanAcceptRestore(row, userId),
  }));
}

export function restorePageRecursive(pageId: string, userId: string) {
  const result = db.transaction(() => {
    const root = getRow(pageId);
    if (!root?.deleted_at) throw new Error('回收站文档不存在');
    if (!canManageTrashedRow(root, userId)) throw new Error('无权恢复该文档');
    if (!parentCanAcceptRestore(root, userId)) throw new Error('请先恢复父文档，并确认有权访问原目录');
    // 旧版本软删除没有批次，保守地只恢复当前文档。
    const rows = collectMatchingSubtree(root, (row) =>
      row.id === pageId || Boolean(root.deletion_batch_id && row.deleted_at && row.deletion_batch_id === root.deletion_batch_id)
    );
    if (rows.some((row) => !canManageTrashedRow(row, userId))) throw new Error('无权恢复该文档');
    const restore = db.prepare('UPDATE pages SET deleted_at = NULL, deletion_batch_id = NULL WHERE id = ?');
    for (const row of rows) restore.run(row.id);
    invalidateAffectedCourseIndexes(rows.map(row=>row.id),{userId});
    return { page: mapPage(getRow(pageId)!), restoredIds: rows.map((row) => row.id) };
  })();
  return result;
}

export function getPageAdminInfo(pageId: string) {
  const row = getRow(pageId);
  if (!row || row.deleted_at) return null;
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) return null;
  const childCount = db.prepare('SELECT COUNT(*) as c FROM pages WHERE parent_id = ? AND deleted_at IS NULL').get(pageId) as { c: number };
  return { page, space: mapSpace(spaceRow), childCount: childCount.c };
}

export function deletePageById(pageId: string, userId?: string) {
  const info = getPageAdminInfo(pageId);
  if (!info) throw new Error('文档不存在');
  const deletedIds = trashPageRecursive(pageId, userId);
  return {
    deletedId: pageId, deletedIds, title: info.page.title,
    spaceId: info.page.spaceId, spaceName: info.space.name,
    deletedWithChildren: info.childCount > 0,
  };
}
