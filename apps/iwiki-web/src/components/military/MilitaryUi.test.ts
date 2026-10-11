import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { Window } from 'happy-dom';
import { militaryBank } from '../../utils/military/bank';
import type { MilitaryClient,MilitaryResource } from '../../types/military';

const dom=new Window({url:'http://localhost/military'});
for(const name of ['window','document','navigator','Node','Document','ShadowRoot','Element','HTMLElement','SVGElement','Event','File','history'] as const)
  Object.defineProperty(globalThis,name,{value:name==='window'?dom:dom[name as keyof Window],configurable:true});
const {createApp,h,ref,nextTick}=await import('vue');
const {createRouter,createMemoryHistory}=await import('vue-router');
// Download fixtures use synthetic blob URLs. happy-dom otherwise navigates them
// instead of performing the browser's native file download.
document.addEventListener('click',event=>{if((event.target as HTMLElement).closest?.('a[download]'))event.preventDefault();});
const require=createRequire(import.meta.url);
const bundle=await build({stdin:{contents:"export {default as Practice} from './MilitaryPractice.vue'; export {default as Catalog} from './MilitaryPracticeCatalog.vue'; export {default as Navigation} from './MilitaryNavigation.vue'; export {default as Resources} from './MilitaryResources.vue'; export {default as Preview} from './MilitaryPreview.vue'",resolveDir:resolve('apps/iwiki-web/src/components/military')},bundle:true,write:false,platform:'node',format:'esm',alias:{'@':resolve('apps/iwiki-web/src')},define:{'import.meta.env':'{}'},plugins:[{name:'military-ui',setup(builder){
  builder.onResolve({filter:/^(vue|vue-router)$/},args=>({path:args.path==='vue-router'?import.meta.resolve(args.path):pathToFileURL(require.resolve(args.path)).href,external:true}));
  builder.onLoad({filter:/SlPdfViewer\.vue$/},()=>({contents:'export default { render: () => null }',loader:'js'}));
  builder.onLoad({filter:/CourseBrand\.vue$/},()=>({contents:'export default { render: () => null }',loader:'js'}));
  builder.onLoad({filter:/\.vue$/},args=>{const{descriptor}=parse(readFileSync(args.path,'utf8'),{filename:args.path});return{contents:compileScript(descriptor,{id:args.path,inlineTemplate:true}).content,loader:'ts',resolveDir:dirname(args.path)};});
}}]});
const ui=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const flush=async()=>{await new Promise(resolve=>setImmediate(resolve));await nextTick();};
function button(host:Element,text:string){const result=Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.trim()===text);assert.ok(result,`missing button ${text}`);return result;}
async function mount(component:any,props:any){const host=document.createElement('div');document.body.append(host);const app=createApp({render:()=>h(component,props)});const router=createRouter({history:createMemoryHistory(),routes:[{path:'/military',component:{render:()=>null}}]});await router.push('/military');app.use(router);app.mount(host);await flush();return{host,router,stop:()=>{app.unmount();host.remove();}};}
const item:MilitaryResource={id:'r1',title:'复习提纲',kind:'复习笔记',year:2026,note:'原件',originalName:'notes.pdf',mime:'application/pdf',sizeBytes:1024,authorId:'alice',authorName:'Alice',createdAt:'2026-10-08T08:00:00Z',updatedAt:'2026-10-08T08:00:00Z',version:1,canManage:true,previewable:true};
const client=(overrides:Partial<MilitaryClient>={}):MilitaryClient=>({listResources:async()=>[item],upload:async()=>({id:'receipt',originalName:'notes.pdf',mime:'application/pdf',sizeBytes:1024}),register:async()=>item,update:async()=>({...item,version:2}),remove:async()=>{},file:async()=>new Blob(['pdf'],{type:'application/pdf'}),...overrides});

test('actual practice controls distinguish single/multi, show plain question text and reveal without grading',async()=>{
  dom.localStorage.clear();const props={accountId:'alice',selection:{section:'practice',group:militaryBank.groups[0].id,scope:'all',kind:''}};
  const{host,stop}=await mount(ui.Practice,props);
  try{
    const radios=host.querySelectorAll('input[type=radio]');assert.ok(radios.length>=2);assert.ok(radios[0].closest('label')?.textContent);
    button(host,'查看答案').click();await flush();assert.match(host.textContent!,/已做 0/);assert.match(host.textContent!,/正确答案/);assert.equal(host.querySelector('button[type=submit]'),null);
    button(host,'重做本题').click();const select=host.querySelector('[aria-label="题目类型"]') as HTMLSelectElement;select.value='multi';select.dispatchEvent(new Event('change',{bubbles:true}));await flush();
    assert.ok(host.querySelectorAll('input[type=checkbox]').length>=2);assert.equal(host.querySelectorAll('input[type=radio]').length,0);
    const choice=host.querySelector('input[type=checkbox]') as HTMLInputElement;choice.click();await flush();assert.match(host.textContent!,/已做 0/);button(host,'提交答案').click();await flush();assert.match(host.textContent!,/已做 1/);
  }finally{stop();}
});

