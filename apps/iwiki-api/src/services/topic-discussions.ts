import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import type { KnowledgeTopic, PageComment, TopicComment } from '../types.js';

interface TopicDiscussionRow {
  id: string;
  topic: KnowledgeTopic;
  hash: string;
  title: string;
  content: string;
  quote: string;
  anchor_json: string;
  resolved: number;
  comment_type: PageComment['commentType'];
  parent_id: string | null;
  user_id: string;
  created_at: string;
  updated_at: string;
}

export const TOPIC_DISCUSSION_LIMIT = 1000;

function mapTopicComment(row: TopicDiscussionRow): TopicComment {
  return {
    id: row.id,
    pageId: row.topic,
    hash: row.hash,
    title: row.title,
    content: row.content,
    quote: row.quote,
    anchorJson: row.anchor_json,
    resolved: Boolean(row.resolved),
    commentType: !row.parent_id && row.comment_type === 'question' ? 'question' : 'comment',
    parentId: row.parent_id,
    userId: row.user_id,
    userName: 'Ch1pmunk',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getTopicDiscussion(id: string): TopicComment | undefined {
  const row = db.prepare('SELECT * FROM topic_discussions WHERE id = ?').get(id) as TopicDiscussionRow | undefined;
  return row ? mapTopicComment(row) : undefined;
}

export function listTopicDiscussions(topic: KnowledgeTopic): TopicComment[] {
  const rows = db.prepare(`SELECT * FROM topic_discussions WHERE topic = ?
    ORDER BY created_at DESC, id DESC LIMIT ?`).all(topic, TOPIC_DISCUSSION_LIMIT) as TopicDiscussionRow[];
  // Fetch a bounded recent window, then render threads in chronological order.
  return rows.reverse().map(mapTopicComment);
}

export function countTopicDiscussions(topic: KnowledgeTopic): number {
  return (db.prepare('SELECT COUNT(*) AS count FROM topic_discussions WHERE topic = ?').get(topic) as { count: number }).count;
}

export function createTopicDiscussion(input: {
  topic: KnowledgeTopic; hash: string; title: string; content: string; quote: string;
  anchorJson: string; parentId: string | null; userId: string; commentType: PageComment['commentType'];
}): TopicComment {
  const id = `tpc-${nanoid(10)}`;
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO topic_discussions
    (id, topic, hash, title, content, quote, anchor_json, parent_id, user_id, comment_type, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, input.topic, input.hash, input.title, input.content, input.quote, input.anchorJson,
      input.parentId, input.userId, input.parentId ? 'comment' : input.commentType, now, now);
  return getTopicDiscussion(id)!;
}

export function setTopicDiscussionResolved(id: string, resolved: boolean): TopicComment {
  db.prepare('UPDATE topic_discussions SET resolved = ?, updated_at = ? WHERE id = ?')
    .run(resolved ? 1 : 0, new Date().toISOString(), id);
  return getTopicDiscussion(id)!;
}

export function listTopicQuestions(limit: number): TopicComment[] {
  return (db.prepare(`SELECT * FROM topic_discussions WHERE comment_type = 'question' AND parent_id IS NULL
    ORDER BY created_at DESC, id DESC LIMIT ?`).all(limit) as TopicDiscussionRow[]).map(mapTopicComment);
}

export function listTopicReplies(parentId: string): TopicComment[] {
  return (db.prepare(`SELECT * FROM topic_discussions WHERE parent_id = ?
    ORDER BY created_at ASC, id ASC`).all(parentId) as TopicDiscussionRow[]).map(mapTopicComment);
}

/** Account IDs serve as session credentials in the existing auth system; keep ownership server-side. */
export function topicCommentForClient(comment: TopicComment): TopicComment {
  return { id:comment.id,pageId:comment.pageId,hash:comment.hash,title:comment.title,
    content:comment.content,quote:comment.quote,anchorJson:comment.anchorJson,resolved:comment.resolved,
    commentType:comment.commentType,parentId:comment.parentId,userId:'',userName:'Ch1pmunk',
    createdAt:comment.createdAt,updatedAt:comment.updatedAt };
}
