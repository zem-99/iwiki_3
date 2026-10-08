import test from 'node:test';
import assert from 'node:assert/strict';
import { isChunkLoadError, reloadOnceForNewVersion } from './version-recovery';

let reloads = 0;
const store = new Map<string, string>();
Object.defineProperty(globalThis, 'sessionStorage', {
  value: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } },
  configurable: true,
});
Object.defineProperty(globalThis, 'window', {
  value: { location: { reload: () => { reloads += 1; } } },
  configurable: true,
});

test('chunk load failures are recognised in every browser wording', () => {
  assert.ok(isChunkLoadError(new Error('Failed to fetch dynamically imported module: /assets/SpaceView-abc.js')));
  assert.ok(isChunkLoadError(Object.assign(new Error('Importing a module script failed.'), {})));
  assert.ok(isChunkLoadError(new Error('Loading chunk 12 failed.')));
  assert.ok(isChunkLoadError('Loading CSS chunk 3 failed.'));
  assert.equal(isChunkLoadError(new Error('资料广场加载失败，请重试。')), false);
  assert.equal(isChunkLoadError(undefined), false);
});

test('a version change reloads once and never loops inside the guard window', () => {
  store.clear();
  reloads = 0;
  assert.equal(reloadOnceForNewVersion(), true, '首次发现版本失效应自动重载');
  assert.equal(reloads, 1);
  assert.equal(reloadOnceForNewVersion(), false, '保护窗口内不得再次重载');
  assert.equal(reloads, 1);
  store.clear();
  assert.equal(reloadOnceForNewVersion(), true, '保护窗口过后仍可再次自愈');
  assert.equal(reloads, 2);
});

test('a broken storage never blocks recovery', () => {
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: { getItem: () => { throw new Error('storage disabled'); }, setItem: () => { throw new Error('storage disabled'); } },
    configurable: true,
  });
  reloads = 0;
  assert.equal(reloadOnceForNewVersion(), true);
  assert.equal(reloads, 1);
});
