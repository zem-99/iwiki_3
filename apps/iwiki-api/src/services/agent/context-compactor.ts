import { assertManagedPageMutation } from '../course-resources/managed-page-policy.js';
import { nanoid } from 'nanoid';
import { db } from '../../db/init.js';
import { imageUrlsOfContent, textOfContent, type ChatMessage } from '../openai-chat.js';
import { getModelContextWindow } from '../platform-settings.js';
import { emitRagEvent } from '../rag-outbox.js';
import { personalSpaceId } from '../personal-space.js';
import { addPageEditor } from '../permission.js';

/**
 * Agent 上下文窗口管理与压缩。
 *
 * - 管理员在平台设置里为模型配置上下文窗口（tokens，全局默认 + 按模型覆盖）；
 * - 对话每轮开始前估算当前消息总 token，达到窗口的 **95%** 触发压缩：
 *   1. 把中段对话（保护 system、原始问题与最近几轮）整理成**人类可读的压缩摘要**；
 *   2. 摘要原文**沉淀到用户个人空间的《AI 对话沉淀（自动）》文档**并进 RAG 索引，
 *      文档与每段内容都标明来源是「压缩上下文」，后续 search_kb 可以召回；
 *   3. messages 中段替换为一条带摘要的 user 消息。
 * - token 估算不引第三方分词器：按字符数 × 0.75 估（中文为主场景偏保守，
 *   宁可早压缩也不让请求在模型端溢出）。
 */

/** 触发压缩的窗口占用阈值 */
export const COMPACT_THRESHOLD = 0.95;
/** 压缩时保护的最近消息条数（system 与原始问题之外） */
const KEEP_RECENT = 4;
/** 单条被压缩内容的摘要上限（字符） */
const FRAGMENT_MAX_CHARS = 300;
/** 沉淀文档标题（个人空间内唯一） */
export const AGENT_DIGEST_TITLE = 'AI 对话沉淀（自动 · 压缩上下文）';

/** 粗略 token 估算：中英混合按 1 token ≈ 1.33 字符（中文 1 字≈1 token、英文约 4 字符） */
export function estimateTokens(text: string): number {
  return Math.ceil((text?.length ?? 0) * 0.75);
}

/**
 * 图片按固定 token 成本估算（多模态模型的视觉 token 一般几百到一千多）。
 * 绝不能按 data URL 的字符数估算——一张 8MB 图 base64 上千万字符，
 * 会瞬间把「窗口占用」顶到 100% 并误触发压缩。
 */
export const IMAGE_TOKEN_COST = 1500;

export function estimateMessagesTokens(messages: ChatMessage[]): number {
  let chars = 0;
  let imageTokens = 0;
  for (const message of messages) {
    chars += textOfContent(message.content).length;
    imageTokens += imageUrlsOfContent(message.content).length * IMAGE_TOKEN_COST;
    for (const call of message.tool_calls ?? []) {
      chars += (call.function?.name?.length ?? 0) + (call.function?.arguments?.length ?? 0) + 32;
    }
  }
  return Math.ceil(chars * 0.75) + imageTokens;
}

/** 压缩时的消息片段整理：tool 结果 / assistant 正文 / 工具调用各自摘一段 */
function fragmentize(message: ChatMessage): string {
  // 多模态 content 必须先取文字段：直接对数组 slice 会把 [object Object] 写进沉淀文档
  const text = textOfContent(message.content);
  const imageUrls = imageUrlsOfContent(message.content);
  // 图片只留原图地址（短），压缩后模型仍可 read_image 回读
  const imageNote = imageUrls.length ? `【含 ${imageUrls.length} 张图片，原图：${imageUrls.slice(0, 5).join(' ')}】` : '';
  if (message.role === 'tool') {
    return `工具结果：${text.slice(0, FRAGMENT_MAX_CHARS)}${text.length > FRAGMENT_MAX_CHARS ? '…' : ''}${imageNote}`;
  }
  if (message.role === 'assistant') {
    const calls = (message.tool_calls ?? [])
      .map((call) => `${call.function?.name ?? '?'}(${(call.function?.arguments ?? '').slice(0, 80)})`)
      .join('；');
    const body = text.slice(0, FRAGMENT_MAX_CHARS);
    const parts = [
      calls ? `调用了工具：${calls}` : '',
      body ? `说明/结论：${body}${text.length > FRAGMENT_MAX_CHARS ? '…' : ''}` : '',
    ].filter(Boolean);
    return parts.join('；') || '（空轮次）';
  }
  return `用户：${text.slice(0, FRAGMENT_MAX_CHARS)}${imageNote}`;
}

