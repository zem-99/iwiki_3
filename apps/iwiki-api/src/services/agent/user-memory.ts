import { nanoid } from 'nanoid';
import { db } from '../../db/init.js';

/**
 * Agent 用户独有记忆的存储层。
 *
 * 设计目标：**用户尽量无感知**——
 * - 会话开始时，最近的一批记忆自动注入 system prompt（Agent「天生记得」用户）；
 * - 对话中模型捕捉到稳定偏好 / 长期事实时静默调 remember_user，不惊扰用户；
 * - 记忆按 user_id 天然隔离，任何工具都只能读写当前用户自己的记忆。
 */

export type UserMemoryRow = {
  id: string;
  user_id: string;
  content: string;
  kind: 'preference' | 'fact' | 'habit' | 'goal' | string;
  created_at: string;
  updated_at: string;
};

export const MEMORY_KINDS = ['preference', 'fact', 'habit', 'goal'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export const MEMORY_MAX_CHARS = 500;
/** 注入 system prompt 的记忆条数上限（防长对话把上下文挤爆） */
export const MEMORY_PROMPT_LIMIT = 30;
/** 单用户记忆总量上限（超过时最旧的会被新记忆挤出——由写入端淘汰） */
export const MEMORY_PER_USER_LIMIT = 200;

export function normalizeKind(value: unknown): MemoryKind {
  return (MEMORY_KINDS as readonly string[]).includes(String(value)) ? (value as MemoryKind) : 'preference';
}

/** 写入 / 更新一条记忆；同内容重复调用视为更新（刷新时间与类型）。返回动作类型与当前总数 */
export function rememberUserMemory(
  userId: string,
  content: string,
  kind: MemoryKind = 'preference'
): { action: 'created' | 'updated'; total: number } {
  const clean = content.trim().slice(0, MEMORY_MAX_CHARS);
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT id FROM agent_user_memories WHERE user_id = ? AND content = ?')
    .get(userId, clean) as { id: string } | undefined;

  let total: number;
  if (existing) {
    db.prepare('UPDATE agent_user_memories SET kind = ?, updated_at = ? WHERE id = ?').run(kind, now, existing.id);
    total = countUserMemories(userId);
    return { action: 'updated', total };
  }

  const insert = db.prepare(
    `INSERT INTO agent_user_memories (id, user_id, content, kind, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const write = db.transaction(() => {
    insert.run(nanoid(), userId, clean, kind, now, now);
    // 总量封顶：淘汰最旧的记录，防止记忆无限膨胀
    db.prepare(
      `DELETE FROM agent_user_memories WHERE user_id = ? AND id NOT IN (
         SELECT id FROM agent_user_memories WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?
       )`
    ).run(userId, userId, MEMORY_PER_USER_LIMIT);
  });
  write();
  total = countUserMemories(userId);
  return { action: 'created', total };
}

/** 检索记忆：有 query 走 LIKE 模糊匹配，无 query 返回最近的记录（都按更新时间倒序） */
export function recallUserMemories(userId: string, query?: string, limit = 20): UserMemoryRow[] {
  const capped = Math.max(1, Math.min(50, limit));
  if (query?.trim()) {
    const like = `%${query.trim().replace(/[%_\\]/g, '')}%`;
    return db
      .prepare(
        `SELECT * FROM agent_user_memories
         WHERE user_id = ? AND (content LIKE ? OR kind LIKE ?)
         ORDER BY updated_at DESC LIMIT ?`
      )
      .all(userId, like, like, capped) as UserMemoryRow[];
  }
  return db
    .prepare('SELECT * FROM agent_user_memories WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?')
    .all(userId, capped) as UserMemoryRow[];
}

export function countUserMemories(userId: string): number {
  return (db.prepare('SELECT COUNT(*) c FROM agent_user_memories WHERE user_id = ?').get(userId) as { c: number }).c;
}

/** 注入 system prompt 用：最近的一批记忆内容（仅内容文本） */
export function loadUserMemoriesForPrompt(userId: string, limit = MEMORY_PROMPT_LIMIT): string[] {
  return (
    db
      .prepare('SELECT content FROM agent_user_memories WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?')
      .all(userId, Math.max(1, Math.min(MEMORY_PER_USER_LIMIT, limit))) as { content: string }[]
  ).map((r) => r.content);
}
