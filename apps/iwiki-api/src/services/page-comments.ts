import { notifyCourseComment } from './course-resources/activity.js';
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { getUserNameMap, sanitizeUserName } from './permission.js';
import type { PageAnnotation, PageComment, Page } from '../types.js';

interface CommentRow {
  id: string;
  page_id: string;
  user_id: string;
  parent_id: string | null;
  content: string;
  comment_type: 'comment' | 'question';
  created_at: string;
  updated_at: string;
}

/** 列表查询带出作者名与头像，避免逐条查 users 造成 N+1 */
interface CommentListRow extends CommentRow {
  user_name: string | null;
  avatar_url: string | null;
}

interface AnnotationRow {
  id: string;
  page_id: string;
  comment_id: string | null;
  user_id: string;
  quote: string;
  prefix: string;
  suffix: string;
  start_offset: number;
  end_offset: number;
  body: string;
  anchor_json: string;
  created_at: string;
  updated_at: string;
}

/**
 * 文档是否允许评论。
 * 讨论区仍只对「已发布 + 公开」的正式文档开放；但作者/编辑者对自己的文档
 * 应当能在阅读页写行内评论，否则未发布的私密文档永远无法使用批注/评论。
 */
export function commentsEnabledForPage(page: Page, viewer?: { id: string; canEdit?: boolean }): boolean {
  if (page.published !== false && page.visibility === 'public') return true;
  if (!viewer) return false;
  if (viewer.id === page.editorId) return true;
  return Boolean(viewer.canEdit);
}

/** 默认与可调范围：作者可在评论区调整自己文档的上限 */
export const DEFAULT_MAX_COMMENTS = 500;
export const DEFAULT_MAX_ANNOTATIONS = 1000;
export const MIN_MAX_COMMENTS = 50;
export const MAX_MAX_COMMENTS = 5000;
export const MIN_MAX_ANNOTATIONS = 100;
export const MAX_MAX_ANNOTATIONS = 10000;

export interface PageCommentLimits {
  maxComments: number;
  maxAnnotations: number;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.floor(value)));

export function getPageCommentLimits(pageId: string): PageCommentLimits {
  const row = db
    .prepare('SELECT max_comments, max_annotations FROM page_comment_settings WHERE page_id = ?')
    .get(pageId) as { max_comments: number | null; max_annotations: number | null } | undefined;
  return {
    maxComments: row?.max_comments ?? DEFAULT_MAX_COMMENTS,
    maxAnnotations: row?.max_annotations ?? DEFAULT_MAX_ANNOTATIONS,
  };
}

export function setPageCommentLimits(
  pageId: string,
  input: { maxComments?: unknown; maxAnnotations?: unknown },
  userId: string
): PageCommentLimits {
  const current = getPageCommentLimits(pageId);
  const maxComments = clamp(
    Number.isFinite(Number(input.maxComments)) ? Number(input.maxComments) : current.maxComments,
    MIN_MAX_COMMENTS,
    MAX_MAX_COMMENTS
  );
  const maxAnnotations = clamp(
    Number.isFinite(Number(input.maxAnnotations))
      ? Number(input.maxAnnotations)
      : current.maxAnnotations,
    MIN_MAX_ANNOTATIONS,
    MAX_MAX_ANNOTATIONS
  );
  db.prepare(
    `INSERT INTO page_comment_settings (page_id, max_comments, max_annotations, updated_at, updated_by)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(page_id) DO UPDATE SET
       max_comments = excluded.max_comments,
       max_annotations = excluded.max_annotations,
       updated_at = excluded.updated_at,
       updated_by = excluded.updated_by`
  ).run(pageId, maxComments, maxAnnotations, new Date().toISOString(), userId);
  return { maxComments, maxAnnotations };
}

export function countComments(pageId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM page_comments WHERE page_id = ?')
    .get(pageId) as { c: number };
  return Number(row?.c ?? 0);
}

export function countAnnotations(pageId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM page_annotations WHERE page_id = ?')
    .get(pageId) as { c: number };
  return Number(row?.c ?? 0);
}

