import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { DEFAULT_ORG_ID } from '../../constants/organization.js';
import { pickConfiguredModelId } from '../code-wiki-llm.js';
import { robotMessageText } from '../dingtalk/robot-store.js';
import { extractActivity } from './parser.js';
import { initActivitySchema } from './schema.js';
import type { ParsedActivity } from './contracts.js';

interface ProcessorLogger {
  log(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface ActivityProcessorOptions {
  db: Database.Database;
  logger?: ProcessorLogger;
  extract?: (text: string, messageTime: Date) => Promise<ParsedActivity>;
  organizationId?: string;
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[\s\-—_·（）()【】\[\]“”"'，,。.!！?？]/g, '');
}

function mergeAliases(existing: string[], incoming: string[]): string[] {
  const values = new Map<string, string>();
  for (const alias of [...existing, ...incoming]) {
    const key = normalizeName(alias);
    if (key) values.set(key, alias);
  }
  return [...values.values()].slice(0, 30);
}

export function createActivityProcessor(options: ActivityProcessorOptions) {
  const { db } = options;
  const logger = options.logger ?? console;
  const extract = options.extract ?? extractActivity;
  const organizationId = options.organizationId ?? DEFAULT_ORG_ID;
  initActivitySchema(db);
  let queue = Promise.resolve();
  let stopped = false;

  async function process(messageId: string): Promise<void> {
    const message = db.prepare('SELECT message_id,text_content,payload_json,received_at FROM dingtalk_robot_messages WHERE message_id=?').get(messageId) as { message_id: string; text_content: string; payload_json: string; received_at: string } | undefined;
    if (!message) return;
    const current = db.prepare('SELECT status FROM activity_processing WHERE message_id=?').get(messageId) as { status: string } | undefined;
    if (current && current.status !== 'pending') return;
    const text = message.text_content.trim() || robotMessageText(JSON.parse(message.payload_json)).trim();
    if (!text) {
      db.prepare(`INSERT INTO activity_processing(message_id,status,error,updated_at) VALUES(?,'ignored','',?)
        ON CONFLICT(message_id) DO UPDATE SET status='ignored',error='',updated_at=excluded.updated_at`).run(messageId, new Date().toISOString());
      return;
    }
    if (!options.extract && !pickConfiguredModelId()) return;
    try {
      const parsed = await extract(text, new Date(message.received_at));
      const now = new Date().toISOString();
      if (!parsed.isActivity) {
        db.prepare(`INSERT INTO activity_processing(message_id,status,error,updated_at) VALUES(?,'ignored','',?)
          ON CONFLICT(message_id) DO UPDATE SET status='ignored',activity_id=NULL,error='',updated_at=excluded.updated_at`).run(messageId, now);
        logger.log(`[activities] 消息 ${messageId} 不是活动通知，已跳过`);
        return;
      }
      const activityId = db.transaction(() => {
        const manualId = createHash('sha256').update(messageId).digest('hex').slice(0, 32);
        const manual = db.prepare('SELECT edited_at FROM activities WHERE id=? AND source_message_id=?').get(manualId, messageId) as { edited_at: string | null } | undefined;
        if (manual?.edited_at) {
          db.prepare(`INSERT INTO activity_processing(message_id,status,activity_id,error,updated_at) VALUES(?,'ready',?,'',?)
            ON CONFLICT(message_id) DO UPDATE SET status='ready',activity_id=excluded.activity_id,error='',updated_at=excluded.updated_at`).run(messageId, manualId, now);
          return manualId;
        }
        const candidates = db.prepare('SELECT id,name,aliases_json FROM activity_series WHERE organization_id=?').all(organizationId) as Array<{ id: string; name: string; aliases_json: string }>;
        const seriesKey = normalizeName(parsed.seriesName);
        const aliasKeys = new Set(parsed.aliases.map(normalizeName));
        const existing = candidates.find((series) => normalizeName(series.name) === seriesKey || (JSON.parse(series.aliases_json) as string[]).some((alias) => normalizeName(alias) === seriesKey || aliasKeys.has(normalizeName(alias))));
        const seriesId = existing?.id ?? randomUUID();
        const aliases = mergeAliases(existing ? JSON.parse((candidates.find((item) => item.id === seriesId)!).aliases_json) as string[] : [], [parsed.seriesName, ...parsed.aliases]);
        if (existing) {
          db.prepare('UPDATE activity_series SET name=?,aliases_json=?,typical_month=COALESCE(?,typical_month),updated_at=? WHERE id=?')
            .run(existing.name, JSON.stringify(aliases), parsed.typicalMonth, now, seriesId);
        } else {
          db.prepare('INSERT INTO activity_series(id,organization_id,name,aliases_json,typical_month,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
            .run(seriesId, organizationId, parsed.seriesName, JSON.stringify(aliases), parsed.typicalMonth, now, now);
        }
        const id = createHash('sha256').update(messageId).digest('hex').slice(0, 32);
        db.prepare(`INSERT INTO activities(id,organization_id,series_id,title,aliases_json,summary,source_message_id,starts_at,ends_at,edition_year,awards_json,links_json,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(source_message_id) DO UPDATE SET series_id=excluded.series_id,title=excluded.title,aliases_json=excluded.aliases_json,summary=excluded.summary,starts_at=excluded.starts_at,ends_at=excluded.ends_at,edition_year=excluded.edition_year,awards_json=excluded.awards_json,links_json=excluded.links_json,updated_at=excluded.updated_at`)
          .run(id, organizationId, seriesId, parsed.title, JSON.stringify(parsed.aliases), parsed.summary || text, messageId, parsed.startsAt, parsed.endsAt, parsed.editionYear, JSON.stringify(parsed.awards), JSON.stringify(parsed.links), now, now);
        db.prepare(`INSERT INTO activity_processing(message_id,status,activity_id,error,updated_at) VALUES(?,'ready',?,'',?)
          ON CONFLICT(message_id) DO UPDATE SET status='ready',activity_id=excluded.activity_id,error='',updated_at=excluded.updated_at`).run(messageId, id, now);
        return id;
      })();
      logger.log(`[activities] 消息 ${messageId} 已解析为活动 ${activityId}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      db.prepare(`INSERT INTO activity_processing(message_id,status,error,updated_at) VALUES(?,'failed',?,?)
        ON CONFLICT(message_id) DO UPDATE SET status='failed',error=excluded.error,updated_at=excluded.updated_at`).run(messageId, message.slice(0, 1000), new Date().toISOString());
      logger.warn(`[activities] 消息 ${messageId} 解析失败：${message}`);
    }
  }

  function enqueue(messageId: string): void {
    if (stopped) return;
    db.prepare(`INSERT INTO activity_processing(message_id,status,error,updated_at) VALUES(?,'pending','',?)
      ON CONFLICT(message_id) DO NOTHING`).run(messageId, new Date().toISOString());
    queue = queue.then(() => process(messageId)).catch((error) => logger.error('[activities] 处理队列异常:', error));
  }

  function processPending(): void {
    const rows = db.prepare(`SELECT m.message_id FROM dingtalk_robot_messages m
      LEFT JOIN activity_processing p ON p.message_id=m.message_id
      WHERE p.message_id IS NULL OR p.status='pending' ORDER BY m.received_at`).all() as Array<{ message_id: string }>;
    for (const row of rows) enqueue(row.message_id);
  }

  function retry(messageId: string): boolean {
    if (!db.prepare('SELECT 1 FROM dingtalk_robot_messages WHERE message_id=?').get(messageId)) return false;
    db.prepare(`INSERT INTO activity_processing(message_id,status,error,updated_at) VALUES(?,'pending','',?)
      ON CONFLICT(message_id) DO UPDATE SET status='pending',error='',updated_at=excluded.updated_at`).run(messageId, new Date().toISOString());
    enqueue(messageId);
    return true;
  }

  return {
    enqueue,
    processPending,
    retry,
    stop: () => { stopped = true; },
    settled: () => queue,
  };
}

export type ActivityProcessor = ReturnType<typeof createActivityProcessor>;
