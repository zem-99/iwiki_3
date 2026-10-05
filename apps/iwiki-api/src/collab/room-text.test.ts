/**
 * 房间正文替换与建房对账（`npx tsx --test src/collab/room-text.test.ts`）。
 *
 * 覆盖线上事故（协同房间把陈旧正文写成新版本）的两处关键防线：
 * 1. 服务端替换正文必须**单事务、单 update、无中间空态**；
 * 2. 建房对账只能「信任快照」或「以版本链为准」，绝不空播种。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';

const { applyTextDiff, replaceDocText, ROOM_SERVER_ORIGIN } = await import('./room-text.js');
const { decideRoomSeed } = await import('./yjs-server.js');

/* ---------------- 正文替换 ---------------- */

test('applyTextDiff：前后缀不动，只改中间（与前端同算法）', () => {
  const doc = new Y.Doc();
  const text = doc.getText('content');
  text.insert(0, 'abcdef');
  applyTextDiff(text, 'abcdef', 'abXYef');
  assert.equal(text.toString(), 'abXYef');
  // 相同内容不产生更新
  let updates = 0;
  doc.on('update', () => updates++);
  applyTextDiff(text, 'abXYef', 'abXYef');
  assert.equal(updates, 0);
});

test('replaceDocText：单事务单 update，观察者看不到「中间空文档」', () => {
  const doc = new Y.Doc();
  doc.getText('content').insert(0, '旧正文：一整篇很长的文档内容');

  const seen: string[] = [];
  doc.on('update', (_update: Uint8Array, origin: unknown) => {
    assert.equal(origin, ROOM_SERVER_ORIGIN, '服务端替换必须带专用 origin');
    // 每个 update 之后的可见文本（模拟客户端在收到每个 update 后看到的内容）
    seen.push(doc.getText('content').toString());
  });

  const changed = replaceDocText(doc, '新正文：完全不同的内容');
  assert.equal(changed, true);
  assert.equal(doc.getText('content').toString(), '新正文：完全不同的内容');
  assert.equal(seen.length, 1, 'delete+insert 必须在同一个事务里（只发一次 update）');
  assert.ok(seen[0]!.includes('新正文'), '不能出现「先变空再填回」的中间态');
});

test('replaceDocText：规范化后一致时短路（不写、不广播）', () => {
  const doc = new Y.Doc();
  // 规范化口径是「CRLF / 代码围栏包裹 / BOM」这类等价差异，不是首尾空行
  doc.getText('content').insert(0, 'line1\r\nline2');
  let updates = 0;
  doc.on('update', () => updates++);
  const changed = replaceDocText(doc, 'line1\nline2');
  assert.equal(changed, false);
  assert.equal(updates, 0);
});

/* ---------------- 建房对账（事故防线） ---------------- */

test('decideRoomSeed：快照落后于版本链 → 以链为准（这是线上事故的直接防线）', () => {
  const decision = decideRoomSeed({
    storedBaseRevNo: 19,
    snapshotText: '旧正文',
    hasSnapshot: true,
    latestRevNo: 24,
    latestText: '新正文',
  });
  assert.equal(decision.action, 'replace-with-chain');
  assert.equal(decision.baseRevNo, 24);
});

test('decideRoomSeed：快照就是最新版本 / 正文一致 → 信任快照', () => {
  assert.equal(
    decideRoomSeed({ storedBaseRevNo: 24, snapshotText: 'x', hasSnapshot: true, latestRevNo: 24, latestText: 'y' }).action,
    'trust-snapshot'
  );
  // 旧行 base 为 null：靠正文比对兜底
  assert.equal(
    decideRoomSeed({ storedBaseRevNo: null, snapshotText: '同样正文', hasSnapshot: true, latestRevNo: 30, latestText: '同样正文' }).action,
    'trust-snapshot'
  );
  // base 落后但正文其实一致（只差规范化：```markdown 围栏包裹）→ 也是信任
  assert.equal(
    decideRoomSeed({ storedBaseRevNo: 3, snapshotText: '```markdown\nA\n```', hasSnapshot: true, latestRevNo: 9, latestText: 'A' }).action,
    'trust-snapshot'
  );
});

test('decideRoomSeed：没有快照 → 用链上正文播种；链读不出来 → 拒绝建房（绝不空播种）', () => {
  const seed = decideRoomSeed({ storedBaseRevNo: null, snapshotText: '', hasSnapshot: false, latestRevNo: 7, latestText: '链上正文' });
  assert.equal(seed.action, 'seed-from-chain');

  const refuse = decideRoomSeed({ storedBaseRevNo: null, snapshotText: '', hasSnapshot: false, latestRevNo: 7, latestText: null });
  assert.equal(refuse.action, 'refuse');
  assert.equal(refuse.baseRevNo, null);
});
