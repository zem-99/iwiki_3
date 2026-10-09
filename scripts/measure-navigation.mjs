/**
 * 真实浏览器（无头 Edge + CDP）页面切换耗时实测。
 *
 * 衡量口径：从「用户触发点击」到「目标页面首屏内容出现在 DOM 里」的毫秒数。
 * 这是用户感知到的等待，包含：路由分块下载/求值 + `/context` 等接口往返 + 首帧渲染。
 *
 * 两种用法：
 *   1) 本地全栈（可重复、可比较改动前后）：
 *      node scripts/measure-navigation.mjs --data <临时data目录> --uploads <临时uploads> --token <userId>
 *      （先跑 apps/iwiki-api/scripts/seed-measure-env.ts 造环境，它会打印这些值）
 *   2) 线上测试站（需要有效登录态）：
 *      node scripts/measure-navigation.mjs --base https://test.iwiki.ssemarket.cn --token <token> [--headful]
 *
 * 只做读取与点击，不写任何业务数据；所有临时进程在结束时清理。
 */
import { createServer } from 'node:http';
import { connect as netConnect } from 'node:net';
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const arg = (name, fallback = null) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? (process.argv[i + 1] ?? true) : fallback; };
const flag = name => process.argv.includes(`--${name}`);
const BASE = arg('base');
const TOKEN = arg('token');
const DATA = arg('data');
const UPLOADS = arg('uploads');
const API_PORT = Number(arg('api-port', 3121));
const WEB_PORT = Number(arg('web-port', 4280));
const CDP_PORT = Number(arg('cdp-port', 9333));
if (!TOKEN) { console.error('缺少 --token（本地环境用 seed-measure-env 输出的 userId）'); process.exit(1); }

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf', '.map': 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 等一个 TCP 端口可用 */
async function waitPort(port, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise(resolve => {
      const socket = netConnect({ port, host: '127.0.0.1' });
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('error', () => resolve(false));
    });
    if (ok) return;
    await sleep(250);
  }
  throw new Error(`端口 ${port} 未就绪`);
}

const children = [];
function spawnChild(command, args, options = {}) {
  const child = spawn(command, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], ...options });
  children.push(child);
  return child;
}
function stopChildren() {
  for (const child of children) { try { child.kill('SIGKILL'); } catch { /* 已退出 */ } }
}
process.on('exit', stopChildren);
process.on('SIGINT', () => { stopChildren(); process.exit(130); });

let origin = BASE;

async function startLocalStack() {
  if (!DATA || !UPLOADS) { console.error('本地模式需要 --data 与 --uploads'); process.exit(1); }
  // 后端 loadEnvFile() 里 .env 的优先级高于进程环境变量，且可用 IWIKI_ENV_FILE 换一个文件；
  // 于是复制真实 .env 再在末尾追加覆盖项（同一 key 后者胜），避免动到仓库里的 .env。
  const envFile = join(mkdtempSync(join(tmpdir(), 'iwiki-measure-env-')), '.env');
  const original = existsSync(join(root, 'apps/iwiki-api/.env')) ? readFileSync(join(root, 'apps/iwiki-api/.env'), 'utf8') : '';
  writeFileSync(envFile, `${original}\nPORT=${API_PORT}\nIWIKI_DATA_DIR=${DATA}\nIWIKI_UPLOAD_DIR=${UPLOADS}\n`);
  const api = spawnChild(process.execPath, ['--import', 'tsx', 'apps/iwiki-api/src/index.ts'], {
    env: { ...process.env, IWIKI_ENV_FILE: envFile, IWIKI_DATA_DIR: DATA, IWIKI_UPLOAD_DIR: UPLOADS, PORT: String(API_PORT), NODE_ENV: 'production' },
  });
  api.stdout.on('data', () => {});
  api.stderr.on('data', () => {});
  await waitPort(API_PORT);
  const dist = join(root, 'apps/iwiki-web/dist');
  if (!existsSync(dist)) throw new Error('缺少 apps/iwiki-web/dist，先跑 npm run build:web');
  // 静态站点 + /api、/ws 反代（生产构建里 VITE_API_BASE 默认就是 /api）
  createServer((req, res) => {
    // 生产构建的 API 前缀是同源 /iwiki-api（见 config/api-base.ts），dev 才是 /api。
    if (req.url.startsWith('/iwiki-api') || req.url.startsWith('/api')) return void proxy(req, res);
    const path = decodeURIComponent(req.url.split('?')[0]);
    let file = join(dist, path);
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(file).pipe(res);
  }).on('upgrade', (req, socket) => {
    const upstream = netConnect({ port: API_PORT, host: '127.0.0.1' }, () => {
      const head = [`${req.method} ${req.url} HTTP/1.1`, ...Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`)].join('\r\n') + '\r\n\r\n';
      upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  }).listen(WEB_PORT);
  /** 与线上 nginx 同构：/iwiki-api/ → API 的 /api/（见 deploy/split/web/nginx-iwiki-subdomain.conf.snippet） */
  const apiPath = url => (url.startsWith('/iwiki-api') ? `/api${url.slice('/iwiki-api'.length)}` : url);
  /** 反向代理：用 fetch 直转，保证状态码与响应头原样透传（否则前端拿不到 JSON 结构） */
  async function proxy(req, res) {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const headers = { ...req.headers };
      delete headers.host;
      delete headers['content-length'];
      const upstream = await fetch(`http://127.0.0.1:${API_PORT}${apiPath(req.url)}`, {
        method: req.method,
        headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
        redirect: 'manual',
      });
      const body = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, Object.fromEntries(upstream.headers.entries()));
      res.end(body);
    } catch (error) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: `代理失败: ${error.message}` }));
    }
  }
  await waitPort(WEB_PORT);
  origin = `http://127.0.0.1:${WEB_PORT}`;
  return dist;
}

