import { db } from '../db/init.js';
import {
  buildCommentMentionMail,
  isMailConfigured,
  sendMail,
  type CommentMentionMailItem,
} from './mailer.js';
import { canViewPage, getGrantedPageIds, getSpaceRow, mapSpace } from './permission.js';
import { publicWebUrl } from './public-url.js';
import type { Page } from '../types.js';

/**
 * 提及语法：`@[显示名](user:<userId>)`，由前端「@ 选择器」插入。
 * 携带稳定的 userId，因此用户改昵称后仍能正确解析；显示名仅用于渲染。
 */
const MENTION_RE = /@\[([^\]\n]{1,64})\]\(user:([A-Za-z0-9_-]{1,64})\)/g;

/** 单条评论最多通知的人数上限：防止有人粘贴大量提及刷信 */
const MAX_MENTIONS_PER_COMMENT = 20;

/** 邮件正文里评论摘要的最大长度 */
const EXCERPT_LENGTH = 240;

function intFromEnv(raw: string | undefined, fallback: number, min: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const value = Math.floor(n);
  return value >= min ? value : fallback;
}

/**
 * 合并窗口：同一收件人在同一篇文档内被多次 @ 只发一封邮件。
 * 设为 0 可关闭合并、恢复逐条即时发送。
 */
const COALESCE_MS = intFromEnv(process.env.COMMENT_MENTION_COALESCE_MS, 60_000, 0);
/** 单封合并邮件里最多列出几条提及 */
const MAX_ITEMS_PER_MAIL = intFromEnv(process.env.COMMENT_MENTION_MAIL_ITEMS, 5, 1);
/** 单个收件人窗口内最多暂存多少条明细（超出只累加计数，避免占内存） */
const MAX_ITEMS_TRACKED = intFromEnv(process.env.COMMENT_MENTION_TRACK_ITEMS, 50, 1);
/** 待合并收件人上限，超出后退化为立即发送 */
const MAX_PENDING_KEYS = intFromEnv(process.env.COMMENT_MENTION_PENDING, 2000, 1);

export interface CommentMention {
  userId: string;
  label: string;
}

/** 解析评论里的提及，按出现顺序去重（同一人 @ 多次只通知一次） */
export function parseCommentMentions(content: string): CommentMention[] {
  const seen = new Set<string>();
  const result: CommentMention[] = [];
  for (const match of content.matchAll(MENTION_RE)) {
    const userId = match[2]?.trim();
    if (!userId || seen.has(userId)) continue;
    seen.add(userId);
    result.push({ userId, label: match[1]?.trim() ?? '' });
  }
  return result;
}

/** 编辑评论时只取「新增」的提及，避免改个字就重复发信 */
export function diffAddedMentions(prevContent: string, nextContent: string): CommentMention[] {
  const before = new Set(parseCommentMentions(prevContent).map((item) => item.userId));
  return parseCommentMentions(nextContent).filter((item) => !before.has(item.userId));
}

/** 评论专用链接：落到文档页并带上 comment 参数，前端据此滚动并高亮该条评论 */
export function commentPermalink(spaceId: string, pageId: string, commentId: string): string {
  const params = new URLSearchParams({ comment: commentId });
  return publicWebUrl(
    `/space/${encodeURIComponent(spaceId)}/page/${encodeURIComponent(pageId)}?${params.toString()}`
  );
}

/** 评论正文 → 邮件里的纯文本摘要：还原提及显示名、去掉 Markdown 记号 */
export function commentExcerpt(content: string, limit = EXCERPT_LENGTH): string {
  const plain = content
    .replace(MENTION_RE, (_all, label: string) => `@${label}`)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > limit ? `${plain.slice(0, limit)}…` : plain;
}

interface MentionUserRow {
  id: string;
  name: string;
  email: string | null;
}

function loadUsers(userIds: string[]): MentionUserRow[] {
  const rows: MentionUserRow[] = [];
  // 提及人数已在上游限流，这里再分批一次，避免 SQL 变量占位符过多
  const CHUNK = 200;
  for (let i = 0; i < userIds.length; i += CHUNK) {
    const slice = userIds.slice(i, i + CHUNK);
    rows.push(
      ...(db
        .prepare(
          `SELECT id, name, email FROM users WHERE id IN (${slice.map(() => '?').join(',')})`
        )
        .all(...slice) as MentionUserRow[])
    );
  }
  return rows;
}

/**
 * 解析出真正要发信的收件人：
 * - 必须有邮箱；
 * - 排除评论作者本人（自己 @ 自己不发信）；
 * - 必须有权查看该文档 —— 评论只在「已发布 + 公开」文档可用，但公开页面若位于
 *   不可见的空间（如他人个人空间）内，被提及者其实看不到，此时不发信以免泄露标题与正文。
 */
function resolveRecipients(
  mentions: CommentMention[],
  page: Page,
  authorId: string
): { userId: string; name: string; email: string }[] {
  const ids = [
    ...new Set(
      mentions
        .slice(0, MAX_MENTIONS_PER_COMMENT)
        .map((item) => item.userId)
        .filter((id) => id && id !== authorId)
    ),
  ];
  if (!ids.length) return [];

  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) return [];
  const space = mapSpace(spaceRow);

  return loadUsers(ids)
    .map((row) => ({ userId: row.id, name: row.name, email: (row.email ?? '').trim() }))
    .filter((row) => row.email)
    .filter((row) => canViewPage(page, space, row.userId, getGrantedPageIds(row.userId)));
}

