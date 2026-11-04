/**
 * 竞赛与组队前端测试：真实挂载组队广场/详情/我的/报名汇总（happy-dom），
 * 替换 bundle 内 competitionApi 的方法注入数据，验证 PRD 关键界面契约。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const dom = new Window();
for (const name of ['window', 'document', 'localStorage', 'Node', 'Document', 'Element', 'HTMLElement', 'SVGElement', 'Event', 'ShadowRoot', 'location', 'navigator', 'history'] as const) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: name === 'window' ? dom : dom[name as keyof Window],
  });
}
Object.defineProperty(globalThis, 'requestAnimationFrame', {
  configurable: true,
  value: (callback: (time: number) => void) => setTimeout(() => callback(Date.now()), 0) as unknown as number,
});
Object.defineProperty(globalThis, 'cancelAnimationFrame', { configurable: true, value: () => {} });
const { createApp, h, nextTick } = await import('vue');
const { createMemoryHistory, createRouter } = await import('vue-router');
const { compileScript, parse } = await import('@vue/compiler-sfc');

const bundle = await build({
  stdin: {
    contents: [
      "export { default as Square } from './CompetitionSquare.vue';",
      "export { default as PostDetail } from './CompetitionPostDetail.vue';",
      "export { default as My } from './CompetitionMy.vue';",
      "export { default as Signups } from './CompetitionSignups.vue';",
      "export { competitionApi } from './api';",
      "export { useCompetitionStore } from './store';",
      "export { formApi } from '@/services/form-api';",
    ].join(''),
    resolveDir: resolve('apps/iwiki-web/src/features/competition'),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src') },
  define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'competition-components',
    setup(builder) {
      builder.onResolve({ filter: /^(vue|vue-router)$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
      builder.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
      builder.onLoad({ filter: /\.vue$/ }, args => {
        const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
        return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
      });
    },
  }],
});
const components = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const { competitionApi, formApi, useCompetitionStore } = components;

const dispatchClick = (element: unknown) =>
  (element as { dispatchEvent(event: unknown): boolean }).dispatchEvent(new dom.Event('click', { bubbles: true }));
const dispatchEvent = (element: unknown, type: string) =>
  (element as { dispatchEvent(event: unknown): boolean }).dispatchEvent(new dom.Event(type, { bubbles: true }));

function makePost(overrides: Record<string, unknown> = {}) {
  return {
    id: 'p1', userId: 'author-1', userName: '李同学', title: '数学建模竞赛找两名队友',
    grade: '2024 级本科', summary: '已经有两名成员，希望补足编程与论文写作。', rolesNeeded: ['编程', '论文写作'],
    contact: 'wx: teammate', signupMode: 'contact', formId: null, formTitle: null, formStatus: null, formShareToken: null,
    status: 'open', applicationCount: 0, canManage: false, canApply: true, version: 1,
    createdAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-01T08:00:00.000Z',
    ...overrides,
  };
}

/** happy-dom 的节点类型与 DOM lib 不重叠：测试辅助统一按 unknown 收口，避免 vue-tsc 冲突。 */
function findButton(root: unknown, text: string): HTMLElement | undefined {
  return ([...(root as ParentNode).querySelectorAll('button')] as unknown as HTMLElement[])
    .find((element) => (element.textContent ?? '').includes(text));
}

function resetStore() {
  const store = useCompetitionStore();
  Object.assign(store.state, { loaded: false, loading: false, error: '', unreadMessages: 0, openPostCount: 0, applicationCount: 0 });
}

async function mountView(component: unknown, path: string) {
  resetStore();
  const routeStub = { render: () => null };
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/competition/games', name: 'competition-games', component: routeStub },
    { path: '/competition/square', name: 'competition-square', component: routeStub },
    { path: '/competition/me', name: 'competition-me', component: routeStub },
    { path: '/competition/post/:id', name: 'competition-post', component: routeStub },
    { path: '/competition/signups/:postId', name: 'competition-signups', component: routeStub },
    { path: '/forms/:id/edit', name: 'form-edit', component: routeStub },
    { path: '/forms/:id/data', name: 'form-data', component: routeStub },
    { path: '/forms/fill/:token', name: 'form-fill', component: routeStub },
    { path: '/login', name: 'login', component: routeStub },
    { path: '/:pathMatch(.*)*', component: routeStub },
  ] });
  await router.push(path);
  const host = dom.document.createElement('div');
  dom.document.body.append(host);
  const app = createApp(component as never);
  // 问卷编辑器浮窗内部使用 @sse/ui 的全局组件；测试里用最小按钮占位。
  app.component('SlButton', {
    inheritAttrs: false,
    setup(_: unknown, { slots, attrs }: { slots: Record<string, () => unknown>; attrs: Record<string, unknown> }) {
      return () => h('button', { disabled: attrs.disabled, onClick: attrs.onClick }, slots.default?.() as never);
    },
  } as never);
  app.component('SlModal', { render: () => null });
  app.component('SlEmpty', { render: () => null });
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