function mapComment(
  row: CommentRow & { user_name?: string | null; avatar_url?: string | null },
  userNames: Map<string, string>
): PageComment {
  const userName = row.id.startsWith('qimp-') ? 'Ch1pmunk' : sanitizeUserName(row.user_name ?? userNames.get(row.user_id));
  const commentType = !row.parent_id && row.comment_type === 'question' ? 'question' : 'comment';
  return {
    id: row.id,
    pageId: row.page_id,
    userId: row.user_id,
    userName,
    // An imported question's public alias must not carry its owner's personal photo.
    avatarUrl: commentType === 'question' && userName === 'Ch1pmunk' ? undefined : row.avatar_url?.trim() || undefined,
    parentId: row.parent_id ?? null,
    content: row.content,
    commentType,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * 批注可见性：发布者（文档创建者）的批注全员可见，其他阅读者的批注仅本人可见。
 * 因此查询条件恒为 `user_id = 我 OR user_id = 发布者`。
 */
function mapAnnotation(
  row: AnnotationRow,
  userNames: Map<string, string>,
  publisherId: string,
  viewerId: string
): PageAnnotation {
  return {
    id: row.id,
    pageId: row.page_id,
    commentId: row.comment_id,
    userId: row.user_id,
    userName: sanitizeUserName(userNames.get(row.user_id)),
    quote: row.quote,
    prefix: row.prefix,
    suffix: row.suffix,
    startOffset: row.start_offset,
    endOffset: row.end_offset,
    body: row.body,
    anchorJson: row.anchor_json ?? '',
    // scope 只用于「高亮配色」：author=发布者批注（全员可见）；own 才是权限判断
    scope: row.user_id === publisherId ? 'author' : 'mine',
    own: row.user_id === viewerId,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listVisibleAnnotations(
  pageId: string,
  viewerId: string,
  publisherId: string,
  limit = DEFAULT_MAX_ANNOTATIONS
): { items: PageAnnotation[]; truncated: boolean } {
  const rows = db
    .prepare(
      `SELECT * FROM page_annotations
       WHERE page_id = ? AND (user_id = ? OR user_id = ? OR comment_id IS NOT NULL)
       ORDER BY created_at ASC
       LIMIT ?`
    )
    // 多取一条用于判断「还有更多」，避免额外一次 COUNT
    .all(pageId, viewerId, publisherId, limit + 1) as AnnotationRow[];
  const truncated = rows.length > limit;
  const userNames = getUserNameMap();
  return {
    items: (truncated ? rows.slice(0, limit) : rows).map((row) =>
      mapAnnotation(row, userNames, publisherId, viewerId)
    ),
    truncated,
  };
}

export function listComments(
  pageId: string,
  limit = DEFAULT_MAX_COMMENTS
): { items: PageComment[]; truncated: boolean } {
  const rows = db
    .prepare(
      `SELECT c.*, u.name AS user_name, u.avatar_url AS avatar_url
       FROM page_comments c
       LEFT JOIN users u ON u.id = c.user_id
       WHERE c.page_id = ?
       ORDER BY c.created_at ASC
       LIMIT ?`
    )
    .all(pageId, limit + 1) as CommentListRow[];
  const truncated = rows.length > limit;
  const userNames = getUserNameMap();
  return {
    items: (truncated ? rows.slice(0, limit) : rows).map((row) => mapComment(row, userNames)),
    truncated,
  };
}

export function getComment(commentId: string): CommentRow | undefined {
  return db.prepare('SELECT * FROM page_comments WHERE id = ?').get(commentId) as
    | CommentRow
    | undefined;
}

export function createComment(
  pageId: string,
  userId: string,
  content: string,
  parentId: string | null = null,
  commentType: PageComment['commentType'] = 'comment'
): PageComment {
  return db.transaction(()=>{
  const now = new Date().toISOString();
  const id = `cmt-${nanoid(10)}`;
  db.prepare(
    `INSERT INTO page_comments (id, page_id, user_id, parent_id, content, created_at, updated_at, comment_type)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, pageId, userId, parentId, content, now, now, parentId ? 'comment' : commentType);
  const created = db
    .prepare(
      `SELECT c.*, u.name AS user_name, u.avatar_url AS avatar_url
       FROM page_comments c LEFT JOIN users u ON u.id = c.user_id
       WHERE c.id = ?`
    )
    .get(id) as CommentListRow;
  notifyCourseComment(db,{id,pageId,userId,parentId});
  return mapComment(created, getUserNameMap());
  })();
}

/** Persisted direct replies; the comment write path already enforces two levels. */
export function listCommentReplies(commentId: string): PageComment[] {
  const rows = db.prepare(`SELECT c.*, u.name AS user_name, u.avatar_url AS avatar_url
    FROM page_comments c LEFT JOIN users u ON u.id = c.user_id
    WHERE c.parent_id = ? ORDER BY c.created_at ASC, c.id ASC`).all(commentId) as CommentListRow[];
  const names = getUserNameMap();
  return rows.map(row => mapComment(row, names));
}

export function updateComment(commentId: string, content: string): PageComment {
  db.prepare('UPDATE page_comments SET content = ?, updated_at = ? WHERE id = ?').run(
    content,
    new Date().toISOString(),
    commentId
  );
  const row = db
    .prepare(
      `SELECT c.*, u.name AS user_name, u.avatar_url AS avatar_url
       FROM page_comments c LEFT JOIN users u ON u.id = c.user_id
       WHERE c.id = ?`
    )
    .get(commentId) as CommentListRow;
  return mapComment(row, getUserNameMap());
}

export function deleteComment(commentId: string) {
  // 楼中楼：连同其下回复一起删除（老库可能没有外键级联，这里显式递归）
  const ids = new Set<string>([commentId]);
  const CHUNK = 400;
  let grew = true;
  while (grew) {
    grew = false;
    // 分批查询：一条评论的回复可能很多，避免 IN (...) 占位符超上限
    const current = [...ids];
    for (let i = 0; i < current.length; i += CHUNK) {
      const slice = current.slice(i, i + CHUNK);
      const rows = db
        .prepare(
          `SELECT id FROM page_comments WHERE parent_id IN (${slice.map(() => '?').join(',')})`
        )
        .all(...slice) as { id: string }[];
      for (const row of rows) {
        if (!ids.has(row.id)) {
          ids.add(row.id);
          grew = true;
        }
      }
    }
  }
  const all = [...ids];
  for (let i = 0; i < all.length; i += CHUNK) {
    const slice = all.slice(i, i + CHUNK);
    db.prepare(`DELETE FROM page_comments WHERE id IN (${slice.map(() => '?').join(',')})`).run(
      ...slice
    );
  }
}

export interface AnnotationInput {
  pageId: string;
  commentId?: string | null;
  userId: string;
  quote: string;
  prefix?: string;
  suffix?: string;
  startOffset?: number;
  endOffset?: number;
  body?: string;
  /** 评论锚点：协同文档存 Yjs 相对位置编码（JSON 字符串），渲染端优先用它定位 */
  anchorJson?: string;
}

export function createAnnotation(input: AnnotationInput, publisherId: string, viewerId: string) {
  const now = new Date().toISOString();
  const id = `ann-${nanoid(10)}`;
  db.prepare(
    `INSERT INTO page_annotations
       (id, page_id, comment_id, user_id, quote, prefix, suffix, start_offset, end_offset, body, anchor_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.pageId,
    input.commentId ?? null,
    input.userId,
    input.quote,
    input.prefix ?? '',
    input.suffix ?? '',
    Math.trunc(input.startOffset ?? -1),
    Math.trunc(input.endOffset ?? -1),
    input.body ?? '',
    input.anchorJson ?? '',
    now,
    now
  );
  const row = db.prepare('SELECT * FROM page_annotations WHERE id = ?').get(id) as AnnotationRow;
  return mapAnnotation(row, getUserNameMap(), publisherId, viewerId);
}

export function getAnnotation(annotationId: string): AnnotationRow | undefined {
  return db.prepare('SELECT * FROM page_annotations WHERE id = ?').get(annotationId) as
    | AnnotationRow
    | undefined;
}

export function updateAnnotationBody(
  annotationId: string,
  body: string,
  publisherId: string,
  viewerId: string
) {
  db.prepare('UPDATE page_annotations SET body = ?, updated_at = ? WHERE id = ?').run(
    body,
    new Date().toISOString(),
    annotationId
  );
  return mapAnnotation(getAnnotation(annotationId)!, getUserNameMap(), publisherId, viewerId);
}

export function deleteAnnotation(annotationId: string) {
  db.prepare('DELETE FROM page_annotations WHERE id = ?').run(annotationId);
}
