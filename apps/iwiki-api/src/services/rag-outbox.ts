/**
 * RAG 事件引擎（rag_outbox）—— 写路径与索引彻底解耦（2026-10-12 设计 D5）。
 *
 * 触发流：业务事务后 emitRagEvent()（同实体 desired_v 单调递增，旧事件自然作废）
 * 消费流：双通道
 *   - 页面通道：串行、即时（读库时取最新状态，天然 supersede；索引并发=1 由顺序消费保证）
 *   - 文件通道：同一时刻只跑一个文件管线（OCR 分钟级长任务），不阻塞页面索引
 * 文件管线状态机（rag_files.ocr_state）：
 *   pending → running（逐页提交 OCR，断点续传：已有同 sha 页文本直接跳过）→ done → indexFilePage
 *   submit_failed/503 → 指数退避回 pending；attempts 达上限 → failed（每日校准可重置重试）
 */
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { db } from '../db/init.js';
import { getUploadDir } from './upload-store.js';
import { reindexPageLinks } from './links/link-index.js';
import { projectPage } from './projection/tree-projector.js';
import {
  courseUploadsDir,
  getRagFile,
  listRagFilesByState,
  getPageTexts,
  putPageTexts,
  setOcrState,
  type RagFileRow,
} from './rag-file-store.js';
import { OcrError, ocrFetchResult, ocrPoll, ocrSubmit, isOcrConfigured } from './rag-ocr-client.js';
import { indexFilePage, indexPage } from './rag-index.js';

type Entity = 'page' | 'file';

/** 写路径唯一入口：埋点收敛（替代散落的 indexPageAsync 直调）。 */
export function emitRagEvent(entity: Entity, entityId: string, op: 'upsert' | 'delete' = 'upsert') {
  try {
    db.prepare(
      `INSERT INTO rag_outbox (entity, entity_id, op, desired_v, created_at)
       VALUES (?, ?, ?, (SELECT COALESCE(MAX(desired_v), 0) + 1 FROM rag_outbox WHERE entity = ? AND entity_id = ?), ?)`
    ).run(entity, entityId, op, entity, entityId, new Date().toISOString());
  } catch (e) {
    // outbox 写失败绝不影响业务事务后的主流程；每日校准兜底
    console.warn('[rag-outbox] 事件写入失败（由校准兜底）:', e instanceof Error ? e.message : e);
    return;
  }
  /*
   * 派生索引与 RAG 信号同源（FM 规范 §6/§8）：页面内容变更 →
   * ① 链接索引重索引（毫秒级，无网络任务）
   * ② 文件树投影（单页序列化 + 写盘，毫秒级；幂等短路零 IO）
   * 均就地 setImmediate 跳出写队列临界区，失败由各自周期巡检兜底，不影响主流程。
   */
  if (entity === 'page') {
    const pid = entityId;
    setImmediate(() => {
      try {
        reindexPageLinks(pid);
      } catch (e) {
        console.warn('[link-index] 重索引失败（巡检兜底）:', e instanceof Error ? e.message : e);
      }
      try {
        projectPage(pid);
      } catch (e) {
        console.warn('[projection] 投影失败（对账兜底）:', e instanceof Error ? e.message : e);
      }
    });
  }
  kickRagOutbox();
}

const stats = { pagesIndexed: 0, pagesFailed: 0, filesDone: 0, filesFailed: 0, eventsDone: 0 };

export function getRagOutboxStatus() {
  const pending = db
    .prepare('SELECT COUNT(*) as c FROM rag_outbox WHERE done_at IS NULL')
    .get() as { c: number };
  const filesByState = db
    .prepare('SELECT ocr_state, COUNT(*) as c FROM rag_files GROUP BY ocr_state')
    .all() as Array<{ ocr_state: string; c: number }>;
  return {
    pendingEvents: pending.c,
    files: Object.fromEntries(filesByState.map((r) => [r.ocr_state, r.c])),
    pageLaneBusy,
    fileLaneBusy,
    ...stats,
  };
}

/* ---------------------------- 页面通道（快） ---------------------------- */

let pageLaneBusy = false;
let fileLaneBusy = false;
let kicked = false;

