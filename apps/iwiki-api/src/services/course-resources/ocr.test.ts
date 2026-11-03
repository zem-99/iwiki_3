import {enrollFixtureUsers, grantFixtureTeacher} from './native-test-support.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import AdmZip from 'adm-zip';
import type { RegisterInput } from './contracts.js';
import { needsOcrFor } from './ocr-tasks.js';

const root = mkdtempSync(join(tmpdir(), 'iwiki-course-ocr-test-'));
process.env.IWIKI_DATA_DIR = join(root, 'data');
process.env.IWIKI_UPLOAD_DIR = join(root, 'public');
const courseUploadDir = join(root, 'data', 'course-uploads');
process.env.IWIKI_COURSE_UPLOAD_DIR = courseUploadDir;
process.env.IWIKI_ENV_FILE = join(root, 'empty.env');
writeFileSync(process.env.IWIKI_ENV_FILE, '');
const { db, initSchema } = await import('../../db/init.js');
initSchema();
const { authMiddleware } = await import('../../middleware/auth.js');
const { getUploadDir } = await import('../upload-store.js');
const { CourseHostAdapter } = await import('./host-adapter.js');
const { renderCourseIndex } = await import('./projection.js');
const { createCourseSyncService } = await import('./sync.js');
const { createCourseRegistrationService } = await import('./registration.js');
const { createCourseQueryService } = await import('./query.js');
const { createCourseMaintenanceService } = await import('./maintenance.js');
const { createCourseResourcesRouter } = await import('../../routes/course-resources.js');
const module = await import('./attachment-platform.js');
const { createMineruOcrProvider } = await import('./ocr-provider.js');
const { createCourseOcrService } = await import('./ocr-tasks.js');
const host = new CourseHostAdapter(renderCourseIndex);
const sync = createCourseSyncService({ db, host });
const query = createCourseQueryService({ db, host });
let sequence = 0;
let now = Date.now();
for (const id of ['author', 'other', 'admin']) db.prepare('INSERT INTO users(id,name,oauth_id) VALUES (?,?,?)').run(id, id, id);
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
pinTestSessionsForAllUsers();
db.prepare("INSERT INTO platform_admins(oauth_id,added_at) VALUES ('admin','2026-10-05')").run();
db.prepare("INSERT INTO teams(id,name) VALUES ('private-team','Course OCR tests')").run();
for (const [id, parent] of [['private-root', null], ['private-grade', 'private-root']]) {
  db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,?,?,?,?,?,?)').run(id, 'private-team', id, 'public', '2026-10-05', 'admin', parent);
}
db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids) VALUES ('private-lib','private-root','{"大一":"private-grade"}',1,'verified','["admin"]')`).run();

const SAMPLE_TEXT = '离散数学集合论与图论的基本概念和定理证明。'.repeat(30);

/**
 * 桩 MinerU：实现 V1 Tasks 契约（创建、上传、轮询、结果 ZIP）。
 * 模拟测试只证明接口与链路逻辑，不证明真实识别率；识别质量须用授权的真实课程样本另行评估。
 */
type StubConfig = { pendingPolls?: number; hangPoll?: boolean; failFile?: boolean; createStatus?: number; externalUpload?: boolean; resultText?: string };
async function startStubMineru() {
  const config: StubConfig = {};
  const requests: string[] = [];
  const uploads: Buffer[] = [];
  let polls = 0;
  let port = 0;
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  const waitingFile = (external: boolean) => ({
    task_id: 'stub-task-1', status: 'waiting-file', output_formats: ['default'],
    files: [{ file_id: 'stub-file-1', file_name: 'f', bytes: 1, status: 'waiting-file',
      upload: { url: external ? 'http://127.0.0.1:9/external-upload' : `http://127.0.0.1:${port}/v1/uploads/stub-file-1`, headers: {}, expires_at: Date.now() + 60000 } }],
  });
  app.post('/v1/tasks', (req, res) => {
    requests.push('POST /v1/tasks');
    if (config.createStatus) return res.status(config.createStatus).json({ error: { code: 'request_failed', message: 'stub rejection' } });
    res.json(waitingFile(Boolean(config.externalUpload)));
  });
  app.put('/v1/uploads/stub-file-1', (req, res) => {
    requests.push('PUT /v1/uploads');
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => { uploads.push(Buffer.concat(chunks)); res.sendStatus(200); });
    req.on('error', () => res.sendStatus(400));
  });
  app.get('/v1/tasks/stub-task-1', (_req, res) => {
    requests.push('GET /v1/tasks');
    if (config.hangPoll) return; // 永不响应：触发客户端请求超时
    if (config.externalUpload) return res.json(waitingFile(true));
    polls++;
    if (config.failFile) return res.json({ task_id: 'stub-task-1', status: 'completed', output_formats: ['default'], files: [{ file_id: 'stub-file-1', file_name: 'f', bytes: 1, status: 'failed' }] });
    if (polls <= (config.pendingPolls ?? 0)) return res.json({ task_id: 'stub-task-1', status: 'running', output_formats: ['default'], files: [{ file_id: 'stub-file-1', file_name: 'f', bytes: 1, status: 'running' }] });
    res.json({ task_id: 'stub-task-1', status: 'completed', output_formats: ['default'],
      files: [{ file_id: 'stub-file-1', file_name: 'f', bytes: 1, status: 'completed', result_url: `http://127.0.0.1:${port}/v1/results/stub-file-1` }] });
  });
  app.get('/v1/results/stub-file-1', (_req, res) => {
    requests.push('GET /v1/results');
    const zip = new AdmZip();
    zip.addFile('output/doc.md', Buffer.from(config.resultText ?? SAMPLE_TEXT));
    res.setHeader('Content-Type', 'application/zip');
    res.send(zip.toBuffer());
  });
  const listener = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => listener.once('listening', resolve));
  port = (listener.address() as AddressInfo).port;
  return {
    port, config, requests, uploads,
    set(next: StubConfig) { Object.assign(config, next); },
    close: async () => { listener.closeAllConnections?.(); await new Promise<void>(r => listener.close(() => r())); },
  };
}

