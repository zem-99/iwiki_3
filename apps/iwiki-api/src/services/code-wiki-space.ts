import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { getDefaultTeamId } from './default-team.js';
import { getSpaceRow } from './permission.js';

/** 全局共享「代码仓库 Wiki」空间（固定 id，启动时 ensure） */
export const CODE_WIKI_SPACE_ID = 'space-code-wiki';

const CODE_WIKI_SUB_SPACE_DESC = '由 CodeWiki 从 Git 仓库自动生成的代码文档；全员可查看，生成者可编辑';

export function ensureCodeWikiSpace() {
  getDefaultTeamId();
  const existing = db.prepare('SELECT id FROM spaces WHERE id = ?').get(CODE_WIKI_SPACE_ID);
  const now = new Date().toISOString().slice(0, 10);
  if (existing) {
    db.prepare(
      `UPDATE spaces SET name = ?, description = ?, visibility = ?, is_personal = 0, owner_id = NULL
       WHERE id = ?`
    ).run(
      '代码仓库 Wiki',
      '由用户从 Git 仓库自动生成的代码文档；全员可查看，生成者可编辑',
      'public',
      CODE_WIKI_SPACE_ID
    );
    return CODE_WIKI_SPACE_ID;
  }
  db.prepare(
    `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal)
     VALUES (?, ?, ?, ?, ?, ?, NULL, 0)`
  ).run(
    CODE_WIKI_SPACE_ID,
    getDefaultTeamId(),
    '代码仓库 Wiki',
    '由用户从 Git 仓库自动生成的代码文档；全员可查看，生成者可编辑',
    'public',
    now
  );
  return CODE_WIKI_SPACE_ID;
}

function createCodeWikiSubSpace(name: string): string {
  const id = `space-cw-${nanoid(8)}`;
  const now = new Date().toISOString().slice(0, 10);
  db.prepare(
    `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal, parent_id)
     VALUES (?, ?, ?, ?, 'public', ?, NULL, 0, ?)`
  ).run(id, getDefaultTeamId(), name, CODE_WIKI_SUB_SPACE_DESC, now, CODE_WIKI_SPACE_ID);
  return id;
}

/**
 * 每个代码仓库在「代码仓库 Wiki」下对应一个子空间（而非根文档）。
 * - existingId 已存在且空间仍在 → 复用并刷新名称（更新仓库时标题可能变化）
 * - 否则新建子空间
 */
export function ensureCodeWikiSubSpace(
  existingId: string | null | undefined,
  name: string
): string {
  const n = name?.trim() || 'CodeWiki';
  if (existingId && getSpaceRow(existingId)) {
    db.prepare('UPDATE spaces SET name = ?, description = ?, updated_at = ? WHERE id = ?').run(
      n,
      CODE_WIKI_SUB_SPACE_DESC,
      new Date().toISOString().slice(0, 10),
      existingId
    );
    return existingId;
  }
  return createCodeWikiSubSpace(n);
}
