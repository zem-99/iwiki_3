import { isManagedIndex } from './course-resources/managed-page-policy.js';
import { nanoid } from 'nanoid';
import { db, isVec0Available } from '../db/init.js';
import { chunkIds, mapPage } from './permission.js';
import { buildPageChunks, RAG_CHUNK_VERSION } from './rag-chunk.js';
import { isRagVectorConfigured } from './rag-settings.js';
import { createEmbeddings } from './siliconflow.js';

export type RagChunkRow = {
  id: string;
  page_id: string;
  chunk_index: number;
  title: string;
  text: string;
  embedding: string;
  updated_at: string;
  heading: string;
  chunk_version: number;
  source_type?: string;
  file_sha?: string | null;
  page_no?: number | null;
  page_count?: number | null;
};

export type StoredRagChunk = {
  id: string;
  pageId: string;
  chunkIndex: number;
  title: string;
  text: string;
  heading: string;
  chunkVersion: number;
  embedding: number[];
  sourceType: 'body' | 'file';
  fileSha?: string | null;
  pageNo?: number | null;
  pageCount?: number | null;
};

const EMBED_BATCH = 16;

function parseEmbedding(raw: string): number[] {
  try {
    return JSON.parse(raw) as number[];
  } catch {
    return [];
  }
}

// ---- sqlite-vec vec0 虚拟表 ----

const VEC_DIM_KEY = 'rag_vec_dim';

function getStoredVecDim(): number | null {
  const row = db
    .prepare('SELECT value FROM platform_settings WHERE key = ?')
    .get(VEC_DIM_KEY) as { value: string } | undefined;
  const n = row ? Number(row.value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function setStoredVecDim(dim: number) {
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(VEC_DIM_KEY, String(dim), new Date().toISOString());
}

function hasVec0Table(): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rag_chunks_vec0'").get()
  );
}

/** 按 embedding 维度创建/重建 vec0 虚拟表（维度变化 = 换模型，需重建索引） */
function ensureRagVec0(dim: number) {
  if (!isVec0Available() || dim <= 0) return;
  if (getStoredVecDim() === dim) return;
  db.exec('DROP TABLE IF EXISTS rag_chunks_vec0');
  db.exec(`CREATE VIRTUAL TABLE rag_chunks_vec0 USING vec0(embedding float[${dim}])`);
  setStoredVecDim(dim);
}

function toF32(arr: number[]): Float32Array {
  return new Float32Array(arr);
}

export function deletePageRagChunks(pageId: string) {
  if (isVec0Available() && hasVec0Table()) {
    db.prepare(
      'DELETE FROM rag_chunks_vec0 WHERE rowid IN (SELECT rowid FROM page_rag_chunks WHERE page_id = ?)'
    ).run(pageId);
  }
  db.prepare('DELETE FROM page_rag_chunks WHERE page_id = ?').run(pageId);
}

/** 删除某文件（sha）的全部派生 chunk —— 文件重跑 OCR / 实体清理时调用 */
export function deleteFileRagChunks(fileSha: string) {
  if (isVec0Available() && hasVec0Table()) {
    db.prepare(
      'DELETE FROM rag_chunks_vec0 WHERE rowid IN (SELECT rowid FROM page_rag_chunks WHERE file_sha = ? AND source_type = \'file\')'
    ).run(fileSha);
  }
  db.prepare(`DELETE FROM page_rag_chunks WHERE file_sha = ? AND source_type = 'file'`).run(fileSha);
}

/**
 * 文件页级文本 → chunk（设计 D3/D4）。
 * 宿主页 = rag_files.source_page（课程登记页 / asset 文件页）；chunk 挂宿主页 page_id，
 * 权限自动沿用 pages ACL。embedding 未配置时向量列写空（关键词检索仍可用，
 * loadChunksForPages 的向量过滤只影响 vector 模式）。
 */
