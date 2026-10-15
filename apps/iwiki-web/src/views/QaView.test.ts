import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window, type HTMLElement as HappyElement } from 'happy-dom';
import { QA_CURATION } from '../../../iwiki-api/src/services/qa-curation';

const dom = new Window();
for (const name of ['window','document','Node','Document','Element','HTMLElement','SVGElement','ShadowRoot','Event','location','navigator','history'] as const)
  Object.defineProperty(globalThis,name,{configurable:true,value:name==='window'?dom:dom[name as keyof Window]});
const {createApp,nextTick}=await import('vue');
const {createMemoryHistory,createRouter}=await import('vue-router');
const {compileScript,parse}=await import('@vue/compiler-sfc');
const bundle=await build({
 stdin:{contents:"export {default} from './QaView.vue'; export {api} from '@/services/api';",resolveDir:resolve('apps/iwiki-web/src/views')},
 bundle:true,write:false,platform:'node',format:'esm',alias:{'@':resolve('apps/iwiki-web/src')},define:{'import.meta.env':'{}'},
 plugins:[{name:'qa-view',setup(builder){
  builder.onResolve({filter:/^(vue|vue-router|pinia)$/},args=>({path:import.meta.resolve(args.path),external:true}));
  builder.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));
  builder.onLoad({filter:/\.vue$/},args=>{
   if(!args.path.endsWith('QaView.vue'))return {contents:'export default {render:()=>null}',loader:'js'};
   const {descriptor}=parse(readFileSync(args.path,'utf8'),{filename:args.path});
   return {contents:compileScript(descriptor,{id:args.path,inlineTemplate:true}).content,loader:'ts',resolveDir:dirname(args.path)};
  });
 }}],
});
const {default:View,api}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const base={source:'page',quote:'',title:'学习与校园经验',href:'/space/public/page/public',authorName:'同学',createdAt:'2026-04-21',replies:[],pageId:'public',classification:undefined as {theme:string;group:string}|undefined};
const records=[
 {...base,id:'gpa-1',pageId:'gpa-page',content:'课程绩点怎么计算',classification:{theme:'study',group:'gpa'},replyCount:1,replies:[{id:'reply-1',userName:'学长',content:'按课程学分加权。'}]},
 {...base,id:'repair-1',pageId:'repair-page',content:'宿舍门坏了怎么报修',classification:{theme:'campus',group:'repair'},replyCount:1,replies:[{id:'reply-2',userName:'同学',content:'向宿管报修。'}]},
 {...base,id:'new-1',content:'新同学刚提出的问题',replyCount:0},
];
async function mountQa(path='/qa',overrides:{total?:number;recentPageIds?:string[]}={}){
 const requests:any[]=[];
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/qa',component:View},{path:'/home',component:{render:()=>null}},{path:'/space/:space/page/:page',component:{render:()=>null}}]});
 await router.push(path);
 api.getQaQuestions=async(options:any={})=>{
  requests.push(options);
  const candidates=records.filter(q=>(!options.q||q.content.includes(options.q))&&(options.status!=='answered'||q.replyCount>0)&&(options.status!=='open'||q.replyCount===0));
  const filtered=candidates.filter(q=>(!options.theme||q.classification?.theme===options.theme)&&(!options.group||(options.group==='uncategorized'?!q.classification:q.classification?.group===options.group)));
  return {questions:filtered.map(q=>options.q ? {...q,match:{text:q.replies[0]?.content ?? q.content,source:q.replyCount?'reply':'question',terms:['课程'],updatedAt:'2026-10-15'}} : q),search:options.q?{mode:'hybrid',degraded:false}:undefined,total:overrides.total??filtered.length,limit:20,offset:0,
   directory:{themes:QA_CURATION.themes.map(x=>({...x,count:candidates.filter(q=>q.classification?.theme===x.id).length})),groups:QA_CURATION.groups.map(x=>({...x,count:candidates.filter(q=>q.classification?.group===x.id).length})),scenes:QA_CURATION.scenes.map(x=>({...x,count:1})),uncategorized:candidates.filter(q=>!q.classification).length},
   guides:(!options.theme||options.theme==='campus')?[{...QA_CURATION.guides[0],sources:[{id:'repair-1',title:'宿舍门坏了怎么报修',href:'/space/public/page/public?comment=repair-1'}]}]:[],
  };
 };
 api.getRecentRead=async()=>({records:(overrides.recentPageIds??[]).map(pageId=>({record:{pageId}}))} as any);
 const host=dom.document.createElement('div');dom.document.body.append(host);const app=createApp(View);app.use(router);app.mount(host as unknown as Element);
 await settle();return {host,router,requests,stop(){app.unmount();host.remove();}};
}
async function settle(){await nextTick();await new Promise(resolve=>setTimeout(resolve,300));await nextTick();}
function button(host:HappyElement,label:string){const found=[...host.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label||b.textContent?.trim()===label);assert.ok(found,`button ${label} exists`);return found as unknown as HTMLButtonElement;}

