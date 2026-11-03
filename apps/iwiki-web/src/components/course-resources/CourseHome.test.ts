import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { Window } from 'happy-dom';
const window = new Window({ url: 'http://127.0.0.1:5179' });
for (const name of ['window','document','navigator','history','location','Node','Element','HTMLElement','SVGElement'] as const) {
  Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name as keyof Window], configurable: true });
}
const { createApp, h, nextTick } = await import('vue');
const { createRouter, createMemoryHistory } = await import('vue-router');
const require = createRequire(import.meta.url);
const bundle = await build({
  stdin: { contents: "export { default } from './CourseLibraryContent.vue'", resolveDir: resolve('apps/iwiki-web/src/components/course-resources') },
  bundle: true, write: false, platform: 'node', format: 'esm', define: { 'import.meta.env': '{}' }, alias: { '@': resolve('apps/iwiki-web/src') },
  plugins: [{ name: 'course-home', setup(builder) {
    builder.onResolve({ filter: /^(vue|vue-router)$/ }, args => ({ path: args.path === 'vue-router' ? import.meta.resolve(args.path) : pathToFileURL(require.resolve(args.path)).href, external: true }));
    builder.onLoad({ filter: /\.vue$/ }, args => {
      const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
      return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
    });
    builder.onLoad({ filter: /\.png$/ }, () => ({ contents: 'export default "/test-cover.png"', loader: 'js' }));
  } }],
});
const { default: Home } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const courses = [
  { id: 'a', name: '数据结构', grade: '大二', category: '专必', teacherNames: ['李老师'], resourceCount: 32 },
  { id: 'b', name: '高等数学', grade: '大一', category: '公必', teacherNames: [], resourceCount: 0 },
  { id: 'c', name: '软件设计', grade: '大三', category: '专选', resourceCount: 12 },
].map(c => ({ ...c, libraryId: 'lib', indexPageId: 'index-' + c.id, introduction: '', coverUrl: null, teacherIds: [], version: 1 }));
const flush = async () => { await new Promise(r => setImmediate(r)); await nextTick(); };
async function mount(extra: Record<string, unknown> = {}) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/space/:spaceId', name: 'space', component: { render: () => null } }, { path: '/military', component: { render: () => null } }] });
  await router.push('/space/root');
  const container = window.document.createElement('div'); window.document.body.append(container);
  const app = createApp({ render: () => h(Home, { courses, savedCourseIds: ['a'], gradeSpaceIds: { 大一: 'g1', 大二: 'g2' }, ...extra }) });
  app.use(router); app.mount(container as unknown as Element); await flush();
  return { container, close: () => { app.unmount(); container.remove(); } };
}
function button(container: InstanceType<typeof window.HTMLElement>, label: string) {
  const result = [...container.querySelectorAll('button')].find(b => b.textContent?.replace(/›/g, '').trim() === label);
  assert.ok(result, 'missing action: ' + label); return result;
}
test('home category shortcuts filter actual courses and all-courses restores the full list', async () => {
  const f = await mount();
  try {
    button(f.container, '公共必修').click(); await flush();
    const list = f.container.querySelector('[aria-label="课程列表"]'); assert.ok(list);
    assert.match(list.textContent!, /高等数学/); assert.doesNotMatch(list.textContent!, /数据结构|软件设计/);
    button(f.container, '全部课程').click(); await flush();
    const all = f.container.querySelector('[aria-label="课程列表"]')!;
    for (const name of ['数据结构','高等数学','软件设计']) assert.match(all.textContent!, new RegExp(name));
  } finally { f.close(); }
});
test('home search trims the query and year shortcuts keep real deep links and prefetch', async () => {
  const searches: string[] = [], warmed: string[] = [];
  const f = await mount({ onSearch: (q: string) => searches.push(q), warmGrade: (id: string) => warmed.push(id) });
  try {
    const input = f.container.querySelector('input[type="search"]') as InstanceType<typeof window.HTMLInputElement>; input.value = '  数据结构  ';
    input.dispatchEvent(new window.Event('input', { bubbles: true })); await flush();
    f.container.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await flush();
    assert.deepEqual(searches, ['数据结构']);
    const grade = f.container.querySelector('a[href="/space/g2"]')!; assert.ok(grade);
    grade.dispatchEvent(new window.Event('mouseenter')); await flush(); assert.ok(warmed.includes('g2'));
  } finally { f.close(); }
});
test('saved cards and recommendations use real data and never invent download counts', async () => {
  const f = await mount();
  try {
    const saved = f.container.querySelector('[aria-label="我的课程"]'); assert.ok(saved);
    assert.match(saved.textContent!, /数据结构/); assert.doesNotMatch(saved.textContent!, /高等数学/);
    const aside = f.container.querySelector('aside[aria-label="课程推荐"]'); assert.ok(aside);
    assert.match(aside.textContent!, /32/); assert.match(aside.textContent!, /0/);
    assert.doesNotMatch(aside.textContent!, /下载量|1248|982/);
    const cards = saved.querySelectorAll('a'); assert.equal(cards[0].getAttribute('href'), '/space/g2/page/index-a');
  } finally { f.close(); }
});
