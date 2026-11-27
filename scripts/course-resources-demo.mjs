/**
 * Isolated local acceptance fixture. Uses production index.ts and real HTTP uploads.
 * Run with the repository's Node 18 and installed dependencies:
 *   node --import tsx scripts/course-resources-demo.mjs --web
 *   node --import tsx scripts/course-resources-demo.mjs --check
 * Optional: --api-port=3101 --web-port=5179. Never loads a real .env or database.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, createWriteStream, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import AdmZip from 'adm-zip';
import { PDFDocument, rgb } from 'pdf-lib';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');
const withWeb = args.has('--web') && !checkOnly;
// macOS commonly exposes /var as an alias of /private/var. Keep the product's
// strict private-root check and give the isolated fixture canonical paths.
const canonicalTempRoot = realpathSync(tmpdir());
const temp = mkdtempSync(join(canonicalTempRoot, 'iwiki-course-demo-'));
const filesDir = join(temp, 'browser-files');
mkdirSync(filesDir);
const envFile = join(temp, 'empty.env');
writeFileSync(envFile, '');
const value = name => [...args].find(arg => arg.startsWith(name + '='))?.slice(name.length + 1);
async function port(name, fallback = 0) {
  const requested = Number(value(name) ?? fallback);
  if (!Number.isSafeInteger(requested) || requested < 0 || requested > 65535) throw new Error('Invalid port: ' + name);
  const socket = createServer();
  const assigned = await new Promise((done, reject) => {
    socket.once('error', reject);
    socket.listen(requested, '127.0.0.1', () => done(socket.address().port));
  });
  await new Promise(done => socket.close(done));
  return assigned;
}
const apiPort = await port('--api-port');
const webPort = withWeb ? await port('--web-port', 5179) : null;
const apiBase = `http://127.0.0.1:${apiPort}/api`;
const webBase = webPort ? `http://127.0.0.1:${webPort}` : null;
// Do not forward OAuth, image-bed, AI, mail or other credentials into the test process.
const environment = {};
for (const key of ['PATH', 'HOME', 'USER', 'USERNAME', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'SYSTEMROOT', 'COMSPEC', 'WINDIR', 'LANG', 'LC_ALL']) {
  if (process.env[key] !== undefined) environment[key] = process.env[key];
}
Object.assign(environment, {
  TMPDIR: canonicalTempRoot, TMP: canonicalTempRoot, TEMP: canonicalTempRoot,
  NODE_ENV: 'test', PORT: String(apiPort), IWIKI_ENV_FILE: envFile,
  IWIKI_DATA_DIR: join(temp, 'data'), IWIKI_UPLOAD_DIR: join(temp, 'public-uploads'),
  IWIKI_COURSE_UPLOAD_DIR: join(temp, 'data', 'course-uploads'), STATIC_DIR: join(temp, 'no-web'),
  PLATFORM_ADMIN_OAUTH_IDS: 'course-demo-admin', IMAGE_UPLOAD_PROVIDER: 'local', FORCE_RESEED: '0',
  VITE_API_BASE: '/api', VITE_DEV_API_PROXY: `http://127.0.0.1:${apiPort}`,
  VITE_DEV_PORT: String(webPort ?? 5179), BROWSER: 'none',
});
Object.assign(process.env, environment);
const { db, initSchema } = await import('../apps/iwiki-api/src/db/init.ts');
initSchema();
const {initHeritageSchema}=await import('../apps/iwiki-api/src/services/heritage/schema.ts');initHeritageSchema(db);
for (const [id, name] of [['course-demo-author', '课程演示贡献者（隔离数据）'], ['course-demo-reader', '课程演示读者（隔离数据）'], ['course-demo-admin', '课程演示管理员（隔离数据）']]) {
  db.prepare('INSERT INTO users(id,name,oauth_id,onboarding_completed) VALUES (?,?,?,1)').run(id, name, id);
}
for(const id of ['course-demo-author','course-demo-admin'])db.prepare('INSERT INTO heritage_test_accounts(userId,note,createdAt) VALUES (?,?,?)').run(id,'课程隔离测试',new Date().toISOString());
// 隔离验收库：给演示账号 pin 固定会话凭证（生产鉴权只认服务端签发的会话 token）
const { pinTestSessionsForAllUsers } = await import('../apps/iwiki-api/src/testing/test-sessions.ts');
pinTestSessionsForAllUsers();
db.prepare("INSERT INTO platform_admins(oauth_id,added_at) VALUES ('course-demo-admin',?)").run(new Date().toISOString());
db.prepare("INSERT INTO teams(id,name) VALUES ('course-demo-team','课程模块隔离验收')").run();
for (const [id, name, parent] of [['course-demo-root', '课程教学资源库（本地验收）', null], ['course-demo-g1', '大一', 'course-demo-root'], ['course-demo-g2', '大二', 'course-demo-root'], ['course-demo-g3', '大三', 'course-demo-root']]) {
  db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id,is_root) VALUES (?,?,?,?,?,?,?,?)').run(id, 'course-demo-team', name, 'public', '2026-10-05', 'course-demo-admin', parent, parent === null ? 1 : 0);
}
db.prepare("INSERT OR IGNORE INTO org_members(org_id,user_id,role,created_at) SELECT 'org-sse',id,'member','2026-11-02' FROM users").run();
db.close();

const children = new Set();
const logs = new Set();
function launch(name, commandArgs, cwd = repository) {
  const child = spawn(process.execPath, commandArgs, { cwd, env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  const log = createWriteStream(join(temp, `${name}.log`)); logs.add(log);
  child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
  let output = '';
  child.stdout.on('data', chunk => { output = (output + String(chunk)).slice(-12000); });
  child.stderr.on('data', chunk => { output = (output + String(chunk)).slice(-12000); });
  child.once('exit', () => { children.delete(child); log.end(); logs.delete(log); });
  return { child, output: () => output };
}
async function stop() {
  await Promise.all([...children].map(child => new Promise(done => {
    if (child.exitCode !== null) return done();
    child.once('exit', done); child.kill('SIGTERM');
    const timer = setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); }, 7000);
    timer.unref(); child.once('exit', () => clearTimeout(timer));
  })));
  for (const log of logs) log.end();
}
async function waitFor(launched, url, marker) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (launched.child.exitCode !== null) throw new Error('Local service exited: ' + launched.output());
    // Verify this child bound the port before ever sending test accounts to it.
    if (launched.output().includes(marker)) {
      const response = await fetch(url).catch(() => null);
      if (response?.ok && launched.child.exitCode === null) return;
    }
    await new Promise(done => setTimeout(done, 40));
  }
  throw new Error('Local service did not become ready: ' + launched.output());
}
async function request(path, { actor = 'course-demo-author', method = 'GET', body } = {}) {
  const response = await fetch(apiBase + path, { method, headers: { Authorization: 'Bearer ' + actor, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response;
}
const json = async (path, options) => (await request(path, options)).json();
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

try {
  const api = launch('api', ['--import', 'tsx', 'apps/iwiki-api/src/index.ts']);
  await waitFor(api, apiBase + '/health', `iWiki running at http://localhost:${apiPort}`);
  await json('/course-resources/libraries/course-demo-library', { actor: 'course-demo-admin', method: 'PUT', body: {
    expectedVersion: 0, rootSpaceId: 'course-demo-root', gradeSpaceIds: { 大一: 'course-demo-g1', 大二: 'course-demo-g2', 大三: 'course-demo-g3' }, enabled: true, attachmentMode: 'verified', maintainerIds: ['course-demo-admin','course-demo-author'],
  } });
  const bootstrap = await json('/bootstrap');
  assert.equal(bootstrap.spaces.find(space => space.id === 'course-demo-root')?.isRoot, true, 'Demo library must remain reachable from the native knowledge list');
  const course = await json('/course-resources/libraries/course-demo-library/courses', { method: 'POST', body: { grade: '大一', name: '数据结构', introduction: '这是一段用于验收展开、收起交互的长课程简介。课程包括线性表、树、图、查找和排序，资料文件均由隔离测试脚本通过真实上传接口创建。'.repeat(8) } });
  const shortCourse = await json('/course-resources/libraries/course-demo-library/courses', { method: 'POST', body: { grade: '大二', name: '数据库系统', introduction: '用于验收短简介与课程名称卡片。' } });
  const teacher = await json('/course-resources/libraries/course-demo-library/teachers', { method: 'POST', body: { name: '演示教师' } });
  const resources = [];
  const pdf = await PDFDocument.create();
  const pdfPage = pdf.addPage([480, 300]);
  pdfPage.drawRectangle({x:0,y:0,width:480,height:300,color:rgb(0.95,0.97,1)});
  pdfPage.drawText('Private Course PDF Preview', {x:35,y:240,size:24,color:rgb(0.07,0.2,0.4)});
  pdfPage.drawText('Isolated fixture. Real authenticated upload and download.', {x:35,y:195,size:13});
  pdfPage.drawText('No real user documents or credentials are used.', {x:35,y:166,size:13});
  const sourceFiles = [
    { name: '数据结构-第一章.pdf', title: '第一章 PDF 课件', kind: '课件', sequence: 1, mime:'application/pdf', bytes:Buffer.from(await pdf.save()) },
    { name: '数据结构-示意图.png', title: '课程 PNG 示意图', kind: '其他', sequence: null, mime:'image/png', bytes:readFileSync(join(repository,'apps/iwiki-web/src/assets/course-resources/course-calculus-icon.png')) },
    { name: '数据结构-练习题.txt', title: '第一章 练习题', kind: '真题', sequence: null, mime:'text/plain', bytes:Buffer.from('【隔离验收文本】\n比较顺序表和链表的插入复杂度。此文件不含真实用户资料。\n') },
    { name: '数据结构-第二章-2026.txt', title: '第二章 线性表', kind: '课件', sequence: 2, year: 2026, mime:'text/plain', bytes:Buffer.from('【隔离验收课件】2026秋 第二章 线性表\n真实私有上传，用于顺序号、学期列表和ZIP验证。\n') },
    { name: '数据结构-绪论-2025.txt', title: '第一章 绪论（2025）', kind: '课件', sequence: 1, year: 2025, mime:'text/plain', bytes:Buffer.from('【隔离验收课件】2025秋 第一章 绪论\n独立生成的演示文件，不是生产历史资料。\n') },
    { name: '数据结构-绪论-2024.txt', title: '第一章 绪论（2024）', kind: '课件', sequence: 1, year: 2024, mime:'text/plain', bytes:Buffer.from('【隔离验收课件】2024秋 第一章 绪论\n独立生成的演示文件，不是生产历史资料。\n') },
  ];
  for (const [index, file] of sourceFiles.entries()) {
    // Existing isolated accounts each upload 3 files, below the real 5/minute limit.
    const actor = index < 3 ? 'course-demo-author' : 'course-demo-admin';
    const bytes = file.bytes; const filePath = join(filesDir, file.name); writeFileSync(filePath, bytes);
    const upload = await fetch(apiBase + `/course-resources/courses/${course.id}/uploads`, { method: 'POST', headers: { Authorization: 'Bearer ' + actor, 'Content-Type': file.mime, 'X-Filename': encodeURIComponent(file.name) }, body: bytes });
    assert.equal(upload.status, 201, await upload.clone().text());
    const receipt = await upload.json(); assert.equal('url' in receipt, false);
    const registrationBody = { courseId: course.id, teacherId: teacher.id, year: file.year ?? 2026, semester: '秋', kind: file.kind, title: file.title, sequence: file.sequence, note: '隔离验收文件，经课程专用私有上传接口登记。', upload: { filename: receipt.filename, originalName: receipt.name, mime: receipt.type }, idempotencyKey: `demo-upload-${index}`, overrideDuplicate: false, duplicateNote: '' };
    let registration;
    try {
      registration = await json('/course-resources/resources', { actor, method: 'POST', body: registrationBody });
    } catch (error) {
      // 演示环境未配置 OCR 服务：对图片/扫描件按界面提供的知情继续路径重试同一登记（幂等键不变，不重新上传）。
      const message = String(error?.message ?? '');
      if (!message.includes('OCR_REVIEW_REQUIRED')) throw error;
      registration = await json('/course-resources/resources', { actor, method: 'POST', body: { ...registrationBody, overrideDuplicate: true, duplicateNote: '演示环境未配置 OCR，已确认知情继续登记。' } });
    }
    assert.equal(registration.resource.contributorId, actor);
    resources.push({ ...registration.resource, sourcePath: filePath, sha256: sha256(bytes) });
    const downloaded = await request(`/course-resources/resources/${registration.resource.id}/file`, { actor: 'course-demo-reader' });
    assert.equal(sha256(Buffer.from(await downloaded.arrayBuffer())), sha256(bytes));
  }
  const detail = await json('/course-resources/courses/' + course.id);
  assert.equal(detail.resources.length, 6); assert.equal(detail.indexSync, 'synced');
  const pageResponse = await json('/pages/' + course.indexPageId);
  const page = pageResponse.page ?? pageResponse;
  for (const resource of resources) {
    assert.ok(page.content.includes(`/space/course-demo-g1/page/${resource.pageId}`));
    assert.ok(page.content.includes(`/api/course-resources/resources/${resource.id}/file`));
  }
  const listed = await json('/course-resources/libraries/course-demo-library/courses');
  assert.equal(listed.filter(item => item.id === course.id && item.indexPageId === course.indexPageId).length, 1);
  const zip = await request('/course-resources/downloads/zip', { actor: 'course-demo-reader', method: 'POST', body: { resourceIds: resources.map(resource => resource.id) } });
  const archive = new AdmZip(Buffer.from(await zip.arrayBuffer()));
  assert.equal(archive.getEntries().length, resources.length);
  for (const resource of resources) assert.equal(sha256(archive.readFile(resource.downloadName)), resource.sha256);
  const semesters = [...new Set(detail.resources.filter(resource => resource.kind === '课件').map(resource => `${resource.year} ${resource.semester}`))];
  const latestCourseworkSequences = detail.resources.filter(resource => resource.kind === '课件' && resource.year === 2026 && resource.semester === '秋').map(resource => resource.sequence);
  assert.deepEqual(semesters, ['2026 秋','2025 秋','2024 秋']); assert.deepEqual(latestCourseworkSequences,[1,2]);
  const replacementPath = join(filesDir, '用于前端替换验收.txt');
  writeFileSync(replacementPath, '【隔离验收替换文件】通过维护资料信息对话框选择本文件，确认私有替换流程。\n');
  if (withWeb) {
    // Same asset as the existing copy-pdf-worker build script; no CDN is needed by course previews.
    mkdirSync(join(repository,'apps/iwiki-web/public'), {recursive:true});
    copyFileSync(join(repository,'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),join(repository,'apps/iwiki-web/public/pdf.worker.min.mjs'));
    copyFileSync(join(repository,'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),join(repository,'apps/iwiki-web/public/pdf.worker.min.js'));
    const web = launch('web', [resolve(repository, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(webPort)], join(repository, 'apps/iwiki-web'));
    await waitFor(web, webBase, 'Local:');
  }
  const fixture = { synthetic: true, description: '仅隔离验收资料，不使用真实数据库、OAuth 或用户文件', tempRoot: temp, apiBase, webBase, libraryId: 'course-demo-library', rootSpaceId: 'course-demo-root', course, shortCourse, resources, replacementPath,
    accounts: { contributor: 'course-demo-author', reader: 'course-demo-reader', admin: 'course-demo-admin' },
    homePath: '/space/course-demo-root', coursePath: `/space/course-demo-g1/page/${course.indexPageId}`, courseworkPath: `/space/course-demo-g1/page/${course.indexPageId}?courseType=${encodeURIComponent('课件')}`, shortCoursePath: `/space/course-demo-g2/page/${shortCourse.indexPageId}`,
    browserSetup: "localStorage.setItem('iwiki-token', 'course-demo-author')",
  };
  writeFileSync(join(temp, 'fixture.json'), JSON.stringify(fixture, null, 2));
  console.log('COURSE_DEMO_FIXTURE=' + join(temp, 'fixture.json'));
  console.log('COURSE_DEMO_RESULT=' + JSON.stringify({ productionComposition: true, uploadedFiles: resources.length, managedIndexes: 1, documentLinks: resources.length, zipEntries: archive.getEntries().length, zipHashesMatch: true, semesters, latestCourseworkSequences, sharedUploadFallback: false, previewFormats: ['pdf','png','txt'] }));
  if (!checkOnly) {
    console.log(`Isolated API: ${apiBase}`);
    if (webBase) { console.log(`Preview: ${webBase}${fixture.coursePath}`); console.log(`Semester view: ${webBase}${fixture.courseworkPath}`); }
    console.log('Local test login only: ' + fixture.browserSetup);
    console.log('Press Ctrl+C to stop. Fixture data stays at ' + temp);
    await new Promise(done => {
      process.once('SIGINT', done); process.once('SIGTERM', done);
      for (const child of children) child.once('exit', done);
    });
  }
} catch (error) {
  console.error(error instanceof Error ? error.stack : error); process.exitCode = 1;
} finally {
  await stop();
  if (checkOnly) rmSync(temp, { recursive: true, force: true });
}
