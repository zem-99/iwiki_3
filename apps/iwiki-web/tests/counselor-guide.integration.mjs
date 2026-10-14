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
    assert.match(page.host.querySelector('.guide-destinations h2').textContent,/26届/);
    assert.equal(page.host.querySelector('.guide-year-tabs [aria-pressed=true]').textContent,'26届');
    const tables=page.host.querySelectorAll('.guide-destinations table');
    assert.equal(tables.length,2);
    assert.equal(tables[0].querySelectorAll('tbody tr').length,9);
    const sum=table=>[...table.querySelectorAll('tbody tr')].reduce((n,row)=>n+Number(row.children[1].textContent),0);
    assert.equal(sum(tables[0]),17);assert.equal(sum(tables[1]),4);
    assert.match(tables[0].textContent,/伍斯特理工学院/);
    assert.match(tables[1].textContent,/香港中文大学（深圳）/);
    assert.match(page.host.textContent,/未计入上方国（境）外留学 17 人/);
    assert.ok(page.host.querySelector('a[href="https://ssemarket.cn/new/postdetail/6877"]'));
    assert.equal(page.host.querySelector('.guide-notice').textContent,'严禁外传到其他学院，仅供本院学生参考');
    button(page.host,'24届').click();await settle();
    assert.equal(page.host.querySelectorAll('tbody tr').length,fixture.topics.find(t=>t.id==='abroad').years.find(y=>y.label==='24届').rows.length);
    assert.equal(page.host.querySelectorAll('.guide-destinations table').length,1);
    button(page.host,'25届').click();await settle();
    assert.equal(page.host.querySelectorAll('tbody tr').length,fixture.topics.find(t=>t.id==='abroad').years.find(y=>y.label==='25届').rows.length);
    assert.match(page.host.querySelector('.guide-table-note').textContent,/不表示没有/);
    button(page.host,'26届').click();await settle();
    assert.equal(page.host.querySelectorAll('.guide-destinations table').length,2);
  }finally{page.stop();}
});
test('unknown topic fails gracefully and navigation resets previous search',async()=>{
  const page=await mount('/counselor/drinks');try{
    const input=page.host.querySelector('.guide-find input');input.value='不存在';input.dispatchEvent(new dom.Event('input',{bubbles:true}));await settle();
    await page.router.push('/counselor/guangzhou');await settle();assert.equal(page.host.querySelector('.guide-find input').value,'');
    await page.router.push('/counselor/missing');await settle();assert.match(page.host.textContent,/暂时不存在/);
  }finally{page.stop();}
});
test('portal entry shows the new name and only the Shiqi avatar',async()=>{
  const page=await mount('/home',module.PortalCard);try{
    const link=page.host.querySelector('[data-counselor-entry]');
    assert.equal(link.getAttribute('href'),'/counselor');
    assert.match(link.textContent,/听导员的话/);
    assert.doesNotMatch(link.textContent,/院长导员说/);
    const images=link.querySelectorAll('img');assert.equal(images.length,1);
    assert.equal(images[0].getAttribute('src'),fixture.authors[0].avatar);
    assert.equal(fixture.authors[0].name,'十栖');assert.equal(fixture.authors.length,1);
    images[0].dispatchEvent(new dom.Event('error'));await settle();
    assert.equal(link.querySelectorAll('img').length,0);
    assert.equal(link.querySelector('.counselor-portal-card__fallback').textContent,'十');
  }finally{page.stop();}
});
