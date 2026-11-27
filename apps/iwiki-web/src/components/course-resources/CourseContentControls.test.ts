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
 const app=createApp({render:()=>h(Content,{course,focusedKind:'课件',resources:[resource],teachers:[{id:'t',name:'陈老师'}],downloadableIds:ids.value,onDownload:(value:string[])=>downloads.push(value)})});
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

test('focused semester view still sorts every file and returns to the compact overview',async()=>{
 const focus=ref<string|null>('课件');const selected=ref<string[]>([]);
 const resources=Array.from({length:6},(_,i)=>({...resource,id:'lesson'+i,title:'课件'+i,year:i<3?2026:i<5?2025:2024,sequence:i<3?3-i:i<5?i-2:1,createdAt:`2026-10-0${6-i}T00:00:00Z`}));
 const container=window.document.createElement('div');window.document.body.append(container);
 const app=createApp({render:()=>h(Content,{course,resources,teachers:[{id:'t',name:'陈老师'}],focusedKind:focus.value,selectedIds:selected.value,downloadableIds:resources.map(r=>r.id),onFocusKindChanged:(kind:string|null)=>{focus.value=kind;selected.value=[];},onToggleResource:(id:string)=>{selected.value=[id];}})});
 try{app.mount(container as unknown as Element);await flush();
 assert.equal(focus.value,'课件');assert.match(container.querySelector('h1')!.textContent!,/数学.*课件/);
 const periods=container.querySelectorAll('details');assert.equal(periods.length,3);assert.equal(periods[0].hasAttribute('open'),true);assert.equal(periods[1].hasAttribute('open'),false);assert.equal(container.querySelectorAll('.course-document__resource').length,6);
 assert.match(periods[0].querySelector('summary')!.textContent!,/2026.*秋.*3/);assert.match(periods[2].querySelector('summary')!.textContent!,/2024.*秋.*1/);
 const order=()=>Array.from(periods[0].querySelectorAll('.course-document__resource-title')).map(x=>x.textContent);
 assert.deepEqual(order(),['课件2','课件1','课件0']);
 const sort=container.querySelector('[aria-label="排序方式"]') as InstanceType<typeof window.HTMLSelectElement>;assert.ok(sort);sort.value='uploaded';sort.dispatchEvent(new window.Event('change',{bubbles:true}));await flush();assert.deepEqual(order(),['课件0','课件1','课件2']);
 (container.querySelector('[aria-label="返回课程总览"]') as unknown as HTMLButtonElement).click();await flush();assert.equal(focus.value,null);assert.equal(container.querySelectorAll('details').length,0);
 }finally{app.unmount();container.remove();}
});

test('contribution requires a grade before course selection and clearly reuses an existing course in its original grade',async()=>{
 const courses=[course,{...course,id:'g2',grade:'大二',name:'物理'}];const created:Array<Record<string,string>>=[];
 const client={createCourse:async(_library:string,input:Record<string,string>)=>{created.push(input);return course;}};
 const container=window.document.createElement('div');window.document.body.append(container);
 const app=createApp({render:()=>h(Form,{open:true,client,allowCatalogCreation:true,library:{id:'lib',enabled:true,attachmentMode:'verified'},courses,teachers:[]})});
 try{app.mount(container as unknown as Element);await flush();
 const grade=container.querySelector('#contribution-grade') as InstanceType<typeof window.HTMLSelectElement>;assert.ok(grade);
 const select=container.querySelector('#contribution-course') as InstanceType<typeof window.HTMLSelectElement>;assert.equal(select.disabled,true);
 grade.value='大一';grade.dispatchEvent(new window.Event('change',{bubbles:true}));await flush();assert.equal(select.disabled,false);assert.equal(select.querySelectorAll('option').length,2);assert.doesNotMatch(select.textContent!,/物理/);
 select.value='c';select.dispatchEvent(new window.Event('change',{bubbles:true}));await flush();
 grade.value='大二';grade.dispatchEvent(new window.Event('change',{bubbles:true}));await flush();assert.equal(select.value,'');assert.match(select.textContent!,/物理/);assert.doesNotMatch(select.textContent!,/数学/);
 const create=Array.from(container.querySelectorAll('button')).find(x=>x.textContent?.includes('新建课程'))!;create.click();await flush();const name=container.querySelector('#new-course-name') as InstanceType<typeof window.HTMLInputElement>;name.value='数学';name.dispatchEvent(new window.Event('input',{bubbles:true}));await flush();
 Array.from(container.querySelectorAll('button')).find(x=>x.textContent?.includes('创建并选择'))!.click();await flush();assert.equal(created[0].grade,'大二');assert.equal(grade.value,'大一');assert.equal(select.value,'c');assert.match(container.textContent!,/同名课程已存在/);assert.equal(course.grade,'大一');
 }finally{app.unmount();container.remove();}
});

