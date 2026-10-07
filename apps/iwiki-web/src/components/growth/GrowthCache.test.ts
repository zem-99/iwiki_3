import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { createPinia, setActivePinia } from 'pinia';

const bundle = await build({
  stdin: { contents: "export {useWikiStore} from './stores/wiki'; export {api} from './services/api'; export {loadGrowthExperience} from './utils/growth-home';", resolveDir: resolve('apps/iwiki-web/src') },
  bundle: true, write: false, platform: 'node', format: 'esm',
  alias: { '@': resolve('apps/iwiki-web/src') }, define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'real-wiki-store', setup(builder) {
    builder.onResolve({ filter: /^(vue|pinia)$/ }, args => ({ path: import.meta.resolve(args.path), external: true }));
    // Store helpers import the UI package, but no UI components participate in this test.
    builder.onLoad({ filter: /\.vue$/ }, () => ({ contents: 'export default {}', loader: 'js' }));
    builder.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
  } }],
});
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, clear() {}, key: () => null, length: 0 };
const module = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

for (const removal of ['deleted', 'access revoked']) {
  test(`growth refresh excludes a document after ${removal} even when the real wiki store retains its previously public metadata`, async () => {
    setActivePinia(createPinia());
    const wiki = module.useWikiStore();
    wiki.initialized = true;
    const root = { id: 'growth-root', name: '成长经验', description: '', updatedAt: '2026-10-07', visibility: 'public', allowedUserIds: [], isRoot: true };
    wiki.upsertSpace(root);
    let serverPages = [{ id: 'old-post', kind: 'page', spaceId: root.id, parentId: null, title: '原帖', content: '', updatedAt: '2026-10-07', editor: '原作者', editorId: 'fixture-author', visibility: 'public', allowedUserIds: [], viewCount: 0, published: true, pageConfig: { experienceFeatured: true } }];
    const original = module.api.getSpaceTree;
    module.api.getSpaceTree = async () => ({ space: root, childSpaces: [], pages: serverPages });
    const repository = {
      ensureInitialized: wiki.ensureInitialized,
      getRootSharedSpaces: wiki.getRootSharedSpaces,
      getSpaceTree: (id: string) => module.api.getSpaceTree(id),
      // Deliberately retain the old cache paths to prove they cannot influence the refreshed archive.
      loadSpaceTree: wiki.loadSpaceTree,
      getPagesBySpaceRecursive: wiki.getPagesBySpaceRecursive,
      canViewPage: wiki.canViewPage,
    };
    try {
      await wiki.loadSpaceTree(root.id, { force: true });
      assert.deepEqual((await module.loadGrowthExperience(repository)).pages.map((p: {id: string}) => p.id), ['old-post']);
      // The tree endpoint omits both deleted pages and pages no longer permitted for the account.
      serverPages = removal === 'deleted' ? [] : [{ ...serverPages[0], id: 'new-permitted-post', title: '新收录的可见原帖' }];
      const refreshed = await module.loadGrowthExperience(repository);
      assert.deepEqual(refreshed.pages.map((p: {id: string}) => p.id), removal === 'deleted' ? [] : ['new-permitted-post']);
      assert.equal(wiki.getPage('old-post')?.id, 'old-post', 'the archive must ignore the retained cache without mutating other document views');
      assert.equal(refreshed.error, '');
    } finally { module.api.getSpaceTree = original; }
  });
}
