import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {parse,compileScript} from '@vue/compiler-sfc';
import {Window} from 'happy-dom';
const window=new Window({url:'http://localhost/bluehub'});
for(const key of ['window','document','navigator','history','Node','Document','ShadowRoot','Element','HTMLElement','SVGElement','File','Event','CustomEvent','localStorage'] as const)Object.defineProperty(globalThis,key,{value:key==='window'?window:window[key as keyof Window],configurable:true});
const {createApp,h,nextTick}=await import('vue');const {createRouter,createMemoryHistory}=await import('vue-router');const require=createRequire(import.meta.url);
const flush=async()=>{await new Promise(resolve=>setImmediate(resolve));await nextTick();};let cached:any;
async function load(){
 if(cached)return cached;
 const bundle=await build({tsconfig:resolve('apps/iwiki-web/tsconfig.json'),stdin:{contents:"export {default as Person} from './BlueHubPerson.vue';export {default as Report} from './BlueHubReport.vue';export {useBlueHub} from './store';",resolveDir:resolve('apps/iwiki-web/src/features/bluehub')},bundle:true,write:false,platform:'node',format:'esm',define:{'import.meta.env':JSON.stringify({BASE_URL:'/'})},plugins:[{name:'personal-vue',setup(b){b.onResolve({filter:/^(vue|vue-router)$/},a=>({path:a.path==='vue-router'?import.meta.resolve(a.path):pathToFileURL(require.resolve(a.path)).href,external:true}));b.onLoad({filter:/\.vue$/},a=>{const {descriptor}=parse(readFileSync(a.path,'utf8'),{filename:a.path});return {contents:compileScript(descriptor,{id:a.path,inlineTemplate:true}).content,loader:'ts',resolveDir:dirname(a.path)};});}}]});
 cached=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));return cached;
}
async function mount(component:any,path='/bluehub/people/lin'){
 const routes=[['/bluehub','bluehub-home'],['/bluehub/people/:memberId','bluehub-person'],['/bluehub/people/:memberId/report','bluehub-report'],['/bluehub/atlas','bluehub-atlas'],['/bluehub/library','bluehub-library'],['/bluehub/library/:documentId','bluehub-document']].map(([path,name])=>({path,name,component:{render:()=>null}}));const router=createRouter({history:createMemoryHistory(),routes});await router.push(path!);const container=document.createElement('div');document.body.append(container);const app=createApp({render:()=>h(component)});app.use(router);app.mount(container);await flush();return {container,router,close(){app.unmount();container.remove();}};
}
function click(container:HTMLElement,text:string){const button=Array.from(container.querySelectorAll('button')).find(x=>x.textContent?.includes(text));assert.ok(button,text);button.click();}
function fill(input:HTMLInputElement|HTMLTextAreaElement,value:string){input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}
test('person owner creates an actual private timeline record and switching to teacher hides it live',async()=>{
 const {Person,useBlueHub}=await load(),hub=useBlueHub();hub.setRole('student');const page=await mount(Person);
 try{click(page.container,'记录新经历');await flush();const form=page.container.querySelector('.person-add form')!;fill(form.querySelector('input')!,'独有的私人复盘');fill(form.querySelector('textarea')!,'仅本人可见的具体内容');const visibility=form.querySelector('select')!;visibility.value='private';visibility.dispatchEvent(new Event('change',{bubbles:true}));await flush();form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await flush();assert.match(page.container.textContent!,/独有的私人复盘/);assert.ok(hub.state.experiences.some((x:any)=>x.title==='独有的私人复盘'));hub.setRole('teacher');await flush();assert.doesNotMatch(page.container.textContent!,/独有的私人复盘|仅本人可见的具体内容/);assert.equal(page.container.querySelector('.person-add'),null);}finally{page.close();}
});
test('teacher validates independent scores then persists period and comment with real history',async()=>{
 const {Person,useBlueHub}=await load(),hub=useBlueHub();hub.setRole('teacher');const page=await mount(Person);
 try{click(page.container,'开启评价模式');await flush();let form=page.container.querySelector('.teacher-panel form')!;form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await flush();assert.match(page.container.querySelector('[role=alert]')!.textContent!,/五个维度/);const fields=form.querySelectorAll('input');for(let i=0;i<5;i++)fill(fields[i]!,String([17,18,19,18,17][i]));fill(form.querySelector('textarea')!,'以复盘材料为依据，建议持续推进跨部门协作。');await flush();form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await flush();const saved=hub.state.evaluations.find((x:any)=>x.memberId==='lin'&&x.period==='2028年秋季学期');assert.deepEqual(Array.from(saved.scores),[17,18,19,18,17]);assert.match(page.container.textContent!,/评价已保存/);assert.match(page.container.textContent!,/跨部门协作/);}finally{page.close();}
});
test('report generates actual selected content and clears private edited preview on role switch',async()=>{
 const {Report,useBlueHub}=await load(),hub=useBlueHub();hub.setRole('student');const page=await mount(Report,'/bluehub/people/lin/report');
 try{assert.doesNotMatch(page.container.querySelector('.report-selection')!.textContent!,/独有的私人复盘/);const checkbox=page.container.querySelector('.report-private input') as HTMLInputElement;checkbox.click();await flush();assert.match(page.container.querySelector('.report-selection')!.textContent!,/独有的私人复盘/);click(page.container,'生成述职报告');await flush();assert.match(page.container.querySelector('.report-document')!.textContent!,/仅本人可见的具体内容/);click(page.container,'修改文字');await flush();fill(page.container.querySelector('.report-editor')!,'私人修改报告内容');await flush();hub.setRole('teacher');await flush();assert.equal(page.container.querySelector('.report-editor'),null);assert.doesNotMatch(page.container.textContent!,/私人修改报告内容|独有的私人复盘/);const pdf=Array.from(page.container.querySelectorAll('button')).find(x=>x.textContent==='PDF ↓')!;assert.equal(pdf.disabled,true);}finally{page.close();}
});
test('unknown member is not found and partners expose no invented records',async()=>{
 const {Person,useBlueHub}=await load(),hub=useBlueHub();hub.setRole('teacher');const unknown=await mount(Person,'/bluehub/people/missing');assert.match(unknown.container.textContent!,/没有找到/);unknown.close();
 const partner=hub.state.members.find((x:any)=>x.id.startsWith('partner-'));assert.ok(partner);assert.equal(hub.experiencesFor(partner.id).length,0);const page=await mount(Person,`/bluehub/people/${partner.id}`);
 try{assert.match(page.container.textContent!,/这里还没有/);assert.equal(page.container.querySelectorAll('.timeline-item').length,0);}finally{page.close();}
});
test('exports use edited report text and produce real DOCX and Chinese-font PDF bytes',async()=>{
 const {Report,useBlueHub}=await load(),hub=useBlueHub();hub.setRole('student');const page=await mount(Report,'/bluehub/people/lin/report');
 const originalCreate=URL.createObjectURL,originalRevoke=URL.revokeObjectURL,originalFetch=globalThis.fetch;const blobs:Blob[]=[];const filenames:string[]=[];const anchorPrototype=window.HTMLAnchorElement.prototype,originalClick=anchorPrototype.click;
 URL.createObjectURL=(blob:Blob)=>{blobs.push(blob);return `blob:test-${blobs.length}`;};URL.revokeObjectURL=()=>undefined;anchorPrototype.click=function(){filenames.push(this.download);};
 globalThis.fetch=async(input:any)=>{assert.match(String(input),/\/fonts\/resume-cjk\.ttf$/);return new Response(readFileSync(resolve('apps/iwiki-web/public/fonts/resume-cjk.ttf')));};
 try{click(page.container,'生成述职报告');await flush();click(page.container,'修改文字');await flush();fill(page.container.querySelector('.report-editor')!,'# 吴欢倩的述职\n## 实际贡献\n已编辑的中文导出内容 & 证明材料。');await flush();click(page.container,'Word ↓');await flush();assert.equal(blobs.length,1);assert.ok((await blobs[0]!.text()).includes('已编辑的中文导出内容 &amp; 证明材料。'));assert.equal(filenames[0],'吴欢倩个人述职报告.docx');click(page.container,'PDF ↓');
  for(let i=0;i<200&&blobs.length<2;i++)await new Promise(resolve=>setTimeout(resolve,30));await flush();assert.equal(blobs.length,2,page.container.querySelector('[role=alert]')?.textContent||'PDF did not complete');const bytes=new Uint8Array(await blobs[1]!.arrayBuffer());assert.equal(new TextDecoder().decode(bytes.slice(0,5)),'%PDF-');const {PDFDocument}=await import('pdf-lib');const pdf=await PDFDocument.load(bytes);assert.ok(pdf.getPageCount()>=1);assert.equal(filenames[1],'吴欢倩个人述职报告.pdf');assert.match(page.container.textContent!,/PDF 文件已导出/);
 }finally{page.close();URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke;globalThis.fetch=originalFetch;anchorPrototype.click=originalClick;}
});
test('report editor stays available when a user clears all text before rewriting',async()=>{
 const {Report,useBlueHub}=await load();useBlueHub().setRole('student');const page=await mount(Report,'/bluehub/people/lin/report');
 try{click(page.container,'生成述职报告');await flush();click(page.container,'修改文字');await flush();fill(page.container.querySelector('.report-editor')!,'');await flush();const editor=page.container.querySelector('.report-editor');assert.ok(editor,'clearing text should not unmount the editor');fill(editor as HTMLTextAreaElement,'重新写下的报告');await flush();assert.equal((page.container.querySelector('.report-editor') as HTMLTextAreaElement).value,'重新写下的报告');}finally{page.close();}
});
