import { db, isVec0Available } from '../db/init.js';
import {
  buildAccessContext,
  canViewPage,
  canViewPageInContext,
  getGrantedPageIds,
  getSpacesMap,
  mapPage,
  mapPageForList,
} from './permission.js';
import { buildContextPrefix, chunkMarkdownStructured } from './rag-chunk.js';
import {
  cosineSimilarity,
  getPageMapForIds,
  loadChunksForPages,
  loadFileChunksForPages,
  searchChunksKnn,
} from './rag-index.js';
import { getEmbeddingModel, isRagVectorConfigured } from './rag-settings.js';
import { createEmbeddings, rerankDocuments } from './siliconflow.js';

/** 向量粗排候选数 */
const VECTOR_TOP_K = 24;
/** 关键词粗排候选数 */
const KEYWORD_TOP_K = 24;
/** RRF 融合后送入 rerank 的候选数 */
const RERANK_CANDIDATES = 24;
/** rerank 保留数上限 */
const RERANK_TOP_N = 8;
/** rerank 相关性阈值，低于该值的片段丢弃（宁缺毋滥） */
const RERANK_MIN_SCORE = 0.3;
/** RRF 常数 */
const RRF_K = 60;
/** 单个上下文块的最大字符数 */
const CONTEXT_BLOCK_MAX = 1600;

