import {createHash} from 'node:crypto';
import {lstat, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import type Database from 'better-sqlite3';
import {documentSignature,type DocumentSignature} from './similarity.js';
import {fileSignature, type FileExtraction} from './similarity-file.js';
import type {MineruOcrProvider} from './ocr-provider.js';

/** OCR 需求判定：图片直接 OCR；PDF 按页判断正文缺失，混合 PDF 必须覆盖扫描页。 */
export function needsOcrFor(name: string, mime: string, pageChars: number[] | null): boolean {
  if (/^image\/(png|jpe?g|gif|webp|bmp)$/i.test(mime)) return true;
  if (/\.pdf$/i.test(name) || mime === 'application/pdf') return Array.isArray(pageChars) && pageChars.some(count => count < 8);
  return false;
}

type OcrCacheRow = {
  sha256: string; size_bytes: number; provider_id: string; provider_version: string; config_hash: string;
  status: 'queued' | 'processing' | 'success' | 'failed'; ocr_signature: string | null; text_chars: number;
  error_code: string | null; attempts: number; task_id: string | null; updated_at: string;
};

export type OcrState = 'ok' | 'pending' | 'failed' | 'unavailable' | 'none';

const FILENAME = /^cr-[a-f0-9]{32}\.[a-z0-9]{1,16}$/;
const MAX_ATTEMPTS = 3;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

export type CourseOcrService = ReturnType<typeof createCourseOcrService>;

/** 内容哈希+引擎/配置为键的受控后台 OCR：排队、处理中、成功、失败状态明确，失败不伪装为已比较。 */
export function createCourseOcrService({ db, provider, privateRoot, clock = Date.now, backfillDelayMs = 500 }: {
  db: Database.Database;
  provider: MineruOcrProvider | null;
  privateRoot: string;
  clock?: () => number;
  backfillDelayMs?: number;
}) {
  const configHash = createHash('sha256').update(JSON.stringify({ ocrMode: provider?.ocrMode ?? 'auto', tier: provider?.tier ?? '' })).digest('hex').slice(0, 16);
  const jobs: Array<{ sha256: string; size_bytes: number }> = [];
  let running = false, stopped = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const sleep = (ms: number) => new Promise<void>(resolve => {
    if (stopped) return resolve();
    const timer = setTimeout(() => { timers.delete(timer); resolve(); }, ms);
    timers.add(timer);
  });

  function cacheGet(sha256: string, sizeBytes: number): OcrCacheRow | undefined {
    if (!provider) return undefined;
    return db.prepare('SELECT * FROM course_ocr_cache WHERE sha256=? AND size_bytes=? AND provider_id=? AND provider_version=? AND config_hash=?')
      .get(sha256, sizeBytes, provider.id, provider.versionKey, configHash) as OcrCacheRow | undefined;
  }

  function upsertQueued(sha256: string, sizeBytes: number, taskId: string | null = null): void {
    if (!provider) return;
    const existing = cacheGet(sha256, sizeBytes);
    const now = new Date(clock()).toISOString();
    if (existing) {
      if (existing.status === 'success') return;
      if (existing.status === 'failed' && existing.attempts >= MAX_ATTEMPTS) return;
      db.prepare('UPDATE course_ocr_cache SET status=\'queued\',updated_at=?,task_id=COALESCE(?,task_id) WHERE sha256=? AND size_bytes=? AND provider_id=? AND config_hash=?')
        .run(now, taskId, sha256, sizeBytes, provider.id, configHash);
      return;
    }
    db.prepare('INSERT INTO course_ocr_cache(sha256,size_bytes,provider_id,provider_version,config_hash,status,ocr_signature,text_chars,error_code,attempts,task_id,updated_at) VALUES (?,?,?,?,?,\'queued\',NULL,0,NULL,0,?,?)')
      .run(sha256, sizeBytes, provider.id, provider.versionKey, configHash, taskId, now);
  }

  // 健康检查仅用于部署验证；缓存键使用确定性 versionKey，不受异步探测结果影响。
  void provider?.version().catch(() => {});

  function storagePathFor(sha256: string, sizeBytes: number): string | null {
    const row = db.prepare('SELECT storage_filename,filename FROM course_uploads WHERE sha256=? AND size_bytes=? ORDER BY created_at LIMIT 1').get(sha256, sizeBytes) as { storage_filename: string | null; filename: string } | undefined;
    if (!row) return null;
    const name = row.storage_filename ?? row.filename;
    if (!FILENAME.test(name)) return null;
    return join(privateRoot, name);
  }

  function markFailed(key: { sha256: string; size_bytes: number }, errorCode: string, attempts: number): void {
    db.prepare('UPDATE course_ocr_cache SET status=?,error_code=?,attempts=?,updated_at=? WHERE sha256=? AND size_bytes=? AND provider_id=? AND config_hash=?')
      .run(attempts >= MAX_ATTEMPTS ? 'failed' : 'queued', errorCode, attempts, new Date(clock()).toISOString(), key.sha256, key.size_bytes, provider?.id ?? '', configHash);
  }

  async function processJob(job: { sha256: string; size_bytes: number }, input: { name: string; bytes: Buffer; sha256: string }): Promise<void> {
    if (!provider) return;
    const taskId = await provider.submit(input);
    db.prepare('UPDATE course_ocr_cache SET status=\'processing\',task_id=?,updated_at=? WHERE sha256=? AND size_bytes=? AND provider_id=? AND config_hash=?')
      .run(taskId, new Date(clock()).toISOString(), job.sha256, job.size_bytes, provider.id, configHash);
    const deadline = clock() + provider.taskTimeoutMs;
    for (;;) {
      if (stopped) throw Object.assign(new Error('OCR 服务停止'), { code: 'STOPPED' });
      const result = await provider.poll(taskId);
      if (result.status === 'completed') {
        const normalized = result.text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
        // 与文本层提取同一指纹规则：过短的 OCR 结果同样不建指纹，不伪报可比。
        const signature = documentSignature(Buffer.from(result.text), 'extracted.md');
        db.prepare('UPDATE course_ocr_cache SET status=\'success\',ocr_signature=?,text_chars=?,error_code=NULL,updated_at=? WHERE sha256=? AND size_bytes=? AND provider_id=? AND config_hash=?')
          .run(signature ? JSON.stringify(signature) : null, normalized.length, new Date(clock()).toISOString(), job.sha256, job.size_bytes, provider.id, configHash);
        return;
      }
      if (result.status === 'failed') throw Object.assign(new Error('OCR 识别失败'), { code: 'SERVICE_ERROR' });
      if (clock() > deadline) throw Object.assign(new Error('OCR 任务超时'), { code: 'TIMEOUT' });
      await sleep(provider.pollIntervalMs);
    }
  }

  async function drain(): Promise<void> {
    if (running || stopped || !provider) return;
    running = true;
    try {
      while (!stopped && jobs.length) {
        const job = jobs.shift()!;
        const row = cacheGet(job.sha256, job.size_bytes);
        if (!row || row.status === 'success' || (row.status === 'failed' && row.attempts >= MAX_ATTEMPTS)) continue;
        const attempts = row.attempts + 1;
        db.prepare('UPDATE course_ocr_cache SET attempts=?,updated_at=? WHERE sha256=? AND size_bytes=? AND provider_id=? AND config_hash=?')
          .run(attempts, new Date(clock()).toISOString(), job.sha256, job.size_bytes, provider.id, configHash);
        try {
          const path = storagePathFor(job.sha256, job.size_bytes);
          if (!path) throw Object.assign(new Error('找不到原始附件'), { code: 'FILE_UNAVAILABLE' });
          const info = await lstat(path);
          if (!info.isFile() || info.isSymbolicLink() || info.size <= 0 || info.size > MAX_FILE_BYTES) throw Object.assign(new Error('原始附件不可读'), { code: 'FILE_UNAVAILABLE' });
          const bytes = await readFile(path);
          const meta = db.prepare('SELECT original_name FROM course_uploads WHERE sha256=? AND size_bytes=? LIMIT 1').get(job.sha256, job.size_bytes) as { original_name: string } | undefined;
          await processJob(job, { name: meta?.original_name ?? 'course.pdf', bytes, sha256: job.sha256 });
        } catch (error) {
          if (stopped) break;
          console.warn('[course-resources] OCR 任务处理失败:', error instanceof Error ? error.message : error);
          const code = String((error as { code?: string }).code ?? 'SERVICE_ERROR');
          markFailed(job, code, attempts);
          if (attempts < MAX_ATTEMPTS) jobs.push(job);
        }
        if (backfillDelayMs > 0) await sleep(backfillDelayMs);
      }
    } finally { running = false; }
  }

  async function queueUpload(sha256: string, sizeBytes: number, needsOcr: boolean): Promise<void> {
    if (!provider || !needsOcr) return;
    const existing = cacheGet(sha256, sizeBytes);
    if (existing?.status === 'success') return;
    if (existing?.status === 'failed' && existing.attempts >= MAX_ATTEMPTS) return;
    upsertQueued(sha256, sizeBytes);
    if (!jobs.some(job => job.sha256 === sha256 && job.size_bytes === sizeBytes)) jobs.push({ sha256, size_bytes: sizeBytes });
    void drain();
  }

  /** 相似性比较方视角的 OCR 覆盖状态；needs_ocr 未判定(NULL)的历史文件一律不算待定，不阻塞登记。 */
  function stateFor(sha256: string, sizeBytes: number, needsOcr: boolean | number | null | undefined): OcrState {
    if (needsOcr !== true && needsOcr !== 1) return 'none';
    if (!provider) return 'unavailable';
    const row = cacheGet(sha256, sizeBytes);
    if (!row) return 'pending';
    if (row.status === 'failed') return 'failed';
    return row.status === 'success' ? 'ok' : 'pending';
  }

  /** 成功任务的 OCR 指纹；只缓存提取结果，不含任何可见命中名单。 */
  function signatureFor(sha256: string, sizeBytes: number): DocumentSignature | null {
    const row = cacheGet(sha256, sizeBytes);
    if (!row || row.status !== 'success' || !row.ocr_signature) return null;
    try { return JSON.parse(row.ocr_signature) as DocumentSignature; } catch { return null; }
  }

  const backfill = {
    running: false, processed: 0, lastError: null as string | null,
    start(rateMs = backfillDelayMs): void {
      if (this.running || !provider) return;
      this.running = true;
      const loop = async () => {
        try {
          for (;;) {
            if (!this.running || stopped || !provider) break;
            const row = db.prepare(`SELECT u.filename,u.storage_filename,u.original_name,u.mime,u.size_bytes,u.sha256,u.content_signature IS NULL AS missing_signature
              FROM course_uploads u JOIN course_resources r ON r.filename=u.filename AND r.status='active'
              WHERE u.needs_ocr IS NULL ORDER BY u.created_at LIMIT 1`).get() as { filename: string; storage_filename: string | null; original_name: string; mime: string; size_bytes: number; sha256: string; missing_signature: number } | undefined;
            if (!row) break;
            try {
              let needs = false;
              if (/^image\/(png|jpe?g|gif|webp|bmp)$/i.test(row.mime)) {
                needs = true;
              } else {
                const path = storagePathFor(row.sha256, row.size_bytes);
                const extraction: FileExtraction | null = path ? await fileSignature(path, row.original_name) : null;
                if (extraction?.signature && row.missing_signature) db.prepare('UPDATE course_uploads SET content_signature=? WHERE sha256=? AND size_bytes=?').run(JSON.stringify(extraction.signature), row.sha256, row.size_bytes);
                needs = needsOcrFor(row.original_name, row.mime, extraction?.pageChars ?? null);
              }
              db.prepare('UPDATE course_uploads SET needs_ocr=? WHERE sha256=? AND size_bytes=? AND needs_ocr IS NULL').run(needs ? 1 : 0, row.sha256, row.size_bytes);
              if (needs) await queueUpload(row.sha256, row.size_bytes, true);
              this.processed++; this.lastError = null;
            } catch (error) { this.lastError = (error as Error).message; }
            if (rateMs > 0) await sleep(rateMs);
          }
        } finally { this.running = false; }
      };
      void loop();
    },
    pause(): void { this.running = false; },
    status(): { running: boolean; processed: number; remaining: number; lastError: string | null } {
      const remaining = (db.prepare(`SELECT count(*) AS n FROM course_uploads u JOIN course_resources r ON r.filename=u.filename AND r.status='active' WHERE u.needs_ocr IS NULL`).get() as { n: number }).n;
      return { running: this.running, processed: this.processed, remaining, lastError: this.lastError };
    },
  };

  const service = {
    queueUpload, stateFor, signatureFor, backfill,
    /** 进程重启后恢复遗留的排队/处理中任务；远端任务丢失时按缓存键幂等重提。 */
    resume(): void {
      if (!provider) return;
      const rows = db.prepare(`SELECT sha256,size_bytes FROM course_ocr_cache WHERE status IN ('queued','processing') AND attempts<?`).all(MAX_ATTEMPTS) as Array<{ sha256: string; size_bytes: number }>;
      for (const row of rows) {
        if (jobs.some(job => job.sha256 === row.sha256 && job.size_bytes === row.size_bytes)) continue;
        jobs.push(row);
      }
      void drain();
    },
    stop(): void {
      stopped = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      backfill.pause();
    },
  };
  return service;
}
