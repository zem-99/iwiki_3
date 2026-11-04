import {enrollFixtureUsers,grantFixtureTeacher} from './native-test-support.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat, symlink, readdir, truncate, rename, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import AdmZip from 'adm-zip';
import type { ResourceRow, LibraryDto, Actor } from './contracts.js';
const signal = () => new AbortController().signal;
async function fixture() {
  const root = await mkdtemp(join(tmpdir(),'t7-download-')); const uploads = join(root,'uploads'), temps = join(root,'temps');
  await mkdir(uploads); await mkdir(temps);
  const actor = {userId:root};
  const library:LibraryDto = {id:'library',rootSpaceId:'root',gradeSpaceIds:{大一:'g1'},enabled:true,attachmentMode:'verified',version:1};
  const rows = new Map<string,ResourceRow>(); let denied = false;
  const deps = {
    uploadRoot: uploads, tempRoot: temps,
    query: { async resolveDownloadResource(_a:Actor,id:string) {
      if(denied || !rows.has(id)) throw Object.assign(new Error('private title /private/path'),{code:'NOT_FOUND'});
      return {resource:{...rows.get(id)!},library:{...library}};
    }},
    platform: { async resolveAuthorized(_a:Actor,id:string) { const r = rows.get(id)!; return {absolutePath:join(uploads,r.filename),sizeBytes:r.sizeBytes,verifiedUploaderId:actor.userId}; }, async validateContribution(){throw new Error('unused');} }
  };
  async function add(id:string, bytes:Buffer|string='synthetic original', name='课程_2026秋_其他_讲义.txt') {
    await writeFile(join(uploads,id+'.txt'),bytes);
    rows.set(id,{id,filename:id+'.txt',duplicateKey:'',courseId:'c',pageId:'p'+id,teacherId:null,year:2026,semester:'秋',kind:'其他',title:'讲义',sequence:null,note:'',originalName:'讲义.txt',mime:'text/plain',sizeBytes:Buffer.byteLength(bytes),downloadName:name,contributorId:actor.userId,createdAt:'2026-10-03T00:00:00Z',version:1,status:'active'});
  }
  return {root,uploads,temps,actor,rows,deps,add,deny(){denied=true;},async close(){await rm(root,{recursive:true,force:true});}};
}
async function service(f:Awaited<ReturnType<typeof fixture>>, extra = {}) {
  return (await import('./download.js')).createCourseDownloadService({...f.deps,...extra});
}
test('zip_limits_use_unique_ids_and_actual_bytes',async()=>{
  const f=await fixture();try {
    for(let n=0;n<21;n++) await f.add('r'+n);
    const s=await service(f);
    await assert.rejects(s.createResourceZip(f.actor,Array.from({length:21},(_,n)=>'r'+n),signal()),{code:'LIMIT_EXCEEDED'});
    const a=await s.createResourceZip(f.actor,['r0','r0','r1'],signal());
    assert.equal(new AdmZip(a.path).getEntries().length,2);assert.ok((await stat(a.path)).size>0);
    await a.dispose();await a.dispose();await assert.rejects(stat(a.path),{code:'ENOENT'});
    assert.deepEqual(await readdir(f.temps),[]);
  } finally {await f.close();}
});
test('actual_stat_enforces_50MiB_per_file_and_100MiB_total',async()=>{
  const f=await fixture();try {
    await f.add('r'); await truncate(join(f.uploads,'r.txt'),50*1024*1024+1); f.rows.get('r')!.sizeBytes=1;
    const s=await service(f);
    await assert.rejects(s.downloadResource(f.actor,'r',signal()),{code:'LIMIT_EXCEEDED'});
    await assert.rejects(s.createResourceZip(f.actor,['r'],signal()),{code:'LIMIT_EXCEEDED'});
    for(const id of ['a','b','c']) {await f.add(id);await truncate(join(f.uploads,id+'.txt'), id==='c'?1:50*1024*1024);}
    await assert.rejects(s.createResourceZip({userId:'total-'+f.root},['a','b','c'],signal()),{code:'LIMIT_EXCEEDED'});
    assert.deepEqual(await readdir(f.temps),[]);
  }finally{await f.close();}
});
test('unsafe_files_and_external_ids_are_rejected_without_path_disclosure',async()=>{
  const f=await fixture();try{
    await f.add('r');const s=await service(f);
    for(const filename of ['../r.txt','/tmp/r.txt','sub/r.txt','sub\\r.txt']) {
      f.rows.get('r')!.filename=filename;
      await assert.rejects(s.downloadResource(f.actor,'r',signal()),e=>{assert.equal((e as any).code,'FILE_UNAVAILABLE');assert.ok(!(e as Error).message.includes(f.root));return true;});
    }
    f.rows.get('r')!.filename='r.txt';await rm(join(f.uploads,'r.txt'));await symlink('/etc/hosts',join(f.uploads,'r.txt'));
    await assert.rejects(s.createResourceZip(f.actor,['r'],signal()),{code:'FILE_UNAVAILABLE'});
    await rm(join(f.uploads,'r.txt'));await mkdir(join(f.uploads,'r.txt'));
    await assert.rejects(s.downloadResource(f.actor,'r',signal()),{code:'FILE_UNAVAILABLE'});
    for(const id of ['https://example.com/file','../r','', 'r'.repeat(1001)])await assert.rejects(s.downloadResource(f.actor,id,signal()),{code:'VALIDATION'});
  }finally{await f.close();}
});
test('nested_platform_layout_is_allowed_but_symlink_parent_and_outside_paths_fail',async()=>{
  const f=await fixture();try{
    await f.add('r');await mkdir(join(f.uploads,'nested'));await rename(join(f.uploads,'r.txt'),join(f.uploads,'nested','r.txt'));
    f.deps.platform.resolveAuthorized=async()=>({absolutePath:join(f.uploads,'nested','r.txt'),sizeBytes:18,verifiedUploaderId:f.actor.userId});
    const s=await service(f);const a=await s.downloadResource(f.actor,'r',signal());assert.equal(await readFile(a.path,'utf8'),'synthetic original');await a.dispose();
    await rename(join(f.uploads,'nested'),join(f.root,'outside'));await symlink(join(f.root,'outside'),join(f.uploads,'nested'));
    await assert.rejects(s.downloadResource(f.actor,'r',signal()),{code:'FILE_UNAVAILABLE'});
    f.deps.platform.resolveAuthorized=async()=>({absolutePath:join(f.root,'outside','r.txt'),sizeBytes:18,verifiedUploaderId:f.actor.userId});
    await assert.rejects(s.downloadResource(f.actor,'r',signal()),{code:'FILE_UNAVAILABLE'});
  }finally{await f.close();}
});
test('zip_rechecks_permission_version_binding_and_live_identity_before_delivery',async()=>{
  for(const mutation of ['denied','version','filename','pageId','courseId','remove','delete','replace','growth','readFailure']){
    const f=await fixture();try{
      await f.add('r');let calls=0;const resolve=f.deps.query.resolveDownloadResource;
      f.deps.query.resolveDownloadResource=async(a,id)=>{
        if(++calls===2){
          if(mutation==='denied')f.deny();
          else if(mutation==='version')f.rows.get('r')!.version++;
          else if(mutation==='filename')f.rows.get('r')!.filename='changed.txt';
          else if(mutation==='pageId')f.rows.get('r')!.pageId='different';
          else if(mutation==='courseId')f.rows.get('r')!.courseId='different';
          else if(mutation==='remove')f.rows.delete('r');
          else if(mutation==='delete')await rm(join(f.uploads,'r.txt'));
          else if(mutation==='replace'){await rename(join(f.uploads,'r.txt'),join(f.uploads,'old'));await writeFile(join(f.uploads,'r.txt'),'synthetic original');}
          else if(mutation==='growth')await writeFile(join(f.uploads,'r.txt'),'larger changed original');
          else throw new Error('private title /private/path');
        }return resolve(a,id);
      };
      const s=await service(f);await assert.rejects(s.createResourceZip(f.actor,['r'],signal()),e=>{assert.ok(!(e as Error).message.includes('private'));return true;});
      assert.deepEqual(await readdir(f.temps),[],mutation);
    }finally{await f.close();}
  }
});
test('single_file_is_complete_current_name_and_disposed_after_failure_or_success',async()=>{
  const f=await fixture();try{
    await f.add('r');const s=await service(f);const a=await s.downloadResource(f.actor,'r',signal());
    assert.equal(a.downloadName,'课程_2026秋_其他_讲义.txt');assert.equal(await readFile(a.path,'utf8'),'synthetic original');assert.equal(a.sizeBytes,18);
    await a.dispose();assert.deepEqual(await readdir(f.temps),[]);
    f.deny();await assert.rejects(s.downloadResource(f.actor,'r',signal()),{code:'NOT_FOUND'});assert.deepEqual(await readdir(f.temps),[]);
  }finally{await f.close();}
});
test('same_name_entries_are_stable_unique_and_have_no_directory_paths',async()=>{
  const f=await fixture();try{
    await f.add('r1','one');await f.add('r2','two');const s=await service(f);const a=await s.createResourceZip(f.actor,['r2','r1'],signal());
    const entries=new AdmZip(a.path).getEntries();assert.equal(entries.length,2);assert.equal(new Set(entries.map(e=>e.entryName)).size,2);
    assert.ok(entries.every(e=>!/[\\/]/.test(e.entryName)));assert.ok(entries.some(e=>e.entryName.endsWith('_r1.txt')));assert.ok(entries.some(e=>e.entryName.endsWith('_r2.txt')));
    assert.deepEqual(entries.map(e=>e.getData().toString()).sort(),['one','two']);await a.dispose();
  }finally{await f.close();}
});
test('zip_rate_has_retry_after_and_resets_after_60_seconds',async()=>{
  const f=await fixture();try{
    await f.add('r');let now=0;const s=await service(f,{clock:()=>now});
    for(let n=0;n<2;n++){const a=await s.createResourceZip(f.actor,['r'],signal());await a.dispose();}
    await assert.rejects(s.createResourceZip(f.actor,['r'],signal()),{code:'RATE_LIMITED',retryAfterSeconds:60});now=60000;
    const a=await s.createResourceZip(f.actor,['r'],signal());await a.dispose();
  }finally{await f.close();}
});
test('zip_user1_global2_concurrency_and_abort_release_slots',async()=>{
  const f=await fixture();try{
    await f.add('r');let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});const original=f.deps.query.resolveDownloadResource;
    f.deps.query.resolveDownloadResource=async(a,id)=>{await gate;return original(a,id);};const s=await service(f);
    const c1=new AbortController(),c2=new AbortController();const p1=s.createResourceZip(f.actor,['r'],c1.signal);const p2=s.createResourceZip({userId:'other-'+f.root},['r'],c2.signal);
    await assert.rejects(s.createResourceZip(f.actor,['r'],signal()),{code:'RATE_LIMITED'});
    await assert.rejects(s.createResourceZip({userId:'third-'+f.root},['r'],signal()),{code:'RATE_LIMITED'});
    c1.abort();c2.abort();release();await assert.rejects(p1,{name:'AbortError'});await assert.rejects(p2,{name:'AbortError'});
    const a=await s.createResourceZip({userId:'third-'+f.root},['r'],signal());await a.dispose();assert.deepEqual(await readdir(f.temps),[]);
  }finally{await f.close();}
});
test('immediate_abort_creates_no_temporary_artifact',async()=>{
  const f=await fixture();try{await f.add('r');const s=await service(f);const c=new AbortController();c.abort();await assert.rejects(s.createResourceZip(f.actor,['r'],c.signal),{name:'AbortError'});await assert.rejects(s.downloadResource(f.actor,'r',c.signal),{name:'AbortError'});assert.deepEqual(await readdir(f.temps),[]);}finally{await f.close();}
});
test('stale_cleanup_only_removes_marked_owned_old_directories',async()=>{
  const f=await fixture();try{
    const s=await service(f);await f.add('r');const a=await s.downloadResource(f.actor,'r',signal());
    const own=join(f.temps,(await readdir(f.temps))[0]);
    for(const name of ['unrelated','iwiki-course-zip-abcdef']){await mkdir(join(f.temps,name));await writeFile(join(f.temps,name,'keep'),'unrelated');await utimes(join(f.temps,name),new Date(0),new Date(0));}
    await utimes(own,new Date(0),new Date(0));await s.cleanupStaleArtifacts();assert.ok((await readdir(f.temps)).includes(own.split('/').pop()!),'active artifact preserved');
    await a.dispose();await mkdir(own);await writeFile(join(own,'.owner'),'iwiki-course-resources-v1');await utimes(own,new Date(0),new Date(0));
    await s.cleanupStaleArtifacts();assert.deepEqual((await readdir(f.temps)).sort(),['iwiki-course-zip-abcdef','unrelated']);
  }finally{await f.close();}
});