/** 极简 CDP 客户端 */
class Cdp {
  constructor(url) { this.ws = new WebSocket(url, { perMessageDeflate: false }); this.id = 0; this.pending = new Map(); this.ready = new Promise(r => this.ws.once('open', r)); this.ws.on('message', data => { const msg = JSON.parse(data); if (msg.id && this.pending.has(msg.id)) { const { resolve, reject } = this.pending.get(msg.id); this.pending.delete(msg.id); msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result); } }); }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject })); }
}

const EDGE_CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];

async function launchEdge() {
  const exe = EDGE_CANDIDATES.find(existsSync);
  if (!exe) throw new Error('找不到 msedge.exe');
  const profile = mkdtempSync(join(tmpdir(), 'iwiki-measure-profile-'));
  spawnChild(exe, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--window-size=1280,900', '--disable-gpu', '--hide-scrollbars', 'about:blank',
  ], { stdio: 'ignore' });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      const page = list.find(t => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { /* 还没起来 */ }
    await sleep(300);
  }
  throw new Error('Edge CDP 未就绪');
}

/** 在页面里等待目标内容出现的通用探针 */
const PROBE = `
window.__measure = (function () {
  const waitFor = (predicate, timeout) => new Promise(resolve => {
    const started = performance.now();
    let done = false;
    const finish = value => { if (done) return; done = true; observer.disconnect(); clearInterval(timer); resolve(value); };
    const check = () => { let hit = false; try { hit = predicate(); } catch { hit = false; } if (hit) finish(performance.now() - started); };
    const observer = new MutationObserver(check);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    const timer = setInterval(() => { if (performance.now() - started > timeout) finish(-1); else check(); }, 25);
    check();
  });
  const findLink = text => [...document.querySelectorAll('a, button')]
    .filter(el => (el.textContent || '').trim().includes(text) && !el.disabled)
    .sort((a, b) => (a.textContent || '').length - (b.textContent || '').length)[0] || null;
  return { waitFor, findLink };
})();
true;
`;

/** 一步 = 在指定范围里点一个文字匹配的链接，等目标出现 */
const stepScript = (text, scope, wait, timeout) => `
(async () => {
  const scopeEl = document.querySelector(${JSON.stringify(scope)});
  const root = scopeEl || document.body;
  const target = [...root.querySelectorAll('a, button')]
    .filter(el => (el.textContent || '').trim().includes(${JSON.stringify(text)}) && !el.disabled)
    .sort((a, b) => (a.textContent || '').length - (b.textContent || '').length)[0] || null;
  if (!target) return { error: '未找到可点击的「' + ${JSON.stringify(text)} + '」，范围 ' + ${JSON.stringify(scope)} + (scopeEl ? '' : '（范围缺失，已回退到 body）'), html: root.innerHTML.slice(0, 400) };
  const href = target.getAttribute('href') || '';
  const started = performance.now();
  target.click();
  const elapsed = await window.__measure.waitFor(() => (${wait}), ${timeout});
  return { elapsed, href, url: location.pathname + location.search };
})()
`;

async function evaluate(cdp, expression, awaitPromise = true) {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate 失败');
  return result.result.value;
}

