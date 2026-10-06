import { invalidateAffectedCourseIndexes } from './course-resources/managed-page-policy.js';
import { db } from '../db/init.js';
import { broadcastCatalogChange } from '../websocket-server-new.js';

/**
 * 【全站权限强制重置】（管理员手动触发，破坏性操作）。
 *
 * 按空间类型把全部文档可见性归位，清除历史遗留的权限混乱：
 * - 个人空间的文档 → private（以前设置的别人可见全部重置掉）；
 * - 用户组团队空间的文档 → public（团队内可见：组外被空间闸门拦截，不管原可见性）；
 * - 公开空间的文档 → public；
 * - 页面白名单（page_allowed_users）全部清空后按新可见性重建：
 *   private 文档恢复 [创建者 + 协同编辑者]（协作不因重置断裂）；
 * - 页面级用户组授权（page_allowed_teams）全部清空。
 *
 * 兼容性：作业收集（private + 白名单=学生=创建者）、AI 沉淀文档、
 * 批改者动态放行均不受影响；访问申请记录（access_grants）保留。
 */
export type ResetStats = {
  personal: number;
  team: number;
  publicSpace: number;
  whitelistBefore: number;
  whitelistAfter: number;
  teamGrantsCleared: number;
};

export function resetAllPagePermissions(actor?: {userId:string}): ResetStats {
  const whitelistBefore = (
    db.prepare('SELECT COUNT(*) c FROM page_allowed_users').get() as { c: number }
  ).c;
  const teamGrantsCleared = (
    db.prepare('SELECT COUNT(*) c FROM page_allowed_teams').get() as { c: number }
  ).c;

  const run = db.transaction(() => {
    // 1) 可见性按空间类型归位（仅未删除文档）
    db.prepare(
      `UPDATE pages SET visibility = (
         SELECT CASE WHEN s.is_personal = 1 THEN 'private'
                     ELSE 'public' END
         FROM spaces s WHERE s.id = pages.space_id
       )
       WHERE deleted_at IS NULL`
    ).run();

    // 2) 页面白名单全部清空，private 文档恢复 [创建者 + 协同编辑者]
    db.prepare('DELETE FROM page_allowed_users').run();
    db.prepare(
      `INSERT INTO page_allowed_users (page_id, user_id)
       SELECT p.id, p.editor_id FROM pages p
       WHERE p.deleted_at IS NULL AND p.visibility = 'private'`
    ).run();
    db.prepare(
      `INSERT OR IGNORE INTO page_allowed_users (page_id, user_id)
       SELECT e.page_id, e.user_id FROM page_editors e
       JOIN pages p ON p.id = e.page_id
       WHERE p.deleted_at IS NULL AND p.visibility = 'private'`
    ).run();

    // 3) 页面级组授权全部清空
    db.prepare('DELETE FROM page_allowed_teams').run();
    const ids=(db.prepare('SELECT id FROM pages').all() as {id:string}[]).map(row=>row.id);
    invalidateAffectedCourseIndexes(ids,actor);
  });
  run();

  const dist = db
    .prepare(
      `SELECT
         SUM(CASE WHEN s.is_personal = 1 THEN 1 ELSE 0 END) personal,
         SUM(CASE WHEN s.is_personal != 1 AND s.visibility = 'public' THEN 1 ELSE 0 END) public_space,
         SUM(CASE WHEN s.is_personal != 1 AND s.visibility != 'public' THEN 1 ELSE 0 END) team
       FROM pages p JOIN spaces s ON s.id = p.space_id
       WHERE p.deleted_at IS NULL`
    )
    .get() as { personal: number | null; public_space: number | null; team: number | null };
  const whitelistAfter = (
    db.prepare('SELECT COUNT(*) c FROM page_allowed_users').get() as { c: number }
  ).c;

  // 全部空间广播目录刷新（前端目录/检索缓存失效）
  const spaceIds = db.prepare('SELECT id FROM spaces').all() as { id: string }[];
  for (const { id } of spaceIds) {
    try {
      broadcastCatalogChange(id, null);
    } catch {
      /* 广播失败不影响重置结果 */
    }
  }

  return {
    personal: dist.personal ?? 0,
    team: dist.team ?? 0,
    publicSpace: dist.public_space ?? 0,
    whitelistBefore,
    whitelistAfter,
    teamGrantsCleared,
  };
}
