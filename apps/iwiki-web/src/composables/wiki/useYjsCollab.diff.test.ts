import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { applyTextDiff } from './useYjsCollab.js';

function diffTo(prev: string, next: string): string {
  const doc = new Y.Doc();
  const text = doc.getText('content');
  text.insert(0, prev);
  applyTextDiff(text, prev, next);
  const result = text.toString();
  doc.destroy();
  return result;
}

test('applyTextDiff produces the target text', () => {
  const cases: [string, string][] = [
    ['', ''],
    ['', 'seed'],
    ['abc', 'abc'],
    ['abc', 'abcdef'],
    ['abcdef', 'abc'],
    ['hello world', 'hello brave world'],
    ['the quick brown fox', 'the quick red fox'],
    ['line1\nline2\n', 'line1\nline2\nline3\n'],
    ['段落一\n\n段落二', '段落一\n\n段落二\n\n段落三'],
    ['aaa', 'bbb'],
    ['x', ''],
  ];
  for (const [prev, next] of cases) {
    assert.equal(diffTo(prev, next), next, `prev=${JSON.stringify(prev)} next=${JSON.stringify(next)}`);
  }
});

test('applyTextDiff no-ops when values are equal', () => {
  const doc = new Y.Doc();
  const text = doc.getText('content');
  text.insert(0, 'same');
  let changes = 0;
  text.observe(() => {
    changes += 1;
  });
  applyTextDiff(text, 'same', 'same');
  assert.equal(changes, 0);
  assert.equal(text.toString(), 'same');
  doc.destroy();
});