async function main() {
  const dist = BASE ? null : await startLocalStack();
  if (BASE) origin = BASE.replace(/\/$/, '');
  const wsUrl = await launchEdge();
  const cdp = new Cdp(wsUrl);
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  // 探针装在新文档上：整页加载会重置 window，装一次即可全程可用
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE });
  // 注入登录态（会话 token 就是用户 id），并记录所有 fetch 便于定位失败请求
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    try { localStorage.setItem('iwiki-token', ${JSON.stringify(TOKEN)}); } catch (e) {}
    window.__reqs = [];
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      try {
        const response = await originalFetch(...args);
        window.__reqs.push([String(args[0]), response.status]);
        return response;
      } catch (error) {
        window.__reqs.push([String(args[0]), 'throw:' + error.message]);
        throw error;
      }
    };
  ` });

  // 自检：静态站点 + /api 反代 + 登录态三者是否都通（失败时给明确诊断，而不是让页面报晦涩错误）
  const probe = await fetch(`${origin}/iwiki-api/bootstrap`, { headers: { authorization: `Bearer ${TOKEN}` } });
  const probeText = await probe.text();
  if (!probe.ok || !JSON.parse(probeText || '{}').user) {
    console.error(`自检失败：GET /api/bootstrap → ${probe.status} ${probeText.slice(0, 200)}`);
    console.error('请确认 --token 是该环境里真实存在的 userId，且 --data/--uploads 指向 seed-measure-env 的输出。');
    stopChildren();
    process.exit(1);
  }
  // 先把应用跑起来并预热主分块（首屏整页加载不计入切换耗时）
  await cdp.send('Page.navigate', { url: `${origin}/space/space-root` });
  await evaluate(cdp, `new Promise(r => { const done = () => document.querySelector('.course-library') ? r(1) : setTimeout(done, 100); setTimeout(() => r(0), 20000); done(); })`);
  if (!(await evaluate(cdp, `!!document.querySelector('.course-library')`))) {
    const diagnosis = await evaluate(cdp, `({
      token: localStorage.getItem('iwiki-token'),
      requests: (window.__reqs || []).slice(0, 20),
      error: document.querySelector('.app-loading__msg')?.textContent,
    })`);
    console.error('起始页未渲染课程资料库，诊断：', JSON.stringify(diagnosis));
  }
  await evaluate(cdp, PROBE);

  const byText = (text, scope, wait) => ({ kind: 'click', text, scope, wait });
  const clickSteps = [
    byText('大一', '.course-library__grades', `!!document.querySelector('.course-card')`),
    byText('C语言程序设计1', '.course-library__courses', `!!document.querySelector('.course-document') && ![...document.querySelectorAll('.course-document__notice')].some(el => el.textContent.includes('正在加载课程资料'))`),
    byText('课程资源', '.course-document__breadcrumbs', `!!document.querySelector('.course-library__grades')`),
    // 注意：加载态本身也用 .plaza__empty（"正在整理资料列表…"），必须等到真实列表或空态标题
    byText('资料广场', '.course-navigation__items', `!!document.querySelector('.plaza__rows') || !!document.querySelector('.plaza__empty h3')`),
    byText('课程资料', '.course-navigation__items', `!!document.querySelector('.course-library__grades')`),
    byText('大一', '.course-library__grades', `!!document.querySelector('.course-card')`),
    byText('C语言程序设计1', '.course-library__courses', `!!document.querySelector('.course-document') && ![...document.querySelectorAll('.course-document__notice')].some(el => el.textContent.includes('正在加载课程资料'))`),
  ];

  console.log(`\n环境：${origin}${dist ? '（本地全栈）' : ''}`);
  console.log('\n一、课程模块内的页面切换（SPA 内跳转，点击 → 目标内容上屏）');
  console.log('  步骤                                 耗时(ms)   目标 URL');
  const rows = [];
  for (const step of clickSteps) {
    const label = `→ ${step.text}`;
    const value = await evaluate(cdp, stepScript(step.text, step.scope, step.wait, 15000));
    if (value?.error) {
      console.log(`  ${label.padEnd(34)}  失败      ${value.error}`);
      console.log(`    ${value.html.replace(/\s+/g, ' ').slice(0, 240)}`);
      continue;
    }
    const ms = value.elapsed < 0 ? null : value.elapsed;
    rows.push({ label, ms, url: value.url });
    console.log(`  ${label.padEnd(34)}  ${(ms === null ? '超时' : ms.toFixed(0)).padStart(7)}   ${value.url}`);
  }

  // 课程文档页 id 从刚走过的步骤 URL 里取（此刻页面上已没有课程卡），必须在追加悬停场景前取好
  const courseIndexPageId = (rows.at(-1)?.url ?? '').split('/page/')[1] ?? '';

  // 三、悬停预热后的进入：真实用户路径（鼠标先划过侧栏入口，再点击）
  console.log('\n三、悬停预热后的进入（先悬停侧栏入口，等预热请求完成再点击）');
  const hoverChecks = [
    ['资料广场', `!!document.querySelector('.plaza__rows') || !!document.querySelector('.plaza__empty h3')`],
  ];
  for (const [text, wait] of hoverChecks) {
    // 先回到课程资料根，保证侧栏入口可见
    await evaluate(cdp, stepScript('课程资源', '.course-document__breadcrumbs', `!!document.querySelector('.course-library__grades')`, 15000));
    const value = await evaluate(cdp, `
