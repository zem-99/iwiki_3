import test from 'node:test';
import assert from 'node:assert/strict';
import { effectScope, ref } from 'vue';
import type { PlazaResult, PlazaQuery } from '../../types/course-resources';
import { useCoursePlaza } from './useCoursePlaza';
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
test('filter change resets pagination and late responses cannot replace current results', async () => {
  const pending: Array<{ options: PlazaQuery; resolve: (value: PlazaResult) => void }> = [];
  const scope = effectScope();
  const state = scope.run(() => useCoursePlaza(ref('lib'), ref(true), {
    listCourseResources: async (_id, options) => new Promise(resolve => pending.push({ options: { ...options }, resolve })),
  }))!;
  pending[0].resolve({ resources: [], total: 81 }); await settle();
  assert.equal(state.total.value, 81);
  const older = state.load(3);
  assert.equal(pending[1].options.offset, 40);
  const current = state.setFilters({ grade: '大二', kind: '真题', q: '线代' });
  assert.equal(pending[2].options.offset, 0);
  assert.equal(pending[2].options.grade, '大二');
  pending[2].resolve({ resources: [], total: 2 }); await current;
  pending[1].resolve({ resources: [], total: 81 }); await older;
  assert.equal(state.total.value, 2); assert.equal(state.page.value, 1);
  scope.stop();
});
test('leaving plaza invalidates requests and failed refresh clears cached data', async () => {
  let fail = false, resolve!: (value: PlazaResult) => void;
  const active = ref(true), scope = effectScope();
  const state = scope.run(() => useCoursePlaza(ref('lib'), active, {
    listCourseResources: async () => { if (fail) throw { status: 404, message: 'private metadata' }; return new Promise(done => { resolve = done; }); },
  }))!;
  active.value = false; resolve({ resources: [], total: 12 }); await settle();
  assert.equal(state.total.value, 0); assert.equal(state.loading.value, false);
  active.value = true; resolve({ resources: [], total: 12 }); await settle();
  assert.equal(state.total.value, 12);
  fail = true; await state.load();
  assert.equal(state.total.value, 0); assert.deepEqual(state.resources.value, []);
  assert.match(state.error.value ?? '', /无权|不可用/); assert.doesNotMatch(state.error.value ?? '', /private/);
  scope.stop();
});
