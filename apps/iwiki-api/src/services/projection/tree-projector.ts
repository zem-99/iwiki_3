/**
 * 文件树投影（FM 规范 §8 / 总体计划 M3）—— DB 真相 → Obsidian 兼容目录树。
 *
 * 目录：IWIKI_DATA_DIR/projections/<space_id>/<父链目录>/<标题>.md
 * 一致性模型（业界对照 reflect-sync / Pomfort）：
 * - 事件驱动为主：页面内容变更（与链接索引同源的 emitRagEvent 信号）→ 单页投影（毫秒级）；
 * - 周期对账兜底：manifest vs pages 表，漏投/漂移自动补投（120s，限量）；
 * - 崩溃窗口自愈：先写文件、后记 manifest——中断只会「文件新 / 清单旧」，
 *   下轮对账按 rev_key 重投即收敛；反序则会「清单新 / 文件旧」更难发现。
 *
 * 权限口径：投影树是服务器内部视图（全量）；**对用户的一切出口（zip 导出）现场
 * 从 DB 序列化并按查看者权限过滤**，投影树永不直接暴露（计划 M3 架构决策）。
 */
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { db } from '../../db/init.js';
import { serializePage, sha256Hex, sanitizeFileName, type FmPageRow } from './fm.js';

/** 投影根目录（独立于 SQLite，规避 WAL 膨胀；计划 ADR） */
export function projectionRoot(): string {
  const root = join(process.env.IWIKI_DATA_DIR ?? join(process.cwd(), 'data'), 'projections');
  mkdirSync(root, { recursive: true });
  return root;
}

type PageRow = FmPageRow & { deleted_at: string | null };

function loadPage(pageId: string): PageRow | undefined {
  return db
    .prepare(
      `SELECT id, space_id, parent_id, title, content, page_type, page_config, visibility,
              updated_at, latest_rev_no, deleted_at, fm_extra
       FROM pages WHERE id = ?`
    )
    .get(pageId) as PageRow | undefined;
}

function spaceNameOf(spaceId: string): string | null {
  const row = db.prepare('SELECT name FROM spaces WHERE id = ?').get(spaceId) as { name: string } | undefined;
  return row?.name ?? null;
}

/** 页面相对路径：父标题链目录化（层级上限防循环） */
function relPathOf(page: PageRow): string {
  const dirs: string[] = [];
  let cur = page.parent_id;
  let guard = 0;
  while (cur && guard++ < 16) {
    const parent = db
      .prepare('SELECT id, parent_id, title FROM pages WHERE id = ? AND deleted_at IS NULL')
      .get(cur) as { id: string; parent_id: string | null; title: string } | undefined;
    if (!parent) break;
    dirs.unshift(sanitizeFileName(parent.title));
    cur = parent.parent_id;
  }
  const base = dirs.length ? dirs.join('/') + '/' : '';
  return `${base}${sanitizeFileName(page.title)}.md`;
}

/** 同目录同名冲突：追加 page-id 短后缀（幂等且无歧义） */
function dedupeRelPath(page: PageRow, rel: string): string {
  const clash = db
    .prepare(`SELECT 1 FROM projection_manifest WHERE rel_path = ? AND page_id != ? LIMIT 1`)
    .get(rel, page.id);
  if (!clash) return rel;
  const dot = rel.lastIndexOf('.');
  const suffix = `.${page.id.slice(-4)}`;
  return dot > 0 ? rel.slice(0, dot) + suffix + rel.slice(dot) : rel + suffix;
}

/** rev_key：最新版本号 + 内容 hash 前缀（变更检测的最小充分量） */
function revKeyOf(page: PageRow, doc: string): string {
  return `${page.latest_rev_no ?? 0}:${sha256Hex(doc).slice(0, 12)}`;
}

/**
 * 单页投影（幂等）：内容未变（rev_key 相同）零 IO；变了则写文件 + 记清单 + 清旧路径。
 * 软删/不存在的页 → 移除投影。
 */
export function projectPage(pageId: string): boolean {
  const page = loadPage(pageId);
  if (!page || page.deleted_at) {
    removePageProjection(pageId);
    return false;
  }
  const spaceName = spaceNameOf(page.space_id);
  if (!spaceName) return false;

  const doc = serializePage(page, spaceName);
  const revKey = revKeyOf(page, doc);
  const existing = db
    .prepare('SELECT rel_path, rev_key FROM projection_manifest WHERE page_id = ?')
    .get(pageId) as { rel_path: string; rev_key: string } | undefined;
  if (existing && existing.rev_key === revKey) return true; // 无变化

  const rel = dedupeRelPath(page, relPathOf(page));
  const abs = join(projectionRoot(), page.space_id, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, doc, 'utf8');

  // 先写文件、后记清单（崩溃窗口自愈，见文件头注释）
  db.prepare(
    `INSERT INTO projection_manifest (space_id, page_id, rel_path, rev_key, content_sha, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(page_id) DO UPDATE SET space_id = excluded.space_id, rel_path = excluded.rel_path,
       rev_key = excluded.rev_key, content_sha = excluded.content_sha, updated_at = excluded.updated_at`
  ).run(page.space_id, pageId, rel, revKey, sha256Hex(doc), new Date().toISOString());

  // 改名/移动：清旧路径文件（清单行已被 upsert 覆盖）
  if (existing && existing.rel_path !== rel) {
    try {
      rmSync(join(projectionRoot(), page.space_id, existing.rel_path));
    } catch {
      /* 旧文件已不在（手工清理等），不算错 */
    }
  }
  return true;
}

