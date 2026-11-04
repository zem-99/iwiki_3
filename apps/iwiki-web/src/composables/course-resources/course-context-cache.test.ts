import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import type { CourseContext } from '../../types/course-resources';

/**
 * 与 api.course-resources.test.ts 相同的约定：打包真实模块（含真实 api 客户端），
 * 只桩掉与本次断言无关的 UI 初始化，然后通过 HTTP 层计数验证请求合并与缓存复用。
 */
const bundle = await build({
  entryPoints: [resolve('apps/iwiki-web/src/composables/course-resources/course-context-cache.ts')],
  bundle: true, platform: 'node', format: 'esm', write: false,
  define: { 'import.meta.env': JSON.stringify({ VITE_API_BASE: '/synthetic-api', DEV: true }) },
  plugins: [{
    name: 'ui-initialization-only',
    setup(builder) {
      builder.onResolve({ filter: /^@sse\/ui$/ }, () => ({ path: 'ui-init', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export const setFileBasePath = () => {};', loader: 'js' }));
    },
  }],
});

const cache = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')) as {
  courseContextCacheConfig: { ttlMs: number };
  peekCourseContext: (spaceId: string, pageId?: string) => CourseContext | null;
  loadCourseContext: (spaceId: string, pageId?: string) => Promise<CourseContext>;
  prefetchCourseContext: (spaceId: string) => void;
  clearCourseContextCache: () => void;
};

let token = 'user-a';
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => token, setItem: () => {} }, configurable: true });

const context = (rootSpaceId = 'root'): CourseContext => ({
  library: { id: 'library', rootSpaceId, gradeSpaceIds: { 大一: 'grade-one' }, enabled: true, attachmentMode: 'blocked', version: 1 },
  kind: 'library', courseId: null, resourceId: null, canMaintain: false,
});

type Recorded = { url: string; resolve: (value: Response) => void };
function stubFetch() {
  const requests: Recorded[] = [];
  let fail = false;
  globalThis.fetch = ((input: RequestInfo | URL) => new Promise<Response>((resolve, reject) => {
    if (fail) { reject(new Error('network down')); return; }
    requests.push({ url: String(input), resolve: value => resolve(value) });
  })) as typeof fetch;
  return {
    requests,
    respond(index = requests.length - 1, rootSpaceId = 'root') {
      requests[index].resolve(new Response(JSON.stringify(context(rootSpaceId)), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    },
    failWith(value: boolean) { fail = value; },
  };
}

test('concurrent callers share one request and one cached result', async () => {
  cache.clearCourseContextCache();
  token = 'user-a';
  const http = stubFetch();
  const first = cache.loadCourseContext('grade-one');
  const second = cache.loadCourseContext('grade-one');
  assert.equal(http.requests.length, 1, '同一 key 的并发调用只应发出一次请求');
  http.respond(0);
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.library?.rootSpaceId, 'root');
  assert.deepEqual(b, a);
  assert.equal(cache.peekCourseContext('grade-one')?.library?.id, 'library', '命中后应能同步读到缓存');
});

test('a fresh entry is reused without another request', async () => {
  cache.clearCourseContextCache();
  token = 'user-a';
  const http = stubFetch();
  const pending = cache.loadCourseContext('grade-one');
  http.respond(0);
  await pending;
  await cache.loadCourseContext('grade-one');
  cache.prefetchCourseContext('grade-one');
  assert.equal(http.requests.length, 1, 'TTL 内重复进入不应再次请求');
});

test('an expired entry refetches instead of serving stale data', async () => {
  cache.clearCourseContextCache();
  token = 'user-a';
  const http = stubFetch();
  const previousTtl = cache.courseContextCacheConfig.ttlMs;
  try {
    const first = cache.loadCourseContext('grade-one');
    http.respond(0, 'root');
    await first;
    cache.courseContextCacheConfig.ttlMs = 0;
    const second = cache.loadCourseContext('grade-one');
    assert.equal(http.requests.length, 2, '超过 TTL 后必须重新请求');
    http.respond(1, 'new-root');
    assert.equal((await second).library?.rootSpaceId, 'new-root');
  } finally {
    cache.courseContextCacheConfig.ttlMs = previousTtl;
  }
});

test('page-scoped contexts are cached separately from the space context', async () => {
  cache.clearCourseContextCache();
  token = 'user-a';
  const http = stubFetch();
  const bySpace = cache.loadCourseContext('grade-one');
  const byPage = cache.loadCourseContext('grade-one', 'course-index');
  assert.equal(http.requests.length, 2);
  http.respond(0);
  http.respond(1);
  await Promise.all([bySpace, byPage]);
  assert.ok(cache.peekCourseContext('grade-one'), '空间维度应命中缓存');
  assert.ok(cache.peekCourseContext('grade-one', 'course-index'), '文档维度应命中缓存');
  void cache.loadCourseContext('grade-one');
  void cache.loadCourseContext('grade-one', 'course-index');
  assert.equal(http.requests.length, 2, '两个维度都命中缓存后不应再有请求');
});

test('another account never reuses the previous account cache', async () => {
  cache.clearCourseContextCache();
  token = 'user-a';
  const http = stubFetch();
  const first = cache.loadCourseContext('grade-one');
  http.respond(0);
  await first;
  token = 'user-b';
  assert.equal(cache.peekCourseContext('grade-one'), null, '换账号后不得读到上一个账号的上下文');
  const second = cache.loadCourseContext('grade-one');
  assert.equal(http.requests.length, 2);
  http.respond(1, 'other-root');
  assert.equal((await second).library?.rootSpaceId, 'other-root');
});

test('a failed request is not cached and the next caller can retry', async () => {
  cache.clearCourseContextCache();
  token = 'user-a';
  const http = stubFetch();
  http.failWith(true);
  await assert.rejects(cache.loadCourseContext('grade-one'));
  assert.equal(cache.peekCourseContext('grade-one'), null);
  http.failWith(false);
  const retry = cache.loadCourseContext('grade-one');
  http.respond(0, 'root');
  assert.equal((await retry).library?.rootSpaceId, 'root');
});

test('clearing identity context prevents an older in-flight request from repopulating the cache',async()=>{
 cache.clearCourseContextCache();token='same-user';const http=stubFetch();const old=cache.loadCourseContext('grade-one');cache.clearCourseContextCache();const fresh=cache.loadCourseContext('grade-one');http.respond(1,'new-identity');await fresh;http.respond(0,'old-identity');await old;assert.equal(cache.peekCourseContext('grade-one')?.library?.rootSpaceId,'new-identity');
});