test('组队广场渲染组队帖与状态标签，发布弹窗可按 PRD 切换报名方式', async () => {
  competitionApi.posts = async () => ({ items: [
    makePost(),
    makePost({ id: 'p2', title: '挑战杯创业组缺运营', signupMode: 'form', formId: 'f-1', formTitle: '报名问卷', formShareToken: 'tok' }),
  ] });
  const page = await mountView(components.Square, '/competition/square');
  try {
    const html = page.html();
    assert.match(html, /数学建模竞赛找两名队友/);
    assert.match(html, /挑战杯创业组缺运营/);
    assert.match(html, /招募中/);
    assert.match(html, /问卷报名/);
    assert.match(html, /直接联系/);
    assert.match(html, /缺 编程/);

    const create = findButton(page.host, '发布组队帖');
    assert.ok(create, '应显示发布组队帖按钮');
    dispatchClick(create);
    await nextTick();
    const dialog = page.host.querySelector('dialog');
    assert.ok(dialog, '点击后应打开发布弹窗');
    assert.match(dialog.innerHTML, /报名方式/);
    assert.match(dialog.innerHTML, /直接联系我/);
    assert.match(dialog.innerHTML, /绑定报名问卷/);
    // 默认直接联系：提交按钮文案为“发布组队帖”
    assert.ok(findButton(dialog, '发布组队帖'), '直接联系模式应显示发布按钮');
    const formRadio = dialog.querySelector('input[type="radio"][value="form"]') as unknown as HTMLInputElement;
    assert.ok(formRadio, '应存在绑定问卷选项');
    formRadio.checked = true;
    dispatchEvent(formRadio, 'change');
    await nextTick();
    assert.ok(findButton(dialog, '下一步：创建问卷'), '切换问卷模式后应显示创建问卷按钮');
  } finally { page.stop(); }
});

test('组队帖详情按权限显示申请入口与管理者操作', async () => {
  competitionApi.post = async () => makePost({ signupMode: 'form', formId: 'f-1', formTitle: '报名问卷', formStatus: 'collecting', formShareToken: 'tok', applicationCount: 3 });
  const applicant = await mountView(components.PostDetail, '/competition/post/p1');
  try {
    const html = applicant.html();
    assert.match(html, /数学建模竞赛找两名队友/);
    assert.match(html, /申请入队/);
    const actions = applicant.host.querySelector('.ct-detail__actions')?.innerHTML ?? '';
    assert.doesNotMatch(actions, /编辑基础信息/);
    assert.doesNotMatch(actions, /删除/);
    const apply = findButton(applicant.host, '申请入队');
    dispatchClick(apply);
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(applicant.router.currentRoute.value.name, 'form-fill');
    assert.equal(applicant.router.currentRoute.value.params.token, 'tok');
    assert.equal(applicant.router.currentRoute.value.query.label, '数学建模竞赛找两名队友');
  } finally { applicant.stop(); }

  competitionApi.post = async () => makePost({ canManage: true, canApply: false, status: 'open', signupMode: 'form', formId: 'f-1', formTitle: '报名问卷', formShareToken: 'tok' });
  formApi.detail = async () => makeFormDetail('collecting');
  formApi.users = async () => [];
  const manager = await mountView(components.PostDetail, '/competition/post/p1');
  try {
    const actions = manager.host.querySelector('.ct-detail__actions')?.innerHTML ?? '';
    assert.match(actions, /编辑基础信息/);
    assert.match(actions, /删除/);
    assert.match(actions, /标记完成/);
    assert.doesNotMatch(actions, /申请入队/);

    const editInfo = findButton(manager.host, '编辑基础信息');
    assert.ok(editInfo);
    dispatchClick(editInfo);
    await nextTick();
    const editDialog = manager.host.querySelector('#ct-edit-dialog')?.closest('dialog');
    assert.ok(editDialog?.hasAttribute('open'), '编辑基础信息应作为模态浮窗打开，而不是落在页面末尾');
    dispatchClick(findButton(editDialog, '取消'));
    await nextTick();

    const editForm = findButton(manager.host, '编辑问卷');
    assert.ok(editForm, '管理者应可从详情页打开问卷编辑器');
    dispatchClick(editForm);
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    const mask = manager.host.querySelector('dialog.ct-editor-dialog');
    assert.ok(mask, '问卷编辑器应以浮窗打开');
    assert.ok(mask.hasAttribute('open'), '编辑器对话框应通过 showModal 处于打开状态');
    assert.match(mask.innerHTML, /编辑题目/);
  } finally { manager.stop(); }
});

