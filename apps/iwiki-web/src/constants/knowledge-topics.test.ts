import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeTopicHash } from './knowledge-topics';

test('research links preserve entity and discussion anchors', () => {
  assert.equal(normalizeTopicHash('research', '#/teacher/wu?comment=demo-wu-1'), '#/teacher/wu?comment=demo-wu-1');
  assert.equal(normalizeTopicHash('research', ''), '#/direction/blockchain');
});

test('topic links reject URLs and malformed or oversized messages', () => {
  for (const value of ['https://evil.example', '#/teacher/wu?url=javascript:alert(1)', '#<img src=x>', null, {}, '#'+ 'a'.repeat(501)]) {
    assert.equal(normalizeTopicHash('research', value), '#/direction/blockchain');
    assert.equal(normalizeTopicHash('postgraduate', value), '#top');
    assert.equal(normalizeTopicHash('career', value), '#top');
  }
  assert.equal(normalizeTopicHash('postgraduate', '#interview-experiences'), '#interview-experiences');
});
