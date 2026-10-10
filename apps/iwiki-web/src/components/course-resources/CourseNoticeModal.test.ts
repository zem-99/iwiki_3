import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window } from 'happy-dom';

const dom = new Window();
for (const name of ['window', 'document', 'Node', 'Document', 'Element', 'HTMLElement', 'SVGElement', 'Event', 'location', 'navigator', 'history'] as const) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: name === 'window' ? dom : dom[name as keyof Window],
  });
}
const { createApp, nextTick, h } = await import('vue');
const { compileScript, parse } = await import('@vue/compiler-sfc');

const bundle = await build({
  stdin: { contents: "export { default } from './CourseNoticeModal.vue';", resolveDir: resolve('apps/iwiki-web/src/components/course-resources') },
  bundle: true, write: false, platform: 'node', format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src') }, define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'actual-vue-component', setup(builder) {
      builder.onResolve({ filter: /^vue$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
      builder.onLoad({ filter: /\.vue$/ }, args => {
        const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
        return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
      });
    },
  }],
});
const module = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const CourseNoticeModal = module.default;

async function mount(open: boolean, onUpdateOpen: (value: boolean) => void = () => {}) {
  const host = dom.document.createElement('div');
  dom.document.body.append(host);
  const app = createApp({ render: () => h(CourseNoticeModal, { open, 'onUpdate:open': onUpdateOpen }) });
  app.mount(host as unknown as Element);
  await nextTick();
  return { host, stop() { app.unmount(); host.remove(); } };
}

test('course notice modal renders the announcement copy with a dismiss button', async () => {
  const { host, stop } = await mount(true);
  try {
    const dialog = host.querySelector('dialog.course-notice')!;
    assert.ok(dialog, 'dialog should render');
    assert.equal(dialog.hasAttribute('open'), true, 'open prop should open the dialog');
    assert.match(dialog.textContent!, /本模块目前只用于军理资料的呈现，其他资料会在后续版本上线，敬请期待。/);
    assert.match(dialog.textContent!, /特别感谢学生会学职部门对资料收集的贡献。/);
    const button = host.querySelector('.course-notice__confirm') as unknown as HTMLButtonElement;
    assert.equal(button.textContent?.trim(), '知道了');
  } finally { stop(); }
});

test('closed notice renders without opening the dialog', async () => {
  const { host, stop } = await mount(false);
  try {
    const dialog = host.querySelector('dialog.course-notice');
    assert.ok(dialog);
    assert.equal(dialog.hasAttribute('open'), false);
  } finally { stop(); }
});

test('clicking 知道了 emits update:open false', async () => {
  const emitted: boolean[] = [];
  const { host, stop } = await mount(true, value => emitted.push(value));
  try {
    const button = host.querySelector('.course-notice__confirm') as unknown as HTMLButtonElement;
    button.click();
    await nextTick();
    assert.deepEqual(emitted, [false]);
  } finally { stop(); }
});
