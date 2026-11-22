// 学生组织传承库（/bluehub）真实流程集成测试：
// 用 esbuild 打包真实 SFC，happy-dom 挂载，fetch 指向测试内路由表。
// 锁定的行为：按角色着陆与导航、书房无上传入口与同源检索、
// 文档页“接着读一读”与认证附件下载、图谱 canViewTimeline 门槛与负责人工具、
// 个人时间轴（任职×活动强关联、三档可见性、撤回）、申请级联校验、教师评价。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const dom = new Window();
for (const name of ['window', 'document', 'localStorage', 'Node', 'Document', 'Element', 'HTMLElement', 'SVGElement', 'ShadowRoot', 'Event', 'KeyboardEvent', 'location', 'navigator', 'history']) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? dom : dom[name] });
}
const objectUrls = [];
globalThis.URL.createObjectURL = (blob) => { objectUrls.push(blob); return `blob:stub-${objectUrls.length}`; };
globalThis.URL.revokeObjectURL = () => {};
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

dom.localStorage.setItem('iwiki-token', 'isolated-front-test');

const { createApp, nextTick, h } = await import('vue');
const { createRouter, createMemoryHistory, RouterView } = await import('vue-router');
const { compileScript, parse } = await import('@vue/compiler-sfc');

// ---- 固定数据：五个平级组织 ----
const ORGS = [
  { id: 'org-turing', name: '图灵科竞协会', description: '学科竞赛与技术创新', version: 1 },
  { id: 'org-su', name: '院学生会', description: '学生自我管理与服务', version: 1 },
  { id: 'org-sports', name: '院体育队', description: '阳光体育与竞赛', version: 1 },
  { id: 'org-classes', name: '行政班', description: '年级班级共同体', version: 1 },
  { id: 'org-bluehub', name: 'Blue Hub', description: '创新实践共同体', version: 1 },
];
const DEPTS = [
  { id: 'dept-blue-tech', organizationId: 'org-bluehub', parentId: null, name: '技术部', version: 1 },
  { id: 'dept-blue-op', organizationId: 'org-bluehub', parentId: null, name: '运营部', version: 1 },
  { id: 'dept-su-outreach', organizationId: 'org-su', parentId: null, name: '外联部', version: 1 },
];
const mem = (id, role, departmentId, userId = 'u-self') => ({
  id, displayName: '张三', userId, organizationId: 'org-bluehub', departmentId, role,
  startedAt: '2026-09-01T00:00:00.000Z', endedAt: null,
});
const TEACHER_BOOT = { user: { id: 'u-teacher', name: '林老师' }, permissions: { isTeacher: true, isPlatformAdmin: false }, organizations: ORGS, departments: DEPTS, memberships: [], applications: [] };
const MEMBER_BOOT = { user: { id: 'u-self', name: '张三' }, permissions: { isTeacher: false, isPlatformAdmin: false }, organizations: ORGS, departments: DEPTS, memberships: [mem('mem-1', 'member', 'dept-blue-tech')], applications: [] };
const LEADER_BOOT = { ...MEMBER_BOOT, memberships: [mem('mem-org', 'organization_leader', null)] };
const GUEST_BOOT = { user: { id: 'u-self', name: '张三' }, permissions: { isTeacher: false, isPlatformAdmin: false }, organizations: ORGS, departments: DEPTS, memberships: [], applications: [] };

// ---- fetch 路由表 ----
let handlers = [];
const calls = [];
function on(match, reply) { handlers.push({ match, reply }); }
globalThis.fetch = async (url, options = {}) => {
  const text = String(url);
  calls.push({ url: text, options });
  for (const handler of handlers) {
    if (handler.match(text, options)) {
      const result = await handler.reply(text, options);
      const { status = 200, body = {}, headers = {} } = result;
      return {
        ok: status < 400,
        status,
        json: async () => body,
        blob: async () => (body instanceof Blob ? body : new Blob([JSON.stringify(body)], { type: 'application/json' })),
        headers: { get: (name) => headers[name.toLowerCase()] ?? null },
      };
    }
  }
  // 默认兜底：可审批申请列表按契约返回空数组，其余未匹配视为 404。
  if (text.endsWith('/applications/pending-count')) return {ok:true,status:200,json:async()=>({count:0}),headers:{get:()=>null}};
  if (text.includes('/heritage/applications') && options.method !== 'POST' && !text.includes('/decision')) return {ok:true,status:200,json:async()=>[],headers:{get:()=>null}};
  if (text.includes('/heritage/library/archives')) return {ok:true,status:200,json:async()=>[],headers:{get:()=>null}};
  return { ok: false, status: 404, json: async () => ({ error: `测试未覆盖的请求：${text}` }), blob: async () => new Blob([]), headers: { get: () => null } };
};
const json = (body, status = 200, headers = {}) => ({ status, body, headers });
const bearer = (options) => options.headers?.Authorization;
/** 每个测试开始时调用：清空路由表与请求记录，并把模块级会话单例重置回首屏状态。 */
function fresh() {
  handlers = []; calls.length = 0;
  const s = component.useHeritageSession().state;
  Object.assign(s, {
    loaded: false, loading: false, error: '', user: { id: '', name: '' },
    isTeacher: false, isPlatformAdmin: false, testAccount: false,
    realName: '', admissionYear:null, pendingApprovalCount:0,
    organizations: [], departments: [], memberships: [], applications: [], linkedProfiles: [],
    currentOrganizationId: '',
  });
}

function bootstrapHandler(payload) {
  let count = 0;
  on((url) => url.includes('/heritage/bootstrap'), () => {
    count += 1;
    return json(typeof payload === 'function' ? payload(count) : payload);
  });
  return () => count;
}

// ---- 打包真实组件 ----
const bundle = await build({
  stdin: {
    contents: [
      "export { default as Layout } from './features/bluehub/BlueHubLayout.vue';",
      "export { default as Landing } from './features/bluehub/BlueHubLanding.vue';",
      "export { default as Library } from './features/bluehub/BlueHubLibrary.vue';",
      "export { default as Document } from './features/bluehub/BlueHubDocument.vue';",
      "export { default as Organizations } from './features/bluehub/BlueHubOrganizations.vue';",
      "export { default as Activity } from './features/bluehub/BlueHubActivity.vue';",
      "export { default as Atlas } from './features/bluehub/BlueHubAtlas.vue';",
      "export { default as Person } from './features/bluehub/BlueHubPerson.vue';",
      "export { default as ArchivePerson } from './features/bluehub/BlueHubArchivePerson.vue';",
      "export { default as ArchiveDoc } from './features/bluehub/BlueHubArchiveDoc.vue';",
      "export { default as Join } from './features/bluehub/BlueHubJoin.vue';",
      "export { default as Profile } from './features/bluehub/BlueHubProfile.vue';",
      "export { default as EvaluationReport } from './features/bluehub/BlueHubEvaluationReport.vue';",
      "export { default as Evaluations } from './features/bluehub/BlueHubEvaluations.vue';",
      "export { useHeritageSession } from './features/bluehub/store.ts';",
    ].join('\n'),
    resolveDir: resolve('apps/iwiki-web/src'),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src'), '@sse/ui': resolve('apps/iwiki-web/tests/fixtures/heritage-md-stub.ts') },
  define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'sfc',
    setup(builder) {
      builder.onResolve({ filter: /^(vue|vue-router)$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
      // node 平台打包：样式只参与构建产物，不影响行为测试
      builder.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
      builder.onLoad({ filter: /\.vue$/ }, args => {
        // Windows 下 esbuild 可能给出反斜杠路径，统一后再判断，避免把依赖 Pinia 的真实面板打进测试。
        if (args.path.replace(/\\/g, '/').endsWith('/AiChatPanel.vue')) return { contents: 'export default { render: () => null }', loader: 'js' };
        const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
        return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
      });
    },
  }],
});
const component = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

async function settle() { await new Promise(r => setTimeout(r, 0)); await nextTick(); }
async function waitFor(check, label) {
  for (let i = 0; i < 150; i += 1) {
    if (check()) return;
    await new Promise(r => setTimeout(r, 20));
    await nextTick();
  }
  throw new Error(`等待超时：${label}`);
}
async function mount(path) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  const host = dom.document.createElement('div');
  dom.document.body.append(host);
  const app = createApp({ render: () => h(RouterView) }); // 生产环境 Layout 由 RouterView 挂载一次，测试同样只挂一层
  app.use(router);
  app.mount(host);
  await settle();
  return {
    host, router,
    text: () => host.textContent,
    button: label => [...host.querySelectorAll('button')].find(el => el.textContent.trim() === label),
    links: () => [...host.querySelectorAll('a')].map(a => ({ text: a.textContent.trim(), href: a.getAttribute('href') })),
    async stop() { app.unmount(); host.remove(); await settle(); },
  };
}
const routes = [
  { path: '/login', component: { render: () => null } },
  {
    path: '/bluehub', component: component.Layout,
    children: [
      { path: '', name: 'bluehub-home', component: component.Landing },
      { path: 'organizations', name: 'bluehub-organizations', component: component.Organizations },
      { path: 'atlas/:orgId?', name: 'bluehub-atlas', component: component.Atlas },
      { path: 'archives/:personId', name: 'bluehub-archive-person', component: component.ArchivePerson },
      { path: 'archives/documents/:docId', name: 'bluehub-archive-doc', component: component.ArchiveDoc },
      { path: 'library', name: 'bluehub-library', component: component.Library },
      { path: 'library/:recordId', name: 'bluehub-document', component: component.Document },
      { path: 'activities/:activityId', name: 'bluehub-activity', component: component.Activity },
      { path: 'people/:userId', name: 'bluehub-person', component: component.Person },
      { path: 'join', name: 'bluehub-join', component: component.Join },
      { path: 'profile', name: 'bluehub-profile', component: component.Profile },
      { path: 'evaluations', name: 'bluehub-evaluations', component: component.Evaluations },
      { path: 'evaluations/reports', name: 'bluehub-evaluation-reports', component: component.EvaluationReport },
      { path: 'evaluations/reports/:reportId', name: 'bluehub-evaluation-report', component: component.EvaluationReport },
      { path: 'admin/roles', name: 'bluehub-admin-roles', component: { render: () => null } },
    ],
  },
];
const setInput = (el, value) => { el.value = value; el.dispatchEvent(new dom.Event('input', { bubbles: true })); };
const setSelect = (el, value) => { el.value = value; el.dispatchEvent(new dom.Event('change', { bubbles: true })); };

test('每种身份都有个人主页入口', async () => {
  for (const payload of [TEACHER_BOOT, MEMBER_BOOT, LEADER_BOOT, GUEST_BOOT]) {
    fresh(); bootstrapHandler(payload);
    const page = await mount('/bluehub/join');
    try {
      await waitFor(() => page.host.querySelector('.bh-rail a'), '导航载入');
      const nav = [...page.host.querySelectorAll('.bh-rail a')].map(a => a.textContent.trim());
      assert.equal(nav.at(-1), '个人主页', '所有身份的个人主页放在导航最后');
      assert.equal(page.host.querySelector('.bh-header select'), null, '页头不出现全局组织切换');
    } finally { await page.stop(); }
  }
});

test('个人主页列出多份任职，退出先确认且只提交选中的任职', async () => {
  fresh(); bootstrapHandler({...MEMBER_BOOT,memberships:[mem('mem-1','member','dept-blue-tech'),mem('mem-2','department_leader','dept-blue-op')]});
  on(url => url.endsWith('/heritage/profile'), () => json({realName:'张三',memberships:[mem('mem-1','member','dept-blue-tech'),mem('mem-2','department_leader','dept-blue-op')],applications:[]}));
  let departed = '';
  on((url,options) => url.includes('/memberships/') && url.endsWith('/leave') && options.method==='POST', url => {departed=url;return json({id:'leave-1',kind:'leave',status:'pending'});});
  const page = await mount('/bluehub/profile?view=leave');
  try {
    await waitFor(() => page.host.querySelectorAll('[data-leave-membership]').length===2,'两份任职');
    page.host.querySelector('[data-leave-membership="mem-2"]').click();
    await settle();
    assert.equal(departed,'','确认前不发送退出申请');
    assert.match(page.text(),/权限/);
    [...dom.document.querySelectorAll('dialog button')].find(button=>button.textContent.trim()==='确认申请退出').click();
    await waitFor(() => departed,'提交退出');
    assert.match(departed,/memberships\/mem-2\/leave$/);
    assert.ok(!calls.some(c=>c.url.includes('/memberships/mem-1/leave')));
  } finally {await page.stop();}
});

test('加入组织强制实名，不能把账号名作为空姓名的默认值提交', async () => {
  fresh(); bootstrapHandler(GUEST_BOOT);
  let posted = false;
  on((url, options) => /\/heritage\/applications$/.test(url) && options.method === 'POST', () => { posted = true; return json({}); });
  const page = await mount('/bluehub/join');
  try {
    await waitFor(() => page.host.querySelector('.join-form select option[value="org-bluehub"]'), '组织可选');
    setSelect(page.host.querySelector('.join-form select'), 'org-bluehub');
    await settle();
    page.host.querySelector('.join-form form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    assert.equal(posted, false, '空真实姓名不能发出申请');
    assert.match(page.text(), /请填写真实姓名/);
  } finally { await page.stop(); }
});

test('教师登录默认落在“所有组织”，导航含评测与角色引导', async () => {
  fresh();  bootstrapHandler(TEACHER_BOOT);
  const page = await mount('/bluehub');
  try {
    await waitFor(() => page.router.currentRoute.value.path === '/bluehub/organizations', '教师着陆到所有组织');
    const nav = [...page.host.querySelectorAll('.bh-rail a')].map(a => a.textContent.trim());
    assert.deepEqual(nav, ['所有组织', '传承书房', '评测记录', '个人主页']);
    assert.ok(calls.some(call => call.url.includes('/heritage/bootstrap') && bearer(call.options) === 'Bearer isolated-front-test'));
  } finally { await page.stop(); }
});

test('普通成员默认落在传承书房：无上传入口、组织/部门/标签/检索都走服务端', async () => {
  fresh();  bootstrapHandler(MEMBER_BOOT);
  const libraryRecords = [
    { tags: ['招新'], id: 'rec-a', userId: 'u-self', membershipId: 'mem-1', activityId: 'act-1', organizationId: 'org-bluehub', departmentId: 'dept-blue-tech', title: '摊位搭建记录', content: '', reflection: '', visibility: 'public', createdAt: '2026-10-01T10:00:00.000Z', updatedAt: '2026-10-02T10:00:00.000Z', deletedAt: null, version: 1, authorName: '张三', activityTitle: '纳新宣讲', canManage: true, files: [] },
    { tags: ['值班'], id: 'rec-b', userId: 'u-peer', membershipId: 'mem-9', activityId: 'act-1', organizationId: 'org-bluehub', departmentId: null, title: '值班安排总结', content: '', reflection: '排班经验', visibility: 'public', createdAt: '2026-10-03T10:00:00.000Z', updatedAt: '2026-10-03T10:00:00.000Z', deletedAt: null, version: 1, authorName: '李四', activityTitle: '纳新宣讲', canManage: false, files: [] },
  ];
  const libraryCalls = [];
  on(url => /\/heritage\/library(?:\?|$)/.test(url), (url) => { libraryCalls.push(url); return json(libraryRecords); });
  const page = await mount('/bluehub/library');
  try {
    await waitFor(() => page.host.querySelectorAll('.document-card').length === 2, '书房两张卡片');
    assert.equal(page.router.currentRoute.value.path, '/bluehub/library');
    // PRD：书房不提供任何上传入口，资料只来自时间轴。
    assert.ok(!page.button('上传'), '书房不得出现上传按钮');
    assert.ok(!/上传/.test(page.text()), '书房页面不应出现上传文案');
    // 五个平级组织 tab 齐全
    const orgTabs = [...page.host.querySelectorAll('.category-tabs button')].map(b => b.textContent.trim());
    for (const name of ['全部组织', '图灵科竞协会', '院学生会', '院体育队', '行政班', 'Blue Hub']) assert.ok(orgTabs.some(t => t.startsWith(name)), `缺少组织 tab：${name}`);
    // 标签云来自已载入记录，点击即按该标签向服务端筛选
    const tagButton = [...page.host.querySelectorAll('.tag-cloud button')].find(b => b.textContent.trim() === '招新');
    assert.ok(tagButton, '标签云应包含记录标签');
    tagButton.click();
    await waitFor(() => calls.some(c => c.url.includes('/heritage/library') && c.url.includes('tag=')), '标签筛选请求');
    assert.ok(calls.some(c => c.url.includes('/heritage/library') && c.url.includes(encodeURIComponent('招新'))));
    // 检索防抖后携带 search 参数（服务端筛选）
    const searchInput = page.host.querySelector('.library-search input');
    setInput(searchInput, '摊位');
    await new Promise(r => setTimeout(r, 500));
    await nextTick();
    assert.ok(libraryCalls.some(url => url.includes('search=') && url.includes(encodeURIComponent('摊位'))), '检索应透传 search 参数');
  } finally { await page.stop(); }
});

test('书房合并策划案与公开记录，保留文稿入口和组织/部门/全文检索，复盘池不混入策划案', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT);
  const doc = {id:'source-doc',organizationId:'org-bluehub',departmentId:'dept-blue-tech',title:'迎新策划',fileName:'迎新.docx',fileKind:'docx',sha256:'a'.repeat(64),sizeBytes:100,note:'',createdAt:'2026-10-10T00:00:00Z',citedEntries:2};
  on(url => url.includes('/heritage/library/archives'), () => json([doc]));
  on(url => /\/heritage\/library(?:\?|$)/.test(url), () => json([{id:'live-record',title:'迎新总结',organizationId:'org-bluehub',departmentId:null,authorName:'张三',activityTitle:'迎新',tags:[],files:[],updatedAt:'2026-10-11T00:00:00Z'}]));
  on(url => url.includes('/heritage/reflections'), () => json([]));
  const page = await mount('/bluehub/library');
  try {
    await waitFor(() => page.host.querySelectorAll('.document-card').length === 2, '历史策划案与新记录一起进入书房');
    const archiveLink = page.links().find(link => link.text.includes('迎新策划') && link.href.includes('/archives/documents/source-doc'));
    assert.ok(archiveLink, '策划案应跳到同一份现有文稿');
    assert.ok(archiveLink.href.includes('from=library'));
    assert.ok(page.text().includes('组织内可见'));
    assert.ok(page.links().some(link => link.href.includes('/library/live-record')));
    await page.router.replace('/bluehub/library?org=org-bluehub&dept=dept-blue-tech&tag='+encodeURIComponent('策划案'));
    await settle();
    setInput(page.host.querySelector('.library-search input'),'舞台');
    await new Promise(resolve => setTimeout(resolve,450)); await settle();
    const request = calls.findLast(call => call.url.includes('/heritage/library/archives'));
    const params = new URL(request.url,'http://localhost').searchParams;
    assert.equal(params.get('organizationId'),'org-bluehub');
    assert.equal(params.get('departmentId'),'dept-blue-tech');
    assert.equal(params.get('tag'),'策划案');
    assert.equal(params.get('search'),'舞台');
    assert.equal(bearer(request.options),'Bearer isolated-front-test');
    assert.equal(new URL(page.links().find(link=>link.href.includes('/archives/documents/source-doc')).href,'http://localhost').searchParams.get('search'),'舞台');
    const archiveCalls = calls.filter(call => call.url.includes('/heritage/library/archives')).length;
    await page.router.replace('/bluehub/library?pool=reflection'); await settle();
    assert.equal(page.host.querySelectorAll('.document-card').length,0);
    assert.equal(calls.filter(call => call.url.includes('/heritage/library/archives')).length,archiveCalls);
  } finally { await page.stop(); }
});