/** 移除页投影（软删/硬删路径） */
export function removePageProjection(pageId: string): void {
  const row = db
    .prepare('SELECT space_id, rel_path FROM projection_manifest WHERE page_id = ?')
    .get(pageId) as { space_id: string; rel_path: string } | undefined;
  if (!row) return;
  try {
    rmSync(join(projectionRoot(), row.space_id, row.rel_path));
  } catch {
    /* 同上 */
  }
  db.prepare('DELETE FROM projection_manifest WHERE page_id = ?').run(pageId);
}

/** 全量重建（启动首建 / 管理员触发）：清空清单与目录后逐页投影 */
export function rebuildAllProjections(): number {
  db.prepare('DELETE FROM projection_manifest').run();
  const ids = (db
    .prepare('SELECT id FROM pages WHERE deleted_at IS NULL')
    .all() as { id: string }[]).map((r) => r.id);
  // 逐空间清目录
  const spaceIds = new Set(
    (db.prepare('SELECT DISTINCT space_id FROM pages WHERE deleted_at IS NULL').all() as { space_id: string }[]).map(
      (r) => r.space_id
    )
  );
  for (const sid of spaceIds) {
    try {
      rmSync(join(projectionRoot(), sid), { recursive: true, force: true });
    } catch {
      /* 目录不存在 */
    }
  }
  for (const id of ids) projectPage(id);
  return ids.length;
}

export type ProjectionSweepResult = { projected: number; removed: number };

/**
 * 周期对账（120s，限量 500）：事件漏投 / 漂移自动收敛。
 * - manifest 缺失但页面存在 → 投影；
 * - 页面消失/软删但 manifest 在 → 移除；
 * - rev_key 不一致 → 重投。
 */
export function sweepProjections(): ProjectionSweepResult {
  const result: ProjectionSweepResult = { projected: 0, removed: 0 };
  const limit = 500;

  const missing = db
    .prepare(
      `SELECT p.id FROM pages p
       LEFT JOIN projection_manifest m ON m.page_id = p.id
       WHERE p.deleted_at IS NULL AND m.page_id IS NULL
       LIMIT ?`
    )
    .all(limit) as { id: string }[];
  for (const r of missing) {
    projectPage(r.id);
    result.projected += 1;
  }

  const stale = db
    .prepare(
      `SELECT m.page_id FROM projection_manifest m
       LEFT JOIN pages p ON p.id = m.page_id AND p.deleted_at IS NULL
       WHERE p.id IS NULL
       LIMIT ?`
    )
    .all(limit) as { page_id: string }[];
  for (const r of stale) {
    removePageProjection(r.page_id);
    result.removed += 1;
  }

  // 漂移对账：页面 updated_at 新于清单 updated_at → 重投（projectPage 幂等短路：
  // rev_key 未变则零 IO；rev_key 含内容 hash，SQL 侧算不了，交给序列化后比对）
  const recent = db
    .prepare(
      `SELECT p.id FROM pages p LEFT JOIN projection_manifest m ON m.page_id = p.id
       WHERE p.deleted_at IS NULL AND (m.page_id IS NULL OR m.updated_at < p.updated_at)
       ORDER BY p.updated_at DESC LIMIT ?`
    )
    .all(limit) as { id: string }[];
  for (const r of recent) {
    projectPage(r.id);
    result.projected += 1;
  }
  return result;
}

/* ---------------------------- 启动 ---------------------------- */

let started = false;

/** 进程启动时调用（index.ts）：空清单首建（后台分块）+ 120s 对账 */
export function startTreeProjector() {
  if (started) return;
  started = true;

  const pagesCount = (db.prepare('SELECT COUNT(*) AS c FROM pages WHERE deleted_at IS NULL').get() as { c: number }).c;
  const manifestCount = (db.prepare('SELECT COUNT(*) AS c FROM projection_manifest').get() as { c: number }).c;
  if (pagesCount > 0 && manifestCount === 0) {
    console.log(`[projection] 空清单检出（${pagesCount} 页）→ 后台全量投影`);
    void (async () => {
      const ids = (db
        .prepare('SELECT id FROM pages WHERE deleted_at IS NULL')
        .all() as { id: string }[]).map((r) => r.id);
      const CHUNK = 100;
      for (let i = 0; i < ids.length; i += CHUNK) {
        for (const id of ids.slice(i, i + CHUNK)) {
          try {
            projectPage(id);
          } catch (e) {
            console.warn(`[projection] 投影失败 ${id}:`, e instanceof Error ? e.message : e);
          }
        }
        await new Promise((r) => setImmediate(r));
      }
      console.log(`[projection] 全量投影完成（${ids.length} 页）`);
    })();
  }

  const timer = setInterval(() => {
    try {
      sweepProjections();
    } catch (e) {
      console.warn('[projection] 对账失败（下轮重试）:', e instanceof Error ? e.message : e);
    }
  }, 120_000);
  timer.unref?.();
}
