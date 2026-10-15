import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-discussions-'));
process.env.IWIKI_DATA_DIR = dataDir;
const { db, initSchema } = await import('../db/init.js');
// An existing table and row must survive the additive migration.
db.exec(`CREATE TABLE page_comments (id TEXT PRIMARY KEY, page_id TEXT, user_id TEXT,
  parent_id TEXT, content TEXT, created_at TEXT, updated_at TEXT);
  INSERT INTO page_comments VALUES ('legacy', 'public', 'owner', NULL, 'Existing comment', '2026-01-01', '2026-01-01');`);
initSchema();
const { default: commentsRoutes } = await import('./comments.js');
const { createAnnotation } = await import('../services/page-comments.js');
for (const id of ['owner', 'reader', 'other', 'admin', 'rate']) {
  db.prepare('INSERT INTO users (id,name,oauth_id) VALUES (?,?,?)').run(id, `Display ${id}`, `oauth-${id}`);
}
// Bearer 不再是用户 ID：给测试角色 pin 固定会话凭证（见 testing/test-sessions.ts）
const { pinTestSessionsForAllUsers } = await import('../testing/test-sessions.js');
pinTestSessionsForAllUsers();
db.prepare("INSERT INTO platform_admins(oauth_id,added_at) VALUES ('oauth-admin','2026-01-01')").run();
db.prepare("INSERT INTO teams(id,name) VALUES ('team','Team')").run();
db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at) VALUES ('shared','team','Shared','public','2026-01-01')").run();
db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at) VALUES ('group','team','Group','team','2026-01-01')").run();
const page = db.prepare(`INSERT INTO pages(id,space_id,title,visibility,editor_id,updated_at,published,deleted_at)
  VALUES (?,?,?,?,?,'2026-01-01',?,?)`);
page.run('public', 'shared', 'Public title', 'public', 'owner', 1, null);
page.run('private', 'shared', 'Secret title', 'private', 'owner', 1, null);
page.run('group-page', 'group', 'Group secret title', 'public', 'owner', 1, null);
page.run('draft', 'shared', 'Draft secret title', 'public', 'owner', 0, null);
page.run('deleted', 'shared', 'Deleted secret title', 'public', 'owner', 1, '2026-01-02');
db.prepare("UPDATE research_meetings SET valid_until='2999-12-31'").run();

const app = express();
app.use(express.json());
app.use('/api', commentsRoutes);
const server = app.listen(0, '127.0.0.1');
let base = '';
before(async () => {
  if (!server.listening) await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});