async function buildFixture(options?: { providerEnabled?: boolean; requestTimeoutMs?: number; taskTimeoutMs?: number; pollIntervalMs?: number }) {
  enrollFixtureUsers(db); grantFixtureTeacher(db, 'author', 'private-lib'); grantFixtureTeacher(db, 'other', 'private-lib');
  now += 61000;
  const stub = await startStubMineru();
  const provider = options?.providerEnabled === false ? null : createMineruOcrProvider({
    baseUrl: `http://127.0.0.1:${stub.port}`,
    apiKey: 'stub-key', ocrMode: 'auto',
    pollIntervalMs: options?.pollIntervalMs ?? 10, requestTimeoutMs: options?.requestTimeoutMs ?? 1000,
    taskTimeoutMs: options?.taskTimeoutMs ?? 15000, modelVersion: 'stub-1',
  });
  const ocr = createCourseOcrService({ db, provider, privateRoot: courseUploadDir, clock: () => now, backfillDelayMs: 5 });
  const attachments = await module.createCourseAttachmentPlatform({ db, host, publicUploadRoot: getUploadDir(), privateRoot: courseUploadDir, ocr, clock: () => now });
  const registration = createCourseRegistrationService({ db, host, platform: attachments.platform, sync, clock: () => new Date(now) });
  const maintenance = createCourseMaintenanceService({ db, host, platform: attachments.platform, sync, platformReady: true });
  const course = await registration.createRegisteredCourse({ userId: 'author' }, 'private-lib', { grade: '大一', name: 'OCR course ' + ++sequence });
  const app = express();
  app.use('/api/course-resources', createCourseResourcesRouter({ host, sync, registration, query, maintenance, authMiddleware,
    uploadHandler: attachments.uploadHandler,
    ocrStatus: attachments.platform.ocrStatus?.bind(attachments.platform),
    ocrAdmin: { backfillStart: () => ocr.backfill.start(), backfillPause: () => ocr.backfill.pause(), backfillStatus: () => ocr.backfill.status() } }));
  app.use((_req, res) => res.sendStatus(404));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, actor = 'author', method = 'GET', body?: unknown) => fetch(base + '/api/course-resources' + path, { method, headers: { ...(actor ? { Authorization: 'Bearer ' + actor } : {}), 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const upload = (bytes: Buffer | string, actor = 'author', courseId: string = course.id, name = '资料.png', mime = 'image/png') => fetch(base + '/api/course-resources/courses/' + encodeURIComponent(courseId) + '/uploads', { method: 'POST', headers: { ...(actor ? { Authorization: 'Bearer ' + actor } : {}), 'Content-Type': mime, 'X-Filename': encodeURIComponent(name) }, body: typeof bytes === 'string' ? bytes : new Uint8Array(bytes).buffer });
  const register = async (receipt: { filename: string; name: string; type: string }, actor = 'author', courseId: string = course.id, extra: Partial<RegisterInput> = {}) => call('/resources', actor, 'POST', { courseId, teacherId: null, year: 2026, semester: '秋', kind: '其他', title: '资料 ' + ++sequence, sequence: null, note: '', upload: { filename: receipt.filename, originalName: receipt.name, mime: receipt.type }, idempotencyKey: 'ocr-' + sequence, overrideDuplicate: false, duplicateNote: '', ...extra });
  const waitForOcr = async (filename: string, expect: string, timeoutMs = 10000, courseId: string = course.id, actor = 'author') => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const response = await call(`/courses/${encodeURIComponent(courseId)}/uploads/${encodeURIComponent(filename)}/ocr`, actor);
      const payload = await response.json() as { status?: string };
      if (response.status === 200 && payload.status === expect) return payload;
      if (Date.now() > deadline) throw new Error(`OCR 状态等待超时：期望 ${expect}，实际 ${JSON.stringify(payload)}`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  return { stub, ocr, attachments, registration, course, base, call, upload, register, waitForOcr,
    close: async () => { ocr.stop(); await stub.close(); server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); } };
}

const PNG_BYTES = Buffer.from('89504e470d0a1a0a' + '0'.repeat(120), 'hex');
after(() => { sync.stop(); db.close(); rmSync(root, { recursive: true, force: true }); });

test('PDF 正文提取失败仍需复核，不能静默当作非扫描件', async () => {
 const f=await buildFixture({providerEnabled:false});
 try{const receipt=await (await f.upload(Buffer.from('%PDF unreadable'),'author',f.course.id,'无法提取.pdf','application/pdf')).json() as any;
 assert.equal((await f.waitForOcr(receipt.filename,'unavailable')).status,'unavailable');assert.equal((await f.register(receipt)).status,409);
 }finally{await f.close();}
});

test('已登记候选的 OCR 未覆盖时，新文本上传仍必须知情复核且状态查询一致',async()=>{
 const f=await buildFixture({providerEnabled:false});
 try{const old=await (await f.upload(PNG_BYTES,'author',f.course.id,'旧扫描件.png')).json() as any;
 assert.equal((await f.register(old,'author',f.course.id,{overrideDuplicate:true,duplicateNote:'旧扫描件知情继续'})).status,201);
 const next=await (await f.upload(Buffer.from(SAMPLE_TEXT),'author',f.course.id,'新讲义.txt','text/plain')).json() as any;
 assert.equal((await f.register(next)).status,409);assert.equal((await f.waitForOcr(next.filename,'unavailable')).status,'unavailable');
 }finally{await f.close();}
});

test('平台管理员切为普通成员或助教后不能操作全库 OCR 回填',async()=>{
 const f=await buildFixture();const {initHeritageSchema}=await import('../heritage/schema.js');initHeritageSchema(db);
 db.prepare("INSERT OR IGNORE INTO heritage_test_accounts(userId,note,createdAt) VALUES ('admin','fixture',?)").run(new Date().toISOString());
 try{for(const target of ['member','assistant']){
 db.prepare("INSERT OR REPLACE INTO course_test_roles(user_id,library_id,target,course_id) VALUES ('admin','private-lib',?,?)").run(target,f.course.id);
 for(const [path,method]of [['/ocr/backfill','GET'],['/ocr/backfill/start','POST'],['/ocr/backfill/pause','POST']])assert.equal((await f.call(path,'admin',method,method==='POST'?{}:undefined)).status,404);
 }}finally{db.prepare("DELETE FROM course_test_roles WHERE user_id='admin'").run();db.prepare("DELETE FROM heritage_test_accounts WHERE userId='admin'").run();await f.close();}
});

test('needsOcrFor：图片直接 OCR，SVG 与文本不需要；PDF 按页判定扫描页', () => {
  assert.equal(needsOcrFor('a.png', 'image/png', null), true);
  assert.equal(needsOcrFor('a.jpg', 'image/jpeg', null), true);
  assert.equal(needsOcrFor('a.svg', 'image/svg+xml', null), false);
  assert.equal(needsOcrFor('a.pdf', 'application/pdf', [30, 2]), true);
  assert.equal(needsOcrFor('a.pdf', 'application/pdf', [30, 45]), false);
  assert.equal(needsOcrFor('a.pdf', 'application/pdf', null), true);
  assert.equal(needsOcrFor('a.txt', 'text/plain', null), false);
});

test('图片上传触发 OCR：未完成登记被拦，完成后放行', async () => {
  const f = await buildFixture();
  try {
    f.stub.set({ pendingPolls: Number.MAX_SAFE_INTEGER });
    const receipt = await (await f.upload(PNG_BYTES, 'author', f.course.id, '课件截图.png')).json() as { filename: string; name: string; type: string };
    const first = await f.register(receipt);
    assert.equal(first.status, 409);
    assert.equal(((await first.json()) as { error: { code: string } }).error.code, 'OCR_REVIEW_REQUIRED');
    f.stub.set({ pendingPolls: 0 });
    assert.equal((await f.waitForOcr(receipt.filename, 'ok')).status, 'ok');
    assert.equal((await f.register(receipt)).status, 201);
  } finally { await f.close(); }
});

test('相似 OCR 内容触发重复确认；相同字节上传复用缓存不再推理', async () => {
  const f = await buildFixture();
  try {
    f.stub.set({ pendingPolls: 0, resultText: '数据结构线性表栈与队列的核心定义与复杂度分析。'.repeat(30) });
    const a = Buffer.from('PNGDATA-A' + 'x'.repeat(100));
    const receiptA = await (await f.upload(a, 'author', f.course.id, '扫描件A.png')).json() as { filename: string; name: string; type: string };
    await f.waitForOcr(receiptA.filename, 'ok');
    assert.equal((await f.register(receiptA)).status, 201);
    const b = Buffer.from('PNGDATA-B' + 'x'.repeat(100));
    const receiptB = await (await f.upload(b, 'author', f.course.id, '扫描件B.png')).json() as { filename: string; name: string; type: string };
    await f.waitForOcr(receiptB.filename, 'ok');
    const duplicate = await f.register(receiptB);
    assert.equal(duplicate.status, 409);
    assert.equal(((await duplicate.json()) as { error: { code: string } }).error.code, 'DUPLICATE_REVIEW_REQUIRED');
    const tasksBefore = f.stub.requests.filter(request => request === 'POST /v1/tasks').length;
    const receiptC = await (await f.upload(a, 'author', f.course.id, '扫描件C.png')).json() as { filename: string; name: string; type: string };
    await f.waitForOcr(receiptC.filename, 'ok');
    assert.equal(f.stub.requests.filter(request => request === 'POST /v1/tasks').length, tasksBefore);
    assert.equal((await f.register(receiptC)).status, 201);
  } finally { await f.close(); }
});

test('混合 PDF 按页判定扫描页并触发 OCR 覆盖', async () => {
  const f = await buildFixture();
  try {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const pdf = await PDFDocument.create(); const font = await pdf.embedFont(StandardFonts.Helvetica);
    pdf.addPage().drawText('Relational database systems and SQL fundamentals. '.repeat(6), { font, size: 10 });
    pdf.addPage(); // 无文本层 → 扫描页
    f.stub.set({ pendingPolls: Number.MAX_SAFE_INTEGER, resultText: SAMPLE_TEXT });
    const receipt = await (await f.upload(Buffer.from(await pdf.save()), 'author', f.course.id, '讲义.pdf', 'application/pdf')).json() as { filename: string; name: string; type: string };
    const row = db.prepare('SELECT needs_ocr,content_signature FROM course_uploads WHERE filename=?').get(receipt.filename) as { needs_ocr: number; content_signature: string | null };
    assert.equal(row.needs_ocr, 1);
    assert.ok(row.content_signature);
    assert.equal((await f.register(receipt)).status, 409);
    f.stub.set({ pendingPolls: 0 });
    assert.equal((await f.waitForOcr(receipt.filename, 'ok')).status, 'ok');
    assert.equal((await f.register(receipt)).status, 201);
  } finally { await f.close(); }
});

test('OCR 服务挂起时明确进入失败态；知情后可继续登记', async () => {
  const f = await buildFixture({ requestTimeoutMs: 150, taskTimeoutMs: 5000 });
  try {
    f.stub.set({ hangPoll: true });
    const receipt = await (await f.upload(Buffer.concat([PNG_BYTES, Buffer.from('hang-poll')]), 'author', f.course.id, '模糊图.png')).json() as { filename: string; name: string; type: string };
    assert.equal((await f.register(receipt)).status, 409);
    assert.equal((await f.waitForOcr(receipt.filename, 'failed')).status, 'failed');
    const retry = await f.register(receipt);
    assert.equal(retry.status, 409);
    assert.equal(((await retry.json()) as { error: { code: string } }).error.code, 'OCR_REVIEW_REQUIRED');
    const informed = await f.register(receipt, 'author', f.course.id, { overrideDuplicate: true, duplicateNote: '知情：OCR 失败仍需上传' });
    assert.equal(informed.status, 201);
  } finally { await f.close(); }
});

test('OCR 服务拒绝创建任务时进入失败态', async () => {
  const f = await buildFixture({ requestTimeoutMs: 300, taskTimeoutMs: 5000 });
  try {
    f.stub.set({ createStatus: 503 });
    const receipt = await (await f.upload(Buffer.concat([PNG_BYTES, Buffer.from('create-503')]), 'author', f.course.id, '拒绝图.png')).json() as { filename: string; name: string; type: string };
    assert.equal((await f.waitForOcr(receipt.filename, 'failed')).status, 'failed');
  } finally { await f.close(); }
});

test('OCR 未配置时状态为 unavailable，知情后可继续', async () => {
  const f = await buildFixture({ providerEnabled: false });
  try {
    const receipt = await (await f.upload(PNG_BYTES, 'author', f.course.id, '无服务图.png')).json() as { filename: string; name: string; type: string };
    assert.equal((await f.waitForOcr(receipt.filename, 'unavailable')).status, 'unavailable');
    const blocked = await f.register(receipt);
    assert.equal(blocked.status, 409);
    assert.equal(((await blocked.json()) as { error: { code: string } }).error.code, 'OCR_REVIEW_REQUIRED');
    const informed = await f.register(receipt, 'author', f.course.id, { overrideDuplicate: true, duplicateNote: '知情：OCR 未配置仍需上传' });
    assert.equal(informed.status, 201);
  } finally { await f.close(); }
});

test('低质量 OCR 短文本不能宣称已评估，必须知情确认', async () => {
  const f = await buildFixture();
  try {
    f.stub.set({ resultText: '模糊' });
    const receipt = await (await f.upload(Buffer.concat([PNG_BYTES, Buffer.from('low-quality')]), 'author', f.course.id, '低质量图.png')).json() as { filename: string; name: string; type: string };
    assert.equal((await f.waitForOcr(receipt.filename, 'failed')).status, 'failed');
    const row = db.prepare(`SELECT ocr_signature FROM course_ocr_cache WHERE sha256=(SELECT sha256 FROM course_uploads WHERE filename=?)`).get(receipt.filename) as { ocr_signature: string | null };
    assert.equal(row.ocr_signature, null);
    assert.equal((await f.register(receipt)).status, 409);
    assert.equal((await f.register(receipt, 'author', f.course.id, { overrideDuplicate: true, duplicateNote: '识别文字不足，知情继续' })).status, 201);
  } finally { await f.close(); }
});

test('OCR 缓存跨课程复用提取结果，但不共享可见命中名单', async () => {
  const f = await buildFixture();
  try {
    f.stub.set({ resultText: '操作系统进程调度与内存管理的教学要点。'.repeat(30) });
    const bytes = Buffer.from('PNG-OS-' + 'y'.repeat(80));
    const receiptA = await (await f.upload(bytes, 'author', f.course.id, '操作系统.png')).json() as { filename: string; name: string; type: string };
    await f.waitForOcr(receiptA.filename, 'ok');
    assert.equal((await f.register(receiptA)).status, 201);
    const courseB = await f.registration.createRegisteredCourse({ userId: 'other' }, 'private-lib', { grade: '大一', name: 'OCR course B ' + ++sequence });
    const tasksBefore = f.stub.requests.filter(request => request === 'POST /v1/tasks').length;
    const receiptB = await (await f.upload(bytes, 'other', courseB.id, '操作系统.png')).json() as { filename: string; name: string; type: string };
    assert.equal((await f.waitForOcr(receiptB.filename, 'ok', 10000, courseB.id, 'other')).status, 'ok');
    assert.equal(f.stub.requests.filter(request => request === 'POST /v1/tasks').length, tasksBefore);
    assert.equal((await f.register(receiptB, 'other', courseB.id)).status, 201);
  } finally { await f.close(); }
});

test('上传链接超出允许来源时拒绝发送课程文件', async () => {
  const stub = await startStubMineru();
  try {
    stub.set({ externalUpload: true });
    const provider = createMineruOcrProvider({ baseUrl: `http://127.0.0.1:${stub.port}`, apiKey: 'k' });
    await assert.rejects(provider.submit({ name: 'x.png', bytes: Buffer.from('a'.repeat(200)), sha256: 'ab'.repeat(32) }), /允许的服务来源/);
    assert.equal(stub.uploads.length, 0);
  } finally { await stub.close(); }
});

test('历史资料回填：判定 OCR 需求并补建指纹，仅管理员可操作', async () => {
  const f = await buildFixture();
  try {
    const bytes = Buffer.from('历史高等数学教学资料，包含极限与导数的定义和典型例题讲解。'.repeat(20));
    const receipt = await (await f.upload(bytes, 'author', f.course.id, '历史讲义.txt', 'text/plain')).json() as { filename: string; name: string; type: string };
    assert.equal((await f.register(receipt)).status, 201);
    db.prepare('UPDATE course_uploads SET needs_ocr=NULL,content_signature=NULL WHERE filename=?').run(receipt.filename);
    const denied = await f.call('/ocr/backfill/start', 'author', 'POST', {});
    assert.equal(denied.status, 404); // FORBIDDEN 以 404 返回，避免暴露管理入口存在性
    const deniedBody = (await denied.json()) as { error: { code: string } };
    assert.equal(deniedBody.error.code, 'FORBIDDEN');
    assert.equal((await f.call('/ocr/backfill/start', 'admin', 'POST', {})).status, 200);
    const deadline = Date.now() + 8000;
    let status = { processed: 0, running: true };
    for (;;) {
      status = await (await f.call('/ocr/backfill', 'admin')).json() as { processed: number; running: boolean };
      if (status.processed >= 1 || Date.now() > deadline) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(status.processed >= 1);
    assert.equal((await (await f.call('/ocr/backfill/pause', 'admin', 'POST', {})).json()).running, false);
    const row = db.prepare('SELECT needs_ocr,content_signature FROM course_uploads WHERE filename=?').get(receipt.filename) as { needs_ocr: number; content_signature: string | null };
    assert.equal(row.needs_ocr, 0);
    assert.ok(row.content_signature);
  } finally { await f.close(); }
});

test('回填暂停后立即恢复不会让旧循环重复处理或停止新循环',async()=>{
 const f=await buildFixture();
 try{const receipt=await(await f.upload(Buffer.from(SAMPLE_TEXT),'author',f.course.id,'回填并发.txt','text/plain')).json() as any;assert.equal((await f.register(receipt)).status,201);
 db.prepare('UPDATE course_uploads SET needs_ocr=NULL,content_signature=NULL WHERE filename=?').run(receipt.filename);
 f.ocr.backfill.start(5);f.ocr.backfill.pause();f.ocr.backfill.start(5);
 const deadline=Date.now()+2000;while(f.ocr.backfill.status().running&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
 assert.equal(f.ocr.backfill.status().remaining,0);assert.equal(f.ocr.backfill.status().processed,1);
 }finally{await f.close();}
});
