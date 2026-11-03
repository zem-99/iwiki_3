import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import AdmZip from 'adm-zip';
import { createFormsRouter } from '../../routes/forms.js';
import { createXlsx } from './xlsx.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF');

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'iwiki-forms-test-'));
  const db = new Database(join(directory, 'test.db'));
  db.pragma('foreign_keys=ON');
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL);
    CREATE TABLE org_members(org_id TEXT,user_id TEXT,role TEXT,PRIMARY KEY(org_id,user_id));
    INSERT INTO users VALUES('owner','创建者'),('collab','协作者'),('approver1','初审人'),('approver2','复审人'),('applicant','申请者'),('other','其他用户'),('admin','平台管理员');
    INSERT INTO org_members SELECT 'org',id,'member' FROM users;`);
  const auth = (req: express.Request, res: express.Response, next: express.NextFunction, optional = false) => {
    const id = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
    const user = db.prepare('SELECT id,name FROM users WHERE id=?').get(id) as { id: string; name: string } | undefined;
    if (!user && !optional) { res.status(401).json({ error: '未登录' }); return; }
    if (user) { req.user = user as NonNullable<typeof req.user>; req.organizationId = 'org'; }
    next();
  };
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/forms', createFormsRouter({
    db, privateRoot: join(directory, 'files'),
    authMiddleware: (req, res, next) => auth(req, res, next),
    optionalAuth: (req, res, next) => auth(req, res, next, true),
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/forms`;
  const call = (path: string, actor = 'owner', method = 'GET', body?: unknown) => fetch(base + path, {
    method, headers: { ...(actor ? { Authorization: `Bearer ${actor}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const upload = (token: string, questionId: string, name: string, bytes = PDF) => fetch(`${base}/public/${token}/uploads?questionId=${questionId}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(name) }, body: bytes });
  return { db, base, call, upload, close: async () => { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); db.close(); rmSync(directory, { recursive: true, force: true }); } };
}

async function createApprovalForm(f: Awaited<ReturnType<typeof fixture>>) {
  const created = await (await f.call('/', 'owner', 'POST', { title: '活动场地申请', template: 'approval' })).json();
  const input = {
    title: created.title, description: created.description, mode: 'approval', questions: created.questions, settings: created.settings,
    approvalNodes: [{ name: '负责人初审', approverId: 'approver1' }, { name: '老师复审', approverId: 'approver2' }], businessType: '', businessId: '',
  };
  const updated = await (await f.call(`/${created.id}`, 'owner', 'PUT', input)).json();
  await f.call(`/${created.id}/collaborators`, 'owner', 'POST', { userId: 'collab' });
  await f.call(`/${created.id}/publish`, 'owner', 'POST');
  return { created, updated, input };
}

function answers(form: any, suffix = ''): Record<string, unknown> {
  const [name, student, title, description, date, file] = form.questions;
  return { [name.id]: '张三', [student.id]: '2026001', [title.id]: `周末活动${suffix}`, [description.id]: '用于课程项目路演', [date.id]: '2026-12-01', [file.id]: [] };
}