test('incomplete source questions identify missing fields and disable grading but allow reveal',async()=>{
  dom.localStorage.clear();const q=militaryBank.questions.find(q=>!q.options.length)!;
  const{host,stop}=await mount(ui.Practice,{accountId:'alice',selection:{section:'practice',group:q.groupId,scope:'all',kind:''}});
  try{const card=host.querySelector(`[data-question-id="${q.id}"]`) as HTMLButtonElement;assert.ok(card);card.click();await flush();assert.match(host.textContent!,/缺少选项/);assert.match(host.textContent!,/缺少答案/);assert.equal(host.querySelector('button[type=submit]'),null);button(host,'查看答案').click();await flush();assert.match(host.textContent!,/已做 0/);}finally{stop();}
});

test('mobile navigation has exactly two main functions, closes on selection/Escape/backdrop and restores focus; desktop Tab exits',async()=>{
  dom.innerWidth=390;const router=createRouter({history:createMemoryHistory(),routes:[{path:'/military',component:{render:()=>null}}]});await router.push('/military');const open=ref(false),host=document.createElement('div');document.body.append(host);
  const app=createApp({render:()=>h('div',[h(ui.Navigation,{open:open.value,onClose:()=>open.value=false}),h('div',{'data-military-dismiss-backdrop':'',onClick:()=>open.value=false}),h('main',[h('button',{id:'trigger',onClick:()=>open.value=true},'Open')])])});app.use(router);app.mount(host);await flush();
  try{
    assert.equal(host.querySelectorAll('[data-section]').length,2);
    const trigger=host.querySelector('#trigger') as HTMLButtonElement;trigger.focus();trigger.click();await flush();const sidebar=host.querySelector('aside')!;
    assert.equal((host.querySelector('main') as HTMLElement).inert,true);assert.ok(sidebar.contains(document.activeElement));
    const key=new dom.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});sidebar.dispatchEvent(key as unknown as Event);await flush();assert.equal(open.value,false);assert.equal(document.activeElement,trigger);
    trigger.click();await flush();(host.querySelector('[data-military-dismiss-backdrop]') as HTMLElement).click();await flush();assert.equal(open.value,false);assert.equal(document.activeElement,trigger);
    trigger.click();await flush();(sidebar.querySelector('[data-section="resources"]') as HTMLElement).click();await flush();assert.equal(open.value,false);assert.equal(router.currentRoute.value.query.section,'resources');
    const tab=new dom.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true});sidebar.dispatchEvent(tab as unknown as Event);assert.equal(tab.defaultPrevented,false);
    dom.innerWidth=1200;dom.dispatchEvent(new dom.Event('resize'));open.value=true;await flush();const desktopTab=new dom.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true});sidebar.dispatchEvent(desktopTab as unknown as Event);assert.equal(desktopTab.defaultPrevented,false);assert.equal((host.querySelector('main') as HTMLElement).inert,false);
  }finally{app.unmount();host.remove();dom.innerWidth=1024;}
});

test('real resource list exposes metadata and owner maintenance; failed form keeps input and retry state',async()=>{
  const c=client({register:async()=>{throw Error('登记失败，请重试');}});const{host,stop}=await mount(ui.Resources,{accountId:'alice',selection:{section:'resources',group:militaryBank.groups[0].id,scope:'all',kind:''},client:c});
  try{
    assert.match(host.textContent!,/Alice/);assert.match(host.textContent!,/1.*KiB/);assert.ok(button(host,'编辑'));button(host,'上传资料').click();await flush();
    const title=document.querySelector('[aria-label="资料标题"]') as HTMLInputElement;title.value='新资料';title.dispatchEvent(new Event('input',{bubbles:true}));const file=document.querySelector('input[type=file]') as HTMLInputElement;
    Object.defineProperty(file,'files',{value:[new File(['pdf'],'notes.pdf')],configurable:true});file.dispatchEvent(new Event('change',{bubbles:true}));(document.querySelector('form.military-form') as HTMLFormElement).dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await flush();
    assert.equal(title.value,'新资料');assert.equal((title.closest('fieldset') as HTMLFieldSetElement).disabled,true);assert.match(document.body.textContent!,/原件已上传/);assert.match(document.body.textContent!,/登记失败/);assert.ok(button(document.body,'重试登记'));
    // This happy-dom version only implements own-attribute :disabled. Model the
    // browser's inherited fieldset state at that native-selector boundary.
    for(const control of Array.from(title.closest('fieldset')!.querySelectorAll<HTMLElement>('input,select,textarea'))){const nativeMatches=control.matches.bind(control);control.matches=selector=>selector===':disabled'?(nativeMatches(selector)||(control.closest('fieldset') as HTMLFieldSetElement).disabled):nativeMatches(selector);}
    const retry=button(document.body,'重试登记'),discard=button(document.body,'重新选择文件');
    discard.focus();const tab=new dom.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true});discard.dispatchEvent(tab as unknown as Event);assert.equal(tab.defaultPrevented,true);assert.equal(document.activeElement===retry,true,'forward Tab must wrap past the disabled fieldset to receipt retry');
    const reverseTab=new dom.KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true});retry.dispatchEvent(reverseTab as unknown as Event);assert.equal(reverseTab.defaultPrevented,true);assert.equal(document.activeElement===discard,true,'reverse Tab must wrap among usable actions only');
    button(document.body,'取消').click();await flush();assert.equal(document.querySelector('.military-form'),null);
  }finally{stop();}
  const readonly=await mount(ui.Resources,{accountId:'bob',selection:{section:'resources',group:militaryBank.groups[0].id,scope:'all',kind:''},client:client({listResources:async()=>[{...item,canManage:false}]})});
  try{assert.equal(Array.from(readonly.host.querySelectorAll('button')).filter(b=>['编辑','移除'].includes(b.textContent!.trim())).length,0);}finally{readonly.stop();}
});

