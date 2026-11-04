import { constants } from 'node:fs';
import { lstat, realpath, open, mkdtemp, writeFile, readdir, readFile, rm, chmod } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Actor, AttachmentPlatform, ResourceRow, ModuleErrorCode } from './contracts.js';
import type { CourseQueryService } from './query.js';
import { runZipWorker } from './zip-worker.js';
import type { ZipWorkerOptions, ZipFileHandle } from './zip-worker.js';
export type DownloadArtifact = { path: string; downloadName: string; sizeBytes: number; dispose(): Promise<void> };
export type CourseDownloadDependencies = {
  query: Pick<CourseQueryService, 'resolveDownloadResource'>; platform: AttachmentPlatform;
  uploadRoot: string; tempRoot?: string; clock?: () => number;
  workerOptions?: ZipWorkerOptions;
};
const FILE_CAP = 50 * 1024 * 1024, ZIP_CAP = 100 * 1024 * 1024;
const PREFIX = 'iwiki-course-zip-', OWNER = 'iwiki-course-resources-v1';
const activeDirectories = new Set<string>();
const users = new Set<string>(); let globalJobs = 0;
const rates = new Map<string, number[]>();
const safeCodes = new Set<ModuleErrorCode>(['VALIDATION','NOT_FOUND','FORBIDDEN','CONFLICT','RATE_LIMITED','LIMIT_EXCEEDED','FILE_UNAVAILABLE','PLATFORM_DEPENDENCY','INTERNAL']);
function fail(code: ModuleErrorCode = 'FILE_UNAVAILABLE', retryAfterSeconds?: number): never {
  throw Object.assign(new Error('课程文件不可用'), { code, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) });
}
function abortError(): Error { return Object.assign(new Error('下载已取消'), { name: 'AbortError' }); }
function checkAbort(signal: AbortSignal): void { if (signal.aborted) throw abortError(); }
function publicError(error: unknown): Error {
  const e = error as { name?: string; code?: ModuleErrorCode; retryAfterSeconds?: number };
  if (e?.name === 'AbortError') return abortError();
  return Object.assign(new Error('课程文件不可用'), { code: safeCodes.has(e?.code!) ? e.code : 'FILE_UNAVAILABLE', ...(Number.isSafeInteger(e?.retryAfterSeconds) ? {retryAfterSeconds:e.retryAfterSeconds} : {}) });
}
function validId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !id.trim() || id.length > 1000 || /[\\/:\u0000-\u0020\u007f]/.test(id) || id === '.' || id === '..') fail('VALIDATION');
}
function selectedIds(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length) fail('VALIDATION');
  if (Buffer.byteLength(JSON.stringify(value)) > 64 * 1024) fail('LIMIT_EXCEEDED');
  for (const id of value) validId(id);
  const ids = [...new Set(value)] as string[];
  if (ids.length > 20) fail('LIMIT_EXCEEDED');
  return ids;
}
function safeName(name: string): string {
  const clean = name.normalize('NFKC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g,'_').replace(/\.{2,}/g,'_').replace(/[. ]+$/g,'');
  if (!clean || Buffer.byteLength(clean) > 240) fail('FILE_UNAVAILABLE');
  return clean;
}
function sameFile(a: Stats, b: Stats): boolean { return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs; }
function sameRegistration(a: ResourceRow, b: ResourceRow): boolean {
  return ['id','version','filename','sizeBytes','pageId','courseId','status'].every(key => a[key as keyof ResourceRow] === b[key as keyof ResourceRow]) && b.status === 'active';
}
async function interruptible<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  checkAbort(signal);
  let listener: (() => void) | undefined;
  try { return await Promise.race([promise,new Promise<never>((_,reject)=>{listener=()=>reject(abortError());signal.addEventListener('abort',listener,{once:true});if(signal.aborted)listener();})]); }
  finally { if(listener)signal.removeEventListener('abort',listener); }
}
function acquire(actor: Actor, now: number): () => void {
  for (const [id, timestamps] of rates) { const current=timestamps.filter(t=>now-t<60000);if(current.length)rates.set(id,current);else rates.delete(id); }
  if (users.has(actor.userId) || globalJobs >= 2) fail('RATE_LIMITED', 1);
  const recent = rates.get(actor.userId) ?? [];
  if (recent.length >= 2) fail('RATE_LIMITED', Math.max(1, Math.ceil((recent[0]+60000-now)/1000)));
  rates.set(actor.userId,[...recent,now]); users.add(actor.userId); globalJobs++;
  return () => { users.delete(actor.userId); globalJobs--; };
}
export function courseContentDisposition(name: string): string {
  const clean = safeName(name);
  const ascii = clean.replace(/[^\x20-\x7e]/g,'_').replace(/["\\]/g,'_');
  const encoded = encodeURIComponent(clean).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
export function createCourseDownloadService(deps: CourseDownloadDependencies) {
  const tempRoot=resolve(deps.tempRoot ?? tmpdir()), uploadRoot=resolve(deps.uploadRoot), clock=deps.clock ?? Date.now;
  type Authorized = { row:ResourceRow; path:string; storageFilename:string; handle:FileHandle; info:Stats; uploaderId:string|null; libraryId:string };
  async function pathInfo(path:string, filename:string): Promise<Stats> {
    if (!constants.O_NOFOLLOW) fail('PLATFORM_DEPENDENCY');
    if (!filename || basename(filename)!==filename || /[\\/\u0000-\u001f\u007f]/.test(filename) || filename==='.' || filename==='..' || isAbsolute(filename) || !isAbsolute(path) || basename(path)!==filename) fail();
    const rootReal=await realpath(uploadRoot);
    const rel=relative(uploadRoot,path);
    if(!rel || rel==='..' || rel.startsWith('..'+sep) || isAbsolute(rel) || resolve(path)!==path)fail();
    let current=rootReal;
    for(const [i,part] of rel.split(sep).entries()){
      current=join(current,part);const info=await lstat(current);
      if(info.isSymbolicLink() || (i<rel.split(sep).length-1 && !info.isDirectory()) || (i===rel.split(sep).length-1 && !info.isFile()))fail();
    }
    if(await realpath(path)!==join(rootReal,rel))fail();
    return lstat(path);
  }
  async function authorize(actor:Actor,id:string,signal:AbortSignal):Promise<Authorized>{
    const {resource:row,library}=await interruptible(deps.query.resolveDownloadResource(actor,id),signal);
    if(!library.enabled || library.attachmentMode!=='verified' || row.status!=='active')fail('PLATFORM_DEPENDENCY');
    const binding=await interruptible(deps.platform.resolveAuthorized(actor,id),signal);checkAbort(signal);
    const info=await pathInfo(binding.absolutePath,binding.storageFilename??row.filename);
    if(!Number.isSafeInteger(info.size) || info.size<0 || info.size>FILE_CAP)fail('LIMIT_EXCEEDED');
    const handle=await open(binding.absolutePath,constants.O_RDONLY|constants.O_NOFOLLOW);
    try{
      const actual=await handle.stat();if(!actual.isFile() || !sameFile(info,actual))fail();
      if(!sameFile(actual,await pathInfo(binding.absolutePath,binding.storageFilename??row.filename)))fail();checkAbort(signal);
      return {row:{...row},path:binding.absolutePath,storageFilename:binding.storageFilename??row.filename,handle,info:actual,uploaderId:binding.verifiedUploaderId,libraryId:library.id};
    }catch(error){await handle.close();throw error;}
  }
  async function recheck(actor:Actor,file:Authorized,signal:AbortSignal):Promise<void>{
    const {resource,library}=await interruptible(deps.query.resolveDownloadResource(actor,file.row.id),signal);
    if(!sameRegistration(file.row,resource) || library.id!==file.libraryId || !library.enabled || library.attachmentMode!=='verified')fail();
    const binding=await interruptible(deps.platform.resolveAuthorized(actor,file.row.id),signal);
    if(binding.absolutePath!==file.path || (binding.storageFilename??resource.filename)!==file.storageFilename || binding.verifiedUploaderId!==file.uploaderId)fail();
    const current=await pathInfo(binding.absolutePath,file.storageFilename);
    if(!sameFile(file.info,current) || !sameFile(file.info,await file.handle.stat()))fail();
    file.row.downloadName=safeName(resource.downloadName);checkAbort(signal);
  }
  async function allocate():Promise<string>{
    const dir=await mkdtemp(join(tempRoot,PREFIX));activeDirectories.add(dir);
    try{await chmod(dir,0o700);await writeFile(join(dir,'.owner'),OWNER,{flag:'wx',mode:0o600});return dir;}
    catch(error){activeDirectories.delete(dir);await rm(dir,{recursive:true,force:true});throw error;}
  }
  function artifact(dir:string,path:string,name:string,sizeBytes:number):DownloadArtifact{
    let disposal:Promise<void>|undefined;
    return {path,downloadName:safeName(name),sizeBytes,dispose(){return disposal??=(async()=>{await rm(dir,{recursive:true,force:true});activeDirectories.delete(dir);})();}};
  }
  async function cleanupStaleArtifacts():Promise<void>{
    for(const name of await readdir(tempRoot)){
      if(!/^iwiki-course-zip-[A-Za-z0-9]{6}$/.test(name))continue;
      const path=join(tempRoot,name);if(activeDirectories.has(path))continue;
      try{const info=await lstat(path);if(!info.isDirectory() || info.isSymbolicLink() || clock()-info.mtimeMs<=15*60000)continue;
        const owner=await lstat(join(path,'.owner'));if(!owner.isFile() || owner.isSymbolicLink() || owner.size!==Buffer.byteLength(OWNER) || await readFile(join(path,'.owner'),'utf8')!==OWNER)continue;
        await rm(path,{recursive:true,force:true});
      }catch(error){if((error as {code?:string}).code!=='ENOENT')throw publicError(error);}
    }
  }
  async function downloadResource(actor:Actor,resourceId:string,signal:AbortSignal):Promise<DownloadArtifact>{
    validId(resourceId);checkAbort(signal);let file:Authorized|undefined,dir:string|undefined;
    try{
      file=await authorize(actor,resourceId,signal);dir=await allocate();const path=join(dir,'file');
      const output=await open(path,'wx',0o600);
      try{
        const buffer=Buffer.alloc(Math.min(1024*1024,Math.max(1,file.info.size)));let offset=0;
        while(offset<file.info.size){checkAbort(signal);const {bytesRead}=await file.handle.read(buffer,0,Math.min(buffer.length,file.info.size-offset),offset);if(!bytesRead)fail();
          let written=0;while(written<bytesRead){checkAbort(signal);const {bytesWritten}=await output.write(buffer,written,bytesRead-written,offset+written);if(!bytesWritten)fail();written+=bytesWritten;}offset+=bytesRead;
        }
      }finally{await output.close();}
      await recheck(actor,file,signal);return artifact(dir,path,file.row.downloadName,file.info.size);
    }catch(error){if(dir){await rm(dir,{recursive:true,force:true});activeDirectories.delete(dir);}throw publicError(error);}
    finally{await file?.handle.close();}
  }
  function entryNames(files:Authorized[]):string[]{
    const names=files.map(f=>safeName(f.row.downloadName));const counts=new Map<string,number>();for(const n of names)counts.set(n,(counts.get(n)??0)+1);
    const used=new Set<string>();
    const result:string[]=new Array(files.length);
    const order=files.map((_,i)=>i).sort((a,b)=>files[a].row.id<files[b].row.id?-1:files[a].row.id>files[b].row.id?1:0);
    for(const i of order){let name=names[i];
      if(counts.get(name)!>1){const ext=extname(name),id=files[i].row.id;let suffix=id.replace(/[^A-Za-z0-9_-]/g,'_');if(suffix!==id || suffix.length>40)suffix=createHash('sha256').update(id).digest('hex').slice(0,16);name=name.slice(0,name.length-ext.length)+'_'+suffix+ext;}
      if(used.has(name)){const ext=extname(name);name=name.slice(0,name.length-ext.length)+'_'+createHash('sha256').update(files[i].row.id).digest('hex').slice(0,16)+ext;}
      if(used.has(name))fail();used.add(name);result[i]=safeName(name);
    }
    return result;
  }
  async function createResourceZip(actor:Actor,resourceIds:string[],callerSignal:AbortSignal):Promise<DownloadArtifact>{
    const ids=selectedIds(resourceIds);checkAbort(callerSignal);const release=acquire(actor,clock());let dir:string|undefined;const files:Authorized[]=[];
    const controller=new AbortController(),signal=controller.signal;let timedOut=false;
    const forwardAbort=()=>controller.abort();callerSignal.addEventListener('abort',forwardAbort,{once:true});if(callerSignal.aborted)forwardAbort();
    const deadline=setTimeout(()=>{timedOut=true;controller.abort();},Math.min(120000,Math.max(1,deps.workerOptions?.timeoutMs??120000)));
    try{
      let total=0;for(const id of ids){checkAbort(signal);const file=await authorize(actor,id,signal);files.push(file);total+=file.info.size;if(total>ZIP_CAP)fail('LIMIT_EXCEEDED');}
      dir=await allocate();const path=join(dir,'archive.zip'), names=entryNames(files);
      const handles:ZipFileHandle[]=files.map((f,i)=>({fd:f.handle.fd,name:names[i],sizeBytes:f.info.size,dev:f.info.dev,ino:f.info.ino,mtimeMs:f.info.mtimeMs,ctimeMs:f.info.ctimeMs}));
      const result=await runZipWorker({outputPath:path,files:handles},signal,deps.workerOptions);
      for(const file of files){const previousName=safeName(file.row.downloadName);await recheck(actor,file,signal);if(file.row.downloadName!==previousName)fail('CONFLICT');}
      const output=await lstat(path);if(!output.isFile() || output.isSymbolicLink() || output.size!==result.sizeBytes)fail();if(output.size>ZIP_CAP)fail('LIMIT_EXCEEDED');
      checkAbort(signal);return artifact(dir,path,'课程资料.zip',output.size);
    }catch(error){if(dir){await rm(dir,{recursive:true,force:true});activeDirectories.delete(dir);}if(timedOut&&!callerSignal.aborted)fail();throw publicError(error);}
    finally{clearTimeout(deadline);callerSignal.removeEventListener('abort',forwardAbort);try{await Promise.all(files.map(f=>f.handle.close()));}finally{release();}}
  }
  function handler(zip:boolean):RequestHandler{
    return (req,res,next)=>{
      const controller=new AbortController();const onAbort=()=>controller.abort();
      req.once('aborted',onAbort);res.once('close',onAbort);
      let generated:DownloadArtifact|undefined;
      const run=async()=>{
        if(!req.user)throw Object.assign(new Error('未登录'),{code:'FORBIDDEN',httpStatus:401});
        const actor={userId:req.user.id};
        if(zip){const body=req.body;if(!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).some(k=>k!=='resourceIds') || !('resourceIds' in body))fail('VALIDATION');generated=await createResourceZip(actor,body.resourceIds,controller.signal);}
        else generated=await downloadResource(actor,String(req.params.resourceId),controller.signal);
        checkAbort(controller.signal);res.setHeader('Content-Disposition',courseContentDisposition(generated.downloadName));res.setHeader('Content-Type','application/octet-stream');res.setHeader('Content-Length',String(generated.sizeBytes));res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
        await new Promise<void>((resolve,reject)=>res.sendFile(generated!.path,{acceptRanges:false,cacheControl:false},error=>error?reject(error):resolve()));
      };
      void run().catch(error=>{if(res.headersSent || res.destroyed){res.destroy();return;}if((error as {name?:string}).name==='AbortError'){res.destroy();return;}next(error);}).finally(async()=>{req.removeListener('aborted',onAbort);res.removeListener('close',onAbort);await generated?.dispose();}).catch(()=>{res.destroy();});
    };
  }
  return {downloadResource,createResourceZip,cleanupStaleArtifacts,fileHandler:handler(false),zipHandler:handler(true)};
}
export type CourseDownloadService=ReturnType<typeof createCourseDownloadService>;
