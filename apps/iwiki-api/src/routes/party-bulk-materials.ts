import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, lstat, mkdtemp, open, readFile, readdir, realpath, rm, writeFile, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { runZipWorker, type ZipFileHandle } from '../services/course-resources/zip-worker.js';
import { fail, PartyError } from '../services/party/contracts.js';

export type ExportActor = { userId: string; organizationId: string };
type Source = { name: string; sha256: string };
type Batch = {
  id: string; classId: string; label: string; revision: string; organizationId: string;
  reviewers: string[]; approved: boolean; files: Source[]; root?: string; archivedAt?: string; meetingId?: string;
};
type Status = 'queued' | 'running' | 'ready' | 'failed' | 'cancelled';
type Job = {
  id: string; actor: ExportActor; key: string; batches: Batch[]; status: Status;
  createdAt: number; expires: number; controller: AbortController; downloads: number; attempts: number[];
  directory?: string; sizeBytes?: number; archiveHash?: string; message?: string;
};

const MAX_INPUT = 20 * 1024 * 1024;
const MAX_JOBS = 12;
const MAX_WAITING = 4;
const MAX_CLASSES = 4;
const MAX_TTL = 10 * 60_000;
const TEMP_PREFIX = 'iwiki-party-export-';
const MARKER = 'iwiki party materials export\n';
const NAME = '推优材料总包.zip';
const safeId = /^[a-z0-9][a-z0-9_-]{0,79}$/;
const safeClassId = /^[a-zA-Z0-9_-]{1,80}$/;
const safeSegment = (text: string) => !!text && Buffer.byteLength(text) <= 180 &&
  !(/[\\/:*?"<>|\u0000-\u001f\u007f]/.test(text) || /^[ .]|[ .]$/.test(text) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(text));
const ownerKey = (actor: ExportActor) => JSON.stringify([actor.organizationId, actor.userId]);
const snapshotKey = (batches: Batch[]) => JSON.stringify(batches.map(batch => [
  batch.id, batch.classId, batch.label, batch.revision, batch.files.map(file => [file.name, file.sha256]),
]));

export function createPartyBulkMaterialsRouter(
  identify: (req: Request) => ExportActor, requireTeacher: (actor: ExportActor) => void,
  published?: () => Batch[],
) {
  const router = express.Router();
  const configured = process.env.IWIKI_MEETING_PHOTOS_LOCAL === '1' && process.env.IWIKI_PARTY_EXPORT_DEMO_DIR;
  const ttl = Math.max(1_000, Math.min(MAX_TTL, Number(process.env.IWIKI_PARTY_EXPORT_DEMO_TTL_MS) || MAX_TTL));
  const jobs = new Map<string, Job>();
  let running = false;
  let sweeping = false;
  let activeDownloads = 0;

  async function getBatches(): Promise<Batch[]> {
    const real = published?.() ?? [];
    if (!configured) return real;
    const root = resolve(String(configured));
    try {
      const source: unknown = JSON.parse(await readFile(join(root, 'approved.json'), 'utf8'));
      if (!Array.isArray(source) || source.length > 40) throw new Error('invalid fixture');
      return real.concat((source as Batch[]).map(batch => ({ ...batch, root })));
    } catch {
      if (!published) fail(503, '本地审核样例暂不可用。');
      return real;
    }
  }

  function permitted(actor: ExportActor, batch: Batch) {
    return batch.approved === true && batch.organizationId === actor.organizationId &&
      Array.isArray(batch.reviewers) && batch.reviewers.includes(actor.userId);
  }

  async function select(actor: ExportActor, ids: string[]) {
    requireTeacher(actor);
    const source = await getBatches();
    const batches = ids.map(id => {
      const batch = source.find(item => item.id === id);
      if (!batch || !permitted(actor, batch)) fail(403, '所选会议中有材料未获下载授权。');
      return batch;
    });
    const folders = new Set<string>();
    const classes = new Set<string>();
    let count = 0;
    for (const batch of batches) {
      const folder = batch.label.normalize('NFC').toLowerCase();
      if (!safeId.test(batch.id) || !safeClassId.test(batch.classId) || !safeId.test(batch.revision) ||
          !safeSegment(batch.label) || folders.has(folder) || classes.has(batch.classId)) fail(409, '班级或审核版本存在冲突。');
      folders.add(folder);
      classes.add(batch.classId);
      if (!Array.isArray(batch.files) || !batch.files.length) fail(409, batch.label + '缺少审核材料。');
      for (const file of batch.files) {
        if (!safeSegment(file.name) || !file.name.endsWith('.docx') || !/^[0-9a-f]{64}$/.test(file.sha256)) {
          fail(409, batch.label + '的审核清单有无效文件。');
        }
      }
      count += batch.files.length;
    }
    if (count > 20) fail(413, '所选班级的资料超过本地试用文件数上限。');
    return batches;
  }

  async function assertFresh(job: Job) {
    const current = await select(job.actor, job.batches.map(batch => batch.id));
    if (snapshotKey(current) !== job.key) fail(409, '审核版本已变化，请重新选择并生成。');
  }

  function audit(event: string, job: Job) {
    console.info('[party-material-export]', JSON.stringify({
      event, at: new Date().toISOString(), actor: job.actor.userId, organizationId: job.actor.organizationId,
      taskId: job.id, batches: job.batches.map(batch => batch.id), sizeBytes: job.sizeBytes,
    }));
  }

  async function removeArtifact(job: Job) {
    if (!job.directory) return;
    await rm(job.directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 });
    job.directory = undefined;
  }

  async function sweep() {
    if (sweeping) return;
    sweeping = true;
    try {
      for (const [id, job] of jobs) {
        if (job.downloads || job.status === 'running' || job.expires > Date.now()) continue;
        try {
          await removeArtifact(job);
          jobs.delete(id);
        } catch {
          audit('cleanup_retry', job);
        }
      }
    } finally {
      sweeping = false;
    }
  }

  async function cleanupOrphans() {
    const root = tmpdir();
    for (const name of await readdir(root)) {
      const match = /^iwiki-party-export-(\d+)-[A-Za-z0-9]{6}$/.exec(name);
      if (!match) continue;
      try {
        process.kill(Number(match[1]), 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') continue;
        const directory = join(root, name);
        try {
          const info = await lstat(directory);
          if (!info.isDirectory() || info.isSymbolicLink() || Date.now() - info.mtimeMs < MAX_TTL) continue;
          const owner = join(directory, '.owner');
          const marker = await lstat(owner);
          if (!marker.isFile() || marker.isSymbolicLink() || marker.size !== Buffer.byteLength(MARKER) ||
              await readFile(owner, 'utf8') !== MARKER) continue;
          await rm(directory, { recursive: true, force: true });
        } catch {
          // A concurrent sweep or an inaccessible directory can be retried later.
        }
      }
    }
  }

  if (configured || published) {
    setInterval(() => { void sweep(); }, Math.min(ttl, 30_000)).unref();
    const cleanOrphans = () => { void cleanupOrphans().catch(() => console.warn('[party-material-export] orphan cleanup deferred')); };
    cleanOrphans();
    setInterval(cleanOrphans, 60_000).unref();
  }

  async function build(job: Job) {
    const handles: FileHandle[] = [];
    const signal = job.controller.signal;
    try {
      await assertFresh(job);
      const files: ZipFileHandle[] = [];
      let total = 0;
      for (const batch of job.batches) {
        const root = await realpath(batch.root ?? String(configured));
        for (const file of batch.files) {
          signal.throwIfAborted();
          const path = join(root, batch.id, batch.revision, file.name);
          const descriptor = await (async () => {
            try {
              if (await realpath(path) !== path || !(await lstat(path)).isFile()) throw new Error('invalid file');
              return await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
            } catch {
              fail(409, batch.label + '缺少或无法读取「' + file.name + '」。');
            }
          })();
          handles.push(descriptor);
          const st = await descriptor.stat();
          total += st.size;
          if (!st.isFile() || !st.size) fail(409, batch.label + '存在无效材料。');
          if (total > MAX_INPUT) fail(413, '材料总大小超过 20 MB。');
          files.push({
            ...file, directory: batch.label, fd: descriptor.fd, sizeBytes: st.size,
            dev: st.dev, ino: st.ino, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs,
          });
        }
      }

      signal.throwIfAborted();
      job.directory = await mkdtemp(join(tmpdir(), TEMP_PREFIX + process.pid + '-'));
      await chmod(job.directory, 0o700);
      await writeFile(join(job.directory, '.owner'), MARKER, { flag: 'wx', mode: 0o600 });
      const outputPath = join(job.directory, 'materials.zip');
      const result = await runZipWorker({ files, outputPath }, signal, {
        timeoutMs: 60_000, maxInputBytes: MAX_INPUT, maxOutputBytes: MAX_INPUT,
      });
      await assertFresh(job);
      signal.throwIfAborted();
      job.sizeBytes = result.sizeBytes;
      job.archiveHash = result.sha256;
      job.status = 'ready';
      job.expires = Date.now() + ttl;
      audit('ready', job);
    } catch (error) {
      const code = (error as { code?: string }).code;
      job.message = signal.aborted ? '任务已取消。' : error instanceof PartyError ? error.message
        : code === 'INTEGRITY' ? '文件内容与审核版本不一致，材料包已停止生成。'
        : '打包失败，请核对材料后重试。';
      job.status = signal.aborted ? 'cancelled' : 'failed';
      try { await removeArtifact(job); } catch { audit('cleanup_retry', job); }
      audit(job.status, job);
    } finally {
      await Promise.allSettled(handles.map(handle => handle.close()));
    }
  }

  function pump() {
    if (running) return;
    const job = [...jobs.values()].find(job => job.status === 'queued' && job.expires > Date.now());
    if (!job) return;
    running = true;
    job.status = 'running';
    audit('started', job);
    void build(job).finally(() => {
      running = false;
      pump();
    });
  }

  function present(job: Job) {
    return {
      id: job.id, status: job.status, name: NAME, sizeBytes: job.sizeBytes, message: job.message,
      expiresAt: new Date(job.expires).toISOString(),
    };
  }

  function owned(id: string, actor: ExportActor) {
    const job = jobs.get(id);
    if (!job || ownerKey(job.actor) !== ownerKey(actor) || job.expires <= Date.now()) fail(404, '任务已过期或不可用。');
    return job;
  }

  const run = (action: (req: Request, res: Response, actor: ExportActor) => unknown): RequestHandler =>
    (req, res, next) => {
      Promise.resolve().then(() => {
        if (!configured && !published) fail(404, '多班材料试用未启用。');
        const actor = identify(req);
        requireTeacher(actor);
        res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
        return action(req, res, actor);
      }).catch(next);
    };

  router.get('/batches', run(async (_req, res, actor) => {
    const source = await getBatches();
    res.json(source.filter(batch => permitted(actor, batch)).sort((a, b) =>
      (b.archivedAt ?? '').localeCompare(a.archivedAt ?? '') || b.id.localeCompare(a.id)
    ).map(batch => ({
      id: batch.id, classId: batch.classId, label: batch.label, revision: batch.revision,
      archivedAt: batch.archivedAt, meetingId: batch.meetingId, count: batch.files.length,
    })));
  }));

  router.post('/jobs', express.json({ limit: '4kb' }), run(async (req, res, actor) => {
    const input: unknown = req.body?.batchIds;
    if (!Array.isArray(input) || !input.length || input.length > MAX_CLASSES || new Set(input).size !== input.length ||
        input.some(id => typeof id !== 'string' || !safeId.test(id)) || Object.keys(req.body).length !== 1) {
      fail(400, '请选择 1 至 4 个不同班级。');
    }
    const batches = await select(actor, [...input].sort());
    await sweep();
    const key = snapshotKey(batches);
    const existing = [...jobs.values()].filter(job => ownerKey(job.actor) === ownerKey(actor) && job.expires > Date.now());
    const same = existing.find(job => job.key === key && ['queued', 'running', 'ready'].includes(job.status) &&
      !job.controller.signal.aborted);
    if (same) return res.status(same.status === 'ready' ? 200 : 202).json(present(same));
    if (existing.some(job => job.status === 'queued' || job.status === 'running') ||
        existing.filter(job => job.createdAt >= Date.now() - 60_000).length >= 5 ||
        jobs.size >= MAX_JOBS || [...jobs.values()].filter(job => job.status === 'queued').length >= MAX_WAITING) {
      res.set('Retry-After', '10');
      fail(429, '打包任务较多，请稍后重试。');
    }
    const job: Job = {
      id: randomUUID(), actor, key, batches, status: 'queued',
      createdAt: Date.now(), expires: Date.now() + ttl, controller: new AbortController(), downloads: 0, attempts: [],
    };
    jobs.set(job.id, job);
    audit('submitted', job);
    res.status(202).json(present(job));
    setImmediate(pump);
  }));

  router.get('/jobs/:id', run((req, res, actor) => {
    res.json(present(owned(req.params.id, actor)));
  }));

  router.delete('/jobs/:id', run((req, res, actor) => {
    const job = owned(req.params.id, actor);
    if (job.status === 'queued') {
      job.status = 'cancelled';
      audit('cancelled', job);
    }
    if (job.status === 'running') job.controller.abort();
    res.json(present(job));
  }));

  router.get('/jobs/:id/file', run(async (req, res, actor) => {
    const job = owned(req.params.id, actor);
    if (job.status !== 'ready' || !job.directory) fail(409, '材料包尚未就绪。');
    const now = Date.now();
    let recent = 0;
    for (const previous of jobs.values()) {
      if (ownerKey(previous.actor) !== ownerKey(actor)) continue;
      previous.attempts = previous.attempts.filter(time => time > now - 60_000);
      recent += previous.attempts.length;
    }
    if (recent >= 12) {
      res.set('Retry-After', '60');
      audit('download_rate_limited', job);
      fail(429, '下载过于频繁，请稍后重试。');
    }
    if (activeDownloads >= 4 || job.downloads >= 2) {
      res.set('Retry-After', '5');
      fail(429, '同时下载的任务较多，请稍后重试。');
    }
    job.attempts.push(now);
    activeDownloads++;
    job.downloads++;
    try {
      await assertFresh(job);
      owned(req.params.id, actor);
      const path = join(job.directory, 'materials.zip');
      if ((await lstat(path)).isSymbolicLink()) fail(409, '材料包已失效，请重新生成。');
      const descriptor = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const file = await descriptor.stat();
        if (!file.isFile() || file.size !== job.sizeBytes) fail(409, '材料包已失效，请重新生成。');
        const hash = createHash('sha256');
        const buffer = Buffer.alloc(Math.min(file.size, 64 * 1024));
        for (let offset = 0; offset < file.size;) {
          if (res.destroyed) return;
          const { bytesRead } = await descriptor.read(buffer, 0, Math.min(buffer.length, file.size - offset), offset);
          if (!bytesRead) fail(409, '材料包读取不完整，请重新生成。');
          hash.update(buffer.subarray(0, bytesRead));
          offset += bytesRead;
        }
        const after = await descriptor.stat();
        if (after.mtimeMs !== file.mtimeMs || after.ctimeMs !== file.ctimeMs || hash.digest('hex') !== job.archiveHash) {
          job.expires = Date.now();
          fail(409, '材料包完整性校验失败，请重新生成。');
        }
        await assertFresh(job);
        owned(req.params.id, actor);
        if (res.destroyed) return;
        res.set({
          'Content-Type': 'application/zip', 'Content-Length': String(file.size),
          'Content-Disposition': "attachment; filename=materials.zip; filename*=UTF-8''" + encodeURIComponent(NAME),
        });
        await pipeline(descriptor.createReadStream({ start: 0, autoClose: false }), res);
        audit('sent', job);
      } finally {
        await descriptor.close();
      }
    } catch (error) {
      if (res.headersSent || res.destroyed) {
        audit('interrupted', job);
        res.destroy();
      } else {
        audit('download_denied', job);
        throw error;
      }
    } finally {
      activeDownloads--;
      job.downloads--;
    }
  }));

  return router;
}