test('Office preview failure keeps authenticated original download actionable and revokes replacement image URLs',async()=>{
  const create=URL.createObjectURL,revoke=URL.revokeObjectURL;const revoked:string[]=[];let n=0;URL.createObjectURL=()=>`blob:military-${++n}`;URL.revokeObjectURL=url=>{revoked.push(url);};
  const selected=ref({...item,mime:'image/png',originalName:'photo.png'});const c=client({file:async(id,preview)=>{if(preview&&selected.value.mime==='application/vnd.ms-powerpoint')throw Object.assign(Error('转换不可用'),{status:503,code:'preview-unavailable'});return new Blob(['bytes'],{type:selected.value.mime});}});
  const host=document.createElement('div');document.body.append(host);const app=createApp({render:()=>h(ui.Preview,{resource:selected.value,client:c})});app.mount(host);await flush();
  try{assert.ok(host.querySelector('img'));selected.value={...item,id:'office',mime:'application/vnd.ms-powerpoint',originalName:'slides.ppt'};await flush();assert.ok(revoked.includes('blob:military-1'));assert.match(host.textContent!,/下载原文件/);assert.match(host.textContent!,/预览/);button(host,'下载原文件').click();await flush();await new Promise(resolve=>setTimeout(resolve,20));assert.ok(revoked.includes('blob:military-2'));}finally{app.unmount();host.remove();URL.createObjectURL=create;URL.revokeObjectURL=revoke;}
});

test('owner removal requires confirmation before the versioned soft-delete action and restores its trigger',async()=>{
  let removed=false;const{host,stop}=await mount(ui.Resources,{accountId:'alice',selection:{section:'resources',group:militaryBank.groups[0].id,scope:'all',kind:''},client:client({listResources:async()=>removed?[]:[item],remove:async(id,version)=>{assert.equal(id,'r1');assert.equal(version,1);removed=true;}})});
  try{const trigger=button(host,'移除');trigger.focus();trigger.click();await flush();assert.equal(removed,false);assert.ok(document.querySelector('[aria-labelledby="military-delete-title"]'));button(document.body,'取消').click();await flush();assert.equal(removed,false);assert.equal(document.activeElement,trigger);trigger.click();await flush();button(document.body,'确认移除').click();await flush();assert.equal(removed,true);assert.equal(document.querySelector('[aria-labelledby="military-delete-title"]'),null);assert.match(host.textContent!,/暂时没有资料/);}finally{stop();}
});

