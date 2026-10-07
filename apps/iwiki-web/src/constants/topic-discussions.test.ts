import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Window, HTMLButtonElement, HTMLTextAreaElement } from 'happy-dom';
const base = new URL('../../public/knowledge/research/', import.meta.url);
const tick = () => new Promise(resolve => setTimeout(resolve, 15));
function fixture(bridge: object) {
  const w = new Window({url:'https://iwiki.example/knowledge/research/index.html#/direction/blockchain',settings:{disableJavaScriptEvaluation:false,disableCSSFileLoading:true}});
  w.document.write(readFileSync(new URL('index.html',base),'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g,''));
  w.HTMLElement.prototype.scrollIntoView = function() {}; w.scrollTo = function() {};
  Object.assign(w, {iwikiDiscussion:bridge});
  for(const file of ['data.js','official.js','catalogue.js','migration.js','directions.js','guides.js','reading.js','app.js']) w.eval(readFileSync(new URL(file,base),'utf8'));
  return w;
}
test('embedded research loads only persisted questions and includes answers from QA',async()=>{
  const w=fixture({list:async()=>({comments:[{id:'real-1',hash:'#/direction/blockchain',title:'区块链',quote:'研究如何发现区块链系统中的漏洞',content:'真实问题',commentType:'question',parentId:null,createdAt:'2026-10-07',anchorJson:'{}',resolved:false},{id:'reply-1',parentId:'real-1',content:'来自广场的真实回答'},{id:'invalid-hash',hash:'#/teacher/%',title:'错误定位',content:'坏定位不应影响其他讨论',commentType:'question',parentId:null,createdAt:'2026-10-07',anchorJson:'{}'}]})});
  try {await tick();assert.equal(w.document.querySelectorAll('.discussion-card').length,1);assert.equal(w.document.querySelector('.discussion-text')?.textContent,'真实问题');assert.equal(w.document.querySelector('.discussion-reply')?.textContent,'回答：来自广场的真实回答');} finally {await w.happyDOM.abort();}
});
test('research question is persisted before display and remains after a fresh load',async()=>{
  const comments:any[]=[];let payload:any;
  const bridge={list:async()=>({comments}),create:async(input:any)=>{payload=input;const comment={...input,id:'saved-q',createdAt:'2026-10-07',parentId:null,resolved:false};comments.push(comment);return {comment};}};
  const w=fixture(bridge);
  try {await tick();assert.equal(w.document.querySelectorAll('.discussion-card').length,0);(w.document.querySelector('[data-action="general-question"]') as HTMLButtonElement).click();(w.document.querySelector('#comment-text') as HTMLTextAreaElement).value='持久问题';(w.document.querySelector('[data-action="submit-comment"]') as HTMLButtonElement).click();await tick();assert.equal(payload.commentType,'question');assert.equal(payload.hash,'#/direction/blockchain');assert.equal(w.document.querySelector('.discussion-text')?.textContent,'持久问题');} finally {await w.happyDOM.abort();}
  const reloaded=fixture(bridge);try {await tick();assert.equal(reloaded.document.querySelector('.discussion-text')?.textContent,'持久问题');}finally {await reloaded.happyDOM.abort();}
});
test('failed question submission keeps the draft and does not invent a saved question',async()=>{
 const w=fixture({list:async()=>({comments:[]}),create:async()=>{throw new Error('网络不可用');}});
 try {await tick();(w.document.querySelector('[data-action="general-question"]') as HTMLButtonElement).click();(w.document.querySelector('#comment-text') as HTMLTextAreaElement).value='保留草稿';(w.document.querySelector('[data-action="submit-comment"]') as HTMLButtonElement).click();await tick();assert.equal((w.document.querySelector('#comment-text') as HTMLTextAreaElement).value,'保留草稿');assert.equal(w.document.querySelectorAll('.discussion-card').length,0);assert.equal((w.document.querySelector('[data-action="submit-comment"]') as HTMLButtonElement).disabled,false);}finally {await w.happyDOM.abort();}
});
test('sandbox discussion RPC ignores messages from other origins and windows',async()=>{
 const w=new Window({url:'https://iwiki.example/knowledge/research/index.html',settings:{disableJavaScriptEvaluation:false}});const sent:any[]=[];const host={postMessage:(message:any)=>sent.push(message)};
 Object.defineProperty(w,'parent',{value:host});
 try {w.eval(readFileSync(new URL('../embedded.js',base),'utf8'));let resolved=false;const result=(w as any).iwikiDiscussion.list().then((value:any)=>{resolved=true;return value;});const request=sent.find(m=>m.action==='list');
 const data={type:'iwiki-discussion-response',requestId:request.requestId,result:{comments:[]}};
 w.dispatchEvent(new w.MessageEvent('message',{source:host as never,origin:'https://evil.example',data}));w.dispatchEvent(new w.MessageEvent('message',{source:{} as never,origin:'https://iwiki.example',data}));await tick();assert.equal(resolved,false);
 w.dispatchEvent(new w.MessageEvent('message',{source:host as never,origin:'https://iwiki.example',data}));assert.deepEqual(await result,{comments:[]});assert.equal(JSON.stringify(sent).includes('token'),false);
 }finally {await w.happyDOM.abort();}
});

for (const topic of ['career','postgraduate']) {
 test(`${topic} persists selected questions, reloads answers and keeps failed drafts`, async()=>{
  const root=new URL(`../../public/knowledge/${topic}/`,import.meta.url);
  const comments:any[]=[];let rejectCreate=false;let input:any;
  const bridge={list:async()=>({comments}),create:async(payload:any)=>{input=payload;if(rejectCreate)throw new Error('网络不可用');const comment={...payload,id:'topic-saved',parentId:null,createdAt:'2026-10-07',resolved:false};comments.push(comment);return {comment};},resolve:async()=>{throw new Error('无权修改');}};
  function make(){const w=new Window({url:`https://iwiki.example/knowledge/${topic}/index.html`,settings:{disableJavaScriptEvaluation:false,disableCSSFileLoading:true}});w.document.write(readFileSync(new URL('index.html',root),'utf8').replace(/<script[^>]*>[\s\S]*?<\/script>/g,''));w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLElement.prototype.scrollTo=function(){};w.scrollTo=function(){};w.Range.prototype.getBoundingClientRect=function(){return {x:0,y:100,top:100,left:0,right:100,bottom:120,width:100,height:20,toJSON(){}} as any;};Object.assign(w,{iwikiDiscussion:bridge});for(const f of topic==='career'?['content.js','sources.js','wiki.js']:['source-data.js','content-core.js','content-trial.js','content-experiences.js','content-faq.js','demo-comments.js','wiki-app.js'])w.eval(readFileSync(new URL(f,root),'utf8'));return w;}
  const w=make();
  try{
   await tick();assert.equal(w.document.querySelectorAll('.comment-card').length,0);
   const anchor=w.document.querySelector(topic==='career'?'#game-interest-choice [data-anchor]':'#qualification-formula [data-anchor]')!;
   const range=w.document.createRange();range.selectNodeContents(anchor);w.getSelection().removeAllRanges();w.getSelection().addRange(range);anchor.dispatchEvent(new w.MouseEvent('mouseup',{bubbles:true}));await tick();
   (w.document.getElementById(topic==='career'?'selection-button':'selection-comment') as HTMLButtonElement).click();
   const text=w.document.getElementById('comment-input') as HTMLTextAreaElement;text.value='需要保存的提问';text.dispatchEvent(new w.Event('input',{bubbles:true}));
   (w.document.getElementById('comment-type') as any).value='question';const submit=w.document.getElementById(topic==='career'?'comment-submit':'submit-comment') as HTMLButtonElement;
   rejectCreate=true;submit.click();await tick();assert.equal(text.value,'需要保存的提问');assert.equal(w.document.querySelectorAll('.comment-card').length,0);assert.equal(submit.disabled,false);
   rejectCreate=false;submit.click();await tick();assert.equal(input.commentType,'question');assert.equal(input.hash,topic==='career'?'#game-interest-choice':'#qualification-formula');assert.equal(comments.length,1);assert.equal(w.document.querySelectorAll('.comment-card').length,1);assert.equal(w.document.querySelector('.comment-card')?.textContent?.includes('需要保存的提问'),true);
  }finally{await w.happyDOM.abort();}
  comments.push({id:'answer-from-qa',parentId:'topic-saved',content:'广场中的回答',createdAt:'2026-10-07'});
  const reloaded=make();try{await tick();assert.equal(reloaded.document.querySelector('.comment-card')?.textContent?.includes('广场中的回答'),true);(reloaded.document.querySelector('[data-resolve]') as HTMLButtonElement).click();await tick();assert.equal(comments[0].resolved,false);assert.equal(reloaded.document.querySelectorAll('.comment-card').length,1);}finally{await reloaded.happyDOM.abort();}
 });
}

test('research reserved-module RPC uses the host bridge and rejects an error response',async()=>{
 const w=new Window({url:'https://iwiki.example/knowledge/research/index.html',settings:{disableJavaScriptEvaluation:false}});
 const sent:any[]=[];const host={postMessage:(message:any)=>sent.push(message)};Object.defineProperty(w,'parent',{value:host});
 try{
  w.eval(readFileSync(new URL('../embedded.js',base),'utf8'));
  const result=(w as any).iwikiResearch.loadModule('meetings');const request=sent.find(m=>m.action==='research-module');
  assert.equal(request.module,'meetings');assert.equal('userId' in request,false);
  const module={id:'meetings',title:'组会橱窗',status:'reserved',items:[]};
  w.dispatchEvent(new w.MessageEvent('message',{source:host as never,origin:'https://iwiki.example',data:{type:'iwiki-discussion-response',requestId:request.requestId,result:{module}}}));
  assert.deepEqual(await result,{module});
  const failed=(w as any).iwikiResearch.loadModule('groups');const rejected=assert.rejects(failed,/无法读取/);const next=sent.find(m=>m.module==='groups');
  w.dispatchEvent(new w.MessageEvent('message',{source:host as never,origin:'https://iwiki.example',data:{type:'iwiki-discussion-response',requestId:next.requestId,error:'无法读取'}}));await rejected;
 }finally{await w.happyDOM.abort();}
});