test('书房权限刷新后清空旧资料并忽略较早的搜索响应', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT);
  let release;
  on(url => url.includes('/heritage/library/archives'), url => url.includes('search=') ? new Promise(resolve => {release=resolve;}) : json([{id:'old-doc',title:'内部策划',organizationId:'org-bluehub',departmentId:null,fileName:'a.docx',createdAt:'2026-10-10',citedEntries:1}]));
  on(url => /\/heritage\/library(?:\?|$)/.test(url), () => json([]));
  const page = await mount('/bluehub/library');
  try {
    await waitFor(() => page.text().includes('内部策划'),'原权限资料');
    setInput(page.host.querySelector('.library-search input'),'旧查询');
    await waitFor(() => release,'等待中的搜索');
    handlers=[];
    bootstrapHandler(GUEST_BOOT);
    on(url => url.includes('/heritage/library'), () => json([]));
    await component.useHeritageSession().loadSession(); await settle();
    release(json([{id:'stale-doc',title:'过期权限结果',organizationId:'org-bluehub',departmentId:null,fileName:'old.docx',createdAt:'2026-10-10',citedEntries:1}]));
    await settle();
    assert.ok(!page.text().includes('内部策划'));
    assert.ok(!page.text().includes('过期权限结果'));
  } finally { await page.stop(); }
});

test('书房返回链接恢复全文搜索，文稿页在撤权后清空正文并重新判权', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT);
  let permitted=true;
  on(url=>url.includes('/heritage/archives/documents/guarded'),()=>permitted
    ? json({id:'guarded',organizationId:'org-bluehub',departmentId:null,title:'内部策划',fileName:'策划.docx',content:'组织内部正文',fileKind:'docx',sizeBytes:10,note:'',createdAt:'2026-10-10',citations:[]})
    : json({error:'加入组织后可查看组织资料'},403));
  on(url=>url.includes('/heritage/library'),()=>json([]));
  const page=await mount('/bluehub/archives/documents/guarded?from=library&org=org-bluehub&search='+encodeURIComponent('舞台'));
  try {
    await waitFor(()=>page.text().includes('组织内部正文'),'原文稿');
    const back=page.links().find(link=>link.text==='← 返回传承书房');
    assert.equal(new URL(back.href,'http://localhost').searchParams.get('search'),'舞台');
    permitted=false;
    handlers=handlers.filter(handler=>!handler.match('/heritage/bootstrap',{}));
    bootstrapHandler(GUEST_BOOT);
    await component.useHeritageSession().loadSession(); await settle();
    assert.ok(!page.text().includes('组织内部正文'));
    assert.ok(page.text().includes('这份策划案暂不对你开放'));
    await page.router.push(back.href); await settle();
    await waitFor(()=>page.host.querySelector('.library-search input'),'返回书房搜索框');
    assert.equal(page.host.querySelector('.library-search input').value,'舞台');
    assert.ok(calls.some(call=>call.url.includes('/heritage/library/archives') && call.url.includes('search='+encodeURIComponent('舞台'))));
  } finally {await page.stop();}
});

test('空搜索结果点击查看全部会清空搜索词和服务端筛选', async () => {
  fresh(); bootstrapHandler(MEMBER_BOOT);
  on(url=>url.includes('/heritage/library'),()=>json([]));
  const page=await mount('/bluehub/library');
  try {
    await waitFor(()=>page.button('查看全部'),'空书房');
    setInput(page.host.querySelector('.library-search input'),'不存在');
    await waitFor(()=>calls.some(call=>call.url.includes('search='+encodeURIComponent('不存在'))),'空搜索');
    await waitFor(()=>page.button('查看全部'),'空搜索结果按钮');
    page.button('查看全部').click(); await settle();
    await waitFor(()=>page.host.querySelector('.library-search input').value==='','清空搜索输入');
    await waitFor(()=>calls.findLast(call=>call.url.includes('/heritage/library/archives'))?.url.includes('search=')===false,'清空服务端搜索');
    assert.equal(page.router.currentRoute.value.query.search,undefined);
  } finally {await page.stop();}
});

test('文稿撤权后的403不能被旧权限的延迟正文覆盖', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT);
  let release;
  let allowed=true;
  on(url=>url.includes('/heritage/archives/documents/pending'),()=>allowed
    ? new Promise(resolve=>{release=resolve;}) : json({error:'加入组织后可查看组织资料'},403));
  const page=await mount('/bluehub/archives/documents/pending?from=library');
  try {
    await waitFor(()=>release,'旧权限请求在途');
    allowed=false;
    handlers=handlers.filter(handler=>!handler.match('/heritage/bootstrap',{}));
    bootstrapHandler(GUEST_BOOT);
    await component.useHeritageSession().loadSession(); await settle();
    assert.ok(page.text().includes('这份策划案暂不对你开放'));
    release(json({id:'pending',title:'不应再显示',content:'旧权限内部正文',organizationId:'org-bluehub',departmentId:null,fileName:'a.docx',fileKind:'docx',sizeBytes:10,createdAt:'2026-10-10',citations:[]}));
    await settle();
    assert.ok(page.text().includes('这份策划案暂不对你开放'));
    assert.ok(!page.text().includes('旧权限内部正文'));
  } finally {await page.stop();}
});

test('文档页：元信息、全文、附件认证下载，右侧栏只有“接着读一读”', async () => {
  fresh();  bootstrapHandler(MEMBER_BOOT);
  const record = {
    tags: ['迎新'], id: 'rec-1', userId: 'u-self', membershipId: 'mem-1', activityId: 'act-1', organizationId: 'org-bluehub', departmentId: 'dept-blue-tech',
    title: '迎新技术支持复盘', content: '正文第一段：现场联调。', reflection: '沉淀了值班表模板', visibility: 'public',
    createdAt: '2026-10-01T10:00:00.000Z', updatedAt: '2026-10-02T10:00:00.000Z', deletedAt: null, version: 2, authorName: '张三', activityTitle: '迎新周', canManage: true,
    files: [
      { id: 'file-1', recordId: 'rec-1', name: '封面.png', sizeBytes: 12345, createdAt: '2026-10-01T10:00:00.000Z' },
      { id: 'file-2', recordId: 'rec-1', name: '值班表.pdf', sizeBytes: 54321, createdAt: '2026-10-01T10:00:00.000Z' },
    ],
  };
  const related = [
    { ...record, id: 'rec-2', title: '另一篇迎新记录', files: [] },
    { ...record, id: 'rec-3', title: '第三篇', files: [] },
  ];
  on(url => url.includes('/heritage/records/rec-1'), () => json(record));
  on(url => url.includes('/heritage/library'), () => json(related));
  // 服务端恒以 octet-stream 返回附件；首图靠文件头魔数识别，桩数据同样不带 image/* 类型。
  const fileBlobs = {
    'file-1': new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])], { type: 'application/octet-stream' }),
    'file-2': new Blob(['%PDF-1.7'], { type: 'application/octet-stream' }),
  };
  on(url => /\/heritage\/files\/file-\d/.test(url), (url) => json(
    fileBlobs[url.endsWith('file-1') ? 'file-1' : 'file-2'], 200,
    { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(url.endsWith('file-1') ? '封面.png' : '值班表.pdf')}` },
  ));
  const page = await mount('/bluehub/library/rec-1');
  try {
    await waitFor(() => page.text().includes('迎新技术支持复盘'), '文档标题');
    assert.ok(page.text().includes('正文第一段：现场联调。'), '安全 Markdown 渲染正文');
    assert.ok(page.text().includes('复盘成果'), '复盘成果独立小节');
    // 右侧栏：只允许预览 + 接着读一读，没有旧版右栏
    const aside = page.host.querySelector('.reading-aside');
    const sections = [...aside.querySelectorAll(':scope > section')].map(s => s.className);
    assert.ok(sections.every(name => name.includes('related-reading')), `右侧栏只能有相关阅读区块，实际：${sections.join(',')}`);
    assert.ok(page.text().includes('接着读一读'));
    assert.equal(page.host.querySelectorAll('.related-reading a').length >= 2, true, '接着读一读至少两条');
    // 图片附件：认证 fetch → Blob URL 预览
    await waitFor(() => objectUrls.length >= 1 && page.host.querySelector('.preview-box img'), '首图预览');
    const fileCalls = calls.filter(c => /\/heritage\/files\/file-1/.test(c.url));
    assert.ok(fileCalls.length && bearer(fileCalls[0].options) === 'Bearer isolated-front-test', '附件必须携带认证');
    // 其余附件：认证下载按钮
    const pdfRow = [...page.host.querySelectorAll('.file-row')].find(b => b.textContent.includes('值班表.pdf'));
    pdfRow.click();
    await new Promise(r => setTimeout(r, 30));
    await nextTick();
    assert.ok(calls.some(c => /\/heritage\/files\/file-2/.test(c.url) && bearer(c.options) === 'Bearer isolated-front-test'), '第二个附件经认证下载');
    assert.ok(objectUrls.length >= 2, '下载走 Blob URL');
  } finally { await page.stop(); }
});

test('所有组织总览也计入账号为空的人员', async () => {
  fresh();bootstrapHandler(TEACHER_BOOT);
  for(const org of ORGS) on(url=>url.endsWith('/heritage/organizations/'+org.id),()=>json({organization:org,departments:[],members:[],rosterCount:org.id==='org-turing'?4:0}));
  const page=await mount('/bluehub/organizations');
  try {
    await waitFor(()=>page.host.querySelector('.orgs-card'),'组织概览');
    const card=[...page.host.querySelectorAll('.orgs-card')].find(c=>c.textContent.includes('图灵科竞协会'));
    assert.equal(card.querySelector('dd').textContent,'4');
  } finally{await page.stop();}
});

test('未绑定人员进入直属部门后显示岗位并进入原时间轴', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT);
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({ organization: ORGS[4], departments: DEPTS.filter(d => d.organizationId === 'org-bluehub'), members: [] }));
  on(url => url.includes('/heritage/archives?'), () => json([{id:'archive-1',name:'历史张同学',organizationId:'org-bluehub',departmentId:'dept-blue-tech',contextLabel:'文体部负责人（推定）',roleTitle:'文体部负责人（推定）',termLabel:'2024—2025学年',linkedUserId:null,canViewTimeline:true,version:1,recordCount:2}]));
  const page = await mount('/bluehub/atlas/org-bluehub');
  try {
    await waitFor(() => page.host.querySelector('[aria-label="进入 技术部"]'), '直属部门');
    assert.ok(!page.text().includes('历史张同学'), '组织页不展开部门成员');
    page.host.querySelector('[aria-label="进入 技术部"]').click();
    await waitFor(() => page.text().includes('历史张同学'), '进入后加载历史档案');
    assert.doesNotMatch(page.text(), /推定/);
    assert.match(page.text(), /1 位直属人员/);
    const chip = page.host.querySelector('.scope-panel .member-chip');
    chip.click(); await nextTick();
    assert.match(page.host.querySelector('.graph-inspector').textContent, /文体部负责人/);
    assert.match(page.host.querySelector('.graph-inspector').textContent, /2024—2025学年/);
    assert.ok(page.links().some(l=>l.href.includes('/archives/archive-1')), '使用既有档案时间轴');
    setInput(page.host.querySelector('input[type=search]'),'历史张同学'); await nextTick();
    assert.ok(page.host.querySelector('.scope-panel .member-chip'), '搜索直属姓名');
    setInput(page.host.querySelector('input[type=search]'),'2024—2025学年'); await nextTick();
    assert.ok(page.host.querySelector('.scope-panel .member-chip'), '搜索直属档案任期');
    assert.ok(!calls.some(c => c.options.method === 'POST'));
  } finally { await page.stop(); }
});

test('图谱逐级进入部门，路径返回祖先且保留当前部门结构操作', async () => {
  fresh(); bootstrapHandler(LEADER_BOOT);
  const departments=[
    {id:'presidium',organizationId:'org-bluehub',parentId:null,name:'主席团',version:1},
    {id:'tech',organizationId:'org-bluehub',parentId:'presidium',name:'技术部',version:1},
    {id:'op',organizationId:'org-bluehub',parentId:'presidium',name:'运营部',version:1},
    {id:'dev',organizationId:'org-bluehub',parentId:'tech',name:'开发组',version:1},
  ];
  on(url=>url.includes('/heritage/organizations/org-bluehub'),()=>json({organization:ORGS[4],departments,members:[{...mem('dev-member','member','dev'),name:'开发同学',canViewTimeline:true}]}));
  on(url=>url.includes('/heritage/archives?'),()=>json([]));
  const page=await mount('/bluehub/atlas/org-bluehub');
  try {
    await waitFor(()=>page.host.querySelector('[data-department-id="presidium"]'),'主席团直属节点');
    assert.ok(!page.host.querySelector('[data-department-id="tech"]'));
    assert.ok(!page.text().includes('开发同学'));
    page.host.querySelector('[aria-label="进入 主席团"]').click();
    await waitFor(()=>page.host.querySelector('[data-department-id="tech"]'),'下一级部门');
    assert.ok(page.host.querySelector('[data-department-id="op"]'));
    assert.ok(!page.host.querySelector('[data-department-id="dev"]'));
    page.button('进入编辑模式').click(); await nextTick();
    assert.ok(page.host.querySelector('[aria-label="重命名 技术部"]'));
    page.host.querySelector('[aria-label="进入 技术部"]').click();
    await waitFor(()=>page.host.querySelector('[data-department-id="dev"]'),'开发组直属节点');
    assert.equal(page.host.querySelectorAll('[aria-label="组织层级路径"] a').length,2);
    page.host.querySelector('[aria-label="进入 开发组"]').click();
    await waitFor(()=>page.text().includes('开发同学'),'直属成员');
    page.host.querySelector('.member-chip').click(); await nextTick();
    assert.match(page.host.querySelector('.graph-inspector').textContent,/开发同学/);
    const ancestor=[...page.host.querySelectorAll('[aria-label="组织层级路径"] a')].find(a=>a.textContent==='主席团');
    ancestor.click(); await waitFor(()=>page.router.currentRoute.value.query.department==='presidium');
    assert.ok(!page.text().includes('开发同学'));
  } finally {await page.stop();}
});

test('图谱保留每条任职与档案足迹，不暴露集市身份或账号绑定入口', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT);
  const profile={id:'profile-1',name:'历史实名',organizationId:'org-bluehub',departmentId:'dept-blue-tech',roleTitle:'技术部负责人',termLabel:'2024—2025学年',contextLabel:'技术负责人',linkedUserId:'opaque-person',linkedUserName:'不应显示的集市昵称',canViewTimeline:true,version:1,recordCount:3};
  on(url=>url.includes('/heritage/organizations/org-bluehub'),()=>json({organization:ORGS[4],departments:DEPTS.filter(d=>d.organizationId==='org-bluehub'),members:[{...mem('existing','department_leader','dept-blue-tech','opaque-person'),name:'正式实名',canViewTimeline:true},{...mem('second','member','dept-blue-tech','opaque-person'),name:'正式实名',canViewTimeline:true}]}));
  on(url=>url.includes('/heritage/archives?'),()=>json([profile]));
  const page=await mount('/bluehub/atlas/org-bluehub?department=dept-blue-tech');
  try {
    await waitFor(()=>page.host.querySelectorAll('[data-member-id]').length===3,'独立任职及档案');
    page.host.querySelector('[data-member-id="profile-1"]').click(); await nextTick();
    assert.ok(!page.text().includes('不应显示的集市昵称'));
    assert.ok(!page.button('绑定账号'));
    assert.ok(page.links().some(l=>l.href.includes('/archives/profile-1')),'保留原档案时间轴');
    page.host.querySelector('[data-member-id="second"]').click(); await nextTick();
    const link=page.links().find(l=>l.href.includes('/people/opaque-person'));
    assert.equal(new URL(link.href,'http://test').searchParams.get('membership'),'second','个人足迹指向选中的任职');
    assert.ok(!calls.some(c=>c.url.includes('/accounts')||c.url.includes('/binding')||c.url.includes('/admin/grants')));
  } finally {await page.stop();}
});

test('图谱对非成员返回 403：给出申请加入出口，不展示任何成员', async () => {
  fresh();  bootstrapHandler(GUEST_BOOT);
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({ error: '仅本组织成员、指导教师与平台管理员可以查看' }, 403));
  const page = await mount('/bluehub/atlas/org-bluehub');
  try {
    await waitFor(() => page.text().includes('这份图谱暂不对你开放'), '403 提示');
    assert.ok(page.links().some(link => link.href.includes('/bluehub/join')), '提供申请加入出口');
    assert.equal(page.host.querySelectorAll('.member-chip').length, 0, '不得渲染任何成员');
  } finally { await page.stop(); }
});

test('成员足迹仅展示工作内容和日期，清除推断及未完成说明，保留来源', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT);
  on(url => url.includes('/heritage/archives/archive-1'), () => json({
    person:{id:'archive-1',name:'历史张同学',organizationId:'org-bluehub',departmentId:null,contextLabel:'文体部负责人（推定）｜2024—2025学年（任期推定）'},
    entries:[{id:'entry-1',date:null,dateLabel:'2024年秋（推定）',evidenceKind:'planned',title:'筹备计划（推定）',content:'负责海报。\n这是策划安排，未据此确认已经执行或完成。\n\n任期判断：根据同届材料推定。',sources:[{file:'策划.docx',sha256:'a'.repeat(64),locator:'第2节分工表'}]}],
  }));
  const page=await mount('/bluehub/archives/archive-1');
  try {
    await waitFor(()=>page.text().includes('历史张同学的时间轴'),'未绑定时间轴');
    assert.doesNotMatch(page.text(),/推定|未据此|未确认|待确认|任期判断/);
    assert.match(page.text(),/负责海报/);
    assert.match(page.text(),/2024年秋/);
    assert.match(page.text(),/第2节分工表/);
    assert.ok(!page.host.querySelector('time'));
    assert.ok(!page.host.querySelector('input,textarea,form'));
    assert.ok(!calls.some(c=>c.options.method==='POST'));
  } finally {await page.stop();}
});

test('档案来源一键跳转策划案文稿：正文、出处与认证原件下载', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT);
  on(url => url.includes('/heritage/archives/archive-1'), () => json({
    person:{id:'archive-1',name:'历史张同学',organizationId:'org-bluehub',departmentId:null,contextLabel:'文体部负责人'},
    entries:[{id:'entry-1',date:null,dateLabel:'2024年秋',evidenceKind:'planned',title:'筹备计划',content:'负责海报。',sources:[{file:'文体部/院运会策划.docx',sha256:'a'.repeat(64),locator:'第2节分工表',documentId:'doc-1'}]}],
  }));
  on(url => url.includes('/heritage/archives/documents/doc-1/original'), () => json(
    new Blob([new Uint8Array([1,2,3])], { type: 'application/octet-stream' }), 200,
    { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent('院运会策划.docx')}` },
  ));
  on(url => url.includes('/heritage/archives/documents/doc-1'), () => json({
    id:'doc-1',organizationId:'org-bluehub',departmentId:null,title:'2024院运会策划书',content:'# 流程\n\n开幕后按项目推进。',fileKind:'docx',fileName:'文体部/院运会策划.docx',sha256:'a'.repeat(64),sizeBytes:3,note:'整理自原件',createdAt:'2026-10-18T08:00:00.000Z',citedEntries:1,
    citations:[{entryId:'entry-1',title:'筹备计划',date:null,dateLabel:'2024年秋',personId:'archive-1',personName:'历史张同学',locator:'第2节分工表'}],
  }));
  const page=await mount('/bluehub/archives/archive-1');
  try {
    await waitFor(()=>page.text().includes('历史张同学的时间轴'),'时间轴');
    const jump=page.links().find(l=>l.text.includes('打开策划案文稿'));
    assert.ok(jump,'有文稿跳转链接');
    assert.match(jump.href,/\/bluehub\/archives\/documents\/doc-1$/);
    await page.router.push(jump.href);
    await settle();
    await waitFor(()=>page.text().includes('2024院运会策划书'),'文稿页');
    assert.match(page.text(),/开幕后按项目推进/);
    assert.match(page.text(),/整理自原件/);
    assert.match(page.text(),/见於成员时间轴/);
    assert.ok(page.links().some(l=>l.href.includes('/bluehub/archives/archive-1')),'出处回链到成员时间轴');
    const dl=[...page.host.querySelectorAll('button')].find(b=>b.textContent.includes('下载原文件'));
    dl.click();
    await waitFor(()=>calls.some(c=>c.url.includes('/archives/documents/doc-1/original') && bearer(c.options)==='Bearer isolated-front-test'),'原件认证下载');
    await page.router.replace('/bluehub/archives/documents/doc-1?from=library&org=org-bluehub&dept=dept-blue-tech&tag='+encodeURIComponent('策划案'));
    await settle();
    const back=page.links().find(link=>link.text==='← 返回传承书房');
    assert.ok(back);
    const backQuery=new URL(back.href,'http://localhost').searchParams;
    assert.equal(backQuery.get('org'),'org-bluehub');
    assert.equal(backQuery.get('dept'),'dept-blue-tech');
    assert.equal(backQuery.get('tag'),'策划案');
    assert.ok(page.links().some(link=>link.href.includes('/bluehub/archives/archive-1')),'保留时间轴回链');
  } finally { await page.stop(); }
});