async function call(path: string, actor = 'owner', method = 'GET', body?: unknown) {
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(actor ? { Authorization: `Bearer ${actor}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = response.headers.get('content-type')?.includes('application/json')
    ? await response.json() : {};
  return { status: response.status, json };
}
const topicBody = (extra: Record<string, unknown> = {}) => ({
  hash: '#/teacher/wu', title: '导师介绍', content: '真实讨论', quote: '引用的正文', ...extra,
});

test('research meetings expose seeded schedules while other reserved modules remain empty',async()=>{
  assert.equal((await call('/topics/research/modules/meetings','')).status,401);
  const meetings=await call('/topics/research/modules/meetings','reader');
  assert.equal(meetings.status,200);
  assert.equal(meetings.json.module.status,'available');
  assert.equal(meetings.json.module.items.length,2);
  assert.equal(meetings.json.module.items[0].title,'26秋季 第一次大组会');
  assert.equal(meetings.json.module.items[1].title,'2026秋季学期 智能服务小分队组会');
  assert.equal('createdByUserId' in meetings.json.module.items[0],false);
  for(const [id,title] of [['groups','科研组'],['materials','科研宣传资料']]) {
    const result=await call(`/topics/research/modules/${id}`,'reader');
    assert.equal(result.status,200);
    assert.deepEqual(result.json,{module:{id,title,status:'reserved',items:[]}});
  }
  assert.equal((await call('/topics/research/modules/unknown','reader')).status,404);
  assert.equal((await call('/topics/research/modules/meetings','reader','POST',{})).status,404);
});

test('research directory and reserved routes cannot receive document questions',async()=>{
  for(const hash of ['#/directions','#/teachers','#/meetings','#/groups','#/materials']) {
    assert.equal((await call('/topics/research/discussions','reader','POST',topicBody({hash,commentType:'question'}))).status,400);
  }
});

test('existing rows and omitted comment types remain ordinary comments', async () => {
  const existing = await call('/pages/public/comments');
  assert.equal(existing.json.comments.find((item: any) => item.id === 'legacy').commentType, 'comment');
  const created = await call('/pages/public/comments', 'reader', 'POST', { content: 'Ordinary' });
  assert.equal(created.status, 201);
  assert.equal(created.json.comment.commentType, 'comment');
  assert.equal((await call('/pages/public/comments')).json.comments.find((item: any) => item.id === created.json.comment.id).commentType, 'comment');
});

test('native question types persist, invalid types reject, and replies remain comments', async () => {
  const created = await call('/pages/public/comments', 'reader', 'POST', { content: 'A question', commentType: 'question' });
  assert.equal(created.status, 201);
  assert.equal(created.json.comment.commentType, 'question');
  const reply = await call('/pages/public/comments', 'other', 'POST', { content: 'An answer', parentId: created.json.comment.id, commentType: 'question' });
  assert.equal(reply.json.comment.commentType, 'comment');
  assert.equal((await call('/pages/public/comments', 'reader', 'POST', { content: 'Wrong type', commentType: 'poll' })).status, 400);
  const stored = (await call('/pages/public/comments')).json.comments;
  assert.equal(stored.find((item: any) => item.id === created.json.comment.id).commentType, 'question');
});

test('native comment auth, page visibility and comment limits remain enforced', async () => {
  assert.equal((await call('/pages/public/comments', '', 'POST', { content: 'No login' })).status, 401);
  assert.equal((await call('/pages/private/comments', 'reader', 'POST', { content: 'Hidden' })).status, 403);
  db.prepare("INSERT INTO page_comment_settings(page_id,max_comments,max_annotations,updated_at,updated_by) VALUES ('public',0,100,'2026-01-01','owner')").run();
  assert.equal((await call('/pages/public/comments', 'reader', 'POST', { content: 'At limit', commentType: 'question' })).status, 403);
  db.prepare("DELETE FROM page_comment_settings WHERE page_id='public'").run();
});

test('topic discussions persist actual ownership, aliases, question types, anchors and replies', async () => {
  const anchorJson = JSON.stringify({ anchor: 'official-wu-block-006', start: 1, end: 5 });
  const created = await call('/topics/research/discussions', 'reader', 'POST', topicBody({ commentType: 'question', anchorJson }));
  assert.equal(created.status, 201);
  const question = created.json.comment;
  assert.equal(question.userId, '');
  assert.equal((db.prepare('SELECT user_id FROM topic_discussions WHERE id=?').get(question.id) as {user_id:string}).user_id,'reader');
  assert.equal(question.userName, 'Ch1pmunk');
  assert.equal(question.pageId, 'research');
  assert.equal(question.commentType, 'question');
  assert.equal(question.anchorJson, anchorJson);
  assert.equal(question.resolved, false);
  const reply = await call('/topics/research/discussions', 'other', 'POST', topicBody({ parentId: question.id, commentType: 'question', content: 'Persisted reply' }));
  assert.equal(reply.status, 201);
  assert.equal(reply.json.comment.commentType, 'comment');
  const listed = await call('/topics/research/discussions', 'other');
  assert.ok(listed.json.comments.some((item: any) => item.id === question.id && item.content === '真实讨论' && item.anchorJson === anchorJson));
  assert.ok(listed.json.comments.some((item: any) => item.parentId === question.id && item.content === 'Persisted reply'));
  assert.equal(listed.json.comments.every((item:any)=>item.userId===''),true);
  assert.equal((db.prepare('SELECT name FROM users WHERE id=?').get('reader') as { name: string }).name, 'Display reader');
});

test('topic routes require auth and reject unsupported topics, hashes and invalid fields', async () => {
  assert.equal((await call('/topics/research/discussions', '')).status, 401);
  assert.equal((await call('/topics/research/discussions', '', 'POST', topicBody())).status, 401);
  assert.equal((await call('/topics/other/discussions', 'owner', 'POST', topicBody())).status, 400);
  for (const extra of [
    { hash: 'https://bad.example' }, {hash:'#/teacher/%'}, {hash:'#/teacher/%E0%A4'}, { hash: '#/teacher/wu?url=x' }, { hash: '#' + 'a'.repeat(501) },
    { content: 'x'.repeat(8001) }, { content: '' }, { content: {} },
    { quote: 'x'.repeat(2001) }, { title: 'x'.repeat(201) }, { commentType: 'poll' },
    { parentId: 123 }, { anchorJson: '[]' }, { anchorJson: 'not json' }, { anchorJson: 'x'.repeat(4001) },
  ]) {
    assert.equal((await call('/topics/research/discussions', 'owner', 'POST', topicBody(extra))).status, 400, JSON.stringify(extra).slice(0, 80));
  }
  for (const topic of ['postgraduate', 'career']) {
    assert.equal((await call(`/topics/${topic}/discussions`, 'other', 'POST', topicBody({ hash: '#interview', title: '面试', content: topic }))).status, 201);
    assert.equal((await call(`/topics/${topic}/discussions`, 'other', 'POST', topicBody())).status, 400);
  }
});

test('topic replies cannot cross topics, documents or thread levels', async () => {
  const created = await call('/topics/research/discussions', 'other', 'POST', topicBody());
  assert.equal(created.status, 201);
  const parent = created.json.comment;
  assert.equal((await call('/topics/career/discussions', 'other', 'POST', topicBody({ hash: '#top', parentId: parent.id }))).status, 404);
  assert.equal((await call('/topics/research/discussions', 'other', 'POST', topicBody({ hash: '#/teacher/li', parentId: parent.id }))).status, 400);
  const reply = (await call('/topics/research/discussions', 'other', 'POST', topicBody({ parentId: parent.id }))).json.comment;
  assert.equal((await call('/topics/research/discussions', 'other', 'POST', topicBody({ parentId: reply.id }))).status, 400);
});

test('topic anchors reject selector injection and invalid offsets, and discard unrecognized metadata', async () => {
  for (const anchor of [
    { anchor: 'x"] #secret' }, { anchor: ['chapter'] }, { articleId: 'x" onclick="attack' },
    { start: -1 }, { end: 10000001 }, { start: 1.5 }, { start: 10, end: 5 }, { end: '3' },
  ]) {
    assert.equal((await call('/topics/research/discussions', 'admin', 'POST', topicBody({ anchorJson: JSON.stringify(anchor) }))).status, 400);
  }
  const created = await call('/topics/postgraduate/discussions', 'admin', 'POST', topicBody({
    hash: '#qualification', anchorJson: JSON.stringify({ anchor: 'qualification-formula-p0', articleId: 'qualification-formula', start: 0, end: 6, unknown: '<unsafe>', page: 'ignored' }),
  }));
  assert.equal(created.status, 201);
  assert.deepEqual(JSON.parse(created.json.comment.anchorJson), { anchor: 'qualification-formula-p0', articleId: 'qualification-formula', start: 0, end: 6 });
});

test('only topic owners or platform administrators can persist resolution', async () => {
  const created = await call('/topics/research/discussions', 'reader', 'POST', topicBody());
  assert.equal(created.status, 201);
  const comment = created.json.comment;
  const path = `/topics/research/discussions/${comment.id}`;
  assert.equal((await call(path, 'other', 'PATCH', { resolved: true })).status, 403);
  assert.equal((await call(path, 'reader', 'PATCH', { resolved: 'yes' })).status, 400);
  const updated=await call(path, 'reader', 'PATCH', { resolved: true });
  assert.equal(updated.json.comment.resolved,true);assert.equal(updated.json.comment.userId,'');
  assert.equal((await call('/topics/research/discussions', 'reader')).json.comments.find((item: any) => item.id === comment.id).resolved, true);
  assert.equal((await call(path, 'admin', 'PATCH', { resolved: false })).json.comment.resolved, false);
});

test('QA merges persisted questions and real replies without leaking private page metadata or quotes', async () => {
  assert.equal((await call('/qa/questions')).status, 200);
  const publicQuestion = (await call('/pages/public/comments', 'reader', 'POST', { content: 'Visible native question', commentType: 'question' })).json.comment;
  const privateQuestion = (await call('/pages/private/comments', 'owner', 'POST', { content: 'Private question', commentType: 'question' })).json.comment;
  const draftQuestion = (await call('/pages/draft/comments', 'owner', 'POST', { content: 'Draft question', commentType: 'question' })).json.comment;
  db.prepare(`INSERT INTO page_comments(id,page_id,user_id,content,comment_type,created_at,updated_at) VALUES ('group-secret','group-page','owner','Hidden group question','question','2026-10-01','2026-10-01')`).run();
  db.prepare(`INSERT INTO page_comments(id,page_id,user_id,content,comment_type,created_at,updated_at) VALUES ('deleted-secret','deleted','owner','Deleted question','question','2026-10-01','2026-10-01')`).run();
  const answer = (await call('/pages/public/comments', 'other', 'POST', { content: 'Native answer', parentId: publicQuestion.id })).json.comment;
  createAnnotation({ pageId: 'public', commentId: publicQuestion.id, userId: 'reader', quote: 'Reader private quote' }, 'owner', 'reader');
  const topicQuestion = (await call('/topics/career/discussions', 'reader', 'POST', topicBody({ hash: '#interview', title: '职业面试', content: 'Topic question', commentType: 'question' }))).json.comment;
  const topicAnswer = (await call('/topics/career/discussions', 'other', 'POST', topicBody({ hash: '#interview', parentId: topicQuestion.id, content: 'Topic answer' }))).json.comment;
  const anonymous = await call('/qa/questions', '');
  assert.equal(anonymous.status, 401);
  const visible = await call('/qa/questions', 'other');
  assert.equal(visible.status, 200);
  const serialized = JSON.stringify(visible.json);
  for (const secret of ['Secret title', 'Group secret title', 'Draft secret title', 'Deleted secret title', 'Private question', 'Reader private quote', privateQuestion.id, draftQuestion.id]) assert.ok(!serialized.includes(secret), secret);
  const native = visible.json.questions.find((item: any) => item.id === publicQuestion.id);
  assert.equal(native.source, 'page');
  assert.equal(native.href, `/space/shared/page/public?comment=${publicQuestion.id}`);
  assert.equal(native.title, 'Public title');
  assert.equal(native.quote, '');
  assert.equal(native.replyCount, 1);
  assert.equal(native.replies[0].id, answer.id);
  assert.equal(native.replies[0].userId,'');
  const topic = visible.json.questions.find((item: any) => item.id === topicQuestion.id);
  assert.equal(topic.href, '/growth/career#interview');
  assert.equal(topic.authorName, 'Ch1pmunk');
  assert.equal(topic.topic, 'career');
  assert.equal(topic.hash, '#interview');
  assert.equal(topic.replies[0].id, topicAnswer.id);
  assert.equal(topic.replies[0].userId,'');
  assert.equal(topic.replyCount, 1);
  const own = (await call('/qa/questions', 'reader')).json.questions.find((item: any) => item.id === publicQuestion.id);
  assert.equal(own.quote, 'Reader private quote');
  assert.ok((await call('/qa/questions', 'owner')).json.questions.some((item: any) => item.id === privateQuestion.id));
});

test('QA sorts newest first and bounds results after visibility filtering', async () => {
  assert.equal((await call('/qa/questions')).status, 200);
  const insert = db.prepare(`INSERT INTO page_comments(id,page_id,user_id,content,comment_type,created_at,updated_at) VALUES (?,?,'owner','Question','question',?,?)`);
  for (let i = 0; i < 105; i++) {
    const time = new Date(Date.UTC(2030, 0, 1, 0, 0, i)).toISOString();
    insert.run(`bounded-public-${i}`, 'public', time, time);
    insert.run(`bounded-private-${i}`, 'private', '2031-01-01', '2031-01-01');
  }
  const result = (await call('/qa/questions', 'other')).json;
  const questions = result.questions;
  assert.equal(questions.length, 100);
  assert.equal(result.limit, 100);
  assert.equal(questions[0].id, 'bounded-public-104');
  assert.equal(questions[99].id, 'bounded-public-5');
});

test('QA pagination and search reach older records and never count private questions', async () => {
 const insert=db.prepare(`INSERT INTO page_comments(id,page_id,user_id,parent_id,content,created_at,updated_at,comment_type) VALUES (?,?,?,NULL,?,?,?,'question')`);
 for(let n=0;n<125;n++)insert.run('intake-visible-'+n,'public','reader','归档问题 '+n,'2025-04-21','2025-04-21');
 insert.run('intake-hidden','private','owner','私有归档关键词','2027-01-01','2027-01-01');
 const first=await call('/qa/questions?q='+encodeURIComponent('归档问题')+'&limit=20&offset=0','other');
 assert.equal(first.json.total,125);assert.equal(first.json.questions.length,20);
 const last=await call('/qa/questions?q='+encodeURIComponent('归档问题')+'&limit=20&offset=120','other');
 assert.equal(last.json.questions.length,5);
 assert.equal((await call('/qa/questions?q='+encodeURIComponent('私有归档关键词')+'&limit=20','other')).json.total,0);
 assert.equal((await call('/qa/questions?limit=5000','other')).status,400);
});

test('topic lists bound records and topic writes share the native anti-spam limit', async () => {
  // Different topic hashes still belong to the same authenticated write window.
  for (let i = 0; i < 30; i++) {
    assert.equal((await call('/topics/postgraduate/discussions', 'rate', 'POST', topicBody({ hash: '#top', content: `write ${i}` }))).status, 201);
  }
  assert.equal((await call('/pages/public/comments', 'rate', 'POST', { content: '31st write' })).status, 429);
  const insert = db.prepare(`INSERT INTO topic_discussions(id,topic,hash,title,content,quote,user_id,created_at,updated_at) VALUES (?,'career','#top','Title','Content','','owner',?,?)`);
  for (let i = 0; i < 1002; i++) insert.run(`topic-bound-${i}`, `2030-${String(i).padStart(4, '0')}`, '2030');
  assert.equal((await call('/topics/career/discussions', 'other')).json.comments.length, 1000);
});

test('QA directories filter before pagination and never include private sources in counts or guides', async () => {
 const prefix='qimp-94b7a65b8ee7089b-';
 const rows=[
  ['00694337-b88a-4945-ae38-30231ba875e0','public','绩点与奖学金'],
  ['18976ef4-07ff-4c91-84bb-6a6f800f686c','public','课程绩点计算'],
  ['1f73c82e-7135-4de7-922c-d4b1617fd6e4','private','私人绩点经验'],
  ['13f184e9-f576-4ca3-be14-6f56e6afa367','public','宿舍报修入口'],
  ['7550b97b-db41-4ac9-abb5-2c141e78ee3c','private','另一个报修回答'],
 ];
 const insert=db.prepare(`INSERT INTO page_comments(id,page_id,user_id,parent_id,content,created_at,updated_at,comment_type) VALUES (?,?, 'owner',NULL,?,'2026-04-21','2026-04-21','question')`);
 for(const [id,pageId,content] of rows)insert.run(prefix+id,pageId,content);
 db.prepare(`INSERT INTO page_comments(id,page_id,user_id,parent_id,content,created_at,updated_at,comment_type) VALUES ('qa-directory-answer','public','owner',?,'原始回答','2026-04-22','2026-04-22','comment')`).run(prefix+rows[0][0]);
 try {
  const result=await call('/qa/questions?theme=study&group=gpa&limit=1&offset=1','other');
  assert.equal(result.status,200);assert.equal(result.json.total,2);assert.equal(result.json.questions.length,1);
  assert.equal(result.json.questions[0].classification.group,'gpa');
  assert.equal(result.json.directory.themes.find((x:any)=>x.id==='study').count,2);
  assert.equal(result.json.directory.groups.find((x:any)=>x.id==='repair').count,1);
  assert.ok(!result.json.guides.some((x:any)=>x.id==='dorm-repair'),'guide must not expose a private source');
  const answered=await call('/qa/questions?theme=study&group=gpa&status=answered&q='+encodeURIComponent('绩点')+'&limit=20','other');
  assert.equal(answered.json.total,1);assert.equal(answered.json.questions[0].id,prefix+rows[0][0]);
  const owner=await call('/qa/questions?group=repair&limit=20','owner');
  assert.equal(owner.json.total,2);
  const guide=owner.json.guides.find((x:any)=>x.id==='dorm-repair');assert.ok(guide);
  assert.equal(guide.sources.length,2);assert.ok(guide.sources.every((x:any)=>x.href.includes('?comment='+prefix)));
  assert.equal((await call('/qa/questions?group=gpa&theme=campus&limit=20','other')).json.total,0);
 } finally {
  db.prepare("DELETE FROM page_comments WHERE id='qa-directory-answer'").run();
  for(const [id]of rows)db.prepare('DELETE FROM page_comments WHERE id=?').run(prefix+id);
 }
});

test('QA directory selectors validate known values and leave new uncategorized questions discoverable', async () => {
 for(const query of ['theme=unknown','group=unknown','scene=unknown','theme[]=study'])assert.equal((await call('/qa/questions?'+query,'other')).status,400);
 const general=await call('/qa/questions?q='+encodeURIComponent('归档问题')+'&limit=20','other');
 assert.equal(general.json.total,125);assert.equal(general.json.directory.uncategorized,125);
 assert.equal((await call('/qa/questions?group=uncategorized&q='+encodeURIComponent('归档问题')+'&limit=20','other')).json.total,125);
 assert.equal((await call('/qa/questions?scene=learn&q='+encodeURIComponent('归档问题')+'&limit=20','other')).json.total,0);
});
