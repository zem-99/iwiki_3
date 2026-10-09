import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window, HTMLInputElement } from 'happy-dom';

const base = new URL('../../public/knowledge/research/', import.meta.url);
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
function fixture(hash = '', research?: object) {
  const w = new Window({url:`https://iwiki.example/knowledge/research/index.html${hash}`,settings:{disableJavaScriptEvaluation:false,disableCSSFileLoading:true}});
  w.document.write(readFileSync(new URL('index.html',base),'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g,''));
  w.HTMLElement.prototype.scrollIntoView = function() {}; w.scrollTo = function() {};
  Object.assign(w, {iwikiDiscussion:{list:async()=>({comments:[]})},iwikiResearch:research});
  for(const file of ['data.js','official.js','catalogue.js','migration.js','directions.js','guides.js','reading.js','app.js']) w.eval(readFileSync(new URL(file,base),'utf8'));
  return w;
}

test('research starts with a searchable directory whose rows open the existing documents',async()=>{
  const w=fixture();
  try {
    await tick();
    assert.equal(w.document.querySelector('h1')?.textContent,'研究方向');
    const directions=(w as any).RESEARCH_DATA.directions;
    const rows=[...w.document.querySelectorAll('.research-directory-row')];
    assert.equal(rows.length,Object.keys(directions).length);
    for(const id of Object.keys(directions)) assert.ok(rows.some(r=>r.getAttribute('href')===`#/direction/${id}`));
    const search=w.document.querySelector('[aria-label="搜索研究方向"]') as HTMLInputElement;
    search.value='区块链'; search.dispatchEvent(new w.Event('input',{bubbles:true}));
    assert.ok(w.document.querySelectorAll('.research-directory-row').length>0);
    assert.ok(w.document.querySelectorAll('.research-directory-row').length<rows.length);
    search.value='不存在的研究方向名字';search.dispatchEvent(new w.Event('input',{bubbles:true}));
    assert.equal(w.document.querySelectorAll('.research-directory-row').length,0);
    assert.ok(w.document.querySelector('#research-directory-results')?.textContent?.includes('没有找到'));
  } finally {await w.happyDOM.abort();}
});

test('document deep links keep original content and return to the directory',async()=>{
  const w=fixture('#/direction/blockchain');
  try {
    await tick();assert.equal(w.document.querySelector('h1')?.textContent,'区块链安全与智能反欺诈');
    assert.ok(w.document.querySelector('[data-action="general-question"]'));
    assert.ok(w.document.querySelector('#module-navigation a[href="#/directions"][aria-current="page"]'));
    w.location.hash='#/directions';await tick();
    assert.equal(w.document.querySelector('h1')?.textContent,'研究方向');
    assert.equal(w.document.querySelector('[data-action="general-question"]'),null);
    assert.equal(w.document.querySelector('.doc-actions'),null);
    w.location.hash='#/teachers';await tick();
    assert.equal(w.document.querySelector('h1')?.textContent,'导师资料');
    assert.equal(w.document.querySelectorAll('.research-directory-row').length,4);
    assert.ok(w.document.querySelector('a[href="#/teacher/wu"]'));
  } finally {await w.happyDOM.abort();}
});

test('reserved research modules are separate sidebar routes and read their adapter without creating documents',async()=>{
  const requested:string[]=[];
  const w=fixture('#/meetings',{loadModule:async(id:string)=>{requested.push(id);return {module:{id:'meetings',title:'组会橱窗',status:'available',items:[{
    id:'meeting-seed',title:'26秋季 第一次大组会',groupName:'吴嘉婧课题组',subgroupName:'',professorName:'',
    weekday:4,startTime:'15:00',endTime:'16:30',timezone:'Asia/Shanghai',meetingMode:'online',
    location:'钉钉',meetingCode:'992 762 574',joinUrl:'https://meeting.dingtalk.com/j/WNY7dJRF5EW',
    joinNote:'可通过浏览器直接入会',audienceNote:'',validFrom:'2026-09-17',validUntil:null
  }]}};}});
  try {
    await tick();assert.equal(w.document.querySelector('h1')?.textContent,'组会橱窗');
    assert.deepEqual(requested,['meetings']);
    assert.equal(w.document.querySelector('.research-reserved'),null);
    const row=w.document.querySelector('.research-meeting-row');
    assert.ok(row?.textContent?.includes('26秋季 第一次大组会'));
    assert.ok(row?.textContent?.includes('吴嘉婧课题组'));
    assert.ok(row?.textContent?.includes('星期四 15:00–16:30'));
    assert.ok(row?.querySelector('a[href="https://meeting.dingtalk.com/j/WNY7dJRF5EW"]'));
    assert.equal(row?.querySelector('[data-action="copy-meeting-code"]')?.textContent?.trim(),'复制会议号');
    assert.equal(w.document.querySelector('[data-action="upload"]'),null);
    assert.equal(w.document.querySelector('[data-action="general-question"]'),null);
    for(const id of ['directions','teachers','meetings']) assert.ok(w.document.querySelector(`#module-navigation a[href="#/${id}"]`));
    // 「科研组」「科研宣传资料」尚无内容，入口已下线：不再出现在导航里，旧链接优雅降级
    for(const id of ['groups','materials']) assert.equal(w.document.querySelector(`#module-navigation a[href="#/${id}"]`),null);
    w.location.hash='#/groups';await tick();assert.ok(w.document.querySelector('.empty-state')?.textContent?.includes('还未收录'));
    assert.deepEqual(requested,['meetings']);
  } finally {await w.happyDOM.abort();}
});

test('a module loader failure is visible and a late result cannot replace the next page',async()=>{
  let resolveModule:(result:unknown)=>void=()=>{};
  const w=fixture('#/meetings',{loadModule:()=>new Promise(resolve=>{resolveModule=resolve;})});
  try {
    await tick();w.location.hash='#/directions';await tick();
    resolveModule({module:{id:'meetings',title:'组会橱窗',status:'reserved',items:[]}});await tick();
    assert.equal(w.document.querySelector('h1')?.textContent,'研究方向');
  } finally {await w.happyDOM.abort();}
  const failed=fixture('#/meetings',{loadModule:async()=>{throw new Error('网络不可用');}});
  try {await tick();assert.ok(failed.document.querySelector('[role="status"]')?.textContent?.includes('暂时无法读取'));assert.ok(failed.document.querySelector('[data-action="retry-module"]'));}finally {await failed.happyDOM.abort();}
});
