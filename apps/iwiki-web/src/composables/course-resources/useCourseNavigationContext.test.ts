import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectScope, ref } from 'vue';
import type { CourseContext } from '../../types/course-resources';
import { useCourseNavigationContext } from './useCourseNavigationContext';

const context = (kind: CourseContext['kind'] = 'library', rootSpaceId = 'root'): CourseContext => ({
  library: { id: 'library', rootSpaceId, gradeSpaceIds: { 大一: 'grade-one' }, enabled: true, attachmentMode: 'blocked', version: 1 },
  kind, courseId: kind === 'course' ? 'course-one' : null, resourceId: null, canMaintain: false,
});
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function setup(load: (spaceId: string, pageId?: string) => Promise<CourseContext> = async () => context()) {
  const scope = effectScope();
  const route = ref({ name: 'space', spaceId: 'grade-one', pageId: undefined as string | undefined, courseSpaceId: undefined as string | undefined });
  const visibleSpaceIds = ref<string[]>([]);
  const state = scope.run(() => useCourseNavigationContext(route, load))!;
  return { scope, route, visibleSpaceIds, state };
}

test('registered root and grade browsing use the authoritative course-library root', async () => {
  const calls: unknown[] = [];
  const { scope, state } = setup(async (...args) => { calls.push(args); return context(); });
  await settle();
  assert.equal(state.rootSpaceId.value, 'root');
  assert.deepEqual(calls, [['grade-one', undefined]]);
  scope.stop();
});

test('registered course and resource documents keep a return path to their course module', async () => {
  let result = context('course');
  const { scope, route, state } = setup(async () => result);
  route.value = { name: 'page', spaceId: 'grade-one', pageId: 'course-index', courseSpaceId: undefined };
  await settle();
  assert.equal(state.rootSpaceId.value, 'root');
  for (const kind of ['resource', null] as const) {
    result = context(kind);
    route.value = { name: 'page', spaceId: 'grade-one', pageId: String(kind), courseSpaceId: undefined };
    await settle();
    assert.equal(state.rootSpaceId.value, kind === 'resource' ? 'root' : null);
  }
  scope.stop();
});

test('non-course routes and native editing clear course navigation without resolving a context', async () => {
  let calls = 0;
  const { scope, route, state } = setup(async () => { calls++; return context(); });
  await settle();
  for (const name of ['spaces', 'my-documents', 'profile', 'teams', 'page-edit', 'page-conflict', 'space-catalog']) {
    route.value = { name, spaceId: 'grade-one', pageId: 'course-index', courseSpaceId: undefined };
    assert.equal(state.rootSpaceId.value, null);
    await settle();
  }
  assert.equal(calls, 1);
  scope.stop();
});

test('navigation clears immediately and an old response cannot restore the previous course shell', async () => {
  const old = deferred<CourseContext>();
  const { scope, route, state } = setup(() => old.promise);
  route.value = { name: 'spaces', spaceId: '', pageId: undefined, courseSpaceId: undefined };
  old.resolve(context());
  await settle();
  assert.equal(state.rootSpaceId.value, null);
  scope.stop();
});

test('latest authorized library wins when requests finish out of order', async () => {
  const old = deferred<CourseContext>();
  const { scope, route, state } = setup(id => id === 'grade-one' ? old.promise : Promise.resolve(context('library', 'new-root')));
  route.value = { name: 'space', spaceId: 'other-grade', pageId: undefined, courseSpaceId: undefined };
  await settle();
  old.resolve(context());
  await settle();
  assert.equal(state.rootSpaceId.value, 'new-root');
  scope.stop();
});

test('denied, disabled, and unregistered contexts never expose a course shell', async () => {
  for (const load of [
    async () => { throw new Error('denied'); },
    async () => ({ ...context(), library: null, kind: null }),
    async () => ({ ...context(), library: { ...context().library!, enabled: false } }),
  ]) {
    const { scope, state } = setup(load);
    await settle();
    assert.equal(state.rootSpaceId.value, null);
    scope.stop();
  }
});

test('disposed navigation ignores a pending response', async () => {
  const pending = deferred<CourseContext>();
  const { scope, state } = setup(() => pending.promise);
  scope.stop();
  pending.resolve(context());
  await settle();
  assert.equal(state.rootSpaceId.value, null);
});



test('host knowledge and my-resources retain their original shell even with a course-space query', async () => {
  const { scope, route, state } = setup();
  await settle();
  for (const name of ['spaces', 'my-documents']) {
    route.value = { name, spaceId: '', pageId: undefined, courseSpaceId: 'root' };
    await settle();
    assert.equal(state.shellActive.value, false);
    assert.equal(state.rootSpaceId.value, null);
  }
  scope.stop();
});

test('the sidebar receives only the authoritative current library mapping', async () => {
  const { scope, state } = setup();
  await settle();
  assert.deepEqual(state.library.value?.gradeSpaceIds, { 大一: 'grade-one' });
  assert.equal(state.library.value?.rootSpaceId, 'root');
  scope.stop();
});

test('switching course and plaza query keeps the same authorized navigation without another context request', async () => {
  let requests = 0;
  const { scope, route, state } = setup(async () => { requests++; return context(); });
  await settle();
  assert.equal(state.shellActive.value, true);
  route.value = { ...route.value };
  assert.equal(state.shellActive.value, true);
  await settle();
  assert.equal(requests, 1);
  scope.stop();
});
