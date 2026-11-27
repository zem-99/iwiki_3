// 组织传承库 v1 展示行为回归测试：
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
  if (text.includes('/heritage/applications') && options.method !== 'POST' && !text.includes('/decision')) return json([]);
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
      "export { default as ArchiveDoc } from './features/bluehub/BlueHubArchiveDoc.vue';",
      "export { default as Library } from './features/bluehub/BlueHubLibrary.vue';",
      "export { default as Organizations } from './features/bluehub/BlueHubOrganizations.vue';",
      "export { default as Person } from './features/bluehub/BlueHubPerson.vue';",
      "export { default as ArchivePerson } from './features/bluehub/BlueHubArchivePerson.vue';",
      "export { default as Evaluations } from './features/bluehub/BlueHubEvaluations.vue';",
      "export { academicYearForDate, academicYearLabel, academicYearRange } from './features/bluehub/academic-year.ts';",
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
const placeholder = { render: () => null };
const routes = [
  { path: '/bluehub/library', name: 'bluehub-library', component: component.Library },
  { path: '/bluehub/organizations', name: 'bluehub-organizations', component: component.Organizations },
  { path: '/bluehub/profile', name: 'bluehub-profile', component: placeholder },
  { path: '/bluehub/people/:userId', name: 'bluehub-person', component: component.Person },
  { path: '/bluehub/archives/:personId', name: 'bluehub-archive-person', component: component.ArchivePerson },
  { path: '/bluehub/evaluations', name: 'bluehub-evaluations', component: component.Evaluations },
  { path: '/bluehub/atlas/:orgId?', name: 'bluehub-atlas', component: placeholder },
  { path: '/bluehub/library/:recordId', name: 'bluehub-document', component: placeholder },
  { path: '/bluehub/archives/documents/:docId', name: 'bluehub-archive-doc', component: component.ArchiveDoc },
  { path: '/bluehub/activities/:activityId', name: 'bluehub-activity', component: placeholder },
  { path: '/bluehub/evaluations/reports', name: 'bluehub-evaluation-reports', component: placeholder },
  { path: '/bluehub/evaluations/reports/:reportId', name: 'bluehub-evaluation-report', component: placeholder },
];
const setInput = (el, value) => { el.value = value; el.dispatchEvent(new dom.Event('input', { bubbles: true })); };
const setSelect = (el, value) => { el.value = value; el.dispatchEvent(new dom.Event('change', { bubbles: true })); };

function boot(payload = MEMBER_BOOT) {
  fresh(); bootstrapHandler(payload);
  Object.assign(component.useHeritageSession().state, {
    loaded: true, user: payload.user, isTeacher: payload.permissions.isTeacher,
    organizations: payload.organizations, departments: payload.departments,
    memberships: payload.memberships, applications: [], linkedProfiles: [], currentOrganizationId: 'org-bluehub',
  });
}
const detail = (members = []) => ({organization:ORGS[4],departments:DEPTS,members});
const member = (id='mem-1', dept='dept-blue-tech', user='u-self') => ({...mem(id,'member',dept,user),name:'组织实名',canViewTimeline:true});
const record = (id, date, extra = {}) => ({id,userId:'u-self',membershipId:'mem-1',activityId:'act-1',organizationId:'org-bluehub',departmentId:'dept-blue-tech',title:id,content:'工作内容',reflection:'',tags:[],visibility:'public',createdAt:date,updatedAt:date,deletedAt:null,version:1,authorName:'组织实名',activityTitle:'组织活动',canManage:false,files:[],...extra});
function personHandlers(records=[], members=[member()]) {
  on(url=>url.includes('/timeline'),()=>json(records));
  on(url=>url.includes('/organizations/org-bluehub') && !url.includes('/activities'),()=>json(detail(members)));
  on(url=>url.includes('/activities'),()=>json([{id:'act-1',title:'组织活动',date:'2026-10-01',departmentId:'dept-blue-tech'}]));
  on(url=>url.includes('/evaluations'),()=>json([]));
}