test('我的界面分三栏展示发布、申请与未读消息', async () => {
  competitionApi.myPosts = async () => ({ items: [
    makePost({ canManage: true, canApply: false }),
    makePost({ id: 'p2', title: '已完成的组队', status: 'completed', canManage: true, canApply: false }),
    makePost({ id: 'p3', title: '待绑定问卷的草稿', status: 'draft', signupMode: 'form', canManage: true, canApply: false }),
  ] });
  competitionApi.myApplications = async () => ({ items: [{
    id: 'a1', postId: 'p9', postTitle: '我申请加入的队伍', postStatus: 'open', formId: 'f-9', responseId: 'r-9',
    userId: 'me', applicantName: '我', createdAt: '2026-11-02T08:00:00.000Z',
  }] });
  competitionApi.messages = async () => ({ total: 2, unread: 1, items: [{
    id: 'm1', userId: 'me', type: 'application.received', title: '你发布的组队帖「数学建模竞赛找两名队友」收到 1 份新申请',
    body: '申请人是 王同学', linkType: 'competition-post', linkId: 'p1', readAt: null, createdAt: '2026-11-02T09:00:00.000Z',
  }, {
    id: 'm2', userId: 'me', type: 'post.edited', title: '管理员修改了你的组队帖', body: '', linkType: 'competition-post', linkId: 'p1',
    readAt: '2026-11-01T09:00:00.000Z', createdAt: '2026-11-01T09:00:00.000Z',
  }] });

  const page = await mountView(components.My, '/competition/me');
  try {
    let html = page.html();
    assert.match(html, /我发布的（3）/);
    assert.match(html, /我申请的（1）/);
    assert.match(html, /我的消息（1）/);
    assert.match(html, /数学建模竞赛找两名队友/);
    assert.match(html, /已完成的组队/);
    assert.match(html, /继续绑定问卷/);
    assert.ok(findButton(page.host, '标记完成'), '招募中的帖子应显示标记完成');

    const applicationsTab = findButton(page.host, '我申请的（1）');
    dispatchClick(applicationsTab);
    await nextTick();
    html = page.html();
    assert.match(html, /我申请加入的队伍/);

    const messagesTab = findButton(page.host, '我的消息（1）');
    dispatchClick(messagesTab);
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    html = page.html();
    assert.match(html, /新的入队申请/);
    assert.match(html, /全部标记已读/);
    assert.match(html, /is-unread/);
  } finally { page.stop(); }
});

test('报名汇总列出申请并链接到问卷答卷详情', async () => {
  competitionApi.post = async () => makePost({ canManage: true, canApply: false, signupMode: 'form', formId: 'f-1', formTitle: '报名问卷', formShareToken: 'tok' });
  competitionApi.postApplications = async () => ({ items: [{
    id: 'a1', postId: 'p1', postTitle: '数学建模竞赛找两名队友', postStatus: 'open', formId: 'f-1', responseId: 'r-1',
    userId: 'u1', applicantName: '王同学', createdAt: '2026-11-02T08:00:00.000Z',
  }] });
  const page = await mountView(components.Signups, '/competition/signups/p1');
  try {
    const html = page.html();
    assert.match(html, /报名汇总/);
    assert.match(html, /王同学/);
    const link = page.host.querySelector('a[href*="focus=r-1"]') as unknown as HTMLAnchorElement | null;
    assert.ok(link, '应提供带 focus 参数的查看答卷链接');
    assert.match(link.getAttribute('href') ?? '', /\/forms\/f-1\/data/);
  } finally { page.stop(); }
});

