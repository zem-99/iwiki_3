// Read-only structural/data-quality verification; run with the research directory as argv[2].
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const assert=require('node:assert/strict'),{test}=require('node:test');
const root=path.resolve(__dirname,'../apps/iwiki-web/public/knowledge/research');
test('expanded research catalogue keeps valid public sources, years, references and photos',()=>{
const window={},ctx=vm.createContext({window},{codeGeneration:{strings:false,wasm:false}});vm.runInContext('Object.defineProperty(globalThis,"RESEARCH_DATA",{get(){return window.RESEARCH_DATA}})',ctx);
for(const f of ['data.js','official.js','catalogue.js','migration.js','directions.js','guides.js','reading.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),ctx,{filename:f,timeout:2000});
const D=window.RESEARCH_DATA,P=window.OFFICIAL_PROFILES,C=window.OFFICIAL_CATALOGUE,errors=[];const need=(ok,message)=>{if(!ok)errors.push(message);};
const ref=(kind,id,owner)=>need(!!D[kind]?.[id],`${owner}: missing ${kind}:${id}`);
for(const[id,t]of Object.entries(D.teachers)){
 ref('sources',t.source,id);need(!!P[id],`${id}: official missing`);need(fs.existsSync(path.join(root,t.photo)),`${id}: photo missing`);
 if(t.email)need(/^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(t.email),`${id}: invalid email`);
 for(const p of [...t.papers,...(t.supplementalPapers||[])])ref('papers',p,id);for(const d of t.directions)ref('directions',d,id);for(const c of t.courses)ref('courses',c,id);
 for(const l of t.directionLabels||[]) {ref('directions',l.direction,id);need(!!l.label.trim(),`${id}: blank direction label`);need(!/邮箱|招生|联系方式|主页|深造|实习就业/.test(l.label),`${id}: contact/admission in research direction`);}
 for(const a of t.directionAliases||[])ref('directions',a[0],id);
 for(const g of t.sourceGroups)for(const b of g.blockIds)need(P[id]?.blocks.some(x=>x.id===b),`${id}: missing grouped ${b}`);
}
for(const[id,p]of Object.entries(D.papers)){
 ref('sources',p.source,id);need(/^(?:19|20)\d{2}$/.test(String(p.year))||p.year==='官网未标年',`${id}: invalid year ${p.year}`);
 for(const t of p.teachers)ref('teachers',t,id);for(const d of p.directions)ref('directions',d,id);
 for(const c of p.citations||[]){need(!!c.block,`${id}: citation block missing`);ref('teachers',c.teacher,id);need(P[c.teacher]?.blocks.some(b=>b.id===c.block?.id),`${id}: citation points outside profile`);}
}
for(const[id,d]of Object.entries(D.directions)){
 need(!!d.name?.trim(),`${id}: direction name empty`);for(const p of d.papers)ref('papers',p,id);for(const s of d.sources)ref('sources',s,id);
 for(const row of [...d.questions,...d.prerequisites,...d.learning])for(const [k,kind]of [['related','directions'],['paper','papers'],['course','courses']])if(row[k])ref(kind,row[k],id);
}
for(const[id,c]of Object.entries(D.courses)){ref('sources',c.source,id);for(const t of c.teachers)ref('teachers',t,id);for(const d of c.directions)ref('directions',d,id);}
for(const[id,p]of Object.entries(P))need(crypto.createHash('sha256').update(p.bodyText).digest('hex')===p.bodySha256,`${id}: captured body hash mismatch`);
for(const[t,rows]of Object.entries(C))for(const[n,p]of rows){ref('teachers',t,'catalogue');ref('papers',p,'catalogue');need(P[t].blocks.some(b=>b.id===`block-${String(n).padStart(3,'0')}`),`${t}: catalogue block missing`);}
need(Object.keys(D.teachers).length===40,'must retain all 40 teachers');
for(const id of Object.keys(D.teachers).filter(id=>!['wu','huang','li','su'].includes(id)))need(D.teachers[id].papers.length===0,`${id}: auto-extracted publication entity must not replace full original citation`);
for(const id of ['zheng-zibin-ieee-open-software-award','yuan-jianwen-paper-1'])need(!D.papers[id],`non-paper retained: ${id}`);
assert.deepEqual(errors,[]);
});

test('all 40 teacher details render, including multiple works groups and unmapped official research', async () => {
 const {Window}=await import('happy-dom');
 const browser=new Window({settings:{disableJavaScriptFileLoading:true,disableCSSFileLoading:true,disableIframePageLoading:true}});
 const document=browser.document,handlers={};
 const source=fs.readFileSync(path.join(root,'index.html'),'utf8');
 document.body.innerHTML=source.match(/<body>([\s\S]*)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g,'');
 const window={addEventListener:(name,handler)=>{handlers[name]=handler;},scrollTo:()=>{},location:{hash:'#/teachers'}};
 const ctx=vm.createContext({window,document,location:window.location,localStorage:{getItem:()=>null},IntersectionObserver:class {observe(){}disconnect(){}},requestAnimationFrame:()=>{},setTimeout:()=>0,clearTimeout:()=>{},CSS:{},URLSearchParams},{codeGeneration:{strings:false,wasm:false}});
 vm.runInContext('Object.defineProperty(globalThis,"RESEARCH_DATA",{get(){return window.RESEARCH_DATA}})',ctx);
 for(const f of ['data.js','official.js','catalogue.js','migration.js','directions.js','guides.js','reading.js','app.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),ctx,{filename:f,timeout:5000});
 try {
  for(const [id,t]of Object.entries(window.RESEARCH_DATA.teachers)){
   window.location.hash='#/teacher/'+id;
   handlers.hashchange();
   assert.equal(document.querySelector('.teacher-identity h1')?.textContent,t.name,id);
   if(!t.email)assert.equal(document.querySelector('a[href="mailto:"]'),null,id);
  }
  window.location.hash='#/teacher/zhang-yongshan';handlers.hashchange();
  for(const block of ['038','039','040','041','042'])assert.ok(document.querySelector('[data-source-block="zhang-yongshan:block-'+block+'"]'),'second works group '+block);
  window.location.hash='#/teacher/jiang-zigui';handlers.hashchange();
  assert.ok(document.querySelector('[data-source-block="jiang-zigui:block-004"]'),'unmapped research still shows original public text');
  assert.ok(document.querySelector('#works [data-source-block="jiang-zigui:block-023"]'),'complete CCIHunter citation belongs in related works');
  assert.ok(!document.querySelector('#works').textContent.includes('当前收录不足三项'),'official works must not show an empty publication notice');
   window.location.hash='#/teacher/nan-yuhong';handlers.hashchange();
  assert.ok(document.querySelector('#research [data-source-block="nan-yuhong:block-015"]'),'direction labels must not hide complete official research');
 } finally { await browser.happyDOM.abort(); }
});