test('书房按九月学年分组并在组内保持新到旧，未知日期单列',async()=>{
  boot();
  on(url=>/\/heritage\/library(?:\?|$)/.test(url),()=>json([
    record('八月资料','2026-10-21',{sourceDate:'2026-08-31',sourceAcademicYear:2025,sourceDateLabel:'2026-08-31',sourceTimePrecision:'day'}),record('九月资料','2026-10-21',{sourceDate:'2026-09-01',sourceAcademicYear:2026,sourceDateLabel:'2026-09-01',sourceTimePrecision:'day'}),
    record('十月资料','2026-10-21',{sourceDate:'2026-10-01',sourceAcademicYear:2026,sourceDateLabel:'2026-10-01',sourceTimePrecision:'day'}),record('日期待补资料','2026-10-21',{sourceDate:null,sourceAcademicYear:null,sourceDateLabel:'未标年份',sourceTimePrecision:'unknown'}),
  ]));
  const page=await mount('/bluehub/library');
  try {
    await waitFor(()=>page.host.querySelectorAll('.document-card').length===4,'资料加载');
    const groups=[...page.host.querySelectorAll('.academic-year-group')];
    assert.equal(groups.length,3,'应按实际日期形成两个学年与日期待补组');
    assert.match(groups[0].textContent,/2026[–—-]2027 学年/);
    assert.deepEqual([...groups[0].querySelectorAll('.document-card .document-info h3')].map(x=>x.textContent),['十月资料','九月资料']);
    assert.match(groups[1].textContent,/八月资料/); assert.match(groups[2].textContent,/未标年份/);
  } finally {await page.stop();}
});

test('历史文件只知年份时保持自然年组，未标年份保留原件入口且不使用收录日期',async()=>{
  boot();
  on(url=>/\/heritage\/library(?:\?|$)/.test(url),()=>json([]));
  on(url=>url.includes('/library/archives'),()=>json([
    {id:'old-source',title:'2023年迎新策划',organizationId:'org-bluehub',departmentId:'dept-blue-tech',fileName:'2023迎新.docx',createdAt:'2026-10-21',sourceDate:null,sourceDateLabel:'2023年（月份未标注）',sourceCalendarYear:2023,sourceAcademicYear:null,sourceTimePrecision:'year'},
    {id:'undated-source',title:'无日期原件',organizationId:'org-bluehub',departmentId:'dept-blue-tech',fileName:'原件.docx',createdAt:'2026-10-21',sourceDate:null,sourceDateLabel:'未标年份',sourceAcademicYear:null,sourceCalendarYear:null,sourceTimePrecision:'unknown'},
  ]));
  const page=await mount('/bluehub/library');
  try {
    await waitFor(()=>page.host.querySelectorAll('.document-card').length===2,'历史原件载入');
    const groups=[...page.host.querySelectorAll('.academic-year-group')];assert.equal(groups.length,2);
    assert.match(groups[0].textContent,/2023 年资料（月份未标注）/);assert.match(groups[1].textContent,/未标年份/);
    assert.ok(!page.host.querySelector('.academic-year-collection').textContent.includes('2026'));
    assert.ok(page.links().some(link=>link.href.includes('/archives/documents/old-source')));
  } finally {await page.stop();}
});

test('行政班书房先选年级再选直属班级，切换年级清除旧班级',async()=>{
  const departments=[
    {id:'g25',organizationId:'org-classes',parentId:null,name:'2025级'},
    {id:'c25',organizationId:'org-classes',parentId:'g25',name:'软件一班'},
    {id:'g26',organizationId:'org-classes',parentId:null,name:'2026级'},
    {id:'c26',organizationId:'org-classes',parentId:'g26',name:'软件二班'},
  ];
  boot({...MEMBER_BOOT,departments});
  on(url=>/\/heritage\/library(?:\?|$)/.test(url),()=>json([]));
  const page=await mount('/bluehub/library?org=org-classes');
  try {
    await settle();
    const grades=page.host.querySelector('select[aria-label="选择年级"]'); assert.ok(grades,'应先展示年级选择');
    setSelect(grades,'g25'); await settle();
    let classes=page.host.querySelector('select[aria-label="选择班级"]'); assert.ok(classes);
    assert.deepEqual([...classes.options].filter(x=>x.value).map(x=>x.value),['c25']);
    setSelect(classes,'c25'); await settle(); assert.equal(page.router.currentRoute.value.query.dept,'c25');
    setSelect(grades,'g26'); await settle(); classes=page.host.querySelector('select[aria-label="选择班级"]');
    assert.equal(page.router.currentRoute.value.query.dept,undefined);
    assert.deepEqual([...classes.options].filter(x=>x.value).map(x=>x.value),['c26']);
  } finally {await page.stop();}
});

