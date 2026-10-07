import { db } from '../db/init.js';
import type { Page, QaQuestion } from '../types.js';
import { canViewPage, getGrantedPageIds, getSpaceRow, mapPage, mapSpace, sanitizeUserName } from './permission.js';
import { listCommentReplies } from './page-comments.js';
import { listTopicQuestions, listTopicReplies } from './topic-discussions.js';

export const QA_QUESTION_LIMIT = 100;
interface NativeQuestionRow {
  id: string; page_id: string; content: string; user_name: string | null; created_at: string;
}

/** Return only after current page permissions pass; cached decisions are request-scoped. */
export function listQaQuestions(viewerId: string, role?: string, window = QA_QUESTION_LIMIT): QaQuestion[] {
  const grants = getGrantedPageIds(viewerId);
  const viewablePages = new Map<string, Page | null>();
  const native: QaQuestion[] = [];
  const candidates = db.prepare(`SELECT c.id, c.page_id, c.content, c.created_at, u.name AS user_name
    FROM page_comments c LEFT JOIN users u ON u.id = c.user_id
    WHERE c.comment_type = 'question' AND c.parent_id IS NULL
    ORDER BY c.created_at DESC, c.id DESC`).iterate() as IterableIterator<NativeQuestionRow>;
  for (const question of candidates) {
    if (!viewablePages.has(question.page_id)) {
      const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(question.page_id) as Parameters<typeof mapPage>[0] | undefined;
      const page = row ? mapPage(row) : null;
      const spaceRow = page ? getSpaceRow(page.spaceId) : null;
      viewablePages.set(question.page_id, page && spaceRow && canViewPage(page, mapSpace(spaceRow), viewerId, grants, role) ? page : null);
    }
    const page = viewablePages.get(question.page_id);
    if (!page) continue;
    // Conservative quote visibility: never turn another reader's private annotation
    // into public QA content merely because it was associated with a question.
    const annotation = db.prepare(`SELECT quote FROM page_annotations
      WHERE page_id = ? AND comment_id = ? AND (user_id = ? OR user_id = ?)
      ORDER BY created_at ASC, id ASC LIMIT 1`).get(page.id, question.id, viewerId, page.editorId) as { quote: string } | undefined;
    const replies = listCommentReplies(question.id);
    native.push({
      id: question.id,
      source: 'page',
      pageId: page.id,
      content: question.content,
      quote: annotation?.quote ?? '',
      title: page.title,
      href: `/space/${encodeURIComponent(page.spaceId)}/page/${encodeURIComponent(page.id)}?comment=${encodeURIComponent(question.id)}`,
      authorName: question.id.startsWith('qimp-') ? 'Ch1pmunk' : sanitizeUserName(question.user_name),
      createdAt: question.created_at,
      replyCount: replies.length,
      replies: replies.map(reply => ({ ...reply, userId:'', avatarUrl:undefined })),
    });
    // Limit after visibility filtering so hidden questions cannot starve the result.
    if (native.length >= window) break;
  }
  const topics: QaQuestion[] = listTopicQuestions(window).map(question => {
    const replies = listTopicReplies(question.id);
    const path = question.pageId === 'research' ? '/research' : `/growth/${question.pageId}`;
    return {
      id: question.id, source: 'topic', topic: question.pageId, hash: question.hash,
      content: question.content, quote: question.quote, title: question.title,
      href: path + question.hash, authorName: question.userName, createdAt: question.createdAt,
      replyCount: replies.length, replies:replies.map(reply => ({...reply,userId:''})),
    };
  });
  return [...native, ...topics]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .slice(0, window);
}

/** Search/pagination run after live visibility checks, including total counts. */
export function queryQaQuestions(viewerId: string, role: string | undefined, options: {
  q: string; offset: number; limit: number; status: 'all'|'open'|'answered';
}) {
  const search=options.q.trim().toLocaleLowerCase();
  const rows=listQaQuestions(viewerId,role,2147483647).filter(question =>
    (!search || `${question.content} ${question.title} ${question.quote}`.toLocaleLowerCase().includes(search))
    && (options.status==='all' || (options.status==='answered' ? question.replyCount>0 : question.replyCount===0)));
  return {questions:rows.slice(options.offset,options.offset+options.limit),total:rows.length,offset:options.offset,limit:options.limit};
}
