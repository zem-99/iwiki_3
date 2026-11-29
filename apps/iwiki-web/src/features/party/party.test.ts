/**
 * 党务板块前端测试：真实挂载 PartyLayout + 路由视图（happy-dom），
 * 通过替换 bundle 内 partyApi 的方法注入会话/数据，验证按角色渲染的关键界面契约。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const dom = new Window();
for (const name of ['window', 'document', 'localStorage', 'Node', 'Document', 'Element', 'HTMLElement', 'SVGElement', 'Event', 'location', 'navigator', 'history'] as const) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: name === 'window' ? dom : dom[name as keyof Window],
  });
}
// <Transition> 在卸载时会调用 rAF；纯 Node 环境用定时器桩承接，避免 unhandledRejection。
Object.defineProperty(globalThis, 'requestAnimationFrame', {
  configurable: true,
  value: (callback: (time: number) => void) => setTimeout(() => callback(Date.now()), 0) as unknown as number,
});
Object.defineProperty(globalThis, 'cancelAnimationFrame', { configurable: true, value: () => {} });
const { createApp, nextTick } = await import('vue');
const { createPinia } = await import('pinia');
const { createMemoryHistory, createRouter } = await import('vue-router');
const { compileScript, parse, registerTS } = await import('@vue/compiler-sfc');
const typescript = await import('typescript');
registerTS(() => typescript.default);

const bundle = await build({
  stdin: {
    contents: [
      "export { default } from './PartyLayout.vue';",
      "export { default as Organization } from './PartyOrganization.vue';",
      "export { default as MemberDetail } from './PartyMemberDetail.vue';",
      "export { default as Review } from './PartyReview.vue';",
      "export { default as Summary } from './PartySummary.vue';",
      "export { default as Messages } from './PartyMessages.vue';",
      "export { default as Apply } from './PartyApply.vue';",
      "export { partyApi } from './api';",
      "export { usePartySession } from './store';",
    ].join(''),
    resolveDir: resolve('apps/iwiki-web/src/features/party'),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src') },
  define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'party-components',
    setup(builder) {
      builder.onResolve({ filter: /^(vue|vue-router|pinia)$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
      builder.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
      // AiChatPanel 间接把 sse-ui 富文本嵌入组件与全局 pinia stores 拉进 bundle；党务测试不覆盖
      // 它们，桩掉以免测试挂载依赖整张 wiki 应用依赖图（tiptap 类型解析、pinia 激活等）。
      builder.onLoad({ filter: /components\/AiChatPanel\.vue$/ }, () => ({
        contents: 'export default { name: "AiChatPanelStub", props: { placement: { type: String, default: "" } }, render: () => null };',
        loader: 'js',
      }));
      builder.onLoad({ filter: /packages\/sse-ui\/.+\.vue$/ }, () => ({
        contents: 'export default { name: "SseUiStub", render: () => null };',
        loader: 'js',
      }));
      builder.onLoad({ filter: /\.vue$/ }, args => {
        const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
        // tsx 的 ESM 环境里 compiler-sfc 检测不到 Node，需显式提供 fs 才能解析外部类型。
        const compiled = compileScript(descriptor, { id: args.path, inlineTemplate: true, fs: { fileExists: existsSync, readFile: (path: string) => readFileSync(path, 'utf-8') } });
        return { contents: compiled.content, loader: 'ts', resolveDir: dirname(args.path) };
      });
    },
  }],
});
const components = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const { partyApi, usePartySession } = components;

/** happy-dom 的 Event/Element 与 DOM lib 类型不重叠：集中一处断言后派发。 */
const dispatchClick = (element: unknown) =>
  (element as { dispatchEvent(event: unknown): boolean }).dispatchEvent(new dom.Event('click', { bubbles: true }));

const memberSession = {
  user: { id: 'user-1', name: '陈同学' },
  role: 'member',
  isTeacher: false,
  isPlatformAdmin: false,
  membership: { id: 'm-1', userId: 'user-1', classId: 'class-a', memberType: 'member', politicalStatus: '入党积极分子', studentNo: '20230101', birthDate: '2004-06', verdict: null, verdictBy: null, verdictAt: null, startedAt: '2026-09-01T08:00:00.000Z', endedAt: null, version: 1, createdAt: '2026-09-01T08:00:00.000Z', updatedAt: '2026-09-01T08:00:00.000Z' },
  pendingApplication: null,
  unreadMessages: 2,
};
const teacherSession = { ...memberSession, role: 'teacher', isTeacher: true, membership: null, unreadMessages: 0 };
const adminSession = { ...teacherSession, isPlatformAdmin: true };
const guestSession = { ...memberSession, role: 'guest', membership: null, unreadMessages: 0 };

