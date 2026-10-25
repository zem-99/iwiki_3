import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createPinia } from 'pinia';
import { seedNavigationSpaces } from '../../tests/fixtures/navigation-spaces';
import type { WikiSpace } from './wiki';

const scratch = mkdtempSync('/tmp/iwiki-root-navigation-test-');
writeFileSync(join(scratch, 'empty.env'), '');
process.env.IWIKI_DATA_DIR = join(scratch, 'data');
process.env.IWIKI_ENV_FILE = join(scratch, 'empty.env');
const { db, initSchema } = await import('../../../iwiki-api/src/db/init');
initSchema();
const { mapSpace, canViewSpace } = await import('../../../iwiki-api/src/services/permission');
const viewer = 'synthetic-root-viewer';
db.prepare('INSERT INTO users(id,name) VALUES (?,?)').run(viewer, viewer);
db.prepare('INSERT INTO users(id,name) VALUES (?,?)').run('synthetic-other', 'Other');
db.prepare('INSERT INTO teams(id,name) VALUES (?,?)').run('synthetic-team', 'Synthetic');
seedNavigationSpaces(db, viewer);

// Use the real store, Vue, Pinia and API client. Only UI-only file-base setup is irrelevant here.
const require = createRequire(import.meta.url);
const bundle = await build({
  entryPoints: [resolve('apps/iwiki-web/src/stores/wiki.ts')], bundle: true, write: false,
  platform: 'node', format: 'esm', alias: { '@': resolve('apps/iwiki-web/src') },
  define: { 'import.meta.env': '{}' }, plugins: [{ name: 'store-without-ui-bootstrap', setup(builder) {
    builder.onResolve({ filter: /^(vue|pinia)$/ }, args => ({ path: pathToFileURL(require.resolve(args.path)).href, external: true }));
    builder.onResolve({ filter: /^@sse\/ui$/ }, () => ({ path: 'ui-init', namespace: 'fixture' }));
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const setFileBasePath = () => {};', loader: 'js' }));
  } }],
});
const { useWikiStore } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')) as typeof import('./wiki');
function storeFor(spaces: WikiSpace[]) {
  const store = useWikiStore(createPinia());
  store.currentUser = { id: viewer, name: viewer };
  store.spaces = spaces;
  return store;
}
function visibleRows() {
  return (db.prepare('SELECT * FROM spaces').all() as Parameters<typeof mapSpace>[0][])
    .map(mapSpace).filter(space => canViewSpace(space, viewer));
}

test('actual preview fixture maps exactly two roots and three child spaces through the host and real store', () => {
  const rows = visibleRows();
  assert.deepEqual(rows.map(s => [s.id, s.parentId, s.isRoot]), [
    ['synthetic-root', null, true],
    ['synthetic-g1', 'synthetic-root', false],
    ['synthetic-g2', 'synthetic-root', false],
    ['synthetic-g3', 'synthetic-root', false],
    ['synthetic-ordinary', null, true],
  ]);
  assert.deepEqual(storeFor(rows).getRootSharedSpaces().map(s => s.id).sort(), ['synthetic-ordinary', 'synthetic-root']);
});

test('explicit false on an unparented space stays excluded rather than undoing an admin choice', () => {
  db.prepare('UPDATE spaces SET is_root=0 WHERE id=?').run('synthetic-ordinary');
  assert.equal(visibleRows().find(s => s.id === 'synthetic-ordinary')!.isRoot, false);
  assert.deepEqual(storeFor(visibleRows()).getRootSharedSpaces().map(s => s.id), ['synthetic-root']);
  db.prepare('UPDATE spaces SET is_root=1 WHERE id=?').run('synthetic-ordinary');
});

test('private inaccessible roots and personal roots are not added to the knowledge entry list', () => {
  db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id,is_root,is_personal) VALUES (?,?,?,?,?,?,NULL,1,?)')
    .run('synthetic-private', 'synthetic-team', 'Hidden', 'private', '2026-10-05', 'synthetic-other', 0);
  db.prepare('INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id,is_root,is_personal) VALUES (?,?,?,?,?,?,NULL,1,?)')
    .run('synthetic-personal', 'synthetic-team', 'Personal', 'private', '2026-10-05', viewer, 1);
  const rows = visibleRows();
  assert.ok(!rows.some(s => s.id === 'synthetic-private'));
  assert.ok(rows.some(s => s.id === 'synthetic-personal'));
  assert.deepEqual(storeFor(rows).getRootSharedSpaces().map(s => s.id).sort(), ['synthetic-ordinary', 'synthetic-root']);
});

test('legacy missing flags use parent structure without promoting children or duplicate roots', () => {
  const rows = visibleRows().filter(s => s.id === 'synthetic-root' || s.id === 'synthetic-g1')
    .map(({ isRoot: _unused, ...space }) => space);
  assert.deepEqual(storeFor(rows).getRootSharedSpaces().map(s => s.id), ['synthetic-root']);
});

test('personal space is the tree root even when a recent subspace is listed first', () => {
  const rootId = `space-personal-${viewer}`;
  const shared = {
    description: '个人私密文稿', visibility: 'private' as const,
    allowedUserIds: [viewer], allowedTeams: [], ownerId: viewer, isPersonal: true,
  };
  // bootstrap returns spaces by updated_at DESC: the subspace recently edited comes first.
  const subspace = {
    ...shared, id: 'synthetic-personal-folder', name: '日常计划',
    parentId: rootId, isRoot: false, updatedAt: '2026-10-15',
  } as WikiSpace;
  const root = {
    ...shared, id: rootId, name: '迷路的小朋友',
    parentId: null, isRoot: true, updatedAt: '2026-10-02',
  } as WikiSpace;
  const store = storeFor([subspace, root]);
  assert.equal(store.getPersonalSpace()?.id, rootId);
  assert.equal(store.getSharedSpaces().length, 0);
});