test('QA uses package directories and topic/group clicks update shareable filters while retaining answers',async()=>{
 const page=await mountQa();
 try{
  assert.equal(page.host.querySelectorAll('[data-qa-theme]').length,4);
  assert.equal(page.host.querySelectorAll('[data-qa-group]').length,19);
  button(page.host,'学业发展').click();await settle();
  assert.equal(page.router.currentRoute.value.query.theme,'study');
  assert.equal(page.host.querySelectorAll('.qa-question').length,1);
  assert.equal(button(page.host,'全部主题').querySelector('span')?.textContent,'3');
  assert.match(page.host.querySelector('.qa-question')!.textContent!,/课程绩点怎么计算/);
  button(page.host,'成绩与绩点').click();await settle();
  assert.equal(page.router.currentRoute.value.query.group,'gpa');
  const reply=page.host.querySelector('.qa-question footer button') as unknown as HTMLButtonElement;reply.click();await nextTick();
  assert.match(page.host.querySelector('.qa-thread')!.textContent!,/按课程学分加权/);
  button(page.host,'等待回答').click();await settle();
  assert.equal(page.host.querySelectorAll('.qa-question').length,0);
  assert.match(page.host.textContent!,/没有找到相关问题/);
  button(page.host,'全部问题').click();await settle();
  button(page.host,'全部主题').click();await settle();
  assert.equal(page.router.currentRoute.value.query.theme,undefined);assert.equal(page.router.currentRoute.value.query.group,undefined);
  assert.equal(page.host.querySelectorAll('.qa-question').length,0);
  assert.ok(page.host.querySelector('.qa-ask'));
 }finally{page.stop();}
});

test('QA package home is search-first and moves raw questions into filtered results',async()=>{
 const page=await mountQa('/qa',{total:183});
 try{
  assert.ok(page.host.querySelector('.qa-ask'));
  assert.match(page.host.querySelector('.qa-ask')!.textContent!,/183 条历史问答/);
  assert.equal(page.host.querySelectorAll('.qa-domain').length,4);
  assert.equal(page.host.querySelectorAll('.qa-scene').length,4);
  assert.equal(page.host.querySelectorAll('.qa-question').length,0);
  button(page.host,'学业发展').click();await settle();
  assert.ok(page.host.querySelector('.qa-results-layout'));
  assert.ok(page.host.querySelector('.qa-filter'));
  const question=page.host.querySelector('.qa-question');assert.ok(question);
  assert.equal(question.querySelector('a')?.getAttribute('href'),'/space/public/page/public');
 }finally{page.stop();}
});

test('QA home recommends answered questions from recently read pages first',async()=>{
 const page=await mountQa('/qa',{recentPageIds:['repair-page']});
 try{
  const recommendations=[...page.host.querySelectorAll('.qa-recommendation')];
  assert.equal(recommendations.length,2);
  assert.match(recommendations[0].textContent!,/宿舍门坏了怎么报修/);
  assert.match(recommendations[0].textContent!,/来自你最近阅读的文档/);
  assert.equal(page.host.querySelectorAll('.qa-domain').length,4);
  assert.ok(page.host.querySelector('.qa-domain-examples a'));
 }finally{page.stop();}
});

test('QA navigation resets stale result filters when opening the directory or all questions',async()=>{
 const page=await mountQa('/qa?view=all&theme=study&group=gpa&status=answered&offset=20&q=绩点');
 try{
  button(page.host,'返回问答目录').click();await settle();
  assert.deepEqual(page.router.currentRoute.value.query,{});
  await page.router.push('/qa?theme=study&group=gpa&status=open&q=绩点');await settle();
  const allQuestions=page.host.querySelector('.qa-page-heading .qa-link') as unknown as HTMLButtonElement;
  allQuestions.click();await settle();
  assert.deepEqual(page.router.currentRoute.value.query,{view:'all'});
 }finally{page.stop();}
});

test('QA deep links restore taxonomy, searches keep it and guide details retain native source links',async()=>{
 const page=await mountQa('/qa?theme=study&group=gpa');
 try{
  assert.equal(button(page.host,'成绩与绩点').getAttribute('aria-pressed'),'true');
  const input=page.host.querySelector('textarea[aria-label="描述你的问题"]') as unknown as HTMLTextAreaElement;input.value='绩点';input.dispatchEvent(new Event('input',{bubbles:true}));await nextTick();button(page.host,'查找答案').click();await settle();
  assert.equal(page.router.currentRoute.value.query.group,'gpa');assert.equal(page.router.currentRoute.value.query.q,'绩点');
  await page.router.push('/qa?theme=campus&group=repair');await settle();
  const guide=page.host.querySelector('details.qa-guide');assert.ok(guide);
  assert.match(guide.textContent!,/后勤服务报修系统/);
  assert.equal(guide.querySelector('a')?.getAttribute('href'),'/space/public/page/public?comment=repair-1');
  await page.router.push('/qa?group=uncategorized');await settle();assert.match(page.host.querySelector('.qa-question')!.textContent!,/新同学刚提出的问题/);
 }finally{page.stop();}
});

