/**
 * 表单编辑器回流测试：从竞赛组队进入（带 return/label）时，编辑器正文必须照常渲染，
 * 回流横幅只是附加提示，不能顶替编辑区（曾因 v-else-if 链被横幅截断导致整页空白）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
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
Object.defineProperty(globalThis, 'requestAnimationFrame', {
  configurable: true,
  value: (callback: (time: number) => void) => setTimeout(() => callback(Date.now()), 0) as unknown as number,
});
Object.defineProperty(globalThis, 'cancelAnimationFrame', { configurable: true, value: () => {} });
const { createApp, nextTick } = await import('vue');
const { createMemoryHistory, createRouter } = await import('vue-router');
const { compileScript, parse } = await import('@vue/compiler-sfc');

const bundle = await build({
  stdin: {
    contents: [
      "export { default as FormEditView } from './FormEditView.vue';",
      "export { formApi } from '@/services/form-api';",
    ].join(''),
    resolveDir: resolve('apps/iwiki-web/src/views/forms'),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src') },
  define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'form-edit-components',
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
const { FormEditView, formApi } = components;

function makeDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: 'f-1', title: '《数学建模竞赛找两名队友》报名问卷', description: '组队帖的报名申请问卷', status: 'draft',
    mode: 'collect', responseCount: 0, createdAt: '2026-11-04T08:00:00.000Z', updatedAt: '2026-11-04T08:00:00.000Z',
    publishedVersion: 0, shareToken: 'tok', accessRole: 'owner', businessType: 'competition-post', businessId: 'p1',
    questions: [{ id: 'q1', type: 'text', title: '姓名', description: '', required: true, options: [], maxLength: 50 }],
    settings: { successMessage: '提交成功', deadline: null, identityMode: 'identified', realNameQuestionId: 'q1', studentIdQuestionId: '' },
    approvalNodes: [], collaborators: [], canEdit: true,
    permissions: { export: true, attachments: true, manageFields: true, questionIds: null, managementFieldIds: null },
    managementFields: [],
    ...overrides,
  };
}

async function mountEditor(path: string) {
  formApi.detail = async () => makeDetail();
  formApi.users = async () => [];
  const routeStub = { render: () => null };
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/forms', name: 'forms', component: routeStub },
    { path: '/forms/:id/edit', name: 'form-edit', component: routeStub },
    { path: '/forms/:id/data', name: 'form-data', component: routeStub },
    { path: '/forms/fill/:token', name: 'form-fill', component: routeStub },
    { path: '/competition/square', name: 'competition-square', component: routeStub },
    { path: '/:pathMatch(.*)*', component: routeStub },
  ] });
  await router.push(path);
  const host = dom.document.createElement('div');
  dom.document.body.append(host);
  const app = createApp(FormEditView as never);
  // SlButton / SlModal / SlEmpty 由 @sse/ui 全局注册；测试里用空组件占位，不影响正文断言。
  for (const name of ['SlButton', 'SlModal', 'SlEmpty']) app.component(name, { render: () => null });
  app.use(router);
  app.mount(host as unknown as Element);
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await nextTick();
  return {
    host,
    html: () => host.innerHTML,
    stop() { app.unmount(); host.remove(); },
  };
}

test('从组队广场进入编辑器：回流横幅与编辑区同时渲染', async () => {
  const page = await mountEditor('/forms/f-1/edit?return=/competition/square%3Fpublish%3Dp1&from=competition&label=%E6%95%B0%E5%AD%A6%E5%BB%BA%E6%A8%A1%E7%AB%9E%E8%B5%9B%E6%89%BE%E4%B8%A4%E5%90%8D%E9%98%9F%E5%8F%8B');
  try {
    const html = page.html();
    assert.match(html, /正在为组队帖《数学建模竞赛找两名队友》创建报名问卷/);
    assert.match(html, /编辑题目/, '回流状态下仍应渲染编辑器 Tab');
    assert.match(html, /添加题目/, '题目面板应可见');
    assert.match(html, /姓名/, '题目卡片应可见');
  } finally { page.stop(); }
});

test('普通进入编辑器：不显示回流横幅', async () => {
  const page = await mountEditor('/forms/f-1/edit');
  try {
    const html = page.html();
    assert.doesNotMatch(html, /editor-flow/);
    assert.match(html, /编辑题目/);
  } finally { page.stop(); }
});
