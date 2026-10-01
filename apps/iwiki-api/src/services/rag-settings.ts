import { db } from '../db/init.js';
import { RAG_CHUNK_VERSION } from './rag-chunk.js';
import { decryptSecret, encryptSecret, isStoredEncrypted } from './secret-crypto.js';

const KEY_API = 'siliconflow_api_key';
const KEY_EMBEDDING_MODEL = 'rag_embedding_model';
const KEY_RERANK_MODEL = 'rag_rerank_model';

export const DEFAULT_EMBEDDING_MODEL = 'BAAI/bge-m3';
export const DEFAULT_RERANK_MODEL = 'BAAI/bge-reranker-v2-m3';
/** 默认官方地址；可用 SILICONFLOW_API_BASE 覆盖（自建网关 / 本地联调打桩） */
export const SILICONFLOW_API_BASE = (
  process.env.SILICONFLOW_API_BASE ?? 'https://api.siliconflow.cn/v1'
).replace(/\/$/, '');

function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

function getDbSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  const value = row?.value?.trim();
  return value || null;
}

function setDbSetting(key: string, value: string, updatedBy: string | null) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(key, value, now, updatedBy);
}

/** SiliconFlow Key 一律读数据库密文（不再支持环境变量，避免两处配置冲突） */
export function getSiliconFlowApiKey(): string | null {
  return decryptSecret(getDbSetting(KEY_API));
}

export function getEmbeddingModel(): string {
  return (
    getDbSetting(KEY_EMBEDDING_MODEL) ||
    process.env.RAG_EMBEDDING_MODEL?.trim() ||
    DEFAULT_EMBEDDING_MODEL
  );
}

export function getRerankModel(): string {
  return (
    getDbSetting(KEY_RERANK_MODEL) ||
    process.env.RAG_RERANK_MODEL?.trim() ||
    DEFAULT_RERANK_MODEL
  );
}

export function isRagVectorConfigured(): boolean {
  return Boolean(getSiliconFlowApiKey());
}

export function getRagSettingsForAdmin() {
  const stored = getDbSetting(KEY_API);
  const apiKey = getSiliconFlowApiKey();
  const chunkCount = db.prepare('SELECT COUNT(*) as c FROM page_rag_chunks').get() as { c: number };
  const staleCount = db
    .prepare('SELECT COUNT(*) as c FROM page_rag_chunks WHERE chunk_version < ?')
    .get(RAG_CHUNK_VERSION) as { c: number };

  return {
    configured: Boolean(apiKey),
    source: stored ? ('database' as const) : null,
    maskedKey: apiKey ? maskApiKey(apiKey) : null,
    encrypted: isStoredEncrypted(stored),
    embeddingModel: getEmbeddingModel(),
    rerankModel: getRerankModel(),
    apiBaseUrl: SILICONFLOW_API_BASE,
    indexedChunks: chunkCount.c,
    chunkVersion: RAG_CHUNK_VERSION,
    staleChunks: staleCount.c,
    needsReindex: staleCount.c > 0,
  };
}

export function setSiliconFlowApiKey(apiKey: string, updatedBy: string | null) {
  const trimmed = apiKey.trim();
  if (!trimmed) throw new Error('API Key 不能为空');
  setDbSetting(KEY_API, encryptSecret(trimmed), updatedBy);
}

export function clearSiliconFlowApiKey() {
  db.prepare('DELETE FROM platform_settings WHERE key = ?').run(KEY_API);
}

export function setRagModels(
  models: { embeddingModel?: string; rerankModel?: string },
  updatedBy: string | null
) {
  if (models.embeddingModel?.trim()) {
    setDbSetting(KEY_EMBEDDING_MODEL, models.embeddingModel.trim(), updatedBy);
  }
  if (models.rerankModel?.trim()) {
    setDbSetting(KEY_RERANK_MODEL, models.rerankModel.trim(), updatedBy);
  }
}