test('platform_reauthorization_rejects_revocation_path_or_uploader_change',async()=>{
  for(const mutation of ['permission','path','uploader']){
    const f=await fixture();try{
      await f.add('r');let calls=0;const original=f.deps.platform.resolveAuthorized;
      f.deps.platform.resolveAuthorized=async(a,id)=>{const value=await original(a,id);if(++calls===2){if(mutation==='permission')throw Object.assign(new Error('secret title'),{code:'FORBIDDEN'});if(mutation==='path')value.absolutePath=join(f.uploads,'other.txt');if(mutation==='uploader')value.verifiedUploaderId='changed';}return value;};
      const s=await service(f);await assert.rejects(s.downloadResource(f.actor,'r',signal()));assert.deepEqual(await readdir(f.temps),[]);
    }finally{await f.close();}
  }
});
test('cancel_timeout_crash_cleanup_release_resources_at_service_boundary',async()=>{
  const f=await fixture();try{
    await f.add('r');
    for(const mode of ['abort','timeout','crash','exit']){
      let workerStarted!:()=>void;const started=new Promise<void>(r=>workerStarted=r);
      const s=await service(f,{workerOptions:{timeoutMs:mode==='timeout'?20:120000,workerFactory(){workerStarted();return new Worker(mode==='crash'?'throw Error("private file")':mode==='exit'?'':'setInterval(()=>{},1000)',{eval:true});}}});
      const c=new AbortController();const p=s.createResourceZip({userId:mode+f.root},['r'],c.signal);await started;if(mode==='abort')c.abort();await assert.rejects(p,mode==='abort'?{name:'AbortError'}:{code:'FILE_UNAVAILABLE'});
      assert.deepEqual(await readdir(f.temps),[],mode);
    }
    const s=await service(f);const a=await s.createResourceZip({userId:'recovered'+f.root},['r'],signal());await a.dispose();
  }finally{await f.close();}
});
test('binary_handlers_validate_direct_delegation_send_names_and_dispose_on_finish_or_close',async()=>{
  const f=await fixture();const server=createServer();try{
    await f.add('r');const s=await service(f);const app=express();app.use(express.json({limit:'64kb'}));app.use((req,_res,next)=>{req.user={id:f.actor.userId} as any;next();});
    app.get('/file/:resourceId',s.fileHandler);app.post('/zip',s.zipHandler);app.use((e:any,_req:any,res:any,_next:any)=>res.status(e.code==='LIMIT_EXCEEDED'?413:e.code==='RATE_LIMITED'?429:400).json({error:{code:e.code,message:e.message}}));
    server.on('request',app);server.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+ (server.address() as any).port;
    const response=await fetch(base+'/file/r');assert.equal(response.status,200);assert.equal(await response.text(),'synthetic original');assert.equal(response.headers.get('content-length'),'18');assert.ok(response.headers.get('content-disposition')?.includes("filename*=UTF-8''"));assert.equal(response.headers.get('cache-control'),'private, no-store');
    for(const body of [{resourceIds:['r'],absolutePath:'/private'}, {resourceIds:['https://external/file']},{resourceIds:[]}, {resourceIds:'r'}]){const r=await fetch(base+'/zip',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,400);assert.equal((await r.json() as any).error.code,'VALIDATION');}
    const zip=await fetch(base+'/zip',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({resourceIds:Array(21).fill('r')})});assert.equal(zip.status,200);assert.equal(new AdmZip(Buffer.from(await zip.arrayBuffer())).getEntries().length,1);
    await new Promise(r=>setTimeout(r,50));assert.deepEqual(await readdir(f.temps),[]);
    await f.add('large',Buffer.alloc(5*1024*1024,1));
    await new Promise<void>((resolve,reject)=>{const req=request(base+'/file/large',res=>{res.once('data',()=>{res.destroy();req.destroy();resolve();});});req.on('error',reject);req.end();});
    await new Promise(r=>setTimeout(r,100));assert.deepEqual(await readdir(f.temps),[]);
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await f.close();}
});
test('parent_deadline_cancels_stalled_authorization_and_releases_slot',async()=>{
  const f=await fixture();try{
    await f.add('r');const original=f.deps.query.resolveDownloadResource;
    f.deps.query.resolveDownloadResource=async()=>new Promise(()=>{});
    const s=await service(f,{workerOptions:{timeoutMs:20}});
    const result=await Promise.race([s.createResourceZip(f.actor,['r'],signal()).then(()=> 'artifact',e=>(e as any).code),new Promise(r=>setTimeout(()=>r('stalled'),200))]);
    assert.equal(result,'FILE_UNAVAILABLE');assert.deepEqual(await readdir(f.temps),[]);
    f.deps.query.resolveDownloadResource=original;const recovered=await service(f);const a=await recovered.createResourceZip(f.actor,['r'],signal());await a.dispose();
  }finally{await f.close();}
});
test('zip_rejects_changed_derived_name_instead_of_delivering_stale_entries',async()=>{
  const f=await fixture();try{
    await f.add('r');let calls=0;const original=f.deps.query.resolveDownloadResource;
    f.deps.query.resolveDownloadResource=async(a,id)=>{if(++calls===2)f.rows.get(id)!.downloadName='新课程_2026秋_其他_讲义.txt';return original(a,id);};
    const s=await service(f);await assert.rejects(s.createResourceZip(f.actor,['r'],signal()),{code:'CONFLICT'});assert.deepEqual(await readdir(f.temps),[]);
  }finally{await f.close();}
});
test('real_T4_query_and_host_preserve_fail_closed_mode_and_recheck_native_access',async()=>{
  const f=await fixture();try{
    process.env.IWIKI_DATA_DIR=join(f.root,'db');process.env.IWIKI_UPLOAD_DIR=f.uploads;process.env.IWIKI_ENV_FILE=join(f.root,'empty.env');await writeFile(process.env.IWIKI_ENV_FILE,'');
    const {db,initSchema}=await import('../../db/init.js');initSchema();
    const {CourseHostAdapter}=await import('./host-adapter.js');const {renderCourseIndex}=await import('./projection.js');const {createCourseRegistrationService}=await import('./registration.js');const {createCourseQueryService}=await import('./query.js');
    for(const id of ['t7-author','t7-reader'])db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run(id,id,id);
    db.prepare("INSERT INTO teams(id,name) VALUES ('t7-team','Synthetic')").run();
    for(const [id,parent] of [['t7-root',null],['t7-g1','t7-root']])db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,?,?,?,?,?,?)').run(id,'t7-team',id,'public','2026-10-04','t7-author',parent);
    db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids) VALUES ('t7-lib','t7-root','{"大一":"t7-g1"}',1,'verified','[]')`).run();
    enrollFixtureUsers(db);grantFixtureTeacher(db,'t7-author','t7-lib');
    await f.add('synthetic');const host=new CourseHostAdapter(renderCourseIndex),query=createCourseQueryService({db,host});
    const platform={async validateContribution(a:Actor,u:any){return {filename:u.filename,sizeBytes:18,verifiedUploaderId:a.userId};},async resolveAuthorized(){return {absolutePath:join(f.uploads,'synthetic.txt'),sizeBytes:18,verifiedUploaderId:'t7-author'};}};
    const registration=createCourseRegistrationService({db,host,platform,sync:{async syncCourseIndex(){return 'pending' as const;}}});
    const course=await registration.createRegisteredCourse({userId:'t7-author'},'t7-lib',{grade:'大一',name:'Synthetic T7 course'});
    const {resource}=await registration.registerResource({userId:'t7-author'},{courseId:course.id,teacherId:null,year:2026,semester:'秋',kind:'其他',title:'合成原文',sequence:null,note:'',upload:{filename:'synthetic.txt',originalName:'original.txt',mime:'text/plain'},idempotencyKey:'t7-key',overrideDuplicate:false,duplicateNote:''});
    const {createCourseDownloadService}=await import('./download.js');const reader={userId:'t7-reader'};
    const s=createCourseDownloadService({query,platform,uploadRoot:f.uploads,tempRoot:f.temps});const a=await s.downloadResource(reader,resource.id,signal());assert.match(a.downloadName,/Synthetic T7 course/);assert.equal(await readFile(a.path,'utf8'),'synthetic original');await a.dispose();
    db.prepare("UPDATE course_libraries SET attachment_mode='blocked' WHERE id='t7-lib'").run();await assert.rejects(s.downloadResource(reader,resource.id,signal()),{code:'PLATFORM_DEPENDENCY'});db.prepare("UPDATE course_libraries SET attachment_mode='verified' WHERE id='t7-lib'").run();
    let calls=0;const guardedQuery={async resolveDownloadResource(actor:Actor,id:string){if(++calls===2){db.prepare("UPDATE pages SET visibility='private',editor_id='t7-author' WHERE id=?").run(resource.pageId);db.prepare('DELETE FROM page_editors WHERE page_id=? AND user_id!=?').run(resource.pageId,'t7-author');}return query.resolveDownloadResource(actor,id);}};
    const guarded=createCourseDownloadService({query:guardedQuery,platform,uploadRoot:f.uploads,tempRoot:f.temps});await assert.rejects(guarded.createResourceZip(reader,[resource.id],signal()),{code:'NOT_FOUND'});assert.deepEqual(await readdir(f.temps),[]);
    db.close();
  }finally{await f.close();}
});
test('secondary_entry_name_collisions_are_stable_when_selection_order_changes',async()=>{
  const f=await fixture();try{
    await f.add('r1','one','课程.txt');await f.add('r2','two','课程.txt');await f.add('r3','three','课程_r1.txt');const s=await service(f);
    const first=await s.createResourceZip(f.actor,['r1','r2','r3'],signal());const second=await s.createResourceZip(f.actor,['r3','r2','r1'],signal());
    const names=(path:string)=>Object.fromEntries(new AdmZip(path).getEntries().map(e=>[e.getData().toString(),e.entryName]));assert.deepEqual(names(first.path),names(second.path));await first.dispose();await second.dispose();
  }finally{await f.close();}
});
for(const [label,originalName] of [['ordinary','notes.pdf'],['nfkc_extension','notes.ｐｄｆ']] as const){
  test(`unchanged_${label}_canonical_names_accept_complete_two_file_zip`,async()=>{
    const f=await fixture();try{
      const {buildDownloadName}=await import('./rules.js');
      for(const [id,bytes] of [['r1','one'],['r2','two']]){
        await f.add(id,bytes);const row=f.rows.get(id)!;row.originalName=originalName;
        row.downloadName=buildDownloadName('数学',null,row,originalName);
      }
      const s=await service(f);const single=await s.downloadResource(f.actor,'r1',signal());assert.equal(single.downloadName,'数学_2026秋_其他_讲义.pdf');await single.dispose();
      const archive=await s.createResourceZip(f.actor,['r1','r2'],signal());const entries=new AdmZip(archive.path).getEntries();
      assert.deepEqual(entries.map(e=>e.entryName).sort(),['数学_2026秋_其他_讲义_r1.pdf','数学_2026秋_其他_讲义_r2.pdf']);
      assert.deepEqual(entries.map(e=>e.getData().toString()).sort(),['one','two']);await archive.dispose();assert.deepEqual(await readdir(f.temps),[]);
    }finally{await f.close();}
  });
}
test('nfkc_extension_actual_mid_generation_derived_rename_still_rejects',async()=>{
  const f=await fixture();try{
    const {buildDownloadName}=await import('./rules.js');
    for(const id of ['r1','r2']){await f.add(id);const row=f.rows.get(id)!;row.originalName='notes.ｐｄｆ';row.downloadName=buildDownloadName('数学',null,row,row.originalName);}
    const resolve=f.deps.query.resolveDownloadResource;let r1Calls=0;
    f.deps.query.resolveDownloadResource=async(a,id)=>{if(id==='r1'&&++r1Calls===2){const row=f.rows.get(id)!;row.downloadName=buildDownloadName('新数学',null,row,row.originalName);}return resolve(a,id);};
    const s=await service(f);await assert.rejects(s.createResourceZip(f.actor,['r1','r2'],signal()),{code:'CONFLICT'});assert.deepEqual(await readdir(f.temps),[]);
  }finally{await f.close();}
});
