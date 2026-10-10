import test from 'node:test';
import assert from 'node:assert/strict';
import { readCompetitionTimelineWorkbook } from './competition-timeline-workbook.js';

test('competition timeline reads unique dates from the committed workbook', () => {
  const rows = readCompetitionTimelineWorkbook();
  assert.equal(rows.length, 32);
  assert.equal(new Set(rows.map((row) => `${row.category}\u0000${row.competitionName}`)).size, rows.length);
  assert.equal(rows.find((row) => row.competitionName === '中山大学人工智能新手赛')?.previousEventDate, '2026-04-18');
  assert.equal(rows.find((row) => row.competitionName.includes('创青春'))?.previousEventDate, '');
});
