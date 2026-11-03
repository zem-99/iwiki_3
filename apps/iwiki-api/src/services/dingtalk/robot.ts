import type Database from 'better-sqlite3';
import { DWClient, TOPIC_ROBOT, type DWClientDownStream } from 'dingtalk-stream';
import { initDingTalkRobotSchema, saveDingTalkRobotMessage } from './robot-store.js';
import { getDingTalkCredentials } from './settings.js';

interface DingTalkStreamClient {
  registerCallbackListener(topic: string, callback: (message: DWClientDownStream) => void | Promise<void>): unknown;
  socketCallBackResponse(messageId: string, result: unknown): void;
  connect(): Promise<void>;
  disconnect(): void;
}

interface RobotLogger {
  log(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface DingTalkRobotOptions {
  db: Database.Database;
  clientId?: string;
  clientSecret?: string;
  debug?: boolean;
  logger?: RobotLogger;
  onMessage?: (messageId: string) => void;
  clientFactory?: (config: { clientId: string; clientSecret: string; debug: boolean }) => DingTalkStreamClient;
}

function enabled(value: string | undefined): boolean {
  return /^(1|true|yes|on)$/i.test(value?.trim() ?? '');
}

export function startDingTalkRobot(options: DingTalkRobotOptions): { stop: () => void } | undefined {
  const logger = options.logger ?? console;
  const credentials = options.clientId && options.clientSecret ? null : getDingTalkCredentials();
  const clientId = (options.clientId ?? credentials?.clientId ?? '').trim();
  const clientSecret = (options.clientSecret ?? credentials?.clientSecret ?? '').trim();
  initDingTalkRobotSchema(options.db);
  if (!clientId && !clientSecret) return;
  if (!clientId || !clientSecret) {
    logger.warn('[dingtalk] 需要在「平台管理 → 钉钉机器人」同时配置 Client ID 和 Client Secret，机器人接收未启用');
    return;
  }

  const debug = options.debug ?? enabled(process.env.DINGTALK_DEBUG);
  const client = (options.clientFactory ?? ((config) => new DWClient({
    ...config,
    debug: false,
    keepAlive: true,
  })))({ clientId, clientSecret, debug });

  client.registerCallbackListener(TOPIC_ROBOT, async (downstream) => {
    try {
      const saved = saveDingTalkRobotMessage(options.db, downstream);
      client.socketCallBackResponse(downstream.headers.messageId, { success: true });
      if (saved.inserted) options.onMessage?.(saved.messageId);
      if (debug) {
        logger.log('[dingtalk] 收到机器人消息:', JSON.stringify({
          headers: downstream.headers,
          payload: saved.payload,
          duplicate: !saved.inserted,
        }, null, 2));
      } else {
        logger.log(`[dingtalk] ${saved.inserted ? '已保存' : '忽略重复'}机器人消息 ${saved.messageId} (${saved.messageType || 'unknown'})`);
      }
    } catch (error) {
      logger.error('[dingtalk] 机器人消息保存失败，等待钉钉重试:', error instanceof Error ? error.message : error);
    }
  });
  void client.connect().catch((error) => {
    logger.error('[dingtalk] Stream 连接失败:', error instanceof Error ? error.message : error);
  });
  logger.log(`[dingtalk] 机器人 Stream 接收已启动${debug ? '（调试日志已开启）' : ''}`);
  return { stop: () => client.disconnect() };
}
