import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const dom = new Window();
for (const key of ['window', 'document', 'localStorage', 'Node', 'Document', 'Element', 'HTMLElement', 'SVGElement', 'ShadowRoot', 'Event', 'location', 'navigator', 'history']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === 'window' ? dom : dom[key] });
}
localStorage.setItem('iwiki-token', 'activity-test');
const { createApp, nextTick, h } = await import('vue');
const { createRouter, createMemoryHistory, RouterView } = await import('vue-router');
const { parse, compileScript } = await import('@vue/compiler-sfc');
async function compile(contents) {
  const bundle = await build({ stdin: { contents, resolveDir: resolve('apps/iwiki-web/src') }, bundle: true, write: false, platform: 'node', format: 'esm', define: { 'import.meta.env': '{}' }, plugins: [{ name: 'vue', setup(b) {
    b.onResolve({ filter: /^(vue|vue-router)$/ }, a => ({ path: import.meta.resolve(a.path), external: true }));
    b.onLoad({ filter: /\.vue$/ }, a => ({ contents: compileScript(parse(readFileSync(a.path, 'utf8'), { filename: a.path }).descriptor, { id: a.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(a.path) }));
  } }] });
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
}
const flow = await compile("export {default as Flow} from './features/bluehub/ActivityFlow.vue';");
const empty = { template: '<div />' };
function routes(detail = empty) {
  return [
    { path: '/overview', component: { render: () => h(flow.Flow, { activities }) } },
    { path: '/archives/:personId/activities/:entryId', name: 'bluehub-archive-activity', component: detail },
    { path: '/archives/:personId', name: 'bluehub-archive-person', component: { template: '<div>个人全部时间轴</div>' } },
    { path: '/documents/:docId', name: 'bluehub-archive-doc', component: empty },
    { path: '/activities/:activityId', name: 'bluehub-activity', component: empty },
    { path: '/atlas/:orgId?', name: 'bluehub-atlas', component: empty },
  ];
}
const activities = [
  { id: 'history', sourceType: 'archive', archiveDocId: null, archivePersonId: 'person-a', archiveEntryId: 'south-talk', title: '南校宣讲', date: null, dateLabel: '2024—2025 学年' },
  { id: 'document', sourceType: 'archive', archiveDocId: 'source-doc', title: '宣讲策划案', dateLabel: '2024年' },
  { id: 'live', sourceType: 'activity', activityId: 'live-activity', title: '本届宣讲', dateLabel: '2026年' },
];
async function settle() { await new Promise(r => setTimeout(r, 0)); await nextTick(); }
async function wait(check) { for (let i = 0; i < 60; i++) { if (check()) return; await settle(); } throw Error('UI did not settle'); }
async function mount(path, detail) {
  const router = createRouter({ history: createMemoryHistory(), routes: routes(detail) });
  await router.push(path);
  const host = document.createElement('div'); document.body.append(host);
  const app = createApp({ render: () => h(RouterView) }); app.use(router); app.mount(host); await settle();
  return { host, router, text: () => host.textContent, stop() { app.unmount(); host.remove(); } };
}

test('历史活动没有文稿时精确链接所选条目，保留原文稿与当前活动链接', async () => {
  const page = await mount('/overview');
  try {
    const links = [...page.host.querySelectorAll('.activity-card')];
    assert.equal(links[0].getAttribute('href'), '/archives/person-a/activities/south-talk');
    assert.match(links[0].textContent, /查看活动详情/);
    assert.equal(links[1].getAttribute('href'), '/documents/source-doc');
    assert.equal(links[2].getAttribute('href'), '/activities/live-activity');
  } finally { page.stop(); }
});

let detailModule;
let handler;
const calls = [];
globalThis.fetch = async (url, options = {}) => {
  calls.push({ url: String(url), options });
  return handler(String(url), options);
};
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const entry = (id, title, content = title) => ({ id, personId: 'person-a', title, content, date: '2024-10-11', dateLabel: '2024年10月11日', evidenceKind: 'reported', sources: [{ file: '南校宣讲.docx', sha256: 'sha', locator: '第 2 页', documentId: 'source-doc' }] });
const response = (entries = [entry('south-talk', '南校宣讲', '准备南校宣讲讲稿与现场答疑'), entry('unrelated', '篮球赛', '不应出现的篮球赛贡献')]) => ({ person: { id: 'person-a', name: '某同学', organizationId: 'org', departmentId: null, contextLabel: '', canBind: true, canManage: true }, entries });
async function detailPage(path = '/archives/person-a/activities/south-talk') {
  detailModule ??= await compile("export {default as Detail} from './features/bluehub/BlueHubArchiveActivity.vue'; export {useHeritageSession} from './features/bluehub/store.ts';");
  Object.assign(detailModule.useHeritageSession().state, { loaded: true, user: { id: 'self', name: '自己' }, memberships: [], linkedProfiles: [], isTeacher: false, isPlatformAdmin: false });
  calls.length = 0;
  return mount(path, detailModule.Detail);
}

test('历史活动只展示所选条目正文、日期和来源，不出现个人资料、其他贡献或编辑入口', async () => {
  handler = () => json(response());
  const page = await detailPage();
  try {
    await wait(() => page.host.querySelector('.archive-activity-content'));
    assert.match(page.text(), /南校宣讲/);
    assert.match(page.text(), /准备南校宣讲讲稿与现场答疑/);
    assert.match(page.text(), /2024年10月11日/);
    assert.match(page.text(), /第 2 页/);
    assert.doesNotMatch(page.text(), /篮球赛|某同学|教师评级|绑定|编辑|个人全部时间轴/);
    assert.equal(page.host.querySelectorAll('article').length, 1);
    assert.equal(page.host.querySelector('.source-doc').getAttribute('href'), '/documents/source-doc');
    assert.ok(calls.every(call => call.options.method === 'GET'));
    assert.equal(calls[0].url.endsWith('/heritage/archives/person-a'), true);
    assert.equal(calls[0].options.headers.Authorization, 'Bearer activity-test');
    page.host.querySelector('.back-link').click();
    await wait(() => page.router.currentRoute.value.name === 'bluehub-atlas');
    assert.equal(page.router.currentRoute.value.params.orgId, 'org');
  } finally { page.stop(); }
});

test('条目不存在时显示未找到，不能回退展示第一条或完整时间轴', async () => {
  handler = () => json(response());
  const page = await detailPage('/archives/person-a/activities/missing');
  try {
    await wait(() => page.text().includes('未找到这条历史活动'));
    assert.doesNotMatch(page.text(), /准备南校宣讲|篮球赛|某同学/);
    assert.equal(page.host.querySelector('article'), null);
  } finally { page.stop(); }
});

test('权限错误清空正文，重试恢复后仍只展示所选活动', async () => {
  let forbidden = true;
  handler = () => forbidden ? json({ error: '无权查看历史档案' }, 403) : json(response());
  const page = await detailPage();
  try {
    await wait(() => page.text().includes('无权查看历史档案'));
    assert.equal(page.host.querySelector('article'), null);
    forbidden = false;
    [...page.host.querySelectorAll('button')].find(button => button.textContent === '重试').click();
    await wait(() => page.host.querySelector('.archive-activity-content'));
    assert.match(page.text(), /南校宣讲/);
    assert.doesNotMatch(page.text(), /篮球赛|无权查看历史档案/);
  } finally { page.stop(); }
});

test('切换条目后旧请求不能覆盖新活动，切换时立即隐藏旧内容', async () => {
  let resolveOld;
  handler = () => new Promise(resolve => { resolveOld = resolve; });
  const page = await detailPage();
  try {
    await wait(() => resolveOld);
    handler = () => json(response([entry('new-talk', '新校区宣讲', '新的宣讲内容')]));
    await page.router.push('/archives/person-a/activities/new-talk');
    await wait(() => page.text().includes('新的宣讲内容'));
    resolveOld(json(response()));
    await settle();
    assert.match(page.text(), /新的宣讲内容/);
    assert.doesNotMatch(page.text(), /准备南校宣讲|篮球赛/);
    let resolveNext;
    handler = () => new Promise(resolve => { resolveNext = resolve; });
    await page.router.push('/archives/person-b/activities/next-talk');
    await wait(() => resolveNext);
    assert.doesNotMatch(page.text(), /新的宣讲内容/);
    resolveNext(json(response([entry('next-talk', '下一条宣讲')])));
    await wait(() => page.text().includes('下一条宣讲'));
  } finally { page.stop(); }
});

test('权限状态变化后重新检查并清除已无权阅读的活动', async () => {
  handler = () => json(response());
  const page = await detailPage();
  try {
    await wait(() => page.host.querySelector('.archive-activity-content'));
    handler = () => json({ error: '访问权限已撤销' }, 403);
    detailModule.useHeritageSession().state.memberships = [{ id: 'changed' }];
    await wait(() => page.text().includes('访问权限已撤销'));
    assert.doesNotMatch(page.text(), /准备南校宣讲|篮球赛/);
    assert.equal(page.host.querySelector('article'), null);
  } finally { page.stop(); }
});

test('离开活动详情后的迟到错误不会改变新页面', async () => {
  let rejectRequest;
  handler = () => new Promise((_resolve, reject) => { rejectRequest = reject; });
  const page = await detailPage();
  try {
    await wait(() => rejectRequest);
    await page.router.push('/overview');
    rejectRequest(new Error('late failure'));
    await settle();
    assert.ok(page.host.querySelector('.activity-flow'));
    assert.doesNotMatch(page.text(), /暂时无法载入|late failure|无法连接服务器/);
  } finally { page.stop(); }
});

test('应用路由注册带人员和条目编号的历史活动页', () => {
  const source = readFileSync('apps/iwiki-web/src/router/index.ts', 'utf8');
  assert.match(source, /path: 'archives\/:personId\/activities\/:entryId', name: 'bluehub-archive-activity', component: \(\) => import\('@\/features\/bluehub\/BlueHubArchiveActivity.vue'\)/);
});