(async () => {
  const item = [...document.querySelectorAll('.course-navigation__items a')]
    .find(el => (el.textContent || '').includes(${JSON.stringify(text)}));
  if (!item) return { error: '侧栏未找到入口' };
  const before = (window.__reqs || []).length;
  item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  item.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
  // 等预热请求（广场列表 /resources?...）返回：它才是首屏慢的那一次读
  await new Promise(resolve => {
    const deadline = performance.now() + 10000;
    const timer = setInterval(() => {
      const hit = (window.__reqs || []).slice(before).some(([url, status]) => String(url).includes('/resources?') && status === 200);
      if (hit || performance.now() > deadline) { clearInterval(timer); resolve(); }
    }, 20);
  });
  const warmed = (window.__reqs || []).slice(before).filter(([url]) => String(url).includes('/resources?')).length;
  const started = performance.now();
  item.click();
  const elapsed = await window.__measure.waitFor(() => (${wait}), 15000);
  return { elapsed, warmed, url: location.pathname + location.search };
})()`);
    if (value?.error) { console.log(`  → ${text}  失败  ${value.error}`); continue; }
    const ms = value.elapsed < 0 ? null : value.elapsed;
    rows.push({ label: `→ ${text}（悬停预热后）`, ms, url: value.url });
    console.log(`  → ${text}（预热请求 ${value.warmed} 个）`.padEnd(34) + `  ${(ms === null ? '超时' : ms.toFixed(0)).padStart(7)}   ${value.url}`);
  }

  // 二、整页进入各模块：衡量「首次冷启动一个页面」的成本（路由分块 + 主数据请求 + 首帧）
  const loadPaths = [
    ['/home', '首页'],
    ['/spaces', '空间目录'],
    ['/my-docs', '我的文档'],
    ['/search', '搜索'],
    ['/space/space-kb', '知识库空间'],
    ['/space/space-root', '课程教学资源库'],
    ['/space/space-g1', '大一'],
    ...(courseIndexPageId ? [[`/space/space-g1/page/${courseIndexPageId}`, '课程文档页（冷启动）']] : []),
  ];
  console.log('\n二、整页进入（冷启动：整页加载 → 应用首屏可用）');
  console.log('  页面                                 耗时(ms)');
  const loadRows = [];
  for (const [path, label] of loadPaths) {
    await cdp.send('Page.navigate', { url: `${origin}${path}` });
    const value = await evaluate(cdp, `(() => window.__measure.waitFor(
      () => !document.querySelector('.app-loading') && !!document.querySelector('.doc-page, .course-library, .doc-list, .wiki-tree, #app > *:not(.app-loading)'),
      20000).then(elapsed => ({ elapsed, ready: performance.now() })))()`);
    const ms = value.elapsed < 0 ? null : value.elapsed;
    loadRows.push({ label, ms });
    console.log(`  ${label.padEnd(34)}  ${(ms === null ? '超时' : ms.toFixed(0)).padStart(7)}`);
  }

  const summarize = (label, list) => {
    const ok = list.filter(r => r.ms !== null && r.ms >= 0);
    if (!ok.length) return;
    const sorted = [...ok].sort((a, b) => a.ms - b.ms);
    const sum = ok.reduce((total, r) => total + r.ms, 0);
    console.log(`${label}：样本 ${ok.length} 次，中位 ${sorted[Math.floor(sorted.length / 2)].ms.toFixed(0)} ms，平均 ${(sum / ok.length).toFixed(0)} ms，最大 ${sorted[sorted.length - 1].ms.toFixed(0)} ms（${sorted[sorted.length - 1].label}）`);
  };
  console.log('');
  summarize('课程模块内切换', rows);
  summarize('整页冷启动  ', loadRows);

  stopChildren();
  process.exit(0);
}

main().catch(error => { console.error(error); stopChildren(); process.exit(1); });
