import test from 'node:test';
import assert from 'node:assert/strict';
import type { DownloadClient } from '../types/course-resources';
const signal=()=>new AbortController().signal;
function browser(){const events:string[]=[];const anchor={href:'',download:'',click(){events.push('save:'+this.download);},remove(){events.push('remove');}};return {events,environment:{createObjectURL(_b:Blob){events.push('create');return 'blob:synthetic';},revokeObjectURL(url:string){events.push('revoke:'+url);},createAnchor(){return anchor;}}};}
test('complete_2xx_blob_saves_chinese_filename_and_revokes_url',async()=>{
  const {saveCourseDownload}=await import('./course-resources-download');const b=browser();const ids=['r'];const client:DownloadClient={async requestCourseFile(){return {blob:new Blob(['complete']),downloadName:'课程资料.txt'};},async requestCourseZip(){throw Error('unexpected');}};
  await saveCourseDownload(client,ids,signal(),b.environment);assert.deepEqual(b.events,['create','save:课程资料.txt','remove','revoke:blob:synthetic']);assert.deepEqual(ids,['r']);
});
test('500_429_partial_body_and_abort_do_not_save_and_reset_loading_preserving_selection',async()=>{
  const {createCourseDownloadController}=await import('./course-resources-download');
  for(const error of [Object.assign(new Error('500'),{status:500}),Object.assign(new Error('429'),{status:429}),new TypeError('body interrupted'),Object.assign(new Error('aborted'),{name:'AbortError'})]){
    const b=browser();const ids=['r'];const client:DownloadClient={async requestCourseFile(){throw error;},async requestCourseZip(){throw error;}};const c=createCourseDownloadController(client,b.environment);
    const p=c.save(ids,signal());assert.equal(c.loading,true);await assert.rejects(p);assert.equal(c.loading,false);assert.deepEqual(b.events,[]);assert.deepEqual(ids,['r']);
  }
});
test('zip_selection_deduplicates_and_save_failure_revokes_object_url',async()=>{
  const {saveCourseDownload}=await import('./course-resources-download');const b=browser();const client:DownloadClient={async requestCourseFile(){throw Error('unexpected');},async requestCourseZip(ids){assert.deepEqual(ids,['r1','r2']);return {blob:new Blob(['zip']),downloadName:'资料.zip'};}};
  const env={...b.environment,createAnchor(){throw new Error('save failed');}};
  await assert.rejects(saveCourseDownload(client,['r1','r1','r2'],signal(),env));assert.deepEqual(b.events,['create','revoke:blob:synthetic']);
});
test('abort_after_complete_blob_prevents_save_and_cancel_resets_loading',async()=>{
  const {createCourseDownloadController}=await import('./course-resources-download');const b=browser();let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});
  const client:DownloadClient={async requestCourseFile(){await gate;return {blob:new Blob(['complete']),downloadName:'name.txt'};},async requestCourseZip(){throw Error('unexpected');}};
  const c=createCourseDownloadController(client,b.environment);const p=c.save(['r'],signal());c.cancel();release();await assert.rejects(p,{name:'AbortError'});assert.equal(c.loading,false);assert.deepEqual(b.events,[]);
});
test('actual_T4_binary_client_500_429_and_broken_response_stream_never_save',async()=>{
  const {build}=await import('esbuild');const {resolve}=await import('node:path');
  const bundle=await build({stdin:{contents:`export {api} from './apps/iwiki-web/src/services/api.ts';export {createCourseDownloadController} from './apps/iwiki-web/src/services/course-resources-download.ts';`,resolveDir:resolve('.')},bundle:true,platform:'node',format:'esm',write:false,define:{'import.meta.env':JSON.stringify({VITE_API_BASE:'/synthetic-api',DEV:true})},plugins:[{name:'ui-init-only',setup(builder){builder.onResolve({filter:/^@sse\/ui$/},()=>({path:'ui',namespace:'test'}));builder.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const setFileBasePath=()=>{};',loader:'js'}));}}]});
  const real=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  Object.defineProperty(globalThis,'localStorage',{value:{getItem:()=> 'synthetic-token'},configurable:true});const oldFetch=globalThis.fetch;
  try{
    for(const mode of ['500','429','broken','complete']){
      const b=browser();const ids=['r'];
      globalThis.fetch=async()=>mode==='broken'?new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([1,2]));c.error(new TypeError('connection closed'));}}),{status:200}):mode==='complete'?new Response('complete',{status:200,headers:{'content-disposition':"attachment; filename*=UTF-8''%E6%95%B0%E5%AD%A6.txt"}}):new Response(JSON.stringify({error:{code:mode==='429'?'RATE_LIMITED':'INTERNAL',message:'synthetic'}}),{status:Number(mode)});
      const c=real.createCourseDownloadController(real.api,b.environment);const p=c.save(ids,signal());assert.equal(c.loading,true);
      if(mode==='complete'){await p;assert.ok(b.events.includes('save:数学.txt'));assert.ok(b.events.includes('revoke:blob:synthetic'));}else{await assert.rejects(p);assert.deepEqual(b.events,[]);}
      assert.equal(c.loading,false);assert.deepEqual(ids,['r']);
    }
  }finally{globalThis.fetch=oldFetch;}
});
