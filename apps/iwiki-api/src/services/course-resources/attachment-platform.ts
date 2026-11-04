import { CourseAccess } from './access.js';
import { isPlatformAdmin } from '../platform-admin.js';
import type Database from 'better-sqlite3';
import type { RequestHandler } from 'express';
import { constants } from 'node:fs';
import { mkdir, lstat, realpath, open, rename, unlink, readdir } from 'node:fs/promises';
import { dirname, join, resolve, relative, isAbsolute, sep } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import {fileSignature} from './similarity-file.js';
import {signatureSimilarity,type DocumentSignature} from './similarity.js';
import {needsOcrFor,type CourseOcrService} from './ocr-tasks.js';
import { normalizeFileExt } from '../upload-store.js';
import { validateFileUpload } from '../upload-validation.js';
import { createCourseQueryService, readConfig } from './query.js';
import { getCourse } from './repository.js';
import type { Actor, AttachmentPlatform, CourseHost, ModuleErrorCode, OcrCoverageState, UploadRef } from './contracts.js';

const MAX_BYTES = 50 * 1024 * 1024;
const MAX_DURATION_MS = 120000;
const FILENAME = /^cr-[a-f0-9]{32}\.[a-z0-9]{1,16}$/;
// One upload per user, at most two uploads per process/root, including recreated adapters.
const activeRoots = new Map<string, Set<string>>();
const activeParts = new Set<string>();
const publicationTails=new Map<string,Promise<void>>();
async function publish<T>(root:string,fn:()=>Promise<T>):Promise<T>{
  const previous=publicationTails.get(root)??Promise.resolve();let release!:()=>void;
  const gate=new Promise<void>(r=>{release=r;}),tail=previous.then(()=>gate);
  publicationTails.set(root,tail);await previous;
  try{return await fn();}finally{release();if(publicationTails.get(root)===tail)publicationTails.delete(root);}
}
type UploadRow = { filename: string; storage_filename:string|null;content_signature:string|null;needs_ocr:number|null;course_id: string; uploader_id: string; original_name: string; mime: string; size_bytes: number; sha256: string };
function fail(code: ModuleErrorCode, retryAfterSeconds?: number): never {
  throw Object.assign(new Error('课程附件不可用'), { code, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) });
}
function inside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return !path || (!path.startsWith('..' + sep) && path !== '..' && !isAbsolute(path));
}
function assertSeparate(a: string, b: string): void {
  if (inside(a, b) || inside(b, a)) fail('PLATFORM_DEPENDENCY');
}
function originalName(value: unknown): string {
  if (typeof value !== 'string') fail('VALIDATION');
  let name: string;
  try { name = decodeURIComponent(value); } catch { fail('VALIDATION'); }
  if (!name.trim() || name !== name.trim() || name.length > 240 || Buffer.byteLength(name) > 500
    || /[\\/\u0000-\u001f\u007f]/.test(name) || /^\.+$/.test(name) || /%[a-f0-9]{2}/i.test(name)) fail('VALIDATION');
  return name;
}