for(const outcome of ['success','failure'] as const)test(`cancelled delayed deletion ${outcome} cannot affect a new selected resource`,async()=>{
  const other={...item,id:'r2',title:'第二份资料',version:2};let firstSignal:AbortSignal|undefined;let finishFirst!:()=>void;let rejectFirst!:(reason:Error)=>void;let finishSecond!:()=>void;let removedSecond=false;
  const{host,stop}=await mount(ui.Resources,{accountId:'alice',selection:{section:'resources',group:militaryBank.groups[0].id,scope:'all',kind:''},client:client({listResources:async()=>removedSecond?[item]:[item,other],remove:async(id,version,signal)=>{if(id==='r1'){assert.equal(version,1);firstSignal=signal;return new Promise<void>((resolve,reject)=>{finishFirst=resolve;rejectFirst=reject;});}assert.equal(id,'r2');assert.equal(version,2);return new Promise<void>(resolve=>{finishSecond=()=>{removedSecond=true;resolve();};});}})});
  try{
    button(host.querySelectorAll('article')[0],'移除').click();await flush();button(document.body,'确认移除').click();await flush();assert.ok(button(document.body,'正在移除…').disabled);
    button(document.body,'取消').click();await flush();button(host.querySelectorAll('article')[1],'移除').click();await flush();
    assert.equal(button(document.body,'确认移除').disabled,false,'new selection must not inherit cancelled busy state');assert.equal(firstSignal?.aborted,true);
    button(document.body,'确认移除').click();await flush();assert.ok(button(document.body,'正在移除…').disabled);
    if(outcome==='failure')rejectFirst(Error('第一份删除失败'));else finishFirst();await flush();
    const dialog=document.querySelector('[aria-labelledby="military-delete-title"]')!;assert.match(dialog.textContent!,/第二份资料/);assert.doesNotMatch(dialog.textContent!,/第一份删除失败/);assert.ok(button(dialog,'正在移除…').disabled,'stale finally must not clear the new operation busy state');assert.doesNotMatch(host.textContent!,/资料已从资料库移除/);
    finishSecond();await flush();assert.equal(document.querySelector('[aria-labelledby="military-delete-title"]'),null);assert.equal(host.querySelectorAll('article').length,1);
  }finally{stop();}
});

test('a failed deletion error is cleared when its confirmation is cancelled and another resource is opened',async()=>{
  const other={...item,id:'r2',title:'第二份资料'};const{host,stop}=await mount(ui.Resources,{accountId:'alice',selection:{section:'resources',group:militaryBank.groups[0].id,scope:'all',kind:''},client:client({listResources:async()=>[item,other],remove:async()=>{throw Error('第一份删除失败');}})});
  try{button(host.querySelectorAll('article')[0],'移除').click();await flush();button(document.body,'确认移除').click();await flush();assert.match(document.querySelector('[aria-labelledby="military-delete-title"]')!.textContent!,/第一份删除失败/);button(document.body,'取消').click();await flush();button(host.querySelectorAll('article')[1],'移除').click();await flush();const dialog=document.querySelector('[aria-labelledby="military-delete-title"]')!;assert.match(dialog.textContent!,/第二份资料/);assert.doesNotMatch(dialog.textContent!,/第一份删除失败/);assert.equal(button(dialog,'确认移除').disabled,false);}finally{stop();}
});


test('practice chapter and wrong-review controls in content route to the selected bank and preserve scope',async()=>{
  dom.localStorage.clear();
  const router=createRouter({history:createMemoryHistory(),routes:[{path:'/military',component:{render:()=>null}}]});
  await router.push('/military?section=practice&group=ch1&scope=all');
  const host=document.createElement('div');document.body.append(host);
  const app=createApp({render:()=>h(ui.Practice,{accountId:'alice',selection:{section:'practice',group:router.currentRoute.value.query.group||'ch1',scope:router.currentRoute.value.query.scope||'all',kind:''}})});
  app.use(router);app.mount(host);await flush();
  try{
    const group=host.querySelector('[aria-label="章节或试卷"]') as HTMLSelectElement;
    assert.ok(group,'bank selection must be available in the main content');
    group.value='ch2';group.dispatchEvent(new Event('change',{bubbles:true}));await flush();
    assert.equal(router.currentRoute.value.query.group,'ch2');assert.match(host.querySelector('h1')!.textContent!,/第二章/);
    const wrong=Array.from(host.querySelectorAll('a')).find(a=>a.textContent==='错题复习');assert.ok(wrong);wrong.click();await flush();
    assert.equal(router.currentRoute.value.query.scope,'wrong');assert.equal(router.currentRoute.value.query.group,'ch2');assert.match(host.textContent!,/当前筛选下没有错题/);
    group.value='ch3';group.dispatchEvent(new Event('change',{bubbles:true}));await flush();
    assert.equal(router.currentRoute.value.query.group,'ch3');assert.equal(router.currentRoute.value.query.scope,'wrong');
    const all=Array.from(host.querySelectorAll('a')).find(a=>a.textContent==='全部练习');assert.ok(all);all.click();await flush();
    assert.equal(router.currentRoute.value.query.scope,'all');assert.ok(host.querySelector('.military-question'));
    router.back();await flush();assert.equal(router.currentRoute.value.query.scope,'wrong');assert.match(host.textContent!,/当前筛选下没有错题/);
    router.back();await flush();assert.equal(router.currentRoute.value.query.group,'ch2');assert.match(host.querySelector('h1')!.textContent!,/第二章/);
  }finally{app.unmount();host.remove();}
});

test('the sidebar keeps only the two module functions on both practice and resource deep links',async()=>{
  const{host,router,stop}=await mount(ui.Navigation,{});
  try{
    const links=()=>Array.from(host.querySelectorAll('nav a')).map(a=>a.textContent?.trim());
    assert.deepEqual(links(),['刷题练习','资料广场']);
    await router.push('/military?section=resources&kind=真题');await flush();
    assert.deepEqual(links(),['刷题练习','资料广场']);
    assert.equal(host.querySelector('[data-section="resources"]')?.getAttribute('aria-current'),'page');
  }finally{stop();}
});


