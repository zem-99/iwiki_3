import {readFile,stat} from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const root=new URL('./',import.meta.url);
const storage=new Map();
const ctx={localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)}};
ctx.window=ctx;
vm.createContext(ctx);
for(const file of ['data.js','official.js','catalogue.js','migration.js','directions.js','guides.js','reading.js'])vm.runInContext(await readFile(new URL(file,root),'utf8'),ctx);
const D=ctx.RESEARCH_DATA;
const collections={direction:D.directions,teacher:D.teachers,paper:D.papers,course:D.courses};
let assertions=0;
function check(value,message){assert.ok(value,message);assertions++;}
function entity(kind,id){check(Boolean(collections[kind]?.[id]),`Missing ${kind}:${id}`);}
for(const [id,d] of Object.entries(D.directions)){
  check(d.definition&&d.intro&&d.example&&d.questions.length&&d.learning.length,`Incomplete direction ${id}`);
  d.papers.forEach(p=>entity('paper',p));d.sources.forEach(s=>check(D.sources[s],`Missing source ${s}`));
  [...d.prerequisites,...d.learning,...d.questions].forEach(r=>{if(r.course)entity('course',r.course);if(r.paper)entity('paper',r.paper);if(r.related)entity('direction',r.related);});
  check(Object.entries(D.teachers).some(([teacher,t])=>t.directions.includes(id)||d.papers.some(p=>D.papers[p].teachers.includes(teacher))),`Direction without declared teacher or related work ${id}`);
  check(d.papers.length>=3,`Direction must contain at least three works ${id}`);
}
for(const [id,t] of Object.entries(D.teachers)){
  check(t.name&&t.title&&t.email&&t.photo&&t.bio,`Incomplete teacher ${id}`);
  t.directions.forEach(d=>entity('direction',d));t.courses.forEach(c=>entity('course',c));
  t.papers.forEach(p=>{entity('paper',p);check(D.papers[p].teachers.includes(id),`Missing paper author edge ${id}/${p}`);});
  check(D.sources[t.source],`Missing teacher source ${id}`);
  check((await stat(new URL(t.photo,root))).size>1000,`Missing photo ${id}`);
  check(t.selectedPapers.length===8,`Teacher reading selection must contain eight works ${id}`);
  check(new Set(t.selectedPapers).size===8,`Teacher reading selection contains duplicates ${id}`);
  t.selectedPapers.forEach(p=>check(t.papers.includes(p)&&D.papers[p].digest,`Selected work lacks digest ${id}/${p}`));
}
for(const [id,p] of Object.entries(D.papers)){
  p.directions.forEach(d=>entity('direction',d));p.teachers.forEach(t=>entity('teacher',t));
  check(D.sources[p.source],`Missing paper source ${id}`);check(['classic','recent','local'].includes(p.category),`Bad category ${id}`);
  check(p.problem&&p.method&&p.limit&&p.summary&&p.basis,`Incomplete paper metadata ${id}`);
  check(['digest','title'].includes(p.readingMode),`Missing reading mode ${id}`);
  if(p.readingMode==='digest')check(p.digest?.problem&&p.digest?.approach&&p.digest?.conclusion,`Incomplete abstract digest ${id}`);
  else check(!p.digest&&p.summary.includes('仅保留中文题名'),`Title-only work must not imply an unverified digest ${id}`);
  if(p.pdf){const bytes=await readFile(new URL(p.pdf,root));check(bytes.subarray(0,5).toString()==='%PDF-',`Invalid PDF ${id}`);}
}
for(const [id,c] of Object.entries(D.courses)){c.teachers.forEach(t=>entity('teacher',t));c.directions.forEach(d=>entity('direction',d));check(D.sources[c.source],`Missing course source ${id}`);}
for(const s of Object.values(D.sources))check(new URL(s.url).protocol==='https:','Source must use HTTPS');
// Test local template and graph functions without accessing or controlling a browser.
const app=await readFile(new URL('app.js',root),'utf8');
const boundary=app.indexOf("  document.addEventListener('click',async event=>{");
check(boundary>0,'Template test boundary');
vm.runInContext(app.slice(0,boundary)+`\n globalThis.templateTest={render:(kind,id)=>{current={kind,id};return ({direction:directionDocument,teacher:teacherDocument,paper:paperDocument,course:courseDocument}[kind])(id)},related,allEdges,markdown,choosePreview,guideBody,seedDiscussions,addNote:(key,text)=>notes[key]=text};\n})();`,ctx);
for(const [kind,items] of Object.entries(collections))for(const id of Object.keys(items)){
  const html=ctx.templateTest.render(kind,id);check(html.includes('<h1>'),`Missing h1 ${kind}/${id}`);
  for(const m of html.matchAll(/href="#\/(direction|teacher|paper|course)\/([^"?]+)"/g)){
    const targetId=decodeURIComponent(m[2]);entity(m[1],targetId);
    if(kind!==m[1]||id!==targetId)check(ctx.templateTest.related(`${kind}:${id}`).some(r=>r.key===`${m[1]}:${targetId}`),`Missing reciprocal discovery: ${kind}:${id} -> ${m[1]}:${targetId}`);
  }
  check(!html.includes('undefined'),`Undefined value ${kind}/${id}`);
  check(!html.includes('class="jump-links"'),`Duplicate hero navigation still rendered ${kind}/${id}`);
  check(html.includes('class="continue-exploring"'),`Missing semantic continue-exploring block ${kind}/${id}`);
  if(kind==='teacher'){
    const t=D.teachers[id],normalize=s=>s.replace(/\s+/g,'');
    const requiredSections=['research','resume','recruitment','works'];
    requiredSections.forEach(section=>check(html.includes(`id="${section}"`),`Missing mandatory teacher section ${id}/${section}`));
    check(requiredSections.every((section,i)=>i===0||html.indexOf(`id="${requiredSections[i-1]}"`)<html.indexOf(`id="${section}"`)),`Wrong teacher section order ${id}`);
    check(html.includes(`alt="${t.name}"`)&&html.includes(`<h1>${t.name}</h1>`)&&html.includes(t.title),`Missing teacher identity ${id}`);
    check(html.includes('class="identity-line"')&&!html.includes('导师文档')&&!html.includes('官网完整信息迁移'),`Teacher header was not simplified ${id}`);
    check(!html.includes('依据学院个人页逐项整理')&&!html.includes('方向名称来自教师官网'),`Teacher migration copy should be hidden ${id}`);
    check((html.match(/class="research-direction-card"/g)||[]).length===t.directionLabels.length,`Incomplete research direction cards ${id}`);
    check(html.includes('招生与联系')&&html.includes('学生培养情况'),`Missing recruitment or training column ${id}`);
    check(!html.includes('相关课程与知识')&&!html.includes('以下为 2026-10-05 核对的官网原文'),`Teacher page still contains removed auxiliary sections ${id}`);
    if(t.courses.length)check(html.includes('class="profile-courses"')&&t.courses.every(c=>html.includes(`href="#/course/${c}"`)),`Teacher courses were not moved into resume ${id}`);
    const extraGroupCount=t.sourceGroups.filter(g=>!['intro','research','admission','training','works'].includes(g.key)).length;
    check((html.match(/class="resume-card"/g)||[]).length===extraGroupCount,`Resume cards do not cover extra official groups ${id}`);
    check(!html.includes('项公开信息'),`Resume card still exposes raw item count ${id}`);
    const grouped=t.sourceGroups.flatMap(g=>g.blockIds);
    check(grouped.length===t.official.blocks.length&&new Set(grouped).size===grouped.length,`Missing or repeated source block assignment ${id}`);
    check(normalize(t.official.blocks.map(b=>b.text).join(''))===normalize(t.official.bodyText),`Parser dropped original text ${id}`);
    check(createHash('sha256').update(t.official.bodyText).digest('hex')===t.official.bodySha256,`Original snapshot hash mismatch ${id}`);
    const decode=s=>s.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'");
    const rendered=normalize(decode(html));
    for(const f of t.official.fields)check(rendered.includes(normalize(f.text)),`Missing original basic field ${id}`);
    const initial=html.split('<div class="paper-preview-list">')[1].split('</div><div class="paper-folded-lists">')[0];
    check((initial.match(/class="paper-card"/g)||[]).length===3,`Teacher rendered preview count ${id}`);
    check(html.includes('展开其余 5 篇精选导读'),`Teacher folded digest count ${id}`);
    check(html.includes(`其他论著 · ${t.papers.length-8} 项中文题名`),`Teacher title archive count ${id}`);
    check((html.match(/data-reading-mode="digest"/g)||[]).length===8,`Teacher must render eight digests ${id}`);
    check((html.match(/data-reading-mode="title"/g)||[]).length>=t.papers.length-8,`Teacher must render title-only archive ${id}`);
    check(!html.includes('精选 8 篇做摘要导读')&&!html.includes('官网论著完整保留'),`Teacher paper policy copy should be hidden ${id}`);
    const researchBlockIds=new Set(t.sourceGroups.filter(g=>g.key==='research').flatMap(g=>g.blockIds));
    for(const b of t.official.blocks){
      if(!researchBlockIds.has(b.id)){
        check(html.includes(`data-source-block="${id}:${b.id}"`),`Source block not rendered ${id}/${b.id}`);
        check(!b.text||rendered.includes(normalize(b.text)),`Original content missing or changed ${id}/${b.id}`);
        b.links.forEach(l=>check(html.includes(l.url.replace(/&/g,'&amp;')),`Missing original URL ${id}/${l.url}`));
      }
      b.images.forEach(i=>check(html.includes(i.url.replace(/&/g,'&amp;')),`Missing image source ${id}/${i.url}`));
    }
    const preview=ctx.templateTest.choosePreview(t.selectedPapers,t.previewPapers);
    check(preview.length===3,`Teacher must initially show three works ${id}`);
    check(new Set(preview.map(pid=>D.papers[pid].topic+':'+D.papers[pid].facet)).size===3,`Preview must cover three areas ${id}`);
    const works=t.official.blocks.filter(b=>ctx.OFFICIAL_CATALOGUE[id].some(r=>b.id===`block-${String(r[0]).padStart(3,'0')}`));
    check(works.length===t.papers.length,`Dropped publication ${id}`);
  }
  if(kind==='direction'){
    for(const section of ['overview','questions','works','learning','people'])check(html.includes(`id="${section}"`),`Missing section ${id}/${section}`);
    const preferred=D.directions[id].papers.filter(pid=>D.papers[pid].digest),pool=preferred.length>=3?preferred:D.directions[id].papers;
    const preview=preferred.length<3?[...preferred,...ctx.templateTest.choosePreview(D.directions[id].papers.filter(pid=>!preferred.includes(pid)))].slice(0,3):ctx.templateTest.choosePreview(pool,preferred),topics=new Set(D.directions[id].papers.map(pid=>D.papers[pid].topic||D.papers[pid].directions[0]));
    check(preview.length===3,`Direction initial preview count ${id}`);
    check(preview.slice(0,Math.min(3,preferred.length)).every(pid=>D.papers[pid].digest),`Direction must prioritize available digests ${id}`);
    const initial=html.split('<div class="paper-preview-list">')[1].split('</div><div class="paper-folded-lists">')[0];
    check((initial.match(/<article class="paper-card/g)||[]).length===3,`Direction rendered preview count ${id}`);
  }
  if(kind==='direction'){
    const d=D.directions[id];
    check((html.match(/class="question-depth"/g)||[]).length===d.questions.length*4,`Research questions are not expanded into four evidence layers ${id}`);
    check(html.includes('问题边界')&&html.includes('关键难点')&&html.includes('一种研究路径')&&html.includes('怎样判断是否解决'),`Missing research question depth labels ${id}`);
  }
}
check(ctx.templateTest.choosePreview(['bitcoin','denseflow','kyt','riskprop']).join(',')==='bitcoin,kyt,riskprop','Choose distinct research areas before same-area papers');
check(ctx.templateTest.choosePreview(['bitcoin','bitcoin','denseflow','kyt']).length===3,'Do not duplicate preview items');
check(ctx.templateTest.seedDiscussions.filter(d=>d.page==='direction:blockchain').length===3,'Blockchain direction needs three demo discussions');
check(ctx.templateTest.seedDiscussions.filter(d=>d.page==='teacher:wu').length===3,'First teacher needs three demo discussions');
check(ctx.templateTest.seedDiscussions.every(d=>d.sample===true),'Demo discussions must be visibly marked as examples');
check(ctx.templateTest.related('direction:blockchain').some(r=>r.key==='teacher:wu'),'Direction to teacher');
check(ctx.templateTest.related('teacher:wu').some(r=>r.key==='direction:blockchain'),'Teacher to direction');
ctx.templateTest.addNote('direction:timeseries','关联 [[teacher:wu|吴嘉婧]]');
check(ctx.templateTest.related('teacher:wu').some(r=>r.key==='direction:timeseries'&&r.label==='被提及于'),'New mention creates backlink');
const safe=ctx.templateTest.markdown('<script>alert(1)</script> **测试** [[teacher:wu|吴嘉婧]]');
check(!safe.includes('<script>'),'Escape Markdown HTML');check(safe.includes('<strong>测试</strong>'),'Render emphasis');check(safe.includes('#/teacher/wu'),'Render entity link');
const index=await readFile(new URL('index.html',root),'utf8');
for(const m of index.matchAll(/(?:src|href)="([^"#]+\.(?:js|css))"/g))check((await stat(new URL(m[1],root))).size>0,`Missing asset ${m[1]}`);
console.log(`PASS: ${assertions} checks; ${Object.values(collections).reduce((n,c)=>n+Object.keys(c).length,0)} document templates; metadata, links, bidirectional graph, local Markdown escaping and assets.`);