export function excerpt(content: string, max = 400): string {
  const plain = content.replace(/[#*`[\]()>|-]/g, ' ').replace(/\s+/g, ' ').trim();
  return plain.length > max ? `${plain.slice(0, max)}…` : plain;
}

/** 保留原始 Markdown 的截断（供上下文块使用，不破坏代码/表格） */
function clipText(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

/** 查询向量 LRU 缓存：重复/高频提问免去一次外部 embedding 往返 */
const QUERY_EMBED_CACHE_MAX = 200;
const queryEmbedCache = new Map<string, number[]>();

export async function embedQueryCached(query: string): Promise<number[]> {
  const key = `${getEmbeddingModel()}\n${query}`;
  const hit = queryEmbedCache.get(key);
  if (hit) {
    // 命中后移到末尾，保持 LRU 语义
    queryEmbedCache.delete(key);
    queryEmbedCache.set(key, hit);
    return hit;
  }

  const [vec] = await createEmbeddings([query]);
  const vector = vec ?? [];
  if (vector.length) {
    queryEmbedCache.set(key, vector);
    if (queryEmbedCache.size > QUERY_EMBED_CACHE_MAX) {
      const oldest = queryEmbedCache.keys().next().value;
      if (oldest !== undefined) queryEmbedCache.delete(oldest);
    }
  }
  return vector;
}

export function getAccessiblePages(userId: string) {
  // 批量装配：一次加载空间/授权/编辑者映射，避免逐页 N+1（检索热路径）
  const ctx = buildAccessContext({ id: userId });
  const allRows = db.prepare('SELECT * FROM pages WHERE deleted_at IS NULL').all() as Parameters<typeof mapPage>[0][];
  return allRows
    .map((row) => mapPageForList(row, ctx))
    .filter((p) => {
      const space = ctx.spaceMap.get(p.spaceId);
      if (!space) return false;
      return canViewPageInContext(p, space, ctx);
    });
}

/** 全局复用中文词级分词器（ICU），不可用（旧运行时）时返回 null 以便走 bigram 兜底 */
const zhSegmenter: Intl.Segmenter | null = (() => {
  try {
    return new Intl.Segmenter('zh', { granularity: 'word' });
  } catch {
    return null;
  }
})();

/**
 * 混合分词：
 * - 拉丁/数字：2+ 长度整词；
 * - 中文：长度 ≤2 保持原样；≥3 优先 Intl.Segmenter 词级切分（丢弃单字噪声），
 *   若 ICU 把整段当一个词（未真正切分）则退回 2-gram，保证召回不劣化。
 */
export function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();
  for (const m of lower.match(/[a-z0-9]{2,}/g) ?? []) tokens.add(m);

  for (const seg of lower.match(/[\u4e00-\u9fff]+/g) ?? []) {
    if (seg.length <= 2) {
      tokens.add(seg);
      continue;
    }
    if (zhSegmenter) {
      const words = [...zhSegmenter.segment(seg)]
        .filter((s) => s.isWordLike && s.segment.length >= 2)
        .map((s) => s.segment);
      // ICU 退化（整段未拆开）：退回 bigram
      const fellBack = words.length === 0 || (words.length === 1 && words[0] === seg);
      if (!fellBack) {
        for (const w of words) tokens.add(w);
        continue;
      }
    }
    for (let i = 0; i < seg.length - 1; i++) {
      tokens.add(seg.slice(i, i + 2));
    }
  }
  return [...tokens];
}

function countOccurrences(hay: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let pos = hay.indexOf(needle);
  while (pos !== -1) {
    count += 1;
    pos = hay.indexOf(needle, pos + needle.length);
  }
  return count;
}

type ScorableChunk = {
  pageId: string;
  chunkIndex: number;
  title: string;
  heading: string;
  text: string;
  sourceType?: 'body' | 'file';
  fileSha?: string | null;
  pageNo?: number | null;
  pageCount?: number | null;
};

/** BM25 风格的关键词打分（字符级长度归一，中文按 bigram 命中） */
export function bm25Scores(chunks: ScorableChunk[], tokens: string[]): number[] {
  const n = chunks.length;
  if (!n || !tokens.length) return new Array(n).fill(0);

  const K1 = 1.2;
  const B = 0.75;
  const lowered = chunks.map((c) => ({
    text: c.text.toLowerCase(),
    title: c.title.toLowerCase(),
    heading: c.heading.toLowerCase(),
  }));
  const avgLen = lowered.reduce((s, c) => s + c.text.length, 0) / n || 1;

  const scores = new Array<number>(n).fill(0);
  for (const token of tokens) {
    const tfs = lowered.map((c) => countOccurrences(c.text, token));
    const df = tfs.filter((tf) => tf > 0).length;
    if (!df) continue;
    const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));

    for (let i = 0; i < n; i++) {
      const tf = tfs[i]!;
      if (tf > 0) {
        const norm = tf / (tf + K1 * (1 - B + (B * lowered[i]!.text.length) / avgLen));
        scores[i] += idf * norm * (K1 + 1);
      }
      // 标题 / 章节命中加权
      if (lowered[i]!.title.includes(token)) scores[i] += idf * 1.5;
      if (lowered[i]!.heading.includes(token)) scores[i] += idf * 0.8;
    }
  }
  return scores;
}

function scorePage(page: ReturnType<typeof mapPage>, tokens: string[]) {
  if (!tokens.length) return 0;
  const title = page.title.toLowerCase();
  const body = page.content.toLowerCase();
  let score = 0;
  for (const t of tokens) {
    if (title.includes(t)) score += t.length >= 2 ? 4 : 2;
    if (body.includes(t)) score += 1;
  }
  return score;
}

export type RagCitation = {
  pageId: string;
  spaceId: string;
  title: string;
  excerpt: string;
  /** 命中片段所在章节路径（可空） */
  heading?: string;
  /** 检索相关性分数（vector 模式为 rerank 分，keyword 模式为归一化关键词分） */
  score?: number;
  /** 该引用在 prompt 中的来源编号（与回答中 [n] 对应） */
  sourceIndex?: number;
  /** 内容源类型：body = 文档正文；file = 附件 OCR 派生（可深链到页） */
  sourceType?: 'body' | 'file';
  /** file 时：原文件名（展示用） */
  fileName?: string;
  /** file 时：内容指纹（附件平台寻址键） */
  fileSha?: string;
  /** file 时：命中页码（1 起；前端拼 ?page=N 深链） */
  pageNo?: number;
  /** file 时：总页数（展示「第 n/N 页」） */
  pageCount?: number;
};

