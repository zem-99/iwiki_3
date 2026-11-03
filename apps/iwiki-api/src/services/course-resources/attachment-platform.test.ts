import {enrollFixtureUsers,grantFixtureTeacher} from './native-test-support.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, symlinkSync, unlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import AdmZip from 'adm-zip';
import type { Course, Resource, RegisterInput } from './contracts.js';

const root = mkdtempSync(join(tmpdir(), 'iwiki-private-course-test-'));
process.env.IWIKI_DATA_DIR = join(root, 'data');
process.env.IWIKI_UPLOAD_DIR = join(root, 'public');
process.env.IWIKI_COURSE_UPLOAD_DIR = join(root, 'data', 'course-uploads');
process.env.IWIKI_ENV_FILE = join(root, 'empty.env');
writeFileSync(process.env.IWIKI_ENV_FILE, '');
const { db, initSchema } = await import('../../db/init.js');
initSchema();
const { authMiddleware } = await import('../../middleware/auth.js');
const { getUploadDir } = await import('../upload-store.js');
const { CourseHostAdapter } = await import('./host-adapter.js');
const { renderCourseIndex } = await import('./projection.js');
const { createCourseQueryService } = await import('./query.js');
const { createCourseSyncService } = await import('./sync.js');
const { createCourseRegistrationService } = await import('./registration.js');
const { createCourseMaintenanceService } = await import('./maintenance.js');
const { createCourseDownloadService } = await import('./download.js');
const { createCourseResourcesRouter } = await import('../../routes/course-resources.js');
// A missing production implementation fails as an assertion, not an import accident.
const module = await import('./attachment-platform.js').catch(() => null);
const host = new CourseHostAdapter(renderCourseIndex);
const sync = createCourseSyncService({ db, host });
const query = createCourseQueryService({ db, host });
let sequence = 0;
let now = Date.now();
for (const id of ['author', 'other', 'admin']) db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run(id, id, id);
// Bearer 不再是用户 ID：给测试角色 pin 固定会话凭证（见 testing/test-sessions.ts）
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
pinTestSessionsForAllUsers();
db.prepare("INSERT INTO platform_admins(oauth_id,added_at) VALUES ('admin','2026-10-05')").run();
db.prepare("INSERT INTO teams(id,name) VALUES ('private-team','Course tests')").run();
for (const [id, parent] of [['private-root', null], ['private-grade', 'private-root']]) {
  db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,?,?,?,?,?,?)').run(id, 'private-team', id, 'public', '2026-10-05', 'admin', parent);
}
db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids) VALUES ('private-lib','private-root','{"大一":"private-grade"}',1,'verified','["admin"]')`).run();

async function fixture() {
  enrollFixtureUsers(db);grantFixtureTeacher(db,'author','private-lib');grantFixtureTeacher(db,'other','private-lib');
  assert.ok(module, 'The real course attachment platform is implemented');
  now += 61000;
  const attachments = await module.createCourseAttachmentPlatform({ db, host, publicUploadRoot: getUploadDir(), clock: () => now });
  const registration = createCourseRegistrationService({ db, host, platform: attachments.platform, sync, clock: () => new Date(now) });
  const course = await registration.createRegisteredCourse({ userId: 'author' }, 'private-lib', { grade: '大一', name: 'Private course ' + ++sequence });
  const maintenance = createCourseMaintenanceService({ db, host, platform: attachments.platform, sync, platformReady: true });
  const download = createCourseDownloadService({ query, platform: attachments.platform, uploadRoot: attachments.privateRoot, clock: () => now });
  const app = express();
  app.use('/api/course-resources', createCourseResourcesRouter({ host, sync, registration, query, maintenance, authMiddleware, uploadHandler: attachments.uploadHandler, fileHandler: download.fileHandler, zipHandler: download.zipHandler }));
  app.use('/api/uploads/files', express.static(getUploadDir(), { fallthrough: false }));
  app.use((_req, res) => res.sendStatus(404));
  app.use((_error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.sendStatus(404));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, actor = 'author', method = 'GET', body?: unknown) => fetch(base + '/api/course-resources' + path, { method, headers: { ...(actor ? { Authorization: 'Bearer ' + actor } : {}), 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const upload = (bytes: Buffer | string, actor = 'author', courseId = course.id, name = '原始资料.txt') => fetch(base + '/api/course-resources/courses/' + encodeURIComponent(courseId) + '/uploads', { method: 'POST', headers: { ...(actor ? { Authorization: 'Bearer ' + actor } : {}), 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(name) }, body: typeof bytes === 'string' ? bytes : new Uint8Array(bytes).buffer });
  const register = async (receipt: {filename: string; name: string; type: string}, actor = 'author', courseId = course.id, extra: Partial<RegisterInput> = {}) => call('/resources', actor, 'POST', { courseId, teacherId: null, year: 2026, semester: '秋', kind: '其他', title: '资料 ' + ++sequence, sequence: null, note: '', upload: { filename: receipt.filename, originalName: receipt.name, mime: receipt.type }, idempotencyKey: 'private-' + sequence, overrideDuplicate: false, duplicateNote: '', ...extra });
  return { attachments, registration, maintenance, download, course, base, call, upload, register, close: async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); } };
}
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const tableCount = () => (db.prepare('SELECT count(*) AS n FROM course_uploads').get() as {n:number}).n;
after(() => { sync.stop(); db.close(); rmSync(root, { recursive: true, force: true }); });

test('real upload, registration, authorized original and ZIP preserve actual bytes and persistent ownership', async () => {
  const f = await fixture();
  try {
    const bytes = Buffer.from('Real HTTP bytes \u0000 课程资料 ' + 'x'.repeat(100000));
    const response = await f.upload(bytes);
    assert.equal(response.status, 201, await response.clone().text());
    const receipt = await response.json();
    assert.equal(receipt.size, bytes.length);
    assert.equal('url' in receipt, false, 'Private unregistered uploads never have public links');
    assert.equal(hash(readFileSync(join(f.attachments.privateRoot, receipt.filename))), hash(bytes));
    assert.deepEqual(db.prepare('SELECT uploader_id,course_id,size_bytes FROM course_uploads WHERE filename=?').get(receipt.filename), { uploader_id: 'author', course_id: f.course.id, size_bytes: bytes.length });
    const result = await f.register(receipt);
    assert.equal(result.status, 201, await result.clone().text());
    const { resource } = await result.json() as {resource: Resource};
    const file = await f.call(`/resources/${resource.id}/file`, 'other');
    assert.equal(file.status, 200, await file.clone().text());
    assert.equal(hash(Buffer.from(await file.arrayBuffer())), hash(bytes));
    assert.equal(file.headers.get('cache-control'), 'private, no-store');
    const zip = await f.call('/downloads/zip', 'other', 'POST', { resourceIds: [resource.id] });
    assert.equal(zip.status, 200, await zip.clone().text());
    const archive = new AdmZip(Buffer.from(await zip.arrayBuffer()));
    assert.equal(archive.getEntries().length, 1);
    assert.equal(hash(archive.getEntries()[0].getData()), hash(bytes));
    const reopened = await module!.createCourseAttachmentPlatform({ db, host, publicUploadRoot: getUploadDir(), clock: () => now });
    const resolved = await reopened.platform.resolveAuthorized({userId:'other'}, resource.id);
    assert.equal(resolved.verifiedUploaderId, 'author');
    assert.equal(resolved.sizeBytes, bytes.length);
    assert.equal(resolved.absolutePath, join(f.attachments.privateRoot, receipt.filename));
    assert.equal((await fetch(f.base + '/api/uploads/files/' + receipt.filename)).status, 404);
    assert.equal((await fetch(f.base + '/api/uploads/files/course-uploads/' + receipt.filename)).status, 404);
    assert.equal(existsSync(join(getUploadDir(), receipt.filename)), false, 'Old AI local-image resolver only reads the public root');
  } finally { await f.close(); }
});

test('uploads require native authentication and authorized enabled course before creating files', async () => {
  const f = await fixture();
  try {
    const before = tableCount(), files = readdirSync(f.attachments.privateRoot);
    assert.equal((await f.upload('bytes', '')).status, 401);
    assert.equal((await f.upload('bytes', 'not-a-user')).status, 401);
    assert.equal((await f.upload('bytes', 'author', 'unknown-course')).status, 404);
    db.prepare("UPDATE pages SET visibility='private',editor_id='author' WHERE id=?").run(f.course.indexPageId);
    db.prepare('DELETE FROM page_editors WHERE page_id=? AND user_id!=?').run(f.course.indexPageId, 'author');
    assert.equal((await f.upload('bytes', 'other')).status, 404);
    db.prepare("UPDATE pages SET visibility='public' WHERE id=?").run(f.course.indexPageId);
    db.prepare("UPDATE course_libraries SET enabled=0 WHERE id='private-lib'").run();
    assert.equal((await f.upload('bytes')).status, 404);
    db.prepare("UPDATE course_libraries SET enabled=1,attachment_mode='blocked' WHERE id='private-lib'").run();
    assert.equal((await f.upload('bytes')).status, 503);
    assert.equal(tableCount(), before);
    assert.deepEqual(readdirSync(f.attachments.privateRoot), files);
  } finally { db.prepare("UPDATE course_libraries SET enabled=1,attachment_mode='verified' WHERE id='private-lib'").run(); await f.close(); }
});

test('trusted upload provenance rejects another owner, another course, public files and forged metadata', async () => {
  const f = await fixture();
  try {
    const receipt = await (await f.upload('owner bytes')).json();
    assert.equal((await f.register(receipt, 'other')).status, 404);
    const otherCourse = await f.registration.createRegisteredCourse({userId:'author'}, 'private-lib', {grade:'大一', name:'Other ' + ++sequence});
    assert.equal((await f.register(receipt, 'author', otherCourse.id)).status, 404);
    for (const forged of [{...receipt, name:'forged.txt'}, {...receipt, type:'text/html'}, {...receipt, filename:'../private.txt'}, {...receipt, filename:'old-public.txt'}]) {
      const r = await f.register(forged);
      assert.ok([400,404].includes(r.status), `${r.status}: ${await r.text()}`);
    }
    writeFileSync(join(getUploadDir(),'old-public.txt'), 'legacy');
    assert.equal((await f.register({...receipt, filename:'old-public.txt'})).status, 404);
    const ok = await f.register(receipt);
    assert.equal(ok.status, 201, await ok.clone().text());
    const resource = (await ok.json()).resource as Resource;
    const replacement = await (await f.upload('new owner bytes')).json();
    const replaced = await f.call(`/resources/${resource.id}`, 'author', 'PATCH', { expectedVersion:1, upload:{filename:replacement.filename, originalName:replacement.name, mime:replacement.type} });
    assert.equal(replaced.status, 200, await replaced.clone().text());
    assert.equal(await (await f.call(`/resources/${resource.id}/file`)).text(), 'new owner bytes');
    const alien = await (await f.upload('other user bytes', 'other')).json();
    assert.equal((await f.call(`/resources/${resource.id}`, 'author', 'PATCH', {expectedVersion:2, upload:{filename:alien.filename, originalName:alien.name, mime:alien.type}})).status,404);
  } finally { await f.close(); }
});

test('permission revocation, removal and library disable block real original and ZIP delivery', async () => {
  const f = await fixture();
  try {
    const receipt = await (await f.upload('revocation bytes')).json();
    const resource = (await (await f.register(receipt)).json()).resource as Resource;
    assert.equal((await f.call(`/resources/${resource.id}/file`, '')).status, 401);
    db.prepare("UPDATE pages SET visibility='private',editor_id='author' WHERE id=?").run(resource.pageId);
    db.prepare('DELETE FROM page_editors WHERE page_id=? AND user_id!=?').run(resource.pageId,'author');
    assert.equal((await f.call(`/resources/${resource.id}/file`,'other')).status,404);
    assert.equal((await f.call('/downloads/zip','other','POST',{resourceIds:[resource.id]})).status,404);
    db.prepare("UPDATE pages SET visibility='public' WHERE id=?").run(resource.pageId);
    db.prepare("UPDATE course_libraries SET enabled=0 WHERE id='private-lib'").run();
    assert.equal((await f.call(`/resources/${resource.id}/file`)).status,404);
    db.prepare("UPDATE course_libraries SET enabled=1 WHERE id='private-lib'").run();
    assert.equal((await f.call(`/resources/${resource.id}`,'admin','DELETE',{expectedVersion:1,reason:'test'})).status,200);
    assert.equal((await f.call(`/resources/${resource.id}/file`)).status,404);
    assert.equal(existsSync(join(f.attachments.privateRoot,receipt.filename)),true,'Removing metadata preserves the private original');
  } finally { db.prepare("UPDATE course_libraries SET enabled=1 WHERE id='private-lib'").run(); await f.close(); }
});

test('private root overlap and symlink files fail closed', async () => {
  const f = await fixture();
  try {
    for (const privateRoot of [getUploadDir(),join(getUploadDir(),'nested'),root]) {
      await assert.rejects(module!.createCourseAttachmentPlatform({db,host,publicUploadRoot:getUploadDir(),privateRoot}));
    }
    const webRoot=join(root,'web-root');
    await assert.rejects(module!.createCourseAttachmentPlatform({db,host,publicUploadRoot:getUploadDir(),publicStaticRoot:webRoot,privateRoot:join(webRoot,'private')}));
    const linkRoot=join(root,'linked-private');symlinkSync(getUploadDir(),linkRoot);
    await assert.rejects(module!.createCourseAttachmentPlatform({db,host,publicUploadRoot:getUploadDir(),privateRoot:linkRoot}));
    const receipt=await (await f.upload('real')).json();
    const resource=(await (await f.register(receipt)).json()).resource as Resource;
    const outside=join(root,'outside.txt');writeFileSync(outside,'secret');
    unlinkSync(join(f.attachments.privateRoot,receipt.filename));symlinkSync(outside,join(f.attachments.privateRoot,receipt.filename));
    assert.equal((await f.call(`/resources/${resource.id}/file`)).status,404);
    assert.equal((await f.register(receipt)).status,404);
  } finally { await f.close(); }
});

test('50 MiB limit, unsafe names, aborted partial writes and persistent course-only upload frequency', async () => {
  const f=await fixture();
  try {
    const initial=tableCount();
    for(const name of ['../escape.txt','bad.html','%2e%2e%2fescape.txt']) assert.equal((await f.upload('invalid','author',f.course.id,name)).status,400);
    assert.equal((await f.upload('')).status,400);
    const tooLarge=await new Promise<number|undefined>((resolve,reject)=>{
      const req=httpRequest(f.base+'/api/course-resources/courses/'+f.course.id+'/uploads',{method:'POST',headers:{Authorization:'Bearer author','Content-Type':'application/octet-stream','X-Filename':'large.txt','Content-Length':String(50*1024*1024+1)}},res=>{res.resume();resolve(res.statusCode);});
      req.on('error',reject);req.flushHeaders();
    });
    assert.equal(tooLarge,413);
    assert.equal(tableCount(),initial);
    const before=readdirSync(f.attachments.privateRoot).sort();
    await new Promise<void>((resolve,reject)=>{
      const req=httpRequest(f.base+'/api/course-resources/courses/'+f.course.id+'/uploads',{method:'POST',headers:{Authorization:'Bearer author','Content-Type':'application/octet-stream','X-Filename':'aborted.txt','Content-Length':'1024'}},res=>{res.resume();reject(new Error('unexpected response '+res.statusCode));});
      req.on('error',()=>resolve());req.write(Buffer.alloc(128));setTimeout(()=>req.destroy(),30);
    });
    await new Promise(resolve=>setTimeout(resolve,60));
    assert.equal(tableCount(),initial);assert.deepEqual(readdirSync(f.attachments.privateRoot).sort(),before);
    now+=61000;
    for(let i=0;i<5;i++)assert.equal((await f.upload('limited')).status,201);
    const sixth=await f.upload('sixth');assert.equal(sixth.status,429);assert.ok(Number(sixth.headers.get('retry-after'))>0);
    const reopened=await module!.createCourseAttachmentPlatform({db,host,publicUploadRoot:getUploadDir(),clock:()=>now});
    assert.ok(reopened.platform,'Recreation must not reset the persisted attempts');
    assert.equal((await f.upload('still limited')).status,429);
    now+=61000;
    assert.equal((await f.upload(Buffer.alloc(50*1024*1024), 'author',f.course.id,'max.bin')).status,201);
  } finally { await f.close(); }
});

test('production composition enables the real private adapter and survives a server restart without changing legacy uploads', async () => {
  const {spawn}=await import('node:child_process');
  const {createServer}=await import('node:net');
  const reservation=createServer();reservation.listen(0,'127.0.0.1');await new Promise<void>(r=>reservation.once('listening',r));
  const port=(reservation.address() as AddressInfo).port;await new Promise<void>(r=>reservation.close(()=>r()));
  db.prepare("INSERT INTO users(id,name,oauth_id) VALUES ('production-author','Local HTTP test','production-author')").run();
  pinTestSessionsForAllUsers();enrollFixtureUsers(db);grantFixtureTeacher(db,'production-author','private-lib');
  const base=`http://127.0.0.1:${port}`;
  async function start(extra:Record<string,string> = {}) {
    const environment:Record<string,string>={};
    for(const key of ['PATH','HOME','USER','USERNAME','TMPDIR','TEMP','TMP','SystemRoot','SYSTEMROOT','COMSPEC','WINDIR','LANG','LC_ALL','IWIKI_DATA_DIR','IWIKI_UPLOAD_DIR','IWIKI_COURSE_UPLOAD_DIR','IWIKI_ENV_FILE']) {
      if(process.env[key]!==undefined)environment[key]=process.env[key]!;
    }
    const child=spawn(process.execPath,['--import','tsx','apps/iwiki-api/src/index.ts'],{cwd:process.cwd(),env:{...environment,PORT:String(port),NODE_ENV:'test',PLATFORM_ADMIN_OAUTH_IDS:'admin',STATIC_DIR:join(root,'no-web'),...extra},stdio:['ignore','pipe','pipe']});
    let output='';child.stdout.on('data',chunk=>{output+=String(chunk);});child.stderr.on('data',chunk=>{output+=String(chunk);});
    for(let i=0;i<200;i++){
      if(child.exitCode!==null)assert.fail('Production server exited: '+output.slice(-3000));
      const response=await fetch(base+'/api/health').catch(()=>null);
      if(response?.ok)return child;
      await new Promise(r=>setTimeout(r,30));
    }
    child.kill('SIGKILL');assert.fail('Production server did not become healthy: '+output.slice(-3000));
  }
  const stop=async(child:ReturnType<typeof spawn>)=>{if(child.exitCode!==null)return;child.kill('SIGTERM');await new Promise<void>(resolve=>child.once('exit',()=>resolve()));};
  let child=await start();
  const call=(path:string,actor='production-author',method='GET',body?:unknown)=>fetch(base+'/api'+path,{method,headers:{Authorization:'Bearer '+actor,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  try{
    const current=db.prepare("SELECT version FROM course_libraries WHERE id='private-lib'").get() as {version:number};
    const enabled=await call('/course-resources/libraries/private-lib','admin','PUT',{expectedVersion:current.version,rootSpaceId:'private-root',gradeSpaceIds:{'大一':'private-grade'},enabled:true,attachmentMode:'verified',maintainerIds:['admin']});
    assert.equal(enabled.status,200,await enabled.clone().text());
    const create=await call('/course-resources/libraries/private-lib/courses','production-author','POST',{grade:'大一',name:'Production private composition'});
    assert.equal(create.status,201,await create.clone().text());
    const course=await create.json() as Course;
    const bytes='Production-wired real attachment bytes';
    const upload=await fetch(base+'/api/course-resources/courses/'+course.id+'/uploads',{method:'POST',headers:{Authorization:'Bearer production-author','Content-Type':'application/octet-stream','X-Filename':encodeURIComponent('原文件.txt')},body:bytes});
    assert.equal(upload.status,201,await upload.clone().text());const receipt=await upload.json();
    const reg=await call('/course-resources/resources','production-author','POST',{courseId:course.id,teacherId:null,year:2026,semester:'秋',kind:'其他',title:'Production source',sequence:null,note:'',upload:{filename:receipt.filename,originalName:receipt.name,mime:receipt.type},idempotencyKey:'production-private',overrideDuplicate:false,duplicateNote:''});
    assert.equal(reg.status,201,await reg.clone().text());const resource=(await reg.json()).resource as Resource;
    assert.equal(await (await call('/course-resources/resources/'+resource.id+'/file')).text(),bytes);
    const legacy=await fetch(base+'/api/uploads/file',{method:'POST',headers:{Authorization:'Bearer production-author','Content-Type':'application/octet-stream','X-Filename':'legacy.txt'},body:'unchanged legacy bytes'});
    assert.equal(legacy.status,201);const publicReceipt=await legacy.json();
    assert.ok(publicReceipt.url.startsWith('/api/uploads/files/'));
    assert.equal(await (await fetch(base+publicReceipt.url)).text(),'unchanged legacy bytes');
    assert.equal((await fetch(base+'/api/uploads/files/'+receipt.filename)).status,404);
    for(let i=0;i<4;i++) {
      const attempt=await fetch(base+'/api/course-resources/courses/'+course.id+'/uploads',{method:'POST',headers:{Authorization:'Bearer production-author','Content-Type':'application/octet-stream','X-Filename':'frequency.txt'},body:'rate bytes'});
      assert.equal(attempt.status,201,await attempt.clone().text());
    }
    await stop(child);child=await start();
    const limitedAfterRestart=await fetch(base+'/api/course-resources/courses/'+course.id+'/uploads',{method:'POST',headers:{Authorization:'Bearer production-author','Content-Type':'application/octet-stream','X-Filename':'frequency.txt'},body:'sixth after restart'});
    assert.equal(limitedAfterRestart.status,429,await limitedAfterRestart.clone().text());
    const afterRestart=await call('/course-resources/resources/'+resource.id+'/file');
    assert.equal(afterRestart.status,200);assert.equal(await afterRestart.text(),bytes);
    const zip=await call('/course-resources/downloads/zip','production-author','POST',{resourceIds:[resource.id]});
    assert.equal(zip.status,200);assert.equal(new AdmZip(Buffer.from(await zip.arrayBuffer())).getEntries()[0].getData().toString(),bytes);
    await stop(child);child=await start({IWIKI_COURSE_UPLOAD_DIR:getUploadDir()});
    const unavailable=await call('/course-resources/resources/'+resource.id+'/file');
    assert.equal(unavailable.status,503,'Invalid private storage fails closed without stopping the host');
    const stillPublic=await fetch(base+publicReceipt.url);
    assert.equal(stillPublic.status,200);assert.equal(await stillPublic.text(),'unchanged legacy bytes');
  }finally{await stop(child);}
});

async function until(check:()=>boolean, message:string) {
  const deadline=Date.now()+3000;
  while(!check()) { if(Date.now()>deadline)assert.fail(message);await new Promise(r=>setTimeout(r,10)); }
}

test('real HTTP upload concurrency is checked before receiving bodies and revocation during upload removes partial bytes', async()=>{
  const f=await fixture();
  const held:Array<ReturnType<typeof httpRequest>>=[];
  const partials=()=>readdirSync(f.attachments.privateRoot).filter(name=>name.endsWith('.partial'));
  function hold(actor:string){
    let request!:ReturnType<typeof httpRequest>;
    const response=new Promise<{status:number;body:string}>((resolve,reject)=>{
      request=httpRequest(f.base+'/api/course-resources/courses/'+f.course.id+'/uploads',{method:'POST',headers:{Authorization:'Bearer '+actor,'Content-Type':'application/octet-stream','X-Filename':'held.txt','Content-Length':'256'}},res=>{let body='';res.on('data',chunk=>{body+=String(chunk);});res.on('end',()=>resolve({status:res.statusCode!,body}));});
      request.on('error',reject);request.write(Buffer.from('a'));held.push(request);
    });
    return {request,response};
  }
  try{
    const first=hold('author');await until(()=>partials().length===1,'First real upload starts');
    assert.equal((await f.upload('parallel','author')).status,429);
    const second=hold('other');await until(()=>partials().length===2,'Second real upload starts');
    assert.equal((await f.upload('third','admin')).status,429);
    db.prepare("UPDATE course_libraries SET enabled=0 WHERE id='private-lib'").run();
    first.request.end(Buffer.alloc(255));second.request.end(Buffer.alloc(255));
    assert.equal((await first.response).status,404);assert.equal((await second.response).status,404);
    await until(()=>partials().length===0,'Revoked uploads remove their partial files');
    db.prepare("UPDATE course_libraries SET enabled=1 WHERE id='private-lib'").run();
    assert.equal((await f.upload('recovered')).status,201,'Concurrency leases release after rejection');
  }finally{for(const req of held)req.destroy();db.prepare("UPDATE course_libraries SET enabled=1 WHERE id='private-lib'").run();await f.close();}
});

test('chunked 50 MiB overflow responds 413 and SQLite commit failure leaves no upload record or file',async()=>{
  const f=await fixture();
  try{
    const before=tableCount(),files=readdirSync(f.attachments.privateRoot).sort();
    const result=new Promise<{status:number;body:string}>((resolve,reject)=>{
      const req=httpRequest(f.base+'/api/course-resources/courses/'+f.course.id+'/uploads',{method:'POST',headers:{Authorization:'Bearer author','Content-Type':'application/octet-stream','X-Filename':'chunked.bin'}},res=>{let body='';res.on('data',chunk=>{body+=String(chunk);});res.on('end',()=>resolve({status:res.statusCode!,body}));});
      req.on('error',reject);
      void (async()=>{for(let i=0;i<50;i++){await new Promise<void>((r,j)=>req.write(Buffer.alloc(1024*1024),error=>error?j(error):r()));}req.end(Buffer.from('x'));})().catch(reject);
    });
    const overflow=await result;assert.equal(overflow.status,413,overflow.body);assert.equal(JSON.parse(overflow.body).error.code,'LIMIT_EXCEEDED');
    await until(()=>JSON.stringify(readdirSync(f.attachments.privateRoot).sort())===JSON.stringify(files),'Overflow removes partial bytes');assert.equal(tableCount(),before);
    db.exec("CREATE TRIGGER private_upload_fault BEFORE INSERT ON course_uploads WHEN NEW.uploader_id='author' BEGIN SELECT RAISE(ABORT,'private test fault'); END");
    const failed=await f.upload('rollback bytes');assert.equal(failed.status,404);assert.doesNotMatch(await failed.text(),/private test fault|course_uploads|sqlite|\/tmp\//i);
    await until(()=>JSON.stringify(readdirSync(f.attachments.privateRoot).sort())===JSON.stringify(files),'Failed SQLite commit removes the renamed file');assert.equal(tableCount(),before);
  }finally{db.exec('DROP TRIGGER IF EXISTS private_upload_fault');await f.close();}
});

test('startup removes only aged incomplete private parts while preserving originals and unknown files',async()=>{
  const f=await fixture();
  try{
    const {utimesSync}=await import('node:fs');
    const old=join(f.attachments.privateRoot,'cr-'+ 'a'.repeat(32)+'.txt.partial');
    const recent=join(f.attachments.privateRoot,'cr-'+ 'b'.repeat(32)+'.txt.partial');
    const original=join(f.attachments.privateRoot,'cr-'+ 'c'.repeat(32)+'.txt');
    const unknown=join(f.attachments.privateRoot,'unrelated.partial');
    for(const path of [old,recent,original,unknown])writeFileSync(path,'retained except old partial');
    utimesSync(old,new Date(now-20*60000),new Date(now-20*60000));
    await module!.createCourseAttachmentPlatform({db,host,publicUploadRoot:getUploadDir(),clock:()=>now});
    assert.equal(existsSync(old),false);
    for(const path of [recent,original,unknown])assert.equal(existsSync(path),true);
  }finally{await f.close();}
});

test('same-length on-disk corruption cannot masquerade as the uploaded original',async()=>{
  const f=await fixture();
  try{
    const receipt=await (await f.upload('good')).json();
    const registered=await f.register(receipt);assert.equal(registered.status,201);const resource=(await registered.json()).resource as Resource;
    writeFileSync(join(f.attachments.privateRoot,receipt.filename),'evil');
    assert.equal((await f.call(`/resources/${resource.id}/file`)).status,404);
    assert.equal((await f.register(receipt)).status,404);
  }finally{await f.close();}
});

test('master !72 image resolver can still read shared images but cannot read private course originals',async()=>{
  const f=await fixture();
  try{
    const {resolveImageToDataUrl,ImageResolveError}=await import('../agent/image-resolver.js');
    const png=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(64,7)]);
    writeFileSync(join(getUploadDir(),'shared-compatibility.png'),png);
    assert.equal((await resolveImageToDataUrl('/api/uploads/files/shared-compatibility.png',{allowRemote:false})).dataUrl,'data:image/png;base64,'+png.toString('base64'));
    const uploaded=await f.upload(png,'author',f.course.id,'private-image.png');assert.equal(uploaded.status,201);const receipt=await uploaded.json();
    const registered=await f.register(receipt);assert.equal(registered.status,201);const resource=(await registered.json()).resource as Resource;
    await assert.rejects(resolveImageToDataUrl('/api/uploads/files/'+receipt.filename,{allowRemote:false}),error=>{assert.ok(error instanceof ImageResolveError);assert.equal(error.reason,'not_found');return true;});
    await assert.rejects(resolveImageToDataUrl('/api/course-resources/resources/'+resource.id+'/file',{allowRemote:false}),error=>{assert.ok(error instanceof ImageResolveError);assert.equal(error.reason,'remote_disabled');return true;});
    const download=await f.call('/resources/'+resource.id+'/file');assert.equal(download.status,200);assert.equal(hash(Buffer.from(await download.arrayBuffer())),hash(png));
  }finally{await f.close();}
});

