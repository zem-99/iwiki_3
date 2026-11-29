import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, open, stat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import AdmZip from 'adm-zip';
import { Worker } from 'node:worker_threads';
async function setup(bytes:Buffer=Buffer.from('worker synthetic')){
  const dir=await mkdtemp(join(tmpdir(),'t7-worker-'));const path=join(dir,'source');await writeFile(path,bytes);const handle=await open(path,'r');const info=await handle.stat();
  return {dir,path,handle,request:{outputPath:join(dir,'archive.zip'),files:[{fd:handle.fd,name:'课程.txt',sizeBytes:bytes.length,dev:info.dev,ino:info.ino,mtimeMs:info.mtimeMs,ctimeMs:info.ctimeMs}]},async close(){await handle.close();await rm(dir,{recursive:true,force:true});}};
}
test('development_ts_worker_uses_stable_descriptor_and_emits_complete_zip',async()=>{
  const f=await setup();try{const {runZipWorker}=await import('./zip-worker.js');const result=await runZipWorker(f.request,new AbortController().signal);assert.equal(result.sizeBytes,(await stat(f.request.outputPath)).size);assert.equal(new AdmZip(f.request.outputPath).getEntries()[0].getData().toString(),'worker synthetic');assert.ok(result.peakWorkerExternalBytes>=16);}finally{await f.close();}
});
test('worker_abort_timeout_crash_and_natural_exit_reject_and_terminate',async()=>{
  const f=await setup();try{
    const {runZipWorker}=await import('./zip-worker.js');
    const c=new AbortController();const p=runZipWorker(f.request,c.signal);c.abort();await assert.rejects(p,{name:'AbortError'});
    await assert.rejects(runZipWorker(f.request,new AbortController().signal,{timeoutMs:20,workerFactory:()=>new Worker('setInterval(()=>{},1000)',{eval:true})}),{code:'FILE_UNAVAILABLE'});
    await assert.rejects(runZipWorker(f.request,new AbortController().signal,{workerFactory:()=>new Worker('throw Error("private path")',{eval:true})}),e=>{assert.equal((e as any).code,'FILE_UNAVAILABLE');assert.ok(!(e as Error).message.includes('private'));return true;});
    await assert.rejects(runZipWorker(f.request,new AbortController().signal,{workerFactory:()=>new Worker('',{eval:true})}),{code:'FILE_UNAVAILABLE'});
  }finally{await f.close();}
});
test('worker_validates_actual_sizes_growth_and_output_cap',async()=>{
  const f=await setup();try{
    const {runZipWorker}=await import('./zip-worker.js');
    await writeFile(f.path,'changed longer original');await assert.rejects(runZipWorker(f.request,new AbortController().signal),{code:'FILE_UNAVAILABLE'});
    const large=await setup(Buffer.alloc(1024,1));try{await assert.rejects(runZipWorker(large.request,new AbortController().signal,{maxOutputBytes:20}),{code:'LIMIT_EXCEEDED'});await assert.rejects(stat(large.request.outputPath),{code:'ENOENT'});}finally{await large.close();}
  }finally{await f.close();}
});
test('output_exact_cap_succeeds_and_one_byte_over_fails_without_residue',async()=>{
  const f=await setup();try{
    const {runZipWorker}=await import('./zip-worker.js');let result=await runZipWorker(f.request,new AbortController().signal);const cap=result.sizeBytes;await rm(f.request.outputPath);
    result=await runZipWorker(f.request,new AbortController().signal,{maxOutputBytes:cap});assert.equal(result.sizeBytes,cap);await rm(f.request.outputPath);
    await assert.rejects(runZipWorker(f.request,new AbortController().signal,{maxOutputBytes:cap-1}),{code:'LIMIT_EXCEEDED'});await assert.rejects(stat(f.request.outputPath),{code:'ENOENT'});
  }finally{await f.close();}
});
test('invalid_descriptor_read_failure_rejects_before_any_archive_is_written',async()=>{
  const f=await setup();try{
    const {runZipWorker}=await import('./zip-worker.js');f.request.files[0].fd=-1;
    await assert.rejects(runZipWorker(f.request,new AbortController().signal),{code:'FILE_UNAVAILABLE'});await assert.rejects(stat(f.request.outputPath),{code:'ENOENT'});
  }finally{await f.close();}
});

test('worker preserves an archive already present at the output path', async () => {
  const fixture = await setup();
  try {
    const { runZipWorker } = await import('./zip-worker.js');
    const original = Buffer.from('previous archive from another task');
    await writeFile(fixture.request.outputPath, original);
    await assert.rejects(runZipWorker(fixture.request, new AbortController().signal), { code: 'FILE_UNAVAILABLE' });
    assert.deepEqual(await readFile(fixture.request.outputPath), original);
  } finally {
    await fixture.close();
  }
});
