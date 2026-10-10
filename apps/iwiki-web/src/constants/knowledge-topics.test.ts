import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeTopicHash } from './knowledge-topics';

test('research links preserve entity and discussion anchors', () => {
  assert.equal(normalizeTopicHash('research', '#/teacher/wu?comment=demo-wu-1'), '#/teacher/wu?comment=demo-wu-1');
  assert.equal(normalizeTopicHash('research', ''), '#/directions');
});

test('topic links reject URLs and malformed or oversized messages', () => {
  for (const value of ['https://evil.example', '#/teacher/wu?url=javascript:alert(1)', '#<img src=x>', null, {}, '#'+ 'a'.repeat(501)]) {
    assert.equal(normalizeTopicHash('research', value), '#/directions');
    assert.equal(normalizeTopicHash('postgraduate', value), '#top');
    assert.equal(normalizeTopicHash('career', value), '#top');
  }
  assert.equal(normalizeTopicHash('postgraduate', '#interview-experiences'), '#interview-experiences');
});

test('research directory and reserved module routes survive share and reload, unknown routes reject',()=>{
  for(const hash of ['#/directions','#/teachers','#/meetings','#/groups','#/projects','#/competitions','#/teams','#/admin-settings']) assert.equal(normalizeTopicHash('research',hash),hash);
  for(const hash of ['#/unknown','#/materials','#/meetings?url=evil','#/groups/other']) assert.equal(normalizeTopicHash('research',hash),'#/directions');
});

 test('project and recruitment anchors survive the bounded portal hash bridge', () => {
   assert.equal(normalizeTopicHash('research', '#/projects?recruitment=rec-1'), '#/projects?recruitment=rec-1');
   assert.equal(normalizeTopicHash('research', '#/projects?project=p-1'), '#/projects?project=p-1');
   assert.equal(normalizeTopicHash('research', '#/projects?project=javascript:alert(1)'), '#/directions');
 });