for(const answer of ['A','B'])test(`single option ${answer} immediately grades once and shows semantic color feedback`,async()=>{
  dom.localStorage.clear();const{host,stop}=await mount(ui.Practice,{accountId:'instant',selection:{section:'practice',group:'ch1',scope:'all',kind:''}});
  try{
    assert.equal(host.querySelector('button[type=submit]'),null);
    (host.querySelector(`input[value="${answer}"]`) as HTMLInputElement).click();await flush();
    assert.match(host.textContent!,/已做 1/);
    const panel=host.querySelector('[aria-label="答案与解析"]')!;
    assert.ok(panel);assert.match(panel.textContent!,answer==='A'?/回答正确/:/回答错误/);
    assert.match(panel.textContent!,/国防的主体/);
    assert.ok(panel.classList.contains(answer==='A'?'military-answer--correct':'military-answer--incorrect'));
    assert.ok(host.querySelector('input[value="A"]')!.closest('label')!.classList.contains('military-option--correct'));
    if(answer==='B')assert.ok(host.querySelector('input[value="B"]')!.closest('label')!.classList.contains('military-option--incorrect'));
    assert.equal((host.querySelector('fieldset') as HTMLFieldSetElement).disabled,true);
    // Dispatch a duplicate event without happy-dom clicking through a disabled fieldset.
    (host.querySelector(`input[value="${answer}"]`) as HTMLInputElement).dispatchEvent(new Event('change',{bubbles:true}));await flush();
    assert.match(panel.textContent!,answer==='A'?/回答正确/:/回答错误/);assert.match(host.textContent!,/已做 1/);
    button(host,'重做本题').click();await flush();assert.equal(host.querySelector('[aria-label="答案与解析"]'),null);
    (host.querySelector('input[value="A"]') as HTMLInputElement).click();await flush();assert.match(host.textContent!,/正确率 100%/);assert.match(host.textContent!,/错题 0/);
    button(host,'下一题').click();await flush();assert.equal(host.querySelector('[aria-label="答案与解析"]'),null);assert.equal(host.querySelectorAll('.military-option--correct,.military-option--incorrect').length,0);
  }finally{stop();}
});

test('multi options remain editable and ungraded until explicit submission, then show error colors',async()=>{
  dom.localStorage.clear();const{host,stop}=await mount(ui.Practice,{accountId:'instant-multi',selection:{section:'practice',group:'ch1',scope:'all',kind:''}});
  try{
    const type=host.querySelector('[aria-label="题目类型"]') as HTMLSelectElement;type.value='multi';type.dispatchEvent(new Event('change',{bubbles:true}));await flush();
    (host.querySelector('input[value="A"]') as HTMLInputElement).click();await flush();
    assert.match(host.textContent!,/已做 0/);assert.equal(host.querySelector('[aria-label="答案与解析"]'),null);
    assert.equal((host.querySelector('fieldset') as HTMLFieldSetElement).disabled,false);assert.equal(button(host,'提交答案').disabled,false);
    button(host,'提交答案').click();await flush();
    assert.match(host.textContent!,/回答错误/);assert.match(host.textContent!,/已做 1/);assert.match(host.textContent!,/错题 1/);
    assert.ok(host.querySelector('[aria-label="答案与解析"]')!.classList.contains('military-answer--incorrect'));
    assert.ok(host.querySelector('input[value="B"]')!.closest('label')!.classList.contains('military-option--correct'));
    button(host,'重做本题').click();await flush();
    for(const value of ['A','B','C','D']){(host.querySelector(`input[value="${value}"]`) as HTMLInputElement).click();await flush();}
    assert.match(host.textContent!,/错题 1/);assert.equal(host.querySelector('[aria-label="答案与解析"]'),null);
    button(host,'提交答案').click();await flush();assert.match(host.textContent!,/回答正确/);assert.match(host.textContent!,/已做 1/);assert.match(host.textContent!,/错题 0/);
  }finally{stop();}
});


test('practice and catalog omit redundant explanatory fine print',async()=>{
  dom.localStorage.clear();
  const practice=await mount(ui.Practice,{accountId:'fine-print',selection:{section:'practice',group:'ch1',scope:'all',kind:''}});
  try{
    assert.equal(practice.host.querySelector('.military-source'),null);
    assert.equal(practice.host.querySelector('.military-card summary small'),null);
    assert.doesNotMatch(practice.host.textContent!,/题库来源|答案沿用原资料|不补写解析|收藏与学习记录/);
  }finally{practice.stop();}

  const catalog=await mount(ui.Catalog,{accountId:'fine-print',selection:{section:'overview',group:'',scope:'all',kind:''}});
  try{
    assert.equal(catalog.host.querySelector('.military-catalog__note'),null);
    assert.doesNotMatch(catalog.host.textContent!,/收藏与学习记录/);
  }finally{catalog.stop();}

  const navigation=await mount(ui.Navigation,{});
  try{assert.equal(navigation.host.querySelector('.military-navigation__title small'),null);}
  finally{navigation.stop();}
});


