import { runHostSpaceAccessMutation } from './course-resources/managed-page-policy.js';
import { db, assertActorlessCourseAccessRepair } from '../db/init.js';
import { getDefaultTeamId } from './default-team.js';
import { getAllowedUserIds, setAllowedUsers } from './permission.js';

export function personalSpaceId(userId: string) {
  return `space-personal-${userId}`;
}

export function ensurePersonalSpace(userId: string, userName: string) {
  getDefaultTeamId();
  const id = personalSpaceId(userId);
  const existing = db.prepare('SELECT id FROM spaces WHERE id = ?').get(id);
  const displayName = userName.trim() || '我的空间';
  const now = new Date().toISOString().slice(0, 10);

  if (existing) {
    runHostSpaceAccessMutation({userId},id,()=>{
    db.prepare('UPDATE spaces SET name = ?, owner_id = ?, is_personal = 1 WHERE id = ?').run(
      displayName,
      userId,
      id
    );
    setAllowedUsers('space', id, [userId]);
    });
    return id;
  }

  db.prepare(
    `INSERT INTO spaces (id, team_id, name, description, visibility, updated_at, owner_id, is_personal, is_root)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)`
  ).run(id, getDefaultTeamId(), displayName, '个人私密文稿', 'private', now, userId);
  setAllowedUsers('space', id, [userId]);
  return id;
}

export function isPersonalSpaceRow(row: { is_personal?: number | null; owner_id?: string | null }) {
  return Boolean(row.is_personal);
}

/** 修复历史数据中个人空间标记与 owner */
export function repairPersonalSpaces(actor?: {userId:string}) {
  const rows = db
    .prepare(
      `SELECT id, owner_id FROM spaces
       WHERE id LIKE 'space-personal-%' OR description = '个人私密文稿' OR is_personal = 1`
    )
    .all() as { id: string; owner_id: string | null }[];

  for (const row of rows) {
    const ownerFromId = row.id.startsWith('space-personal-')
      ? row.id.slice('space-personal-'.length)
      : null;
    const ownerId = row.owner_id ?? ownerFromId;
    if (!ownerId) continue;
    /*
     * 账号已被删除、但个人空间还留着（历史删号残留）时直接跳过。
     * 否则每次进站都会尝试把 owner_id 写回一个不存在的用户，
     * 触发 FOREIGN KEY 约束失败，导致所有人 /bootstrap 500。
     */
    const ownerExists = db
      .prepare('SELECT 1 FROM users WHERE id = ?')
      .get(ownerId) as { 1: number } | undefined;
    if (!ownerExists) continue;
    const currentSpace=db.prepare('SELECT is_personal,owner_id,visibility FROM spaces WHERE id=?').get(row.id) as {is_personal:number;owner_id:string|null;visibility:string};
    const current = getAllowedUserIds('space', row.id);
    if (!actor && (currentSpace.is_personal!==1 || currentSpace.owner_id!==ownerId || currentSpace.visibility!=='private' || !current.includes(ownerId))) {
      const ids=(db.prepare('SELECT id FROM pages WHERE space_id=?').all(row.id) as {id:string}[]).map(page=>page.id);
      assertActorlessCourseAccessRepair(ids);
    }
    runHostSpaceAccessMutation(actor,row.id,()=>{
    db.prepare(
      'UPDATE spaces SET is_personal = 1, owner_id = ?, visibility = ?, description = ? WHERE id = ?'
    ).run(ownerId, 'private', '个人私密文稿', row.id);
    /*
     * 只补齐 owner，不再把白名单清空成 [owner]。
     * 这个修复每次进站都会跑一遍，原先等于定期把 owner 授权出去的人全部清掉；
     * 现在个人空间里的文档也要能分享给别人看，空间白名单必须留住这些人。
     */
    if (!current.includes(ownerId)) setAllowedUsers('space', row.id, [...current, ownerId]);
    });
  }
}
