import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import type { PlazaQuery, PlazaResource, PlazaResult } from '../../types/course-resources';

/**
 * 与 course-context-cache.test.ts 相同的约定：打包真实模块、桩掉 localStorage。
 * 广场缓存是「stale-while-revalidate + 并发合并 + 写路径失效代次」，这三条语义
 * 一旦破掉就会出现「读了改动前的列表」或「请求放大」，所以逐条锁定。
 */
const bundle = await build({
  entryPoints: [resolve('apps/iwiki-web/src/composables/course-resources/course-plaza-cache.ts')],
  bundle: true, platform: 'node', format: 'esm', write: false,
});

const cache = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')) as {
  coursePlazaCacheConfig: { ttlMs: number };
  peekCoursePlaza: (libraryId: string, query: PlazaQuery, page: number, pageSize: number) => Pick<PlazaResult, 'resources' | 'total'> | null;
  loadCoursePlaza: (client: Client, libraryId: string, query: PlazaQuery, page: number, pageSize: number) => Promise<Pick<PlazaResult, 'resources' | 'total'>>;
  invalidateCoursePlaza: (libraryId?: string) => void;
};

type Client = { listCourseResources: (libraryId: string, options: PlazaQuery) => Promise<PlazaResult> };

let token = 'user-a';
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => token, setItem: () => {} }, configurable: true });

const resource = (id: string): PlazaResource => ({
  id, courseId: 'course', teacherId: null, year: 2026, semester: '秋', kind: '课件', title: `资料 ${id}`,
  sequence: null, note: '', pageId: `${id}-page`, originalName: `${id}.pdf`, mime: 'application/pdf',
  sizeBytes: 1, downloadName: `${id}.pdf`, contributorId: 'user-a', createdAt: '2026-10-08T00:00:00.000Z',
  version: 1, status: 'active', courseName: '课程', indexPageId: 'index', grade: '大一',
});

function stubClient() {
  const calls: PlazaQuery[] = [];
  const deferred: Array<(value: PlazaResult) => void> = [];
  const client: Client = {
    listCourseResources: (_libraryId, options) => new Promise<PlazaResult>(resolve => { calls.push(options); deferred.push(resolve); }),
  };
  return {
    client, calls,
    respond(index: number, resources: PlazaResource[] = [resource('r1')]) { deferred[index]({ resources, total: resources.length }); },
  };
}

test('concurrent callers share one in-flight request and it is cached for replay', async () => {
  cache.invalidateCoursePlaza();
  token = 'user-a';
  const http = stubClient();
  const first = cache.loadCoursePlaza(http.client, 'library', {}, 1, 20);
  const second = cache.loadCoursePlaza(http.client, 'library', {}, 1, 20);
  assert.equal(http.calls.length, 1, '同一 key 的并发调用只应发出一次请求');
  http.respond(0);
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(b, a);
  assert.equal(cache.peekCoursePlaza('library', {}, 1, 20)?.resources.length, 1, '成功后应能同步回放首帧');
});

test('keys separate query, page and account', async () => {
  cache.invalidateCoursePlaza();
  token = 'user-a';
  const http = stubClient();
  const byPage = cache.loadCoursePlaza(http.client, 'library', {}, 1, 20);
  http.respond(0);
  await byPage;
  assert.equal(cache.peekCoursePlaza('library', {}, 2, 20), null, '不同页码不共用缓存');
  assert.equal(cache.peekCoursePlaza('library', { q: '线代' }, 1, 20), null, '不同筛选不共用缓存');
  token = 'user-b';
  assert.equal(cache.peekCoursePlaza('library', {}, 1, 20), null, '换账号不得读到上一个账号的列表');
});

test('an invalidation during flight keeps the stale response out of the cache', async () => {
  cache.invalidateCoursePlaza();
  token = 'user-a';
  const http = stubClient();
  const pending = cache.loadCoursePlaza(http.client, 'library', {}, 1, 20);
  cache.invalidateCoursePlaza('library');
  http.respond(0);
  await pending;
  assert.equal(cache.peekCoursePlaza('library', {}, 1, 20), null, '失效代次之后的旧响应不得回填缓存');
  const retry = cache.loadCoursePlaza(http.client, 'library', {}, 1, 20);
  assert.equal(http.calls.length, 2, '失效后必须重新请求');
  http.respond(1, [resource('r2')]);
  assert.equal((await retry).resources[0].id, 'r2');
});

test('a failed request is not cached and the next caller can retry', async () => {
  cache.invalidateCoursePlaza();
  token = 'user-a';
  const failing = { listCourseResources: () => Promise.reject(new Error('network down')) };
  await assert.rejects(cache.loadCoursePlaza(failing, 'library', {}, 1, 20));
  assert.equal(cache.peekCoursePlaza('library', {}, 1, 20), null);
  const http = stubClient();
  const retry = cache.loadCoursePlaza(http.client, 'library', {}, 1, 20);
  assert.equal(http.calls.length, 1, '失败不应留下占位的 in-flight');
  http.respond(0);
  assert.equal((await retry).resources[0].id, 'r1');
});
