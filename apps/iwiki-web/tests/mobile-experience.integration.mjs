import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const dom = new Window();
for (const name of ['window','document','localStorage','Node','Document','Element','HTMLElement','HTMLTextAreaElement','SVGElement','Event','MouseEvent','PointerEvent','KeyboardEvent','location','navigator','history','CSS']) {
  Object.defineProperty(globalThis,name,{configurable:true,value:name==='window'?dom:dom[name]});
}
HTMLElement.prototype.setPointerCapture=()=>{};
HTMLElement.prototype.releasePointerCapture=()=>{};
globalThis.requestAnimationFrame=dom.requestAnimationFrame.bind(dom);
globalThis.cancelAnimationFrame=dom.cancelAnimationFrame.bind(dom);
globalThis.getComputedStyle=dom.getComputedStyle.bind(dom);
globalThis.ResizeObserver=dom.ResizeObserver;
let viewportWidth=375, touch=true;
const mediaListeners=new Set();
dom.matchMedia=query=>({query,get matches(){const max=/max-width:\s*(\d+)px/.exec(query);return max?viewportWidth<=Number(max[1]):touch;},addEventListener(type,fn){mediaListeners.add(fn)},removeEventListener(type,fn){mediaListeners.delete(fn)}});
const { createApp, h, nextTick, reactive }=await import('vue');
const { createRouter, createMemoryHistory }=await import('vue-router');
const { parse, compileScript }=await import('@vue/compiler-sfc');
const src=resolve('apps/iwiki-web/src'),ui=resolve('packages/sse-ui/src');
const bundle=await build({
  stdin:{contents:`
export { default as Branch } from './components/WikiTreeBranch.vue';
export { default as ContextMenu } from './components/WikiTreeContextMenu.vue';
export { default as PageEdit } from './views/PageEditView.vue';
export { default as MoveDialog } from './components/DocumentMoveDialog.vue';
export { default as Canvas } from './components/CanvasEditor.vue';
export { default as SlideCanvas } from './components/slides/SlideCanvas.vue';
export { default as Presenter } from './components/slides/SlidePresenter.vue';
export { default as SlidesEditor } from './components/slides/SlidesEditor.vue';
export { slidesToMarkdown } from './types/slides';
export { useDocumentMove, wouldCreatePageCycle } from './composables/wiki/useDocumentMove';
export { useBreakpoint } from './composables/useBreakpoint';
export { longPress } from '@sse/ui';
export { wiki, calls, reset } from '@/stores/wiki';
`,resolveDir:src},bundle:true,write:false,platform:'node',format:'esm',alias:{'@':src},define:{'import.meta.env':'{}'},
  plugins:[{name:'actual-mobile-components',setup(builder){
    builder.onResolve({filter:/^(vue|vue-router)$/},args=>({path:import.meta.resolve(args.path),external:true}));
    builder.onResolve({filter:/^@sse\/ui$/},()=>({path:'ui',namespace:'fixture'}));
    builder.onResolve({filter:/^@\/stores\/wiki$/},()=>({path:'wiki',namespace:'fixture'}));
    builder.onResolve({filter:/^@\/stores\/wiki-ui$/},()=>({path:'wiki-ui',namespace:'fixture'}));
    builder.onResolve({filter:/^@\/composables\/wiki\/usePageEditor$/},()=>({path:'editor',namespace:'fixture'}));
    builder.onResolve({filter:/^@\/composables\/course-resources\/course-context-cache$/},()=>({path:'course',namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'},args=>{
      if(args.path==='ui')return {contents:`export {default as SlActionSheet} from '${ui}/components/SlActionSheet.vue';export {default as SlModal} from '${ui}/components/SlModal.vue';export {default as SlButton} from '${ui}/components/SlButton.vue';export {useMediaQuery,useIsTouch} from '${ui}/composables/useMediaQuery';export {longPress} from '${ui}/directives/long-press';`,loader:'ts',resolveDir:ui};
      if(args.path==='course')return {contents:`export const loadCourseContext=async()=>({kind:'regular'});`,loader:'js'};
      if(args.path==='wiki-ui')return {contents:`export const useWikiUiStore=()=>({collapseTreeForWideView(){},restoreTreeAfterWideView(){}});`,loader:'js'};
      if(args.path==='wiki')return {contents:`import {reactive} from 'vue';
export const calls=[];
export const wiki=reactive({spaces:[{id:'s1',name:'个人空间'},{id:'s2',name:'共享空间'},{id:'forbidden',name:'受限空间'}],pages:[{id:'p1',spaceId:'s1',parentId:null,title:'测试文档',pageType:'doc'},{id:'parent',spaceId:'s2',parentId:null,title:'目标目录',pageType:'doc'},{id:'child',spaceId:'s1',parentId:'p1',title:'子文档',pageType:'doc'},{id:'slides',spaceId:'s2',parentId:null,title:'PPT',pageType:'slides'}],currentUser:{id:'me'},denied:false,getPage(id){return this.pages.find(p=>p.id===id)},getSpace(id){return this.spaces.find(s=>s.id===id)},getPagesBySpace(id){return this.pages.filter(p=>p.spaceId===id)},canViewSpace(s){return s.id!=='forbidden'},canCreatePageInSpace(s){return s.id!=='forbidden'},canEditPage(){return !this.denied},ensureCatalog:async(...args)=>calls.push(['catalog',...args]),loadMoreSpaceCatalog:async()=>{},catalogHasMoreEntries:()=>false,visibilityLabel:()=> '私密',async movePage(id,target){calls.push(['move',id,target]);Object.assign(this.getPage(id),{spaceId:target.targetSpaceId,parentId:target.targetParentPageId})}});
export const useWikiStore=()=>wiki;
export function reset(){calls.length=0;wiki.denied=false;Object.assign(wiki.getPage('p1'),{spaceId:'s1',parentId:null});}
`,loader:'js'};
      if(args.path==='editor')return {contents:`import {ref} from 'vue';import {wiki} from '@/stores/wiki';export function usePageEditor(){let v={wiki};for(const [k,val]of Object.entries({page:{id:'p1',spaceId:'s1',title:'测试文档'},space:{id:'s1',name:'个人空间'},spaceId:'s1',pageId:'p1',isNew:false,isDraftNew:false,ready:true,hasDraft:false,hasLocalDraft:false,draftBaseStale:false,published:true,canEdit:true,title:'测试文档',content:'正文',pageType:'doc',pageConfig:{},visibility:'private',allowAllEdit:false,viewerMembers:[],editorMembers:[],pageTeams:[],savingMembers:false,creatorId:'me',baseRevNo:1,visibilityOptions:[]}))v[k]=ref(val);for(const k of ['saveMembers','savePermissions','refreshMembers','saveDraftNow','publish','discardNewDraft','goBack','goToReader','formatLocalDraftTime','formatDraftTime'])v[k]=()=>{};return v}`,loader:'js'};
    });
    builder.onLoad({filter:/\.vue$/},args=>{
      if(/\/(PageEditorSurface|DocMembersPanel|UserMultiSelect|TeamAccessSelect|PageTypeBadge)\.vue$/.test(args.path))return {contents:'export default {render:()=>null}',loader:'js'};
      const {descriptor}=parse(readFileSync(args.path,'utf8'),{filename:args.path});
      return {contents:compileScript(descriptor,{id:args.path,inlineTemplate:true}).content,loader:'ts',resolveDir:dirname(args.path)};
    });
  }}]
});
const mod=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
async function settle(){await new Promise(resolve=>setTimeout(resolve,0));await nextTick()}
async function mount(component,props={},events={}){
  const router=createRouter({history:createMemoryHistory(),routes:[{name:'page',path:'/space/:spaceId/page/:pageId',component:{render:()=>null}},{name:'page-edit',path:'/space/:spaceId/page/:pageId/edit',component:{render:()=>null}}]});
  await router.push('/space/s1/page/p1/edit');
  const host=document.createElement('div');document.body.append(host);
  const app=createApp({render:()=>h(component,{...props,...events})});app.use(router);app.directive('long-press',mod.longPress);app.mount(host);await settle();
  return {host,router,stop(){app.unmount();host.remove()}};
}
function pointer(el,type,x=50,y=50,id=1,pointerType='touch'){el.dispatchEvent(new dom.PointerEvent(type,{bubbles:true,cancelable:true,clientX:x,clientY:y,pointerId:id,pointerType,button:0,isPrimary:true}))}
function button(el,label){return [...el.querySelectorAll('button')].find(b=>b.textContent.trim()===label)}
const node={id:'page-p1',pageId:'p1',spaceId:'s1',kind:'file',label:'测试文档'};

test('tree action button opens actions without navigating; ordinary tap still opens the document',async()=>{
  let selected=0,menus=0;
  const p=await mount(mod.Branch,{nodes:[node],expanded:new Set()},{onSelect:()=>selected++,onContextmenu:()=>menus++});try{
    p.host.querySelector('.tree-branch__touch-more').click();assert.equal(menus,1);assert.equal(selected,0);
    p.host.querySelector('.tree-branch__main').click();assert.equal(selected,1);
  }finally{p.stop()}
});
test('touch hold opens exactly one menu and consumes the following navigation click',async()=>{
  let menus=0,selected=0;const p=await mount(mod.Branch,{nodes:[node],expanded:new Set()},{onSelect:()=>selected++,onContextmenu:()=>menus++});try{
    const row=p.host.querySelector('.tree-branch__main');pointer(row,'pointerdown');await new Promise(r=>setTimeout(r,530));pointer(row,'pointerup');row.click();
    assert.equal(menus,1);assert.equal(selected,0);
  }finally{p.stop()}
});
test('scrolling, pointer cancellation, mouse presses and unmount cancel a pending touch menu',async()=>{
  let menus=0;const p=await mount(mod.Branch,{nodes:[node],expanded:new Set()},{onContextmenu:()=>menus++});
  const row=p.host.querySelector('.tree-branch__main');
  pointer(row,'pointerdown');pointer(row,'pointermove',50,90);await new Promise(r=>setTimeout(r,530));assert.equal(menus,0);
  pointer(row,'pointerdown');pointer(row,'pointercancel');await new Promise(r=>setTimeout(r,530));assert.equal(menus,0);
  pointer(row,'pointerdown',50,50,1,'mouse');await new Promise(r=>setTimeout(r,530));assert.equal(menus,0);
  pointer(row,'pointerdown');p.stop();await new Promise(r=>setTimeout(r,530));assert.equal(menus,0);
});
test('desktop context menu remains available and never turns into a mobile sheet merely because its window is narrow',async()=>{
  touch=false;viewportWidth=375;let chosen='';const p=await mount(mod.ContextMenu,{x:30,y:40,items:[{id:'rename',label:'重命名'}]},{onSelect:id=>chosen=id});try{
    assert.ok(document.querySelector('.tree-ctx'));assert.equal(document.querySelector('.sl-sheet'),null);button(document,'重命名').click();assert.equal(chosen,'rename');
  }finally{p.stop();touch=true}
});
test('touch action sheet keeps disabled actions disabled and closes on Escape with focus restored',async()=>{
  const launcher=document.createElement('button');document.body.append(launcher);launcher.focus();
  let selected='',closed=0;const p=await mount(mod.ContextMenu,{x:300,y:650,items:[{id:'rename',label:'重命名'},{id:'delete',label:'删除',disabled:true}]},{onSelect:id=>selected=id,onClose:()=>closed++});try{
    const sheet=document.querySelector('.sl-sheet');assert.ok(sheet);assert.equal(sheet.getAttribute('aria-modal'),'true');assert.equal(document.body.style.overflow,'hidden');
    button(sheet,'删除').click();assert.equal(selected,'');button(sheet,'重命名').click();assert.equal(selected,'rename');
    sheet.dispatchEvent(new dom.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.ok(closed>=1);
  }finally{p.stop();assert.equal(document.activeElement,launcher);launcher.remove();assert.notEqual(document.body.style.overflow,'hidden')}
});
test('375/390/768 layouts retain draft/publish and move permission/member controls into More; desktop retains its controls',async()=>{
  for(const width of [375,390,768,1440]){
    viewportWidth=width;const p=await mount(mod.PageEdit);try{
      const header=p.host.querySelector('.doc-edit__top');assert.ok(button(header,'暂存'));assert.ok(button(header,'发布'));
      const more=header.querySelector('.doc-edit__more-menu');assert.equal(Boolean(button(more,'成员')),width<=900);
      assert.equal(Boolean([...header.querySelectorAll('.doc-edit__actions > button')].find(b=>b.textContent==='成员')),width>900);
    }finally{p.stop()}
  }
  viewportWidth=375;
});
test('mobile breakpoint responds to orientation changes and releases its listeners on unmount',async()=>{
  let bp;const Probe={setup(){bp=mod.useBreakpoint();return()=>h('span',String(bp.isPhone.value))}};
  viewportWidth=375;const before=mediaListeners.size;const p=await mount(Probe);try{
    assert.equal(bp.isPhone.value,true);viewportWidth=768;for(const fn of mediaListeners)fn();await settle();assert.equal(bp.isPhone.value,false);assert.equal(bp.isNarrow.value,true);
  }finally{p.stop();assert.equal(mediaListeners.size,before);viewportWidth=375}
});
test('move dialog moves to a chosen document with no drag and never offers self/descendants/forbidden destinations',async()=>{
  mod.reset();const p=await mount(mod.MoveDialog);try{
    mod.useDocumentMove().openDocumentMove('p1');await settle();
    let modal=document.querySelector('.doc-move');assert.ok(modal);assert.doesNotMatch(modal.querySelector('select').textContent,/受限空间/);assert.doesNotMatch(modal.querySelector('.doc-move__parents').textContent,/子文档/);
    const select=modal.querySelector('select');select.value='s2';select.dispatchEvent(new dom.Event('change',{bubbles:true}));await settle();
    const destinationButton=[...modal.querySelectorAll('.doc-move__parents button')].find(b=>b.textContent.includes('目标目录'));
    assert.ok(destinationButton,modal.textContent+' / '+JSON.stringify(mod.calls));destinationButton.click();await settle();button(document,'移动到这里').click();await settle();
    assert.deepEqual(mod.calls.find(c=>c[0]==='move'),['move','p1',{targetSpaceId:'s2',targetParentPageId:'parent'}]);assert.equal(mod.useDocumentMove().movingPageId.value,'');
  }finally{mod.useDocumentMove().closeDocumentMove();p.stop()}
});
test('move dialog rechecks permission at submission and does not call the API when permission is revoked',async()=>{
  mod.reset();const p=await mount(mod.MoveDialog);try{
    mod.useDocumentMove().openDocumentMove('p1');await settle();const select=document.querySelector('.doc-move select');select.value='s2';select.dispatchEvent(new dom.Event('change',{bubbles:true}));await settle();
    mod.wiki.denied=true;button(document,'移动到这里').click();await settle();assert.equal(mod.calls.some(c=>c[0]==='move'),false);assert.match(document.querySelector('.doc-move__error').textContent,/权限/);
  }finally{mod.useDocumentMove().closeDocumentMove();p.stop();mod.reset()}
});
test('cycle guard rejects self, descendants and malformed loops',()=>{
  const pages={child:{parentId:'root'},loop:{parentId:'loop'}};
  assert.equal(mod.wouldCreatePageCycle('root','root',id=>pages[id]),true);
  assert.equal(mod.wouldCreatePageCycle('root','child',id=>pages[id]),true);
  assert.equal(mod.wouldCreatePageCycle('root','loop',id=>pages[id]),true);
  assert.equal(mod.wouldCreatePageCycle('root',null,id=>pages[id]),false);
});
test('canvas text can enter editing through an explicit button instead of double click',async()=>{
  const props=reactive({modelValue:{elements:[{id:'text',kind:'text',x:0,y:0,width:150,height:80,z:1,content:'原文字'}]}});
  const p=await mount(mod.Canvas,props,{'onUpdate:modelValue':v=>props.modelValue=v});try{
    pointer(p.host.querySelector('.canvas-editor__element'),'pointerdown');await settle();button(p.host,'编辑文字').click();await settle();const input=p.host.querySelector('textarea');assert.ok(input);assert.equal(input.value,'原文字');
  }finally{p.stop()}
});
test('slide canvas exposes tap editing for a selected text box',async()=>{
  const p=await mount(mod.SlideCanvas,{slide:{id:'s',elements:[{id:'t',type:'text',x:10,y:10,w:200,h:80,text:'标题'}]},interactive:true,selectedId:'t',width:375});try{
    button(p.host,'编辑文字').click();await settle();assert.ok(p.host.querySelector('[contenteditable="true"]'));
  }finally{p.stop()}
});
test('presenter swipe advances once and ignores vertical swipes; previous/next buttons remain available',async()=>{
  const p=await mount(mod.Presenter,{slides:[{id:'1',elements:[]},{id:'2',elements:[]},{id:'3',elements:[]}]});try{
    const root=p.host.querySelector('.sl-present');pointer(root,'pointerdown',300,100);pointer(root,'pointerup',120,100);root.click();await settle();assert.match(p.host.querySelector('.sl-present__count').textContent,/2 \/ 3/);
    pointer(root,'pointerdown',100,100);pointer(root,'pointerup',105,300);await settle();assert.match(p.host.querySelector('.sl-present__count').textContent,/2 \/ 3/);
    button(p.host,'上一页').click();await settle();assert.match(p.host.querySelector('.sl-present__count').textContent,/1 \/ 3/);
  }finally{p.stop()}
});
test('slide ordering uses explicit Up/Down actions and prevents moving beyond the first/last page',async()=>{
  const slides=[{id:'one',elements:[{id:'t1',type:'text',x:0,y:0,w:200,h:80,text:'第一页'}]},{id:'two',elements:[{id:'t2',type:'text',x:0,y:0,w:200,h:80,text:'第二页'}]}];
  let saved;const p=await mount(mod.SlidesEditor,{modelValue:{slides:{version:2,size:'16_9',slides}}},{'onUpdate:modelValue':v=>saved=v});try{
    p.host.querySelector('.sl-thumbs__touch-more').click();await settle();
    let menu=document.querySelector('.sl-touch-menu');assert.ok(menu);assert.equal(button(menu,'上移一页').disabled,true);
    button(menu,'下移一页').click();await settle();
    assert.match(p.host.querySelector('.sl-thumbs__preview').textContent,/第二页/);
    const actions=p.host.querySelectorAll('.sl-thumbs__touch-more');actions[actions.length-1].click();await settle();
    menu=document.querySelector('.sl-touch-menu');assert.equal(button(menu,'下移一页').disabled,true);
    await new Promise(r=>setTimeout(r,350));
    assert.deepEqual(saved.slides.slides.map(s=>s.id),['two','one']);
    assert.deepEqual(saved.slides.slides.map(s=>s.elements[0].text),['第二页','第一页']);
  }finally{p.stop()}
});

test('blank and image-only slides still export a safe Markdown title',()=>{
  assert.match(mod.slidesToMarkdown({slides:[{id:'blank',elements:[]},{id:'image',elements:[{id:'i',type:'image',src:'/image.png'}]}]}),/第 1 页[\s\S]*第 2 页[\s\S]*image.png/);
});
