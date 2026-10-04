import { nanoid } from 'nanoid';
import { db, assertActorlessCourseAccessRepair } from '../db/init.js';
import {
  getSpaceRow,
  mapSpace,
  setAllowedUsers,
  setAllowedTeams,
  withCreatorAllowed,
} from './permission.js';
import { collectSpacePageIds, collectSpaceSubtreeIds, deleteSpaceCascade } from './space-tree.js';
import { broadcastCatalogChange } from '../websocket-server-new.js';

/**
 * 收集空间：一次「文档收集」对应一个自动创建的空间。
 *
 * 为什么要有它：收集的提交文档以前直接散在发起空间里，发起人自己也说不清
 * 「这份文档到底建在哪儿」。现在发起收集时立刻在同一个用户组下建一个
 * 【收集】<标题> 的子空间，所有提交都落在里面——位置固定、一眼可见，
 * 删除收集时整空间（含全部提交文档与 RAG 索引）一并清理。
 */

export const COLLECTION_SPACE_PREFIX = '【收集】';

/** 空间名规则：收集名加前缀，过长截断 */
export function collectionSpaceName(title: string): string {
  const base = title.trim().replace(/\s+/g, ' ').slice(0, 60) || '未命名收集';
  return `${COLLECTION_SPACE_PREFIX}${base}`;
}

/** 同一用户组内重名就加序号，避免出现两个一模一样的收集空间 */
function uniqueSpaceName(teamId: string, base: string): string {
  const rows = db
    .prepare('SELECT name FROM spaces WHERE team_id = ? AND name LIKE ?')
    .all(teamId, `${base}%`) as { name: string }[];
  const used = new Set(rows.map((r) => r.name));
  if (!used.has(base)) return base;
  for (let i = 2; i < 500; i += 1) {
    const candidate = `${base} (${i})`;
    if (!used.has(candidate)) return candidate;
  }
  return `${base} ${Date.now()}`;
}

export type CreatedCollectionSpace = { spaceId: string; name: string };

/**
 * 建收集空间：作为发起空间的子空间，继承用户组、可见性与白名单，
 * 这样原空间的成员（学生）能进去提交，而别的用户组看不到。
 */
export function createCollectionSpace(opts: {
  title: string;
  sourceSpaceId: string;
  creatorId: string;
}): CreatedCollectionSpace {
  const parentRow = getSpaceRow(opts.sourceSpaceId);
  if (!parentRow) throw new Error('发起空间不存在');
  const parent = mapSpace(parentRow);
  const teamId = parent.teamId;
  const name = uniqueSpaceName(teamId, collectionSpaceName(opts.title));
  const id = `space-${nanoid(8)}`;
  const today = new Date().toISOString().slice(0, 10);
  const visibility = parent.visibility;
  const allowedTeams = (parent.allowedTeams ?? []).filter((t) => t.teamId !== teamId);
  const allowedUsers =
    visibility === 'public' ? parent.allowedUserIds : withCreatorAllowed(opts.creatorId, parent.allowedUserIds);

  db.prepare(
    `INSERT INTO spaces
       (id, team_id, name, description, visibility, updated_at, parent_id, owner_id, is_personal, is_root, member_access)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
  ).run(
    id,
    teamId,
    name,
    `「${opts.title.trim()}」的收集空间：提交的文档都放在这里。`,
    visibility,
    today,
    parent.id,
    opts.creatorId,
    parent.memberAccess ?? 'editor'
  );
  setAllowedUsers('space', id, allowedUsers);
  setAllowedTeams(id, allowedTeams);
  broadcastCatalogChange(id, parent.id);
  return { spaceId: id, name };
}

/** 删除收集空间：空间 + 子空间 + 全部文档，RAG 分块与向量一并清掉 */
export function deleteCollectionSpace(spaceId: string): { pages: number; spaces: number } {
  if (!getSpaceRow(spaceId)) return { pages: 0, spaces: 0 };
  const parentId = mapSpace(getSpaceRow(spaceId)!).parentId ?? null;
  const result = deleteSpaceCascade(spaceId);
  broadcastCatalogChange(spaceId, parentId);
  return { pages: result.pageIds.length, spaces: result.spaceIds.length };
}

/**
 * 一次性回填：给历史收集补建收集空间，并把已有提交文档搬进去。
 *
 * 幂等——只处理 collection_space_id 为空的收集；空间已存在（人工删过）则跳过。
 * 在启动时执行，保证界面里每个收集都有明确的「文档落在哪个空间」。
 */
export function backfillCollectionSpaces(): number {
  const hasColumn = (db.prepare('PRAGMA table_info(assignment_collections)').all() as { name: string }[]).some(
    (c) => c.name === 'collection_space_id'
  );
  if (!hasColumn) return 0;
  const rows = db
    .prepare('SELECT id, space_id, title, created_by FROM assignment_collections WHERE collection_space_id IS NULL')
    .all() as { id: string; space_id: string; title: string; created_by: string }[];
  let migrated = 0;
  for (const row of rows) {
    const source = getSpaceRow(row.space_id);
    if (!source) continue;
    try {
      const pages = db.prepare(`SELECT p.id AS page_id FROM assignment_submissions s
        JOIN pages p ON p.id=s.page_id WHERE s.collection_id = ?`).all(row.id) as {page_id:string}[];
      // The stored creator owns the collection, but is not an actor of this startup repair.
      assertActorlessCourseAccessRepair(pages.map(p=>p.page_id));
      const { spaceId } = createCollectionSpace({
        title: row.title,
        sourceSpaceId: row.space_id,
        creatorId: row.created_by,
      });

      const move = db.prepare('UPDATE pages SET space_id = ? WHERE id = ?');
      const tx = db.transaction(() => {
        db.prepare('UPDATE assignment_collections SET collection_space_id = ? WHERE id = ?').run(spaceId, row.id);
        for (const p of pages) move.run(spaceId, p.page_id);
      });
      tx();
      migrated += 1;
    } catch (error) {
      console.error('[collection-space] 回填收集空间失败:', row.id, error);
    }
  }
  return migrated;
}

/** 收集空间里的文档数（列表页展示用） */
export function countCollectionSpacePages(spaceId: string): number {
  if (!spaceId) return 0;
  const spaceIds = collectSpaceSubtreeIds(spaceId);
  return collectSpacePageIds(spaceIds).length;
}