test('档案评级：教师右上角一键评级，成员只读查看结果', async () => {
  const timeline = () => json({
    person:{id:'archive-1',name:'历史张同学',organizationId:'org-bluehub',departmentId:null,contextLabel:'文体部负责人'},
    entries:[{id:'entry-1',date:null,dateLabel:'2024年秋',evidenceKind:'planned',title:'筹备计划',content:'负责海报。',sources:[{file:'文体部/院运会策划.docx',sha256:'a'.repeat(64),locator:'第2节分工表'}]}],
  });
  // 教师流程：先空态，评级后回显（评价 stub 须先于时间轴注册，避免子串误匹配）。
  fresh(); bootstrapHandler(TEACHER_BOOT);
  on((url,opts) => url.includes('/heritage/archives/archive-1/evaluation') && opts.method === 'GET', () => json({ canRate: true, mine: null, evaluations: [] }));
  on((url,opts) => url.includes('/heritage/archives/archive-1/evaluation') && opts.method === 'POST', (url,opts) => {
    const { rating } = JSON.parse(opts.body);
    const mine = { rating, comment: '', teacherId: 'u-teacher', teacherName: '林老师', updatedAt: '2026-10-18T00:00:00.000Z' };
    return json({ canRate: true, mine, evaluations: [mine] });
  });
  on(url => url.includes('/heritage/archives/archive-1'), timeline);
  const page = await mount('/bluehub/archives/archive-1');
  try {
    await waitFor(() => page.text().includes('历史张同学的时间轴'), '时间轴');
    const ratingSelect = page.host.querySelector('select[aria-label="给 历史张同学 评级"]');
    assert.ok(ratingSelect, '教师看到评级入口');
    assert.deepEqual([...ratingSelect.options].filter(option => option.value).map(option => option.value), ['优秀', '称职', '不称职'], '三档评级齐全');
    setSelect(ratingSelect, '称职');
    await waitFor(() => ratingSelect.value === '称职' && page.text().includes('称职 · 林老师'), '评级回显');
    assert.match(page.text(), /教师评级/);
    const rated = calls.find(c => c.url.includes('/evaluation') && c.options.method === 'POST');
    assert.equal(JSON.parse(rated.options.body).rating, '称职');
    assert.equal(bearer(rated.options), 'Bearer isolated-front-test');
  } finally { await page.stop(); }
  // 成员流程：只读展示教师评级，没有评级入口，也不产生 POST。
  fresh(); bootstrapHandler(MEMBER_BOOT);
  on((url,opts) => url.includes('/heritage/archives/archive-1/evaluation') && opts.method === 'GET', () => json({ canRate: false, mine: null, evaluations: [{ rating: '优秀', comment: '', teacherId: 'u-teacher', teacherName: '林老师', updatedAt: '2026-10-18T00:00:00.000Z' }] }));
  on(url => url.includes('/heritage/archives/archive-1'), timeline);
  const viewer = await mount('/bluehub/archives/archive-1');
  try {
    await waitFor(() => viewer.text().includes('教师评级'), '成员看到评级结果');
    assert.match(viewer.text(), /优秀 · 林老师/);
    assert.ok(!viewer.host.querySelector('.archive-rating-label select'), '非教师无评级入口');
    assert.ok(!calls.some(c => c.options.method === 'POST'), '查看评级不产生写入');
  } finally { await viewer.stop(); }
});

test('图谱普通成员：可见简介，但无权者不出现“查看个人足迹”按钮', async () => {
  fresh();  bootstrapHandler(MEMBER_BOOT);
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({
    organization: ORGS[4],
    departments: DEPTS.filter(d => d.organizationId === 'org-bluehub'),
    members: [
      { ...MEMBER_BOOT.memberships[0], name: '张三', canViewTimeline: false },
      { ...mem('mem-9', 'member', 'dept-blue-op', 'u-peer'), name: '李四', canViewTimeline: true },
    ],
  }));
  const page = await mount('/bluehub/atlas/org-bluehub?department=dept-blue-tech');
  try {
    await waitFor(() => page.host.querySelectorAll('.member-chip').length === 1, '图谱成员节点');
    const own = [...page.host.querySelectorAll('.member-chip')].find(el => el.textContent.includes('张三'));
    own.click();
    await nextTick();
    await waitFor(() => page.text().includes('完整个人足迹需要相应查看权限'), '无权提示');
    assert.ok(!page.button('查看个人足迹'), 'canViewTimeline=false 不得出现足迹按钮');
    await page.router.push('/bluehub/atlas/org-bluehub?department=dept-blue-op');
    await waitFor(()=>page.text().includes('李四'),'进入同级部门');
    const peer = [...page.host.querySelectorAll('.member-chip')].find(el => el.textContent.includes('李四'));
    peer.click();
    await nextTick();
    await waitFor(() => page.host.textContent.includes('查看个人足迹'), '有权者出现足迹按钮');
    assert.ok(page.links().some(link => link.href.includes('/bluehub/people/u-peer')), '足迹按钮指向真实成员页');
    assert.equal(page.host.querySelectorAll('.approval-inbox').length, 0, '普通成员看不到审批台');
  } finally { await page.stop(); }
});

test('组织负责人：保留结构维护工具，图谱不再承载审批操作', async () => {
  fresh();  bootstrapHandler(LEADER_BOOT);
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({
    organization: ORGS[4],
    departments: DEPTS.filter(d => d.organizationId === 'org-bluehub'),
    members: [{ ...LEADER_BOOT.memberships[0], name: '王组织', canViewTimeline: true }],
  }));
  const decisions = [];
  on((url, options) => url.includes('/heritage/applications') && options.method === 'GET', () => json([
    { applicantName: '赵新', id: 'app-1', userId: 'u-new', organizationId: 'org-bluehub', departmentId: 'dept-blue-tech', role: 'member', status: 'pending', createdAt: '2026-10-10T08:00:00.000Z', decidedBy: null, version: 3 },
  ]));
  on((url, options) => url.includes('/applications/app-1/decision'), (url, options) => {
    decisions.push(JSON.parse(options.body));
    return json({ status: 'approved' });
  });
  const page = await mount('/bluehub/atlas/org-bluehub');
  try {
    await waitFor(() => page.host.querySelectorAll('[data-member-id]').length === 1, '图谱渲染');
    assert.equal(page.host.querySelectorAll('.dept-tools').length,0,'浏览模式不显示编辑工具');
    page.button('进入编辑模式').click(); await nextTick();
    // 负责人结构维护工具
    assert.ok(page.host.querySelector('.scope-root button'), '组织方块内可新增子部门');
    assert.ok([...page.host.querySelectorAll('.dept-tools button')].some(b => b.textContent.includes('新增子部门')), '可新增子部门');
    for (const tool of ['改名', '移动', '删除']) {
      assert.ok([...page.host.querySelectorAll('.dept-tools button')].some(b => b.textContent.trim() === tool), `缺少工具：${tool}`);
    }
    assert.equal(page.host.querySelectorAll('.approval-inbox').length,0);
    assert.equal(page.button('通过'),undefined);
    assert.equal(decisions.length,0);
    assert.equal(calls.filter(c=>c.url.includes('/heritage/applications?')).length,0,'图谱不拉取审批名单');
  } finally { await page.stop(); }
});

test('编辑模式支持提升一级部门、组织级成员分配，保存后保留编辑模式，退出收起工具', async () => {
  fresh(); bootstrapHandler(LEADER_BOOT);
  let departments=[{id:'parent',organizationId:'org-bluehub',parentId:null,name:'123',version:1},{id:'child',organizationId:'org-bluehub',parentId:'parent',name:'12',version:1}];
  let member={...mem('unassigned','member',null,'u-peer'),name:'待分配同学',canViewTimeline:true};
  on((url,options)=>url.endsWith('/heritage/organizations/org-bluehub') && options.method==='GET',()=>json({organization:ORGS[4],departments,members:[member]}));
  on(url=>url.includes('/heritage/archives?'),()=>json([]));
  on((url,options)=>url.endsWith('/departments/child') && options.method==='PUT',(_url,options)=>{
    const body=JSON.parse(options.body);
    assert.deepEqual(body,{parentId:null,expectedVersion:1,academicYear:new Date().getFullYear()-(new Date().getMonth()<8?1:0)});
    departments=departments.map(d=>d.id==='child'?{...d,parentId:null,version:2}:d);
    return json(departments[1]);
  });
  on((url,options)=>url.endsWith('/organizations/org-bluehub/members/unassigned/department') && options.method==='PUT',(_url,options)=>{
    assert.deepEqual(JSON.parse(options.body),{kind:'membership',departmentId:'child',expectedDepartmentId:null});
    member={...member,id:'new-appointment',departmentId:'child'};
    return json({id:member.id,departmentId:'child'});
  });
  const page=await mount('/bluehub/atlas/org-bluehub');
  try {
    await waitFor(()=>page.text().includes('待分配同学'),'组织级成员');
    assert.ok(page.button('进入编辑模式'));
    assert.equal(page.host.querySelectorAll('.dept-tools').length,0);
    page.button('进入编辑模式').click(); await nextTick();
    assert.equal(page.button('完成编辑').getAttribute('aria-pressed'),'true');
    assert.ok(page.host.querySelector('[data-member-id="unassigned"]'),'组织直属成员保留');
    page.host.querySelector('[aria-label="进入 123"]').click(); await waitFor(()=>page.host.querySelector('[aria-label="移动 12"]'),'进入父部门');
    page.host.querySelector('button[aria-label="移动 12"]').click(); await nextTick();
    let dialog=page.host.querySelector('dialog[open]');
    const parent=dialog.querySelector('select');
    assert.equal(parent.value,'parent','移动框默认选中原上级');
    setSelect(parent,''); await nextTick();
    dialog.querySelector('button[type=submit]').click();
    await waitFor(()=>!page.host.querySelector('dialog[open]') && departments[1].parentId===null,'提升成功');
    await page.router.push('/bluehub/atlas/org-bluehub'); await waitFor(()=>page.host.querySelector('[data-department-id="child"]'),'一级部门');
    assert.ok(!page.host.querySelector('[data-department-id="parent"] [data-department-id="child"]'),'保存后12成为一级部门');
    assert.ok(page.button('完成编辑'),'保存后仍在编辑模式');
    page.host.querySelector('[data-member-id="unassigned"]').click(); await nextTick();
    page.button('调整所属部门').click(); await nextTick();
    dialog=page.host.querySelector('dialog[open]');
    const target=dialog.querySelector('select[aria-label="目标部门"]');
    assert.ok(target,'成员分配有目标部门选择');
    setSelect(target,'child'); await nextTick();
    dialog.querySelector('button[type=submit]').click();
    await waitFor(()=>!page.host.querySelector('dialog[open]') && member.departmentId==='child','任职移动完成');
    assert.ok(!page.host.querySelector('[data-member-id="unassigned"]'),'组织直属列表不再出现旧任职');
    await page.router.push('/bluehub/atlas/org-bluehub?department=child');
    await waitFor(()=>page.host.querySelector('[data-member-id="new-appointment"]'),'成员落在目标部门');
    assert.ok(!page.host.querySelector('[data-department-id="organization-members"]'),'移出后不再出现在组织级分组');
    assert.match(page.host.querySelector('.bh-toast[role=status]').textContent,/已/,'操作后有成功反馈');
    page.button('完成编辑').click(); await nextTick();
    assert.equal(page.host.querySelectorAll('.dept-tools').length,0);
    assert.ok(!page.button('＋ 新增子部门'));
  } finally {await page.stop();}
});

