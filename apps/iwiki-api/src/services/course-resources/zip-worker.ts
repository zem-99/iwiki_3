import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { WorkerOptions } from 'node:worker_threads';
import { closeSync, fstatSync, openSync, readSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import AdmZip from 'adm-zip';

const MAX_BYTES = 100 * 1024 * 1024;
export type ZipFileHandle = { fd: number; name: string; sizeBytes: number; dev: number; ino: number; mtimeMs: number; ctimeMs: number; directory?: string; sha256?: string };
export type ZipWorkerRequest = { outputPath: string; files: ZipFileHandle[] };
export type ZipWorkerResult = { sizeBytes: number; sha256: string; peakWorkerExternalBytes: number; peakWorkerHeapBytes: number };
type WorkerPayload = ZipWorkerRequest & { maxOutputBytes: number; maxInputBytes: number };
export type ZipWorkerOptions = {
  // Trusted composition/test controls can only lower the fixed limits.
  timeoutMs?: number; maxOutputBytes?: number; maxInputBytes?: number;
  workerFactory?: (entry: URL, options: WorkerOptions) => Worker;
};
function failure(code = 'FILE_UNAVAILABLE'): Error { return Object.assign(new Error('文件生成失败'), { code }); }
function aborted(): Error { return Object.assign(new Error('下载已取消'), { name: 'AbortError' }); }
/** Explicit source/compiled sibling resolution; never send source paths as a public DTO. */
export function zipWorkerEntry(): URL {
  return new URL(import.meta.url.endsWith('.ts') ? './zip-worker.ts' : './zip-worker.js', import.meta.url);
}
function startWorker(entry: URL, options: WorkerOptions): Worker {
  if (entry.pathname.endsWith('.ts')) {
    // Node18 workers do not inherit the main thread's tsx loader registration.
    return new Worker(`(async()=>{const {register}=await import('tsx/esm/api');register();await import(${JSON.stringify(entry.href)});})().catch(()=>process.exit(1));`, { ...options, eval: true });
  }
  return new Worker(entry, options);
}
export async function runZipWorker(request: ZipWorkerRequest, signal: AbortSignal, options: ZipWorkerOptions = {}): Promise<ZipWorkerResult> {
  if (signal.aborted) throw aborted();
  const timeoutMs = Math.min(120000, Math.max(1, options.timeoutMs ?? 120000));
  const maxOutputBytes = Math.min(MAX_BYTES, Math.max(1, options.maxOutputBytes ?? MAX_BYTES));
  let worker: Worker;
  try { worker = (options.workerFactory ?? startWorker)(zipWorkerEntry(), { workerData: { ...request, maxOutputBytes, maxInputBytes: Math.min(MAX_BYTES, options.maxInputBytes ?? MAX_BYTES) }, resourceLimits: { maxOldGenerationSizeMb: 256 }, execArgv: [] }); }
  catch { throw failure(); }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await new Promise<ZipWorkerResult>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error, result?: ZipWorkerResult) => {
        if (settled) return; settled = true;
        if (timer) clearTimeout(timer);
        if (onAbort) signal.removeEventListener('abort', onAbort);
        if (error) reject(error); else resolve(result!);
      };
      worker.once('error', () => finish(failure()));
      worker.once('exit', () => finish(failure())); // Exit without a success message, including exit0, is a failure.
      worker.on('message', (message: { ok?: boolean; code?: string; result?: ZipWorkerResult }) => {
        if (!message.ok || !message.result || !Number.isSafeInteger(message.result.sizeBytes) || message.result.sizeBytes > maxOutputBytes || !/^[0-9a-f]{64}$/.test(message.result.sha256)) finish(failure(message.code));
        else finish(undefined, message.result);
      });
      timer = setTimeout(() => finish(failure()), timeoutMs);
      onAbort = () => finish(aborted());
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
    // Await termination before caller closes descriptors/removes output/releases slots.
    await worker.terminate();
  }
}
function generate(payload: WorkerPayload): ZipWorkerResult {
  let peakWorkerExternalBytes = 0, peakWorkerHeapBytes = 0;
  const sample = () => { const m = process.memoryUsage(); peakWorkerExternalBytes = Math.max(peakWorkerExternalBytes, m.external); peakWorkerHeapBytes = Math.max(peakWorkerHeapBytes, m.heapUsed); };
  if (!Array.isArray(payload.files) || !payload.files.length || payload.files.length > 20) throw failure('LIMIT_EXCEEDED');
  let total = 0;
  const names = new Set<string>();
  const portableSegment = (value: string) => !!value &&
    !(/[\\/:*?"<>|\u0000-\u001f\u007f]/.test(value) || /^[ .]|[ .]$/.test(value) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(value));
  for (const file of payload.files) {
    if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0 || file.sizeBytes > 50 * 1024 * 1024) throw failure('LIMIT_EXCEEDED');
    if (!file.name || /[\\/\u0000-\u001f\u007f]/.test(file.name)) throw failure();
    if (file.directory !== undefined && (!portableSegment(file.directory) || !portableSegment(file.name))) throw failure();
    if (file.sha256 !== undefined && !/^[0-9a-f]{64}$/.test(file.sha256)) throw failure();
    const entry = file.directory === undefined ? file.name : `${file.directory}/${file.name}`.normalize('NFC').toLowerCase();
    if (names.has(entry)) throw failure();
    names.add(entry); total += file.sizeBytes;
  }
  if (total > payload.maxInputBytes) throw failure('LIMIT_EXCEEDED');
  const archive = new AdmZip();
  const unchanged = (file: ZipFileHandle) => {
    const s = fstatSync(file.fd);
    if (!s.isFile() || s.dev !== file.dev || s.ino !== file.ino || s.size !== file.sizeBytes || s.mtimeMs !== file.mtimeMs || s.ctimeMs !== file.ctimeMs) throw failure();
  };
  for (const file of payload.files) {
    unchanged(file);
    const bytes = Buffer.alloc(file.sizeBytes);
    let offset = 0;
    while (offset < bytes.length) {
      const read = readSync(file.fd, bytes, offset, Math.min(1024 * 1024, bytes.length - offset), offset);
      if (!read) throw failure(); offset += read;
    }
    unchanged(file);
    if (file.sha256 !== undefined && createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
      throw failure('INTEGRITY');
    }
    const name = file.directory === undefined ? file.name : `${file.directory}/${file.name}`;
    archive.addFile(name, bytes); sample();
  }
  const output = archive.toBuffer(); sample();
  if (output.length > payload.maxOutputBytes || output.length > MAX_BYTES) throw failure('LIMIT_EXCEEDED');
  for (const file of payload.files) unchanged(file);
  const fd = openSync(payload.outputPath, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, output);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    try { rmSync(payload.outputPath, { force: true }); } catch { /* The parent cleans its work directory. */ }
    throw error;
  }
  return { sizeBytes: output.length, sha256: createHash('sha256').update(output).digest('hex'), peakWorkerExternalBytes, peakWorkerHeapBytes };
}
if (!isMainThread && workerData) {
  try { parentPort!.postMessage({ ok: true, result: generate(workerData as WorkerPayload) }); }
  catch (error) {
    parentPort!.postMessage({ ok: false, code: ['LIMIT_EXCEEDED', 'INTEGRITY'].includes((error as { code?: string }).code ?? '') ? (error as { code?: string }).code : 'FILE_UNAVAILABLE' });
  }
}
