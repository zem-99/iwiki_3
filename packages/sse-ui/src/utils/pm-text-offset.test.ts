import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Schema, type Node as PMNode } from 'prosemirror-model';
import { posAtTextOffset } from './pm-text-offset.js';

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
    hardBreak: { group: 'inline', inline: true, selectable: false },
  },
});

/** 遍历文档里所有 pos：offset = textBetween(0,pos) 必须能被 posAtTextOffset 精确还原 */
function assertInverse(doc: PMNode, label: string) {
  const failures: string[] = [];
  for (let pos = 0; pos <= doc.content.size; pos += 1) {
    const offset = doc.textBetween(0, pos, '\n').length;
    const back = posAtTextOffset(doc, offset);
    const backOffset = doc.textBetween(0, back, '\n').length;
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
  assertInverse(doc, 'flat');
  // 空段落的纯文本偏移应落在该块内容起点（pos+1）
  const emptyPara = doc.child(1);
  assert.ok(emptyPara.isTextblock);
});

test('nested bullet list', () => {
  const doc = schema.node('doc', null, [
    schema.node('bulletList', null, [
      schema.node('listItem', null, [schema.node('paragraph', null, schema.text('x'))]),
      schema.node('listItem', null, [schema.node('paragraph', null, schema.text('yz'))]),
    ]),
    schema.node('paragraph', null, schema.text('tail')),
  ]);
  assertInverse(doc, 'nested-list');
});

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
  assertInverse(doc, 'mixed');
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
  assertInverse(doc, 'deep-nested');
});