for (const kind of ['membership', 'archive']) {
  test(`部门方块可将${kind === 'archive' ? '未绑定档案' : '正式成员'}从一个部门调到另一个部门并调回`, async () => {
    fresh(); bootstrapHandler(LEADER_BOOT);
    const departments = DEPTS.filter(d => d.organizationId === 'org-bluehub');
    let member = { ...mem('transfer-person', 'member', 'dept-blue-tech', 'u-peer'), name: '跨部门同学', canViewTimeline: true, version: 1, recordCount: 1 };
    on((url, options) => url.endsWith('/heritage/organizations/org-bluehub') && options.method === 'GET', () => json({ organization: ORGS[4], departments, members: kind === 'membership' ? [member] : [] }));
    on(url => url.includes('/heritage/archives?'), () => json(kind === 'archive' ? [member] : []));
    let transfers = 0;
    on((url, options) => /\/members\/[^/]+\/department$/.test(url) && options.method === 'PUT', (_url, options) => {
      const departmentId = transfers === 0 ? 'dept-blue-op' : 'dept-blue-tech';
      assert.deepEqual(JSON.parse(options.body), {
        kind, departmentId, expectedDepartmentId: member.departmentId,
        expectedVersion: member.version,
      });
      transfers += 1;
      member = { ...member, id: kind === 'archive' ? member.id : `transfer-${transfers}`, departmentId, version: member.version + 1 };
      return json({ id: member.id, departmentId });
    });
    const page = await mount('/bluehub/atlas/org-bluehub?department=dept-blue-tech');
    try {
      await waitFor(() => page.text().includes('跨部门同学'), '源部门成员');
      page.button('进入编辑模式').click(); await nextTick();
      for (const [sourceId, targetId] of [['dept-blue-tech', 'dept-blue-op'], ['dept-blue-op', 'dept-blue-tech']]) {
        assert.equal(page.router.currentRoute.value.query.department,sourceId);
        page.host.querySelector('.scope-panel .member-chip').click(); await nextTick();
        const transfer=page.button('调整所属部门');
        assert.ok(transfer && !transfer.disabled, '选中任职后可调整所属部门');
        transfer.click(); await nextTick();
        const dialog = page.host.querySelector('dialog[open]');
        const target = dialog.querySelector('select[aria-label="目标部门"]');
        assert.equal(target.value, sourceId, '默认显示成员当前部门');
        assert.ok(dialog.querySelector('button[type=submit]').disabled, '未改变部门不能重复保存');
        setSelect(target, targetId); await nextTick();
        dialog.querySelector('button[type=submit]').click();
        await waitFor(() => !page.host.querySelector('dialog[open]') && member.departmentId===targetId, '任职移动完成');
        await waitFor(()=>page.host.querySelectorAll('.scope-panel .member-chip').length===0,'原部门不再有成员');
        await page.router.push('/bluehub/atlas/org-bluehub?department='+targetId);
        await waitFor(()=>page.host.querySelector('.scope-panel .member-chip'),'目标部门展示成员');
        assert.equal(page.host.querySelectorAll(`[data-department-id="${sourceId}"] .member-chip`).length, 0, '原部门不再列出成员');
        assert.equal(page.host.querySelectorAll('.member-chip').length, 1, '转移没有重复成员');
        assert.ok(page.button('完成编辑'), '调动后可继续编辑');
      }
      assert.equal(transfers, 2);
      page.button('完成编辑').click(); await nextTick();
      assert.equal(page.host.querySelectorAll('.dept-tools').length, 0);
    } finally { await page.stop(); }
  });
}

test('普通成员与仅有教师权限的账号没有组织编辑模式', async () => {
  for (const boot of [MEMBER_BOOT,TEACHER_BOOT]) {
    fresh(); bootstrapHandler(boot);
    on(url=>url.endsWith('/heritage/organizations/org-bluehub'),()=>json({organization:ORGS[4],departments:DEPTS,members:[]}));
    on(url=>url.includes('/heritage/archives?'),()=>json([]));
    const page=await mount('/bluehub/atlas/org-bluehub');
    try {
      await waitFor(()=>page.host.querySelector('.scope-panel'),'图谱');
      assert.ok(!page.button('进入编辑模式'));
      assert.equal(page.host.querySelectorAll('.dept-tools').length,0);
    } finally {await page.stop();}
  }
});

test('负责人权限范围变化时退出编辑模式并关闭旧的组织级弹窗', async () => {
  fresh(); bootstrapHandler(LEADER_BOOT);
  on(url=>url.endsWith('/heritage/organizations/org-bluehub'),()=>json({organization:ORGS[4],departments:DEPTS,members:[]}));
  on(url=>url.includes('/heritage/archives?'),()=>json([]));
  const page=await mount('/bluehub/atlas/org-bluehub');
  try {
    await waitFor(()=>page.button('进入编辑模式'),'模式入口');
    page.button('进入编辑模式').click(); await nextTick();
    page.button('＋ 新增子部门').click(); await nextTick();
    assert.ok(page.host.querySelector('dialog[open]'));
    component.useHeritageSession().state.memberships=[mem('dept-lead','department_leader','dept-blue-tech')];
    await nextTick();
    assert.ok(!page.host.querySelector('dialog[open]'),'权限降级关闭组织级弹窗');
    await waitFor(()=>page.host.querySelector('[aria-label="进入 技术部"]'),'降级后根范围只供浏览');
    assert.ok(!page.button('进入编辑模式'),'组织范围没有编辑权限');
    assert.ok(!page.button('＋ 新增子部门'));
    page.host.querySelector('[aria-label="进入 技术部"]').click();
    await waitFor(()=>page.button('进入编辑模式'),'进入负责分支后可编辑');
  } finally {await page.stop();}
});

test('组织负责人可直接创建活动、查看活动，并在足迹表单选择新活动', async () => {
  fresh(); bootstrapHandler(LEADER_BOOT);
  let created;
  on((url, options) => url.endsWith('/heritage/organizations/org-bluehub') && options.method === 'GET', () => json({ organization: ORGS[4], departments: DEPTS.filter(d => d.organizationId === 'org-bluehub'), members: [] }));
  on(url => url.includes('/heritage/archives?'), () => json([]));
  on((url, options) => url.endsWith('/heritage/activities') && options.method === 'POST', (_url, options) => {
    assert.deepEqual(JSON.parse(options.body), { organizationId: 'org-bluehub', departmentId: null, title: '秋季招新', content: '招新宣讲与答疑', date: '2026-10-20' });
    created = { ...JSON.parse(options.body), id: 'created-activity', createdBy: 'u-self', version: 1, canManage: true, contributions: [] };
    return json(created, 201);
  });
  on(url => url.endsWith('/heritage/activities/created-activity'), () => json(created));
  const newerActivities = Array.from({ length: 100 }, (_, index) => ({ id: `newer-${index}`, organizationId: 'org-bluehub', departmentId: null, title: `后续活动 ${index}`, date: '2026-10-21' }));
  const requestedOffsets = [];
  const overviewOffsets = [];
  on(url => url.includes('/heritage/activity-overview?'), url => {
    const params = new URL(url, 'https://example.test').searchParams;
    const offset = Number(params.get('offset') || 0); overviewOffsets.push(offset);
    return json([...newerActivities, ...(created ? [created] : [])].map(item => ({...item,id:'activity:'+item.id,sourceType:'activity',activityId:item.id,archiveDocId:null,dateLabel:item.date,academicYear:2026,calendarYear:2026,timePrecision:'day'})).slice(offset,offset+Number(params.get('limit') || 50)));
  });
  on(url => url.includes('/heritage/activities?'), url => {
    const params = new URL(url, 'https://example.test').searchParams;
    const offset = Number(params.get('offset') || 0);
    requestedOffsets.push(offset);
    return json([...newerActivities, ...(created ? [created] : [])].slice(offset, offset + Number(params.get('limit') || 50)));
  });
  on(url => url.includes('/heritage/members/u-self/timeline'), () => json([]));
  const page = await mount('/bluehub/atlas/org-bluehub');
  try {
    await waitFor(() => page.button('新建活动'), '无需进入编辑模式即可新建活动');
    assert.ok(page.button('进入编辑模式'));
    page.button('新建活动').click(); await nextTick();
    const dialog = page.host.querySelector('dialog[open]');
    assert.ok(dialog && dialog.getAttribute('aria-modal') === 'true');
    const scope = dialog.querySelector('select[aria-label="所属范围"]');
    assert.equal(scope.value, '');
    assert.deepEqual([...scope.options].map(o => o.textContent.trim()), ['Blue Hub', '技术部', '运营部']);
    setInput(dialog.querySelector('input[aria-label="活动名称"]'), '  秋季招新  ');
    setInput(dialog.querySelector('input[type="date"]'), '2026-10-20');
    setInput(dialog.querySelector('textarea'), '招新宣讲与答疑');
    dialog.querySelector('button[type=submit]').click();
    await waitFor(() => page.links().some(a => a.href === '/bluehub/activities/created-activity'), '成功后可查看活动');
    assert.ok(!page.host.querySelector('dialog[open]'));
    assert.ok(page.text().includes('秋季招新'));
    await waitFor(()=>overviewOffsets.length===4,'创建后刷新活动汇总');
    assert.deepEqual(overviewOffsets,[0,100,0,100],'活动总览首次载入与创建后刷新均完整读取分页');
    assert.deepEqual(requestedOffsets,[],'图谱不再读取旧活动列表');
    requestedOffsets.length=0;
    await page.router.push('/bluehub/activities/created-activity');
    await waitFor(() => page.text().includes('招新宣讲与答疑'), '活动主文档已保存');
    assert.ok(page.button('编辑活动文档'));
    await page.router.push('/bluehub/people/u-self?org=org-bluehub');
    await waitFor(() => page.button('＋ 记录一段工作'), '进入个人足迹');
    page.button('＋ 记录一段工作').click(); await nextTick();
    const options = [...page.host.querySelectorAll('dialog[open] select option')];
    assert.ok(options.some(o => o.value === 'created-activity' && o.textContent.includes('秋季招新')), '新活动即使排在第 101 项也可关联足迹');
    assert.deepEqual(requestedOffsets, [0, 100]);
  } finally { await page.stop(); }
});

test('部门负责人创建活动只可选择自己的部门，组织负责人也可创建部门活动', async () => {
  for (const leader of [false, true]) {
    fresh(); bootstrapHandler(leader ? LEADER_BOOT : { ...MEMBER_BOOT, memberships: [mem('dept-leader', 'department_leader', 'dept-blue-tech')] });
    on(url => url.endsWith('/heritage/organizations/org-bluehub'), () => json({ organization: ORGS[4], departments: DEPTS.filter(d => d.organizationId === 'org-bluehub'), members: [] }));
    on(url => url.includes('/heritage/archives?'), () => json([]));
    let submitted;
    on((url, options) => url.endsWith('/heritage/activities') && options.method === 'POST', (_url, options) => {
      submitted = JSON.parse(options.body);
      return json({ ...submitted, id: 'department-activity', version: 1 }, 201);
    });
    const page = await mount('/bluehub/atlas/org-bluehub');
    try {
      await waitFor(() => page.button('新建活动'), '负责人创建入口');
      page.button('新建活动').click(); await nextTick();
      const dialog = page.host.querySelector('dialog[open]');
      const scope = dialog.querySelector('select[aria-label="所属范围"]');
      if (leader) setSelect(scope, 'dept-blue-op');
      else assert.deepEqual([...scope.options].map(o => o.value), ['dept-blue-tech'], '不显示全组织或其他部门');
      setInput(dialog.querySelector('input[aria-label="活动名称"]'), '部门例会');
      setInput(dialog.querySelector('input[type="date"]'), '2026-10-21');
      dialog.querySelector('button[type=submit]').click();
      await waitFor(() => !page.host.querySelector('dialog[open]'), '部门活动创建成功');
      assert.equal(submitted.departmentId, leader ? 'dept-blue-op' : 'dept-blue-tech');
      assert.equal(submitted.content, '', '介绍允许留空');
    } finally { await page.stop(); }
  }
});

test('创建活动失败保留输入可重试，保存中阻止重复提交', async () => {
  fresh(); bootstrapHandler(LEADER_BOOT);
  on(url => url.endsWith('/heritage/organizations/org-bluehub'), () => json({ organization: ORGS[4], departments: [], members: [] }));
  on(url => url.includes('/heritage/archives?'), () => json([]));
  let attempts = 0, finish;
  on((url, options) => url.endsWith('/heritage/activities') && options.method === 'POST', () => {
    attempts += 1;
    return attempts === 1 ? json({ error: '暂时无法保存，请重试' }, 503) : new Promise(resolve => { finish = resolve; });
  });
  const page = await mount('/bluehub/atlas/org-bluehub');
  try {
    await waitFor(() => page.button('新建活动'), '创建入口');
    page.button('新建活动').click(); await nextTick();
    const dialog = page.host.querySelector('dialog[open]');
    const title = dialog.querySelector('input[aria-label="活动名称"]');
    setInput(title, '   ');
    setInput(dialog.querySelector('input[type="date"]'), '2026-10-22');
    dialog.querySelector('button[type=submit]').click(); await settle();
    assert.equal(attempts, 0, '空白标题不提交');
    setInput(title, '重试活动');
    dialog.querySelector('button[type=submit]').click();
    await waitFor(() => dialog.textContent.includes('暂时无法保存'), '展示服务端错误');
    assert.equal(title.value, '重试活动', '失败保留草稿');
    dialog.querySelector('button[type=submit]').click(); await nextTick();
    await waitFor(() => finish, '重试请求');
    assert.ok(dialog.querySelector('button[type=submit]').disabled);
    assert.ok([...dialog.querySelectorAll('button')].find(b => b.textContent === '取消').disabled);
    dialog.querySelector('form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true }));
    await settle(); assert.equal(attempts, 2, '保存中不重复发送');
    finish(json({ id: 'retried-activity', organizationId: 'org-bluehub', title: '重试活动' }, 201));
    await waitFor(() => !page.host.querySelector('dialog[open]'), '重试成功');
  } finally { await page.stop(); }
});

test('创建活动取消与任职范围变化关闭弹窗，成员和纯教师不显示入口', async () => {
  for (const boot of [MEMBER_BOOT, TEACHER_BOOT, { ...MEMBER_BOOT, memberships: [mem('other-leader', 'organization_leader', null)].map(m => ({ ...m, organizationId: 'org-su' })) }]) {
    fresh(); bootstrapHandler(boot);
    on(url => url.endsWith('/heritage/organizations/org-bluehub'), () => json({ organization: ORGS[4], departments: [], members: [] }));
    on(url => url.includes('/heritage/archives?'), () => json([]));
    const page = await mount('/bluehub/atlas/org-bluehub');
    try { await waitFor(() => page.text().includes('0 位直属人员'), '图谱完成加载'); assert.ok(!page.button('新建活动')); }
    finally { await page.stop(); }
  }
  fresh(); bootstrapHandler(LEADER_BOOT);
  on(url => url.includes('/heritage/organizations/'), url => json({ organization: url.endsWith('org-su') ? ORGS[1] : ORGS[4], departments: DEPTS.filter(d => d.organizationId === 'org-bluehub'), members: [] }));
  on(url => url.includes('/heritage/archives?'), () => json([]));
  const page = await mount('/bluehub/atlas/org-bluehub');
  try {
    await waitFor(() => page.button('新建活动'), '负责人入口');
    page.button('新建活动').click(); await nextTick();
    page.host.querySelector('dialog[open]').dispatchEvent(new dom.Event('cancel', { cancelable: true }));
    await nextTick(); assert.ok(!page.host.querySelector('dialog[open]'), 'Esc关闭');
    page.button('新建活动').click(); await nextTick();
    component.useHeritageSession().state.memberships = [mem('dept-leader', 'department_leader', 'dept-blue-tech')];
    await nextTick(); assert.ok(!page.host.querySelector('dialog[open]'), '范围变化关闭旧弹窗');
    await waitFor(()=>page.button('新建活动'),'新范围重新判权');
    page.button('新建活动').click(); await nextTick();
    await page.router.push('/bluehub/atlas/org-su'); await nextTick();
    assert.ok(!page.host.querySelector('dialog[open]'), '切换组织关闭');
    assert.equal(calls.filter(c => c.options.method === 'POST').length, 0);
  } finally { await page.stop(); }
});

test('新增与编辑足迹使用居中模态框，取消、Esc、保存和离开页面均关闭', async () => {
  fresh(); bootstrapHandler(MEMBER_BOOT);
  const record={tags:[],id:'modal-rec',userId:'u-self',membershipId:'mem-1',activityId:'act-1',organizationId:'org-bluehub',departmentId:'dept-blue-tech',title:'已有足迹',content:'已有正文',reflection:'',visibility:'private',createdAt:'2026-10-18T00:00:00Z',updatedAt:'2026-10-18T00:00:00Z',version:1,authorName:'张三',activityTitle:'活动',canManage:true,files:[]};
  on(url=>url.includes('/heritage/members/u-self/timeline'),()=>json([record]));
  on(url=>url.includes('/heritage/organizations/org-bluehub'),()=>json({organization:ORGS[4],departments:DEPTS,members:[{...MEMBER_BOOT.memberships[0],name:'张三',canViewTimeline:true}]}));
  on(url=>url.includes('/heritage/activities'),()=>json([{id:'act-1',organizationId:'org-bluehub',departmentId:null,title:'活动',date:'2026-10-18'}]));
  let modalCalls=0;
  const prototype=dom.HTMLDialogElement.prototype, original=prototype.showModal;
  prototype.showModal=function(){modalCalls++; return original.call(this);};
  const page=await mount('/bluehub/people/u-self?org=org-bluehub');
  try {
    await waitFor(()=>page.button('＋ 记录一段工作'),'足迹入口');
    page.button('＋ 记录一段工作').click();
    await waitFor(()=>page.host.querySelector('dialog[open]'),'打开表单');
    const dialog=page.host.querySelector('dialog');
    assert.equal(modalCalls,1,'通过showModal进入浏览器顶层，不使用内联open');
    assert.equal(dialog.getAttribute('aria-modal'),'true');
    assert.equal(dialog.getAttribute('aria-labelledby'),'record-editor-heading');
    page.button('取消').click(); await settle();
    assert.ok(!dialog.open,'取消关闭原生弹窗');
    page.button('＋ 记录一段工作').click(); await settle();
    const cancel=new dom.Event('cancel',{cancelable:true});
    dialog.dispatchEvent(cancel); await settle();
    assert.ok(!dialog.open,'Esc同步关闭界面状态');
    page.host.querySelector('.timeline-title').click(); await settle();
    page.button('编辑').click(); await settle();
    assert.ok(dialog.open && dialog.textContent.includes('编辑记录'),'已有足迹也走模态框');
    assert.equal(dialog.querySelector('input[maxlength="200"]').value,'已有足迹');
    await page.router.push('/bluehub/organizations'); await settle();
    assert.ok(!dialog.open,'离开页面清除顶层弹窗');
  } finally {prototype.showModal=original;await page.stop();}
});

test('个人时间轴：三档可见性、任职×活动强关联、撤回为私密', async () => {
  fresh();  bootstrapHandler(MEMBER_BOOT);
  const recPublic = {
    tags: ['招新'], id: 'rec-p1', userId: 'u-self', membershipId: 'mem-1', activityId: 'act-1', organizationId: 'org-bluehub', departmentId: 'dept-blue-tech',
    title: '摊位搭建记录', content: '上午搭台，下午联调音响。', reflection: '', visibility: 'public',
    createdAt: '2026-09-20T09:00:00.000Z', updatedAt: '2026-09-21T09:00:00.000Z', deletedAt: null, version: 4, authorName: '张三', activityTitle: '纳新宣讲', canManage: true,
    files: [{ id: 'file-p1', recordId: 'rec-p1', name: '现场.jpg', sizeBytes: 2048, createdAt: '2026-09-20T09:00:00.000Z' }],
  };
  const recPrivate = { ...recPublic, id: 'rec-p2', title: '仅自己可见的草稿', visibility: 'private', files: [], activityId: 'act-1', activityTitle: '纳新宣讲' };
  on(url => url.includes('/heritage/members/u-self/timeline'), () => json([recPublic, recPrivate]));
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({
    organization: ORGS[4], departments: DEPTS.filter(d => d.organizationId === 'org-bluehub'),
    members: [{ ...MEMBER_BOOT.memberships[0], name: '张三', canViewTimeline: true }],
  }));
  const ACTIVITIES = [
    { id: 'act-1', organizationId: 'org-bluehub', departmentId: 'dept-blue-tech', title: '纳新宣讲', content: '', date: '2026-09-20', createdBy: 'u-self', version: 1, canManage: true },
    { id: 'act-2', organizationId: 'org-bluehub', departmentId: null, title: '全组织大会', content: '', date: '2026-09-25', createdBy: 'u-self', version: 1, canManage: true },
    { id: 'act-3', organizationId: 'org-bluehub', departmentId: 'dept-blue-op', title: '运营部例会', content: '', date: '2026-09-26', createdBy: 'u-peer', version: 1, canManage: false },
  ];
  on(url => url.includes('/heritage/activities'), () => json(ACTIVITIES));
  const posts = [];
  on((url, options) => url.endsWith('/heritage/records') && options.method === 'POST', (url, options) => {
    posts.push(JSON.parse(options.body));
    return json({ ...recPublic, id: 'rec-new', title: posts[0].title, visibility: posts[0].visibility, tags: posts[0].tags }, 201);
  });
  const puts = [];
  on((url, options) => url.includes('/heritage/records/rec-p1') && options.method === 'PUT', (url, options) => {
    puts.push(JSON.parse(options.body));
    return json({ ...recPublic, visibility: 'private', version: 5 });
  });
  const page = await mount('/bluehub/people/u-self?org=org-bluehub');
  try {
    await waitFor(() => page.host.querySelectorAll('.timeline-item').length === 2, '时间轴两条记录');
    // 撤回：public → private（复用原文案），期待版本号并发提交
    const expand = page.host.querySelector('.timeline-item .timeline-title');
    expand.click();
    await nextTick();
    const withdraw = page.button('撤回为私密');
    assert.ok(withdraw, '本人公开记录应可撤回');
    withdraw.click();
    await waitFor(() => puts.length === 1, '撤回请求');
    assert.equal(puts[0].visibility, 'private');
    assert.equal(puts[0].expectedVersion, 4);
    await waitFor(() => page.text().includes('已从书房与组织内撤回'), '撤回反馈');
    // 新建记录：编辑器打开后任职/活动/可见性联动
    await waitFor(() => page.button('＋ 记录一段工作'), '新建入口');
    const create = page.button('＋ 记录一段工作');    create.click();
    await nextTick();
    const dialog = page.host.querySelector('dialog[open]');
    assert.ok(dialog, '记录编辑器打开');
    const selects = [...dialog.querySelectorAll('select')];
    const membershipSelect = selects[0];
    const activitySelect = selects[1];
    assert.equal(membershipSelect.value, 'mem-1', '默认第一条有效任职');
    const activityOptions = [...activitySelect.options].map(o => o.value).filter(Boolean);
    assert.deepEqual(activityOptions, ['act-1', 'act-2'], '活动只含本部门与组织级，排除其他部门');
    assert.equal(dialog.querySelectorAll('input[name="heritage-visibility"]').length, 3, '三种可见范围');
    setSelect(activitySelect, 'act-1'); // 编辑器不替用户预选活动：任职×活动必须显式归属
    await nextTick();
    const titleInput = [...dialog.querySelectorAll('input.bh-input')].find(el => el.type !== 'file');
    setInput(titleInput, '联调记录');
    const textareas = [...dialog.querySelectorAll('textarea')];
    setInput(textareas[0], '正文内容');
    const tagInput = dialog.querySelector('.tag-input');
    setInput(tagInput, '迎新');
    tagInput.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await nextTick();
    assert.ok(dialog.textContent.includes('迎新'), '标签已添加');
    page.button('保存记录').click();
    await waitFor(() => posts.length === 1, '创建请求');
    assert.deepEqual(
      { membershipId: posts[0].membershipId, activityId: posts[0].activityId, visibility: posts[0].visibility, tags: posts[0].tags },
      { membershipId: 'mem-1', activityId: 'act-1', visibility: 'public', tags: ['迎新'] },
    );
    assert.ok(posts[0].title === '联调记录' && posts[0].content === '正文内容');
    await waitFor(() => !page.host.querySelector('dialog[open]'), '保存后关闭编辑器');
  } finally { await page.stop(); }
});

