import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { consumeCodeWikiProUsage } from './code-wiki-pro-quota.js';
import { runCodeWikiPipeline } from './code-wiki-pipeline.js';
import { cwError, cwLog, cwWarn } from './code-wiki-log.js';

export type CodeWikiJobMode = 'generate' | 'update';
export type CodeWikiJobStatus = 'queued' | 'running' | 'done' | 'failed';

export type CodeWikiJobRow = {
  id: string;
  code_wiki_id: string;
  mode: CodeWikiJobMode;
  status: CodeWikiJobStatus;
  attempts: number;
  locked_at: string | null;
  locked_by: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

const WORKER_ID = `cw-worker-${process.pid}-${nanoid(4)}`;
const MAX_CONCURRENT = 1;
const POLL_MS = 2000;
/** 长时间任务靠心跳续租；超过该时间无心跳视为僵死，可重新认领 */
const STALE_LOCK_MS = 15 * 60 * 1000;
/** LLM 抖动 / 进程重启较常见，写阶段易多次失败，放宽一点 */
const MAX_ATTEMPTS = 16;

let started = false;
let running = 0;
let timer: ReturnType<typeof setInterval> | null = null;

function nowIso() {
  return new Date().toISOString();
}

/** 登记持久化任务（同 wiki 已有 queued/running 则不重复插入） */
export function enqueueCodeWikiJob(codeWikiId: string, mode: CodeWikiJobMode) {
  const existing = db
    .prepare(
      `SELECT id FROM code_wiki_jobs
       WHERE code_wiki_id = ? AND status IN ('queued', 'running')
       LIMIT 1`
    )
    .get(codeWikiId) as { id: string } | undefined;
  if (existing) {
    // 允许把 mode 更新为最新意图（如失败重试）
    db.prepare(
      `UPDATE code_wiki_jobs SET mode = ?, updated_at = ? WHERE id = ? AND status = 'queued'`
    ).run(mode, nowIso(), existing.id);
    cwLog(`enqueue reuse job=${existing.id} wiki=${codeWikiId} mode=${mode}`);
    wakeWorker();
    return existing.id;
  }

  const id = `cwj-${nanoid(10)}`;
  const now = nowIso();
  db.prepare(
    `INSERT INTO code_wiki_jobs (
      id, code_wiki_id, mode, status, attempts, locked_at, locked_by, last_error, created_at, updated_at
    ) VALUES (?, ?, ?, 'queued', 0, NULL, NULL, NULL, ?, ?)`
  ).run(id, codeWikiId, mode, now, now);
  cwLog(`enqueue job=${id} wiki=${codeWikiId} mode=${mode}`);
  wakeWorker();
  return id;
}

/** 启动时：把 running 任务放回 queued，便于断点续跑（不标 failed） */
export function recoverCodeWikiJobsOnStartup() {
  const orphans = purgeOrphanCodeWikiJobs();
  const now = nowIso();

  // 进程被杀时 running 未收尾：退回 queued，并退回 1 次 attempt（中断不应白耗配额）
  const r1 = db
    .prepare(
      `UPDATE code_wiki_jobs SET
        status = 'queued',
        attempts = CASE WHEN attempts > 0 THEN attempts - 1 ELSE 0 END,
        locked_at = NULL,
        locked_by = NULL,
        updated_at = ?,
        last_error = COALESCE(last_error, 'worker restarted; re-queued for resume')
       WHERE status = 'running'`
    )
    .run(now);

  // 卡死修复：wiki 仍在中间态，但 job 已 attempts 耗尽仍停在 queued → 永远认领不到
  const resetExhausted = db
    .prepare(
      `UPDATE code_wiki_jobs
       SET attempts = 0,
           last_error = 'attempts reset on startup for mid-pipeline resume',
           updated_at = ?
       WHERE status = 'queued'
         AND attempts >= ?
         AND code_wiki_id IN (
           SELECT id FROM code_wikis WHERE status NOT IN ('ready', 'failed')
         )`
    )
    .run(now, MAX_ATTEMPTS);

  // failed job + wiki 仍非终态 → 重新入队续跑
  const failedMid = db
    .prepare(
      `SELECT j.id as job_id, j.code_wiki_id, w.root_page_id
       FROM code_wiki_jobs j
       JOIN code_wikis w ON w.id = j.code_wiki_id
       WHERE j.status = 'failed'
         AND w.status NOT IN ('ready', 'failed')
         AND NOT EXISTS (
           SELECT 1 FROM code_wiki_jobs x
           WHERE x.code_wiki_id = j.code_wiki_id AND x.status IN ('queued', 'running')
         )`
    )
    .all() as { job_id: string; code_wiki_id: string; root_page_id: string | null }[];

  let revivedFailed = 0;
  for (const row of failedMid) {
    db.prepare(
      `UPDATE code_wiki_jobs SET
        status = 'queued',
        attempts = 0,
        locked_at = NULL,
        locked_by = NULL,
        last_error = 'revived failed job for mid-pipeline resume',
        updated_at = ?
       WHERE id = ?`
    ).run(now, row.job_id);
    db.prepare(
      `UPDATE code_wikis SET stage_message = ?, error_message = NULL, updated_at = ? WHERE id = ?`
    ).run('服务恢复，排队续跑中', now, row.code_wiki_id);
    revivedFailed += 1;
  }

  // 兼容：尚无 job 行、但 wiki 卡在中间态 → 补一条 queued 任务
  const stuck = db
    .prepare(
      `SELECT id, root_page_id FROM code_wikis
       WHERE status NOT IN ('ready', 'failed', 'pending')`
    )
    .all() as { id: string; root_page_id: string | null }[];

  let patched = 0;
  for (const row of stuck) {
    const hasJob = db
      .prepare(
        `SELECT id FROM code_wiki_jobs
         WHERE code_wiki_id = ? AND status IN ('queued', 'running')`
      )
      .get(row.id);
    if (hasJob) continue;
    const mode: CodeWikiJobMode = row.root_page_id ? 'update' : 'generate';
    enqueueCodeWikiJob(row.id, mode);
    db.prepare(
      `UPDATE code_wikis SET stage_message = ?, error_message = NULL, updated_at = ? WHERE id = ?`
    ).run('服务恢复，排队续跑中', now, row.id);
    patched += 1;
  }

  // pending 且无 job 的也补队列
  const pendings = db
    .prepare(`SELECT id FROM code_wikis WHERE status = 'pending'`)
    .all() as { id: string }[];
  for (const row of pendings) {
    const hasJob = db
      .prepare(
        `SELECT id FROM code_wiki_jobs
         WHERE code_wiki_id = ? AND status IN ('queued', 'running')`
      )
      .get(row.id);
    if (!hasJob) {
      enqueueCodeWikiJob(row.id, 'generate');
      patched += 1;
    }
  }

  return {
    requeuedRunning: r1.changes ?? 0,
    resetExhausted: resetExhausted.changes ?? 0,
    revivedFailed,
    patchedOrphans: patched,
    purgedOrphanJobs: orphans,
  };
}

export function renewCodeWikiJobLock(jobId: string) {
  db.prepare(
    `UPDATE code_wiki_jobs SET locked_at = ?, updated_at = ? WHERE id = ? AND status = 'running'`
  ).run(nowIso(), nowIso(), jobId);
}

function releaseStaleLocks() {
  const cutoff = new Date(Date.now() - STALE_LOCK_MS).toISOString();
  db.prepare(
    `UPDATE code_wiki_jobs SET
      status = 'queued',
      locked_at = NULL,
      locked_by = NULL,
      updated_at = ?,
      last_error = 'stale lock released'
     WHERE status = 'running' AND locked_at IS NOT NULL AND locked_at < ?`
  ).run(nowIso(), cutoff);
}

function claimNextJob(): CodeWikiJobRow | null {
  releaseStaleLocks();
  const blocked = db
    .prepare(
      `SELECT COUNT(*) as n FROM code_wiki_jobs WHERE status = 'queued' AND attempts >= ?`
    )
    .get(MAX_ATTEMPTS) as { n: number };
  if (blocked?.n > 0) {
    cwWarn(`claim skip: ${blocked.n} queued job(s) exhausted attempts (>=${MAX_ATTEMPTS})`);
  }
  const row = db
    .prepare(
      `SELECT * FROM code_wiki_jobs
       WHERE status = 'queued' AND attempts < ?
       ORDER BY created_at ASC
       LIMIT 1`
    )
    .get(MAX_ATTEMPTS) as CodeWikiJobRow | undefined;
  if (!row) return null;

  const now = nowIso();
  const result = db
    .prepare(
      `UPDATE code_wiki_jobs SET
        status = 'running',
        attempts = attempts + 1,
        locked_at = ?,
        locked_by = ?,
        updated_at = ?
       WHERE id = ? AND status = 'queued'`
    )
    .run(now, WORKER_ID, now, row.id);
  if (result.changes !== 1) return null;
  return getJob(row.id);
}

function getJob(id: string): CodeWikiJobRow | null {
  return (db.prepare('SELECT * FROM code_wiki_jobs WHERE id = ?').get(id) as CodeWikiJobRow) ?? null;
}

/** 删除某 Wiki 的全部任务行（queued/running/done/failed） */
export function purgeCodeWikiJobs(codeWikiId: string) {
  const result = db.prepare('DELETE FROM code_wiki_jobs WHERE code_wiki_id = ?').run(codeWikiId);
  return result.changes ?? 0;
}

/** 清理指向已不存在 Wiki 的孤儿任务 */
export function purgeOrphanCodeWikiJobs() {
  const result = db
    .prepare(
      `DELETE FROM code_wiki_jobs
       WHERE code_wiki_id NOT IN (SELECT id FROM code_wikis)`
    )
    .run();
  return result.changes ?? 0;
}

/** 任务行是否仍存在且归属该 wiki（用于删除后禁止续跑） */
export function isCodeWikiJobActive(jobId: string, codeWikiId: string): boolean {
  const row = db
    .prepare(
      `SELECT id FROM code_wiki_jobs
       WHERE id = ? AND code_wiki_id = ? AND status IN ('queued', 'running')`
    )
    .get(jobId, codeWikiId);
  return Boolean(row);
}

function markJobDone(jobId: string) {
  db.prepare(
    `UPDATE code_wiki_jobs SET
      status = 'done',
      locked_at = NULL,
      locked_by = NULL,
      last_error = NULL,
      updated_at = ?
     WHERE id = ?`
  ).run(nowIso(), jobId);
}

function markJobFailed(jobId: string, error: string) {
  const job = getJob(jobId);
  db.prepare(
    `UPDATE code_wiki_jobs SET
      status = 'failed',
      locked_at = NULL,
      locked_by = NULL,
      last_error = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(error.slice(0, 1000), nowIso(), jobId);
  // 避免 wiki 永远停在 writing/analyzing 而 job 已 failed
  if (job) {
    db.prepare(
      `UPDATE code_wikis SET
        status = 'failed',
        stage_message = '失败',
        error_message = ?,
        updated_at = ?
       WHERE id = ? AND status NOT IN ('ready', 'failed')`
    ).run(error.slice(0, 1000), nowIso(), job.code_wiki_id);
  }
}

function markJobRequeue(jobId: string, error: string) {
  const job = getJob(jobId);
  if (!job) return;
  if (job.attempts >= MAX_ATTEMPTS) {
    markJobFailed(jobId, `max attempts exceeded: ${error}`);
    return;
  }
  db.prepare(
    `UPDATE code_wiki_jobs SET
      status = 'queued',
      locked_at = NULL,
      locked_by = NULL,
      last_error = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(error.slice(0, 1000), nowIso(), jobId);
}

async function pumpOnce() {
  if (running >= MAX_CONCURRENT) return;
  const job = claimNextJob();
  if (!job) return;

  running += 1;
  const wikiMeta = db
    .prepare('SELECT repo_name, repo_url, status FROM code_wikis WHERE id = ?')
    .get(job.code_wiki_id) as
    | { repo_name: string; repo_url: string; status: string }
    | undefined;
  const label = wikiMeta?.repo_name || wikiMeta?.repo_url || job.code_wiki_id;
  cwLog(
    `job start id=${job.id} wiki=${job.code_wiki_id} mode=${job.mode} attempt=${job.attempts} repo=${label}`
  );

  // Pro 预留额度：任务真正开跑时记为已消耗（取消排队则早已 refund）
  try {
    consumeCodeWikiProUsage(job.code_wiki_id, job.id);
  } catch {
    /* ignore */
  }
  const heartbeat = setInterval(() => {
    try {
      renewCodeWikiJobLock(job.id);
    } catch {
      /* ignore */
    }
  }, 60_000);
  const t0 = Date.now();

  try {
    await runCodeWikiPipeline(job.code_wiki_id, job.mode, {
      jobId: job.id,
      onHeartbeat: () => renewCodeWikiJobLock(job.id),
    });
    const wiki = db
      .prepare('SELECT status FROM code_wikis WHERE id = ?')
      .get(job.code_wiki_id) as { status: string } | undefined;
    const sec = ((Date.now() - t0) / 1000).toFixed(1);

    // 登记已删：清残留任务，禁止续跑
    if (!wiki) {
      cwWarn(`job abort deleted wiki=${job.code_wiki_id} after ${sec}s`);
      purgeCodeWikiJobs(job.code_wiki_id);
      return;
    }
    // 任务行已随删除清掉：不再 mark / requeue
    if (!getJob(job.id)) {
      cwWarn(`job abort purged job=${job.id} after ${sec}s`);
      return;
    }

    if (wiki.status === 'ready') {
      markJobDone(job.id);
      cwLog(`job done id=${job.id} wiki=${job.code_wiki_id} repo=${label} ${sec}s`);
    } else if (wiki.status === 'failed') {
      markJobFailed(job.id, 'pipeline marked wiki failed');
      cwWarn(`job failed id=${job.id} wiki=${job.code_wiki_id} repo=${label} ${sec}s`);
    } else {
      // 中断：重新排队，从 checkpoint 续跑
      markJobRequeue(job.id, 'pipeline interrupted; will resume from checkpoint');
      cwWarn(
        `job requeue id=${job.id} wiki=${job.code_wiki_id} status=${wiki.status} ${sec}s (resume from checkpoint)`
      );
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    cwError(`job error id=${job.id} wiki=${job.code_wiki_id} ${sec}s:`, msg);
    const wiki = db
      .prepare('SELECT status FROM code_wikis WHERE id = ?')
      .get(job.code_wiki_id) as { status: string } | undefined;
    if (!wiki || !getJob(job.id)) {
      purgeCodeWikiJobs(job.code_wiki_id);
      return;
    }
    if (wiki.status === 'failed') {
      markJobFailed(job.id, msg);
    } else {
      markJobRequeue(job.id, msg);
      cwWarn(`job requeue after error id=${job.id}`);
    }
  } finally {
    clearInterval(heartbeat);
    running -= 1;
    // 立即尝试下一任务
    setImmediate(() => {
      void pumpOnce();
    });
  }
}

function wakeWorker() {
  if (!started) return;
  void pumpOnce();
}

/** 启动持久化队列 worker（进程生命周期内只调一次） */
export function startCodeWikiWorker() {
  if (started) return;
  started = true;
  const recovered = recoverCodeWikiJobsOnStartup();
  cwLog(
    `worker started id=${WORKER_ID} maxConcurrent=${MAX_CONCURRENT} pollMs=${POLL_MS}` +
      ` recovered={running→queued:${recovered.requeuedRunning}, resetExhausted:${recovered.resetExhausted}, revivedFailed:${recovered.revivedFailed}, patched:${recovered.patchedOrphans}, purged:${recovered.purgedOrphanJobs}}`
  );
  timer = setInterval(() => {
    void pumpOnce();
  }, POLL_MS);
  void pumpOnce();
}

export function stopCodeWikiWorker() {
  if (timer) clearInterval(timer);
  timer = null;
  started = false;
}

export type CodeWikiQueueSnapshot = {
  jobStatus: 'queued' | 'running' | null;
  /** 排队位次（1 起）；执行中或无任务为 null */
  position: number | null;
  /** 排在前面的任务数 */
  ahead: number;
  /** 当前仍可取消排队（仅 queued） */
  canCancel: boolean;
};

/** 查询某 Wiki 在全局任务队列中的位置 */
export function getCodeWikiQueueSnapshot(codeWikiId: string): CodeWikiQueueSnapshot {
  const job = db
    .prepare(
      `SELECT id, status, created_at FROM code_wiki_jobs
       WHERE code_wiki_id = ? AND status IN ('queued', 'running')
       ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END, created_at ASC
       LIMIT 1`
    )
    .get(codeWikiId) as { id: string; status: string; created_at: string } | undefined;

  if (!job) {
    return { jobStatus: null, position: null, ahead: 0, canCancel: false };
  }
  if (job.status === 'running') {
    return { jobStatus: 'running', position: null, ahead: 0, canCancel: false };
  }

  const aheadRow = db
    .prepare(
      `SELECT COUNT(*) AS c FROM code_wiki_jobs
       WHERE status = 'queued'
         AND (created_at < ? OR (created_at = ? AND id < ?))`
    )
    .get(job.created_at, job.created_at, job.id) as { c: number };
  const ahead = Number(aheadRow?.c ?? 0);
  return {
    jobStatus: 'queued',
    position: ahead + 1,
    ahead,
    canCancel: true,
  };
}

/**
 * 取消仍处于 queued 的任务。
 * 已 running 则拒绝。返回是否删掉了 queued 行。
 */
export function cancelQueuedJobRow(codeWikiId: string): boolean {
  const result = db
    .prepare(
      `DELETE FROM code_wiki_jobs WHERE code_wiki_id = ? AND status = 'queued'`
    )
    .run(codeWikiId);
  return (result.changes ?? 0) > 0;
}
