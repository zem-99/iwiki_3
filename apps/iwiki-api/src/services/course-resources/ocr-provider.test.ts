import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type {AddressInfo} from 'node:net';
import {createMineruOcrProvider} from './ocr-provider.js';
const input={name:'scan.png',bytes:Buffer.from('synthetic OCR image'),sha256:'ab'.repeat(32)};
async function stub(options:{missingUpload?:boolean;lostResponse?:boolean}={}){
 const app=express();app.use(express.json());let uploaded=false,queries=0,puts=0,body:any;let base='';
 const snapshot=(initial=false)=>({task_id:'task-1',status:uploaded?'pending':'waiting-file',files:[{file_id:'file-1',status:uploaded?'pending':'waiting-file',...(!uploaded&&(!options.missingUpload||queries>2)&&!initial?{upload:{url:base+'/upload',headers:{}}}:{})}]});
 app.post('/v1/tasks',(req,res)=>{body=req.body;res.status(202).json(snapshot());});
 app.get('/v1/tasks/task-1',(_req,res)=>{queries++;res.json(snapshot());});
 app.put('/upload',async(req,res)=>{puts++;const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));assert.deepEqual(Buffer.concat(chunks),input.bytes);uploaded=true;if(options.lostResponse)req.socket.destroy();else res.sendStatus(200);});
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 return{provider:createMineruOcrProvider({baseUrl:base,pollIntervalMs:1,requestTimeoutMs:1000,taskTimeoutMs:2000}),get body(){return body;},get puts(){return puts;},close:async()=>{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}};
}
test('MinerU 4.1 mode uses ocr rather than unsupported full/none values',async()=>{
 const f=await stub();try{assert.equal(f.provider.ocrMode,'ocr');await f.provider.submit(input);assert.equal(f.body.ocr_mode,'ocr');assert.throws(()=>createMineruOcrProvider({baseUrl:'http://localhost',ocrMode:'full' as any}),/OCR/);}finally{await f.close();}
});
test('waiting-file without an upload object is polled, not treated as failed',async()=>{
 const f=await stub({missingUpload:true});try{assert.equal(await f.provider.submit(input),'task-1');assert.equal(f.puts,1);}finally{await f.close();}
});
test('uncertain successful upload is queried before retrying bytes or task creation',async()=>{
 const f=await stub({lostResponse:true});try{assert.equal(await f.provider.submit(input),'task-1');assert.equal(f.puts,1);}finally{await f.close();}
});
test('metadata body is canceled at the byte limit instead of fully buffering it',async()=>{
 const original=globalThis.fetch;let reads=0,canceled=false;
 globalThis.fetch=async()=>new Response(new ReadableStream({pull(c){if(reads++<3)c.enqueue(new Uint8Array(4*1024*1024+1));else c.close();},cancel(){canceled=true;}}));
 try{await assert.rejects(createMineruOcrProvider({baseUrl:'http://localhost'}).submit(input),/上限/);assert.ok(reads<3);assert.equal(canceled,true);}finally{globalThis.fetch=original;}
});
test('an HTML login/error page cannot masquerade as a completed OCR result',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async(url)=>String(url).includes('/v1/tasks/')?Response.json({task_id:'task-1',status:'completed',files:[{file_id:'file-1',status:'completed',result_url:'http://localhost/login'}]}):new Response('<html><body>'+ 'Please login to the service. '.repeat(20)+'</body></html>');
 try{await assert.rejects(createMineruOcrProvider({baseUrl:'http://localhost'}).poll('task-1'),/ZIP/);}finally{globalThis.fetch=original;}
});
test('307 upload redirect preserves bytes and strips the previous origin credential',async()=>{
 const original=globalThis.fetch;const calls:Array<{url:string;method:string;headers:any;body:any}>=[];let done=false;
 globalThis.fetch=async(url,init)=>{
  calls.push({url:String(url),method:init?.method??'GET',headers:init?.headers,body:init?.body});
  if(String(url).endsWith('/v1/tasks'))return Response.json({task_id:'task-1',status:'waiting-file',files:[{file_id:'file-1',status:'waiting-file'}]},{status:202});
  if(String(url).endsWith('/v1/tasks/task-1'))return Response.json({task_id:'task-1',status:done?'pending':'waiting-file',files:[{file_id:'file-1',status:done?'pending':'waiting-file',...(!done?{upload:{url:'http://localhost/upload',headers:{Authorization:'signed-upload-key'}}}:{})}]});
  if(String(url)==='http://localhost/upload')return new Response(null,{status:307,headers:{location:'http://storage.local/upload'}});
  done=true;return new Response(null,{status:200});
 };
 try{await createMineruOcrProvider({baseUrl:'http://localhost',allowedOrigins:['http://storage.local'],apiKey:'api-key',pollIntervalMs:1}).submit(input);
 const last=calls.find(call=>call.url==='http://storage.local/upload')!;assert.equal(last.method,'PUT');assert.deepEqual(Buffer.from(last.body),input.bytes);assert.equal(new Headers(last.headers).get('authorization'),null);
 }finally{globalThis.fetch=original;}
});
