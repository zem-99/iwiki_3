import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema, type Node as PMNode } from 'prosemirror-model';
import { docPosToTextOffset, posAtTextOffset } from './pm-text-offset.js';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*', attrs: { level: { default: 1 } } },
    bulletList: { group: 'block', content: 'listItem+' },
    orderedList: { group: 'block', content: 'listItem+', attrs: { start: { default: 1 } } },
    listItem: { content: 'paragraph (bulletList | orderedList)*' },
    blockquote: { group: 'block', content: 'block+' },
    text: { group: 'inline' },
  },
});

/**
 * 全 pos 扫描：pos → offset → back 必须稳定（back 的偏移与 offset 相同）。
 * 空块（空段落）各自占一个 '\n' 分隔；块边界 token 位置的落点允许吸附到相邻行，
 * 只要不跨过中间的可见内容（稳定性已保证偏移不坍缩）。
 */
function assertStableInverse(doc: PMNode, label: string) {
  const failures: string[] = [];
  for (let pos = 0; pos <= doc.content.size; pos += 1) {
    const offset = docPosToTextOffset(doc, pos);
    const back = posAtTextOffset(doc, offset);
    const backOffset = docPosToTextOffset(doc, back);
    if (backOffset !== offset) {
      failures.push(`pos=${pos} offset=${offset} back=${back} backOffset=${backOffset}`);
    }
  }
  assert.equal(failures.length, 0, `${label}: ${failures.slice(0, 5).join('; ')}`);
}

test('flat paragraphs incl. empty ones', () => {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, schema.text('ab')),
    schema.node('paragraph'),
    schema.node('paragraph', null, schema.text('cd')),
  ]);
  assertStableInverse(doc, 'flat');
  // 第三行「cd」行首：偏移必须还原到 cd 块内容起点，不能被中间的空行吸回第二行
  const cdStartOffset = docPosToTextOffset(doc, 7); // ab [0,4)、空段 [4,6)、cd 段内容起点 7
  assert.equal(posAtTextOffset(doc, cdStartOffset), 7);
});

test('two consecutive empty paragraphs do not collapse', () => {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, schema.text('甲')),
    schema.node('paragraph'),
    schema.node('paragraph'),
    schema.node('paragraph', null, schema.text('文')),
  ]);
  assertStableInverse(doc, 'two-empties');
  // textBetween 语义下「文」前行首的偏移会坍缩到第一个空行；本空间必须还原到「文」块内容起点
  const offset = docPosToTextOffset(doc, 8); // 甲 [0,3)、空 [3,5)、空 [5,7)、文 段内容起点 8
  assert.equal(posAtTextOffset(doc, offset), 8, '连续空行后的光标必须还原到「文」行首');
  // 两个空行各自有独立偏移，且都能还原回各自的空块
  const empty1 = docPosToTextOffset(doc, 4);
  const empty2 = docPosToTextOffset(doc, 6);
  assert.notEqual(empty1, empty2, '两个空行的偏移不得坍缩成同一个值');
  assert.equal(posAtTextOffset(doc, empty1), 4);
  assert.equal(posAtTextOffset(doc, empty2), 6);
});

test('nested bullet list', () => {
  const doc = schema.node('doc', null, [
    schema.node('bulletList', null, [
      schema.node('listItem', null, [schema.node('paragraph', null, schema.text('x'))]),
      schema.node('listItem', null, [schema.node('paragraph', null, schema.text('yz'))]),
    ]),
    schema.node('paragraph', null, schema.text('tail')),
  ]);
  assertStableInverse(doc, 'nested-list');
  // 第二个列表项「yz」行首不能被第一个列表项吸走
  const yzPos = textPosOf(doc, 'yz');
  const back = posAtTextOffset(doc, docPosToTextOffset(doc, yzPos));
  assert.ok(Math.abs(back - yzPos) <= 1, `yz 行首应还原到附近，实际 ${back} vs ${yzPos}`);
});

/** 找到文本 text 所在 text node 的起始 pos */
function textPosOf(doc: PMNode, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (node.isText && node.text === text && found < 0) found = pos;
    return true;
  });
  if (found < 0) throw new Error(`text not found: ${text}`);
  return found;
}

test('mixed heading / blockquote / ordered list', () => {
  const doc = schema.node('doc', null, [
    schema.node('heading', { level: 2 }, schema.text('标题')),
    schema.node('blockquote', null, [schema.node('paragraph', null, schema.text('quote'))]),
    schema.node('orderedList', null, [
      schema.node('listItem', null, [schema.node('paragraph', null, schema.text('one'))]),
      schema.node('listItem', null, [schema.node('paragraph')]),
    ]),
    schema.node('paragraph'),
  ]);
  assertStableInverse(doc, 'mixed');
});

test('deeply nested list with empty paragraphs', () => {
  const doc = schema.node('doc', null, [
    schema.node('bulletList', null, [
      schema.node('listItem', null, [
        schema.node('paragraph', null, schema.text('a')),
        schema.node('bulletList', null, [
          schema.node('listItem', null, [schema.node('paragraph', null, schema.text('b'))]),
          schema.node('listItem', null, [schema.node('paragraph')]),
        ]),
      ]),
    ]),
    schema.node('paragraph'),
    schema.node('paragraph'),
  ]);
  assertStableInverse(doc, 'deep-nested');
  // 空列表项内的空段落、以及文末两个空段落，偏移两两不同且都能还原回自身
  const offsets = [
    docPosToTextOffset(doc, textPosOf(doc, 'b') + 2),  // 空列表项段落内容起点（b 段之后隔 2 个 token）
    docPosToTextOffset(doc, doc.content.size - 3),     // 文末第一个空段落内容起点
    docPosToTextOffset(doc, doc.content.size - 1),     // 文末第二个空段落内容起点
  ];
  assert.equal(new Set(offsets).size, 3, `空段落偏移不得坍缩: ${offsets.join(',')}`);
  for (const o of offsets) {
    const back = posAtTextOffset(doc, o);
    assert.equal(docPosToTextOffset(doc, back), o, `偏移 ${o} 还原后漂移到 ${back}`);
  }
});