test('同组织多任职简历可明确切换，保留任职部门与加入日期',async()=>{
  boot(); personHandlers([], [member(),{...member('mem-2','dept-blue-op'),role:'department_leader',startedAt:'2025-09-02'}]);
  const page=await mount('/bluehub/people/u-self?org=org-bluehub');
  try {
    await waitFor(()=>page.host.querySelector('.person-name'),'简历加载');
    const select=page.host.querySelector('select[aria-label="选择任职经历"]');assert.ok(select);
    assert.equal(select.options.length,2);assert.ok(![...select.options].some(option=>option.value===''),'不再提供全部任职');
    assert.equal(select.value,'mem-1');setSelect(select,'mem-2');await settle();
    assert.match(page.host.querySelector('.person-meta').textContent,/运营部/);
    assert.match(page.host.querySelector('.person-meta').textContent,/2025/);
    assert.ok(!page.host.querySelector('.person-meta').textContent.includes('组织级'));
  } finally {await page.stop();}
});

test('从个人主页进入我的足迹时默认选中链接里的任职',async()=>{
  boot({...MEMBER_BOOT,memberships:[mem('mem-1','member','dept-blue-tech'),{...mem('mem-2','department_leader','dept-blue-op'),startedAt:'2025-09-02'}]});
  personHandlers([], [member(),member('mem-2','dept-blue-op')]);
  const page=await mount('/bluehub/people/u-self?org=org-bluehub&membership=mem-2');
  try {
    await waitFor(()=>page.host.querySelector('select[aria-label="选择任职经历"]'),'任职选择加载');
    const select=page.host.querySelector('select[aria-label="选择任职经历"]');
    assert.deepEqual([...select.options].map(option=>option.value),['mem-1','mem-2']);
    assert.equal(select.value,'mem-2');
  } finally {await page.stop();}
});

test('负责人可代改非私密记录但不能更改可见范围、上传或删除，可查审计快照',async()=>{
  boot(LEADER_BOOT);
  personHandlers([record('他人记录','2026-10-01',{userId:'person-opaque',membershipId:'mem-peer',canManage:true,canDelete:false})],[member('mem-peer','dept-blue-tech','person-opaque')]);
  on(url=>url.includes('/records/他人记录/history') || url.includes('/records/%E4%BB%96%E4%BA%BA%E8%AE%B0%E5%BD%95/history'),()=>json([{id:'edit-1',recordId:'他人记录',editorName:'原负责人',editedAt:'2026-10-01',version:1,title:'修改前标题',content:'修改前内容',reflection:'',tags:[],visibility:'public'}]));
  const page=await mount('/bluehub/people/person-opaque?org=org-bluehub');
  try {
    await waitFor(()=>page.host.querySelector('.timeline-title'),'记录加载');page.host.querySelector('.timeline-title').click();await settle();
    assert.ok(page.button('编辑'));assert.ok(!page.button('撤回为私密'));assert.ok(!page.button('删除'));
    page.button('编辑').click();await settle();
    assert.ok([...page.host.querySelectorAll('input[name="heritage-visibility"]')].every(el=>el.disabled));
    assert.ok(!page.host.querySelector('input[type="file"]'));
    page.button('取消').click();await settle();
    assert.ok(page.button('修改历史'));page.button('修改历史').click();await settle();
    assert.match(page.text(),/原负责人/);assert.match(page.text(),/修改前内容/);
  } finally {await page.stop();}
});

