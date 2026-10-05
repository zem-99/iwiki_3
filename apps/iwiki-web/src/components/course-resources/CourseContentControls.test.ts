import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { Window } from 'happy-dom';
const window=new Window({url:'http://127.0.0.1:5179'});
for(const name of ['window','document','navigator','Node','Element','HTMLElement','SVGElement','ResizeObserver','File'] as const)Object.defineProperty(globalThis,name,{value:name==='window'?window:window[name as keyof Window],configurable:true});
Object.defineProperty(globalThis,'getComputedStyle',{value:window.getComputedStyle.bind(window),configurable:true});
const {createApp,h,ref,nextTick}=await import('vue');
const require=createRequire(import.meta.url);
const bundle=await build({stdin:{contents:"export {default as Content} from './CourseDocumentContent.vue'; export {default as Form} from './CourseContributionModal.vue'",resolveDir:resolve('apps/iwiki-web/src/components/course-resources')},bundle:true,write:false,platform:'node',format:'esm',define:{'import.meta.env':'{}'},alias:{'@':resolve('apps/iwiki-web/src')},plugins:[{name:'actual-course-controls',setup(builder){
 builder.onResolve({filter:/^vue$/},args=>({path:pathToFileURL(require.resolve(args.path)).href,external:true}));
 builder.onLoad({filter:/\.vue$/},args=>{const {descriptor}=parse(readFileSync(args.path,'utf8'),{filename:args.path});return {contents:compileScript(descriptor,{id:args.path,inlineTemplate:true}).content,loader:'ts',resolveDir:dirname(args.path)};});
 builder.onLoad({filter:/\.png$/},()=>({contents:'export default "/test-banner.png"',loader:'js'}));
}}]});
const {Content,Form}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const course={id:'c',libraryId:'lib',indexPageId:'index',name:'数学',grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1};
const resource={id:'r',courseId:'c',pageId:'doc',teacherId:'t',year:2026,semester:'秋',kind:'课件',title:'绪论',sequence:2,note:'',originalName:'file.txt',mime:'text/plain',sizeBytes:3,downloadName:'file.txt',contributorId:'author',createdAt:'2026-10-05T00:00:00Z',version:1,status:'active'};
const flush=async()=>{await new Promise(r=>setImmediate(r));await nextTick();};

test('resource row shows real order/teacher/date/bytes and direct download respects authorization',async()=>{
 const ids=ref(['r']);const downloads:string[][]=[];const container=window.document.createElement('div');window.document.body.append(container);
 const app=createApp({render:()=>h(Content,{course,resources:[resource],teachers:[{id:'t',name:'陈老师'}],downloadableIds:ids.value,onDownload:(value:string[])=>downloads.push(value)})});
 try {app.mount(container as unknown as Element);await flush();
 assert.equal(container.querySelector('.course-document__sequence')?.textContent,'02');
 const row=container.querySelector('.course-document__resource')!;assert.match(row.textContent!,/陈老师/);assert.match(row.textContent!,/2026-10-05/);assert.match(row.textContent!,/3 B/);
 const button=container.querySelector('[aria-label="下载绪论原文件"]') as unknown as HTMLButtonElement;assert.ok(button);button.click();await flush();assert.deepEqual(downloads,[['r']]);
 ids.value=[];await flush();assert.equal(button.disabled,true);button.click();await flush();assert.equal(downloads.length,1);
 } finally {app.unmount();container.remove();}
});

test('contribution exposes accurate bytes, live character counts and a truthful copy-name control',async()=>{
 const copied:string[]=[];let reject=false;
 Object.defineProperty(window.navigator,'clipboard',{value:{writeText:async(text:string)=>{if(reject)throw Error('denied');copied.push(text);}},configurable:true});
 const container=window.document.createElement('div');window.document.body.append(container);
 const app=createApp({render:()=>h(Form,{open:true,client:{},library:{id:'lib',enabled:true,attachmentMode:'verified'},courses:[course],teachers:[{id:'t',libraryId:'lib',name:'陈老师'}],initialCourseId:'c'})});
 try{app.mount(container as unknown as Element);await flush();
 const set=async(selector:string,value:string)=>{const el=container.querySelector(selector) as InstanceType<typeof window.HTMLInputElement>;el.value=value;el.dispatchEvent(new window.Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));await nextTick();};
 await set('#contribution-title','绪😀');await set('#contribution-note','说明😀');await set('#contribution-year','2026');await set('#contribution-semester','秋');await set('#contribution-teacher','t');await set('#contribution-sequence','2');
 const file=container.querySelector('#contribution-file')!;Object.defineProperty(file,'files',{value:[new window.File(['abc'],'small.txt',{type:'text/plain'})],configurable:true});file.dispatchEvent(new window.Event('change',{bubbles:true}));await flush();
 assert.equal(container.querySelector('#contribution-title-count')?.textContent,'2 字');assert.equal(container.querySelector('#contribution-note-count')?.textContent,'3 字');assert.match(container.querySelector('.selected-file')!.textContent!,/3 B/);
 const button=container.querySelector('[aria-label="复制规范文件名"]') as unknown as HTMLButtonElement;assert.ok(button);button.click();await flush();assert.deepEqual(copied,['数学_陈老师_2026秋_课件_02_绪😀.txt']);assert.match(container.textContent!,/已复制规范文件名/);
 reject=true;button.click();await flush();assert.match(container.textContent!,/复制失败/);
 }finally{app.unmount();container.remove();}
});