test('landing offers exactly the three pools before choosing a topic, with a separate favorites entry',async()=>{
  dom.localStorage.clear();
  const{host,router,stop}=await mount(ui.Catalog,{accountId:'catalog',selection:{section:'overview',group:'ch1',scope:'all',kind:''}});
  try{
    assert.equal(host.querySelectorAll('[data-category]').length,3);
    assert.equal(host.querySelectorAll('[data-group]').length,0);
    assert.match(host.textContent!,/章节刷/);assert.match(host.textContent!,/题库刷/);assert.match(host.textContent!,/真题刷/);assert.match(host.textContent!,/我的收藏/);
    (host.querySelector('[data-category="bank"]') as HTMLElement).click();await flush();
    assert.equal(router.currentRoute.value.query.category,'bank');assert.equal(router.currentRoute.value.query.group,undefined);
  }finally{stop();}
  const bank=await mount(ui.Catalog,{accountId:'catalog',selection:{section:'practice',category:'bank',group:'',scope:'all',kind:''}});
  try{
    assert.equal(bank.host.querySelectorAll('[data-group]').length,8);assert.equal(bank.host.querySelectorAll('[data-category]').length,0);
    assert.match(bank.host.textContent!,/842/);assert.match(bank.host.textContent!,/中国国防/);
    (bank.host.querySelector('[data-group="docx-latest-1"]') as HTMLElement).click();await flush();
    assert.equal(bank.router.currentRoute.value.query.group,'docx-latest-1');assert.equal(bank.router.currentRoute.value.query.category,'bank');
  }finally{bank.stop();}
});

test('favorite button toggles without submitting, restores on a fresh mount, and removal leaves an empty collection',async()=>{
  dom.localStorage.clear();const props={accountId:'favorite-ui',selection:{section:'practice',group:'ch1',scope:'all',kind:''}};
  const first=await mount(ui.Practice,props);
  try{
    const favorite=first.host.querySelector('.military-favorite-button') as HTMLButtonElement;
    assert.equal(favorite.getAttribute('aria-pressed'),'false');favorite.click();await flush();
    assert.equal(favorite.getAttribute('aria-pressed'),'true');assert.match(first.host.textContent!,/已做 0/);assert.match(first.host.textContent!,/我的收藏 · 1/);
    assert.equal(first.host.querySelector('[aria-label="答案与解析"]'),null);
  }finally{first.stop();}
  const collection=await mount(ui.Practice,{accountId:'favorite-ui',selection:{section:'practice',group:'__favorites__',scope:'favorites',kind:''}});
  try{
    assert.match(collection.host.querySelector('h1')!.textContent!,/我的收藏/);assert.ok(collection.host.querySelector('.military-question'));
    assert.equal(collection.host.querySelector('[aria-label="章节或试卷"]'),null);
    (collection.host.querySelector('.military-favorite-button') as HTMLButtonElement).click();await flush();
    assert.equal(collection.host.querySelector('.military-question'),null);assert.match(collection.host.textContent!,/还没有收藏题目/);
  }finally{collection.stop();}
});

test('uploaded judgments show true/false radio controls, grade immediately, and remain collectible after grading',async()=>{
  dom.localStorage.clear();const{host,stop}=await mount(ui.Practice,{accountId:'judge-ui',selection:{section:'practice',group:'docx-latest-1',scope:'all',kind:'',category:'bank'}});
  try{
    const select=host.querySelector('[aria-label="题目类型"]') as HTMLSelectElement;select.value='judge';select.dispatchEvent(new Event('change',{bubbles:true}));await flush();
    assert.equal(host.querySelectorAll('input[type=radio]').length,2);assert.equal(host.querySelectorAll('input[type=checkbox]').length,0);
    assert.match(host.textContent!,/判断题/);assert.match(host.textContent!,/正确/);assert.match(host.textContent!,/错误/);
    (host.querySelector('input[value="A"]') as HTMLInputElement).click();await flush();
    assert.match(host.querySelector('[aria-label="答案与解析"]')!.textContent!,/回答正确/);assert.match(host.querySelector('[aria-label="答案与解析"]')!.textContent!,/正确答案：正确/);
    const favorite=host.querySelector('.military-favorite-button') as HTMLButtonElement;assert.equal(favorite.disabled,false);favorite.click();await flush();assert.equal(favorite.getAttribute('aria-pressed'),'true');
  }finally{stop();}
});