test('教师对在册与历史成员使用同样三档下拉并直接保存',async()=>{
  boot(TEACHER_BOOT);let saved;
  on((url,o)=>url.endsWith('/evaluations') && o.method==='POST',(_url,o)=>{saved=JSON.parse(o.body);return json({...saved,id:'ev-1',version:1});});
  on(url=>url.includes('/organizations/'),()=>json(detail([member('mem-peer','dept-blue-tech','person-opaque')])));
  on(url=>url.includes('/archives/people'),()=>json([]));
  on(url=>url.includes('/evaluations'),()=>json([]));
  const page=await mount('/bluehub/evaluations');
  try {
    await waitFor(()=>page.host.querySelector('.evals-row'),'评级名录加载');
    const select=page.host.querySelector('select[aria-label="给 组织实名 评级"]');assert.ok(select);
    assert.deepEqual([...select.options].filter(o=>o.value).map(o=>o.value),['优秀','称职','不称职']);
    setSelect(select,'优秀');await settle();assert.equal(saved?.rating,'优秀');assert.equal(saved?.membershipId,'mem-peer');assert.ok(saved.periodStart);assert.ok(saved.periodEnd);
  } finally {await page.stop();}
});

test('历史成员简历不展示账号绑定身份，评级使用三档下拉',async()=>{
  boot(TEACHER_BOOT);let rating;
  const person={id:'archive-1',name:'历史实名',organizationId:'org-bluehub',departmentId:'dept-blue-tech',contextLabel:'成员 · 组织级',roleTitle:'技术部成员',linkedUserId:'market-secret',linkedUserName:'集市昵称',canBind:false};
  on(url=>url.endsWith('/archives/archive-1'),()=>json({person,entries:[]}));
  on((url,o)=>url.includes('/archives/archive-1/evaluation') && o.method==='POST',(_url,o)=>{rating=JSON.parse(o.body).rating;return json({canRate:true,mine:{rating},evaluations:[]});});
  on(url=>url.includes('/archives/archive-1/evaluation'),()=>json({canRate:true,mine:null,evaluations:[]}));
  const page=await mount('/bluehub/archives/archive-1');
  try {
    await waitFor(()=>page.host.querySelector('.archive-hero'),'历史简历加载');
    assert.ok(!page.text().includes('集市昵称'));assert.ok(!page.text().includes('已绑定账号'));
    const select=page.host.querySelector('select[aria-label="给 历史实名 评级"]');assert.ok(select);
    assert.deepEqual([...select.options].filter(x=>x.value).map(x=>x.value),['优秀','称职','不称职']);
    setSelect(select,'优秀');await settle();assert.equal(rating,'优秀');
  } finally {await page.stop();}
});

test('组织总览的学年选择请求真实快照并传给组织图谱链接',async()=>{
  boot(TEACHER_BOOT);
  on(url=>url.includes('/organizations/'),()=>json(detail([])));
  const page=await mount('/bluehub/organizations');
  try {
    await waitFor(()=>page.host.querySelector('.orgs-card'),'组织卡片加载');
    const year=page.host.querySelector('select[aria-label="学年起始年份"]');assert.ok(year);
    setSelect(year,'2024');await settle();
    assert.ok(calls.some(x=>x.url.includes('academicYear=2024')));
    assert.ok(page.links().filter(x=>x.text==='组织图谱 →').every(x=>x.href.includes('academicYear=2024')));
  } finally {await page.stop();}
});

test('新建工作默认使用简历中选中的任职',async()=>{
  const second={...mem('mem-2','department_leader','dept-blue-op'),startedAt:'2025-09-02'};
  boot({...MEMBER_BOOT,memberships:[...MEMBER_BOOT.memberships,second]});
  personHandlers([], [member(),{...member('mem-2','dept-blue-op'),role:'department_leader'}]);
  const page=await mount('/bluehub/people/u-self?org=org-bluehub');
  try {
    await waitFor(()=>page.host.querySelector('select[aria-label="选择任职经历"]'),'任职选择');
    setSelect(page.host.querySelector('select[aria-label="选择任职经历"]'),'mem-2');await settle();
    page.button('＋ 记录一段工作').click();await settle();
    assert.equal(page.host.querySelector('.editor-grid select').value,'mem-2');
  } finally {await page.stop();}
});

