import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-qa-search-'));
process.env.IWIKI_DATA_DIR = dataDir;
const upstream = express();
upstream.use(express.json());
let beforeEmbed: (() => void) | undefined;
const rerankedTexts: string[] = [];
let embedDelay = 0, activeBatches = 0, maxBatches = 0;
let failProvider = false, beforeRerank: (() => void) | undefined;
const embeddedTexts: string[] = [];
upstream.post('/embeddings', async (req, res) => {
  if (failProvider) { res.status(503).json({ message: 'unavailable' }); return; }
  const texts: string[] = Array.isArray(req.body.input) ? req.body.input : [req.body.input];
  embeddedTexts.push(...texts); beforeEmbed?.(); beforeEmbed = undefined;
  if (embedDelay && texts.some(text=>text.includes('问题：'))) {activeBatches++;maxBatches=Math.max(maxBatches,activeBatches);await new Promise(r=>setTimeout(r,embedDelay));activeBatches--;}
  res.json({ data: texts.map((text, index) => ({ index, embedding: /喷头|花洒|后勤|报修/.test(text) ? [1, 0, 0] : /青柠|金桔/.test(text) ? [0, 1, 0] : [0, 0, 1] })) });
});
upstream.post('/rerank', (req, res) => {
  rerankedTexts.push(...req.body.documents); beforeRerank?.(); beforeRerank = undefined;
  res.json({ results: req.body.documents.map((text: string, index: number) => ({ index, relevance_score: req.body.query.includes('喷头') ? 0.005 : req.body.query.includes('中等相关') ? (/花洒|报修/.test(text) ? 0.16 : 0.01) : (req.body.query.includes('青柠') ? text.includes('青柠') : req.body.query.includes('金桔') ? text.includes('金桔') : /喷头|花洒|后勤|报修/.test(text)) ? 0.9 : 0.01 })) });
});
const provider = upstream.listen(0, '127.0.0.1');
await new Promise<void>(resolve => provider.once('listening', resolve));
process.env.SILICONFLOW_API_BASE = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
const { db, initSchema } = await import('../db/init.js');
initSchema();
const { default: routes } = await import('../routes/topics.js');
const { setSiliconFlowApiKey, clearSiliconFlowApiKey } = await import('./rag-settings.js');
const app = express(); app.use('/api', routes);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/qa/search`;

db.exec(`INSERT INTO users(id,name) VALUES ('owner','作者'),('reader','同学'),('annotator','批注者');
  INSERT INTO teams(id,name) VALUES ('team','团队');
  INSERT INTO spaces(id,team_id,name,visibility,updated_at) VALUES ('space','team','校园','public','2026-10-15');
  INSERT INTO pages(id,space_id,title,visibility,editor_id,published,updated_at) VALUES
    ('public','space','校园经验','public','owner',1,'2026-10-15'),
    ('private','space','秘密标题','private','owner',1,'2026-10-15');`);
const prefix = 'qimp-94b7a65b8ee7089b-';
const repairIds = ['13f184e9-f576-4ca3-be14-6f56e6afa367', '7550b97b-db41-4ac9-abb5-2c141e78ee3c'].map(id => prefix + id);
const comment = db.prepare(`INSERT INTO page_comments(id,page_id,user_id,parent_id,content,comment_type,created_at,updated_at) VALUES (?,?,'owner',?,?,?,'2026-10-15','2026-10-15')`);
comment.run('question', 'public', null, '有个办事问题请教大家', 'question');
comment.run('answer', 'public', 'question', '可以通过青柠工单入口办理。', 'comment');
comment.run(repairIds[0], 'public', null, '宿舍花洒坏了怎么报修', 'question');
comment.run(repairIds[1], 'public', null, '后勤上门维修怎么预约', 'question');
comment.run('repair-answer', 'public', repairIds[0], '企业微信工作台打开后勤报修系统。', 'comment');
comment.run('hidden', 'private', null, '秘密花洒报修暗号', 'question');
comment.run('hidden-answer', 'private', 'hidden', '秘密回答青柠入口', 'comment');
db.prepare(`INSERT INTO page_annotations(id,page_id,comment_id,user_id,quote,body,created_at,updated_at) VALUES ('annotation','public','question','annotator','秘密私人批注','','2026-10-15','2026-10-15')`).run();

async function search(q: string, extra = '', actor = 'reader') {
  const response = await fetch(base + '?q=' + encodeURIComponent(q) + extra, { headers: actor ? { Authorization: 'Bearer ' + actor } : {} });
  return { status: response.status, body: response.headers.get('content-type')?.includes('application/json') ? await response.json() as any : {} };
}
after(async () => {
  await Promise.all([server, provider].map(s => new Promise<void>((resolve, reject) => s.close(e => e ? reject(e) : resolve()))));
  db.close(); rmSync(dataDir, { recursive: true, force: true });
});

test('answer text is searchable and returns the original question with an answer excerpt', async () => {
  const result = await search('青柠工单');
  assert.equal(result.status, 200);
  assert.equal(result.body.questions[0].id, 'question');
  assert.match(result.body.questions[0].match.text, /青柠工单入口/);
  assert.equal(result.body.questions[0].match.source, 'reply');
  assert.equal(result.body.questions[0].match.replyId, 'answer');
  assert.match(result.body.questions[0].href, /comment=question/);
  assert.equal(result.body.search.mode, 'keyword');
  assert.doesNotMatch(JSON.stringify(result.body), /秘密/);
});

test('natural-language keyword fallback finds curated entries, filters before pagination and has an honest empty state', async () => {
  const result = await search('花洒坏了找谁', '&theme=campus&group=repair&limit=1');
  assert.equal(result.status, 200);
  assert.equal(result.body.guides[0].id, 'dorm-repair');
  assert.equal(result.body.guides[0].sources.length, 2);
  assert.equal(result.body.questions.length, 1);
  assert.equal(result.body.total, 2);
  assert.equal((await search('花洒', '&theme=study')).body.total, 0);
  assert.equal((await search('木星卫星轨道XYZ')).body.total, 0);
});

test('semantic paraphrases reuse the platform provider and preserve live permission checks', async () => {
  setSiliconFlowApiKey('test-only-provider-key', null);
  try {
    const result = await search('浴室喷头不出水找谁处理');
    assert.equal(result.status, 200);
    assert.equal(result.body.search.mode, 'hybrid');
    assert.ok(result.body.questions.some((q: any) => q.id === repairIds[0]));
    assert.ok(result.body.guides.some((g: any) => g.id === 'dorm-repair'));
    assert.ok(!embeddedTexts.some(text => /秘密/.test(text)), 'hidden questions and annotations never enter provider requests');
    const count = embeddedTexts.length;
    await search('浴室喷头不出水找谁处理');
    assert.equal(embeddedTexts.length, count, 'unchanged documents and queries reuse embeddings');
    beforeRerank = () => db.prepare("UPDATE pages SET visibility='private' WHERE id='public'").run();
    const revoked = await search('花洒');
    assert.equal(revoked.body.total, 0);
    assert.equal(revoked.body.guides.length, 0);
  } finally {
    beforeRerank = undefined; clearSiliconFlowApiKey();
    db.prepare("UPDATE pages SET visibility='public' WHERE id='public'").run();
  }
});

test('edited answer vectors are refreshed and deleted replies/questions cannot return cached text', async () => {
  setSiliconFlowApiKey('test-only-provider-key', null);
  try {
    await search('青柠工单');
    const count=embeddedTexts.length;
    db.prepare("UPDATE page_comments SET content='换成金桔办理入口',updated_at='2026-10-16' WHERE id='answer'").run();
    assert.equal((await search('青柠工单')).body.total, 0);
    assert.ok(embeddedTexts.slice(count).some(text=>text.includes('金桔办理入口')));
    assert.equal((await search('金桔办理')).body.questions[0].id, 'question');
    db.prepare("DELETE FROM page_comments WHERE id='answer'").run();
    assert.equal((await search('金桔办理')).body.total, 0);
    db.prepare("DELETE FROM page_annotations WHERE comment_id='question'").run();
    db.prepare("DELETE FROM page_comments WHERE id='question'").run();
    assert.ok(!(await search('青柠工单')).body.questions.some((q:any)=>q.id==='question'));
    comment.run('question','public',null,'有个办事问题请教大家','question');
  } finally {clearSiliconFlowApiKey();}
});

test('provider errors fall back to usable keyword results and do not expose upstream messages', async () => {
  setSiliconFlowApiKey('test-only-provider-key', null); failProvider = true;
  try {
    const result = await search('宿舍花洒报修失败时也能找');
    assert.equal(result.status, 200);
    assert.equal(result.body.search.mode, 'keyword');
    assert.equal(result.body.search.degraded, true);
    assert.ok(result.body.questions.length > 0);
    assert.doesNotMatch(JSON.stringify(result.body), /unavailable|provider-key/);
  } finally { failProvider = false; clearSiliconFlowApiKey(); }
});

test('search validates authentication and the existing filter contract', async () => {
  assert.equal((await search('花洒', '', '')).status, 401);
  for (const extra of ['&theme=unknown', '&limit=101', '&q[]=bad', '&offset=-1']) {
    assert.equal((await search('花洒', extra)).status, 400);
  }
  assert.equal((await search('')).status, 400);
});

test('keyword fallback preserves exact original terms when campus synonyms are expanded', async () => {
  comment.run('original-word','public',null,'喷头堵了怎么办','question');
  try {
    const result = await search('喷头');
    assert.equal(result.body.search.mode, 'keyword');
    assert.ok(result.body.questions.some((q: any) => q.id === 'original-word'));
  } finally { db.prepare("DELETE FROM page_comments WHERE id='original-word'").run(); }
});


test('theme/status filtering and per-question candidates prevent long threads from starving other matches', async () => {
  comment.run('zz-crowd','public',null,'宿舍花洒报修集中讨论','question');
  for (let i=0;i<35;i++) comment.run('crowd-'+i,'public','zz-crowd','浴室喷头故障怎么维修 '+i,'comment');
  setSiliconFlowApiKey('test-only-provider-key',null);
  try {
    const scoped=await search('浴室喷头故障怎么维修','&group=repair&status=open');
    assert.equal(scoped.body.search.mode,'hybrid');
    assert.equal(scoped.body.questions[0]?.id,repairIds[1]);
    const all=await search('浴室喷头故障怎么维修');
    assert.ok(all.body.questions.some((q:any)=>q.id===repairIds[0]));
    assert.ok(all.body.questions.some((q:any)=>q.id===repairIds[1]));
  } finally {
    clearSiliconFlowApiKey();
    db.prepare("DELETE FROM page_comments WHERE id LIKE 'crowd-%'").run();
    db.prepare("DELETE FROM page_comments WHERE id='zz-crowd'").run();
  }
});

test('access revoked during embedding cannot send the old content to the later reranker', async () => {
  setSiliconFlowApiKey('test-only-provider-key',null);
  const count=rerankedTexts.length;
  beforeEmbed=()=>db.prepare("UPDATE pages SET visibility='private' WHERE id='public'").run();
  try {
    const result=await search('浴室喷头故障换个说法');
    assert.equal(result.body.total,0);
    assert.equal(rerankedTexts.length,count,'revoked text must not enter the next provider stage');
  } finally {
    beforeEmbed=undefined; clearSiliconFlowApiKey();
    db.prepare("UPDATE pages SET visibility='public' WHERE id='public'").run();
  }
});


test('moderate relevant matches survive QA calibration without accepting unrelated candidates',async()=>{
 setSiliconFlowApiKey('test-only-provider-key',null);
 try{const result=await search('花洒中等相关');assert.ok(result.body.questions.length>0);assert.ok(result.body.questions.every((q:any)=>q.classification?.group==='repair'));}
 finally{clearSiliconFlowApiKey();}
});

test('cold indexing limits concurrent provider batches while preserving semantic results',async()=>{
 for(let i=0;i<75;i++)comment.run('cold-'+i,'public',null,'校园数据并发示例 '+i,'question');
 db.prepare('DELETE FROM qa_rag_embeddings').run();
 setSiliconFlowApiKey('test-only-provider-key',null);embedDelay=30;maxBatches=0;
 try{const result=await search('花洒冷启动检索');assert.equal(result.body.search.mode,'hybrid');assert.ok(result.body.total>0);assert.ok(maxBatches<=2,'cold indexing must not burst all provider batches');}
 finally{embedDelay=0;clearSiliconFlowApiKey();db.prepare("DELETE FROM page_comments WHERE id LIKE 'cold-%'").run();}
});