export type RagRetrieveResult = {
  citations: RagCitation[];
  contextBlocks: string[];
  scopePage?: ReturnType<typeof mapPage>;
  mode: 'vector' | 'keyword';
};

type ChatTurn = { role: 'user' | 'assistant'; content: string };

type RetrieveOptions = {
  /** global=有权限全库；document=单文档；space=空间内文档；pages=显式文档列表 */
  scope?: 'global' | 'document' | 'space' | 'pages';
  pageId?: string;
  spaceId?: string;
  /** pages 模式：按文档颗粒度限定检索范围（向量仍按文档内 chunk 存储） */
  pageIds?: string[];
  searchQuery?: string;
  history?: ChatTurn[];
};

/** 按挂载范围筛选候选文档（向量按 page_id 文档颗粒度归属） */
function filterCandidatesByScope(
  candidates: ReturnType<typeof getAccessiblePages>,
  options: RetrieveOptions
) {
  const { scope = 'global', pageId, spaceId, pageIds } = options;

  if (scope === 'document' && pageId) {
    return candidates.filter((p) => p.id === pageId);
  }

  if (scope === 'space' && spaceId) {
    // 含当前空间及嵌套子空间文档：一次性取全量空间建父子索引，避免 O(n²) 反复扫描
    const childrenByParent = new Map<string, string[]>();
    for (const space of getSpacesMap().values()) {
      if (!space.parentId) continue;
      const list = childrenByParent.get(space.parentId) ?? [];
      list.push(space.id);
      childrenByParent.set(space.parentId, list);
    }
    const spaceIds = new Set<string>();
    const stack = [spaceId];
    while (stack.length) {
      const id = stack.pop()!;
      if (spaceIds.has(id)) continue;
      spaceIds.add(id);
      for (const child of childrenByParent.get(id) ?? []) stack.push(child);
    }
    return candidates.filter((p) => spaceIds.has(p.spaceId));
  }

  if (scope === 'pages' && pageIds?.length) {
    const allow = new Set(pageIds);
    return candidates.filter((p) => allow.has(p.id));
  }

  return candidates;
}

/** 问题过短时拼接最近的用户提问，补全指代上下文 */
function buildRetrievalQuery(question: string, options: RetrieveOptions): string {
  const base = [question, options.searchQuery].filter(Boolean).join(' ').trim();
  if (question.trim().length >= 12 || !options.history?.length) return base;

  const priorUserTurns = options.history
    .filter((m) => m.role === 'user' && m.content.trim())
    .slice(-2)
    .map((m) => m.content.trim().slice(0, 200));
  return priorUserTurns.length ? [...priorUserTurns, base].join('\n') : base;
}

type PickedChunk = ScorableChunk & { score: number };

/**
 * 组装最终结果：同页相邻块合并 → 按分数排序 → 生成带来源编号的上下文块和引用
 */
/**
 * 【出口兜底】对最终命中要进上下文的文档，逐篇用**单页全链路判权**复核
 * （mapPage 完整装载 + canViewPage，与 GET /pages/:id 完全同构）。
 *
 * 上游批量判定（getAccessiblePages → canViewPageInContext）理应已过滤，
 * 但权限是红线：任何未知的批量装载/判定漏洞都不允许把无权限文档的
 * chunk 内容送进模型上下文——在此用独立路径再拦一道，宁可多查几十次。
 */
function enforceExitPermission(userId: string, picked: PickedChunk[]): PickedChunk[] {
  if (!picked.length) return picked;
  const pageIds = [...new Set(picked.map((c) => c.pageId))];
  const pageMap = getPageMapForIds(pageIds);
  const spaceMap = getSpacesMap();
  const granted = getGrantedPageIds(userId);
  const allowed = new Set<string>();
  for (const page of pageMap.values()) {
    if (page.deletedAt) continue;
    const space = spaceMap.get(page.spaceId);
    if (!space) continue;
    if (canViewPage(page, space, userId, granted)) allowed.add(page.id);
  }
  const filtered = picked.filter((c) => allowed.has(c.pageId));
  if (filtered.length !== picked.length) {
    console.warn(
      `[rag] 出口权限复核拦截 ${picked.length - filtered.length} 个无权限 chunk（user=${userId}）`
    );
  }
  return filtered;
}