test('结束任职的简单评级默认沿用真实任职期间，不生成无交集的当前学年',async()=>{
  boot(TEACHER_BOOT);let saved;
  const ended={...member('mem-old','dept-blue-tech','person-opaque'),startedAt:'2023-09-02',endedAt:'2024-08-31'};
  personHandlers([], [ended]);
  on((url,o)=>url.endsWith('/evaluations') && o.method==='POST',(_url,o)=>{saved=JSON.parse(o.body);return json({...saved,id:'ev-old',version:1});});
  // Place write handler before the timeline fixture's broad evaluation reader.
  handlers.unshift(handlers.pop());
  const page=await mount('/bluehub/people/person-opaque?org=org-bluehub');
  try {
    await waitFor(()=>page.host.querySelector('select[aria-label="给 组织实名 评级"]'),'简单评级');
    setSelect(page.host.querySelector('select[aria-label="给 组织实名 评级"]'),'称职');await settle();
    assert.equal(saved?.periodStart,'2023-09-02');assert.equal(saved?.periodEnd,'2024-08-31');
  } finally {await page.stop();}
});

test('个人简历可按学年查看旧任职与当年足迹',async()=>{
  boot();
  personHandlers([record('旧活动记录','2024-10-01'),record('新活动记录','2026-10-01')]);
  const page=await mount('/bluehub/people/u-self?org=org-bluehub');
  try {
    await waitFor(()=>page.host.querySelector('.person-name'),'个人简历');
    const year=page.host.querySelector('select[aria-label="简历学年起始年份"]');assert.ok(year);
    setSelect(year,'2024');await settle();
    assert.ok(calls.some(x=>x.url.includes('/organizations/org-bluehub?academicYear=2024')));
    assert.deepEqual([...page.host.querySelectorAll('.timeline-title>span:first-child')].map(x=>x.textContent),['旧活动记录']);
  } finally {await page.stop();}
});

test('学年日期工具严格处理九月边界、闰日与缺失值，不推测年份',()=>{
  assert.equal(component.academicYearForDate('2026-08-31'),2025);
  assert.equal(component.academicYearForDate('2026-09-01'),2026);
  assert.equal(component.academicYearForDate('2024-02-29'),2023);
  for(const date of [undefined,null,'','2026-02-30','2025-02-29','2026-13-01','2026-09-00','未标注','2026']) assert.equal(component.academicYearForDate(date),null);
  assert.equal(component.academicYearLabel(2026),'2026–2027 学年');
  assert.deepEqual(component.academicYearRange(2026),{periodStart:'2026-09-01',periodEnd:'2027-09-01'});
  assert.throws(()=>component.academicYearRange(NaN),RangeError);
});

test('简单评级保存后保留选中的多任职上下文，即使该任职还没有工作记录',async()=>{
  boot(TEACHER_BOOT);
  personHandlers([], [member('mem-a','dept-blue-tech','person-opaque'),member('mem-b','dept-blue-op','person-opaque')]);
  on((url,o)=>url.endsWith('/evaluations') && o.method==='POST',()=>json({}));handlers.unshift(handlers.pop());
  const page=await mount('/bluehub/people/person-opaque?org=org-bluehub');
  try {
    await waitFor(()=>page.host.querySelector('select[aria-label="选择任职经历"]'),'多任职');
    setSelect(page.host.querySelector('select[aria-label="选择任职经历"]'),'mem-b');await settle();
    setSelect(page.host.querySelector('select[aria-label="给 组织实名 评级"]'),'优秀');await settle();await settle();
    assert.equal(page.host.querySelector('select[aria-label="选择任职经历"]').value,'mem-b');
  } finally {await page.stop();}
});

