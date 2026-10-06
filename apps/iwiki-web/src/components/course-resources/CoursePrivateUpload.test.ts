import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { Window } from 'happy-dom';
const window = new Window();
for (const name of ['window','document','navigator','Node','Element','HTMLElement','SVGElement','Event','File'] as const) Object.defineProperty(globalThis,name,{value:name==='window'?window:window[name as keyof Window],configurable:true});
const {createApp,h,nextTick}=await import('vue');
const require=createRequire(import.meta.url);
const bundle=await build({entryPoints:[resolve('apps/iwiki-web/src/components/course-resources/CourseMaintenanceModal.vue')],bundle:true,write:false,platform:'node',format:'esm',alias:{'@':resolve('apps/iwiki-web/src')},plugins:[{name:'real-maintenance-component',setup(builder){
  builder.onResolve({filter:/^vue$/},args=>({path:pathToFileURL(require.resolve(args.path)).href,external:true}));
  builder.onLoad({filter:/\.vue$/},args=>{const {descriptor}=parse(readFileSync(args.path,'utf8'),{filename:args.path});return {contents:compileScript(descriptor,{id:args.path,inlineTemplate:true}).content,loader:'ts',resolveDir:dirname(args.path)};});
}}]});
const Component=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
const course={id:'course-actual',libraryId:'library',indexPageId:'index',name:'课程',grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1};
const resource={id:'resource',courseId:course.id,pageId:'resource-page',teacherId:null,year:2026,semester:'秋',kind:'其他',title:'原件',sequence:null,note:'',originalName:'old.txt',mime:'text/plain',sizeBytes:3,downloadName:'old.txt',contributorId:'author',createdAt:'2026-10-05',version:1,status:'active'};

test('actual maintenance replacement uses the dedicated course upload and freezes its receipt for retry',async()=>{
  const uploads:Array<{courseId:string;name:string}>=[];const patches:Array<Record<string,unknown>>=[];
  const client={uploadFile:async()=>{throw Error('Shared upload must not be called');},uploadCourseFile:async(courseId:string,file:File)=>{uploads.push({courseId,name:file.name});return {filename:'private.txt',name:file.name,type:'text/plain',size:file.size};},updateResource:async(_id:string,patch:Record<string,unknown>)=>{patches.push(structuredClone(patch));if(patches.length===1)throw {detail:{code:'CONFLICT',message:'核对版本'}};return {...resource,version:2,indexSync:'synced'};}};
  const container=window.document.createElement('div');window.document.body.append(container);
  const app=createApp({render:()=>h(Component,{open:true,client,course,resource,teachers:[],library:{id:'library',enabled:true,attachmentMode:'verified'}})});
  try{
    app.mount(container as unknown as Element);await nextTick();
    const input=container.querySelector('#maintenance-replacement')!;
    const file=new window.File(['private replacement'],'替换.txt',{type:'text/plain'});
    Object.defineProperty(input,'files',{value:[file],configurable:true});input.dispatchEvent(new window.Event('change',{bubbles:true}));await nextTick();
    const submit=async()=>{container.querySelector('form')!.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await new Promise(r=>setImmediate(r));await nextTick();};
    await submit();
    assert.deepEqual(uploads,[{courseId:'course-actual',name:'替换.txt'}]);assert.equal(patches.length,1);assert.match(container.textContent!,/核对版本/);
    await submit();assert.equal(uploads.length,1);assert.equal(patches.length,2);assert.deepEqual(patches[1],patches[0]);
    assert.deepEqual(patches[1].upload,{filename:'private.txt',originalName:'替换.txt',mime:'text/plain'});
  }finally{app.unmount();container.remove();}
});