function buildResultFromChunks(
  picked: PickedChunk[],
  mode: 'vector' | 'keyword'
): Pick<RagRetrieveResult, 'citations' | 'contextBlocks' | 'mode'> {
  // 同一文档内 chunkIndex 相邻（差 ≤ 1）的块合并
  const byPage = new Map<string, PickedChunk[]>();
  for (const c of picked) {
    const list = byPage.get(c.pageId) ?? [];
    list.push(c);
    byPage.set(c.pageId, list);
  }

  type Group = {
    pageId: string;
    title: string;
    heading: string;
    text: string;
    score: number;
    sourceType: 'body' | 'file';
    fileSha: string | null;
    fileName: string;
    pageNo: number | null;
    pageCount: number | null;
  };
  const groups: Group[] = [];

  for (const list of byPage.values()) {
    list.sort((a, b) => a.chunkIndex - b.chunkIndex);
    let current: (Group & { lastIndex: number }) | null = null;
    for (const c of list) {
      // 同文档相邻块合并；文件 chunk 连续编号，同规则天然覆盖「同文件相邻页」
      const adjacent =
        current !== null &&
        c.chunkIndex - current.lastIndex <= 1 &&
        (c.sourceType ?? 'body') === current.sourceType &&
        (c.fileSha ?? null) === current.fileSha;
      if (adjacent && current) {
        current.text = `${current.text}\n\n${c.text}`;
        current.score = Math.max(current.score, c.score);
        current.lastIndex = c.chunkIndex;
      } else {
        if (current) groups.push(current);
        current = {
          pageId: c.pageId,
          title: c.title,
          heading: c.heading,
          text: c.text,
          score: c.score,
          lastIndex: c.chunkIndex,
          sourceType: c.sourceType ?? 'body',
          fileSha: c.fileSha ?? null,
          fileName: c.title,
          pageNo: c.pageNo ?? null,
          pageCount: c.pageCount ?? null,
        };
      }
    }
    if (current) groups.push(current);
  }

  groups.sort((a, b) => b.score - a.score);

  const pageMap = getPageMapForIds([...new Set(groups.map((g) => g.pageId))]);
  const citations: RagCitation[] = [];
  const contextBlocks: string[] = [];
  const pageSourceIndex = new Map<string, number>();

  for (const group of groups) {
    const page = pageMap.get(group.pageId);
    if (!page) continue;

    let sourceIndex = pageSourceIndex.get(page.id);
    if (sourceIndex === undefined) {
      sourceIndex = citations.length + 1;
      pageSourceIndex.set(page.id, sourceIndex);
      citations.push({
        pageId: page.id,
        spaceId: page.spaceId,
        title: page.title,
        excerpt: excerpt(group.text, 120),
        heading: group.heading || undefined,
        score: Math.round(group.score * 1000) / 1000,
        sourceIndex,
        sourceType: group.sourceType,
        fileSha: group.fileSha ?? undefined,
        fileName: group.sourceType === 'file' ? group.fileName : undefined,
        pageNo: group.pageNo ?? undefined,
        pageCount: group.pageCount ?? undefined,
      });
    }

    const label =
      group.sourceType === 'file' && group.pageNo
        ? group.pageCount && group.pageCount > 1
          ? `${group.fileName} · 第 ${group.pageNo}/${group.pageCount} 页`
          : group.fileName
        : buildContextPrefix(page.title, group.heading);
    contextBlocks.push(
      `【来源 ${sourceIndex}】${label}\n${clipText(group.text, CONTEXT_BLOCK_MAX)}`
    );
  }

  return { citations, contextBlocks, mode };
}

