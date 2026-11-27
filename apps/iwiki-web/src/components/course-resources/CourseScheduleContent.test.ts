import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync}from'node:fs';import{createRequire}from'node:module';import{dirname,resolve}from'node:path';import{pathToFileURL}from'node:url';import{build}from'esbuild';import{parse,compileScript}from'@vue/compiler-sfc';import{Window}from'happy-dom';
const window=new Window();for(const name of ['window','document','navigator','Node','Element','HTMLElement','SVGElement']as const)Object.defineProperty(globalThis,name,{value:name==='window'?window:window[name as keyof Window],configurable:true});
const {createApp,h,nextTick,ref}=await import('vue');const require=createRequire(import.meta.url);
const bundle=await build({stdin:{contents:"export {default} from './CourseScheduleContent.vue'",resolveDir:resolve('apps/iwiki-web/src/components/course-resources')},bundle:true,write:false,platform:'node',format:'esm',alias:{'@':resolve('apps/iwiki-web/src')},plugins:[{name:'actual-schedule',setup(b){b.onResolve({filter:/^vue$/},a=>({path:pathToFileURL(require.resolve(a.path)).href,external:true}));b.onLoad({filter:/\.vue$/},a=>{const{descriptor}=parse(readFileSync(a.path,'utf8'),{filename:a.path});return{contents:compileScript(descriptor,{id:a.path,inlineTemplate:true}).content,loader:'ts',resolveDir:dirname(a.path)};});}}],logLevel:'silent'});
const Schedule=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
const course={id:'c',name:'数学',libraryId:'lib',indexPageId:'index',grade:'大一',category:'专必',teacherIds:[],introduction:'',version:1,coverUrl:null};
const resource={id:'r',courseId:'c',pageId:'p',teacherId:null,year:2025,semester:'春',kind:'其他',title:'线性代数习题',week:2,originalName:'exercise.txt',sizeBytes:100,note:'',createdAt:'2025-03-01'};
const flush=async()=>{await new Promise(r=>setImmediate(r));await nextTick();};
test('late arriving resources select their real period; members see available weeks without upload controls',async()=>{
 const resources=ref<any[]>([]),el=document.createElement('div');document.body.append(el);const app=createApp({render:()=>h(Schedule,{course,resources:resources.value,teachers:[],client:{getCourseLessons:async()=>[]},downloadableIds:['r'],selectedIds:[]})});
 try{app.mount(el);await flush();resources.value=[resource];await flush();assert.equal((el.querySelector('[aria-label="教学年份"]')as HTMLSelectElement).value,'2025');assert.equal((el.querySelector('[aria-label="教学学期"]')as HTMLSelectElement).value,'春');assert.match(el.textContent!,/线性代数习题/);assert.equal(el.querySelectorAll('.schedule-week').length,1);assert.doesNotMatch(el.textContent!,/上传到/);const input=el.querySelector('[aria-label="搜索本课程资料"]')as HTMLInputElement;input.value='完全不匹配';input.dispatchEvent(new window.Event('input',{bubbles:true}) as unknown as Event);await flush();assert.doesNotMatch(el.textContent!,/线性代数习题/);}finally{app.unmount();el.remove();}
});
test('a scoped manager can upload to a chosen teaching week and legacy category links remain effective',async()=>{
 const el=document.createElement('div');document.body.append(el);const contexts:any[]=[];const app=createApp({render:()=>h(Schedule,{course,resources:[resource],teachers:[],client:{getCourseLessons:async()=>[]},canManage:true,focusedKind:'真题',downloadableIds:['r'],selectedIds:[],onUpload:(c:any)=>contexts.push(c)})});
 try{app.mount(el);await flush();assert.doesNotMatch(el.textContent!,/线性代数习题/);const buttons=[...el.querySelectorAll('button')];buttons.find(b=>b.textContent==='全部')!.click();await flush();assert.match(el.textContent!,/线性代数习题/);[...el.querySelectorAll('button')].find(b=>b.textContent?.includes('上传到 W2'))!.click();await flush();assert.deepEqual(contexts,[{week:2,year:2025,semester:'春'}]);}finally{app.unmount();el.remove();}
});
test('clearing a capped selection removes the stale selected-count message',async()=>{
 const el=document.createElement('div');document.body.append(el);const ids=ref<string[]>([]);
 const items=Array.from({length:21},(_,i)=>({...resource,id:`r${i}`}));
 const app=createApp({render:()=>h(Schedule,{course,resources:items,teachers:[],client:{getCourseLessons:async()=>[]},downloadableIds:items.map(r=>r.id),selectedIds:ids.value,onToggleResource:(id:string)=>{if(ids.value.length<20)ids.value=[...ids.value,id];},onClearSelection:()=>{ids.value=[];}})});
 try{app.mount(el);await flush();[...el.querySelectorAll('button')].find(b=>b.textContent==='全选')!.click();await flush();assert.match(el.textContent!,/已选中前 20 项/);[...el.querySelectorAll('button')].find(b=>b.textContent==='清空选择')!.click();await flush();assert.equal(ids.value.length,0);assert.doesNotMatch(el.textContent!,/已选中前 20 项/);}finally{app.unmount();el.remove();}
});
test('switching courses selects the destination teaching period even with synchronous resource replacement',async()=>{
 const el=document.createElement('div');document.body.append(el);const current=ref<any>(course),items=ref<any[]>([resource]);
 const app=createApp({render:()=>h(Schedule,{course:current.value,resources:items.value,teachers:[],client:{getCourseLessons:async()=>[]},downloadableIds:[],selectedIds:[]})});
 try{app.mount(el);await flush();current.value={...course,id:'java'};items.value=[{...resource,id:'java-r',courseId:'java',year:2024,semester:'秋',title:'Java 新资料'}];await flush();assert.equal((el.querySelector('[aria-label="教学年份"]')as HTMLSelectElement).value,'2024');assert.match(el.textContent!,/Java 新资料/);}finally{app.unmount();el.remove();}
});
test('resources in another teaching period remain discoverable from the course view',async()=>{
 const el=document.createElement('div');document.body.append(el);
 const items=[{...resource,id:'old',year:2026,semester:'秋',title:'旧秋季课件'},{...resource,id:'new',year:2026,semester:'春',title:'11',originalName:'计算机组成原理2.2(1).pdf',week:1,createdAt:'2026-11-03'}];
 const selected=ref(['old']);
 const app=createApp({render:()=>h(Schedule,{course,resources:items,teachers:[],client:{getCourseLessons:async()=>[]},downloadableIds:['old','new'],selectedIds:selected.value,onClearSelection:()=>{selected.value=[];}})});
 try{app.mount(el);await flush();assert.equal((el.querySelector('[aria-label="教学学期"]')as HTMLSelectElement).value,'秋');assert.doesNotMatch(el.querySelector('.schedule-main')!.textContent!,/计算机组成原理/);const switcher=el.querySelector('[aria-label="查看2026年春季的1份资料"]')as HTMLButtonElement;assert.ok(switcher,'course must expose resources hidden by the teaching-period filter');switcher.click();await flush();assert.equal((el.querySelector('[aria-label="教学学期"]')as HTMLSelectElement).value,'春');assert.match(el.querySelector('.schedule-main')!.textContent!,/11/);assert.deepEqual(selected.value,[]);assert.equal(el.querySelectorAll('.schedule-resource').length,1);}finally{app.unmount();el.remove();}
});
test('unmarked historical resources do not display an unsaved lesson editor',async()=>{
 const el=document.createElement('div');document.body.append(el);const app=createApp({render:()=>h(Schedule,{course,resources:[{...resource,week:null}],teachers:[],client:{getCourseLessons:async()=>[]},canManage:true,downloadableIds:['r'],selectedIds:[]})});
 try{app.mount(el);await flush();assert.ok(el.querySelector('.schedule-edit')===null,'historical resources must not expose a lesson editor before editing');}finally{app.unmount();el.remove();}
});
