import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { Window } from 'happy-dom';
const window=new Window({url:'http://127.0.0.1:5179/space/test'});
for(const name of ['window','document','navigator','Node','Element','HTMLElement','SVGElement','ResizeObserver'] as const)Object.defineProperty(globalThis,name,{value:name==='window'?window:window[name as keyof Window],configurable:true});
Object.defineProperty(globalThis,'IntersectionObserver',{value:undefined,configurable:true});
const observed={requests:[] as Array<Record<string,unknown>>,workerUrls:[] as string[],terminated:0,revoked:[] as string[]};
Object.defineProperty(globalThis,'__coursePdfTest',{value:observed,configurable:true});
Object.defineProperty(globalThis,'Worker',{value:class {constructor(url:string){observed.workerUrls.push(url);}terminate(){observed.terminated++;}},configurable:true});
const create=URL.createObjectURL,revoke=URL.revokeObjectURL;
URL.createObjectURL=()=> 'blob:http://127.0.0.1:5179/private-object';URL.revokeObjectURL=url=>{observed.revoked.push(url);};
const {createApp,h,ref,nextTick}=await import('vue');
const require=createRequire(import.meta.url);
const bundle=await build({entryPoints:[resolve('apps/iwiki-web/src/components/course-resources/CourseOriginalPreview.vue')],bundle:true,write:false,platform:'node',format:'esm',define:{'import.meta.env':'{}'},alias:{'@':resolve('apps/iwiki-web/src')},plugins:[{name:'native-preview-component',setup(builder){
  builder.onResolve({filter:/^vue$/},args=>({path:pathToFileURL(require.resolve(args.path)).href,external:true}));
  builder.onResolve({filter:/^pdfjs-dist$/},()=>({path:'pdf-engine',namespace:'fixture'}));
  builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`export const version='test',GlobalWorkerOptions={};export class PDFWorker {static create(params){return {port:params.port,destroy(){}};}}export function getDocument(options){globalThis.__coursePdfTest.requests.push(options);return {promise:Promise.resolve({numPages:1,getPage:async()=>({getViewport:({scale})=>({width:480*scale,height:300*scale}),render:()=>({promise:Promise.resolve(),cancel(){}})})}),destroy:async()=>{}};}`,loader:'js'}));
  builder.onLoad({filter:/\.vue$/},args=>{const {descriptor}=parse(readFileSync(args.path,'utf8'),{filename:args.path});return {contents:compileScript(descriptor,{id:args.path,inlineTemplate:true}).content,loader:'ts',resolveDir:dirname(args.path)};});
}}]});
const Component=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
const flush=async()=>{await new Promise(r=>setImmediate(r));await nextTick();};
test('native resource preview escapes text and routes private PDF blobs through a local worker with cleanup',async()=>{
  const resource=ref({id:'text',version:1,originalName:'file.md',title:'原件',status:'active',sizeBytes:20});
  const client={requestCourseFile:async(id:string)=>({blob:new Blob([id==='text'?'<script>alert(1)</script><img src=x onerror=bad>':'%PDF-test']),downloadName:'规范.pdf'})};
  const container=window.document.createElement('div');window.document.body.append(container);
  const app=createApp({render:()=>h(Component,{resource:resource.value,client,enabled:true})});
  try{
    app.mount(container as unknown as Element);await flush();
    assert.equal(container.querySelector('pre')?.textContent,'<script>alert(1)</script><img src=x onerror=bad>');assert.equal(container.querySelectorAll('script,img').length,0);
    resource.value={...resource.value,id:'pdf',originalName:'file.pdf'};await flush();await flush();
    assert.equal(observed.requests.length,1);assert.equal(observed.requests[0].url,'blob:http://127.0.0.1:5179/private-object');assert.ok(observed.requests[0].worker);
    assert.equal(observed.requests[0].wasmUrl,'http://127.0.0.1:5179/pdfjs/wasm/');
    assert.equal(observed.requests[0].cMapUrl,'http://127.0.0.1:5179/pdfjs/cmaps/');
    assert.equal(observed.requests[0].standardFontDataUrl,'http://127.0.0.1:5179/pdfjs/standard_fonts/');
    assert.equal(observed.requests[0].cMapPacked,true);
    assert.deepEqual(observed.workerUrls,['http://127.0.0.1:5179/pdf.worker.min.js']);
    assert.ok(container.querySelector('canvas'));assert.doesNotMatch(container.textContent!,/文件地址无效/);
  }finally{app.unmount();container.remove();URL.createObjectURL=create;URL.revokeObjectURL=revoke;}
  assert.equal(observed.terminated,1);assert.deepEqual(observed.revoked,['blob:http://127.0.0.1:5179/private-object']);
});
