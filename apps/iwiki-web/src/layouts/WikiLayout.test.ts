import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { compileScript, parse } from '@vue/compiler-sfc';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createPinia } from 'pinia';

const bundle = await build({
  stdin: { contents: "export { default } from './WikiLayout.vue';", resolveDir: resolve('apps/iwiki-web/src/layouts') },
  bundle: true, write: false, platform: 'node', format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src') }, define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'actual-vue-components', setup(builder) {
    builder.onResolve({ filter: /^(vue|vue-router|pinia)$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
    builder.onLoad({ filter: /\.vue$/ }, args => {
      if (!['WikiLayout.vue', 'ModuleReturnBar.vue'].some(name => args.path.endsWith(name))) return { contents: `import { h } from 'vue'; export default { name: 'LayoutStub', render: () => h('div', { 'data-layout-component': '${args.path.split('/').pop()}' }) }`, loader: 'js', resolveDir: dirname(args.path) };
      const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
      return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
    });
    builder.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
  } }],
});
const WikiLayout = (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {}, key: () => null, length: 0 };

async function render(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/student-work', name: 'student-work', component: { render: () => null } },
      { path: '/growth', name: 'growth', component: { render: () => null } },
      { path: '/military', name: 'military', component: { render: () => null } },
      { path: '/home', name: 'home', component: { render: () => null } },
      { path: '/hackathon/manage', name: 'hackathon-manage', component: { render: () => null } },
      { path: '/hackathon', name: 'hackathon', component: { render: () => null } },
      { path: '/hackathon/:slug', name: 'hackathon-project', component: { render: () => null } },
      { path: '/space/:spaceId', name: 'space', component: { render: () => null } },
    ],
  });
  await router.push(path);
  const app = createSSRApp(WikiLayout);
  app.use(createPinia());
  app.use(router);
  return renderToString(app);
}

test('growth home uses the same full-bleed canvas as the knowledge home', async () => {
  const html = await render('/growth');
  assert.match(html, /class="iwiki-main iwiki-main--flush/);
});

test('ordinary library pages keep their existing layout padding', async () => {
  const html = await render('/space/library-root');
  assert.doesNotMatch(html, /class="iwiki-main iwiki-main--flush/);
});

test('work archive retains iWiki navigation and an explicit parent return link', async () => {
  for (const [path, href, label] of [
    ['/hackathon', '/home', '返回首页'],
    ['/hackathon/campus-map?q=地图&category=工具', '/hackathon?q=%E5%9C%B0%E5%9B%BE&amp;category=%E5%B7%A5%E5%85%B7', '返回作品展厅'],
    ['/hackathon/manage', '/hackathon', '返回作品展厅'],
  ]) {
    const html = await render(path);
    assert.ok(html.includes('data-layout-component="AppRail.vue"'));
    assert.ok(html.includes('data-layout-component="WikiHeader.vue"'));
    assert.ok(html.includes(`href="${href}"`), html);
    assert.ok(html.includes(`← ${label}`));
    assert.ok(html.indexOf('class="module-return') < html.indexOf('<main'));
    assert.doesNotMatch(html, /iwiki-app--tabbar/);
  }
});


test("organization module uses its own integrated sidebar and the shared header/return canvas", async()=>{const html=await render("/student-work");assert.match(html,/iwiki-app--course/);assert.match(html,/iwiki-main--with-sidebar/);assert.doesNotMatch(html,/iwiki-app--tabbar/);});

test('military module gets the integrated sidebar canvas without the mobile tab bar',async()=>{const html=await render('/military');assert.match(html,/iwiki-app--course/);assert.match(html,/iwiki-main--with-sidebar/);assert.doesNotMatch(html,/iwiki-app--tabbar/);});


test('organization navigation shares the research canvas below the header and return bar', async () => {
  const html = await render('/student-work');
  assert.ok(html.includes('data-layout-component="AppRail.vue"'));
  const canvas = html.indexOf('data-topic-canvas');
  assert.ok(canvas > html.indexOf('class="module-return'));
  assert.ok(html.indexOf('data-layout-component="OrganizationNavigation.vue"') > canvas);
});

test('growth navigation uses the same module canvas and mobile drawer', async () => {
  const html = await render('/growth');
  assert.ok(html.includes('data-topic-canvas'));
  assert.ok(html.includes('data-layout-component="GrowthNavigation.vue"'));
  assert.doesNotMatch(html, /iwiki-app--tabbar/);
});