test('问卷回流：从表单编辑器返回组队广场时自动打开绑定面板', async () => {
  competitionApi.post = async () => makePost({ status: 'draft', signupMode: 'form', canManage: true, canApply: false, formId: 'f-1', formTitle: '报名问卷', formStatus: 'collecting', formShareToken: 'tok' });
  competitionApi.posts = async () => ({ items: [] });
  formApi.create = async () => { throw new Error('不应在已绑定问卷时重复创建'); };
  const page = await mountView(components.Square, '/competition/square?publish=p1');
  try {
    const html = page.html();
    assert.match(html, /绑定报名问卷/);
    assert.match(html, /报名问卷/);
    assert.ok(findButton(page.host, '预览'), '已发布问卷应显示预览');
    assert.ok(findButton(page.host, '编辑问卷'), '应可回到表单编辑器');
    assert.ok(findButton(page.host, '发布组队帖'), '绑定完成后应可发布组队帖');
  } finally { page.stop(); }
});

function makeFormDetail(status: 'draft' | 'collecting' = 'draft') {
  return {
    id: 'f-1', title: '《数学建模竞赛找两名队友》报名问卷', description: '报名申请问卷', status,
    mode: 'collect', responseCount: 0, createdAt: '2026-11-04T08:00:00.000Z', updatedAt: '2026-11-04T08:00:00.000Z',
    publishedVersion: status === 'collecting' ? 1 : 0, shareToken: 'tok', accessRole: 'owner',
    businessType: 'competition-post', businessId: 'p1',
    questions: [{ id: 'q1', type: 'text', title: '姓名', description: '', required: true, options: [], maxLength: 50 }],
    settings: { successMessage: '提交成功', deadline: null, identityMode: 'identified', realNameQuestionId: 'q1', studentIdQuestionId: '' },
    approvalNodes: [], collaborators: [], canEdit: true,
    permissions: { export: true, attachments: true, manageFields: true, questionIds: null, managementFieldIds: null },
    managementFields: [],
  };
}

test('报名问卷编辑器以浮窗打开，发布后回到绑定面板即可上架组队帖', async () => {
  let published = false;
  competitionApi.posts = async () => ({ items: [] });
  competitionApi.post = async () => makePost({
    status: 'draft', signupMode: 'form', canManage: true, canApply: false,
    formId: published ? 'f-1' : null, formTitle: published ? '报名问卷' : null,
    formStatus: published ? 'collecting' : null, formShareToken: published ? 'tok' : null,
  });
  formApi.create = async () => makeFormDetail('draft');
  formApi.detail = async () => makeFormDetail(published ? 'collecting' : 'draft');
  formApi.update = async () => makeFormDetail(published ? 'collecting' : 'draft');
  formApi.users = async () => [];
  formApi.publish = async () => { published = true; return { version: 1, shareToken: 'tok' }; };

  const page = await mountView(components.Square, '/competition/square?publish=p1');
  try {
    const create = findButton(page.host, '创建报名问卷');
    assert.ok(create, '未绑定时应提供创建问卷入口');
    dispatchClick(create);
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();

    const mask = page.host.querySelector('dialog.ct-editor-dialog');
    assert.ok(mask, '编辑器应以浮窗形式出现，而不是跳到独立页面');
    assert.ok(mask.hasAttribute('open'), '编辑器对话框应通过 showModal 处于打开状态');
    assert.match(mask.innerHTML, /编辑题目/, '浮窗内应渲染编辑器正文');
    assert.match(mask.innerHTML, /姓名/, '浮窗内应渲染题目卡片');

    const publish = findButton(mask, '发布');
    assert.ok(publish, '浮窗内应提供发布按钮');
    dispatchClick(publish);
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();

    assert.equal(page.host.querySelector('dialog.ct-editor-dialog')?.hasAttribute('open') ?? false, false, '发布后浮窗应关闭');
    assert.match(page.html(), /问卷已发布收集/, '绑定面板应刷新为已发布状态');
    assert.match(page.html(), /发布组队帖/, '绑定面板应可上架组队帖');
  } finally { page.stop(); }
});
