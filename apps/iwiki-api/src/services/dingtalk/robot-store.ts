import type Database from 'better-sqlite3';
import type { DWClientDownStream } from 'dingtalk-stream';

export interface RobotMessagePayload {
  msgId?: unknown;
  conversationId?: unknown;
  senderStaffId?: unknown;
  senderId?: unknown;
  senderNick?: unknown;
  msgtype?: unknown;
  text?: string | { content?: unknown };
  content?: unknown;
}

export function robotMessageText(payload: RobotMessagePayload): string {
  const direct = typeof payload.text === 'string' ? payload.text : stringValue(payload.text?.content);
  if (direct.trim()) return direct;
  if (!payload.content || typeof payload.content !== 'object') return '';
  const content = payload.content as { richText?: unknown; text?: unknown; content?: unknown };
  if (Array.isArray(content.richText)) {
    return content.richText.map((part) => {
      if (typeof part === 'string') return part;
      if (!part || typeof part !== 'object') return '';
      const item = part as { text?: unknown; url?: unknown };
      const text = stringValue(item.text);
      const url = stringValue(item.url);
      return url && !text.includes(url) ? `${text} ${url}` : text;
    }).join('');
  }
  return stringValue(content.text) || stringValue(content.content);
}

export interface SavedRobotMessage {
  inserted: boolean;
  messageId: string;
  messageType: string;
  senderId: string;
  conversationId: string;
  text: string;
  payload: RobotMessagePayload;
}

export function initDingTalkRobotSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dingtalk_robot_messages (
      message_id TEXT PRIMARY KEY,
      stream_message_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL DEFAULT '',
      sender_id TEXT NOT NULL DEFAULT '',
      sender_nick TEXT NOT NULL DEFAULT '',
      message_type TEXT NOT NULL DEFAULT '',
      text_content TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL,
      headers_json TEXT NOT NULL,
      received_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_dingtalk_robot_messages_received
      ON dingtalk_robot_messages(received_at DESC);
    CREATE INDEX IF NOT EXISTS idx_dingtalk_robot_messages_conversation
      ON dingtalk_robot_messages(conversation_id, received_at DESC);
  `);
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function saveDingTalkRobotMessage(
  db: Database.Database,
  downstream: DWClientDownStream,
  receivedAt = new Date(),
): SavedRobotMessage {
  const payload = JSON.parse(downstream.data) as RobotMessagePayload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('机器人消息不是有效的 JSON 对象');
  }
  const streamMessageId = downstream.headers.messageId;
  const messageId = stringValue(payload.msgId) || streamMessageId;
  if (!messageId) throw new Error('机器人消息缺少消息 ID');

  const messageType = stringValue(payload.msgtype);
  const senderId = stringValue(payload.senderStaffId) || stringValue(payload.senderId);
  const conversationId = stringValue(payload.conversationId);
  const text = robotMessageText(payload);
  const result = db.prepare(`
    INSERT INTO dingtalk_robot_messages (
      message_id, stream_message_id, conversation_id, sender_id, sender_nick,
      message_type, text_content, payload_json, headers_json, received_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(message_id) DO NOTHING
  `).run(
    messageId,
    streamMessageId,
    conversationId,
    senderId,
    stringValue(payload.senderNick),
    messageType,
    text,
    downstream.data,
    JSON.stringify(downstream.headers),
    receivedAt.toISOString(),
  );

  return {
    inserted: result.changes === 1,
    messageId,
    messageType,
    senderId,
    conversationId,
    text,
    payload,
  };
}