/** Course originals only. Legacy public upload URLs are never imported or trusted. */
export async function createCourseAttachmentPlatform({ db, host, publicUploadRoot, publicStaticRoot, privateRoot: configuredRoot, ocr, clock = Date.now }: {
  db: Database.Database;
  host: CourseHost;
  publicUploadRoot: string;
  publicStaticRoot?: string;
  privateRoot?: string;
  ocr?: CourseOcrService;
  clock?: () => number;
}) {
  if (!constants.O_NOFOLLOW || db.name === ':memory:' && !configuredRoot) fail('PLATFORM_DEPENDENCY');
  const privateRoot = resolve((configuredRoot ?? process.env.IWIKI_COURSE_UPLOAD_DIR)?.trim() || join(dirname(db.name), 'course-uploads'));
  const publicRoots = [resolve(publicUploadRoot), ...(publicStaticRoot ? [resolve(publicStaticRoot)] : [])];
  for (const path of publicRoots) assertSeparate(privateRoot, path);
  const canonicalPublicRoot = async (path: string) => realpath(path).catch(error => {
    if ((error as {code?:string}).code === 'ENOENT') return path;
    throw error;
  });
  await mkdir(privateRoot, { recursive: true, mode: 0o700 });
  const publicReal = await Promise.all(publicRoots.map(canonicalPublicRoot));
  const privateReal = await realpath(privateRoot);
  for (const path of publicReal) assertSeparate(privateReal, path);
  const rootInfo = await lstat(privateRoot);
  if (privateReal !== privateRoot || rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) fail('PLATFORM_DEPENDENCY');
  const active = activeRoots.get(privateRoot) ?? new Set<string>();
  activeRoots.set(privateRoot, active);
  // Recover files interrupted before publication. Complete originals are never auto-deleted.
  for (const name of await readdir(privateRoot)) {
    if (!name.endsWith('.partial') || !FILENAME.test(name.slice(0, -8))) continue;
    const path = join(privateRoot, name);
    if (activeParts.has(path)) continue;
    try {
      const info = await lstat(path);
      if (info.isFile() && !info.isSymbolicLink() && clock() - info.mtimeMs > 15 * 60000) await unlink(path);
    } catch (error) { if ((error as {code?:string}).code !== 'ENOENT') throw error; }
  }
  const query = createCourseQueryService({ db, host });
  const findUpload = (filename: string) => db.prepare('SELECT * FROM course_uploads WHERE filename=?').get(filename) as UploadRow | undefined;

  async function assertRoot(): Promise<void> {
    const current = await lstat(privateRoot);
    if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== rootInfo.dev || current.ino !== rootInfo.ino
      || await realpath(privateRoot) !== privateRoot) fail('PLATFORM_DEPENDENCY');
    for (const [i, path] of publicRoots.entries()) {
      if (await canonicalPublicRoot(path) !== publicReal[i]) fail('PLATFORM_DEPENDENCY');
    }
  }
  async function courseAccess(actor: Actor, courseId: string): Promise<void> {
    const course = getCourse(db, courseId);
    if (!course) fail('NOT_FOUND');
    new CourseAccess(db,isPlatformAdmin,()=>new Date(clock())).assertCourse(actor.userId,courseId);
    await host.assertLibrary(actor, course.libraryId, 'contribute');
    await host.assertPage(actor, course.indexPageId, 'view');
    if (readConfig(db, course.libraryId)?.attachmentMode !== 'verified') fail('PLATFORM_DEPENDENCY');
  }
  async function checkFile(row: UploadRow): Promise<string> {
    if (!FILENAME.test(row.filename)||row.storage_filename&&!FILENAME.test(row.storage_filename)) fail('FILE_UNAVAILABLE');
    await assertRoot();
    const path = join(privateRoot, row.storage_filename??row.filename);
    try {
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size !== row.size_bytes || info.size > MAX_BYTES || info.size <= 0) fail('FILE_UNAVAILABLE');
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const opened = await handle.stat();
        if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size || opened.nlink !== 1) fail('FILE_UNAVAILABLE');
        const hash = createHash('sha256'), buffer = Buffer.alloc(Math.min(65536, row.size_bytes));
        let offset = 0;
        while (offset < row.size_bytes) {
          const {bytesRead} = await handle.read(buffer, 0, Math.min(buffer.length, row.size_bytes - offset), offset);
          if (!bytesRead) fail('FILE_UNAVAILABLE');
          hash.update(buffer.subarray(0, bytesRead)); offset += bytesRead;
        }
        const after = await handle.stat();
        if (hash.digest('hex') !== row.sha256 || after.size !== info.size || after.mtimeMs !== info.mtimeMs
          || after.ctimeMs !== info.ctimeMs || after.nlink !== 1) fail('FILE_UNAVAILABLE');
      } finally { await handle.close(); }
      return path;
    } catch (error) {
      if ((error as {code?:string}).code === 'PLATFORM_DEPENDENCY') throw error;
      fail('FILE_UNAVAILABLE');
    }
  }
  const parseSignature=(value:string|null):DocumentSignature|null=>{if(!value)return null;try{return JSON.parse(value) as DocumentSignature;}catch{return null;}};
  const rowOcrState=(row:UploadRow):OcrCoverageState=>ocr?ocr.stateFor(row.sha256,row.size_bytes,row.needs_ocr):(row.needs_ocr===1?'unavailable':'none');
  const platform: AttachmentPlatform = {
    async assessSimilarity(actor,upload,context){
      await courseAccess(actor,context.courseId);
      const row=findUpload(upload.filename);
      if(!row||row.uploader_id!==actor.userId||row.course_id!==context.courseId)fail('NOT_FOUND');
      const candidates=db.prepare(`SELECT u.*,r.page_id FROM course_uploads u JOIN course_resources r ON r.filename=u.filename WHERE r.course_id=? AND r.status='active' AND u.filename!=?`).all(context.courseId,row.filename) as (UploadRow&{page_id:string})[];
      const rowText=parseSignature(row.content_signature),rowOcr=ocr?.signatureFor(row.sha256,row.size_bytes)??null;
      let exact=false,similar=false,coverage=rowOcrState(row);
      const rank:Record<OcrCoverageState,number>={none:0,ok:1,pending:2,failed:3,unavailable:4};
      for(const candidate of candidates){
        try{await host.assertPage(actor,candidate.page_id,'view');}catch(e){if(['NOT_FOUND','FORBIDDEN'].includes((e as {code:string}).code))continue;throw e;}
        if(row.sha256===candidate.sha256&&row.size_bytes===candidate.size_bytes){exact=true;continue;}
        const state=rowOcrState(candidate);if(rank[state]>rank[coverage])coverage=state;
        const candText=parseSignature(candidate.content_signature);
        const candOcr=ocr?.signatureFor(candidate.sha256,candidate.size_bytes)??null;
        // 跨表示比较：文本层与 OCR 指纹任一超过阈值即视为相似；OCR 未覆盖的候选只按现有表示比较。
        for(const [a,b] of [[rowText,candText],[rowOcr,candText],[rowText,candOcr],[rowOcr,candOcr]] as Array<[DocumentSignature|null,DocumentSignature|null]>){
          if(a&&b&&signatureSimilarity(a,b)>.9){similar=true;break;}
        }
      }
      return {exact,similar,ocr:coverage};
    },
    async ocrStatus(actor,upload,context){
      return (await platform.assessSimilarity!(actor,upload,context)).ocr;
    },
    async validateContribution(actor: Actor, upload: UploadRef, context: {courseId:string}) {
      await courseAccess(actor, context.courseId);
      const row = findUpload(upload.filename);
      if (!row || row.uploader_id !== actor.userId || row.course_id !== context.courseId
        || row.original_name !== upload.originalName || row.mime !== upload.mime) fail('NOT_FOUND');
      await checkFile(row);
      return { filename: row.filename, sizeBytes: row.size_bytes, verifiedUploaderId: row.uploader_id };
    },
    async resolveAuthorized(actor: Actor, resourceId: string) {
      // This independently rechecks native document/library ACL and the server-created binding.
      const { resource } = await query.resolveDownloadResource(actor, resourceId);
      const row = findUpload(resource.filename);
      if (!row || row.course_id !== resource.courseId || row.size_bytes !== resource.sizeBytes
        || row.original_name !== resource.originalName || row.mime !== resource.mime) fail('FILE_UNAVAILABLE');
      const absolutePath = await checkFile(row);
      return { absolutePath, storageFilename:row.storage_filename??row.filename,sizeBytes: row.size_bytes, verifiedUploaderId: row.uploader_id };
    },
  };

  const uploadHandler: RequestHandler = (req, res, next) => {
    let partial: string | undefined, final: string | undefined, actorId: string | undefined;
    let acquired = false, committed = false, published = false, timeout: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const abort = () => controller.abort();
    req.once('aborted', abort);
    res.once('close', abort);
    const checkAbort = () => { if (controller.signal.aborted) fail('FILE_UNAVAILABLE'); };
    const run = async () => {
      if (!req.user) throw Object.assign(new Error('未登录'), { code: 'FORBIDDEN', httpStatus: 401 });
      const actor = { userId: req.user.id }, courseId = String(req.params.courseId);
      actorId = actor.userId;
      await courseAccess(actor, courseId);
      const name = originalName(req.headers['x-filename']);
      const mime = String(req.headers['content-type'] || 'application/octet-stream').split(';', 1)[0].trim().toLowerCase();
      if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime) || mime.startsWith('multipart/') || !validateFileUpload(name, mime).isValid) fail('VALIDATION');
      const rawExt = normalizeFileExt(name, mime);
      if (!rawExt) fail('VALIDATION');
      const ext = /^\.[a-z0-9]{1,16}$/.test(rawExt) ? rawExt : '.bin';
      const declared = req.headers['content-length'];
      if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > MAX_BYTES)) fail('LIMIT_EXCEEDED');
      if (declared === '0') fail('VALIDATION');
      if (active.has(actor.userId) || active.size >= 2) fail('RATE_LIMITED', 1);
      active.add(actor.userId); acquired = true;
      await host.runRegistrationTransaction(actor, writer => {
        const course = getCourse(db, courseId);
        if (!course) fail('NOT_FOUND');
        new CourseAccess(db,isPlatformAdmin,()=>new Date(clock())).assertCourse(actor.userId,courseId);
        writer.assertLibrary(course.libraryId, 'contribute'); writer.assertPage(course.indexPageId, 'view');
        const cutoff = clock() - 60000;
        const recent = db.prepare('SELECT created_at FROM course_upload_attempts WHERE actor_id=? AND created_at>? ORDER BY created_at').all(actor.userId, cutoff) as {created_at:number}[];
        if (recent.length >= 5) fail('RATE_LIMITED', Math.max(1, Math.ceil((recent[recent.length - 5].created_at + 60000 - clock()) / 1000)));
        db.prepare('DELETE FROM course_upload_attempts WHERE created_at<=?').run(cutoff);
        db.prepare('INSERT INTO course_upload_attempts(id,actor_id,created_at) VALUES (?,?,?)').run(randomBytes(16).toString('hex'), actor.userId, clock());
      });
      await assertRoot(); checkAbort();
      const filename = 'cr-' + randomBytes(16).toString('hex') + ext;
      partial = join(privateRoot, filename + '.partial');
      final = join(privateRoot, filename);
      activeParts.add(partial);
      const handle = await open(partial, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
      let size = 0;
      const hash = createHash('sha256');
      timeout = setTimeout(() => { controller.abort(); req.destroy(); }, MAX_DURATION_MS);
      timeout.unref();
      try {
        // Do not destroy the request iterator on overflow: send the structured 413 first.
        for await (const value of req.iterator({ destroyOnReturn: false })) {
          checkAbort();
          const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
          size += chunk.length;
          if (size > MAX_BYTES) fail('LIMIT_EXCEEDED');
          hash.update(chunk);
          let offset = 0;
          while (offset < chunk.length) {
            checkAbort();
            const {bytesWritten} = await handle.write(chunk, offset, chunk.length - offset);
            if (!bytesWritten) fail('FILE_UNAVAILABLE');
            offset += bytesWritten;
          }
        }
        checkAbort();
        if (!size) fail('VALIDATION');
        if (declared !== undefined && Number(declared) !== size) fail('VALIDATION');
        await handle.sync();
      } finally { await handle.close(); }
      await courseAccess(actor, courseId); await assertRoot(); checkAbort();
      await rename(partial, final); activeParts.delete(partial); partial = undefined; published = true;
      const digest=hash.digest('hex');
      const extraction=await fileSignature(final,name);
      const signature=extraction?.signature??null;
      const needsOcr=needsOcrFor(name,mime,extraction?.pageChars??null);
      const finalPath=final;
      await publish(privateRoot,async()=>{
      // Share only verified immutable bytes. Upload receipts remain actor/course scoped.
      const prior=db.prepare('SELECT * FROM course_uploads WHERE sha256=? AND size_bytes=? ORDER BY created_at LIMIT 1').get(digest,size) as UploadRow|undefined;
      let shared:string|null=null;
      if(prior){try{await checkFile(prior);shared=prior.storage_filename??prior.filename;}catch(e){if((e as {code:string}).code!=='FILE_UNAVAILABLE')throw e;}}
      await host.runRegistrationTransaction(actor, writer => {
        checkAbort();
        const course = getCourse(db, courseId);
        if (!course) fail('NOT_FOUND');
        new CourseAccess(db,isPlatformAdmin,()=>new Date(clock())).assertCourse(actor.userId,courseId);
        writer.assertLibrary(course.libraryId, 'contribute'); writer.assertPage(course.indexPageId, 'view');
        if (readConfig(db, course.libraryId)?.attachmentMode !== 'verified') fail('PLATFORM_DEPENDENCY');
        db.prepare('INSERT INTO course_uploads(filename,course_id,uploader_id,original_name,mime,size_bytes,sha256,created_at,storage_filename,content_signature,needs_ocr) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
          .run(filename, courseId, actor.userId, name, mime, size, digest, new Date(clock()).toISOString(),shared,signature?JSON.stringify(signature):null,needsOcr?1:0);
      });
      committed = true;
      // OCR 在受控后台任务执行；入队失败不阻断上传，状态可由 ocrStatus 查询。
      if(needsOcr)void ocr?.queueUpload(digest,size,needsOcr).catch(()=>{});
      if(shared)await unlink(finalPath);
      });
      return { filename, name, type: mime, size };
    };
    const cleanup = async () => {
      if (timeout) clearTimeout(timeout);
      req.removeListener('aborted', abort); res.removeListener('close', abort);
      try {
        for (const path of [partial, ...(published && !committed ? [final] : [])]) {
          if (path) await unlink(path).catch(error => { if ((error as {code?:string}).code !== 'ENOENT') throw error; });
        }
      } finally { if (partial) activeParts.delete(partial); if (acquired && actorId) active.delete(actorId); }
    };
    void run().then(async receipt => {
      await cleanup();
      if (!res.destroyed) res.status(201).json(receipt);
    }, async error => {
      // Release the disk artifact and admission slot before reporting an outcome.
      await cleanup();
      if (res.destroyed || res.headersSent) return;
      // Close rejected bodies after the response; never drain an unbounded hostile upload.
      if (!req.complete) { res.setHeader('Connection', 'close'); res.once('finish', () => req.destroy()); }
      const code = (error as {code?:ModuleErrorCode}).code;
      next(code && ['VALIDATION','NOT_FOUND','FORBIDDEN','RATE_LIMITED','LIMIT_EXCEEDED','FILE_UNAVAILABLE','PLATFORM_DEPENDENCY'].includes(code)
        ? error : Object.assign(new Error('课程上传失败'), {code:'FILE_UNAVAILABLE'}));
    }).catch(() => { res.destroy(); });
  };
  return { platform, privateRoot, uploadHandler };
}
