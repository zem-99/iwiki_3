import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSelectionState, reduceSelection, type SelectionState } from './course-resources-selection';

test('selection_never_keeps_hidden_items_after_context_changes', () => {
  const selected = { ...createSelectionState(), courseId: 'c1', selectedIds: ['r1'] };
  for (const event of [{ type: 'course-changed', courseId: 'c2' }, { type: 'filters-changed' }, { type: 'library-changed' }] as const) {
    const next = reduceSelection(selected, event);
    assert.deepEqual(next.selectedIds, []);
    assert.ok(next.notice);
    assert.deepEqual(selected.selectedIds, ['r1']);
  }
});
test('unique_eligible_twenty_cap_preserves_first_twenty', () => {
  const ids = Array.from({ length: 21 }, (_, i) => `r${i}`);
  let state: SelectionState = { ...createSelectionState(), courseId: 'c' };
  for (const id of ids.slice(0,20)) state = reduceSelection(state, { type: 'resource-toggled', id, eligibleIds: ids });
  const capped = reduceSelection(state, { type: 'resource-toggled', id: 'r20', eligibleIds: ids });
  assert.deepEqual(capped.selectedIds, ids.slice(0,20));
  assert.match(capped.notice ?? '', /20/);
  const removed = reduceSelection(capped, { type: 'resource-toggled', id: 'r0', eligibleIds: ids });
  assert.equal(removed.selectedIds.length, 19);
  assert.equal(new Set(removed.selectedIds).size, 19);
  assert.deepEqual(state.selectedIds, ids.slice(0,20));
});
test('reconcile_removes_ineligible_and_duplicate_ids_without_reordering', () => {
  const state = { ...createSelectionState(), courseId: 'c', selectedIds: ['b','a','b','removed'] };
  const result = reduceSelection(state, { type: 'resources-reconciled', eligibleIds: ['a','b'] });
  assert.deepEqual(result.selectedIds, ['b','a']);
  assert.ok(result.notice);
});
test('unavailable_or_contextless_resources_are_not_admitted', () => {
  const empty = createSelectionState();
  assert.deepEqual(reduceSelection(empty, { type: 'resource-toggled', id: 'r', eligibleIds: ['r'] }).selectedIds, []);
  const state = { ...empty, courseId: 'c' };
  assert.deepEqual(reduceSelection(state, { type: 'resource-toggled', id: 'r', eligibleIds: [] }).selectedIds, []);
});
test('explicit_clear_is_immutable_and_readable', () => {
  const state = { ...createSelectionState(), courseId: 'c', selectedIds: ['r'] };
  assert.deepEqual(reduceSelection(state, { type: 'cleared' }).selectedIds, []);
  assert.deepEqual(state.selectedIds, ['r']);
});
