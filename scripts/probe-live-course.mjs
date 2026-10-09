/**
 * 线上课程页探针（只读诊断，不进仓库提交）。
 *
 * 用无头 Edge 打开测试站的真实课程页（注入 token），记录页面里 JS 实际收到的
 * 每一个 fetch 的 [url, status]，以及最终 DOM 是「加载中」还是「有资料」。
 * 用于定位「正在加载课程资料…」永挂的根因。
 *
 * 用法：node scripts/probe-live-course.mjs --token <users.id> [--path /space/.../page/...]
 */
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const arg = (name, fallback = null) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? (process.argv[i + 1] ?? true) : fallback; };
const TOKEN = arg('token');
const PATH = arg('path', '/space/space-9P9Ef_bP/page/page-8Mw_hBO6');
const ORIGIN = 'https://test.iwiki.ssemarket.cn';
if (!TOKEN) { console.error('缺少 --token'); process.exit(1); }

const children = [];
const spawnChild = (cmd, args) => { const c = spawn(cmd, args, { stdio: 'ignore' }); children.push(c); return c; };
process.on('exit', () => { for (const c of children) { try { c.kill('SIGKILL'); } catch { /* 已退出 */ } } });
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Cdp {
  constructor(url) { this.ws = new WebSocket(url, { perMessageDeflate: false }); this.id = 0; this.pending = new Map(); this.ready = new Promise(r => this.ws.once('open', r)); this.ws.on('message', data => { const msg = JSON.parse(data); if (msg.id && this.pending.has(msg.id)) { const { resolve, reject } = this.pending.get(msg.id); this.pending.delete(msg.id); msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result); } }); }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject })); }
}

const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
if (!exe) { console.error('找不到 msedge.exe'); process.exit(1); }
const profile = mkdtempSync(join(tmpdir(), 'iwiki-probe-profile-'));
spawnChild(exe, ['--headless=new', '--remote-debugging-port=9337', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--window-size=1280,900', '--disable-gpu', 'about:blank']);

let wsUrl = null;
for (let i = 0; i < 100 && !wsUrl; i++) {
  try {
    const list = await (await fetch('http://127.0.0.1:9337/json/list')).json();
    wsUrl = list.find(t => t.type === 'page')?.webSocketDebuggerUrl;
  } catch { /* 未就绪 */ }
  if (!wsUrl) await sleep(300);
}
if (!wsUrl) { console.error('Edge CDP 未就绪'); process.exit(1); }
const cdp = new Cdp(wsUrl);
await cdp.ready;
await cdp.send('Page.enable');
await cdp.send('Runtime.enable');
await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
  try { localStorage.setItem('iwiki-token', ${JSON.stringify(TOKEN)}); } catch (e) {}
  window.__reqs = [];
  const of_ = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const response = await of_(...args);
    window.__reqs.push([String(args[0]).slice(0, 140), response.status, response.type]);
    return response;
  };
` });

await cdp.send('Page.navigate', { url: ORIGIN + PATH });
await sleep(8000);
const state = await cdp.send('Runtime.evaluate', { expression: `JSON.stringify({
  url: location.pathname + location.search,
  reqs: window.__reqs,
  pendingNotice: document.querySelector('.course-document__notice')?.textContent ?? null,
  teacherAnchors: document.querySelectorAll('.course-document__teacher-list a, .course-document__teacher-list span').length,
  resourceRows: document.querySelectorAll('.course-document__list-item, .course-resource-row').length,
  groupCounts: [...document.querySelectorAll('.course-document__groups .course-document__group, .course-document [class*="group"]')].slice(0, 5).map(el => el.textContent.replace(/\\s+/g, ' ').slice(0, 60)),
})`, returnByValue: true });
console.log(state.result.value);
process.exit(0);
