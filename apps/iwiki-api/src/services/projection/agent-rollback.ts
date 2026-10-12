/**
 * 管理员一键回滚（总体计划 M5 治理四件套 / 安全模型终极兜底）。
 *
 * 场景：某用户的 agent（或本人）在时间窗内批量误写公共文档——「AI 把公共区
 * 全删了」从灾难降级为一条命令的事故。数据源：audit_logs（页面写动作 +
 * target_id）+ wiki_revision（窗口前最后版本）。
 *
 * 语义（历史永不销毁）：
 * - 窗口内「新建」的文档 → 软删除（回收站可恢复）；
 * - 窗口内「更新/保存/冲突解决」的文档 → 以窗口前最后版本追加新版本（前滚式
 *   回滚，版本链完整，之后仍可再回滚回来）；
 * - 窗口内「删除」的文档 → 恢复（deleted_at 置空）。
 */
import { db } from '../../db/init.js';
import { appendRevision } from '../collab/revision-writer.js';
import { loadRevisionText, getLatestRevNo } from '../collab/revision-loader.js';
import { emitRagEvent } from '../rag-outbox.js';

const WRITE_ACTIONS = new Set(['新建文档', '更新文档', '保存文档', '解决编辑冲突', '发布草稿', '发布到空间']);
const CREATE_ACTION = '新建文档';
const DELETE_ACTION = '删除文档';

export type RollbackPlanItem = { pageId: string; title: string; action: 'soft-delete' | 'restore' | 'revert' | 'skip'; note: string };
export type RollbackResult = {
  plan: RollbackPlanItem[];
  applied: { pageId: string; action: string; ok: boolean; detail?: string }[];
};

/** 生成回滚计划（dryRun 与执行共用） */
export function planAgentWritesRollback(userId: string, hours: number): RollbackPlanItem[] {
  const since = new Date(Date.now() - hours * 3600_000).toISOString();
  const rows = db
    .prepare(
      `SELECT DISTINCT target_id, action FROM audit_logs
       WHERE user_id = ? AND target_type = 'page' AND created_at >= ?
         AND (action IN ('新建文档','更新文档','保存文档','解决编辑冲突','发布草稿','发布到空间','删除文档'))
       ORDER BY created_at`
    )
    .all(userId, since) as { target_id: string; action: string }[];

  // 每页取窗口内最重的动作（删除 > 新建 > 更新）
  const byPage = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = byPage.get(r.target_id) ?? new Set<string>();
    set.add(r.action);
    byPage.set(r.target_id, set);
  }

  const plan: RollbackPlanItem[] = [];
  for (const [pageId, actions] of byPage) {
    const page = db.prepare('SELECT title, deleted_at FROM pages WHERE id = ?').get(pageId) as
      | { title: string; deleted_at: string | null }
      | undefined;
    if (!page) continue;
    if (actions.has(DELETE_ACTION) && page.deleted_at) {
      plan.push({ pageId, title: page.title, action: 'restore', note: '窗口内被删除 → 恢复' });
    } else if (actions.has(CREATE_ACTION)) {
      if (!page.deleted_at) plan.push({ pageId, title: page.title, action: 'soft-delete', note: '窗口内新建 → 移入回收站' });
    } else {
      const hasWrite = [...actions].some((a) => WRITE_ACTIONS.has(a));
      if (hasWrite && !page.deleted_at) {
        const rev = windowBaseRev(pageId, since);
        plan.push(
          rev
            ? { pageId, title: page.title, action: 'revert', note: `回退到窗口前版本 rev ${rev}` }
            : { pageId, title: page.title, action: 'skip', note: '窗口前无版本（跳过）' }
        );
      }
    }
  }
  return plan;
}

/** 窗口开始前该页的最后一个版本号（回退目标基线） */
function windowBaseRev(pageId: string, since: string): number | null {
  const row = db
    .prepare(
      `SELECT rev_no FROM wiki_revision WHERE page_id = ? AND create_ts < ?
       ORDER BY rev_no DESC LIMIT 1`
    )
    .get(pageId, Math.floor(new Date(since).getTime() / 1000)) as { rev_no: number } | undefined;
  return row?.rev_no ?? null;
}

/** 执行回滚（管理员触发；操作本身进审计日志由路由层负责） */
export function rollbackAgentWrites(userId: string, hours: number, adminUserId: string): RollbackResult {
  const plan = planAgentWritesRollback(userId, hours);
  const applied: RollbackResult['applied'] = [];
  const now = new Date().toISOString();
  for (const item of plan) {
    try {
      if (item.action === 'restore') {
        db.prepare('UPDATE pages SET deleted_at = NULL WHERE id = ?').run(item.pageId);
        emitRagEvent('page', item.pageId);
        applied.push({ pageId: item.pageId, action: 'restore', ok: true });
      } else if (item.action === 'soft-delete') {
        db.prepare('UPDATE pages SET deleted_at = ? WHERE id = ?').run(now, item.pageId);
        emitRagEvent('page', item.pageId);
        applied.push({ pageId: item.pageId, action: 'soft-delete', ok: true });
      } else if (item.action === 'revert') {
        const since = new Date(Date.now() - hours * 3600_000).toISOString();
        const baseRev = windowBaseRev(item.pageId, since);
        if (!baseRev) {
          applied.push({ pageId: item.pageId, action: 'revert', ok: false, detail: '窗口前无版本' });
          continue;
        }
        const text = loadRevisionText(item.pageId, baseRev);
        const { newRevNo } = appendRevision(item.pageId, adminUserId, text);
        db.prepare('UPDATE pages SET content = ?, updated_at = ?, latest_rev_no = ? WHERE id = ?').run(
          text,
          now.slice(0, 10),
          getLatestRevNo(item.pageId),
          item.pageId
        );
        emitRagEvent('page', item.pageId);
        applied.push({ pageId: item.pageId, action: 'revert', ok: true, detail: `rev ${newRevNo}（基线 rev ${baseRev}）` });
      }
    } catch (e) {
      applied.push({ pageId: item.pageId, action: item.action, ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
  }
  return { plan, applied };
}