test('complete form lifecycle preserves privacy, versions, management audit, targets and two-stage returned approval', async () => {
  const f = await fixture();
  try {
    const { created, updated, input } = await createApprovalForm(f);
    assert.equal((await f.call(`/${created.id}`, 'other')).status, 403);
    assert.equal((await f.call(`/${created.id}`, 'admin')).status, 403);
    assert.equal((await f.call(`/${created.id}`, 'owner', 'PUT', input)).status, 200);
    assert.equal((await f.call(`/${created.id}`, 'collab', 'PUT', input)).status, 403);
    const publicForm = await (await f.call(`/public/${created.shareToken}`, '')).json();
    const fileQuestion = publicForm.questions.find((q: any) => q.type === 'file');
    assert.equal((await f.upload(created.shareToken, fileQuestion.id, 'evil.svg', Buffer.from('<svg/>'))).status, 400);
    const uploadResponse = await f.upload(created.shareToken, fileQuestion.id, '材料.pdf');
    assert.equal(uploadResponse.status, 201, await uploadResponse.clone().text());
    const uploaded = await uploadResponse.json();
    const submissionAnswers = answers(publicForm);
    submissionAnswers[fileQuestion.id] = [uploaded];
    const submittedResponse = await f.call(`/public/${created.shareToken}/submissions`, 'applicant', 'POST', { answers: submissionAnswers, idempotencyKey: 'same-request' });
    assert.equal(submittedResponse.status, 201, await submittedResponse.clone().text());
    const submitted = await submittedResponse.json();
    assert.equal(submitted.approvalStatus, 'pending');
    const duplicate = await (await f.call(`/public/${created.shareToken}/submissions`, 'applicant', 'POST', { answers: submissionAnswers, idempotencyKey: 'same-request' })).json();
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.id, submitted.id);

    const list = await (await f.call(`/${created.id}/responses`, 'collab')).json();
    assert.equal(list.total, 1);
    assert.equal(JSON.stringify(list).includes('applicant'), false);
    assert.equal(JSON.stringify(list).includes(uploaded.uploadToken), false);
    assert.equal(list.items[0].answers[fileQuestion.id][0].name, '材料.pdf');
    assert.equal((await f.call(`/attachments/${uploaded.id}`, 'other')).status, 403);
    assert.equal((await f.call(`/attachments/${uploaded.id}`, 'collab')).status, 200);

    const fields = await (await f.call(`/${created.id}/fields`, 'collab', 'POST', { name: '去留', type: 'single', options: ['待定', '进入面试', '淘汰'], defaultValue: '待定' })).json();
    const field = fields[0];
    await f.call(`/${created.id}/responses/batch`, 'collab', 'POST', { responseIds: [submitted.id], fieldId: field.id, value: '进入面试' });
    const managed = await (await f.call(`/${created.id}/responses/${submitted.id}`, 'collab')).json();
    assert.equal(managed.management[field.id], '进入面试');
    assert.equal(managed.managementAudit[0].oldValue, '待定');
    assert.equal(managed.managementAudit[0].newValue, '进入面试');
    assert.equal(managed.answers[updated.questions[2].id], '周末活动');
    const exported = await f.call(`/${created.id}/export`, 'collab');
    assert.equal(exported.status, 200);
    assert.ok(new AdmZip(Buffer.from(await exported.arrayBuffer())).getEntry('xl/worksheets/sheet1.xml'));
    const insertedFields = await (await f.call(`/${created.id}/fields`, 'collab', 'POST', { name: '优先级', type: 'number', options: [], defaultValue: '', position: 0 })).json();
    assert.equal(insertedFields[0].name, '优先级');
    assert.equal(insertedFields[1].name, '去留');

    const restricted = { export: false, attachments: false, manageFields: false, questionIds: [publicForm.questions[0].id], managementFieldIds: [] };
    assert.equal((await f.call(`/${created.id}/collaborators/collab`, 'owner', 'PUT', { permissions: restricted })).status, 200);
    const limited = await (await f.call(`/${created.id}/responses`, 'collab')).json();
    assert.deepEqual(limited.fields, []);
    assert.deepEqual(limited.questions.map((q: any) => q.id), [publicForm.questions[0].id]);
    assert.deepEqual(Object.keys(limited.items[0].answers), [publicForm.questions[0].id]);
    const limitedDetail = await (await f.call(`/${created.id}/responses/${submitted.id}`, 'collab')).json();
    assert.deepEqual(limitedDetail.questions.map((q: any) => q.id), [publicForm.questions[0].id]);
    assert.deepEqual(limitedDetail.attachments, []);
    assert.deepEqual(limitedDetail.management, {});
    assert.equal((await f.call(`/${created.id}/export`, 'collab')).status, 403);
    assert.equal((await f.call(`/${created.id}/targets/export`, 'collab')).status, 403);
    assert.equal((await f.call(`/attachments/${uploaded.id}`, 'collab')).status, 403);
    assert.equal((await f.call(`/${created.id}/fields`, 'collab', 'POST', { name: '越权字段', type: 'text', options: [], defaultValue: '' })).status, 403);
    const limitedStats = await (await f.call(`/${created.id}/statistics`, 'collab')).json();
    assert.deepEqual(limitedStats.questions.map((q: any) => q.questionId), [publicForm.questions[0].id]);
    assert.deepEqual(limitedStats.management, []);
    await f.call(`/${created.id}/collaborators/collab`, 'owner', 'PUT', { permissions: { export: true, attachments: true, manageFields: true, questionIds: null, managementFieldIds: null } });

    const targetBook = createXlsx('名单', [['2026 年申请入党入团情况'], ['序号', '姓名', '学号'], ['1', '张三', '2026001'], ['2', '李四', '2026002'], ['3', '王五', '2026003'], ['4']]);
    const imported = await f.call(`/${created.id}/targets/import`, 'owner', 'POST', targetBook);
    assert.equal(imported.status, 400);
    const targetImport = await fetch(`${f.base}/${created.id}/targets/import`, { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent('名单.xlsx') }, body: new Uint8Array(targetBook) });
    assert.equal(targetImport.status, 200);
    let targetData = await targetImport.json();
    assert.deepEqual(targetData.summary, { total: 3, filled: 1, unfilled: 2, completionRate: 33.3, pendingReview: 0 });
    assert.deepEqual(targetData.items.map((item: any) => [item.name, item.studentId]), [['张三', '2026001'], ['李四', '2026002'], ['王五', '2026003']]);
    const secondAnswers = answers(publicForm, '二');
    secondAnswers[publicForm.questions[0].id] = '李四';
    secondAnswers[publicForm.questions[1].id] = '2026002';
    await f.call(`/public/${created.shareToken}/submissions`, '', 'POST', { answers: secondAnswers, idempotencyKey: 'second' });
    const wrongAnswers = answers(publicForm, '错误学号');
    wrongAnswers[publicForm.questions[1].id] = 'not-in-list';
    await f.call(`/public/${created.shareToken}/submissions`, '', 'POST', { answers: wrongAnswers, idempotencyKey: 'wrong' });
    targetData = await (await f.call(`/${created.id}/targets`, 'collab')).json();
    assert.equal(targetData.summary.filled, 2);
    assert.equal(targetData.summary.unfilled, 1);
    assert.equal(targetData.summary.pendingReview, 1);
    assert.equal((await f.call(`/${created.id}/targets/export`, 'collab')).status, 200);

    assert.equal((await f.call(`/approvals/${submitted.id}`, 'approver2')).status, 403);
    const todo1 = await (await f.call('/approvals?box=todo', 'approver1')).json();
    assert.ok(todo1.some((item: any) => item.id === submitted.id));
    const approved1 = await f.call(`/approvals/${submitted.id}`, 'approver1', 'POST', { action: 'approve', comment: '初审通过' });
    assert.equal(approved1.status, 200);
    const approverView = await approved1.json();
    assert.equal(approverView.management, undefined);
    const returned = await f.call(`/approvals/${submitted.id}`, 'approver2', 'POST', { action: 'return', comment: '请补充路演说明' });
    assert.equal(returned.status, 200);
    await f.call(`/${created.id}`, 'owner', 'PUT', { ...input, questions: updated.questions.filter((q: any) => q.type !== 'file') });
    await f.call(`/${created.id}/publish`, 'owner', 'POST');
    const receipt = await (await f.call(`/receipt/${submitted.id}?token=${submitted.receiptToken}`, '')).json();
    assert.equal(receipt.canEdit, true);
    assert.equal(receipt.answers[fileQuestion.id][0].name, '材料.pdf');
    const extraUploadResponse = await fetch(`${f.base}/public/${created.shareToken}/uploads?questionId=${fileQuestion.id}&responseId=${submitted.id}&receiptToken=${submitted.receiptToken}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent('补充材料.pdf') }, body: new Uint8Array(PDF) });
    assert.equal(extraUploadResponse.status, 201, await extraUploadResponse.clone().text());
    const extraUpload = await extraUploadResponse.json();
    const revisedAnswers = { ...receipt.answers, [publicForm.questions[3].id]: '用于课程项目路演，补充五十人规模与设备需求', [fileQuestion.id]: [...receipt.answers[fileQuestion.id], extraUpload] };
    const revised = await f.call(`/receipt/${submitted.id}?token=${submitted.receiptToken}`, '', 'PUT', { answers: revisedAnswers });
    assert.equal(revised.status, 200);
    assert.equal((await revised.json()).approvalStatus, 'pending');
    const final = await f.call(`/approvals/${submitted.id}`, 'approver2', 'POST', { action: 'approve', comment: '复审通过' });
    assert.equal(final.status, 200);
    const completed = await (await f.call(`/receipt/${submitted.id}?token=${submitted.receiptToken}`, '')).json();
    assert.equal(completed.approvalStatus, 'approved');
    assert.deepEqual(completed.approvalLogs.map((log: any) => log.action), ['submit', 'approve', 'return', 'resubmit', 'approve']);
    assert.equal(completed.management, undefined);

    const applications = await (await f.call('/applications', 'applicant')).json();
    assert.ok(applications.some((item: any) => item.id === submitted.id));
    const recovered = await (await f.call(`/applications/${submitted.id}/receipt`, 'applicant')).json();
    assert.ok(recovered.receiptToken);
    const queried = await (await f.call('/receipt/query', '', 'POST', { responseId: submitted.id, queryCode: submitted.queryCode })).json();
    assert.ok(queried.receiptToken);
    assert.equal((await f.call(`/receipt/${submitted.id}?token=${submitted.receiptToken}`, '')).status, 404);

    await f.call(`/${created.id}`, 'owner', 'PUT', { ...input, questions: [{ ...updated.questions[0], title: '真实姓名' }, ...updated.questions.slice(1)] });
    await f.call(`/${created.id}/publish`, 'owner', 'POST');
    const historical = await (await f.call(`/${created.id}/responses/${submitted.id}`, 'owner')).json();
    assert.equal(historical.questions[0].title, '姓名');
    await f.call(`/${created.id}`, 'owner', 'PUT', { ...input, questions: [{ ...updated.questions[0], title: '未发布草稿标题' }, ...updated.questions.slice(1)], settings: { ...input.settings, successMessage: '未发布提示' } });
    const publishedView = await (await f.call(`/public/${created.shareToken}`, '')).json();
    assert.equal(publishedView.questions[0].title, '真实姓名');
    assert.notEqual(publishedView.settings.successMessage, '未发布提示');
    const versionedList = await (await f.call(`/${created.id}/responses`, 'owner')).json();
    assert.equal(versionedList.questions[0].title, '真实姓名');
    assert.equal(versionedList.items.find((item: any) => item.id === submitted.id).answers[updated.questions[0].id], '张三');
    const versionedExport = await f.call(`/${created.id}/export`, 'owner');
    const sheet = new AdmZip(Buffer.from(await versionedExport.arrayBuffer())).readAsText('xl/worksheets/sheet1.xml');
    assert.match(sheet, /真实姓名/);
    assert.match(sheet, /张三/);
    assert.doesNotMatch(sheet, /未发布草稿标题/);
    const copy = await (await f.call(`/${created.id}/duplicate`, 'owner', 'POST')).json();
    assert.equal(copy.responseCount, 0);
    assert.notEqual(copy.shareToken, created.shareToken);
  } finally { await f.close(); }
});

test('validation, idempotent malformed submissions and state gates do not persist invalid data', async () => {
  const f = await fixture();
  try {
    const created = await (await f.call('/', 'owner', 'POST', { title: '调查', template: 'survey' })).json();
    const input = { title: created.title, description: '', mode: 'collect', questions: created.questions, settings: created.settings, approvalNodes: [], businessType: '', businessId: '' };
    await f.call(`/${created.id}`, 'owner', 'PUT', input);
    await f.call(`/${created.id}/publish`, 'owner', 'POST');
    const publicForm = await (await f.call(`/public/${created.shareToken}`, '')).json();
    const bad = await f.call(`/public/${created.shareToken}/submissions`, '', 'POST', { answers: {}, idempotencyKey: 'bad' });
    assert.equal(bad.status, 400);
    assert.equal((await f.call(`/${created.id}/responses`, 'owner')).status, 200);
    const validAnswers: Record<string, unknown> = {};
    for (const q of publicForm.questions) {
      if (!q.required) continue;
      validAnswers[q.id] = q.type === 'single' ? q.options[0] : q.type === 'rating' ? 5 : '';
    }
    await f.call(`/${created.id}`, 'owner', 'PUT', { ...input, settings: { ...input.settings, successMessage: '未发布提示' } });
    const anonymousSubmissionResponse = await f.call(`/public/${created.shareToken}/submissions`, 'applicant', 'POST', { answers: validAnswers, idempotencyKey: 'valid' });
    assert.equal(anonymousSubmissionResponse.status, 201);
    const anonymousSubmission = await anonymousSubmissionResponse.json();
    assert.notEqual(anonymousSubmission.successMessage, '未发布提示');
    assert.equal((f.db.prepare('SELECT submitter_id FROM form_responses WHERE id=?').get(anonymousSubmission.id) as { submitter_id: string | null }).submitter_id, null);
    await f.call(`/${created.id}/status`, 'owner', 'POST', { status: 'paused' });
    assert.equal((await f.call(`/public/${created.shareToken}/submissions`, '', 'POST', { answers: validAnswers, idempotencyKey: 'paused' })).status, 409);
    await f.call(`/${created.id}/status`, 'owner', 'POST', { status: 'collecting' });
    assert.equal((await f.call(`/public/${created.shareToken}/submissions`, '', 'POST', { answers: validAnswers, idempotencyKey: 'resumed' })).status, 201);
    await f.call(`/${created.id}/archive`, 'other', 'POST');
    assert.equal((await f.call(`/${created.id}`, 'owner')).status, 200);
    await f.call(`/${created.id}/archive`, 'owner', 'POST');
    assert.equal((await f.call(`/${created.id}`, 'owner')).status, 404);
  } finally { await f.close(); }
});