test('flow mode lays out the whole list, grades inline, and keeps multi submissions explicit',async()=>{
  dom.localStorage.clear();const{host,stop}=await mount(ui.Practice,{accountId:'flow-ui',selection:{section:'practice',group:'ch1',scope:'all',kind:'',mode:'flow'}});
  try{
    const expected=militaryBank.questions.filter(q=>q.groupId==='ch1').length;
    const cards=host.querySelectorAll('.military-flow__card');
    assert.equal(cards.length,expected);
    assert.equal(host.querySelector('.military-pager'),null,'single-card pager must not render in flow');
    assert.match(host.textContent!,/已做 0/);
    assert.ok(button(host,'继续未做 · 第 1 题'));
    // Single choice grades on click and locks just that card.
    const first=cards[0]!;
    (first.querySelector('input[type=radio]') as HTMLInputElement).click();await flush();
    assert.equal((first.querySelector('fieldset') as HTMLFieldSetElement).disabled,true);
    assert.match(first.querySelector('.military-answer')!.textContent!,/正确答案/);
    assert.match(first.textContent!,/你的选项/);
    assert.match(host.textContent!,/已做 1/);
    assert.ok(button(first,'下一题 ↓'));
    // Multi questions wait for explicit submission, then lock.
    const type=host.querySelector('[aria-label="题目类型"]') as HTMLSelectElement;type.value='multi';type.dispatchEvent(new Event('change',{bubbles:true}));await flush();
    const multi=host.querySelector('.military-flow__card')!;
    assert.ok(button(multi,'提交答案').disabled);
    (multi.querySelector('input[type=checkbox]') as HTMLInputElement).click();await flush();
    assert.equal(button(multi,'提交答案').disabled,false);
    button(multi,'提交答案').click();await flush();
    assert.equal((multi.querySelector('fieldset') as HTMLFieldSetElement).disabled,true);
    assert.match(multi.querySelector('.military-answer')!.textContent!,/你的选项/);
    // Redo reopens the card without dropping the graded record elsewhere.
    button(multi,'重做本题').click();await flush();
    assert.equal((multi.querySelector('fieldset') as HTMLFieldSetElement).disabled,false);
    assert.equal(multi.querySelector('.military-answer'),null);
  }finally{stop();}
});

test('flow mode shares progress with single mode and the toggle routes without losing scope',async()=>{
  dom.localStorage.clear();
  const single=await mount(ui.Practice,{accountId:'flow-share',selection:{section:'practice',group:'ch1',scope:'all',kind:''}});
  try{
    (single.host.querySelector('input[type=radio]') as HTMLInputElement).click();await flush();
    assert.match(single.host.textContent!,/已做 1/);
    const flowLink=Array.from(single.host.querySelectorAll('.military-mode a')).find(a=>a.textContent?.trim()==='瀑布') as HTMLAnchorElement;
    flowLink.click();await flush();
    assert.equal(single.router.currentRoute.value.query.mode,'flow');
    assert.equal(single.router.currentRoute.value.query.group,'ch1');
    assert.equal(single.router.currentRoute.value.query.scope,'all');
  }finally{single.stop();}
  const flow=await mount(ui.Practice,{accountId:'flow-share',selection:{section:'practice',group:'ch1',scope:'all',kind:'',mode:'flow'}});
  try{
    const first=flow.host.querySelector('.military-flow__card')!;
    assert.equal((first.querySelector('fieldset') as HTMLFieldSetElement).disabled,true,'single-mode attempt must render as completed in flow');
    assert.match(first.querySelector('.military-answer')!.textContent!,/你的选项/);
    assert.match(flow.host.textContent!,/已做 1/);
    const cardLink=Array.from(flow.host.querySelectorAll('.military-mode a')).find(a=>a.textContent?.trim()==='单题') as HTMLAnchorElement;
    cardLink.click();await flush();
    assert.equal(flow.router.currentRoute.value.query.mode,undefined);
    assert.equal(flow.router.currentRoute.value.query.group,'ch1');
  }finally{flow.stop();}
});

test('flow mode marks removed favorites inline instead of dropping the card',async()=>{
  dom.localStorage.clear();
  const single=await mount(ui.Practice,{accountId:'flow-fav',selection:{section:'practice',group:'ch1',scope:'all',kind:''}});
  try{
    (single.host.querySelector('.military-favorite-button') as HTMLButtonElement).click();await flush();
  }finally{single.stop();}
  const flow=await mount(ui.Practice,{accountId:'flow-fav',selection:{section:'practice',group:'__favorites__',scope:'favorites',kind:'',mode:'flow'}});
  try{
    const card=flow.host.querySelector('.military-flow__card')!;
    assert.ok(card);
    button(card,'★ 已收藏 · 取消收藏').click();await flush();
    assert.ok(flow.host.querySelector('.military-flow__card'),'un-favorited card must stay in place');
    assert.match(flow.host.querySelector('.military-flow__removed')!.textContent!,/已移出收藏夹/);
  }finally{flow.stop();}
});