test('代改保存发送原可见范围和乐观版本且不补传附件',async()=>{
  boot(LEADER_BOOT);let saved;
  personHandlers([record('delegated','2026-10-01',{userId:'person-opaque',membershipId:'mem-peer',canManage:true,canDelete:false,visibility:'organization',version:4})],[member('mem-peer','dept-blue-tech','person-opaque')]);
  on((url,o)=>url.endsWith('/records/delegated') && o.method==='PUT',(_url,o)=>{saved=JSON.parse(o.body);return json({});});
  const page=await mount('/bluehub/people/person-opaque?org=org-bluehub');
  try {
    await waitFor(()=>page.host.querySelector('.timeline-title'),'他人工作记录');page.host.querySelector('.timeline-title').click();await settle();
    page.button('编辑').click();await settle();setInput(page.host.querySelector('input[maxlength="200"]'),'负责人补充标题');
    page.host.querySelector('.editor-form').dispatchEvent(new dom.Event('submit',{bubbles:true,cancelable:true}));await settle();
    assert.equal(saved?.title,'负责人补充标题');assert.equal(saved?.visibility,'organization');assert.equal(saved?.expectedVersion,4);
    assert.ok(!calls.some(x=>x.options.method==='POST' && x.url.includes('/files')));
  } finally {await page.stop();}
});

test('简单评级更新沿用原期间、评语及版本，保留其他历史评价',async()=>{
  boot(TEACHER_BOOT);let saved;
  const existing={id:'ev-existing',membershipId:'mem-peer',userId:'person-opaque',organizationId:'org-bluehub',departmentId:'dept-blue-tech',role:'member',memberName:'组织实名',teacherId:'teacher-opaque',periodStart:'2025-09-01',periodEnd:'2026-01-31',rating:'称职',comment:'已保存的评语',version:7,updatedAt:'2026-02-01'};
  on((url,o)=>url.endsWith('/evaluations') && o.method==='POST',(_url,o)=>{saved=JSON.parse(o.body);return json({...existing,...saved});});
  on(url=>url.includes('/organizations/'),()=>json(detail([member('mem-peer','dept-blue-tech','person-opaque')])));
  on(url=>url.includes('/evaluations'),()=>json([existing]));
  const page=await mount('/bluehub/evaluations');
  try {
    await waitFor(()=>page.host.querySelector('.evals-row'),'评级名录');
    setSelect(page.host.querySelector('select[aria-label="给 组织实名 评级"]'),'优秀');await settle();
    assert.deepEqual(saved,{membershipId:'mem-peer',periodStart:'2025-09-01',periodEnd:'2026-01-31',rating:'优秀',comment:'已保存的评语',expectedVersion:7});
    assert.ok(page.host.querySelector('.evals-rating'));
  } finally {await page.stop();}
});

test('简历学年与任职筛选同步更新统计和参与活动',async()=>{
  boot();personHandlers([record('旧活动记录','2024-10-01'),record('新活动记录','2026-10-01')]);
  const page=await mount('/bluehub/people/u-self?org=org-bluehub&academicYear=2024');
  try {
    await waitFor(()=>page.host.querySelector('.person-numbers'),'学年简历加载');
    assert.equal(page.host.querySelector('.person-numbers strong').textContent,'1');
    assert.match(page.host.querySelector('.visibility-tabs').textContent,/全部 1/);
  } finally {await page.stop();}
});

test('身份改变后评测页清除旧教师评价并重新按当前身份读取',async()=>{
  boot(TEACHER_BOOT);let teacher=true;
  on(url=>url.includes('/organizations/'),()=>json(detail([member('mem-peer','dept-blue-tech','person-opaque')])));
  on(url=>url.includes('/evaluations'),()=>json(teacher ? [{id:'ev-peer',membershipId:'mem-peer',userId:'person-opaque',organizationId:'org-bluehub',departmentId:'dept-blue-tech',memberName:'组织实名',role:'member',rating:'优秀',periodStart:'2026-09-01',periodEnd:'2026-10-01',updatedAt:'2026-10-01',comment:'教师视角评语',version:1}] : []));
  const page=await mount('/bluehub/evaluations');
  try {
    await waitFor(()=>page.host.querySelector('.evals-rating'),'教师评价载入');
    teacher=false;component.useHeritageSession().state.isTeacher=false;await settle();await settle();
    assert.equal(page.host.querySelectorAll('.evals-rating').length,0);
  } finally {await page.stop();}
});