export function kickRagOutbox() {
  if (kicked) return;
  kicked = true;
  setImmediate(() => {
    kicked = false;
    void pumpPageLane();
    void pumpFileLane();
  });
}

async function pumpPageLane() {
  if (pageLaneBusy) return;
  pageLaneBusy = true;
  try {
    for (;;) {
      // 取每个 page 实体最大 desired_v 的未完成事件（supersede 语义）
      const row = db
        .prepare(
          `SELECT o.id, o.entity_id, o.desired_v FROM rag_outbox o
           WHERE o.done_at IS NULL AND o.entity = 'page'
             AND o.desired_v = (SELECT MAX(o2.desired_v) FROM rag_outbox o2
                                WHERE o2.entity = 'page' AND o2.entity_id = o.entity_id AND o2.done_at IS NULL)
           ORDER BY o.id LIMIT 1`
        )
        .get() as { id: number; entity_id: string; desired_v: number } | undefined;
      if (!row) break;

      let ok = true;
      try {
        const page = db
          .prepare('SELECT id, title, content, deleted_at FROM pages WHERE id = ?')
          .get(row.entity_id) as { id: string; title: string; content: string; deleted_at: string | null } | undefined;
        // 读库时取最新：软删/不存在即清索引；indexPage 内部还有二次时效校验
        if (!page || page.deleted_at) {
          await indexPage(row.entity_id, '', '');
        } else {
          await indexPage(page.id, page.title, page.content);
        }
        stats.pagesIndexed += 1;
      } catch (e) {
        ok = false;
        stats.pagesFailed += 1;
        console.warn(`[rag-outbox] 页面索引失败 ${row.entity_id}:`, e instanceof Error ? e.message : e);
      }
      markDone('page', row.entity_id, row.desired_v, ok);
      stats.eventsDone += 1;
    }
  } finally {
    pageLaneBusy = false;
  }
}

function markDone(entity: Entity, entityId: string, desiredV: number, ok: boolean) {
  db.prepare(
    `UPDATE rag_outbox SET done_at = ? WHERE entity = ? AND entity_id = ? AND desired_v <= ? AND done_at IS NULL`
  ).run(new Date().toISOString(), entity, entityId, desiredV);
  if (!ok) return; // 失败事件保留 done_at 为空会死循环 → 失败也标记完成，交给每日校准重放
}

/* ---------------------------- 文件通道（长任务） ---------------------------- */

const FILE_MAX_ATTEMPTS = 12;
let fileLaneRunning = false;

async function pumpFileLane(): Promise<void> {
  if (fileLaneRunning || !isOcrConfigured()) return;
  fileLaneRunning = true;
  fileLaneBusy = true;
  try {
    for (;;) {
      const next = listRagFilesByState('pending', 1)[0];
      if (!next) break;
      await runFilePipeline(next); // 串行：同一时刻只跑一个文件
    }
  } finally {
    fileLaneRunning = false;
    fileLaneBusy = false;
  }
}

function resolveFileBytes(file: RagFileRow): Buffer | null {
  try {
    if (file.origin === 'course') {
      return readFileSync(join(courseUploadsDir(), file.store_key));
    }
    // upload origin：公共上传目录（与 upload-store 同源解析，容器内 /app/upload）
    return readFileSync(join(getUploadDir(), file.store_key));
  } catch {
    return null;
  }
}

