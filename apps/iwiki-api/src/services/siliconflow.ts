import {
  getEmbeddingModel,
  getRerankModel,
  getSiliconFlowApiKey,
  SILICONFLOW_API_BASE,
} from './rag-settings.js';

async function parseError(res: Response, label: string): Promise<string> {
  const raw = await res.text().catch(() => '');
  try {
    const json = JSON.parse(raw) as { message?: string; error?: { message?: string } };
    return json.error?.message ?? json.message ?? `${label} 请求失败 (${res.status})`;
  } catch {
    return raw.trim() ? `${label} 请求失败 (${res.status}): ${raw.slice(0, 200)}` : `${label} 请求失败 (${res.status})`;
  }
}

/** Embedding 请求超时（毫秒） */
const EMBED_TIMEOUT_MS = 15_000;
/** Rerank 请求超时（毫秒） */
const RERANK_TIMEOUT_MS = 30_000;

/** 带超时的 fetch：外部服务无响应时快速失败，避免检索/流式回答整体挂起 */
async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (e) {
    if (controller.signal.aborted) {
      throw new Error(`请求超时（${timeoutMs}ms）`);
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function createEmbeddings(inputs: string[], model?: string): Promise<number[][]> {
  const apiKey = getSiliconFlowApiKey();
  if (!apiKey) throw new Error('SiliconFlow API Key 未配置');

  const res = await fetchWithTimeout(
    `${SILICONFLOW_API_BASE}/embeddings`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: model ?? getEmbeddingModel(),
        input: inputs.length === 1 ? inputs[0] : inputs,
      }),
    },
    EMBED_TIMEOUT_MS
  );

  if (!res.ok) throw new Error(await parseError(res, 'Embedding'));

  const json = (await res.json()) as {
    data?: { embedding?: number[]; index?: number }[];
  };

  const rows = json.data ?? [];
  if (!rows.length) throw new Error('Embedding 返回为空');

  return rows
    .slice()
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((row) => row.embedding ?? []);
}

export type RerankResult = {
  index: number;
  relevanceScore: number;
  document?: string;
};

export async function rerankDocuments(
  query: string,
  documents: string[],
  topN: number,
  model?: string
): Promise<RerankResult[]> {
  const apiKey = getSiliconFlowApiKey();
  if (!apiKey) throw new Error('SiliconFlow API Key 未配置');
  if (!documents.length) return [];

  const res = await fetchWithTimeout(
    `${SILICONFLOW_API_BASE}/rerank`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: model ?? getRerankModel(),
        query,
        documents,
        return_documents: true,
        top_n: Math.min(topN, documents.length),
      }),
    },
    RERANK_TIMEOUT_MS
  );

  if (!res.ok) throw new Error(await parseError(res, 'Rerank'));

  const json = (await res.json()) as {
    results?: {
      index?: number;
      relevance_score?: number;
      document?: string | { text?: string };
    }[];
  };

  return (json.results ?? []).map((row) => ({
    index: row.index ?? 0,
    relevanceScore: row.relevance_score ?? 0,
    document:
      typeof row.document === 'string'
        ? row.document
        : row.document?.text ?? documents[row.index ?? 0],
  }));
}