test('负责人任职范围变化后重新判权并清除先前时间轴',async()=>{
  boot(LEADER_BOOT);let allowed=true;
  on(url=>url.includes('/timeline'),()=>allowed ? json([record('原先可查看','2026-10-01',{userId:'person-opaque',membershipId:'mem-peer',canManage:true})]) : json({error:'当前无权查看该成员时间轴'},403));
  personHandlers([], [member('mem-peer','dept-blue-tech','person-opaque')]);
  const page=await mount('/bluehub/people/person-opaque?org=org-bluehub');
  try {
    await waitFor(()=>page.host.querySelector('.timeline-title'),'原先时间轴');
    allowed=false;component.useHeritageSession().state.memberships=[];await settle();await settle();
    assert.equal(page.host.querySelectorAll('.timeline-item').length,0);
    assert.match(page.text(),/暂不对你开放/);
  } finally {await page.stop();}
});

test('历史学年能读取50条新记录之后的旧足迹，参与活动与实际筛选记录一致',async()=>{
  boot();
  const rows=[...Array.from({length:50},(_,index)=>record(`新记录${index}`,'2026-10-01',{activityId:'act-new'})),record('旧学年活动记录','2025-10-01',{activityId:'act-old'})];
  on(url=>url.includes('/timeline'),url=>{const q=new URL(url,'http://test').searchParams;return json(rows.slice(Number(q.get('offset') || 0),Number(q.get('offset') || 0)+Number(q.get('limit') || 50)));});
  on(url=>url.includes('/activities'),()=>json([{id:'act-new',title:'本学年活动',date:'2026-10-01',departmentId:'dept-blue-tech'},{id:'act-old',title:'旧学年活动',date:'2025-10-01',departmentId:'dept-blue-tech'}]));
  personHandlers([], [{...member(),startedAt:'2025-09-01'}]);
  const page=await mount('/bluehub/people/u-self?org=org-bluehub&academicYear=2025');
  try {
    await waitFor(()=>page.host.querySelector('.person-name'),'历史简历载入');
    assert.deepEqual([...page.host.querySelectorAll('.timeline-title>span:first-child')].map(x=>x.textContent),['旧学年活动记录']);
    assert.equal(page.host.querySelector('.person-numbers strong').textContent,'1');
    assert.deepEqual([...page.host.querySelectorAll('.resume-activities a')].map(x=>x.getAttribute('href')),['/bluehub/activities/act-old']);
    assert.equal(page.host.querySelector('.timeline-kicker a').getAttribute('href'),'/bluehub/activities/act-old');
  } finally {await page.stop();}
});

test('任职筛选覆盖全部时间轴分页，100条更新记录后仍可查看另一任职的活动',async()=>{
  const oldMembership={...mem('mem-old','member','dept-blue-op'),startedAt:'2025-09-01'};
  boot({...MEMBER_BOOT,memberships:[...MEMBER_BOOT.memberships,oldMembership]});
  const rows=[...Array.from({length:100},(_,index)=>record(`新任职记录${index}`,'2026-10-01')),record('另一任职旧记录','2025-10-01',{membershipId:'mem-old',departmentId:'dept-blue-op',activityId:'act-old'})];
  on(url=>url.includes('/timeline'),url=>{const q=new URL(url,'http://test').searchParams;const offset=Number(q.get('offset') || 0);return json(rows.slice(offset,offset+Number(q.get('limit') || 50)));});
  on(url=>url.includes('/activities'),()=>json([{id:'act-1',title:'组织活动',date:'2026-10-01',departmentId:'dept-blue-tech'},{id:'act-old',title:'旧任职活动',date:'2025-10-01',departmentId:'dept-blue-op'}]));
  personHandlers([], [member(),{...oldMembership,name:'组织实名',canViewTimeline:true}]);
  const page=await mount('/bluehub/people/u-self?org=org-bluehub');
  try {
    await waitFor(()=>page.host.querySelector('select[aria-label="选择任职经历"]'),'多任职简历载入');
    setSelect(page.host.querySelector('select[aria-label="选择任职经历"]'),'mem-old');await settle();
    assert.deepEqual([...page.host.querySelectorAll('.timeline-title>span:first-child')].map(x=>x.textContent),['另一任职旧记录']);
    assert.equal(page.host.querySelector('.person-numbers strong').textContent,'1');
    assert.deepEqual([...page.host.querySelectorAll('.resume-activities a')].map(x=>x.getAttribute('href')),['/bluehub/activities/act-old']);
    assert.deepEqual(calls.filter(x=>x.url.includes('/timeline')).map(x=>Number(new URL(x.url,'http://test').searchParams.get('offset') || 0)),[0,100]);
  } finally {await page.stop();}
});