function stubSession(payload: Record<string, unknown>) {
  partyApi.session = async () => payload;
}

async function mountParty(path = '/party/organization', sessionPayload: Record<string, unknown> = memberSession) {
  stubSession(sessionPayload);
  // store 是模块级单例：重置状态，避免上一个用例的登录态泄漏进下一个挂载。
  const store = usePartySession();
  Object.assign(store.state, {
    loaded: false, loading: false, error: '',
    user: { id: '', name: '' }, role: 'guest', isTeacher: false, isPlatformAdmin: false,
    testAccount: false, membership: null, pendingApplication: null, unreadMessages: 0,
  });
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/party', name: 'party-home', component: { render: () => null } },
    { path: '/party/organization', name: 'party-organization', component: components.Organization },
    { path: '/party/members/:userId', name: 'party-member', component: components.MemberDetail },
    { path: '/party/review', name: 'party-review', component: components.Review },
    { path: '/party/summary', name: 'party-summary', component: components.Summary },
    { path: '/party/messages', name: 'party-messages', component: components.Messages },
    { path: '/party/apply', name: 'party-apply', component: components.Apply },
    { path: '/space/:spaceId/page/:pageId', name: 'space-page', component: { render: () => null } },
  ] });
  await router.push(path);
  const host = dom.document.createElement('div');
  dom.document.body.append(host);
  const app = createApp(components.default);
  app.use(createPinia());
  app.use(router);
  app.mount(host as unknown as Element);
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await nextTick();
  return {
    host,
    router,
    html: () => host.innerHTML,
    stop() {
      app.unmount();
      host.remove();
    },
  };
}

const navHtml = (page: { html(): string }) => {
  const html = page.html();
  const start = html.indexOf('<nav class="pa-rail"');
  return html.slice(start, html.indexOf('</nav>', start));
};

test('cultivation summary appears only for teachers and administrators and filters real summary rows', async () => {
  partyApi.cultivationSummary = async () => ({
    generatedAt: '2026-11-06T08:00:00.000Z',
    items: [
      { userId:'student-a',classId:'class-a',className:'一班',grade:'2026级',graduated:false,name:'张同学',studentNo:'20260101',memberType:'member',politicalStatus:'入党积极分子',verdict:null,studyHours:10,volunteerHours:10,eligibility:'eligible',progress:{configured:true,stage:'入党积极分子',study:{value:10,target:10},volunteer:{value:10,target:10},culture:{startedAt:'2025-01-01',months:22,targetMonths:12}} },
      { userId:'student-b',classId:'class-b',className:'二班',grade:'2025级',graduated:false,name:'李同学',studentNo:'20250101',memberType:'secretary',politicalStatus:'入党积极分子',verdict:'不符合',studyHours:8,volunteerHours:10,eligibility:'incomplete',progress:{configured:true,stage:'入党积极分子',study:{value:8,target:10},volunteer:{value:10,target:10},culture:{startedAt:null,months:null,targetMonths:12}} },
    ],
  });
  for(const actor of [teacherSession,adminSession]) {
    const page=await mountParty('/party/summary',actor);
    try {
      assert.match(navHtml(page),/培养汇总/);
      assert.match(page.html(),/培养情况汇总/);
      assert.match(page.html(),/张同学/);assert.match(page.html(),/李同学/);
      assert.match(page.html(),/缺少起始节点/);assert.match(page.html(),/老师评价：不符合/);
      assert.equal(page.host.querySelectorAll('.summary-table tbody').length,2);
      const search=page.host.querySelector('input[type=search]')! as any;
      search.value='20260101';search.dispatchEvent(new dom.Event('input',{bubbles:true}));await nextTick();
      assert.match(page.html(),/张同学/);assert.doesNotMatch(page.html(),/李同学/);
      assert.equal(page.host.querySelectorAll('.summary-table tbody').length,1);
      assert.equal(page.host.querySelector('.summary-counters strong')?.textContent,'1');
      assert.equal(page.host.querySelector('a[href="/party/members/student-a"]')?.textContent,'查看详情 ↗');
    } finally {page.stop();}
  }
});

