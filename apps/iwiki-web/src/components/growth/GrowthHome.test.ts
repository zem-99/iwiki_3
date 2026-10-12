import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import { compileScript, parse } from '@vue/compiler-sfc';
import { createSSRApp, h } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { Window } from 'happy-dom';
import type { WikiPage } from '@/stores/wiki';

const bundle = await build({
  stdin: { contents: "export { default as Content } from './views/GrowthExperienceView.vue'; export { default as Navigation } from './components/growth/GrowthNavigation.vue'; export * from './utils/growth-home';", resolveDir: resolve('apps/iwiki-web/src') },
  bundle: true, write: false, platform: 'node', format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src') }, define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'actual-vue-components', setup(builder) {
    builder.onResolve({ filter: /^(vue|vue-router)$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
    // @sse/ui 源码含 CSS 导入与依赖编译期的 .vue，单测里用渲染为空的桩替代（被测逻辑不经过它）
    builder.onResolve({ filter: /^@sse\/ui$/ }, () => ({ path: 'sse-ui-stub', namespace: 'sse-ui-stub' }));
    builder.onLoad({ filter: /.*/, namespace: 'sse-ui-stub' }, () => ({ contents: 'export const SlPageHeader = { props: ["title", "description"], render: () => null };', loader: 'js' }));
    builder.onLoad({ filter: /\.vue$/ }, args => {
      const { descriptor } = parse(readFileSync(args.path, 'utf8'), { filename: args.path });
      return { contents: compileScript(descriptor, { id: args.path, inlineTemplate: true }).content, loader: 'ts', resolveDir: dirname(args.path) };
    });
  } }],
});
const module = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const routes = [
  { path: '/growth', name: 'growth', component: { render: () => null } },
  { path: '/growth/postgraduate', name: 'postgraduate', component: { render: () => null } },
  { path: '/growth/career', name: 'career', component: { render: () => null } },
  { path: '/space/:spaceId/page/:pageId', name: 'page', component: { render: () => null } },
];
const page = (id: string, key: string, overrides: Partial<WikiPage> = {}): WikiPage => ({
  id, spaceId: 'growth-root', parentId: null, title: `文档 ${id}`, content: '', updatedAt: '2026-10-07', editor: '同学甲', editorId: 'private-account-id', visibility: 'public', allowedUserIds: [], viewCount: 0, published: true, editorMode: 'rich', collabMode: 'collab', pageType: 'doc', pageConfig: { experienceGuideKey: key }, ...overrides,
});
async function render(path = '/growth', pages: WikiPage[] = [], extra = {}) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  const app = createSSRApp({ render: () => h('div', [h(module.Navigation), h(module.Content, { pages, ...extra })]) });
  app.use(router);
  const w = new Window();
  w.document.body.innerHTML = await renderToString(app);
  return w;
}

test('growth sidebar selects the deep-linked section, preserves root scope and exits featured posts', async () => {
  const w = await render('/growth?space=growth-root&tab=featured');
  try {
    const nav = w.document.querySelector('nav[aria-label="成长经验功能区"]')!;
    assert.equal(nav.querySelectorAll('a').length, 2);
    assert.equal(nav.querySelector('[aria-current="page"]')?.textContent?.trim(), '精华帖子');
    assert.equal(nav.querySelector('a')?.getAttribute('href'), '/growth?space=growth-root');
    assert.equal(w.document.querySelector('.guide-grid'), null);
    assert.ok(w.document.querySelector('.featured-tools'));
  } finally { await w.happyDOM.abort(); }
});

test('only visible postgraduate and career guides render, hidden guides keep their documents out of the entry grid', async () => {
  const w = await render('/growth', [], { loading: true });
  try {
    const rows = [...w.document.querySelectorAll('.topic-directory__card')];
    assert.equal(rows.length, 4);
    assert.equal(rows[1].getAttribute('href'), '/growth/postgraduate');
    assert.equal(rows[2].getAttribute('href'), '/growth/career');
    assert.equal(rows[0].getAttribute('aria-disabled'), 'true');
    assert.equal(rows[3].getAttribute('aria-disabled'), 'true');
    assert.ok(rows[0].textContent.includes('共建中'));
    assert.ok(rows[3].textContent.includes('共建中'));
  } finally { await w.happyDOM.abort(); }
});

test('native study and campus guides use their document space and stay one row per topic', async () => {
  const w = await render('/growth', [page('study-doc', 'study', { spaceId: 'child-space' }), page('campus-doc', 'campus'), page('old-postgraduate', 'postgraduate')]);
  try {
    const rows = [...w.document.querySelectorAll('.topic-directory__card')];
    assert.equal(rows.length, 4);
    assert.equal(rows[0].getAttribute('href'), '/space/child-space/page/study-doc');
    assert.equal(rows[3].getAttribute('href'), '/space/growth-root/page/campus-doc');
    assert.equal(rows[1].getAttribute('href'), '/growth/postgraduate');
    assert.equal(w.document.querySelectorAll('.guide-card').length, 0);
  } finally { await w.happyDOM.abort(); }
});