test('切换人物后旧时间轴分页停止，不覆盖新人物或继续请求下一页',async()=>{
  boot();let releaseOld;
  const oldBatch=Array.from({length:100},(_,index)=>record(`旧人物记录${index}`,'2026-10-01',{userId:'person-old'}));
  on(url=>url.includes('/members/person-old/timeline'),url=>{
    const offset=Number(new URL(url,'http://test').searchParams.get('offset') || 0);
    return offset === 100 ? new Promise(resolve=>{releaseOld=()=>resolve(json(oldBatch));}) : json(oldBatch);
  });
  on(url=>url.includes('/members/person-new/timeline'),()=>json([record('新人物记录','2026-10-01',{userId:'person-new',membershipId:'mem-new'})]));
  personHandlers([], [member('mem-1','dept-blue-tech','person-old'),member('mem-new','dept-blue-tech','person-new')]);
  const page=await mount('/bluehub/people/person-old?org=org-bluehub');
  try {
    await waitFor(()=>releaseOld,'旧人物第二页请求');
    await page.router.push('/bluehub/people/person-new?org=org-bluehub');
    await waitFor(()=>page.host.querySelector('.timeline-title')?.textContent.includes('新人物记录'),'新人物载入');
    releaseOld();await settle();await settle();
    assert.deepEqual([...page.host.querySelectorAll('.timeline-title>span:first-child')].map(x=>x.textContent),['新人物记录']);
    assert.ok(!calls.some(x=>x.url.includes('/members/person-old/timeline') && new URL(x.url,'http://test').searchParams.get('offset')==='200'));
  } finally {releaseOld?.();await page.stop();}
});


test('负责人补正原件学年保存真实版本，原文仍可阅读',async()=>{
  boot(LEADER_BOOT);let saved;let conflict=true;
  const source={id:'source-old',title:'旧策划',organizationId:'org-bluehub',departmentId:'dept-blue-tech',fileName:'旧策划.docx',fileKind:'docx',sha256:'a'.repeat(64),sizeBytes:12,createdAt:'2026-10-21',sourceDate:'2023-06-22',sourceDateLabel:'2023-06-22',sourceAcademicYear:2022,sourceTimePrecision:'day',content:'保留的原文',citations:[],note:'',version:3,canCorrectTime:true};
  on((url,o)=>url.includes('/archive-documents/source-old/time') && o.method==='PUT',(_url,o)=>{saved=JSON.parse(o.body);return conflict ? json({error:'资料已更新，请刷新后重试'},409) : json({...source,...saved,sourceDateLabel:'2024–2025 学年',version:4});});
  on(url=>url.endsWith('/archives/documents/source-old'),()=>json(source));
  const page=await mount('/bluehub/archives/documents/source-old');
  try {
    await waitFor(()=>page.button('补正资料年代'),'资料年代入口');page.button('补正资料年代').click();await settle();
    setSelect(page.host.querySelector('select[aria-label="资料年代精度"]'),'academic_year');await settle();
    setSelect(page.host.querySelector('select[aria-label="资料所属学年"]'),'2024');
    page.host.querySelector('.source-time-form').dispatchEvent(new dom.Event('submit',{bubbles:true,cancelable:true}));await settle();
    assert.match(page.host.querySelector('.source-time-form').textContent,/资料已更新/);assert.equal(page.host.querySelector('select[aria-label="资料所属学年"]').value,'2024');
    conflict=false;page.host.querySelector('.source-time-form').dispatchEvent(new dom.Event('submit',{bubbles:true,cancelable:true}));await settle();
    assert.deepEqual(saved,{sourceDate:null,sourceAcademicYear:2024,expectedVersion:3});assert.match(page.text(),/2024–2025 学年/);assert.match(page.text(),/保留的原文/);
  } finally {await page.stop();}
});