async function runFilePipeline(file: RagFileRow) {
  const sha = file.file_sha;
  const bytes = resolveFileBytes(file);
  if (!bytes) {
    setOcrState(sha, 'failed', { ocrError: 'file_bytes_missing' });
    stats.filesFailed += 1;
    return;
  }

  setOcrState(sha, 'running', {});
  try {
    if (file.mime === 'application/pdf') {
      const pageCount = await countPdfPages(bytes);
      let newPages = 0;
      for (let pageNo = 1; pageNo <= pageCount; pageNo++) {
        // 断点续传：同 sha 已有该页文本直接跳过（输入身份=sha，旧页文本必然有效）
        const done = getPageTexts(sha).some((p) => p.page_no === pageNo);
        if (done) continue;
        const pagePdf = await splitPdfPage(bytes, pageNo);
        const { markdown, warnings, pages } = await submitAndWait(pagePdf, `${file.display_name || 'page'}.pdf`);
        putPageTexts(sha, [{ pageNo, textMd: markdown, ocrMeta: { warnings, pages, engine: 'sv3' } }]);
        newPages += 1;
      }
      setOcrState(sha, 'done', { ocrError: null, pageCount });
    } else {
      // office / 图片：整文件单任务；office 的页级锚点是 group-rag 交接文档中的增强项
      const { markdown, warnings, pages } = await submitAndWait(bytes, fileNameForSubmit(file));
      putPageTexts(sha, [{ pageNo: 1, textMd: markdown, ocrMeta: { warnings, pages, engine: file.mime.startsWith('image/') ? 'ocr' : 'office2pdf+sv3' } }]);
      setOcrState(sha, 'done', { ocrError: null, pageCount: 1 });
    }
    await indexFilePage(sha);
    stats.filesDone += 1;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const attempts = (getRagFile(sha)?.attempts ?? 0);
    if (e instanceof OcrError && (e.code === 'submit_failed' || e.code === 'fetch_failed') && attempts < FILE_MAX_ATTEMPTS) {
      // 繁忙/网络抖动：退避回 pending（指数等待由下轮 tick 的间隔承担）
      db.prepare(`UPDATE rag_files SET ocr_state = 'pending', ocr_error = ?, updated_at = ? WHERE file_sha = ?`)
        .run(`retry(${attempts}): ${msg}`.slice(0, 300), new Date().toISOString(), sha);
      await sleep(Math.min(30_000 * attempts, 300_000));
    } else {
      setOcrState(sha, 'failed', { ocrError: msg.slice(0, 300) });
      stats.filesFailed += 1;
    }
  }
}

function fileNameForSubmit(file: RagFileRow): string {
  const name = (file.display_name || `file-${file.file_sha.slice(0, 8)}`).slice(0, 80);
  return name.includes('.') ? name : `${name}.${file.ext || 'bin'}`;
}

async function submitAndWait(buffer: Buffer, filename: string) {
  const taskId = await ocrSubmit(buffer, filename);
  const deadline = Date.now() + 20 * 60_000; // 单页/单文件 20 分钟上限
  for (;;) {
    await sleep(5_000);
    const st = await ocrPoll(taskId);
    if (st.status === 'done') return ocrFetchResult(taskId);
    if (st.status === 'failed') throw new OcrError('task_failed', st.error || 'OCR 任务失败');
    if (Date.now() > deadline) throw new OcrError('task_failed', 'OCR 任务超时');
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ---------------------------- PDF 分页（pdf-lib） ---------------------------- */

let pdfLib: typeof import('pdf-lib') | null = null;
async function loadPdfLib() {
  if (!pdfLib) pdfLib = await import('pdf-lib');
  return pdfLib;
}

async function countPdfPages(bytes: Buffer): Promise<number> {
  const { PDFDocument } = await loadPdfLib();
  const doc = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
  });
  return doc.getPageCount();
}

async function splitPdfPage(bytes: Buffer, pageNo: number): Promise<Buffer> {
  const { PDFDocument } = await loadPdfLib();
  const src = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
  });
  const out = await PDFDocument.create();
  const [copied] = await out.copyPages(src, [pageNo - 1]);
  out.addPage(copied);
  const uint8 = await out.save();
  return Buffer.from(uint8);
}

/* ---------------------------- 启动与巡检 ---------------------------- */

let started = false;

/** 进程启动时调用：崩溃恢复 + 定时巡检（事件兜底 + pending 文件驱动） */
export function startRagOutbox() {
  if (started) return;
  started = true;
  // 崩溃恢复：running 悬置文件回 pending（页文本保留，断点续传）
  db.prepare(`UPDATE rag_files SET ocr_state = 'pending', updated_at = ? WHERE ocr_state = 'running'`)
    .run(new Date().toISOString());
  // 启动时补做未完成事件
  kickRagOutbox();
  const timer = setInterval(() => {
    void pumpPageLane();
    void pumpFileLane();
  }, 20_000);
  timer.unref?.();
}