test('申请页：组织→部门级联、部门负责人必须选部门、真实姓名随申请提交', async () => {
  fresh();  const newApp = { applicantName: '李四', id: 'app-new', userId: 'u-self', organizationId: 'org-bluehub', departmentId: 'dept-blue-tech', role: 'department_leader', status: 'pending', createdAt: '2026-10-11T08:00:00.000Z', decidedBy: null, version: 1 };
  const bootCount = bootstrapHandler(count => count > 1
    ? { ...GUEST_BOOT, applications: [newApp] }
    : GUEST_BOOT);
  const posts = [];
  on((url, options) => url.endsWith('/heritage/applications') && options.method === 'POST', (url, options) => {
    posts.push(JSON.parse(options.body));
    return json(newApp, 201);
  });
  const page = await mount('/bluehub/join');
  try {
    await waitFor(() => page.host.querySelectorAll('.join-form select').length >= 2, '申请表单渲染');
    const [orgSelect, roleSelect] = page.host.querySelectorAll('.join-form select');
    assert.equal(orgSelect.options.length, 6, '五个平级组织 + 占位');
    setSelect(orgSelect, 'org-bluehub');
    await nextTick();
    // 成员申请：部门可选（组织级）
    const deptSelect = page.host.querySelectorAll('.join-form select')[2];
    assert.ok([...deptSelect.options].some(o => o.textContent.includes('组织级（不分部门）')), '成员可选组织级');
    // 切换为部门负责人：必须选部门
    setSelect(roleSelect, 'department_leader');
    await nextTick();
    setInput(page.host.querySelector('.join-form input.bh-input'), '李四');
    setSelect(page.host.querySelector('select[aria-label="入学年级"]'),'2025');
    page.button('提交申请').click();
    await nextTick();
    assert.ok(page.text().includes('申请部门负责人必须选择具体部门'), '未选部门被拦截');
    assert.equal(posts.length, 0, '未发请求');
    setSelect(page.host.querySelectorAll('.join-form select')[2], 'dept-blue-tech');
    setInput(page.host.querySelector('.join-form input.bh-input'), '李四');
    setSelect(page.host.querySelector('select[aria-label="入学年级"]'),'2025');
    page.button('提交申请').click();
    await waitFor(() => posts.length === 1, '申请提交');
    assert.deepEqual(posts[0], { organizationId: 'org-bluehub', departmentId: 'dept-blue-tech', role: 'department_leader', applicantName: '李四', admissionYear:2025 });
    await waitFor(() => page.text().includes('申请已提交'), '提交反馈');
    await waitFor(() => bootCount() >= 2, '提交后刷新会话');
    await waitFor(() => page.text().includes('待审批'), '申请状态列表');
    assert.ok(page.text().includes('李四'));
  } finally { await page.stop(); }
});

test('教师时间轴评价：绑定任职与期间，三档评级提交', async () => {
  fresh();  bootstrapHandler(TEACHER_BOOT);
  on(url => url.includes('/heritage/members/u-member/timeline'), () => json([]));
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({
    organization: ORGS[4], departments: DEPTS.filter(d => d.organizationId === 'org-bluehub'),
    members: [{ ...mem('mem-m1', 'department_leader', 'dept-blue-tech', 'u-member'), name: '陈部长', canViewTimeline: true }],
  }));
  on(url => url.includes('/heritage/activities'), () => json([]));
  const evalPosts = [];
  on((url, options) => url.endsWith('/heritage/evaluations') && options.method === 'POST', (url, options) => {
    evalPosts.push(JSON.parse(options.body));
    return json({ id: 'eval-1', membershipId: 'mem-m1', teacherId: 'u-teacher', periodStart: '2026-09-01', periodEnd: '2026-12-31', rating: '优秀', comment: '组织有力', updatedAt: '2026-10-18T00:00:00.000Z', version: 1 }, 201);
  });
  on(url => url.includes('/heritage/evaluations'), () => json([]));
  const page = await mount('/bluehub/people/u-member?org=org-bluehub');
  try {
    await waitFor(() => page.button('考核期间与评语'), '教师评价期间设置入口');
    assert.deepEqual([...page.host.querySelector('.quick-rating-label select').options].filter(option => option.value).map(option => option.value), ['优秀', '称职', '不称职']);
    page.button('考核期间与评语').click();
    await nextTick();
    const panel = page.host.querySelector('.teacher-panel');
    assert.ok(panel, '评价面板打开');
    const membershipOptions = [...panel.querySelectorAll('select')[0].options].map(o => o.textContent.trim()).join('|');
    assert.ok(membershipOptions.includes('部门负责人'), '评价绑定被评人任职');
    const dates = [...panel.querySelectorAll('input[type="date"]')];
    setInput(dates[0], '2026-09-01');
    setInput(dates[1], '2026-12-31');
    const excellent = [...panel.querySelectorAll('input[name="heritage-rating"]')].find(el => el.value === '优秀');
    excellent.click();
    await nextTick();
    setInput(panel.querySelector('textarea'), '组织有力，协作顺畅。');
    page.button('保存评价').click();
    await waitFor(() => evalPosts.length === 1, '评价提交');
    assert.deepEqual(
      { membershipId: evalPosts[0].membershipId, rating: evalPosts[0].rating, periodStart: evalPosts[0].periodStart, periodEnd: evalPosts[0].periodEnd },
      { membershipId: 'mem-m1', rating: '优秀', periodStart: '2026-09-01', periodEnd: '2026-12-31' },
    );
    await waitFor(() => page.text().includes('评价已保存'), '评价反馈');
  } finally { await page.stop(); }
});

test('测试账号从头像菜单切换身份：教师→Blue Hub 负责人，落到对应图谱', async () => {
  fresh();
  const testPerms = { isTeacher: true, isPlatformAdmin: false, testAccount: true };
  const boots = [
    { ...TEACHER_BOOT, permissions: testPerms },
  ];
  bootstrapHandler(() => boots[boots.length - 1]);
  on(url => url.includes('/heritage/test/roles') && (!calls.at(-1)?.options.method || calls.at(-1).options.method === 'GET'), () =>
    json({ current: 'clear', organizations: ORGS.map(o => ({ id: o.id, name: o.name })) }));
  on(url => url.includes('/heritage/test/roles'), (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.target, 'leader:org-bluehub');
    if (body.target === 'leader:org-bluehub') boots.push({ ...LEADER_BOOT, user: { id: 'u-teacher', name: '林老师' }, permissions: { isTeacher: false, isPlatformAdmin: false, testAccount: true } });
    return json({ current: body.target, organizations: ORGS.map(o => ({ id: o.id, name: o.name })) });
  });
  const page = await mount('/bluehub');
  try {
    await waitFor(() => page.router.currentRoute.value.path === '/bluehub/organizations', '教师着陆');
    const trigger = page.host.querySelector('button[aria-haspopup="menu"]');
    assert.ok(trigger, '测试账号头像变为可点按钮');
    assert.match(trigger.textContent, /林老师/);
    trigger.click(); await nextTick();
    await waitFor(() => page.text().includes('测试身份切换'), '菜单打开并载入身份列表');
    const options = [...page.host.querySelectorAll('[role="menuitemradio"]')];
    assert.equal(options.length, 12 + DEPTS.length, '教师 + 组织身份 + 各部门负责人 + 恢复真实身份');
    assert.ok(options.some(option=>option.textContent.includes('技术部 · 部门负责人')));
    assert.ok(options.find(o => o.getAttribute('aria-checked') === 'true')?.textContent.includes('指导教师'), '当前身份高亮');
    options.find(o => o.textContent.includes('Blue Hub · 组织负责人')).click();
    await waitFor(() => page.router.currentRoute.value.path === '/bluehub/atlas/org-bluehub', '落到目标组织图谱');
    assert.ok(calls.some(c => c.url.includes('/heritage/test/roles') && c.options.method === 'POST'), '切换走服务端真实变更');
    // 切换后菜单随新 bootstrap 显示负责人视图
    await waitFor(() => page.text().includes('组织图谱') || page.host.querySelector('.bh-identity')?.textContent.includes('组织负责人'), '身份标签更新');
  } finally { await page.stop(); }
});

test('非测试账号头像不可点，无切换菜单', async () => {
  fresh();  bootstrapHandler(TEACHER_BOOT);
  const page = await mount('/bluehub');
  try {
    await waitFor(() => page.router.currentRoute.value.path === '/bluehub/organizations', '教师着陆');
    assert.ok(!page.host.querySelector('button[aria-haspopup="menu"]'), '普通账号无菜单触发器');
    assert.ok(page.host.querySelector('.bh-avatar'), '头像原样展示');
  } finally { await page.stop(); }
});

test('教师可打开汇总设置，选择学期、组织和部门后检查漏评', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT);
  on(url => url.includes('/heritage/evaluations'), () => json([]));
  const page = await mount('/bluehub/evaluations');
  try {
    await waitFor(() => page.button('一键导出表格'), '教师导出入口');
    page.button('一键导出表格').click(); await nextTick();
    const dialog = page.host.querySelector('dialog[open]');
    assert.ok(dialog, '导出打开设置模态框');
    assert.ok(dialog.querySelector('input[type="date"]'), '有考核期间');
    assert.ok(page.button('检查并生成'), '先检查漏评');
  } finally { await page.stop(); }
});

test('评测记录按部门展示全体学生：未评价也在列，可就地评价并跳转时间轴', async () => {
  fresh();  bootstrapHandler(TEACHER_BOOT);
  // 只提供 org-bluehub 的花名册；其余组织拿不到花名册时整组织跳过，不影响其余展示。
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({
    organization: ORGS[4],
    departments: [DEPTS.find(d => d.id === 'dept-blue-tech'), { id: 'dept-blue-hr', organizationId: 'org-bluehub', parentId: null, name: '人力部', version: 1 }],
    members: [
      { ...mem('mem-leader', 'department_leader', 'dept-blue-tech', 'u-leader'), name: '陈部长', canViewTimeline: true },
      { ...mem('mem-new', 'member', 'dept-blue-tech', 'u-new'), name: '新同学', canViewTimeline: true },
      { ...mem('mem-org', 'organization_leader', null, 'u-org'), name: '王组织', canViewTimeline: true },
    ],
  }));
  const evals = [{
    id: 'eval-1', membershipId: 'mem-leader', teacherId: 'u-teacher', periodStart: '2026-09-01', periodEnd: '2026-10-01',
    rating: '称职', comment: '部门运转稳定。', updatedAt: '2026-10-01T00:00:00.000Z', version: 1,
    userId: 'u-leader', organizationId: 'org-bluehub', departmentId: 'dept-blue-tech', role: 'department_leader', memberName: '陈部长',
  }];
  const evalPosts = [];
  on(url => url.includes('/heritage/evaluations'), (url, options) => {
    if (options.method === 'POST') {
      const body = JSON.parse(options.body);
      evalPosts.push(body);
      const created = { id: `eval-${evals.length + 1}`, membershipId: body.membershipId, teacherId: 'u-teacher', periodStart: body.periodStart, periodEnd: body.periodEnd, rating: body.rating, comment: body.comment, updatedAt: '2026-10-18T00:00:00.000Z', version: 1, userId: 'u-new', organizationId: 'org-bluehub', departmentId: 'dept-blue-tech', role: 'member', memberName: '新同学' };
      evals.push(created);
      return json(created, 201);
    }
    return url.includes('organizationId=org-bluehub') ? json(evals) : json([]);
  });
  const page = await mount('/bluehub/evaluations');
  try {
    await waitFor(() => page.text().includes('新同学'), '花名册渲染');
    assert.ok(page.text().includes('未评价'), '未评价学生也列出');
    assert.ok(page.text().includes('3 名学生'), '组织花名册人数');
    const sections = [...page.host.querySelectorAll('.evals-dept h3')];
    assert.ok(sections[0].textContent.includes('组织级'), '组织级排最前');
    assert.deepEqual(sections.slice(1).map(h => h.textContent.trim().slice(0, 3)), ['技术部'], '按部门依次展示，无成员部门不出现');
    assert.equal(page.host.querySelectorAll('.evals-timeline').length, 3, '每人都可跳转时间轴评价');
    const leaderRow = [...page.host.querySelectorAll('.evals-row')].find(r => r.textContent.includes('陈部长'));
    assert.ok(leaderRow.querySelector('.evals-rating'), '已有评价显示评级徽章');
    assert.ok([...leaderRow.querySelectorAll('button')].find(b => b.textContent.trim() === '期间与评语'), '已有评价可设置期间与评语');
    assert.equal(leaderRow.querySelector('.simple-rating').value, '称职', '简单评级回显已有结论');
    // 就地评价：展开表单 → 默认期间（任职起点 ~ 今天）→ 评级 + 评语 → 保存
    const row = [...page.host.querySelectorAll('.evals-row')].find(r => r.textContent.includes('新同学'));
    [...row.querySelectorAll('button')].find(b => b.textContent.trim() === '期间与评语').click();
    await nextTick();
    const form = row.querySelector('.evals-form');
    assert.ok(form, '就地评价表单展开');
    const dates = [...form.querySelectorAll('input[type="date"]')];
    assert.equal(dates[0].value, '2026-09-01', '期间开始默认任职起点');
    assert.ok(dates[1].value, '期间结束默认今天');
    [...form.querySelectorAll('input[type="radio"]')].find(el => el.value === '优秀').click();
    await nextTick();
    setInput(form.querySelector('textarea'), '纳新工作主动担当。');
    [...row.querySelectorAll('button')].find(b => b.textContent.includes('保存评价')).click();
    await waitFor(() => evalPosts.length === 1, '就地评价提交');
    assert.deepEqual(
      { membershipId: evalPosts[0].membershipId, rating: evalPosts[0].rating, periodStart: evalPosts[0].periodStart },
      { membershipId: 'mem-new', rating: '优秀', periodStart: '2026-09-01' },
    );
    await waitFor(() => page.text().includes('评价已保存'), '保存反馈');
    await waitFor(() => row.querySelector('.evals-rating')?.textContent === '优秀', '保存后徽章即时更新');
    await waitFor(() => page.text().includes('已评价 2'), '已评价计数更新');
  } finally { await page.stop(); }
});

