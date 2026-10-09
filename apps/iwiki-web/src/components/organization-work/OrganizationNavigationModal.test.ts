import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { parse, compileScript } from '@vue/compiler-sfc';
import { Window } from 'happy-dom';

const dom = new Window({ url: 'http://localhost/student-work' });
for (const name of ['window', 'document', 'navigator', 'Node', 'Document', 'ShadowRoot', 'Element', 'HTMLElement', 'SVGElement', 'Event', 'history'] as const)
  Object.defineProperty(globalThis, name, { value: name === 'window' ? dom : dom[name as keyof Window], configurable: true });
const { createApp, h, ref, nextTick } = await import('vue');
const { createRouter, createMemoryHistory } = await import('vue-router');
const require = createRequire(import.meta.url);
const bundle = await build({
  stdin: { contents: "export { default } from './OrganizationNavigation.vue'; export { default as Preview } from './OrganizationFilePreview.vue'", resolveDir: resolve('apps/iwiki-web/src/components/organization-work') },
  bundle: true, write: false, platform: 'node', format: 'esm', alias: { '@': resolve('apps/iwiki-web/src') }, define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'actual-navigation-modal', setup(builder) {
    builder.onResolve({ filter: /^(vue|vue-router)$/ }, args => ({ path: args.path === 'vue-router' ? import.meta.resolve(args.path) : pathToFileURL(require.resolve(args.path)).href, external: true }));
    builder.onLoad({ filter: /SlPdfViewer\.vue$/ }, () => ({ contents: 'export default { render: () => null }', loader: 'js' }));
    builder.onLoad({ filter: /CourseBrand\.vue$/ }, () => ({ contents: 'export default { render: () => null }', loader: 'js' }));
    builder.onLoad({ filter: /\.vue$/ }, args => {
      const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
      return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
    });
  } }],
});
const components = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const Navigation = components.default;
const flush = async () => { await new Promise(resolve => setImmediate(resolve)); await nextTick(); };

test('mobile navigation keeps only the dismiss backdrop interactive and restores the trigger on outside close', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/student-work', name: 'student-work', component: { render: () => null } }] });
  await router.push('/student-work');
  const open = ref(false);
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render: () => h('div', { class: 'iwiki-shell' }, [
    h(Navigation, { open: open.value, client: { access: async () => ({ allowed: false, canManage: false }) }, onClose: () => { open.value = false; } }),
    h('div', { style: { display: open.value ? '' : 'none' }, class: 'iwiki-sidebar-backdrop', 'data-organization-dismiss-backdrop': '', 'aria-hidden': 'true', onClick: () => { open.value = false; } }),
    h('main', { class: 'iwiki-column' }, [h('button', { id: 'open-navigation', onClick: () => { open.value = true; } }, 'Open navigation')]),
  ]) });
  app.use(router);
  try {
    app.mount(host);
    await flush();
    const trigger = host.querySelector('#open-navigation') as HTMLElement;
    trigger.focus();
    trigger.click();
    await flush();
    const sidebar = host.querySelector('aside') as HTMLElement;
    const backdrop = host.querySelector('.iwiki-sidebar-backdrop') as HTMLElement;
    const main = host.querySelector('main') as HTMLElement;
    assert.equal(sidebar.inert, false);
    assert.equal(backdrop.inert, false, 'the designated outside-close surface must receive pointer events');
    assert.equal(main.inert, true, 'page content remains masked while navigation is modal');
    assert.ok(sidebar.contains(document.activeElement));
    backdrop.click();
    await flush();
    assert.equal(open.value, false);
    assert.equal(main.inert, false);
    assert.equal(document.activeElement, trigger);
  } finally { app.unmount(); host.remove(); }
});


test('teleported image preview still traps focus, masks background and restores its enlargement trigger', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const file = { id: 'image', name: 'photo.png', type: 'image/png', size: 5, sha256: 'hash', previewable: true };
  const client = { file: async () => new Blob(['photo'], { type: 'image/png' }) };
  const app = createApp({ render: () => h(components.Preview, { file, client, enabled: true }) });
  try {
    app.mount(host);
    await flush();
    const trigger = host.querySelector('[aria-label="放大图片"]') as HTMLElement;
    assert.ok(trigger);
    trigger.focus();
    trigger.click();
    await flush();
    const dialog = document.querySelector('.organization-image-dialog') as HTMLElement;
    assert.ok(dialog);
    assert.equal(dialog.parentElement, document.body);
    const close = dialog.querySelector('button') as HTMLElement;
    assert.equal(document.activeElement, close);
    assert.equal(host.inert, true);
    const tab = new dom.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    close.dispatchEvent(tab as unknown as Event);
    assert.equal(tab.defaultPrevented, true);
    assert.equal(document.activeElement, close);
    const escape = new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    close.dispatchEvent(escape as unknown as Event);
    await flush();
    assert.equal(document.querySelector('.organization-image-dialog'), null);
    assert.equal(host.inert, false);
    assert.equal(document.activeElement, trigger);
  } finally { app.unmount(); host.remove(); }
});
