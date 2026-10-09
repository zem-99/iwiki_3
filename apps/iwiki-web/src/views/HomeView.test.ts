import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { Window } from 'happy-dom';
import type { RouteRecordRaw } from 'vue-router';

const dom = new Window();
for (const name of ['window', 'document', 'localStorage', 'Node', 'Document', 'Element', 'HTMLElement', 'SVGElement', 'Event', 'location', 'navigator', 'history'] as const) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: name === 'window' ? dom : dom[name as keyof Window],
  });
}
const { createApp, nextTick } = await import('vue');
const { createMemoryHistory, createRouter } = await import('vue-router');
const { createPinia } = await import('pinia');
const { compileScript, parse } = await import('@vue/compiler-sfc');

const bundle = await build({
  stdin: {
    contents: "export { default } from './HomeView.vue'; export { useWikiStore } from '@/stores/wiki'; export { default as productRouter } from '@/router';",
    resolveDir: resolve('apps/iwiki-web/src/views'),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src') },
  define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'portal-view',
    setup(builder) {
      builder.onResolve({ filter: /^(vue|vue-router|pinia)$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
      builder.onLoad({ filter: /\.webp$/ }, () => ({ contents: 'export default "/assets/hero-campus-scene.webp"', loader: 'js' }));
      builder.onLoad({ filter: /useStartNewDocument\.ts$/ }, () => ({
        contents: `
          import { ref } from 'vue';
          export const startCalls = [];
          export function useStartNewDocument() {
            return { startNewDocument: async (spaceId) => { startCalls.push(spaceId); return null; }, starting: ref(false) };
          }
        `,
        loader: 'ts',
        resolveDir: resolve('apps/iwiki-web/src/composables/wiki'),
      }));
      builder.onLoad({ filter: /\.vue$/ }, args => {
        if (!args.path.endsWith('HomeView.vue')) return { contents: 'export default { name: "Stub", render: () => null }', loader: 'js', resolveDir: dirname(args.path) };
        const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
        return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
      });
      builder.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
    },
  }],
});

const portalModule = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const HomeView = portalModule.default;
const useWikiStore = portalModule.useWikiStore;
const productRouter = portalModule.productRouter;

const routes = [
  { path: '/home', name: 'home', component: { render: () => null } },
  { path: '/search', name: 'search', component: { render: () => null } },
  { path: '/research', name: 'research', component: { render: () => null } },
  { path: '/space/:spaceId/page/:pageId', name: 'page', component: { render: () => null } },
  { path: '/space/:spaceId', name: 'space', component: { render: () => null } },
  { path: '/growth', name: 'growth', component: { render: () => null } },
  { path: '/student-work', name: 'student-work', component: { render: () => null } },
  { path: '/military', name: 'military', component: { render: () => null } },
  { path: '/qa', name: 'qa', component: { render: () => null } },
  { path: '/my-docs', name: 'my-documents', component: { render: () => null } },
  { path: '/teams', name: 'teams', component: { render: () => null } },
  { path: '/spaces', name: 'spaces', component: { render: () => null } },
  { path: '/growth/postgraduate', name: 'postgraduate', component: { render: () => null } },
  { path: '/growth/career', name: 'career', component: { render: () => null } },
];

async function mountHome() {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push('/home');
  const pinia = createPinia();
  const wiki = useWikiStore(pinia);
  wiki.currentUser = { id: 'user-1', name: '林同学' };
  wiki.spaces = [
    { id: 'personal', name: '个人空间', description: '', updatedAt: '2026-10-09', visibility: 'private', allowedUserIds: [], ownerId: 'user-1', isPersonal: true, parentId: null },
    { id: 'course-root', name: '课程教学资源库', description: '', updatedAt: '2026-10-09', visibility: 'public', allowedUserIds: [], isRoot: true, parentId: null },
  ];
  const personalDocuments = [{
    id: 'doc-1', spaceId: 'personal', parentId: null, title: '编译原理总结', content: '', updatedAt: '2026-10-09',
    editor: '林同学', editorId: 'user-1', visibility: 'private', allowedUserIds: [], viewCount: 3,
  }];
  let loadCount = 0;
  (wiki as any).loadMyDocuments = async () => {
    loadCount += 1;
    return personalDocuments;
  };
  const host = dom.document.createElement('div');
  dom.document.body.append(host);
  const app = createApp(HomeView);
  app.use(pinia);
  app.use(router);
  app.mount(host as unknown as Element);
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await nextTick();
  return {
    host,
    router,
    wiki,
    loadCount,
    stop() {
      app.unmount();
      host.remove();
    },
  };
}

test('portal home leads with the military banner and renders the new campus hero', async () => {
  const page = await mountHome();
  try {
    assert.match(page.host.textContent!, /软件改变世界/);
    assert.match(page.host.textContent!, /军理学习/);
    const banner = page.host.querySelector('[data-military-banner]');
    const directory = page.host.querySelector('[data-knowledge-directory]');
    assert.ok(banner, 'military banner must be present');
    assert.equal(banner.getAttribute('href'), '/military');
    assert.ok(directory, 'knowledge directory must be present');
    assert.ok((banner.compareDocumentPosition(directory) & Node.DOCUMENT_POSITION_FOLLOWING), 'banner must precede the knowledge directory');
    const hero = page.host.querySelector('[data-hero-scene]');
    assert.match(hero?.getAttribute('style') ?? '', /hero-campus-scene\.webp/);
  } finally {
    page.stop();
  }
});

test('hero search sends the query to the existing global search route', async () => {
  const page = await mountHome();
  try {
    const input = page.host.querySelector('[data-home-search-input]') as unknown as HTMLInputElement;
    input.value = '软件工程';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    (page.host.querySelector('[data-home-search]') as unknown as HTMLFormElement)
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    assert.equal(page.router.currentRoute.value.path, '/search');
    assert.equal(page.router.currentRoute.value.query.q, '软件工程');
  } finally {
    page.stop();
  }
});

test('knowledge entries preserve real routing and course spaces are resolved safely', async () => {
  const page = await mountHome();
  try {
    const entries = [...page.host.querySelectorAll('[data-section-entry]')];
    assert.equal(entries.length, 4);
    assert.match(entries[0]!.textContent!, /科研与项目/);
    assert.equal((entries[0]!.querySelector('[data-section-link]') as unknown as HTMLAnchorElement).getAttribute('href'), '/research');
    assert.equal((entries[1]!.querySelector('[data-section-link]') as unknown as HTMLAnchorElement).getAttribute('href'), '/space/course-root');
    assert.equal((entries[2]!.querySelector('[data-section-link]') as unknown as HTMLAnchorElement).getAttribute('href'), '/growth');
    assert.equal((entries[3]!.querySelector('[data-section-link]') as unknown as HTMLAnchorElement).getAttribute('href'), '/student-work');
  } finally {
    page.stop();
  }
});

test('personal workspace shows loaded documents and exposes current production entries', async () => {
  const page = await mountHome();
  try {
    assert.equal(page.loadCount, 1);
    assert.match(page.host.textContent!, /编译原理总结/);
    const links = [...page.host.querySelectorAll('[data-personal-link]')].map(link => link.getAttribute('href'));
    assert.deepEqual(links, ['/my-docs', '/my-docs', '/teams']);
    assert.ok(page.host.querySelector('[data-new-personal-document]'));
    const recent = page.host.querySelector('[data-recent-document]');
    assert.ok(recent);
    (recent as unknown as HTMLButtonElement).click();
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
    await nextTick();
    assert.equal(page.router.currentRoute.value.path, '/space/personal/page/doc-1');
  } finally {
    page.stop();
  }
});

test('academy is an alias for the production home route', async () => {
  const academy = productRouter.options.routes.find((route: RouteRecordRaw) => route.path === '/academy');
  assert.ok(academy?.redirect, 'academy route must redirect');
  assert.deepEqual(academy.redirect({ path: '/academy' } as any), { path: '/home' });
});
