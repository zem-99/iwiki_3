import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCourseName, validateResource, buildDownloadName, compareResources, makeDuplicateKey } from './rules.js';
import { resource, slides } from './test-fixtures.js';

test('NFKC normalizes fullwidth ASCII and rejects empty course names', () => {
  assert.equal(normalizeCourseName(' ＡＢＣ '), 'ABC');
  for (const name of ['', '  ', '\u3000']) assert.throws(() => normalizeCourseName(name));
});
test('slides require a teacher and a positive integer sequence; exams permit no teacher', () => {
  assert.throws(() => validateResource({ ...slides, teacherId: null }));
  for (const sequence of [null, 0, -1, 1.5, NaN]) assert.throws(() => validateResource({ ...slides, sequence }));
  assert.equal(validateResource({ ...slides, kind: '真题', teacherId: null, sequence: null }).teacherId, null);
  assert.equal(validateResource({ ...slides, title: ' 极限 ', note: ' 说明 ' }).title, '极限');
  assert.throws(() => validateResource({ ...slides, title: '  ' }));
});
test('resource metadata rejects invalid year, enums and identity fields', () => {
  for (const year of [999, 10000, 2026.5, NaN, Infinity]) assert.throws(() => validateResource({ ...slides, year }));
  for (const semester of ['夏', '']) assert.throws(() => validateResource({ ...slides, semester } as never));
  assert.throws(() => validateResource({ ...slides, kind: '视频' } as never));
  assert.throws(() => validateResource({ ...slides, courseId: ' ' }));
});
test('download names preserve expected kind-specific fields and safe extension', () => {
  assert.equal(buildDownloadName('高等数学', '张老师', slides, '原始.pdf'), '高等数学_张老师_2026秋_课件_02_极限.pdf');
  assert.equal(buildDownloadName('高等数学', '张老师', { ...slides, kind: '真题' }, '原始.pdf'), '高等数学_2026秋_真题_极限.pdf');
  assert.equal(buildDownloadName('高等数学', '张老师', { ...slides, kind: '其他' }, '原始.zip'), '高等数学_2026秋_其他_极限.zip');
  assert.throws(() => buildDownloadName('高等数学', null, slides, '原始.pdf'));
  for (const original of ['', ' ', '../secret.pdf', 'a\\b.pdf', 'a\u0000.pdf']) {
    assert.throws(() => buildDownloadName('高等数学', '张老师', slides, original));
  }
  const safe = buildDownloadName('高等数学', '张老师', { ...slides, title: '../a:b' }, '原始.pdf');
  assert.equal(/[\\/:\u0000-\u001f]/.test(safe), false);
  assert.ok(safe.endsWith('.pdf'));
});
test('long Unicode names fit 180 UTF-8 bytes with extension and deterministic distinct suffix', () => {
  const input = { ...slides, title: '中文😀'.repeat(100) };
  const first = buildDownloadName('课程'.repeat(100), '教师', input, '原始.pdf');
  assert.ok(Buffer.byteLength(first) <= 180);
  assert.match(first, /_[a-f0-9]{12}\.pdf$/);
  assert.equal(first.includes('\ufffd'), false);
  assert.equal(first, buildDownloadName('课程'.repeat(100), '教师', input, '原始.pdf'));
  assert.notEqual(first, buildDownloadName('课程'.repeat(100), '教师', { ...input, title: input.title + '变' }, '原始.pdf'));
});
test('resources sort fixed groups, year descending, autumn before spring and numeric sequence', () => {
  const rows = [resource({ id: 'spring', semester: '春' }), resource({ id: 'ten', sequence: 10 }),
    resource({ id: 'two' }), resource({ id: 'old', year: 2025 }), resource({ id: 'exam', kind: '真题' })];
  assert.deepEqual(rows.sort(compareResources).map(r => r.id), ['two', 'ten', 'spring', 'old', 'exam']);
});
test('other materials sort by calendar before contribution time', () => {
  const rows = [
    resource({ id: 'old-year-new-upload', kind: '其他', year: 2025, semester: '秋', createdAt: '2026-10-04T00:00:00.000Z' }),
    resource({ id: 'new-year-old-upload', kind: '其他', year: 2026, semester: '春', createdAt: '2020-01-01T00:00:00.000Z' }),
    resource({ id: 'spring-new-upload', kind: '其他', year: 2026, semester: '春', createdAt: '2026-10-05T00:00:00.000Z' }),
    resource({ id: 'autumn-old-upload', kind: '其他', year: 2026, semester: '秋', createdAt: '2019-01-01T00:00:00.000Z' }),
  ];
  assert.deepEqual(rows.sort(compareResources).map(r => r.id), [
    'autumn-old-upload', 'spring-new-upload', 'new-year-old-upload', 'old-year-new-upload',
  ]);
});
test('other materials sort by contribution descending within a semester, then stable ID', () => {
  const rows = [
    resource({ id: 'b', kind: '其他', createdAt: '2026-10-03T00:00:00.000Z' }),
    resource({ id: 'new', kind: '其他', createdAt: '2026-10-04T00:00:00.000Z' }),
    resource({ id: 'a', kind: '其他', createdAt: '2026-10-03T00:00:00.000Z' }),
  ];
  assert.deepEqual(rows.sort(compareResources).map(r => r.id), ['new', 'a', 'b']);
});
test('duplicate key normalizes titles, excludes sequence and notes and has no delimiter collisions', () => {
  assert.equal(makeDuplicateKey({ ...slides, title: ' Ａ ' }), makeDuplicateKey({ ...slides, title: 'A', sequence: 99, note: '新版' }));
  assert.notEqual(makeDuplicateKey({ ...slides, courseId: 'a|b', teacherId: 'c' }), makeDuplicateKey({ ...slides, courseId: 'a', teacherId: 'b|c' }));
  assert.deepEqual(JSON.parse(makeDuplicateKey(slides)), ['c1', 't1', 2026, '秋', '课件', '极限']);
});