/** 个人空间里的沉淀文档（没有则创建；返回 null 表示个人空间不可用） */
export function ensureAgentDigestPage(userId: string): { pageId: string } | null {
  let spaceId: string;
  try {
    spaceId = personalSpaceId(userId);
  } catch {
    return null;
  }
  const existing = db
    .prepare(
      `SELECT id FROM pages WHERE space_id = ? AND title = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`
    )
    .get(spaceId, AGENT_DIGEST_TITLE) as { id: string } | undefined;
  if (existing) return { pageId: existing.id };

  const now = new Date().toISOString();
  const pageId = nanoid();
  const intro = [
    '# AI 对话沉淀（自动 · 压缩上下文）',
    '',
    '> 本文档由 Agent 自动维护：当对话上下文接近模型窗口上限时，',
    '> 被压缩的对话原文会沉淀到这里，并进入知识库检索（RAG）。',
    '> 每段都标注了压缩时间，可在 AI 问答里通过 search_kb 召回。',
    '',
  ].join('\n');
  db.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, published, page_type, collab_mode)
     VALUES (?, ?, NULL, ?, ?, 'private', ?, 0, ?, 1, 'doc', 'normal')`
  ).run(pageId, spaceId, AGENT_DIGEST_TITLE, intro, userId, now.slice(0, 10));
  db.prepare('INSERT INTO page_allowed_users (page_id, user_id) VALUES (?, ?)').run(pageId, userId);
  addPageEditor(pageId, userId);
  emitRagEvent('page', pageId);
  return { pageId };
}

/** 追加一段压缩沉淀并重新索引 */
export function appendAgentDigest(userId: string, body: string): { pageId: string } | null {
  const created = ensureAgentDigestPage(userId);
  if (!created) return null;
  assertManagedPageMutation(created.pageId,'content');
  const now = new Date().toISOString();
  const row = db.prepare('SELECT content FROM pages WHERE id = ?').get(created.pageId) as
    | { content: string }
    | undefined;
  if (!row) return null;
  const next = `${row.content.trimEnd()}\n\n---\n\n## 已压缩的对话上下文 · ${now.slice(0, 16).replace('T', ' ')}\n\n> 来源：Agent 会话上下文接近窗口上限时的自动压缩。以下为被压缩对话的摘要，完整原文可在知识库检索中召回相关片段。\n\n${body}\n`;
  db.prepare('UPDATE pages SET content = ?, updated_at = ? WHERE id = ?').run(next, now.slice(0, 10), created.pageId);
  emitRagEvent('page', created.pageId);
  return { pageId: created.pageId };
}

export type CompactResult = {
  /** 是否发生了压缩 */
  compacted: boolean;
  /** 压缩前的估算 token */
  beforeTokens: number;
  /** 压缩后的估算 token */
  afterTokens: number;
  /** 被压缩的消息条数 */
  removedMessages: number;
  /** 模型窗口（tokens） */
  windowTokens: number;
};

/**
 * 检查并按需压缩 Agent 对话上下文（原地修改 messages）。
 * 触发条件：估算 token ≥ 窗口 × 95%。压缩后如仍超限则继续丢弃最老的中间消息。
 */
export function compactAgentContext(args: {
  userId: string;
  model: string;
  messages: ChatMessage[];
  persist?: boolean;
}): CompactResult {
  const { userId, model, messages, persist = true } = args;
  const windowTokens = getModelContextWindow(model);
  const threshold = Math.floor(windowTokens * COMPACT_THRESHOLD);
  const beforeTokens = estimateMessagesTokens(messages);

  const result: CompactResult = {
    compacted: false,
    beforeTokens,
    afterTokens: beforeTokens,
    removedMessages: 0,
    windowTokens,
  };
  if (beforeTokens < threshold) return result;

  // 保护段：system（0）、原始问题（1）与最近 KEEP_RECENT 条
  const keepTail = Math.min(KEEP_RECENT, Math.max(0, messages.length - 2));
  const headEnd = 2; // system + 原始问题
  const compactFrom = headEnd;
  const compactTo = messages.length - keepTail;
  if (compactTo <= compactFrom) return result; // 没有可压缩的中段

  const fragments: string[] = [];
  for (const message of messages.slice(compactFrom, compactTo)) {
    fragments.push(fragmentize(message));
  }
  const digestBody = fragments.join('\n\n').slice(0, 6000);

  // 只读领域 Agent 不写个人知识库，仅在当前上下文内压缩。
  const digested = persist ? appendAgentDigest(userId, digestBody) : null;

  const summary = [
    persist
      ? '（此前对话已被压缩。以下是压缩摘要；原文已沉淀到你的个人知识库文档《AI 对话沉淀（自动 · 压缩上下文）》，如需细节可调用 search_kb 检索召回。）'
      : '（此前对话已在当前任务内压缩，未写入知识库。）',
    '',
    digestBody,
  ].join('\n');

  messages.splice(
    compactFrom,
    compactTo - compactFrom,
    { role: 'user', content: summary }
  );
  result.removedMessages = compactTo - compactFrom - 1;
  result.compacted = true;
  result.afterTokens = estimateMessagesTokens(messages);

  // 极端情况：压缩后仍超限 → 继续丢最老的中间消息（保留 system / 原始问题 / 最近段）
  let guard = 0;
  while (estimateMessagesTokens(messages) >= threshold && messages.length > 2 + keepTail && guard < 20) {
    messages.splice(compactFrom, 1);
    result.removedMessages += 1;
    guard += 1;
  }
  result.afterTokens = estimateMessagesTokens(messages);
  void digested;
  return result;
}
