import test from 'node:test';
import assert from 'node:assert/strict';
import { activityState, activityTimeLabel, heatLevel } from './contracts.js';

const now = new Date('2026-11-03T00:00:00.000Z');

test('activity states follow start, seven-day deadline and thirty-day archive rules', () => {
  assert.equal(activityState('2026-11-04T00:00:00.000Z', '2026-11-20T00:00:00.000Z', now), 'upcoming');
  assert.equal(activityState('2026-11-01T00:00:00.000Z', '2026-11-20T00:00:00.000Z', now), 'ongoing');
  assert.equal(activityState('2026-11-01T00:00:00.000Z', '2026-11-10T00:00:00.000Z', now), 'deadline');
  assert.equal(activityState('2026-11-01T00:00:00.000Z', '2026-11-02T00:00:00.000Z', now), 'ended');
  assert.equal(activityState('2026-09-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z', now), 'archived');
  assert.equal(activityTimeLabel('deadline', null, '2026-11-03T05:00:00.000Z', now), '剩 5 小时');
  assert.equal(activityTimeLabel('ongoing', null, null, now), '时间待定');
  assert.equal(activityState('2026-11-06T00:00:00.000Z', null, now), 'deadline');
  assert.equal(activityTimeLabel('deadline', '2026-11-03T05:00:00.000Z', null, now), '距开始 5 小时');
  assert.equal(activityState('2026-11-02T00:00:00.000Z', null, now), 'ended');
  assert.deepEqual([heatLevel(0), heatLevel(1), heatLevel(3), heatLevel(5)], [0, 0, 1, 2]);
});