test('评测记录普通成员：看到部门名单但无评价入口，仅显示自己的评价', async () => {
  fresh();  bootstrapHandler(MEMBER_BOOT);
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({
    organization: ORGS[4], departments: DEPTS.filter(d => d.organizationId === 'org-bluehub'),
    members: [
      { ...MEMBER_BOOT.memberships[0], name: '张三', canViewTimeline: true },
      { ...mem('mem-9', 'member', 'dept-blue-op', 'u-peer'), name: '李四', canViewTimeline: false },
    ],
  }));
  // 服务端只把本人评价返回给普通成员；他人评价不得出现「未评价」这类教师视角标记。
  on(url => url.includes('/heritage/evaluations'), (url) => {
    if (!url.includes('organizationId=org-bluehub')) return json([]);
    return json([{ id: 'eval-me', membershipId: 'mem-1', teacherId: 'u-teacher', periodStart: '2026-09-01', periodEnd: '2026-10-01', rating: '优秀', comment: '表现突出。', updatedAt: '2026-10-01T00:00:00.000Z', version: 1, userId: 'u-self', organizationId: 'org-bluehub', departmentId: 'dept-blue-tech', role: 'member', memberName: '张三' }]);
  });
  const page = await mount('/bluehub/evaluations');
  try {
    await waitFor(() => page.text().includes('李四'), '花名册渲染');
    assert.equal(page.host.querySelectorAll('.evals-row').length, 2, '全体成员按部门列出');
    assert.ok(!page.text().includes('未评价'), '成员视角没有未评价标记');
    assert.ok(![...page.host.querySelectorAll('button')].some(b => b.textContent.trim() === '评价'), '成员无就地评价按钮');
    assert.equal(page.host.querySelectorAll('.evals-form').length, 0, '成员无评价表单');
    const ownRow = [...page.host.querySelectorAll('.evals-row')].find(r => r.textContent.includes('张三'));
    assert.ok(ownRow.querySelector('.evals-rating'), '自己的评价显示评级徽章');
    assert.equal(page.host.querySelectorAll('.evals-timeline').length, 1, '时间轴链接按 canViewTimeline 呈现');
  } finally { await page.stop(); }
});

test('评测记录含历届档案：未评级也列出，一键评级即时更新并跳档案时间轴', async () => {
  fresh();  bootstrapHandler(TEACHER_BOOT);
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({
    organization: ORGS[4], departments: DEPTS.filter(d => d.organizationId === 'org-bluehub'),
    members: [{ ...MEMBER_BOOT.memberships[0], name: '张三', canViewTimeline: true }],
  }));
  on(url => url.includes('/heritage/archives?organizationId=org-bluehub'), () => json([
    { id: 'arch-1', name: '历史学姐', organizationId: 'org-bluehub', departmentId: 'dept-blue-tech', contextLabel: '技术部负责人（推定）', roleTitle: '技术部负责人（推定）', termLabel: '2024—2025学年', linkedUserId: null, canViewTimeline: true, recordCount: 2, version: 1 },
  ]));
  on(url => url.includes('/heritage/archives/ratings?organizationId=org-bluehub'), () => ({ status: 200, body: { canRate: true, ratings: [] } }));
  const ratePosts = [];
  on((url, options) => url.endsWith('/heritage/archives/arch-1/evaluation') && options.method === 'POST', (url, options) => {
    const body = JSON.parse(options.body);
    ratePosts.push(body);
    const mine = { rating: body.rating, comment: '', teacherId: 'u-teacher', teacherName: '林老师', updatedAt: '2026-10-18T00:00:00.000Z' };
    return json({ canRate: true, mine, evaluations: [mine] });
  });
  const page = await mount('/bluehub/evaluations');
  try {
    await waitFor(() => page.text().includes('历史学姐'), '档案学生渲染');
    assert.ok(page.text().includes('2 名学生'), '在册与档案合并计数');
    const rows = [...page.host.querySelectorAll('.evals-row')];
    assert.equal(rows.length, 2, '在册学生与历届档案同卡展示');
    assert.ok(rows[0].textContent.includes('历史学姐'), '负责人档案排在部门首位');
    assert.ok(page.text().includes('未评级'), '未评级档案有标记');
    const archiveRow = rows[0];
    assert.ok(archiveRow.querySelector('.simple-rating'), '教师有统一评级下拉');
    assert.deepEqual([...archiveRow.querySelector('.simple-rating').options].filter(option => option.value).map(option => option.value), ['优秀', '称职', '不称职']);
    setSelect(archiveRow.querySelector('.simple-rating'), '称职');
    await waitFor(() => ratePosts.length === 1, '评级提交');
    assert.deepEqual(ratePosts[0], { rating: '称职' });
    await waitFor(() => page.text().includes('已为 历史学姐 记录评级：称职'), '评级反馈');
    await waitFor(() => archiveRow.querySelector('.evals-rating')?.textContent === '称职', '评级徽章即时更新');
    assert.equal(archiveRow.querySelector('.simple-rating').value, '称职', '当前评级回显');
    const links = page.links();
    assert.ok(links.find(l => l.text.includes('时间轴') && l.href.includes('/bluehub/archives/arch-1')), '档案行跳档案时间轴');
    assert.ok(links.find(l => l.text.includes('时间轴') && l.href.includes('/bluehub/people/u-self')), '在册行跳个人时间轴');
  } finally { await page.stop(); }
});

const reportFixture = () => ({
  id: 'report-1', createdAt: '2026-10-20T10:00:00.000Z', teacherName: '林老师',
  periodStart: '2026-08-01', periodEnd: '2027-01-31',
  organizationId: 'org-bluehub', organizationName: 'Blue Hub', departmentId: null, departmentName: '全部部门',
  rows: [
    { membershipId: 'mem-tech', userId: 'u-peer', name: '同一位同学', organizationId: 'org-bluehub', organizationName: 'Blue Hub', departmentId: 'dept-blue-tech', departmentName: '技术部', role: 'member', startedAt: '2026-09-01T00:00:00Z', endedAt: null, evaluation: null },
    { membershipId: 'mem-op', userId: 'u-peer', name: '同一位同学', organizationId: 'org-bluehub', organizationName: 'Blue Hub', departmentId: 'dept-blue-op', departmentName: '运营部', role: 'department_leader', startedAt: '2026-09-01T00:00:00Z', endedAt: null, evaluation: null },
  ],
  archives: [{ personId: 'archive-1', name: '历史人物', organizationName: 'Blue Hub', departmentName: '技术部', roleTitle: '部长（推定）', termLabel: '2025届（待确认）', ratings: [{ rating: '优秀', teacherName: '林老师', updatedAt: '2026-10-01T00:00:00Z' }] }],
  total: 2, evaluated: 0, missing: 2,
});
function emptyEvaluationPage() {
  on(url => /\/heritage\/evaluations(?:\?|$)/.test(url), () => json([]));
  on(url => /\/heritage\/organizations\//.test(url), () => json({ organization: ORGS[4], departments: DEPTS, members: [] }));
  on(url => url.includes('/heritage/archives'), () => json([]));
}
async function openReportSettings(page) {
  await waitFor(() => page.button('一键导出表格'), '教师导出入口');
  page.button('一键导出表格').click(); await nextTick();
  const settings = page.host.querySelector('.export-settings');
  const selects = settings.querySelectorAll('select');
  setSelect(selects[1], 'org-bluehub'); await nextTick();
  const dates = settings.querySelectorAll('input[type="date"]');
  setInput(dates[0], '2026-08-01'); setInput(dates[1], '2027-01-31'); await nextTick();
  return settings;
}

test('导出漏评按任职分别列出，明确确认后才生成保存汇总，并可认证下载 Excel', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT); emptyEvaluationPage();
  const report = reportFixture(); const posts = [];
  on(url => url.includes('/heritage/evaluation-reports/preview'), url => {
    const q = new URL(url, 'http://test').searchParams;
    assert.equal(q.get('periodStart'), '2026-08-01'); assert.equal(q.get('organizationId'), 'org-bluehub');
    return json(report);
  });
  on((url, opts) => url.endsWith('/heritage/evaluation-reports') && opts.method === 'POST', (_url, opts) => { posts.push(JSON.parse(opts.body)); return json(report, 201); });
  on(url => url.endsWith('/heritage/evaluation-reports/report-1'), () => json(report));
  on(url => url.endsWith('/report-1/workbook'), () => json(new Blob(['PK-excel'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 200, { 'content-disposition': "attachment; filename*=UTF-8''%E6%95%99%E5%B8%88%E8%AF%84%E4%BB%B7.xlsx" }));
  const page = await mount('/bluehub/evaluations');
  try {
    await openReportSettings(page); page.button('检查并生成').click();
    await waitFor(() => page.host.querySelector('.missing-section'), '漏评提示');
    assert.equal(posts.length, 0, '漏评不能自动生成');
    const rows = page.host.querySelectorAll('.missing-section tbody tr');
    assert.equal(rows.length, 2, '同一人两个任职各列一行');
    const links = [...page.host.querySelectorAll('.missing-section a')].map(a => new URL(a.getAttribute('href'), 'http://test'));
    assert.deepEqual(links.map(a => a.searchParams.get('membership')), ['mem-tech', 'mem-op']);
    assert.ok(links.every(a => a.searchParams.get('evaluate') === '1' && a.searchParams.get('periodEnd') === '2027-01-31'));
    assert.ok(page.button('仍生成汇总').disabled);
    page.host.querySelector('.export-confirm input').click(); await nextTick();
    page.button('仍生成汇总').click();
    await waitFor(() => page.router.currentRoute.value.name === 'bluehub-evaluation-report', '已保存汇总页');
    assert.deepEqual(posts, [{ periodStart: '2026-08-01', periodEnd: '2027-01-31', organizationId: 'org-bluehub', allowIncomplete: true }]);
    await waitFor(() => page.button('下载 Excel（.xlsx）'), '下载入口');
    assert.equal(page.host.querySelectorAll('[aria-label="本期任职评价汇总表"] tbody tr').length, 2);
    assert.ok(page.text().includes('历史档案评级（不计本期考核）'));
    assert.ok(!page.text().includes('推定') && !page.text().includes('待确认'), '延续档案展示规则，不重现导入标注');
    const before = objectUrls.length; page.button('下载 Excel（.xlsx）').click();
    await waitFor(() => objectUrls.length === before + 1, '工作簿 Blob 下载');
    assert.equal(await objectUrls.at(-1).text(), 'PK-excel');
    const dl = calls.find(c => c.url.endsWith('/report-1/workbook'));
    assert.equal(bearer(dl.options), 'Bearer isolated-front-test');
  } finally { await page.stop(); }
});

test('导出筛选组织部门级联、漏评确认随筛选清空、失败保留输入可重试且阻止重复提交', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT); emptyEvaluationPage();
  let release; let attempts = 0;
  on(url => url.includes('/evaluation-reports/preview'), () => {
    attempts += 1;
    if (attempts === 1) return new Promise(resolve => { release = () => resolve(json({ error: '暂时不可用' }, 503)); });
    return json(reportFixture());
  });
  const page = await mount('/bluehub/evaluations');
  try {
    const settings = await openReportSettings(page);
    let selects = settings.querySelectorAll('select');
    setSelect(selects[2], 'dept-blue-tech'); await nextTick();
    page.button('检查并生成').click(); await waitFor(() => release, '延迟请求');
    assert.ok(page.button('正在检查并生成…').disabled);
    page.button('正在检查并生成…').click(); await settle(); assert.equal(attempts, 1);
    release(); await waitFor(() => page.text().includes('暂时不可用'), '失败提示');
    assert.equal(selects[2].value, 'dept-blue-tech');
    page.button('检查并生成').click(); await waitFor(() => page.host.querySelector('.missing-section'), '重试漏评');
    page.host.querySelector('.export-confirm input').click(); await nextTick();
    setSelect(selects[1], 'org-su'); await nextTick();
    assert.equal(selects[2].value, '', '换组织清空部门');
    assert.deepEqual([...selects[2].options].map(o => o.value), ['', 'dept-su-outreach']);
    assert.equal(page.host.querySelector('.missing-section'), null, '旧名单失效');
    assert.equal(page.button('仍生成汇总'), undefined, '旧确认失效');
  } finally { await page.stop(); }
});

test('导出全部已评价时直接生成，历史列表可分页，普通成员不能读取汇总接口', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT); emptyEvaluationPage();
  const report = reportFixture(); report.rows = []; report.total = 0; report.evaluated = 0; report.missing = 0;
  let posted;
  on(url => url.includes('/evaluation-reports/preview'), () => json(report));
  on((url, opts) => url.endsWith('/evaluation-reports') && opts.method === 'POST', (_url, opts) => { posted = JSON.parse(opts.body); return json(report, 201); });
  on(url => url.endsWith('/evaluation-reports/report-1'), () => json(report));
  const history = Array.from({ length: 100 }, (_, i) => ({ ...report, id: `old-${i}` }));
  on(url => /\/evaluation-reports\?/.test(url), url => json(new URL(url, 'http://test').searchParams.get('offset') === '0' ? history : [{ ...report, id: 'last' }]));
  const page = await mount('/bluehub/evaluations');
  try {
    await openReportSettings(page); page.button('检查并生成').click();
    await waitFor(() => posted, '完整汇总生成'); assert.equal(posted.allowIncomplete, false);
    await page.router.push('/bluehub/evaluations/reports');
    await waitFor(() => page.button('加载更多记录'), '历史分页');
    page.button('加载更多记录').click();
    await waitFor(() => page.host.querySelectorAll('[aria-label="导出记录列表"] tbody tr').length === 101, '第二页历史');
    assert.equal(page.button('加载更多记录'), undefined);
  } finally { await page.stop(); }
  fresh(); bootstrapHandler(MEMBER_BOOT);
  const member = await mount('/bluehub/evaluations/reports/report-1');
  try {
    await waitFor(() => member.text().includes('仅指导教师'), '成员无权限提示');
    assert.equal(member.button('一键导出表格'), undefined);
    assert.equal(calls.filter(c => c.url.includes('/heritage/evaluation-reports')).length, 0);
  } finally { await member.stop(); }
});

test('漏评链接定位已结束的具体任职与期间，不误选另一部门，错配链接不打开表单', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT);
  const ended = { ...mem('mem-ended', 'department_leader', 'dept-blue-op', 'u-member'), name: '陈同学', endedAt: '2026-10-01T00:00:00.000Z' };
  on(url => url.includes('/heritage/members/u-member/timeline'), () => json([]));
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({ organization: ORGS[4], departments: DEPTS, members: [{ ...mem('mem-current', 'member', 'dept-blue-tech', 'u-member'), name: '陈同学', canViewTimeline: true }] }));
  on(url => url.includes('/heritage/activities'), () => json([]));
  on(url => url.includes('/heritage/evaluations'), () => json([]));
  on(url => url.endsWith('/evaluation-memberships/mem-ended'), () => json(ended));
  on(url => url.endsWith('/evaluation-memberships/wrong'), () => json({ ...ended, id: 'wrong', userId: 'someone-else' }));
  const page = await mount('/bluehub/people/u-member?org=org-bluehub&membership=mem-ended&evaluate=1&periodStart=2026-08-01&periodEnd=2027-01-31');
  try {
    await waitFor(() => page.host.querySelector('.teacher-panel'), '自动打开评价');
    const panel = page.host.querySelector('.teacher-panel');
    assert.equal(panel.querySelector('select').value, 'mem-ended');
    assert.deepEqual([...panel.querySelectorAll('input[type="date"]')].map(i => i.value), ['2026-08-01', '2027-01-31']);
    assert.ok(page.text().includes('运营部'));
    await page.router.push('/bluehub/people/u-member?org=org-bluehub&membership=wrong&evaluate=1&periodStart=2026-08-01&periodEnd=2027-01-31');
    await waitFor(() => page.text().includes('不匹配'), '拒绝错配目标');
    assert.equal(page.host.querySelector('.teacher-panel'), null, '不自动评价错误任职');
    await page.router.push('/bluehub/people/u-member?org=org-bluehub&membership=mem-ended&evaluate=1&periodStart=2026-08-01&periodEnd=2027-01-31');
    await waitFor(() => page.host.querySelector('.teacher-panel'), '返回原漏评链接重新定位');
    assert.equal(page.host.querySelector('.teacher-panel select').value, 'mem-ended');
  } finally { await page.stop(); }
});