function retrieveWithKeywords(
  userId: string,
  question: string,
  options: RetrieveOptions
): RagRetrieveResult {
  const { scope = 'global', pageId } = options;
  const candidates = filterCandidatesByScope(getAccessiblePages(userId), options);

  const scopePage = scope === 'document' && pageId
    ? candidates.find((p) => p.id === pageId)
    : undefined;
  const query = buildRetrievalQuery(question, options);
  const tokens = tokenize(query);

  // 先按页面粗筛，再对命中页面做结构分块 + BM25 精排
  const rankedPages = candidates
    .map((page) => ({ page, score: scorePage(page, tokens) }))
    .sort((a, b) => b.score - a.score || b.page.viewCount - a.page.viewCount);
  const topPages = (tokens.length ? rankedPages.filter((r) => r.score > 0) : rankedPages)
    .slice(0, 12)
    .map((r) => r.page);

  const chunks: ScorableChunk[] = [];
  for (const page of topPages) {
    const raw = chunkMarkdownStructured(page.content);
    if (!raw.length) {
      chunks.push({ pageId: page.id, chunkIndex: 0, title: page.title, heading: '', text: page.title });
      continue;
    }
    raw.forEach((c, i) => {
      chunks.push({ pageId: page.id, chunkIndex: i, title: page.title, heading: c.heading, text: c.text });
    });
  }
  // 文件 OCR chunk（关键词路径不做 embedding 过滤，未配向量的附件内容同样可检索）
  for (const fc of loadFileChunksForPages(candidates.map((p) => p.id))) {
    chunks.push({
      pageId: fc.pageId,
      chunkIndex: fc.chunkIndex,
      title: fc.title,
      heading: fc.heading,
      text: fc.text,
      sourceType: fc.sourceType,
      fileSha: fc.fileSha,
      pageNo: fc.pageNo,
      pageCount: fc.pageCount,
    });
  }

  const scores = bm25Scores(chunks, tokens);
  const maxScore = Math.max(...scores, 0);
  const picked: PickedChunk[] = chunks
    .map((chunk, i) => ({ ...chunk, score: maxScore > 0 ? scores[i]! / maxScore : 0 }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, RERANK_TOP_N);

  // 完全无关键词命中时退回页面级结果（每页取首块），避免空手而归
  if (!picked.length && topPages.length && !tokens.length) {
    for (const page of topPages.slice(0, 4)) {
      const raw = chunkMarkdownStructured(page.content);
      picked.push({
        pageId: page.id,
        chunkIndex: 0,
        title: page.title,
        heading: raw[0]?.heading ?? '',
        text: raw[0]?.text ?? page.title,
        score: 0,
      });
    }
  }

  return {
    ...buildResultFromChunks(enforceExitPermission(userId, picked), 'keyword'),
    scopePage,
  };
}

async function retrieveWithVectors(
  userId: string,
  question: string,
  options: RetrieveOptions
): Promise<RagRetrieveResult> {
  const { scope = 'global', pageId } = options;
  const candidates = filterCandidatesByScope(getAccessiblePages(userId), options);

  const scopePage = scope === 'document' && pageId
    ? candidates.find((p) => p.id === pageId)
    : undefined;
  const query = buildRetrievalQuery(question, options);
  const pageIds = candidates.map((p) => p.id);
  const chunks = loadChunksForPages(pageIds);

  if (!chunks.length) {
    return retrieveWithKeywords(userId, question, options);
  }

  const queryVector = await embedQueryCached(query);

  // 1) 向量召回：优先 sqlite-vec KNN，回退余弦全量
  let vectorRanked: { i: number; score: number }[];
  if (isVec0Available()) {
    const knnIds = searchChunksKnn(pageIds, queryVector!, VECTOR_TOP_K);
    const indexById = new Map(chunks.map((c, i) => [c.id, i]));
    vectorRanked = knnIds
      .map((id, rank) => ({ i: indexById.get(id) ?? -1, score: 1 / (rank + 1) }))
      .filter((r) => r.i >= 0);
  } else {
    vectorRanked = chunks
      .map((chunk, i) => ({ i, score: cosineSimilarity(queryVector!, chunk.embedding) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, VECTOR_TOP_K);
  }

  // 2) 关键词召回（BM25）
  const tokens = tokenize(query);
  const kwScores = bm25Scores(chunks, tokens);
  const keywordRanked = kwScores
    .map((score, i) => ({ i, score }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, KEYWORD_TOP_K);

  // 3) RRF 融合去重
  const rrf = new Map<number, number>();
  for (const [rank, r] of vectorRanked.entries()) {
    rrf.set(r.i, (rrf.get(r.i) ?? 0) + 1 / (RRF_K + rank + 1));
  }
  for (const [rank, r] of keywordRanked.entries()) {
    rrf.set(r.i, (rrf.get(r.i) ?? 0) + 1 / (RRF_K + rank + 1));
  }
  const fused = [...rrf.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, RERANK_CANDIDATES)
    .map(([i]) => chunks[i]!);

  // 4) rerank（输入携带「标题 > 章节 / 文件名 · 页码」上下文）
  const rerankInput = fused.map((chunk) => {
    const prefix =
      chunk.sourceType === 'file' && chunk.pageNo
        ? chunk.pageCount && chunk.pageCount > 1
          ? `${chunk.title} · 第 ${chunk.pageNo}/${chunk.pageCount} 页`
          : chunk.title
        : buildContextPrefix(chunk.title, chunk.heading);
    return clipText(`${prefix}\n${chunk.text}`, 2000);
  });
  const reranked = await rerankDocuments(query, rerankInput, RERANK_TOP_N);

  let picked: PickedChunk[];
  if (reranked.length) {
    // 5) 阈值过滤，宁缺毋滥
    picked = [];
    for (const r of reranked) {
      if (r.relevanceScore < RERANK_MIN_SCORE) continue;
      const chunk = fused[r.index];
      if (chunk) picked.push({ ...chunk, score: r.relevanceScore });
    }
  } else {
    // rerank 返回空时退回融合排序前 6
    const cosineByIndex = new Map(vectorRanked.map((r) => [r.i, r.score]));
    picked = fused.slice(0, 6).map((chunk) => ({
      ...chunk,
      score: cosineByIndex.get(chunks.indexOf(chunk)) ?? 0,
    }));
  }

  return {
    ...buildResultFromChunks(enforceExitPermission(userId, picked), 'vector'),
    scopePage: scopePage && getPageMapForIds([scopePage.id]).has(scopePage.id) ? scopePage : undefined,
  };
}

export async function retrieveForQuestion(
  userId: string,
  question: string,
  options: RetrieveOptions = {}
): Promise<RagRetrieveResult> {
  if (isRagVectorConfigured()) {
    try {
      return await retrieveWithVectors(userId, question, options);
    } catch (e) {
      console.warn('[rag] vector retrieve failed, fallback keyword:', e);
    }
  }
  return retrieveWithKeywords(userId, question, options);
}

export function buildRagSystemPrompt(contextBlocks: string[]) {
  if (!contextBlocks.length) {
    return `你是 sse-iwiki 的智能助手，基于知识库文档回答用户问题。

本次检索**未找到**与问题相关的文档片段。请如实告知用户「知识库中没有找到相关内容」，可以建议用户换个说法或补充关键词，但不要凭空编造答案。回答使用简体中文。`;
  }

  const docs = contextBlocks.join('\n\n---\n\n');

  return `你是 sse-iwiki 的智能助手，基于知识库文档回答用户问题。

规则：
- **只依据**下方「参考文档」中的内容回答；文档未涉及的内容，请如实说明知识库中未找到，不要编造。
- 每个片段开头的【来源 n】是来源编号。引用某片段的信息时，在对应句子或要点末尾标注 [n]，如 [1]。
- 回答使用简体中文，条理清晰，必要时使用 Markdown 列表或表格。

## 参考文档

${docs}`;
}
