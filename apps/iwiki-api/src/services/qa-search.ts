import { createHash } from 'node:crypto';
import { db } from '../db/init.js';
import type { QaQuestion } from '../types.js';
import { bm25Scores, embedQueryCached, tokenize } from './ai-rag.js';
import { chunkMarkdownStructured } from './rag-chunk.js';
import { cosineSimilarity } from './rag-index.js';
import { getEmbeddingModel, isRagVectorConfigured } from './rag-settings.js';
import { createEmbeddings, rerankDocuments } from './siliconflow.js';
import { QA_CURATION } from './qa-curation.js';
import { queryQaQuestions, type QaQueryOptions, type QaRetrieval } from './qa-questions.js';

type Snapshot = ReturnType<typeof queryQaQuestions>;
interface SearchDocument {
  id: string; title: string; text: string; hash: string;
  questionIds: string[]; guideId?: string; match?: QaQuestion['match'];
}
const pending = new Map<string, Promise<number[]>>();
let activeBatches = 0;
const batchWaiters: (() => void)[] = [];
const stopwords = new Set(['怎么', '如何', '什么', '有没有', '可以', '这个', '那个', '我们', '需要', '一下', '找谁', '哪里', '哪些', '请问']);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

/** Campus wording plus curated directory terms bridge colloquial questions without another model call. */
function expandQuery(query: string): string {
  const normalized = query.replace(/淋浴喷头|淋浴头|喷头/g,'花洒').replace(/寝室/g,'宿舍').replace(/爸妈|父母/g,'家长').replace(/进门/g,'入校');
  const lower = normalized.toLocaleLowerCase();
  const groups = QA_CURATION.guides.map(guide => ({guide,score:guide.aliases.split(/\s+/).filter(alias=>alias.length>=2 && lower.includes(alias.toLocaleLowerCase())).reduce((sum,alias)=>sum+alias.length,0)}))
    .filter(row=>row.score>0).sort((a,b)=>b.score-a.score)
    .flatMap(row => {
      const group = QA_CURATION.groups.find(group => group.id === row.guide.group);
      return group ? [group.name] : [];
    });
  return [normalized,...[...new Set(groups)].slice(0,3)].join(' ');
}

async function embedBatch(batch: SearchDocument[], model: string, currentHashes: () => Map<string,string>) {
  if (activeBatches < 2) activeBatches++;
  else await new Promise<void>(resolve=>batchWaiters.push(resolve));
  try {
    // Queued batches may outlive a permission or content change.
    const current = currentHashes();
    if (batch.some(doc=>current.get(doc.id)!==doc.hash)) throw new Error('QA source changed before indexing');
    return await createEmbeddings(batch.map(doc=>doc.text),model);
  } finally {
    const next = batchWaiters.shift();
    if (next) next(); else activeBatches--;
  }
}

function documents(snapshot: Snapshot): SearchDocument[] {
  const result: SearchDocument[] = [];
  for (const question of snapshot.questions) {
    const title = question.content.slice(0, 500);
    const parts = [
      { id: question.id, content: question.content, source: 'question' as const, updatedAt: question.updatedAt || question.createdAt },
      ...question.replies.map(reply => ({ id: reply.id, content: reply.content, source: 'reply' as const, updatedAt: reply.updatedAt || reply.createdAt })),
    ];
    for (const part of parts) {
      chunkMarkdownStructured(part.content).forEach((chunk, index) => {
        const text = `${question.title}\n问题：${title}\n${part.source === 'reply' ? '回答：' : ''}${chunk.text}`;
        result.push({ id: `${part.source}:${part.id}:${index}`, title, text, hash: digest(text), questionIds: [question.id],
          match: { text: chunk.text, source: part.source, ...(part.source === 'reply' ? { replyId: part.id } : {}), updatedAt: part.updatedAt, terms: [] } });
      });
    }
  }
  const byId = new Map(snapshot.questions.map(q => [q.id, q]));
  for (const guide of snapshot.guides) {
    const aliases = QA_CURATION.guides.find(g => g.id === guide.id)?.aliases ?? '';
    const text = `${guide.title}\n${guide.summary}\n${guide.steps.join('\n')}\n${aliases}`;
    // A guide depends on every current source, including its replies, as well as the curated text.
    const sourceVersion = guide.sources.map(s => {
      const q = byId.get(s.id)!;
      return [q.content, ...q.replies.map(r => r.content)].join('\n');
    }).join('\n');
    result.push({ id: `guide:${guide.id}`, title: guide.title, text, hash: digest(text + sourceVersion), questionIds: guide.sources.map(s => s.id), guideId: guide.id });
  }
  return result;
}