export async function indexFilePage(fileSha: string): Promise<number> {
  const file = db
    .prepare('SELECT * FROM rag_files WHERE file_sha = ?')
    .get(fileSha) as { source_page: string | null; display_name: string; file_sha: string; page_count: number | null } | undefined;
  if (!file?.source_page) return 0;
  const host = db
    .prepare('SELECT id, title, deleted_at FROM pages WHERE id = ?')
    .get(file.source_page) as { id: string; title: string; deleted_at: string | null } | undefined;
  if (!host || host.deleted_at) return 0;

  const pages = db
    .prepare('SELECT * FROM file_page_texts WHERE file_sha = ? ORDER BY page_no')
    .all(fileSha) as Array<{
    page_no: number;
    page_count: number;
    text_md: string;
    ocr_meta: string;
  }>;
  if (!pages.length) return 0;

  deleteFileRagChunks(fileSha);

  const { buildFilePageChunks } = await import('./rag-chunk.js');
  type FileChunk = ReturnType<typeof buildFilePageChunks>[number];
  const chunks: Array<FileChunk> = [];
  for (const p of pages) {
    chunks.push(
      ...buildFilePageChunks(file.display_name || fileSha.slice(0, 8), p.page_no, p.page_count, p.text_md)
    );
  }

  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO page_rag_chunks (id, page_id, chunk_index, title, text, embedding, updated_at, heading, chunk_version, source_type, file_sha, page_no, page_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'file', ?, ?, ?)`
  );
  let indexed = 0;
  const vecConfigured = isRagVectorConfigured();

  for (let start = 0; start < chunks.length; start += EMBED_BATCH) {
    const batch = chunks.slice(start, start + EMBED_BATCH);
    const vectors = vecConfigured
      ? await createEmbeddings(batch.map((c) => c.embedText))
      : batch.map(() => [] as number[]);
    const firstVec = vectors.find((v) => v.length > 0);
    if (firstVec && isVec0Available()) ensureRagVec0(firstVec.length);
    const insertVec =
      isVec0Available() && hasVec0Table()
        ? db.prepare('INSERT INTO rag_chunks_vec0(rowid, embedding) VALUES (?, ?)')
        : null;

    for (let i = 0; i < batch.length; i++) {
      const c = batch[i]!;
      const info = insert.run(
        nanoid(),
        host.id,
        start + i,
        file.display_name || host.title,
        c.text,
        JSON.stringify(vectors[i] ?? []),
        now,
        c.heading,
        RAG_CHUNK_VERSION,
        fileSha,
        c.pageNo,
        pages[0]!.page_count
      );
      const vec = vectors[i] ?? [];
      if (insertVec && vec.length > 0) {
        insertVec.run(BigInt(info.lastInsertRowid), toF32(vec));
      }
      indexed += 1;
    }
  }
  return indexed;
}

/**
 * 清理孤儿向量：删页面时若没先清 RAG（历史 bug），vec0 里会留下
 * rowid 在 page_rag_chunks 里已查不到的行——永远召回不到，只是白占空间。
 * 启动后台跑一次即可，幂等。
 */
export function pruneOrphanRagVectors(): number {
  if (!isVec0Available() || !hasVec0Table()) return 0;
  try {
    const info = db
      .prepare('DELETE FROM rag_chunks_vec0 WHERE rowid NOT IN (SELECT rowid FROM page_rag_chunks)')
      .run();
    return Number(info.changes ?? 0);
  } catch (error) {
    console.error('[rag] 清理孤儿向量失败:', error);
    return 0;
  }
}

export async function indexPage(pageId: string, title: string, content: string): Promise<number> {
  const readCurrent=()=>db.prepare('SELECT title,content,latest_rev_no,deleted_at FROM pages WHERE id=?').get(pageId) as
    {title:string;content:string;latest_rev_no:number|null;deleted_at:string|null}|undefined;
  const source=readCurrent();
  if (!source || source.deleted_at || !isRagVectorConfigured()) return 0;
  if (isManagedIndex(pageId)) {title=source.title;content=source.content;}
  else if (title!==source.title || content!==source.content) return 0;
  const isCurrent=()=>{
    const current=readCurrent();
    return Boolean(current && !current.deleted_at && current.title===source.title && current.content===source.content
      && current.latest_rev_no===source.latest_rev_no);
  };
  // Superseded snapshots must never remove newer chunks or serialize obsolete shared content.
  if (!isCurrent()) return 0;
  deletePageRagChunks(pageId);

  const chunks = buildPageChunks(title, content);
  if (!chunks.length) return 0;

  const now = new Date().toISOString();
  let indexed = 0;

  const insert = db.prepare(
    `INSERT INTO page_rag_chunks (id, page_id, chunk_index, title, text, embedding, updated_at, heading, chunk_version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (let start = 0; start < chunks.length; start += EMBED_BATCH) {
    const batch = chunks.slice(start, start + EMBED_BATCH);
    const vectors = await createEmbeddings(batch.map((c) => c.embedText));
    // ACL invalidation or a newer revision can commit while embeddings are in flight.
    // The mutating transaction already removed old chunks; never delete a newer job's result.
    if (!isCurrent()) return 0;
    const firstVec = vectors.find((v) => v.length > 0);
    if (firstVec && isVec0Available()) ensureRagVec0(firstVec.length);
    const insertVec =
      isVec0Available() && hasVec0Table()
        ? db.prepare('INSERT INTO rag_chunks_vec0(rowid, embedding) VALUES (?, ?)')
        : null;

    for (let i = 0; i < batch.length; i++) {
      const chunkIndex = start + i;
      const vec = vectors[i] ?? [];
      const info = insert.run(
        nanoid(),
        pageId,
        chunkIndex,
        title,
        batch[i]!.text,
        JSON.stringify(vec),
        now,
        batch[i]!.heading,
        RAG_CHUNK_VERSION
      );
      // 额外写入 vec0 供 KNN 召回（rowid 关联元数据表）
      if (insertVec && vec.length > 0) {
        insertVec.run(BigInt(info.lastInsertRowid), toF32(vec));
      }
      indexed += 1;
    }
  }

  return indexed;
}

/* ------------------------------------------------------------------ 索引队列
 * 每次新建/保存文档都会触发索引。RAG 未配置时是空操作；一旦配了 SiliconFlow，
 * 几百人同时保存就会产生几百个并发 embedding 请求：既容易触发上游限流，
 * 也会把同步写库堆在事件循环里。这里把并发压到 RAG_INDEX_CONCURRENCY（默认 1），
 * 并且同一文档只保留「最新一次」待索引内容，旧的直接作废。 */

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

const RAG_INDEX_CONCURRENCY = positiveInt(process.env.RAG_INDEX_CONCURRENCY, 1);
const RAG_INDEX_QUEUE_LIMIT = positiveInt(process.env.RAG_INDEX_QUEUE_LIMIT, 500);

interface RagIndexJob {
  pageId: string;
  title: string;
  content: string;
}

const ragIndexPending = new Map<string, RagIndexJob>();
const ragIndexOrder: string[] = [];
let ragIndexActive = 0;
const ragIndexStats = { indexed: 0, failed: 0, superseded: 0, dropped: 0 };

function ragIndexPump() {
  while (ragIndexActive < RAG_INDEX_CONCURRENCY && ragIndexOrder.length) {
    const pageId = ragIndexOrder.shift()!;
    const job = ragIndexPending.get(pageId);
    if (!job) continue;
    ragIndexPending.delete(pageId);
    ragIndexActive += 1;
    void indexPage(job.pageId, job.title, job.content)
      .then(() => {
        ragIndexStats.indexed += 1;
      })
      .catch((e) => {
        ragIndexStats.failed += 1;
        console.warn(`[rag] index ${pageId} failed:`, e instanceof Error ? e.message : e);
      })
      .finally(() => {
        ragIndexActive -= 1;
        ragIndexPump();
      });
  }
}

/** 后台索引（限流 + 按文档合并），失败仅打日志 */
export function indexPageAsync(pageId: string, title: string, content: string) {
  if (!isRagVectorConfigured()) return;
  if (ragIndexPending.has(pageId)) {
    ragIndexPending.set(pageId, { pageId, title, content });
    ragIndexStats.superseded += 1;
    return;
  }
  if (ragIndexPending.size >= RAG_INDEX_QUEUE_LIMIT) {
    ragIndexStats.dropped += 1;
    console.warn(
      `[rag] 索引队列已满（上限 ${RAG_INDEX_QUEUE_LIMIT}），跳过 ${pageId}；可用「重建索引」补齐`
    );
    return;
  }
  ragIndexPending.set(pageId, { pageId, title, content });
  ragIndexOrder.push(pageId);
  ragIndexPump();
}

export function getRagIndexQueueStatus() {
  return {
    active: ragIndexActive,
    queued: ragIndexPending.size,
    concurrency: RAG_INDEX_CONCURRENCY,
    queueLimit: RAG_INDEX_QUEUE_LIMIT,
    ...ragIndexStats,
  };
}

export async function reindexAllPages(): Promise<{ pages: number; chunks: number }> {
  if (!isRagVectorConfigured()) {
    throw new Error('SiliconFlow API Key 未配置，无法重建索引');
  }

  const rows = db.prepare('SELECT id, title, content FROM pages WHERE deleted_at IS NULL').all() as {
    id: string;
    title: string;
    content: string;
  }[];

  let chunks = 0;
  for (const row of rows) {
    chunks += await indexPage(row.id, row.title, row.content);
  }

  return { pages: rows.length, chunks };
}

/**
 * RAG 索引每日校准（增量）：只重建「疑似漏索引」的文档。
 *
 * 写路径的 indexPageAsync 是尽力而为——队列打满、进程重启、上游限流都会悄悄漏掉
 * 某些文档，而且没有任何可见的痕迹。这里按三条规则抓漏网之鱼：
 * 1. 完全没有索引块的文档（从未索引成功）；
 * 2. 索引块的分块策略版本过时（分块算法升级后旧块不可用）；
 * 3. 文档更新日期晚于其索引块的最新日期（保存后又改过、但异步索引没跟上）。
 * 分块版本整体升级时退化为全量重建（countStaleChunks > 0）。
 * 由 index.ts 的定时任务每日调用；逐页 await，天然被 SiliconFlow 限流约束。
 */
export async function syncPageIndexes(): Promise<{
  pages: number;
  chunks: number;
  staleChunks: number;
  fullRebuild: boolean;
}> {
  if (!isRagVectorConfigured()) {
    throw new Error('SiliconFlow API Key 未配置，无法同步索引');
  }

  const staleChunks = countStaleChunks();
  if (staleChunks > 0) {
    // 分块策略升级：旧块对检索无效，直接全量重建一次到位
    const full = await reindexAllPages();
    return { pages: full.pages, chunks: full.chunks, staleChunks, fullRebuild: true };
  }

  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.content FROM pages p
       WHERE p.deleted_at IS NULL
         AND (
           NOT EXISTS (SELECT 1 FROM page_rag_chunks c WHERE c.page_id = p.id)
           OR p.updated_at >= COALESCE(
                (SELECT MAX(substr(c.updated_at, 1, 10)) FROM page_rag_chunks c WHERE c.page_id = p.id),
                '')
         )`
    )
    .all() as { id: string; title: string; content: string }[];

  let chunks = 0;
  for (const row of rows) {
    chunks += await indexPage(row.id, row.title, row.content);
  }

  return { pages: rows.length, chunks, staleChunks: 0, fullRebuild: false };
}

/** 分块策略版本低于当前版本的旧索引块数量（>0 说明需要重建全部索引） */
export function countStaleChunks(): number {
  const row = db
    .prepare('SELECT COUNT(*) as c FROM page_rag_chunks WHERE chunk_version < ?')
    .get(RAG_CHUNK_VERSION) as { c: number };
  return row.c;
}

/**
 * 文件维度每日校准（与 syncPageIndexes 同级兜底）：
 * 1. 课程文件发现（course_resources → rag_files，幂等）
 * 2. done 但无 chunk 的文件补索引（进程重启/索引失败抓漏）
 * 3. failed 且未超上限的文件重置回 pending 重试
 */
export async function syncFileIndexes(): Promise<{
  discovered: number;
  reindexed: number;
  requeued: number;
}> {
  const { discoverCourseFiles, getRagFile, resetForRetry } = await import('./rag-file-store.js');
  const discovered = discoverCourseFiles();

  const doneFiles = db
    .prepare(`SELECT file_sha FROM rag_files WHERE ocr_state = 'done'`)
    .all() as Array<{ file_sha: string }>;
  let reindexed = 0;
  for (const { file_sha } of doneFiles) {
    const has = db
      .prepare(`SELECT 1 FROM page_rag_chunks WHERE file_sha = ? AND source_type = 'file' LIMIT 1`)
      .get(file_sha);
    if (!has) reindexed += await indexFilePage(file_sha);
  }

  const failed = db
    .prepare(`SELECT file_sha, attempts FROM rag_files WHERE ocr_state = 'failed' AND attempts < 12`)
    .all() as Array<{ file_sha: string; attempts: number }>;
  for (const f of failed) {
    if (getRagFile(f.file_sha)) resetForRetry(f.file_sha);
  }
  return { discovered, reindexed, requeued: failed.length };
}

/** 全量重建文件 chunk（管理员「重建索引」与 reindexAllPages 配套） */
export async function reindexAllFileChunks(): Promise<{ files: number; chunks: number }> {
  const rows = db
    .prepare(`SELECT file_sha FROM rag_files WHERE ocr_state = 'done'`)
    .all() as Array<{ file_sha: string }>;
  let chunks = 0;
  for (const { file_sha } of rows) {
    chunks += await indexFilePage(file_sha);
  }
  return { files: rows.length, chunks };
}

export function loadChunksForPages(pageIds: string[]): StoredRagChunk[] {
  if (!pageIds.length) return [];

  // pageIds 可能是用户全部可访问文档（数千），必须分批 IN 查询（SQLite 变量上限）
  const rows = chunkIds(pageIds).flatMap((ids) => {
    const placeholders = ids.map(() => '?').join(',');
    return db
      .prepare(
        `SELECT c.* FROM page_rag_chunks c
      JOIN pages p ON p.id = c.page_id AND p.deleted_at IS NULL
      WHERE c.page_id IN (${placeholders})`
      )
      .all(...ids) as RagChunkRow[];
  }) as RagChunkRow[];

  // 内存层二次过滤：只保留调用方（权限过滤后的 candidates）传入的 pageId，
  // 即使 SQL IN 出现任何意外也绝不让越权 chunk 流出
  const allowed = new Set(pageIds);
  return rows
    .map((row) => ({
      id: row.id,
      pageId: row.page_id,
      chunkIndex: row.chunk_index,
      title: row.title,
      text: row.text,
      heading: row.heading ?? '',
      chunkVersion: row.chunk_version ?? 1,
      sourceType: (row.source_type === 'file' ? 'file' : 'body') as 'body' | 'file',
      fileSha: row.file_sha ?? null,
      pageNo: row.page_no ?? null,
      pageCount: row.page_count ?? null,
      embedding: parseEmbedding(row.embedding),
    }))
    .filter((row) => row.embedding.length > 0 && allowed.has(row.pageId));
}

/**
 * 关键词路径的文件 chunk 加载：不做 embedding 过滤（OCR 产物未配向量时也要可检索），
 * 直接按候选页取 file 类 chunk。
 */
export function loadFileChunksForPages(pageIds: string[]): StoredRagChunk[] {
  if (!pageIds.length) return [];
  const rows = chunkIds(pageIds).flatMap((ids) => {
    const placeholders = ids.map(() => '?').join(',');
    return db
      .prepare(
        `SELECT c.* FROM page_rag_chunks c
      JOIN pages p ON p.id = c.page_id AND p.deleted_at IS NULL
      WHERE c.source_type = 'file' AND c.page_id IN (${placeholders})`
      )
      .all(...ids) as RagChunkRow[];
  });
  const allowed = new Set(pageIds);
  return rows.map((row) => ({
    id: row.id,
    pageId: row.page_id,
    chunkIndex: row.chunk_index,
    title: row.title,
    text: row.text,
    heading: row.heading ?? '',
    chunkVersion: row.chunk_version ?? 1,
    sourceType: 'file' as const,
    fileSha: row.file_sha ?? null,
    pageNo: row.page_no ?? null,
    pageCount: row.page_count ?? null,
    embedding: parseEmbedding(row.embedding),
  })).filter((row) => allowed.has(row.pageId));
}

/** 用 sqlite-vec 做 KNN 召回，返回按距离升序的 chunk id（限定在 pageIds 范围内）。
 * pageIds 分批查询后合并重排取前 k（整表 IN 会超 SQLite 变量上限导致整条语句失败）。 */
export function searchChunksKnn(
  pageIds: string[],
  queryVector: number[],
  k: number
): string[] {
  if (!pageIds.length || !queryVector.length) return [];
  if (!isVec0Available() || !hasVec0Table()) return [];

  const all: { rowid: number; distance: number }[] = [];
  for (const ids of chunkIds(pageIds)) {
    const pagePlaceholders = ids.map(() => '?').join(',');
    const vecRows = db
      .prepare(
        `SELECT rowid, distance
       FROM rag_chunks_vec0
       WHERE embedding MATCH ?
         AND rowid IN (SELECT c.rowid FROM page_rag_chunks c
           JOIN pages p ON p.id = c.page_id AND p.deleted_at IS NULL
           WHERE c.page_id IN (${pagePlaceholders}))
       ORDER BY distance
       LIMIT ?`
      )
      .all(toF32(queryVector), ...ids, k) as { rowid: number; distance: number }[];
    all.push(...vecRows);
  }

  if (!all.length) return [];

  // 各批 top-k 合并后按距离重排，取全局前 k
  all.sort((a, b) => a.distance - b.distance);
  const top = all.slice(0, k);

  const rowidPlaceholders = top.map(() => '?').join(',');
  const idRows = db
    .prepare(`SELECT rowid, id FROM page_rag_chunks WHERE rowid IN (${rowidPlaceholders})`)
    .all(...top.map((r) => r.rowid)) as { rowid: number; id: string }[];

  const idByRowid = new Map(idRows.map((r) => [r.rowid, r.id]));
  return top
    .map((r) => idByRowid.get(r.rowid))
    .filter((id): id is string => Boolean(id));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

export function getPageMapForIds(pageIds: string[]) {
  if (!pageIds.length) return new Map<string, ReturnType<typeof mapPage>>();

  // 同样分批：pageIds 为用户全部可访问文档时可能超 SQLite 变量上限
  const rows = chunkIds(pageIds).flatMap((ids) => {
    const placeholders = ids.map(() => '?').join(',');
    return db
      .prepare(`SELECT * FROM pages WHERE deleted_at IS NULL AND id IN (${placeholders})`)
      .all(...ids) as Parameters<typeof mapPage>[0][];
  });

  return new Map(rows.map((row) => [row.id, mapPage(row)]));
}