test('QA rapid search cancellation leaves pagination usable',async()=>{
 const page=await mountQa('/qa?view=all',{total:21});
 try{
  const input=page.host.querySelector('textarea[aria-label="描述你的问题"]') as unknown as HTMLTextAreaElement;
  input.value='临时输入';input.dispatchEvent(new Event('input',{bubbles:true}));await nextTick();
  input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));await settle();
  assert.equal(button(page.host,'下一页').disabled,false);
  button(page.host,'下一页').click();await settle();assert.equal(page.router.currentRoute.value.query.offset,'20');
 }finally{page.stop();}
});

// Search is explicit; typing and example clicks must not spend provider requests.
test('QA question composer submits only on request and preserves directory navigation',async()=>{
 const page=await mountQa();
 try{
  const input=page.host.querySelector('textarea[aria-label="描述你的问题"]') as unknown as HTMLTextAreaElement;
  assert.ok(input,'question composer exists');
  const count=page.requests.length;
  input.value='南校怎么去中珠';input.dispatchEvent(new Event('input',{bubbles:true}));await settle();
  assert.equal(page.requests.length,count);
  assert.equal(page.router.currentRoute.value.query.q,undefined);
  assert.equal(button(page.host,'查找答案').disabled,false);
  const example=page.host.querySelector('[data-qa-example]') as unknown as HTMLButtonElement;
  example.click();await settle();
  assert.equal(input.value,example.textContent!.trim());
  assert.equal(page.requests.length,count);
  input.value='宿舍';input.dispatchEvent(new Event('input',{bubbles:true}));await nextTick();
  button(page.host,'查找答案').click();await settle();
  assert.equal(page.router.currentRoute.value.query.q,'宿舍');
  assert.match(page.host.querySelector('.qa-question')!.textContent!,/宿舍门坏了怎么报修/);
  button(page.host,'校园生活').click();await settle();
  assert.equal(page.router.currentRoute.value.query.theme,'campus');
  assert.equal(page.router.currentRoute.value.query.q,'宿舍');
 }finally{page.stop();}
});

test('QA section navigation retains an unfinished answer without refetching',async()=>{
 const page=await mountQa('/qa?view=all');
 try{
  (page.host.querySelector('.qa-question footer button') as unknown as HTMLButtonElement).click();await nextTick();
  const input=page.host.querySelector('.qa-thread textarea') as unknown as HTMLTextAreaElement;
  input.value='还没有发布的回答';input.dispatchEvent(new Event('input',{bubbles:true}));await nextTick();
  const count=page.requests.length;
  await page.router.push({query:page.router.currentRoute.value.query,hash:'#qa-records'});await settle();
  assert.equal(page.requests.length,count);
  assert.equal((page.host.querySelector('.qa-thread textarea') as unknown as HTMLTextAreaElement)?.value,'还没有发布的回答');
 }finally{page.stop();}
});

test('QA keyword input keeps focus while filtered results are pending',async()=>{
 const page=await mountQa('/qa?view=all');
 let release!:()=>void;
 const pending=new Promise<void>(resolve=>{release=resolve;});
 const previous=api.getQaQuestions;
 try{
  api.getQaQuestions=async(options:any)=>{await pending;return previous(options);};
  const input=page.host.querySelector('textarea[aria-label="描述你的问题"]') as unknown as HTMLTextAreaElement;
  input.focus();input.value='绩点';input.dispatchEvent(new Event('input',{bubbles:true}));await nextTick();
  (page.host.querySelector('.qa-composer') as unknown as HTMLFormElement).dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await settle();
  assert.equal(page.router.currentRoute.value.query.q,'绩点');
  assert.ok(Object.is(page.host.querySelector('textarea[aria-label="描述你的问题"]'),input),'keyword control remains mounted during request');
  assert.ok(Object.is(dom.document.activeElement,input),'keyword input keeps focus');
  assert.doesNotMatch(page.host.textContent!,/没有找到相关问题/);
  release();await settle();
 }finally{release();api.getQaQuestions=previous;page.stop();}
});


test('QA search previews the matching answer and retains provenance',async()=>{
 const page=await mountQa('/qa?q=绩点');
 try{
  assert.match(page.host.querySelector('.qa-match')!.textContent!,/按课程学分加权/);
  assert.ok(page.host.querySelector('.qa-match mark'));
  assert.equal(page.host.querySelector('.qa-match a')?.getAttribute('href'),'/space/public/page/public');
  assert.match(page.host.querySelector('.qa-query')!.textContent!,/语义与关键词/);
  assert.equal((page.host.querySelector('textarea[aria-label="描述你的问题"]') as unknown as HTMLTextAreaElement).value,'绩点');
 }finally{page.stop();}
});