test('bookshelves keep every document, accessible cover previews, and owner actions scoped to the right file',async()=>{
  const files=[
    {...item,id:'book1',kind:'课件',title:'中国国防课件',originalName:'国防课件.PDF',note:'完整课件说明'},
    {...item,id:'book2',kind:'课件',title:'战略环境讲义',originalName:'战略环境.pptx',canManage:false},
    {...item,id:'book3',kind:'真题',title:'期末回忆卷',originalName:'回忆卷.docx',year:2025},
    {...item,id:'book4',kind:'复习笔记',title:'重点知识复习',originalName:'复习笔记.pdf',canManage:false},
    {...item,id:'book5',kind:'其他资料',title:'军理学习补充资料',originalName:'学习资料.doc',previewable:false},
  ] as MilitaryResource[];
  const requested:string[]=[];
  const{host,stop}=await mount(ui.Resources,{accountId:'book-reader',selection:{section:'resources',group:'ch1',scope:'all',kind:''},client:client({listResources:async()=>files,file:async(id)=>{requested.push(id);return new Blob(['pdf'],{type:'application/pdf'});}})});
  try{
    assert.equal(host.querySelectorAll('.military-book').length,5);
    for(const kind of ['课件','真题','复习笔记','其他资料'])assert.ok(host.querySelector(`[aria-label="${kind}书架"]`));
    const readOnly=host.querySelector('[data-resource-id="book2"]')!;
    assert.equal(Array.from(readOnly.querySelectorAll('button')).filter(b=>['编辑','移除'].includes(b.textContent!.trim())).length,0);
    assert.equal(readOnly.querySelector('.military-book__format')!.textContent,'PPTX');
    const book=host.querySelector('[data-resource-id="book1"]')!;
    assert.equal(book.querySelector('.military-book__format')!.textContent,'PDF');
    const cover=book.querySelector('.military-book__cover') as HTMLButtonElement;
    assert.match(cover.getAttribute('aria-label')!,/预览.*中国国防课件/);cover.click();await flush();
    const dialog=document.querySelector('[aria-labelledby="military-preview-title"]')!;
    assert.equal(dialog.querySelector('h2')!.textContent,'中国国防课件');assert.match(dialog.textContent!,/完整课件说明/);assert.ok(requested.includes('book1'));
    button(dialog,'关闭').click();await flush();assert.equal(document.querySelector('[aria-labelledby="military-preview-title"]'),null);
    button(host.querySelector('[data-resource-id="book3"]')!,'编辑').click();await flush();
    assert.equal((document.querySelector('[aria-label="资料标题"]') as HTMLInputElement).value,'期末回忆卷');button(document.body,'取消').click();await flush();
    (host.querySelector('[data-resource-id="book5"] .military-book__cover') as HTMLButtonElement).click();await flush();
    assert.equal(document.querySelector('#military-preview-title')!.textContent,'军理学习补充资料');assert.ok(button(document.querySelector('.military-preview')!,'下载原文件'));
  }finally{stop();}
});

test('fixed practice feedback sends an authenticated module suggestion',async()=>{
  dom.localStorage.clear();
  const originalFetch=globalThis.fetch;const originalStorage=globalThis.localStorage;const calls:{url:string;options:RequestInit}[]=[];
  globalThis.localStorage={getItem:()=>'alice',setItem:()=>{},removeItem:()=>{},clear:()=>{},key:()=>null,length:0} as any;
  globalThis.fetch=async(url:any,options:any)=>{calls.push({url:String(url),options});return new Response(JSON.stringify({id:'feedback-1'}),{status:201});};
  const{host,stop}=await mount(ui.Practice,{accountId:'alice',selection:{section:'practice',group:'ch1',scope:'all',kind:''}});
  try{
    (host.querySelector('[data-military-feedback]') as HTMLButtonElement).click();await flush();
    const message=document.querySelector('[aria-label="反馈内容"]') as HTMLTextAreaElement;
    message.value='希望刷题支持按知识点筛选';message.dispatchEvent(new Event('input',{bubbles:true}));await flush();
    (document.querySelector('[data-military-feedback-form]') as HTMLFormElement).dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await flush();
    assert.equal(calls.length,1);assert.ok(calls[0]!.url.endsWith('/feedback'));
    assert.equal(new Headers(calls[0]!.options.headers).get('Authorization'),'Bearer alice');
    assert.deepEqual(JSON.parse(String(calls[0]!.options.body)),{
      module:'military_practice',
      message:'希望刷题支持按知识点筛选',
      context:{group:'ch1',scope:'all',questionId:'ch1-single-1'},
    });
    assert.match(document.body.textContent!,/感谢反馈/);
  }finally{
    stop();globalThis.fetch=originalFetch;globalThis.localStorage=originalStorage;
  }
});
