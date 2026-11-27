import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { Window } from 'happy-dom';

const dom = new Window({ url: 'http://localhost/' });
for (const key of ['window', 'document', 'localStorage', 'Node', 'Element', 'HTMLElement', 'SVGElement'] as const) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === 'window' ? dom : (dom as any)[key] });
}
const { createApp, h, nextTick } = await import('vue');
const every = { id: 'every', title: '每次公告', content: '刷新仍显示', displayMode: 'every_visit', status: 'published', createdAt: '2026-11-01', updatedAt: 'v1', publishedAt: '2026-11-01' };
const once = { id: 'once', title: '单次公告', content: '同版只显示一次', displayMode: 'once_per_version', status: 'published', createdAt: '2026-11-01', updatedAt: 'v1', publishedAt: '2026-11-01' };
let activeItems = [every, once];
const bundle = await build({
  stdin: { contents: "export { default as Modal } from './components/SplashAnnouncementModal.vue';", resolveDir: resolve('apps/iwiki-web/src') },
  bundle: true, write: false, platform: 'node', format: 'esm', alias: { '@': resolve('apps/iwiki-web/src') }, define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'announcement-fixture', setup(builder) {
    builder.onResolve({ filter: /^vue$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
    builder.onResolve({ filter: /^@\/services\/announcement-api$/ }, () => ({ path: 'announcement-api', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const announcementApi = { active: async () => ({ items: globalThis.__announcements }) };' }));
    builder.onLoad({ filter: /\.vue$/ }, args => {
      const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
      return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
    });
  } }],
});
Object.defineProperty(globalThis, '__announcements', { configurable: true, get: () => activeItems });
const { Modal } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const flush = async () => { await new Promise(resolve => setTimeout(resolve, 0)); await nextTick(); };

async function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render: () => h(Modal) });
  app.component('SlModal', {
    props: { title: String },
    setup(props: { title?: string }, { slots }: any) {
      return () => h('section', [h('h2', props.title), slots.default?.(), slots.footer?.()]);
    },
  });
  app.component('SlButton', {
    emits: ['click'],
    setup(_props: any, { slots, emit }: any) {
      return () => h('button', { onClick: () => emit('click') }, slots.default?.());
    },
  });
  app.mount(host);
  await flush();
  return { host, stop: () => { app.unmount(); host.remove(); } };
}

test('splash announcements advance in order and hide a seen version on later visits', async () => {
  dom.localStorage.clear();
  activeItems = [every, once];
  const first = await mount();
  assert.match(first.host.textContent!, /每次公告/);
  (first.host.querySelector('button') as HTMLButtonElement).click();
  await flush();
  assert.match(first.host.textContent!, /单次公告/);
  (first.host.querySelector('button') as HTMLButtonElement).click();
  await flush();
  assert.equal(first.host.querySelector('section'), null);
  assert.equal(dom.localStorage.getItem('iwiki.splash-announcement.once'), 'v1');
  assert.equal(dom.localStorage.getItem('iwiki.splash-announcement.every'), null);
  first.stop();

  const second = await mount();
  assert.match(second.host.textContent!, /每次公告/);
  assert.doesNotMatch(second.host.textContent!, /单次公告/);
  second.stop();

  activeItems = [{ ...once, updatedAt: 'v2' }];
  const edited = await mount();
  assert.match(edited.host.textContent!, /单次公告/);
  edited.stop();
});
