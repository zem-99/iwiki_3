import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {initCourseSchema} from './schema.js';
import {createCourseOcrService} from './ocr-tasks.js';
import {createMineruOcrProvider,type MineruOcrProvider} from './ocr-provider.js';

async function until(check:()=>boolean,timeout=1500){const deadline=Date.now()+timeout;while(!check()){assert.ok(Date.now()<deadline,'OCR must reach a terminal state');await new Promise(r=>setTimeout(r,5));}}
function fixture(){
 const db=new Database(':memory:');db.pragma('foreign_keys=OFF');initCourseSchema(db);
 const root=mkdtempSync(join(tmpdir(),'ocr-recovery-'));const bytes=Buffer.from('sample bytes'),sha=createHash('sha256').update(bytes).digest('hex'),filename='cr-'+ 'a'.repeat(32)+'.png';writeFileSync(join(root,filename),bytes);
 db.prepare('INSERT INTO course_uploads(filename,course_id,uploader_id,original_name,mime,size_bytes,sha256,created_at,needs_ocr) VALUES (?,?,?,?,?,?,?,?,1)').run(filename,'c','u','sample.png','image/png',bytes.length,sha,new Date().toISOString());
 let submits=0,polls=0,cancels=0;const services:ReturnType<typeof createCourseOcrService>[]=[];
 function service(version:string,options:{pending?:boolean;text?:string}={}){
  const provider:MineruOcrProvider={...createMineruOcrProvider({baseUrl:'http://127.0.0.1:9',modelVersion:version,taskTimeoutMs:30,pollIntervalMs:1}),version:async()=>version,
   submit:async()=>{submits++;return 'existing-task';},resume:async()=>{},cancel:async()=>{cancels++;},poll:async()=>{polls++;return options.pending?{status:'pending'}:{status:'completed',text:options.text??'数据结构课程内容集合与树结构的分析方法。'.repeat(30)};}};
  const s=createCourseOcrService({db,provider,privateRoot:root,clock:()=>new Date('2026-11-03').getTime(),backfillDelayMs:1});services.push(s);return s;
 }
 return{db,sha,size:bytes.length,service,get submits(){return submits;},get polls(){return polls;},get cancels(){return cancels;},row:(v:string)=>db.prepare('SELECT * FROM course_ocr_cache WHERE provider_version=?').get(v) as any,
 close:()=>{for(const s of services)s.stop();db.close();rmSync(root,{recursive:true,force:true});}};
}
test('new model OCR leaves previous model cache and signature intact',async()=>{
 const f=fixture();try{await f.service('v1').queueUpload(f.sha,f.size,true);await until(()=>f.row('v1')?.status==='success');const before=f.row('v1');
 await f.service('v2',{text:'操作系统内存管理与线程调度算法的研究。'.repeat(30)}).queueUpload(f.sha,f.size,true);await until(()=>f.row('v2')?.status==='success');assert.deepEqual(f.row('v1'),before);
 }finally{f.close();}
});
test('restart resumes third-attempt remote task without submitting duplicate inference',async()=>{
 const f=fixture();try{const initial=f.service('v1');await initial.queueUpload(f.sha,f.size,true);await until(()=>f.row('v1')?.status==='success');initial.stop();
 f.db.prepare("UPDATE course_ocr_cache SET status='processing',attempts=3,ocr_signature=NULL").run();const before=f.submits;f.service('v1').resume();await until(()=>f.row('v1').status==='success');assert.equal(f.submits,before);
 }finally{f.close();}
});
test('exhausted interrupted submission becomes failed instead of permanent pending',async()=>{
 const f=fixture();try{const initial=f.service('v1');await initial.queueUpload(f.sha,f.size,true);await until(()=>f.row('v1')?.status==='success');initial.stop();
 f.db.prepare("UPDATE course_ocr_cache SET status='processing',attempts=3,task_id=NULL,ocr_signature=NULL").run();f.service('v1').resume();await until(()=>f.row('v1').status==='failed');
 }finally{f.close();}
});
test('task deadline advances independently of the injected database timestamp clock',async()=>{
 const f=fixture();try{const s=f.service('v1',{pending:true});await s.queueUpload(f.sha,f.size,true);await until(()=>f.row('v1')?.status==='failed');assert.ok(f.submits<=3);assert.equal(f.cancels,1);
 }finally{f.close();}
});
