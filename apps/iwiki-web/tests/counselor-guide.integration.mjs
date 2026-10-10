import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const dom = new Window();
for (const name of ['window','document','localStorage','Node','Document','Element','HTMLElement','SVGElement','Event','location','navigator','history']) {
  Object.defineProperty(globalThis,name,{configurable:true,value:name==='window'?dom:dom[name]});
}
const { createApp, nextTick } = await import('vue');
const { createRouter, createMemoryHistory } = await import('vue-router');
const { compileScript, parse } = await import('@vue/compiler-sfc');
dom.localStorage.setItem('iwiki-token','isolated-front-test');
const fixture = JSON.parse(readFileSync('counselor-guide.json','utf8'));
const calls=[];
globalThis.fetch = async (url, options) => {
  calls.push({url,options});
  assert.match(String(url), /\/counselor-guide$/);
  assert.equal(options.cache,'no-store');
  assert.equal(options.headers.Authorization,'Bearer isolated-front-test');
  return {ok:true,status:200,json:async()=>fixture};
};
const bundle=await build({
  stdin:{contents:"export { default as Guide } from './views/CounselorGuideView.vue'; export { default as PortalCard } from './components/CounselorPortalCard.vue';",resolveDir:resolve('apps/iwiki-web/src')},
  bundle:true,write:false,platform:'node',format:'esm',alias:{'@':resolve('apps/iwiki-web/src')},define:{'import.meta.env':'{}'},
  plugins:[{name:'actual-guide-components',setup(builder){
    builder.onResolve({filter:/^(vue|vue-router)$/},args=>({path:import.meta.resolve(args.path),external:true}));
    builder.onLoad({filter:/\.vue$/},args=>{
      const {descriptor}=parse(readFileSync(args.path,'utf8'),{filename:args.path});
      return {contents:compileScript(descriptor,{id:args.path,inlineTemplate:true}).content,loader:'ts',resolveDir:dirname(args.path)};
    });
  }}]
});
const module=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
async function settle(){await new Promise(r=>setTimeout(r,0));await nextTick();}
async function mount(path,component=module.Guide){
  const router=createRouter({history:createMemoryHistory(),routes:[{path:'/home',component:{render:()=>null}},{path:'/counselor/:topic?',component:{render:()=>null}}]});
  await router.push(path);
  const host=dom.document.createElement('div');dom.document.body.append(host);
  const app=createApp(component);app.use(router);app.mount(host);await settle();
  return {host,router,stop(){app.unmount();host.remove();}};
}
function button(host,label){return [...host.querySelectorAll('button')].find(el=>el.textContent.trim()===label);}

test('landing has six working topics with Guangzhou merged into one destination',async()=>{
  const page=await mount('/counselor');try{
    assert.equal(page.host.querySelectorAll('.guide-topic-card').length,6);
    const gz=page.host.querySelector('a[href="/counselor/guangzhou"]');assert.ok(gz);assert.match(gz.textContent,/广州吃什么/);
    assert.doesNotMatch(page.host.textContent,/南校周边吃什么|广州其他区域吃什么/);
    gz.click();await settle();assert.equal(page.router.currentRoute.value.path,'/counselor/guangzhou');
  }finally{page.stop();}
});
test('drink search keeps sugar answer and provenance beside the correct recommendation',async()=>{
  const page=await mount('/counselor/drinks');try{
    const input=page.host.querySelector('.guide-find input');input.value='初梦玫珑';input.dispatchEvent(new dom.Event('input',{bubbles:true}));await settle();
    const cards=[...page.host.querySelectorAll('.guide-entry')];assert.equal(cards.length,1);
    assert.match(cards[0].textContent,/茶理宜世/);assert.match(cards[0].textContent,/半糖/);
    assert.ok(cards[0].querySelector('a[href="https://ssemarket.cn/new/postdetail/4957"]'));
  }finally{page.stop();}
});
test('Guangzhou shop merged across posts remains reachable under both areas',async()=>{
  const page=await mount('/counselor/guangzhou');try{
    button(page.host,'乐峰广场').click();await settle();
    const xiang=[...page.host.querySelectorAll('.guide-entry')].find(el=>el.textContent.includes('湘辣辣'));assert.ok(xiang);
    assert.match(xiang.textContent,/炒五花趾/);assert.equal(xiang.querySelectorAll('.guide-entry-copy').length,2);
    button(page.host,'东门').click();await settle();assert.match(page.host.querySelector('.guide-entry-section').textContent,/华辉肠粉/);
  }finally{page.stop();}
});
test('closure feedback is visible on the affected Zhuhai shop',async()=>{
  const page=await mount('/counselor/zhuhai');try{
    const shop=page.host.querySelector('#food-669-5');assert.ok(shop);assert.match(shop.textContent,/停业反馈/);assert.match(shop.textContent,/2025-11-18/);
  }finally{page.stop();}
});
test('dormitory answers preserve cohort and leave transfer questions unresolved',async()=>{
  const page=await mount('/counselor/dorm');try{
    assert.equal(page.host.querySelectorAll('.guide-question').length,7);
    assert.match(page.host.textContent,/2026 年面向 25 级/);assert.match(page.host.querySelector('.guide-unanswered').textContent,/未给出明确答复/);
    assert.match(page.host.textContent,/没有确定的舍友人选/);
  }finally{page.stop();}
});
test('graduation cohorts switch tables and missing doctoral data stays explicit',async()=>{
  const page=await mount('/counselor/abroad');try{
    assert.equal(page.host.querySelectorAll('tbody tr').length,fixture.topics.find(t=>t.id==='abroad').years[0].rows.length);
    button(page.host,'25届').click();await settle();
    assert.equal(page.host.querySelectorAll('tbody tr').length,fixture.topics.find(t=>t.id==='abroad').years[1].rows.length);
    assert.match(page.host.querySelector('.guide-table-note').textContent,/不表示没有/);
    assert.match(page.host.textContent,/学院内部参考/);
  }finally{page.stop();}
});
test('unknown topic fails gracefully and navigation resets previous search',async()=>{
  const page=await mount('/counselor/drinks');try{
    const input=page.host.querySelector('.guide-find input');input.value='不存在';input.dispatchEvent(new dom.Event('input',{bubbles:true}));await settle();
    await page.router.push('/counselor/guangzhou');await settle();assert.equal(page.host.querySelector('.guide-find input').value,'');
    await page.router.push('/counselor/missing');await settle();assert.match(page.host.textContent,/暂时不存在/);
  }finally{page.stop();}
});
test('portal entry uses both real avatars and pauses rotation while focused',async()=>{
  const originalInterval=globalThis.setInterval;const originalClear=globalThis.clearInterval;let tick;
  globalThis.setInterval=fn=>{tick=fn;return 17;};globalThis.clearInterval=()=>{};
  const page=await mount('/home',module.PortalCard);try{
    const link=page.host.querySelector('[data-counselor-entry]');assert.equal(link.getAttribute('href'),'/counselor');
    assert.equal(link.querySelectorAll('img').length,2);assert.match(link.textContent,/院长导员说/);
    assert.ok(tick);tick();await settle();assert.equal(link.querySelectorAll('.is-visible').length,1);
    const active=link.querySelector('.is-visible');link.dispatchEvent(new dom.Event('focus'));tick();await settle();assert.equal(link.querySelector('.is-visible'),active);
  }finally{page.stop();globalThis.setInterval=originalInterval;globalThis.clearInterval=originalClear;}
});