export interface CommentMentionNotifyInput {
  page: Page;
  commentId: string;
  /** 评论正文：用于生成邮件里的摘要 */
  content: string;
  authorId: string;
  authorName: string;
  /** 该评论是否为回复（只影响邮件措辞） */
  isReply?: boolean;
  /** 指定要通知的提及（编辑评论时只传新增的那些）；不传则按 content 解析 */
  mentions?: CommentMention[];
}

/**
 * 待合并的提及：key = 收件人 + 文档。
 * 同一个人在同一篇文档里被连番 @ 时只发一封，避免几百人涌入时把某个人的邮箱刷爆。
 */
interface PendingMention {
  recipientName: string;
  recipientEmail: string;
  pageTitle: string;
  items: CommentMentionMailItem[];
  total: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const pendingMentions = new Map<string, PendingMention>();

/** 合并邮件发送；失败只记日志，不影响评论与其它收件人 */
async function deliverMentionMail(entry: {
  recipientName: string;
  recipientEmail: string;
  pageTitle: string;
  items: CommentMentionMailItem[];
  total: number;
}): Promise<boolean> {
  try {
    const { subject, html } = buildCommentMentionMail({
      recipientName: entry.recipientName,
      pageTitle: entry.pageTitle,
      items: entry.items,
      totalCount: entry.total,
    });
    await sendMail(entry.recipientEmail, subject, html);
    return true;
  } catch (e) {
    console.error(
      `[mail] 评论提及邮件发送失败（to=${entry.recipientEmail}）:`,
      e instanceof Error ? e.message : e
    );
    return false;
  }
}

async function flushMention(key: string): Promise<boolean> {
  const entry = pendingMentions.get(key);
  if (!entry) return false;
  if (entry.timer) clearTimeout(entry.timer);
  pendingMentions.delete(key);
  return deliverMentionMail({
    recipientName: entry.recipientName,
    recipientEmail: entry.recipientEmail,
    pageTitle: entry.pageTitle,
    items: entry.items.slice(0, MAX_ITEMS_PER_MAIL),
    total: entry.total,
  });
}

interface ScheduleMentionInput {
  key: string;
  recipientName: string;
  recipientEmail: string;
  pageTitle: string;
  item: CommentMentionMailItem;
}

function scheduleMention(input: ScheduleMentionInput) {
  const existing = pendingMentions.get(input.key);
  if (existing) {
    existing.total += 1;
    if (existing.items.length < MAX_ITEMS_TRACKED) existing.items.push(input.item);
    return;
  }
  // 待合并项过多时退化为立即发送：宁可多几封，也不要让内存持续增长
  if (pendingMentions.size >= MAX_PENDING_KEYS || COALESCE_MS <= 0) {
    void deliverMentionMail({
      recipientName: input.recipientName,
      recipientEmail: input.recipientEmail,
      pageTitle: input.pageTitle,
      items: [input.item],
      total: 1,
    });
    return;
  }
  const entry: PendingMention = {
    recipientName: input.recipientName,
    recipientEmail: input.recipientEmail,
    pageTitle: input.pageTitle,
    items: [input.item],
    total: 1,
    timer: null,
  };
  entry.timer = setTimeout(() => void flushMention(input.key), COALESCE_MS);
  pendingMentions.set(input.key, entry);
}

/** 待合并状态（供健康检查/排障观察） */
export function getMentionMailQueueStatus() {
  let pendingItems = 0;
  for (const entry of pendingMentions.values()) pendingItems += entry.total;
  return {
    pendingRecipients: pendingMentions.size,
    pendingItems,
    windowMs: COALESCE_MS,
  };
}

/** 立即把所有待合并的提及发出去（进程退出前或测试用） */
export async function flushPendingMentionMails(): Promise<number> {
  const keys = [...pendingMentions.keys()];
  const results = await Promise.all(keys.map((key) => flushMention(key)));
  return results.filter(Boolean).length;
}

/**
 * 给被 @ 的人发通知邮件。
 * 同一收件人在同一文档内的多条提及会在窗口内合并成一封，因此返回的是
 * 「已安排通知的收件人数」而非即时发信数；实际发送失败只记日志。
 */
export async function notifyCommentMentions(
  input: CommentMentionNotifyInput
): Promise<number> {
  if (!isMailConfigured()) return 0;
  const mentions = input.mentions ?? parseCommentMentions(input.content);
  const recipients = resolveRecipients(mentions, input.page, input.authorId);
  if (!recipients.length) return 0;

  const commentUrl = commentPermalink(input.page.spaceId, input.page.id, input.commentId);
  const excerpt = commentExcerpt(input.content);
  const item: CommentMentionMailItem = {
    authorName: input.authorName,
    excerpt,
    commentUrl,
    isReply: input.isReply,
  };

  for (const recipient of recipients) {
    scheduleMention({
      key: `${recipient.userId}::${input.page.id}`,
      recipientName: recipient.name,
      recipientEmail: recipient.email,
      pageTitle: input.page.title,
      item,
    });
  }
  return recipients.length;
}

/** 供路由使用：发信失败不影响评论本身，异常只记日志 */
export function notifyCommentMentionsInBackground(input: CommentMentionNotifyInput) {
  void notifyCommentMentions(input).catch((e) => {
    console.error('[mail] 评论提及通知异常:', e instanceof Error ? e.message : e);
  });
}