test('featured posts keep original source authors and order, exclude unfeatured pages and do not render account IDs', async () => {
  const w = await render('/growth?tab=featured', [page('guide', 'study'), page('old', '', { updatedAt: '2025-01-01', pageConfig: { experienceFeatured: true, experienceTopic: 'study' } }), page('recent', '', { title: '完整原帖', pageConfig: { experienceFeatured: true, experienceTopic: 'career', experienceSourceAuthor: '原作者', experienceSourceYear: '2024', experienceSourceUrl: 'https://example.org/post' } })]);
  try {
    const posts = w.document.querySelectorAll('.featured-list button');
    assert.equal(posts.length, 2);
    assert.ok(posts[0].textContent.includes('完整原帖'));
    assert.ok(posts[0].textContent.includes('原作者 · 2024 · 就业启示'));
    assert.ok(posts[0].textContent.includes('查看原帖'));
    assert.equal(w.document.body.textContent.includes('private-account-id'), false);
  } finally { await w.happyDOM.abort(); }
});

test('load failures remain visible and retryable without misreporting an empty archive or hiding original documents', async () => {
  const featured = await render('/growth?tab=featured', [], { error: '加载失败' });
  const guides = await render('/growth', [], { error: '加载失败' });
  try {
    assert.equal(featured.document.querySelector('.featured-empty'), null);
    assert.ok(featured.document.querySelector('[role="alert"] button'));
    assert.equal(guides.document.querySelectorAll('.topic-directory__card[href]').length, 2);
  } finally { await featured.happyDOM.abort(); await guides.happyDOM.abort(); }
});

test('legacy growth links preserve selected root and featured section while ordinary knowledge-home links remain unchanged', () => {
  assert.deepEqual(module.redirectLegacyGrowth({ name: 'growth-experience', params: { spaceId: 'old-root' }, query: { tab: 'featured' } }), { name: 'growth', query: { space: 'old-root', tab: 'featured' } });
  assert.deepEqual(module.redirectLegacyGrowth({ name: 'spaces', params: {}, query: { view: 'growth-experience' } }), { name: 'growth', query: {} });
  assert.equal(module.redirectLegacyGrowth({ name: 'spaces', params: {}, query: {} }), undefined);
  assert.deepEqual(module.growthHomeLocation(['ambiguous-root'], 'https://evil.example'), { name: 'growth', query: {} });
});

test('growth frame navigation rejects research, malformed actions and arbitrary URLs', () => {
  assert.deepEqual(module.growthFrameLocation('career', { type: 'iwiki-growth-navigate', tab: 'featured', url: 'https://evil.example' }, 'root'), { name: 'growth', query: { space: 'root', tab: 'featured' } });
  for (const topic of ['research', 'other']) assert.equal(module.growthFrameLocation(topic, { type: 'iwiki-growth-navigate', tab: 'featured' }, ''), undefined);
  for (const data of [null, { type: 'iwiki-growth-navigate', tab: 'https://evil.example' }, { type: 'other', tab: 'guides' }]) assert.equal(module.growthFrameLocation('postgraduate', data, ''), undefined);
});

function repository() {
  const loaded: string[] = [];
  return { loaded, ensureInitialized: async () => {},
    getRootSharedSpaces: () => [{ id: 'one', name: '成长经验' }, { id: 'two', name: '学生成长经验库' }, { id: 'other', name: '技术部' }],
    getSpaceTree: async (id: string) => {
      loaded.push(id);
      return { space: { id, name: '成长经验', description: '', updatedAt: '2026-10-07', visibility: 'public', allowedUserIds: [], isRoot: true }, childSpaces: [], pages: [page(`${id}-visible`, 'study', { spaceId: id })] };
    } };
}
test('growth loading merges current server-filtered snapshots without touching unrelated libraries', async () => {
  const repo = repository();
  const result = await module.loadGrowthExperience(repo);
  assert.deepEqual(repo.loaded, ['one', 'two']);
  assert.deepEqual(result.pages.map((p: WikiPage) => p.id), ['one-visible', 'two-visible']);
  assert.equal(result.error, '');
});
test('unknown or inaccessible explicit roots never fetch a tree or reuse cached documents', async () => {
  const repo = repository();
  const result = await module.loadGrowthExperience(repo, 'unauthorized-root');
  assert.deepEqual(repo.loaded, []);
  assert.deepEqual(result.pages, []);
  assert.ok(result.error);
});
test('a failed root load returns only successful roots with a visible retry error', async () => {
  const repo = repository();
  const getTree = repo.getSpaceTree;
  repo.getSpaceTree = async id => { if (id === 'two') throw new Error('denied'); return getTree(id); };
  const result = await module.loadGrowthExperience(repo);
  assert.deepEqual(result.pages.map((p: WikiPage) => p.id), ['one-visible']);
  assert.ok(result.error);
});
test('a requested visible root limits the archive to that root rather than selecting an arbitrary duplicate', async () => {
  const repo = repository();
  const result = await module.loadGrowthExperience(repo, 'two');
  assert.deepEqual(repo.loaded, ['two']);
  assert.deepEqual(result.pages.map((p: WikiPage) => p.id), ['two-visible']);
});