test('cultivation summary denies direct student and secretary routes without requesting summary data',async()=>{
  let calls=0;
  partyApi.cultivationSummary=async()=>{calls++;throw new Error('must not be requested');};
  for(const actor of [memberSession,{...memberSession,role:'secretary'},guestSession]) {
    const page=await mountParty('/party/summary',actor);
    try {
      assert.doesNotMatch(navHtml(page),/培养汇总/);
      assert.match(page.html(),/仅老师和管理员可查看培养汇总/);
      assert.equal(page.host.querySelector('.summary-table'),null);
    } finally {page.stop();}
  }
  assert.equal(calls,0);
});

test('member navigation shows member entries with an unread badge and no review tab', async () => {
  const page = await mountParty('/party/organization', memberSession);
  try {
    const nav = navHtml(page);
    assert.match(nav, />党团组织</);
    assert.doesNotMatch(nav, /活动图谱/);
    assert.match(nav, /我的足迹/);
    assert.match(nav, />消息</);
    assert.doesNotMatch(nav, /审批中心|申请加入/);
    assert.match(nav, /pa-badge[^>]*>2</);
    assert.match(page.html(), /指导教师|成员/);
  } finally { page.stop(); }
});

test('teacher navigation gains the review center and drops personal trail; guest only sees apply', async () => {
  const teacher = await mountParty('/party/organization', teacherSession);
  try {
    const nav = navHtml(teacher);
    assert.match(nav, /审批中心/);
    assert.doesNotMatch(nav, /我的足迹/);
  } finally { teacher.stop(); }
  const guest = await mountParty('/party/organization', guestSession);
  try {
    const nav = navHtml(guest);
    assert.match(nav, /申请加入/);
    assert.doesNotMatch(nav, /活动图谱|我的足迹|审批中心/);
  } finally { guest.stop(); }
});

test('organization graph renders the class, secretary, political columns and self chip', async () => {
  partyApi.organization = async () => ({
    role: 'member',
    canSeeAllMembers: false,
    myMembership: { classId: 'class-a', memberType: 'member', politicalStatus: '入党积极分子' },
    grades: [{
      grade: '2023级',
      graduated: false,
      classes: [{
        id: 'class-a', grade: '2023级', name: '软件工程1班', secretary: { userId: 'user-9', name: '李支书' },
        memberCount: 2, graduated: false, version: 1,
        members: [
          { memberId: 'm-1', userId: 'user-1', name: '陈同学', memberType: 'member', politicalStatus: '入党积极分子', verdict: null, studentNo: '20230101', isSelf: true },
          { memberId: 'm-2', userId: 'user-2', name: '王同学', memberType: 'member', politicalStatus: '共青团员', verdict: null, studentNo: '20230102', isSelf: false },
        ],
      }],
    }],
  });
  const page = await mountParty('/party/organization');
  try {
    const html = page.html();
    assert.match(html, /2023级/);
    assert.match(html, /软件工程1班/);
    assert.match(html, /团支书 · 李支书/);
    for (const status of ['共青团员', '入党积极分子', '发展对象', '预备党员']) assert.ok(html.includes(status), `missing status column ${status}`);
    assert.match(html, /class="member-chip[^"]*is-self[^"]*"[^>]*>\s*<i[^>]*><\/i>\s*<span>陈同学</);
    // 关闭的 <dialog> 标题常驻 DOM：只断言页头工具栏没有「新建班级」按钮。
    const head = html.slice(html.indexOf('pa-section-head'), html.indexOf('pa-tabs'));
    assert.ok(!head.includes('新建班级'), 'member must not see the create-class button');
    // 成员条目点击进入成员详情路由
    const chip = Array.from(page.host.querySelectorAll('.member-chip')).find(item => item.textContent?.includes('王同学'));
    assert.ok(chip, 'member chip for 王同学 must exist');
    dispatchClick(chip);
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    assert.equal(page.router.currentRoute.value.name, 'party-member');
    assert.equal(page.router.currentRoute.value.params.userId, 'user-2');
    // 活动概览标签存在
    assert.match(html, />活动概览</);
  } finally { page.stop(); }
});