test('精确评价链接读取任职评价的后续分页，保留旧评价版本后更新', async () => {
  fresh(); bootstrapHandler(TEACHER_BOOT);
  const exact = { ...mem('mem-ended', 'department_leader', 'dept-blue-op', 'u-member'), name: '陈同学', endedAt: '2026-10-01T00:00:00.000Z' };
  on(url => url.includes('/heritage/members/u-member/timeline'), () => json([]));
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({ organization: ORGS[4], departments: DEPTS, members: [] }));
  on(url => url.includes('/heritage/activities'), () => json([]));
  on(url => url.endsWith('/evaluation-memberships/mem-ended'), () => json(exact));
  const matching = { id: 'e-existing', membershipId: 'mem-ended', userId: 'u-member', organizationId: 'org-bluehub', departmentId: 'dept-blue-op', role: 'department_leader', teacherId: 'u-teacher', periodStart: '2026-08-01', periodEnd: '2027-01-31', rating: '优秀', comment: '已有评价，保留内容', version: 7, updatedAt: '2026-10-20T00:00:00Z' };
  let post;
  on((url, options) => url.endsWith('/heritage/evaluations') && options.method === 'POST', (_url, options) => { post = JSON.parse(options.body); return json({ ...matching, ...post, version: 8 }, 201); });
  on(url => url.includes('/heritage/evaluations'), url => {
    const params = new URL(url, 'http://test').searchParams;
    if (params.get('membershipId') !== 'mem-ended') return json([]);
    return json(params.get('offset') === '0' ? Array.from({ length: 100 }, (_, i) => ({ ...matching, id: `newer-${i}`, periodStart: '2027-02-01', periodEnd: '2027-07-31' })) : [matching]);
  });
  const page = await mount('/bluehub/people/u-member?org=org-bluehub&membership=mem-ended&evaluate=1&periodStart=2026-08-01&periodEnd=2027-01-31');
  try {
    await waitFor(() => page.host.querySelector('.teacher-panel'), '历史分页后打开评价');
    assert.equal(page.host.querySelector('.teacher-panel textarea').value, '已有评价，保留内容');
    assert.ok(page.host.querySelector('input[name="heritage-rating"][value="优秀"]').checked);
    page.button('更新本期间评价').click();
    await waitFor(() => post, '更新已有评价');
    assert.equal(post.expectedVersion, 7);
    assert.equal(post.membershipId, 'mem-ended');
  } finally { await page.stop(); }
});

test('申请页行政班先选年级再选班级，切年级清空班级，班委职务提交具体岗位', async()=>{
  fresh();
  const classes=[{id:'g24',organizationId:'org-classes',parentId:null,name:'2024级',version:1},{id:'g25',organizationId:'org-classes',parentId:null,name:'2025级',version:1},{id:'c24',organizationId:'org-classes',parentId:'g24',name:'一班',version:1},{id:'c25',organizationId:'org-classes',parentId:'g25',name:'一班',version:1}];
  bootstrapHandler({...GUEST_BOOT,departments:[...DEPTS,...classes]});
  const posts=[];
  on((url,options)=>url.endsWith('/heritage/applications')&&options.method==='POST',(_url,options)=>{posts.push(JSON.parse(options.body));return json({id:'application',status:'pending'},201);});
  const page=await mount('/bluehub/join');
  try{
    await waitFor(()=>page.host.querySelector('.join-form select option[value="org-classes"]'),'班级组织');
    setSelect(page.host.querySelector('.join-form select'),'org-classes');await nextTick();
    let grade=page.host.querySelector('select[aria-label="班级所属年级"]');assert.ok(grade);
    setSelect(grade,'g24');await nextTick();
    let classSelect=page.host.querySelectorAll('.join-form select')[3];
    assert.ok([...classSelect.options].some(o=>o.value==='c24'));
    assert.ok(![...classSelect.options].some(o=>o.value==='c25'),'不能混入其他年级的一班');
    setSelect(classSelect,'c24');setSelect(grade,'g25');await nextTick();assert.equal(classSelect.value,'','切年级清空旧班级');
    setInput(page.host.querySelector('.join-form input'),'李四');
    page.host.querySelector('.join-form form').dispatchEvent(new dom.Event('submit',{bubbles:true,cancelable:true}));await settle();
    assert.equal(posts.length,0,'未选有效班级不能提交');
    setSelect(page.host.querySelectorAll('.join-form select')[1],'班长');await nextTick();
    grade=page.host.querySelector('select[aria-label="班级所属年级"]');setSelect(grade,'g24');await nextTick();
    classSelect=page.host.querySelectorAll('.join-form select')[3];setSelect(classSelect,'c24');
    setSelect(page.host.querySelector('select[aria-label="入学年级"]'),'2025');
    page.host.querySelector('.join-form form').dispatchEvent(new dom.Event('submit',{bubbles:true,cancelable:true}));
    await waitFor(()=>posts.length===1,'班长职务申请');
    assert.deepEqual(posts[0],{organizationId:'org-classes',departmentId:'c24',role:'department_leader',positionTitle:'班长',applicantName:'李四',admissionYear:2025});
  }finally{await page.stop();}
});

test('个人主页实名保存与审批使用选中的申请版本，不显示申请人的登录身份', async()=>{
  fresh();bootstrapHandler(LEADER_BOOT);
  const mine={realName:'张三',memberships:LEADER_BOOT.memberships,applications:[]};
  let saved='',decision;
  on((url,options)=>url.endsWith('/heritage/profile')&&options.method==='PUT',(_url,options)=>{saved=JSON.parse(options.body).realName;return json({...mine,realName:saved});});
  on(url=>url.endsWith('/heritage/profile'),()=>json(mine));
  const application={id:'app-branch',admissionYear:2025,applicantName:'李四',userId:'person_opaque',organizationId:'org-bluehub',departmentId:'dept-blue-tech',role:'member',kind:'join',status:'pending',createdAt:'2026-10-01',version:3};
  let pending=true;
  on((url,options)=>url.includes('/heritage/applications')&&options.method==='GET',()=>json(pending?[application]:[]));
  on(url=>url.includes('/applications/app-branch/decision'),(_url,options)=>{decision=JSON.parse(options.body);pending=false;return json({...application,status:'approved',version:4});});
  const page=await mount('/bluehub/profile');
  try{
    await waitFor(()=>page.button('编辑个人信息'),'个人信息');assert.ok(!page.text().includes('载入失败'));
    page.button('编辑个人信息').click();await nextTick();setInput(page.host.querySelector('.profile-name-form input'),'张同学');page.button('保存个人信息').click();
    await waitFor(()=>saved==='张同学','保存实名');await waitFor(()=>page.text().includes('个人信息已保存'),'保存反馈');
    await page.router.push('/bluehub/profile?view=review');await nextTick();
    assert.ok(page.text().includes('李四'));assert.ok(!page.text().includes('person_opaque'));
    page.button('通过').click();await waitFor(()=>decision,'审批提交');
    assert.deepEqual(decision,{decision:'approved',expectedVersion:3});
    await waitFor(()=>page.text().includes('暂无需要你审批'),'审批后刷新');
  }finally{await page.stop();}
});


test('路由组织决定页头身份，自己的足迹选择有效任职组织', async () => {
  fresh();
  const union = {...mem('mem-union','organization_leader',null),organizationId:'org-su'};
  bootstrapHandler({...MEMBER_BOOT,memberships:[...MEMBER_BOOT.memberships,union]});
  const page = await mount('/bluehub/atlas/org-su');
  try {
    await waitFor(()=>page.host.querySelector('.bh-identity'),'身份载入');
    assert.match(page.host.querySelector('.bh-identity').textContent,/组织负责人/);
    assert.equal(component.useHeritageSession().state.currentOrganizationId,'org-su');
    await page.router.push('/bluehub/library'); await settle();
    component.useHeritageSession().setCurrentOrganization('org-turing');await settle();
    const own = page.links().find(item=>item.text==='个人足迹');
    assert.ok(own.href.includes('org=org-bluehub'),'自己的足迹不能落到无任职的上次浏览组织');
  } finally {await page.stop();}
});

test('个人主页保留已结束任职并直接进入对应历史足迹', async () => {
  fresh();bootstrapHandler(MEMBER_BOOT);
  const ended={...mem('mem-ended','department_leader','dept-blue-op'),positionTitle:'运营部长',startedAt:'2023-09-01',endedAt:'2024-08-31'};
  on(url=>url.endsWith('/heritage/profile'),()=>json({realName:'张三',memberships:[...MEMBER_BOOT.memberships,ended],applications:[]}));
  const page=await mount('/bluehub/profile');
  try {
    await waitFor(()=>page.host.querySelector('[aria-label="历史任职"]'),'已结束任职');
    assert.match(page.host.querySelector('[aria-label="历史任职"]').textContent,/运营部长/);
    const history=page.links().find(item=>item.href.includes('membership=mem-ended'));
    assert.ok(history && history.href.includes('org=org-bluehub'));
    assert.ok(!page.host.querySelector('[aria-label="历史任职"]').textContent.includes('进入组织'),'结束任职不提供组织访问入口');
  }finally{await page.stop();}
});


test('本人已结束任职可回看历史，无当前组织访问时不提供编辑入口',async()=>{
  fresh();bootstrapHandler(MEMBER_BOOT);
  const ended={...mem('mem-ended','department_leader','dept-blue-op'),startedAt:'2023-09-01',endedAt:'2024-08-31',positionTitle:'运营部长'};
  on(url=>url.endsWith('/heritage/profile'),()=>json({realName:'张三',memberships:[...MEMBER_BOOT.memberships,ended],applications:[]}));
  on(url=>url.includes('/heritage/organizations/'),()=>json({error:'无当前组织权限'},403));
  on(url=>url.includes('/heritage/members/'),()=>json([{id:'old-record',membershipId:'mem-ended',userId:'u-self',title:'历史工作',content:'历史贡献保留',reflection:'',version:1,updatedAt:'2024-01-01',authorName:'张三',activityTitle:'旧活动',activityId:'old-act',createdAt:'2024-01-01',visibility:'public',files:[],tags:[],canManage:false,canDelete:false}]));
  const page=await mount('/bluehub/people/u-self?org=org-bluehub&membership=mem-ended');
  try{
    await waitFor(()=>page.text().includes('历史工作'),'历史记录');
    assert.match(page.text(),/运营部长/);
    assert.equal(page.button('＋ 记录一段工作'),undefined);
    assert.match(page.text(),/任职已结束/);
    assert.ok(!page.host.querySelector('.timeline-entry .record-edit'),'历史任职不能编辑');
  }finally{await page.stop();}
});


test('直接活动链接载入后使用该活动组织的身份上下文',async()=>{
 fresh();bootstrapHandler({...LEADER_BOOT,memberships:[{...LEADER_BOOT.memberships[0],organizationId:'org-su'}]});
 on(url=>url.includes('/heritage/activities/direct-activity'),()=>json({id:'direct-activity',organizationId:'org-su',departmentId:null,title:'直属活动',content:'内容',date:'2026-10-01',version:1,canManage:true,contributions:[]}));
 const session=component.useHeritageSession();session.setCurrentOrganization('org-turing');
 const page=await mount('/bluehub/activities/direct-activity');
 try{
  await waitFor(()=>page.text().includes('直属活动'),'活动载入');
  assert.equal(session.state.currentOrganizationId,'org-su');
  assert.match(page.host.querySelector('.bh-identity').textContent,/组织负责人/);
 }finally{await page.stop();}
});

test('活动详情按成员分栏，工作内容排在文档之前',async()=>{
 fresh();bootstrapHandler(MEMBER_BOOT);
 const contribution=(id,userId,membershipId,authorName,content,files=[])=>({id,userId,membershipId,activityId:'grouped-activity',organizationId:'org-bluehub',departmentId:'dept-blue-tech',title:`${authorName}的工作`,content,reflection:'',visibility:'public',createdAt:'2026-10-01T10:00:00Z',updatedAt:'2026-10-01T10:00:00Z',deletedAt:null,version:1,authorName,activityTitle:'迎新活动',canManage:false,files,tags:[]});
 on(url=>url.includes('/heritage/activities/grouped-activity'),()=>json({
  id:'grouped-activity',organizationId:'org-bluehub',departmentId:'dept-blue-tech',title:'迎新活动',content:'活动说明',date:'2026-10-01',version:1,createdBy:'u-self',canManage:true,
  contributions:[
   contribution('r-zhang-1','u-self','mem-1','张三','张三负责摊位搭建',[{id:'file-1',recordId:'r-zhang-1',name:'摊位图.png',sizeBytes:2048,createdAt:'2026-10-01'}]),
   contribution('r-li','u-peer','mem-9','李四','李四负责值班排班'),
   contribution('r-zhang-2','u-self','mem-1','张三','张三补充现场照片'),
  ],
 }));
 const page=await mount('/bluehub/activities/grouped-activity');
 try{
  await waitFor(()=>page.host.querySelectorAll('.contributor-column').length===2,'成员分栏');
  const zhang=page.host.querySelector('[data-contributor="u-self"]');const li=page.host.querySelector('[data-contributor="u-peer"]');
  assert.ok(zhang&&li);
  assert.match(zhang.textContent,/张三负责摊位搭建/);assert.match(zhang.textContent,/张三补充现场照片/);assert.match(zhang.textContent,/文档（1）/);
  const works=zhang.querySelector('.contributor-works');const docs=zhang.querySelector('.contributor-documents');
  assert.ok(works.compareDocumentPosition(docs)&dom.Node.DOCUMENT_POSITION_FOLLOWING,'工作内容应在文档之前');
  assert.match(li.textContent,/李四负责值班排班/);assert.match(li.textContent,/暂未上传附件文档/);
  assert.ok(!page.host.querySelector('.document-card'),'活动页不再使用书房文档卡片');
 }finally{await page.stop();}
});

const directDocument = (id, organizationId) => ({
 id, organizationId, departmentId:null, userId:'u-self', membershipId:'mem-org',activityId:'act-1',
 title:`资料-${id}`,content:'资料正文',reflection:'',visibility:'public',createdAt:'2026-10-01',updatedAt:'2026-10-01',
 deletedAt:null,version:1,authorName:'张三',activityTitle:'活动',canManage:false,files:[],tags:[],
});

test('直接资料链接载入后使用该资料组织的身份上下文',async()=>{
 fresh();bootstrapHandler({...LEADER_BOOT,memberships:[{...LEADER_BOOT.memberships[0],organizationId:'org-su'}]});
 on(url=>url.includes('/heritage/records/direct-doc'),()=>json(directDocument('direct-doc','org-su')));
 on(url=>url.includes('/heritage/library'),()=>json([]));
 const session=component.useHeritageSession();session.setCurrentOrganization('org-turing');
 const page=await mount('/bluehub/library/direct-doc');
 try{
  await waitFor(()=>page.text().includes('资料-direct-doc'),'资料载入');
  assert.equal(session.state.currentOrganizationId,'org-su');
  assert.match(page.host.querySelector('.bh-identity').textContent,/组织负责人/);
 }finally{await page.stop();}
});

test('已离开的资料请求完成后不能覆盖新页面的组织身份',async()=>{
 fresh();bootstrapHandler(LEADER_BOOT);
 let resolveOld;
 on(url=>url.includes('/heritage/records/slow-doc'),()=>new Promise(resolve=>{resolveOld=()=>resolve(json(directDocument('slow-doc','org-su')));}));
 on(url=>url.includes('/heritage/records/current-doc'),()=>json(directDocument('current-doc','org-bluehub')));
 on(url=>url.includes('/heritage/library'),()=>json([]));
 const page=await mount('/bluehub/library/slow-doc');
 try{
  await waitFor(()=>resolveOld,'旧请求已发出');
  await page.router.push('/bluehub/library/current-doc');
  await waitFor(()=>page.text().includes('资料-current-doc'),'新资料载入');
  resolveOld();await settle();await settle();
  assert.equal(component.useHeritageSession().state.currentOrganizationId,'org-bluehub');
  assert.ok(!page.text().includes('资料-slow-doc'));
 }finally{await page.stop();}
});

test('离开活动页面后旧活动请求不能覆盖资料页身份',async()=>{
 fresh();bootstrapHandler(LEADER_BOOT);
 let resolveOld;
 on(url=>url.includes('/heritage/activities/slow-activity'),()=>new Promise(resolve=>{resolveOld=()=>resolve(json({id:'slow-activity',organizationId:'org-su',departmentId:null,title:'旧活动',content:'',date:'2026-10-01',version:1,canManage:false,contributions:[]}));}));
 on(url=>url.includes('/heritage/records/current-doc'),()=>json(directDocument('current-doc','org-bluehub')));
 on(url=>url.includes('/heritage/library'),()=>json([]));
 const page=await mount('/bluehub/activities/slow-activity');
 try{
  await waitFor(()=>resolveOld,'旧活动请求');
  await page.router.push('/bluehub/library/current-doc');
  await waitFor(()=>page.text().includes('资料-current-doc'),'新资料载入');
  resolveOld();await settle();await settle();
  assert.equal(component.useHeritageSession().state.currentOrganizationId,'org-bluehub');
 }finally{await page.stop();}
});

test('所有组织加入与提权必填入学年级，提交整数并与行政班定位区分', async()=>{
  fresh(); bootstrapHandler(GUEST_BOOT);
  const posts=[];
  on((url,options)=>url.endsWith('/heritage/applications')&&options.method==='POST',(_url,options)=>{posts.push(JSON.parse(options.body));return json({id:'cohort-app',status:'pending'},201);});
  const page=await mount('/bluehub/join');
  try {
    await waitFor(()=>page.host.querySelector('.join-form select option[value="org-bluehub"]'),'组织选项');
    setSelect(page.host.querySelector('.join-form select'),'org-bluehub');await nextTick();
    setInput(page.host.querySelector('.join-form input'),'张同学');
    page.host.querySelector('.join-form form').dispatchEvent(new dom.Event('submit',{bubbles:true,cancelable:true}));await settle();
    assert.equal(posts.length,0,'缺入学年级不能发送加入申请');
    assert.match(page.text(),/请选择入学年级/);
    const cohort=page.host.querySelector('select[aria-label="入学年级"]');assert.ok(cohort,'所有组织都显示入学年级');
    for(const year of ['2024','2025','2026']) assert.ok([...cohort.options].some(o=>o.value===year));
    setSelect(cohort,'2025');setSelect(page.host.querySelectorAll('.join-form select')[1],'organization_leader');await nextTick();
    assert.equal(cohort.value,'2025','切岗位不丢入学年级');
    page.host.querySelector('.join-form form').dispatchEvent(new dom.Event('submit',{bubbles:true,cancelable:true}));
    await waitFor(()=>posts.length===1,'带年级的负责人申请');
    assert.equal(posts[0].admissionYear,2025);assert.equal(posts[0].role,'organization_leader');
  } finally {await page.stop();}
});

