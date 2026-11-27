import test from 'node:test';
import assert from 'node:assert/strict';
import { parseActivityJson } from './parser.js';

test('activity parser accepts fenced JSON and sanitizes optional fields', () => {
  const result = parseActivityJson(`\`\`\`json
  {"isActivity":true,"title":" 逸仙杯报名 ","seriesName":"逸仙杯","aliases":["YSB",1],"startsAt":"2026-11-01T00:00:00+08:00","endsAt":"invalid","editionYear":2026,"typicalMonth":null,"summary":"正文","awards":{"national":2,"provincial":-1},"links":[{"label":"官网","url":"https://example.com"},{"label":"无效","url":"javascript:alert(1)"}]}
  \`\`\``);
  assert.equal(result.title, '逸仙杯报名');
  assert.deepEqual(result.aliases, ['YSB']);
  assert.equal(result.startsAt, '2026-10-31T16:00:00.000Z');
  assert.equal(result.endsAt, null);
  assert.equal(result.typicalMonth, 11);
  assert.equal(result.awards.national, 2);
  assert.equal(result.awards.provincial, 0);
  assert.deepEqual(result.links, [{ label: '官网', url: 'https://example.com' }]);
});

test('activity parser rejects invalid responses and preserves non-activity classification', () => {
  assert.equal(parseActivityJson('{"isActivity":false}').isActivity, false);
  assert.throws(() => parseActivityJson('no json'), /JSON/);
  assert.throws(() => parseActivityJson('{"isActivity":true}'), /标题/);
});

test('activity parser splits independent notices and accepts legacy single-object responses', async () => {
  const { parseActivitiesJson } = await import('./parser.js');
  const items = parseActivitiesJson('{"activities":[{"title":"讲座","startsAt":"2026-11-08T10:00:00+08:00","endsAt":null},{"title":"竞赛报名","startsAt":"2026-11-01T00:00:00+08:00","endsAt":"2026-11-20T00:00:00+08:00"}]}');
  assert.equal(items.length, 2);
  assert.equal(items[0].title, '讲座');
  assert.equal(items[0].endsAt, null);
  assert.equal(items[1].title, '竞赛报名');
  assert.equal(parseActivitiesJson('{"isActivity":false}')[0].isActivity, false);
  assert.deepEqual(parseActivitiesJson('{"activities":[]}'), []);
});
