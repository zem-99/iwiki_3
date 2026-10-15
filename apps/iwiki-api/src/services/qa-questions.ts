import { db } from '../db/init.js';
import type { Page, QaQuestion } from '../types.js';
import { canViewPage, getGrantedPageIds, getSpaceRow, mapPage, mapSpace, sanitizeUserName } from './permission.js';
import { listCommentReplies } from './page-comments.js';
import { listTopicQuestions, listTopicReplies } from './topic-discussions.js';
import { QA_CURATION } from './qa-curation.js';

const importPrefix = 'qimp-94b7a65b8ee7089b-';
const classifications = new Map<string, { theme: string; group: string }>(QA_CURATION.records.map(row => [importPrefix + row.id, { theme: row.theme, group: row.group }]));
export function validQaDirectorySelector(kind: 'theme'|'group'|'scene', value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!value || (kind === 'group' && value === 'uncategorized')) return true;
  const rows = kind === 'theme' ? QA_CURATION.themes : kind === 'group' ? QA_CURATION.groups : QA_CURATION.scenes;
  return rows.some(row => row.id === value);
}

export const QA_QUESTION_LIMIT = 100;
interface NativeQuestionRow {
  id: string; page_id: string; content: string; user_name: string | null; created_at: string; updated_at: string;
}

/** Return only after current page permissions pass; cached decisions are request-scoped. */
export function listQaQuestions(viewerId: string, role?: string, window = QA_QUESTION_LIMIT): QaQuestion[] {
  const grants = getGrantedPageIds(viewerId);
  const viewablePages = new Map<string, Page | null>();
  const native: QaQuestion[] = [];
  const candidates = db.prepare(`SELECT c.id, c.page_id, c.content, c.created_at, c.updated_at, u.name AS user_name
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
      createdAt: question.created_at, updatedAt: question.updated_at,
      replyCount: replies.length,
      replies: replies.map(reply => ({ ...reply, userId:'', avatarUrl:undefined })),
      classification: classifications.get(question.id),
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
      href: path + question.hash, authorName: question.userName, createdAt: question.createdAt, updatedAt: question.updatedAt,
      replyCount: replies.length, replies:replies.map(reply => ({...reply,userId:''})),
    };
  });
  return [...native, ...topics]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .slice(0, window);
}

export interface QaQueryOptions {
  q: string; offset: number; limit: number; status: 'all'|'open'|'answered';
  theme?: string; group?: string; scene?: string;
}
export interface QaRetrieval {
  questions: Map<string, { score: number; match?: QaQuestion['match'] }>;
  guides: Map<string, number>;
}

/** Search/pagination run after live visibility checks, including total counts. */
export function queryQaQuestions(viewerId: string, role: string | undefined, options: QaQueryOptions, retrieval?: QaRetrieval) {
  const search=options.q.trim().toLocaleLowerCase();
  const accessible=listQaQuestions(viewerId,role,2147483647);
  const candidates=accessible.filter(question =>
    (retrieval ? retrieval.questions.has(question.id) : !search || `${question.content} ${question.title} ${question.quote}`.toLocaleLowerCase().includes(search))
    && (options.status==='all' || (options.status==='answered' ? question.replyCount>0 : question.replyCount===0)));
  const scene=QA_CURATION.scenes.find(row=>row.id===options.scene);
  const matches=(theme: string|undefined, group: string|undefined) =>
    (!options.theme || theme===options.theme)
    && (!options.group || (options.group==='uncategorized' ? !group : group===options.group))
    && (!scene || (scene.groups as readonly string[]).includes(group ?? ''));
  const rows=candidates.filter(question=>matches(question.classification?.theme,question.classification?.group))
    .map(question=>({...question, ...(retrieval?.questions.get(question.id)?.match ? {match:retrieval.questions.get(question.id)!.match} : {})}));
  if (retrieval) rows.sort((a,b)=>(retrieval.questions.get(b.id)?.score ?? 0)-(retrieval.questions.get(a.id)?.score ?? 0));
  const visibleById=new Map(accessible.map(question=>[question.id,question]));
  const guides=QA_CURATION.guides.filter(guide=>
    guide.sourceIds.every(id=>visibleById.has(importPrefix+id))
    && (!options.theme || guide.theme===options.theme)
    && (!options.group || guide.group===options.group)
    && (!scene || (scene.guides as readonly string[]).includes(guide.id))
    && (!retrieval || retrieval.guides.has(guide.id) || guide.sourceIds.some(id=>candidates.some(q=>q.id===importPrefix+id)))
    && (!search || `${guide.title} ${guide.summary} ${guide.aliases}`.toLocaleLowerCase().includes(search)
      || guide.sourceIds.some(id=>candidates.some(q=>q.id===importPrefix+id)))
    && (options.status==='all' || guide.sourceIds.some(id=>candidates.some(q=>q.id===importPrefix+id)))
  ).map(guide=>({id:guide.id,title:guide.title,theme:guide.theme,group:guide.group,summary:guide.summary,steps:guide.steps,
    sources:guide.sourceIds.map(id=>{const q=visibleById.get(importPrefix+id)!;return {id:q.id,title:q.content,href:q.href};}),
    latestSourceAt:guide.sourceIds.flatMap(id=>{const q=visibleById.get(importPrefix+id)!;return [q.updatedAt || q.createdAt,...q.replies.map(r=>r.updatedAt || r.createdAt)];}).sort().at(-1),
  }));
  if (retrieval) guides.sort((a,b)=>(retrieval.guides.get(b.id) ?? 0)-(retrieval.guides.get(a.id) ?? 0));
  const directory={
    themes:QA_CURATION.themes.map(row=>({...row,count:candidates.filter(q=>q.classification?.theme===row.id).length})),
    groups:QA_CURATION.groups.map(row=>({...row,count:candidates.filter(q=>q.classification?.group===row.id).length})),
    scenes:QA_CURATION.scenes.map(row=>({...row,count:candidates.filter(q=>(row.groups as readonly string[]).includes(q.classification?.group ?? '')).length})),
    uncategorized:candidates.filter(q=>!q.classification).length,
  };
  return {questions:rows.slice(options.offset,options.offset+options.limit),total:rows.length,offset:options.offset,limit:options.limit,directory,guides};
}
