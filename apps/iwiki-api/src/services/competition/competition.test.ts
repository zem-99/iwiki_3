import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createCompetitionRouter } from '../../routes/competition.js';
import { initCompetitionSchema } from './schema.js';
import { CompetitionApplications, type FormSubmittedEvent } from './applications.js';
import { CompetitionMessages } from './messages.js';
import { initFormSchema } from '../forms/schema.js';
import { FormService } from '../forms/service.js';

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'iwiki-competition-test-'));
  const db = new Database(join(directory, 'test.db'));
  db.pragma('foreign_keys=ON');
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL);
    CREATE TABLE org_members(org_id TEXT,user_id TEXT,role TEXT,PRIMARY KEY(org_id,user_id));
    INSERT INTO users VALUES('author','发起者'),('admin','平台管理员'),('applicant','申请者'),('other','其他用户'),('applicant2','申请者二');
    INSERT INTO org_members SELECT 'org',id,'member' FROM users;`);
  initFormSchema(db);
  initCompetitionSchema(db);
  const auth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const id = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
    const user = db.prepare('SELECT id,name FROM users WHERE id=?').get(id) as { id: string; name: string } | undefined;
    if (!user) { res.status(401).json({ error: '未登录' }); return; }
    req.user = user as NonNullable<typeof req.user>;
    next();
  };
  const app = express();
  app.use('/api/competition', createCompetitionRouter({ db, authMiddleware: auth, isAdmin: (id) => id === 'admin' }).router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/competition`;
  const call = (path: string, actor = 'author', method = 'GET', body?: unknown) => fetch(base + path, {
    method, headers: { ...(actor ? { Authorization: `Bearer ${actor}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const messages = new CompetitionMessages(db);
  const applications = new CompetitionApplications(db, messages);
  return { db, base, call, messages, applications, close: async () => { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); db.close(); rmSync(directory, { recursive: true, force: true }); } };
}

const POST_INPUT = { title: '数模国赛找队友', grade: '2023 级', summary: '冲国赛，坐标图书馆', rolesNeeded: '建模手、编程手', contact: 'QQ 123456', signupMode: 'contact' };

test('组队帖生命周期：发布/编辑/完成/恢复，广场列表与筛选', async () => {
  const f = await fixture();
  try {
    const created = await (await f.call('/posts', 'author', 'POST', POST_INPUT)).json();
    assert.equal(created.status, 'open');
    assert.deepEqual(created.rolesNeeded, ['建模手', '编程手']);
    assert.equal(created.canManage, true);

    // 直接联系模式立即上架：广场可见，别人不可管理
    const square = await (await f.call('/posts?status=open', 'other')).json();
    assert.equal(square.items.length, 1);
    assert.equal(square.items[0].canManage, false);
    assert.equal(square.items[0].canApply, true);
    assert.equal((await f.call(`/posts/${created.id}`, 'other')).status, 200);
    assert.equal((await f.call(`/posts/${created.id}`, 'other', 'PATCH', { title: '改名', grade: POST_INPUT.grade, summary: POST_INPUT.summary, rolesNeeded: POST_INPUT.rolesNeeded, contact: POST_INPUT.contact, expectedVersion: 1 })).status, 403);
    assert.equal((await f.call(`/posts/${created.id}/complete`, 'other', 'POST', { expectedVersion: 1 })).status, 403);
    assert.equal((await f.call(`/posts/${created.id}?expectedVersion=1`, 'other', 'DELETE')).status, 403);

    // 版本冲突
    assert.equal((await f.call(`/posts/${created.id}`, 'author', 'PATCH', { title: '过期版本', grade: POST_INPUT.grade, summary: POST_INPUT.summary, rolesNeeded: POST_INPUT.rolesNeeded, contact: POST_INPUT.contact, expectedVersion: 99 })).status, 409);
    const updated = await (await f.call(`/posts/${created.id}`, 'author', 'PATCH', { title: '数模国赛找队友（已更新）', grade: '2023 级', summary: '冲国奖', rolesNeeded: '建模手、编程手、写作手', contact: 'QQ 123456', expectedVersion: 1 })).json();
    assert.equal(updated.version, 2);
    assert.deepEqual(updated.rolesNeeded, ['建模手', '编程手', '写作手']);

    // 完成 → 通知（无申请人也安全）→ 恢复
    const completed = await (await f.call(`/posts/${created.id}/complete`, 'author', 'POST', { expectedVersion: 2 })).json();
    assert.equal(completed.status, 'completed');
    const squareAfter = await (await f.call('/posts?status=open', 'other')).json();
    assert.equal(squareAfter.items.length, 0);
    const all = await (await f.call('/posts', 'other')).json();
    assert.equal(all.items.length, 1);
    assert.equal(all.items[0].status, 'completed');
    const reopened = await (await f.call(`/posts/${created.id}/reopen`, 'author', 'POST', { expectedVersion: 3 })).json();
    assert.equal(reopened.status, 'open');
    assert.equal((await f.call(`/posts/${created.id}/complete`, 'author', 'POST', { expectedVersion: 3 })).status, 409);

    // 我的发布
    const mine = await (await f.call('/mine/posts', 'author')).json();
    assert.equal(mine.items.length, 1);
    const mineEmpty = await (await f.call('/mine/posts', 'other')).json();
    assert.equal(mineEmpty.items.length, 0);
  } finally { await f.close(); }
});

test('管理员可以改/删任何人的组队帖，并通知发起者；发起者删帖不给自己留消息', async () => {
  const f = await fixture();
  try {
    const created = await (await f.call('/posts', 'author', 'POST', POST_INPUT)).json();
    const edited = await (await f.call(`/posts/${created.id}`, 'admin', 'PATCH', { title: '管理员修订后的标题', grade: '2023 级', summary: POST_INPUT.summary, rolesNeeded: POST_INPUT.rolesNeeded, contact: POST_INPUT.contact, expectedVersion: 1 })).json();
    assert.equal(edited.title, '管理员修订后的标题');
    let inbox = await (await f.call('/messages', 'author')).json();
    assert.equal(inbox.total, 1);
    assert.equal(inbox.items[0].type, 'post.edited');
    assert.ok(inbox.items[0].title.includes('已被管理员修改'));

    await f.call('/messages/read-all', 'author', 'POST');
    inbox = await (await f.call('/messages', 'author')).json();
    assert.equal(inbox.unread, 0);

    assert.equal((await f.call(`/posts/${created.id}?expectedVersion=2`, 'admin', 'DELETE')).status, 200);
    inbox = await (await f.call('/messages', 'author')).json();
    assert.equal(inbox.total, 2, 'total 含已读消息');
    assert.equal(inbox.unread, 1);
    assert.equal(inbox.items[0].type, 'post.deleted');
    assert.equal((await f.call(`/posts/${created.id}`, 'author')).status, 404);

    // 发起者自己删除：无留痕消息
    const second = await (await f.call('/posts', 'author', 'POST', POST_INPUT)).json();
    assert.equal((await f.call(`/posts/${second.id}?expectedVersion=1`, 'author', 'DELETE')).status, 200);
    const finalInbox = await (await f.call('/messages', 'author')).json();
    assert.equal(finalInbox.total, 2);
    assert.equal(finalInbox.unread, 1);
  } finally { await f.close(); }
});

test('问卷模式：草稿不进广场，绑定报名问卷后才能发布', async () => {
  const f = await fixture();
  try {
    const service = new FormService(f.db);
    const actor = { id: 'author', organizationId: 'org' };
    const form = service.create(actor, { title: '组队报名问卷', template: 'registration' });
    const created = await (await f.call('/posts', 'author', 'POST', { ...POST_INPUT, signupMode: 'form' })).json();
    assert.equal(created.status, 'draft');

    // 草稿不进广场，但作者能在我的发布里看到
    assert.equal((await (await f.call('/posts', 'other')).json()).items.length, 0);
    assert.equal((await (await f.call('/mine/posts', 'author')).json()).items.length, 1);
    assert.equal((await f.call(`/posts/${created.id}/publish`, 'author', 'POST', { expectedVersion: 1 })).status, 409);

    // 通过表单业务关联回流绑定（编辑器保存 business_type/business_id）
    service.update(actor, form.id, {
      title: '组队报名问卷', description: '', mode: form.mode, questions: form.questions,
      settings: form.settings, approvalNodes: [], businessType: 'competition-post', businessId: created.id,
    });
    // 问卷未发布前不能上架组队帖
    assert.equal((await f.call(`/posts/${created.id}/publish`, 'author', 'POST', { expectedVersion: 1 })).status, 409);
    service.publish('author', form.id);
    const published = await (await f.call(`/posts/${created.id}/publish`, 'author', 'POST', { expectedVersion: 1 })).json();
    assert.equal(published.status, 'open');
    assert.equal(published.formId, form.id);
    assert.equal(published.formStatus, 'collecting');
    assert.ok(published.formShareToken);
    assert.equal((await f.call(`/posts/${created.id}/publish`, 'author', 'POST', { expectedVersion: 2 })).status, 409);
  } finally { await f.close(); }
});

test('问卷提交钩子：open 帖自动登记申请并提醒发起者，按答卷去重，closed 帖不收', async () => {
  const f = await fixture();
  try {
    const post = await (await f.call('/posts', 'author', 'POST', { ...POST_INPUT, signupMode: 'form' })).json();
    // 未发布（draft）不收申请
    f.applications.recordFromForm({ formId: 'form1', formTitle: '问卷', businessType: 'competition-post', businessId: post.id, responseId: 'resp-1', submitterId: 'applicant', applicantName: '张三' });
    assert.equal((await (await f.call(`/posts/${post.id}/applications`, 'author')).json()).items.length, 0);

    // 未绑问卷不能发布 → 直接把帖置为 open 并补绑定表单，专注测试钩子行为
    assert.equal((await f.call(`/posts/${post.id}/publish`, 'author', 'POST', { expectedVersion: 1 })).status, 409);
    f.db.prepare("UPDATE competition_posts SET status='open' WHERE id=?").run(post.id);
    f.db.prepare("INSERT INTO form_forms(id,owner_id,organization_id,title,description,status,mode,draft_schema,settings,share_token,business_type,business_id,created_at,updated_at) VALUES('form1','author','org','报名问卷','','collecting','collect','[]','{}','share-token-1','competition-post',?,datetime(),datetime())").run(post.id);
    f.db.prepare("INSERT INTO form_versions(id,form_id,version,schema_json,settings_json,created_by,created_at) VALUES('v','form1',1,'[]','{}','author',datetime())").run();
    f.db.prepare("INSERT INTO form_responses(id,form_id,version_id,answers_json,submitter_id,receipt_hash,query_code_hash,idempotency_key,approval_status,created_at,updated_at) VALUES('resp-1','form1','v','{}','applicant','h','h','k','none',datetime(),datetime())").run();

    f.applications.recordFromForm({ formId: 'form1', formTitle: '报名问卷', businessType: 'competition-post', businessId: post.id, responseId: 'resp-1', submitterId: 'applicant', applicantName: '张三' });
    const summary = await (await f.call(`/posts/${post.id}/applications`, 'author')).json();
    assert.equal(summary.items.length, 1);
    assert.equal(summary.items[0].applicantName, '张三');
    assert.equal(summary.items[0].userId, 'applicant');
    assert.equal((await f.call(`/posts/${post.id}/applications`, 'other')).status, 403);
    assert.equal((await f.call(`/posts/${post.id}/applications`, 'admin')).status, 200);

    // 同一答卷重复提交钩子：去重
    f.applications.recordFromForm({ formId: 'form1', formTitle: '报名问卷', businessType: 'competition-post', businessId: post.id, responseId: 'resp-1', submitterId: 'applicant', applicantName: '张三' });
    assert.equal((await (await f.call(`/posts/${post.id}/applications`, 'author')).json()).items.length, 1);

    // 无关业务类型与匿名提交（无账号、无姓名题）
    f.applications.recordFromForm({ formId: 'form1', formTitle: '问卷', businessType: 'other', businessId: post.id, responseId: 'resp-x', submitterId: null, applicantName: '' });
    assert.equal((await (await f.call(`/posts/${post.id}/applications`, 'author')).json()).items.length, 1);

    const inbox = await (await f.call('/messages', 'author')).json();
    assert.equal(inbox.total, 1);
    assert.equal(inbox.items[0].type, 'application.received');
    assert.ok(inbox.items[0].title.includes('收到 1 份新报名'));

    // 我的申请：实名落账号
    const mine = await (await f.call('/mine/applications', 'applicant')).json();
    assert.equal(mine.items.length, 1);
    assert.equal(mine.items[0].postTitle, post.title);

    // 完成组队 → 申请人收到完成提醒
    const version = (await (await f.call(`/posts/${post.id}`, 'author')).json()).version;
    await f.call(`/posts/${post.id}/complete`, 'author', 'POST', { expectedVersion: version });
    const applicantInbox = await (await f.call('/messages', 'applicant')).json();
    assert.equal(applicantInbox.total, 1);
    assert.equal(applicantInbox.items[0].type, 'post.completed');
  } finally { await f.close(); }
});

test('forms 服务：创建即带业务关联，提交触发 onSubmitted 事件', async () => {
  const f = await fixture();
  try {
    const events: FormSubmittedEvent[] = [];
    const service = new FormService(f.db, { onSubmitted: (event) => events.push(event) });
    const actor = { id: 'author', organizationId: 'org' };
    const created = service.create(actor, { title: '入队问卷', template: 'registration', businessType: 'competition-post', businessId: 'post-abc' });
    assert.equal(created.businessType, 'competition-post');
    assert.equal(created.businessId, 'post-abc');
    // 成对校验
    assert.throws(() => service.create(actor, { title: 'x', template: 'blank', businessType: 'competition-post' }), /同时填写/);
    const published = service.publish('author', created.id);
    const [nameQuestion, studentQuestion, gradeQuestion, , reasonQuestion] = created.questions;
    service.submit(published.shareToken, { answers: { [nameQuestion.id]: '李四', [studentQuestion.id]: '2026001', [gradeQuestion.id]: '2023 级', [reasonQuestion.id]: '想加入' }, idempotencyKey: 'k1' }, 'applicant');
    assert.equal(events.length, 1);
    assert.equal(events[0].businessType, 'competition-post');
    assert.equal(events[0].businessId, 'post-abc');
    assert.equal(events[0].applicantName, '李四');
    assert.equal(events[0].submitterId, 'applicant');
    // 匿名表单：submitterId 不落（survey 模板匿名，必填题给默认答案）
    const anonymous = service.create(actor, { title: '匿名卷', template: 'survey', businessType: 'competition-post', businessId: 'post-abc' });
    const anonymousPublished = service.publish('author', anonymous.id);
    const anonymousAnswers: Record<string, unknown> = {};
    for (const question of anonymous.questions) {
      if (!question.required) continue;
      anonymousAnswers[question.id] = question.type === 'single' ? question.options[0] : question.type === 'rating' ? 5 : '';
    }
    service.submit(anonymousPublished.shareToken, { answers: anonymousAnswers, idempotencyKey: 'k2' }, 'applicant');
    assert.equal(events[1]!.submitterId, null);
  } finally { await f.close(); }
});