function validVector(vector: unknown): vector is number[] {
  return Array.isArray(vector) && vector.length > 0 && vector.every(n => typeof n === 'number' && Number.isFinite(n)) && vector.some(n => n !== 0);
}

/** Content hashes prevent an edited/deleted answer from reusing an old vector. No QA plaintext is cached. */
async function documentVectors(docs: SearchDocument[], currentHashes: () => Map<string,string>): Promise<number[][]> {
  const model = getEmbeddingModel();
  const read = db.prepare('SELECT content_hash,model,embedding FROM qa_rag_embeddings WHERE document_id=?');
  const write = db.prepare(`INSERT INTO qa_rag_embeddings(document_id,content_hash,model,embedding,updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(document_id) DO UPDATE SET content_hash=excluded.content_hash,model=excluded.model,embedding=excluded.embedding,updated_at=excluded.updated_at`);
  const vectors = new Map<string, number[]>(), missing: SearchDocument[] = [];
  const key = (doc: SearchDocument) => model + ':' + doc.id + ':' + doc.hash;
  for (const doc of docs) {
    const row = read.get(doc.id) as { content_hash: string; model: string; embedding: string } | undefined;
    if (row?.content_hash === doc.hash && row.model === model) {
      try { const vector = JSON.parse(row.embedding); if (validVector(vector)) { vectors.set(doc.id, vector); continue; } } catch { /* rebuild corrupt derived cache */ }
    }
    if (!pending.has(key(doc))) missing.push(doc);
  }
  // Set all promises before awaiting so concurrent readers share pending provider work.
  for (let offset = 0; offset < missing.length; offset += 16) {
    const batch = missing.slice(offset, offset + 16);
    const batchPromise = embedBatch(batch, model, currentHashes).then(embeddings => {
      if (embeddings.length !== batch.length || !embeddings.every(validVector)) throw new Error('Invalid QA embedding response');
      db.transaction(() => batch.forEach((doc, index) => write.run(doc.id, doc.hash, model, JSON.stringify(embeddings[index]), new Date().toISOString())))();
      return embeddings;
    });
    batch.forEach((doc, index) => {
      const entry = batchPromise.then(rows => rows[index]!).finally(() => pending.delete(key(doc)));
      pending.set(key(doc), entry);
      // Each promise is also awaited below; attach immediately to avoid unhandled rejection during another batch.
      void entry.catch(() => {});
    });
  }
  const result = await Promise.all(docs.map(doc => vectors.get(doc.id) ?? pending.get(key(doc))!));
  db.prepare("DELETE FROM qa_rag_embeddings WHERE updated_at < datetime('now','-30 days')").run();
  return result;
}

