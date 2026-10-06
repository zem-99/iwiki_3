import { assertManagedPagesCanPurge, assertManagedSpacesCanPurge } from './course-resources/managed-page-policy.js';
import { db } from '../db/init.js';
import {
  getSpaceRow,
  mapSpace,
  mapPageTreeMeta,
  canViewPage,
  getAllowedPageTeamsByPage,
  getAllowedUserIdsByPage,
  getUserNameMap,
} from './permission.js';
import { deletePageRagChunks } from './rag-index.js';

/** 递归收集空间及其全部后代子空间 id（含自身，防环） */
export function collectSpaceSubtreeIds(spaceId: string): string[] {
  const ids = [spaceId];
  const rows = db.prepare('SELECT id, parent_id FROM spaces').all() as {
    id: string;
    parent_id: string | null;
  }[];
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) {
      if (row.parent_id && ids.includes(row.parent_id) && !ids.includes(row.id)) {
        ids.push(row.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** 递归收集某空间下全部文档 id（含子空间文档、子文档） */
export function collectSpacePageIds(spaceIds: string[]): string[] {
  if (!spaceIds.length) return [];
  const placeholders = spaceIds.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id FROM pages WHERE space_id IN (${placeholders})`)
    .all(...spaceIds) as { id: string }[];
  return rows.map((r) => r.id);
}

/**
 * 级联删除空间：空间本身 + 全部后代子空间 + 各空间内全部文档。
 * SQLite 外键开启 ON DELETE CASCADE，删除 spaces 行会连带清理 page_allowed_users /
 * page_drafts / page_views / page_rag_chunks 等子表；这里只需先把 pages 行删掉
 * （pages.spaces 外键是 CASCADE，反之 spaces 被删时 pages 不会自动删，必须手动）。
 *
 * RAG 必须在删 pages **之前**清：page_rag_chunks 是 ON DELETE CASCADE，
 * 页面一删，向量表 rag_chunks_vec0 里的行就成了查不到 rowid 的孤儿，永远删不掉。
 */
export function deleteSpaceCascade(spaceId: string): { spaceIds: string[]; pageIds: string[] } {
  const spaceIds = collectSpaceSubtreeIds(spaceId);
  const pageIds = collectSpacePageIds(spaceIds);
  assertManagedPagesCanPurge(pageIds);
  assertManagedSpacesCanPurge(spaceIds);
  const placeholders = spaceIds.map(() => '?').join(',');
  const tx = db.transaction(() => {
    for (const pageId of pageIds) deletePageRagChunks(pageId);
    if (pageIds.length) {
      const ph = pageIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM pages WHERE id IN (${ph})`).run(...pageIds);
    }
    /*
     * 被删的若是「收集空间」，挂在它上面的收集记录一起清掉：
     * 一是不清就违反外键（collection_space_id 指着这个空间），
     * 二是空间都没了，留着空壳收集只会让列表点进去报错。
     */
    db.prepare(`DELETE FROM assignment_collections WHERE collection_space_id IN (${placeholders})`).run(
      ...spaceIds
    );
    db.prepare(`DELETE FROM spaces WHERE id IN (${placeholders})`).run(...spaceIds);
  });
  tx();
  return { spaceIds, pageIds };
}

/** 沿 parent_id 上溯取空间所在树的根空间行 */
export function rootOfSpace(space: { id: string; parentId?: string | null }) {
  let cur = getSpaceRow(space.id);
  let guard = 0;
  while (cur && guard++ < 100) {
    const mapped = mapSpace(cur);
    if (!mapped.parentId) return mapped;
    cur = getSpaceRow(mapped.parentId);
  }
  return cur ? mapSpace(cur) : undefined;
}

/**
 * 可见文档数聚合：对给定空间列表，统计「空间自身 + 全部后代子空间」内
 * 当前用户可见的文档数（递归口径）。侧栏知识库列表/空间卡片直接展示，
 * 避免前端为计数拉取整棵树。
 *
 * 实现：先按 space_id 直属统计可见页，再沿 parent 链把计数累加给全部祖先（含自己）。
 */
export function countVisiblePagesByRoot(
  spaces: { id: string; parentId?: string | null }[],
  userId: string,
  grantedPageIds: string[]
): Map<string, number> {
  const countRows = db
    .prepare(
      `SELECT id, space_id, parent_id, title, editor_id, visibility, updated_at, editor_mode, published, collab_mode, allow_all_edit
       FROM pages WHERE deleted_at IS NULL`
    )
    .all() as Parameters<typeof mapPageTreeMeta>[0][];
  const allowedByPage = getAllowedUserIdsByPage();
  const teamsByPage = getAllowedPageTeamsByPage();
  const userNames = getUserNameMap();
  const spaceById = new Map(spaces.map((s) => [s.id, s] as const));
  const visibleBySpace = new Map<string, number>();
  for (const row of countRows) {
    const space = spaceById.get(row.space_id);
    if (!space) continue;
    if (
      !canViewPage(
        mapPageTreeMeta(
          row,
          allowedByPage.get(row.id) ?? [],
          teamsByPage.get(row.id) ?? [],
          userNames
        ),
        space as Parameters<typeof canViewPage>[1],
        userId,
        grantedPageIds
      )
    )
      continue;
    visibleBySpace.set(row.space_id, (visibleBySpace.get(row.space_id) ?? 0) + 1);
  }
  const parentIdOf = new Map(spaces.map((s) => [s.id, s.parentId ?? null] as const));
  const countBySpace = new Map<string, number>();
  for (const [spaceId, n] of visibleBySpace) {
    let cur: string | null = spaceId;
    let guard = 0;
    while (cur && guard++ < 100) {
      countBySpace.set(cur, (countBySpace.get(cur) ?? 0) + n);
      cur = parentIdOf.get(cur) ?? null;
    }
  }
  return countBySpace;
}

/**
 * 空间移动后使前端目录缓存失效。
 * 前端 loadSpaceCatalog 按层缓存，跨空间移动后旧缓存不再可信；
 * 这里通过 bump spaces.updated_at 让前端 bootstrap 后强制刷新（catalogLoaded 随 bootstrap 重置）。
 */
export function invalidateCatalogAfterMove(spaceId: string) {
  db.prepare('UPDATE spaces SET updated_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    spaceId
  );
}