test('member detail renders profile facts, milestones, progress and review actions by permission', async () => {
  partyApi.profile = async () => ({
    userId: 'user-1', name: '陈同学', memberId: 'm-1',
    class: { id: 'class-a', grade: '2023级', name: '软件工程1班' },
    secretary: { userId: 'user-9', name: '李支书' },
    memberType: 'member', politicalStatus: '入党积极分子',
    studentNo: '20230101', birthDate: '2004-06', verdict: null, startedAt: '2026-09-01T08:00:00.000Z', version: 1,
  });
  partyApi.timeline = async () => ({
    user: { id: 'user-1', name: '陈同学' },
    items: [
      { id: 'rec-1', userId: 'user-1', classId: 'class-a', recordType: 'milestone', occurredAt: '2026-09-10', milestoneType: '提交申请书', title: '', location: '', content: '', hours: null, orgName: '', witness: '', status: 'pending', submittedBy: 'user-1', reviewerId: null, reviewedAt: null, reviewNote: '', version: 1, createdAt: '2026-09-10T08:00:00.000Z', updatedAt: '2026-09-10T08:00:00.000Z', submitterName: '陈同学', fileCount: 1, canDecide: false, canManage: true },
      { id: 'rec-2', userId: 'user-1', classId: 'class-a', recordType: 'study', occurredAt: '2026-10-01', milestoneType: null, title: '理论学习：党史专题', location: '教学楼301', content: '学习党史。', hours: 3, orgName: '', witness: '林老师', status: 'pending', submittedBy: 'user-1', reviewerId: null, reviewedAt: null, reviewNote: '', version: 2, createdAt: '2026-10-01T08:00:00.000Z', updatedAt: '2026-10-02T08:00:00.000Z', submitterName: '陈同学', fileCount: 0, canDecide: true, canManage: true },
    ],
  });
  partyApi.stats = async () => ({
    studyHours: 3, volunteerHours: 2, pendingCount: 2, approvedCount: 1,
    milestones: { 提交申请书: '2026-09-10', 确定为入党积极分子: '2026-10-15' },
    progress: {
      configured: true, stage: '入党积极分子',
      study: { value: 3, target: 10 },
      volunteer: { value: 2, target: 10 },
      culture: { startedAt: '2026-10-15', months: 0, targetMonths: 12 },
    },
  });
  const page = await mountParty('/party/members/user-1');
  try {
    const html = page.html();
    assert.match(html, /陈同学/);
    assert.match(html, /20230101/);
    assert.match(html, /学时登记表/);
    assert.match(html, /证明材料汇编/);
    for (const milestone of ['提交申请书', '入党谈话', '确定为发展对象', '确定为预备党员']) assert.ok(html.includes(milestone), `missing milestone ${milestone}`);
    assert.match(html, /2026-10-15/);
    assert.match(html, /3 \/ 10 学时/);
    assert.match(html, /培养考察/);
    assert.match(html, /理论学习：党史专题/);
    assert.match(html, /待审核/);
    // 普通成员即便遇到旧的可审批标志，也不能显示审核操作。
    assert.doesNotMatch(html, /@click="openDecide/);
    assert.doesNotMatch(html, />通过<|>驳回</);
    assert.match(html, /新增记录/);
    assert.doesNotMatch(html, /编辑资料/);
  } finally { page.stop(); }
});

test('organization activities tab lists overview cards; only teachers can create', async () => {
  partyApi.organization = async () => ({
    role: 'member',
    canSeeAllMembers: false,
    myMembership: { classId: 'class-a', memberType: 'member', politicalStatus: '入党积极分子' },
    grades: [],
  });
  partyApi.activities = async () => [
    { id: 'act-1', classId: 'class-a', title: '主题党日活动', brief: '参观校史馆。', category: '实践学习', categoryLabel: '', location: '校史馆', occurredAt: '2026-10-18', createdBy: 'user-9', docPageId: 'page-5', docSpaceId: 'space-9', version: 2, createdAt: '2026-10-18T08:00:00.000Z', updatedAt: '2026-10-18T08:00:00.000Z', creatorName: '李支书', grade: '2023级', className: '软件工程1班' },
    { id: 'act-2', classId: 'class-a', title: '党史学习会', brief: '', category: '理论学习', categoryLabel: '', location: '', occurredAt: '2026-11-01', createdBy: 'user-9', docPageId: null, docSpaceId: null, version: 1, createdAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-01T08:00:00.000Z', creatorName: '李支书', grade: '2023级', className: '软件工程1班' },
  ];
  const openActivitiesTab = async (page: Awaited<ReturnType<typeof mountParty>>) => {
    const tab = Array.from(page.host.querySelectorAll('.pa-tabs button')).find(item => item.textContent?.includes('活动概览'));
    assert.ok(tab, 'activities tab must exist');
    dispatchClick(tab);
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
  };
  const memberPage = await mountParty('/party/organization', memberSession);
  try {
    await openActivitiesTab(memberPage);
    const html = memberPage.html();
    assert.match(html, /主题党日活动/);
    assert.match(html, /href="\/space\/space-9\/page\/page-5"/);
    assert.match(html, /党史学习会/);
    assert.match(html, /共 2 个活动/);
    // 关闭的 <dialog> 也在 DOM 中，故只断言工具栏与卡片上的管理按钮不存在。
    assert.ok(!memberPage.host.querySelector('.activities-head .pa-button'), 'member must not see the create-activity button');
    assert.ok(!memberPage.host.querySelector('.activity-edit'), 'member must not see activity edit buttons');
  } finally { memberPage.stop(); }
  const teacherOrg = partyApi.organization;
  partyApi.organization = async () => ({
    role: 'teacher',
    canSeeAllMembers: true,
    myMembership: null,
    grades: [],
  });
  const teacherPage = await mountParty('/party/organization', adminSession);
  try {
    await openActivitiesTab(teacherPage);
    const html = teacherPage.html();
    assert.match(html, /新增活动/, 'teacher must see the create-activity button');
    assert.match(html, /编辑/, 'teacher can manage every activity');
  } finally { teacherPage.stop(); }
  partyApi.organization = teacherOrg;
});

test('review center tabs follow role and pending records carry decision actions', async () => {
  partyApi.pendingQueue = async () => [
    { id: 'rec-2', userId: 'user-1', classId: 'class-a', recordType: 'study', occurredAt: '2026-10-01', milestoneType: null, title: '理论学习：党史专题', location: '', content: '', hours: 3, orgName: '', witness: '', status: 'pending', submittedBy: 'user-1', reviewerId: null, reviewedAt: null, reviewNote: '', version: 2, createdAt: '2026-10-01T08:00:00.000Z', updatedAt: '2026-10-01T08:00:00.000Z', submitterName: '陈同学', grade: '2023级', className: '软件工程1班', fileCount: 0, canDecide: true, canManage: true },
  ];
  const teacher = await mountParty('/party/review', teacherSession);
  try {
    const html = teacher.html();
    assert.match(html, />待审记录</);
    assert.match(html, /加入申请/);
    assert.match(html, /培养要求/);
    assert.doesNotMatch(html, /党务管理/);
    assert.match(html, /理论学习：党史专题/);
    assert.match(html, /陈同学 · 2023级软件工程1班/);
  } finally { teacher.stop(); }
  const admin = await mountParty('/party/review', adminSession);
  try {
    assert.match(admin.html(), /党务管理/);
    // 党务管理：活动文档空间按名称下拉选择、显示当前空间名，而不是让管理员认裸 ID（2026-11 验收反馈）。
    partyApi.activitySpace = async () => ({ spaceId: 'space-9', spaceName: '党务活动' });
    partyApi.activitySpaceOptions = async () => ({ spaces: [{ id: 'space-1', name: '产品文档' }, { id: 'space-9', name: '党务活动' }] });
    const adminTab = Array.from(admin.host.querySelectorAll('.pa-tabs button')).find(item => item.textContent?.includes('党务管理'));
    assert.ok(adminTab, 'admin tab must exist');
    dispatchClick(adminTab);
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    const adminHtml = admin.html();
    assert.match(adminHtml, /活动文档空间/);
    assert.match(adminHtml, /<strong>党务活动<\/strong>/);
    assert.match(adminHtml, /<option value="space-9">党务活动<\/option>/);
    assert.match(adminHtml, /<option value="space-1">产品文档<\/option>/);
  } finally { admin.stop(); }
});

test('messages list shows unread styling and opens member timeline on click', async () => {
  partyApi.messages = async () => ({
    total: 1,
    unread: 1,
    items: [{ id: 'msg-1', userId: 'user-1', type: 'record.decided', title: '你的学时活动「理论学习」已通过审核', body: '', linkType: 'member', linkId: 'user-2', readAt: null, createdAt: '2026-10-02T09:00:00.000Z' }],
  });
  partyApi.markRead = async () => ({ ok: true });
  const page = await mountParty('/party/messages');
  const router = page.router;
  try {
    const html = page.html();
    assert.match(html, /is-unread/);
    assert.match(html, /你的学时活动「理论学习」已通过审核/);
    const row = page.host.querySelector('.message-row');
    assert.ok(row, 'message row must exist');
    dispatchClick(row);
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    assert.equal(router.currentRoute.value.name, 'party-member');
    assert.equal(router.currentRoute.value.params.userId, 'user-2');
  } finally { page.stop(); }
});

test('apply page lists classes and surfaces the pending application banner', async () => {
  partyApi.classes = async () => [
    { id: 'class-a', grade: '2023级', name: '软件工程1班', secretary: null, memberCount: 12, graduated: false, version: 1 },
    { id: 'class-old', grade: '2020级', name: '软件工程1班', secretary: null, memberCount: 3, graduated: true, version: 1 },
  ];
  partyApi.myApplications = async () => [
    { id: 'app-1', userId: 'user-1', classId: 'class-a', memberType: 'member', politicalStatus: '共青团员', note: '', realName: '陈同学', studentNo: '20230101', birthDate: '2004-06-01', status: 'pending', decidedBy: null, decidedAt: null, decisionNote: '', version: 1, createdAt: '2026-10-30T08:00:00.000Z' },
  ];
  const guestPage = await mountParty('/party/apply', { ...guestSession, pendingApplication: null });
  try {
    const html = guestPage.html();
    assert.match(html, /2023级软件工程1班（12 人）/);
    assert.match(html, /—— 历史班级 ——/);
    assert.match(html, /普通成员/);
    assert.match(html, /团支书/);
    assert.match(html, /姓名/);
    assert.match(html, /学号/);
    assert.match(html, /出生日期/);
    assert.doesNotMatch(html, /你有一份待审批的申请/);
    assert.match(html, /待审批/);
  } finally { guestPage.stop(); }
  const pendingPage = await mountParty('/party/apply', { ...guestSession, pendingApplication: { id: 'app-1', classId: 'class-a' } });
  try {
    assert.match(pendingPage.html(), /你有一份待审批的申请/);
  } finally { pendingPage.stop(); }
});

test('test-account session renders the identity switcher; picking a role switches and closes the menu', async () => {
  const classes = [{ id: 'class-a', grade: '2023级', name: '软件工程1班' }];
  partyApi.testRoles = async () => ({ current: 'clear', classes });
  const switched: string[] = [];
  partyApi.switchTestRole = async (target: string) => {
    switched.push(target);
    return { current: target, classes };
  };
  const page = await mountParty('/party/organization', { ...memberSession, testAccount: true });
  try {
    const trigger = page.host.querySelector('.pa-test-trigger');
    assert.ok(trigger, 'test accounts must see the switcher trigger');
    dispatchClick(trigger);
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    assert.match(page.html(), /测试身份切换/);
    assert.match(page.html(), /指导老师（全部班级）/);
    assert.match(page.html(), /2023级软件工程1班 · 团支书/);
    assert.match(page.html(), /2023级软件工程1班 · 成员/);
    assert.match(page.html(), /恢复真实身份/);
    const option = Array.from(page.host.querySelectorAll('.pa-test-option')).find(item => item.textContent?.includes('团支书'));
    assert.ok(option, 'secretary option must exist');
    dispatchClick(option);
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    assert.deepEqual(switched, ['secretary:class-a']);
    // 切换成功后回组织页并收起菜单；非测试账号不渲染触发器（其余用例已覆盖）。
    assert.equal(page.router.currentRoute.value.name, 'party-organization');
    assert.doesNotMatch(page.html(), /pa-test-layer/);
  } finally { page.stop(); }
});
