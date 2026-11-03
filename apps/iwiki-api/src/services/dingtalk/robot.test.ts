import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import type { DWClientDownStream } from 'dingtalk-stream';
import { initDingTalkRobotSchema, robotMessageText, saveDingTalkRobotMessage } from './robot-store.js';
import { startDingTalkRobot } from './robot.js';

function downstream(data: string): DWClientDownStream {
  return {
    specVersion: '1.0',
    type: 'CALLBACK',
    headers: {
      appId: 'app', connectionId: 'connection', contentType: 'application/json',
      messageId: 'stream-1', time: '1', topic: '/v1.0/im/bot/messages/get',
    },
    data,
  };
}

const payload = JSON.stringify({
  msgId: 'message-1', conversationId: 'conversation-1', senderStaffId: 'staff-1',
  senderNick: '测试用户', msgtype: 'text', text: { content: '你好，iWiki' },
});

test('robot messages retain the raw payload and are deduplicated', () => {
  const db = new Database(':memory:');
  try {
    initDingTalkRobotSchema(db);
    const first = saveDingTalkRobotMessage(db, downstream(payload), new Date('2026-11-03T08:00:00.000Z'));
    const duplicate = saveDingTalkRobotMessage(db, downstream(payload));
    assert.equal(first.inserted, true);
    assert.equal(duplicate.inserted, false);
    const row = db.prepare('SELECT * FROM dingtalk_robot_messages').get() as Record<string, unknown>;
    assert.equal(row.message_id, 'message-1');
    assert.equal(row.sender_id, 'staff-1');
    assert.equal(row.text_content, '你好，iWiki');
    assert.equal(row.payload_json, payload);
    assert.equal(row.received_at, '2026-11-03T08:00:00.000Z');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM dingtalk_robot_messages').pluck().get(), 1);
  } finally {
    db.close();
  }
});

test('richText robot messages retain readable text and links', () => {
  const text = robotMessageText({
    msgtype: 'richText',
    content: { richText: [{ text: '助学金通知\n' }, { text: '查看详情', url: 'https://example.com/notice' }] },
  });
  assert.equal(text, '助学金通知\n查看详情 https://example.com/notice');
});

test('stream listener saves and acknowledges messages without sending replies', async () => {
  const db = new Database(':memory:');
  let listener: ((message: DWClientDownStream) => void | Promise<void>) | undefined;
  const acknowledgements: unknown[] = [];
  const logs: unknown[][] = [];
  let connected = 0;
  let disconnected = 0;
  const client = {
    registerCallbackListener(_topic: string, callback: (message: DWClientDownStream) => void | Promise<void>) { listener = callback; },
    socketCallBackResponse(_messageId: string, result: unknown) { acknowledgements.push(result); },
    async connect() { connected += 1; },
    disconnect() { disconnected += 1; },
  };
  try {
    const robot = startDingTalkRobot({
      db, clientId: 'test-id', clientSecret: 'test-secret', debug: true,
      clientFactory: () => client,
      logger: { log: (...args) => logs.push(args), warn: () => undefined, error: () => undefined },
    });
    assert.equal(connected, 1);
    assert.ok(listener);
    await listener(downstream(payload));
    assert.deepEqual(acknowledgements, [{ success: true }]);
    assert.equal(db.prepare('SELECT COUNT(*) FROM dingtalk_robot_messages').pluck().get(), 1);
    assert.equal(logs.some((args) => args.some((arg) => typeof arg === 'string' && arg.includes('你好，iWiki'))), true);
    robot?.stop();
    assert.equal(disconnected, 1);
  } finally {
    db.close();
  }
});