test('个人资料可保存入学年级，旧待审批申请可直接处理并同步数字角标', async()=>{
  fresh();bootstrapHandler(LEADER_BOOT);
  let saved;
  const mine={realName:'张同学',admissionYear:null,memberships:LEADER_BOOT.memberships,applications:[]};
  on((url,options)=>url.endsWith('/heritage/profile')&&options.method==='PUT',(_url,options)=>{saved=JSON.parse(options.body);return json({...mine,...saved});});
  on(url=>url.endsWith('/heritage/profile'),()=>json(mine));
  let decided=false;
  on(url=>url.endsWith('/applications/pending-count'),()=>json({count:decided?0:1}));
  on((url,options)=>url.endsWith('/applications/legacy/decision')&&options.method==='POST',(_url,options)=>{assert.deepEqual(JSON.parse(options.body),{decision:'approved',expectedVersion:1});decided=true;return json({status:'approved'});});
  on((url,options)=>url.includes('/heritage/applications?')&&options.method==='GET',()=>json(decided?[]:[{id:'legacy',applicantName:'旧同学',organizationId:'org-bluehub',departmentId:null,role:'member',kind:'join',status:'pending',createdAt:'2025-01-01',version:1,admissionYear:null}]));
  const page=await mount('/bluehub/profile');
  try {
    await waitFor(()=>page.button('编辑个人信息'),'资料');page.button('编辑个人信息').click();await nextTick();
    const cohort=page.host.querySelector('.profile-name-form select[aria-label="入学年级"]');assert.ok(cohort);
    setSelect(cohort,'2024');page.host.querySelector('.profile-name-form').dispatchEvent(new dom.Event('submit',{bubbles:true,cancelable:true}));
    await waitFor(()=>saved,'保存入学年级');assert.equal(saved.admissionYear,2024);
    await page.router.push('/bluehub/profile?view=review');await settle();
    assert.doesNotMatch(page.text(),/请拒绝后/);assert.equal(page.button('通过').disabled,false);
    assert.equal(page.host.querySelector('.bh-rail .bh-notification-badge')?.textContent.trim(),'1');
    assert.equal(page.host.querySelector('[aria-label="个人信息"] .bh-notification-badge')?.textContent.trim(),'1');
    page.button('通过').click();
    await waitFor(()=>decided && page.text().includes('暂无需要你审批'),'旧申请可通过');
    assert.equal(page.host.querySelectorAll('.bh-notification-badge').length,0,'处理完后角标消失');
  } finally {await page.stop();}
});

test('负责人编辑当前任职可补录入学年级并保留原岗位角色和部门', async()=>{
  fresh();bootstrapHandler(LEADER_BOOT);
  let person={...mem('cohort-member','member','dept-blue-tech','peer'),name:'旧同学',admissionYear:2024,positionTitle:'干事',version:4,canViewTimeline:true};
  let posted;
  on((url,options)=>url.endsWith('/heritage/organizations/org-bluehub')&&options.method==='GET',()=>json({organization:ORGS[4],departments:DEPTS.filter(d=>d.organizationId==='org-bluehub'),members:[person]}));
  on(url=>url.includes('/heritage/archives?'),()=>json([]));
  on((url,options)=>url.endsWith('/members/cohort-member/appointment')&&options.method==='PUT',(_url,options)=>{posted=JSON.parse(options.body);person={...person,...posted,version:5};return json(person);});
  const page=await mount('/bluehub/atlas/org-bluehub?department=dept-blue-tech');
  try {
    await waitFor(()=>page.host.querySelector('[data-member-id="cohort-member"]'),'任职');page.button('进入编辑模式').click();await nextTick();
    page.host.querySelector('[data-member-id="cohort-member"]').click();await nextTick();page.button('编辑岗位与权限').click();await nextTick();
    const field=page.host.querySelector('.dialog-form select[aria-label="入学年级"]');assert.ok(field);assert.equal(field.value,'2024');
    setSelect(field,'2025');page.host.querySelector('.dialog-form').dispatchEvent(new dom.Event('submit',{bubbles:true,cancelable:true}));
    await waitFor(()=>posted,'补录任职年级');
    assert.deepEqual(posted,{departmentId:'dept-blue-tech',positionTitle:'干事',role:'member',admissionYear:2025,expectedVersion:4,expectedDepartmentId:'dept-blue-tech'});
    await waitFor(()=>!page.host.querySelector('.dialog-form'),'保存后关闭');
    assert.ok(page.host.querySelector('[data-admission-year="2025"] [data-member-id="cohort-member"]'));
  } finally {await page.stop();}
});

test('个人主页入口显示真实待审批数，失焦期间的新申请在重新聚焦后更新，撤销管理权后消失',async()=>{
  fresh();let leader=true;let count=113;
  bootstrapHandler(()=>({...LEADER_BOOT,pendingApprovalCount:leader?count:0,memberships:leader?LEADER_BOOT.memberships:MEMBER_BOOT.memberships}));
  on(url=>url.endsWith('/applications/pending-count'),()=>json({count:leader?count:0}));
  on(url=>url.endsWith('/heritage/profile'),()=>json({realName:'张三',memberships:LEADER_BOOT.memberships,applications:[]}));
  on(url=>url.includes('/heritage/applications?'),()=>json([]));
  const page=await mount('/bluehub/library');
  try {
    await waitFor(()=>page.host.querySelector('.bh-rail .bh-notification-badge'),'入口红点');
    assert.equal(page.host.querySelector('.bh-rail .bh-notification-badge').textContent.trim(),'113','不按第一页数量或99+截断');
    count=114;dom.dispatchEvent(new dom.Event('focus'));
    await waitFor(()=>page.host.querySelector('.bh-rail .bh-notification-badge')?.textContent.trim()==='114','重新聚焦同步待办');
    leader=false;await component.useHeritageSession().loadSession();await settle();
    assert.equal(page.host.querySelectorAll('.bh-notification-badge').length,0,'普通成员不残留角标');
  }finally{await page.stop();}
});

test('切换身份后迟到的待审批数量不得覆盖新身份',async()=>{
  fresh();let leader=true;let resolveCount;
  bootstrapHandler(()=>({...LEADER_BOOT,pendingApprovalCount:leader?2:0,memberships:leader?LEADER_BOOT.memberships:MEMBER_BOOT.memberships}));
  on(url=>url.endsWith('/applications/pending-count'),()=>new Promise(resolve=>{resolveCount=resolve;}));
  const session=component.useHeritageSession();await session.loadSession();
  const request=session.refreshPendingApprovalCount();await waitFor(()=>resolveCount,'计数请求');
  leader=false;await session.loadSession();
  resolveCount(json({count:2}));await request;
  assert.equal(session.state.pendingApprovalCount,0);
});

test('申请被另一位负责人处理后刷新审批列表和入口数量，不继续保留可点的旧申请',async()=>{
  fresh();bootstrapHandler({...LEADER_BOOT,pendingApprovalCount:1});let stale=false;
  on(url=>url.endsWith('/heritage/profile'),()=>json({realName:'张三',memberships:LEADER_BOOT.memberships,applications:[]}));
  on(url=>url.endsWith('/applications/pending-count'),()=>json({count:stale?0:1}));
  on((url,options)=>url.includes('/heritage/applications?')&&options.method==='GET',()=>json(stale?[]:[{id:'other-handled',applicantName:'同学',organizationId:'org-bluehub',role:'member',kind:'join',status:'pending',createdAt:'2026-10-23',version:1}]));
  on((url,options)=>url.endsWith('/applications/other-handled/decision')&&options.method==='POST',()=>{stale=true;return json({error:'申请已处理，请刷新'},409);});
  const page=await mount('/bluehub/profile?view=review');
  try{
    await waitFor(()=>page.button('通过'),'审批按钮');page.button('通过').click();
    await waitFor(()=>page.text().includes('申请已处理，请刷新')&&page.text().includes('暂无需要你审批'),'冲突后刷新');
    assert.equal(page.button('通过'),undefined);
    assert.equal(page.host.querySelectorAll('.bh-notification-badge').length,0);
  }finally{await page.stop();}
});


test('较慢的旧审批名单不会覆盖新计数，计数刷新缓慢也不阻塞个人信息',async()=>{
  fresh();bootstrapHandler({...LEADER_BOOT,pendingApprovalCount:2});let resolveProfile;let resolveCounter;let countCalls=0;
  on(url=>url.endsWith('/heritage/profile'),()=>new Promise(resolve=>{resolveProfile=resolve;}));
  on(url=>url.includes('/heritage/applications?'),()=>json([{id:'earlier',applicantName:'同学',organizationId:'org-bluehub',role:'member',kind:'join',status:'pending',createdAt:'2026-10-23',version:1}]));
  on(url=>url.endsWith('/applications/pending-count'),()=>++countCalls===1?json({count:2}):new Promise(resolve=>{resolveCounter=resolve;}));
  const page=await mount('/bluehub/profile');
  try{
    await waitFor(()=>resolveProfile,'延迟资料请求');
    const session=component.useHeritageSession();await session.refreshPendingApprovalCount();
    assert.equal(session.state.pendingApprovalCount,2);
    resolveProfile(json({realName:'张三',memberships:LEADER_BOOT.memberships,applications:[]}));
    await waitFor(()=>page.button('编辑个人信息'),'计数未返回也先显示资料');
    assert.equal(session.state.pendingApprovalCount,2,'旧名单一条不能把新计数二条覆盖');
  }finally{resolveCounter?.(json({count:2}));await page.stop();}
});

test('复盘成果池逐条展示独立标题、正文预览与组织，并保留关键词和组织筛选', async () => {
  fresh(); bootstrapHandler(MEMBER_BOOT);
  const record={tags:['经验'],id:'reflection-1',title:'工作记录原标题',reflectionTitle:'舞台应急经验',reflection:'备用话筒要在开场前逐一测试。',content:'工作正文',organizationId:'org-bluehub',departmentId:'dept-blue-tech',authorName:'张三',activityTitle:'迎新晚会',files:[],updatedAt:'2026-10-01',createdAt:'2026-10-01',sourceDate:'2026-10-01',sourceDateLabel:'2026年10月1日',sourceAcademicYear:2026};
  on(url=>url.includes('/heritage/reflections'),()=>json([record,{...record,id:'reflection-2',reflectionTitle:'人员交接清单',reflection:'交接时确认责任人。'}]));
  const page=await mount('/bluehub/library?pool=reflection');
  try {
    await waitFor(()=>page.text().includes('舞台应急经验'),'复盘独立标题');
    const rows=page.host.querySelectorAll('.reflection-row');
    assert.equal(rows.length,2);
    assert.match(rows[0].textContent,/备用话筒/);
    assert.match(rows[0].textContent,/Blue Hub/);
    assert.equal(page.host.querySelector('.document-cover'),null,'复盘无需书籍封面');
    assert.equal(page.host.querySelector('.layout-toggle'),null,'复盘保持一行一条');
    assert.ok(page.links().some(link=>link.href.endsWith('/library/reflection-1')));
    setInput(page.host.querySelector('.library-search input'),'话筒');
    await waitFor(()=>calls.some(call=>call.url.includes('/reflections?')&&call.url.includes('search='+encodeURIComponent('话筒'))),'复盘关键词请求');
    [...page.host.querySelectorAll('.category-tabs button')].find(button=>button.textContent==='Blue Hub').click();
    await waitFor(()=>calls.some(call=>call.url.includes('/reflections?')&&call.url.includes('organizationId=org-bluehub')),'组织筛选请求');
  } finally {await page.stop();}
});

test('足迹编辑将复盘标题和复盘正文分别提交，重新编辑时分别回填', async () => {
  fresh(); bootstrapHandler(MEMBER_BOOT);
  const record={tags:[],id:'reflection-edit',userId:'u-self',membershipId:'mem-1',activityId:'act-1',organizationId:'org-bluehub',departmentId:'dept-blue-tech',title:'工作标题',content:'工作正文',reflectionTitle:'经验标题',reflection:'经验正文',visibility:'public',createdAt:'2026-09-20',updatedAt:'2026-09-20',version:1,authorName:'张三',activityTitle:'纳新宣讲',canManage:true,files:[]};
  on(url=>url.includes('/heritage/members/u-self/timeline'),()=>json([record]));
  on(url=>url.includes('/heritage/organizations/org-bluehub'),()=>json({organization:ORGS[4],departments:DEPTS.filter(d=>d.organizationId==='org-bluehub'),members:[{...MEMBER_BOOT.memberships[0],name:'张三',canViewTimeline:true}]}));
  on(url=>url.includes('/heritage/activities'),()=>json([{id:'act-1',organizationId:'org-bluehub',departmentId:'dept-blue-tech',title:'纳新宣讲',date:'2026-09-20'}]));
  const saves=[];
  on((url,options)=>url.endsWith('/heritage/records/reflection-edit')&&options.method==='PUT',(_url,options)=>{saves.push(JSON.parse(options.body));return json({...record,...saves.at(-1)});});
  const page=await mount('/bluehub/people/u-self?org=org-bluehub');
  try {
    await waitFor(()=>page.host.querySelector('.timeline-title'),'已有记录');
    page.host.querySelector('.timeline-title').click();await settle();
    page.button('编辑').click();await settle();
    const dialog=page.host.querySelector('dialog[open]');
    const title=dialog.querySelector('[aria-label="复盘标题"]');
    assert.ok(title,'复盘标题有单独的输入框');
    assert.equal(title.value,'经验标题');
    const body=dialog.querySelector('[aria-label="复盘正文"]');
    assert.equal(body.value,'经验正文');
    setInput(title,'修订经验标题');setInput(body,'修订经验正文');
    page.button('保存记录').click();
    await waitFor(()=>saves.length===1,'编辑请求');
    assert.equal(saves[0].reflectionTitle,'修订经验标题');
    assert.equal(saves[0].reflection,'修订经验正文');
    assert.equal(saves[0].title,'工作标题');
  } finally {await page.stop();}
});


test('个人足迹记录附件支持分次累加选择、单项移除与空文件忽略', async () => {
  fresh(); bootstrapHandler(MEMBER_BOOT);
  on(url => url.includes('/heritage/members/u-self/timeline'), () => json([]));
  on(url => url.includes('/heritage/organizations/org-bluehub'), () => json({
    organization: ORGS[4],
    departments: DEPTS.filter(d => d.organizationId === 'org-bluehub'),
    members: [{ ...MEMBER_BOOT.memberships[0], name: '张三', canViewTimeline: true }],
  }));
  on(url => url.includes('/heritage/activities'), () => json([
    { id: 'act-1', organizationId: 'org-bluehub', departmentId: 'dept-blue-tech', title: '秋季招新', date: '2026-10-01' },
  ]));
  const uploaded = [];
  on((url, options) => url.endsWith('/heritage/records') && options.method === 'POST', (_url, options) => json({
    id: 'rec-multi', ...JSON.parse(options.body), userId: 'u-self', createdAt: '2026-10-01', updatedAt: '2026-10-01',
    version: 1, authorName: '张三', activityTitle: '秋季招新', canManage: true, files: [],
  }, 201));
  on((url, options) => url.endsWith('/heritage/records/rec-multi/files') && options.method === 'POST', (_url, options) => {
    uploaded.push(decodeURIComponent(options.headers['X-Filename'] || ''));
    return json({ id: `f-${uploaded.length}`, recordId: 'rec-multi', name: uploaded.at(-1), sizeBytes: 4, createdAt: '2026-10-01' }, 201);
  });

  const page = await mount('/bluehub/people/u-self?org=org-bluehub');
  try {
    await waitFor(() => page.button('＋ 记录一段工作'), '足迹编辑器入口');
    page.button('＋ 记录一段工作').click();
    await nextTick();
    const dialog = page.host.querySelector('dialog[open]');
    const input = dialog.querySelector('input[type="file"]');
    const pick = files => {
      Object.defineProperty(input, 'files', { configurable: true, value: files });
      input.dispatchEvent(new dom.Event('change', { bubbles: true }));
    };

    const f1 = new dom.window.File(['alpha'], '方案一.pdf', { type: 'application/pdf', lastModified: 100 });
    const fEmpty = new dom.window.File([], '空文件.txt', { type: 'text/plain', lastModified: 101 });
    const f2 = new dom.window.File(['beta'], '现场图.png', { type: 'image/png', lastModified: 102 });
    const f3 = new dom.window.File(['gamma'], '总结.docx', { type: 'application/octet-stream', lastModified: 103 });

    pick([f1, fEmpty]);
    await nextTick();
    assert.equal(dialog.querySelectorAll('.pending-file-item').length, 1);
    assert.match(dialog.querySelector('.file-notice').textContent, /已忽略 1 个空文件/);

    pick([f2, f3]);
    await nextTick();
    assert.deepEqual([...dialog.querySelectorAll('.pending-file-name')].map(n => n.textContent), ['方案一.pdf', '现场图.png', '总结.docx']);

    dialog.querySelector('[aria-label="移除待上传附件 现场图.png"]').click();
    await nextTick();
    assert.deepEqual([...dialog.querySelectorAll('.pending-file-name')].map(n => n.textContent), ['方案一.pdf', '总结.docx']);

    setSelect(dialog.querySelectorAll('select')[1], 'act-1');
    setInput(dialog.querySelector('input[placeholder*="复盘"]'), '招新复盘');
    setInput(dialog.querySelector('textarea'), '完成多附件汇总');
    page.button('保存记录').click();

    await waitFor(() => uploaded.length === 2 && !page.host.querySelector('dialog[open]'), '多附件依次上传完成');
    assert.deepEqual(uploaded, ['方案一.pdf', '总结.docx']);
    assert.match(page.text(), /2 个附件已上传/);
  } finally { await page.stop(); }
});