test('overview expands every active file in place, preserves other groups and clears hidden selections on collapse',async()=>{
 const focus=ref<string|null>(null),selected=ref<string[]>([]),filters=ref({teacherId:'',year:null,semester:''});
 const lessons=Array.from({length:6},(_,i)=>({...resource,id:'lesson'+i,title:'课件'+i,sequence:i+1}));
 const resources=[...lessons,{...resource,id:'removed',status:'removed',title:'已移除'},...Array.from({length:5},(_,i)=>({...resource,id:'paper'+i,kind:'真题',title:'真题'+i}))];
 const opened:string[]=[];let clears=0;
 const container=window.document.createElement('div');window.document.body.append(container);
 const app=createApp({render:()=>h(Content,{course,resources,teachers:[],focusedKind:focus.value,filters:filters.value,selectedIds:selected.value,downloadableIds:lessons.map(r=>r.id),onFocusKindChanged:(kind:string|null)=>{focus.value=kind;},onOpenDocument:(r:{id:string})=>opened.push(r.id),onToggleResource:(id:string)=>{selected.value=[id];},onClearSelection:()=>{clears++;selected.value=[];}})});
 try{app.mount(container as unknown as Element);await flush();
 const group=()=>Array.from(container.querySelectorAll('.course-document__group')).find(g=>g.querySelector('h3')?.textContent==='课件')!;
 assert.equal(group().querySelectorAll('.course-document__resource').length,4);
 const trigger=container.querySelector('[aria-label="展开课件"]') as unknown as HTMLButtonElement;assert.ok(trigger);
 assert.equal(trigger.getAttribute('aria-expanded'),'false');
 trigger.click();await flush();
 assert.equal(focus.value,null,'expand must not navigate to a different course view');
 assert.equal(trigger.getAttribute('aria-expanded'),'true');
 assert.deepEqual(Array.from(group().querySelectorAll('.course-document__resource-title')).map(x=>x.textContent),['课件0','课件1','课件2','课件3','课件4','课件5']);
 assert.equal(container.querySelectorAll('.course-document__resource').length,10,'other kinds remain compact');
 (group().querySelectorAll('.course-document__resource-title')[4] as unknown as HTMLButtonElement).click();await flush();assert.deepEqual(opened,['lesson4']);
 selected.value=['lesson4'];await flush();assert.equal(clears,0,'visible expanded selection must remain selected');
 (container.querySelector('[aria-label="收起课件"]') as unknown as HTMLButtonElement).click();await flush();
 assert.equal(group().querySelectorAll('.course-document__resource').length,4);assert.deepEqual(selected.value,[]);assert.equal(clears,1);
 (container.querySelector('[aria-label="展开课件"]') as unknown as HTMLButtonElement).click();await flush();
 (container.querySelector('[aria-label="展开真题"]') as unknown as HTMLButtonElement).click();await flush();
 assert.equal(container.querySelectorAll('.course-document__resource').length,11);
 filters.value={teacherId:'t',year:null,semester:''};await flush();
 assert.equal(container.querySelectorAll('.course-document__resource').length,8,'a new filter starts with compact groups');
 }finally{app.unmount();container.remove();}
});

test('a live overview update clears selections displaced beyond its four visible cards',async()=>{
 const entries=ref(Array.from({length:4},(_,i)=>({...resource,id:'old'+i,title:'已有'+i})));
 const selected=ref<string[]>([]);let clears=0;
 const container=window.document.createElement('div');window.document.body.append(container);
 const app=createApp({render:()=>h(Content,{course,resources:entries.value,teachers:[],selectedIds:selected.value,downloadableIds:entries.value.map(r=>r.id),onClearSelection:()=>{clears++;selected.value=[];}})});
 try{app.mount(container as unknown as Element);await flush();selected.value=['old3'];await flush();
 entries.value=[...Array.from({length:4},(_,i)=>({...resource,id:'new'+i,title:'新增'+i})),...entries.value];await flush();
 assert.equal(clears,1);assert.deepEqual(selected.value,[]);
 }finally{app.unmount();container.remove();}
});