function excerpt(match: NonNullable<QaQuestion['match']>, tokens: string[]): NonNullable<QaQuestion['match']> {
  const plain = match.text.replace(/[#*`[\]()>|]/g, ' ').replace(/\s+/g, ' ').trim();
  const positions = tokens.map(t => plain.toLocaleLowerCase().indexOf(t)).filter(n => n >= 0);
  const start = Math.max(0, (positions.length ? Math.min(...positions) : 0) - 45);
  const text = (start ? '…' : '') + plain.slice(start, start + 240) + (plain.length > start + 240 ? '…' : '');
  return { ...match, text, terms: tokens.filter(t => text.toLocaleLowerCase().includes(t)) };
}

export async function searchQaQuestions(viewerId: string, role: string | undefined, options: QaQueryOptions) {
  const snapshot = () => queryQaQuestions(viewerId, role, { q: '', status: 'all', limit: 2147483647, offset: 0 });
  const scope = queryQaQuestions(viewerId, role, { ...options, q: '', limit: 2147483647, offset: 0 });
  const questionIds = new Set(scope.questions.map(q => q.id)), guideIds = new Set<string>(scope.guides.map(g => g.id));
  const docs = documents(snapshot()).filter(doc => doc.guideId ? guideIds.has(doc.guideId) : doc.questionIds.some(id => questionIds.has(id)));
  const searchQuery = expandQuery(options.q);
  const tokens = [...new Set([...tokenize(options.q), ...tokenize(searchQuery)])].filter(t => !stopwords.has(t));
  const keywordScores = bm25Scores(docs.map((doc, index) => ({ pageId: doc.id, chunkIndex: index, title: doc.title, text: doc.text, heading: '' })), tokens);
  const keyword = docs.map((_, index) => ({ index, score: keywordScores[index]! })).filter(row => row.score > 0).sort((a, b) => b.score - a.score);
  let ranked = keyword, mode: 'keyword' | 'hybrid' = 'keyword', degraded = false;
  if (docs.length && isRagVectorConfigured()) {
    try {
      const [queryVector, vectors] = await Promise.all([embedQueryCached(searchQuery), documentVectors(docs,()=>new Map(documents(snapshot()).map(doc=>[doc.id,doc.hash])))]);
      if (!validVector(queryVector) || vectors.some(v => !validVector(v) || v.length !== queryVector.length)) throw new Error('Invalid QA vector dimensions');
      const semantic = vectors.map((vector, index) => ({ index, score: cosineSimilarity(queryVector, vector) })).sort((a, b) => b.score - a.score);
      // Refresh before sending source text to another provider stage, not just before returning it.
      const beforeRerank = new Map(documents(snapshot()).map(doc => [doc.id, doc.hash]));
      const fused = new Map<string, {index:number;score:number}>();
      for (const list of [keyword, semantic]) {
        const seen = new Set<string>();
        for (const row of list) {
          const doc = docs[row.index]!;
          if (beforeRerank.get(doc.id) !== doc.hash) continue;
          const key = doc.guideId ? `guide:${doc.guideId}` : `question:${doc.questionIds[0]}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const previous = fused.get(key);
          fused.set(key, {index:previous?.index ?? row.index,score:(previous?.score ?? 0)+1/(60+seen.size)});
          if (seen.size === 24) break;
        }
      }
      const candidates = [...fused.values()].sort((a, b) => b.score-a.score).slice(0,24).map(row=>row.index);
      const reranked = candidates.length ? await rerankDocuments(searchQuery, candidates.map(index => docs[index]!.text), 24) : [];
      if (candidates.length && !reranked.length) throw new Error('Empty QA rerank response');
      // Calibrated on short campus questions; document-RAG's 0.3 rejected ordinary colloquial matches.
      ranked = reranked.filter(row => Number.isInteger(row.index) && candidates[row.index] !== undefined && Number.isFinite(row.relevanceScore) && row.relevanceScore >= 0.1)
        .map(row => ({ index: candidates[row.index]!, score: row.relevanceScore })).sort((a, b) => b.score - a.score);
      mode = 'hybrid';
    } catch {
      // Same provider and fallback policy as document RAG. Never send upstream error details to readers.
      degraded = true;
    }
  }
  // Provider calls are asynchronous: visibility/content can change while they are in flight.
  const current = new Map(documents(snapshot()).map(doc => [doc.id, doc]));
  const retrieval: QaRetrieval = { questions: new Map(), guides: new Map() };
  for (const row of ranked) {
    const doc = docs[row.index]!;
    if (current.get(doc.id)?.hash !== doc.hash) continue;
    if (doc.guideId) retrieval.guides.set(doc.guideId, row.score);
    for (const id of doc.questionIds) {
      const previous = retrieval.questions.get(id);
      if (!previous || row.score > previous.score || (row.score === previous.score && doc.match?.source === 'reply')) {
        retrieval.questions.set(id, { score: row.score, match: doc.match ? excerpt(doc.match, tokens) : previous?.match });
      } else if (!previous.match && doc.match) previous.match = excerpt(doc.match, tokens);
    }
  }
  const result = queryQaQuestions(viewerId, role, { ...options, q: '' }, retrieval);
  // Directory counts describe the visible QA collection, so readers can switch scopes even on empty results.
  result.directory = queryQaQuestions(viewerId, role, { ...options, q: '', limit: 1, offset: 0 }).directory;
  return { ...result, search: { mode, degraded } };
}