test('parallel identical uploads keep separate actor receipts and resources but one verified physical original',async()=>{
 const f=await fixture();try{
  const bytes='Identical synthetic course text '+String(now)+' '+ 'data structures and algorithms. '.repeat(150);
  const receipts=await Promise.all(['author','other'].map(async actor=>{const r=await f.upload(bytes,actor);assert.equal(r.status,201);return r.json();}));
  const stored=receipts.map(r=>db.prepare('SELECT filename,storage_filename FROM course_uploads WHERE filename=?').get(r.filename) as any);
  assert.equal(new Set(stored.map(r=>r.storage_filename??r.filename)).size,1);
  assert.equal(stored.filter(r=>existsSync(join(f.attachments.privateRoot,r.filename))).length,1);
  const ids:string[]=[];for(let i=0;i<2;i++){const r=await f.register(receipts[i],['author','other'][i]);assert.equal(r.status,201,await r.clone().text());ids.push((await r.json()).resource.id);}
  assert.notEqual(ids[0],ids[1]);
  for(const id of ids){const r=await f.call(`/resources/${id}/file`);assert.equal(r.status,200);assert.equal(await r.text(),bytes);}
  assert.equal((await f.register(receipts[0],'other')).status,404);
 }finally{await f.close();}
});
test('content similarity above ninety percent requires confirmation independent of different resource metadata',async()=>{
 const f=await fixture();try{
  const text='Course unique similarity test '+String(now)+'. '+'Mathematics includes calculus, limits, derivatives and integrals. '.repeat(200);
  const first=await (await f.upload(text)).json();assert.equal((await f.register(first)).status,201);
  const next=await (await f.upload(text+' A small correction.')).json();const rejected=await f.register(next);assert.equal(rejected.status,409);assert.equal((await rejected.json()).error.code,'DUPLICATE_REVIEW_REQUIRED');
  const accepted=await f.register(next,'author',f.course.id,{overrideDuplicate:true,duplicateNote:'本次补充了课程勘误说明'});assert.equal(accepted.status,201,await accepted.clone().text());
 }finally{await f.close();}
});
