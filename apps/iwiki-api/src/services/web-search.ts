import { db } from '../db/init.js';
import { decryptSecret, encryptSecret } from './secret-crypto.js';

/**
 * search_web 全网搜索适配器。
 *
 * 设计：不绑定具体厂商，管理后台配置 baseUrl + apiKey（Tavily 兼容形态）。
 * - POST {baseUrl}  body: { query, max_results, include_answer: false }
 * - Header: Authorization: Bearer {apiKey}（Tavily / 博查等均兼容 Bearer 形态）
 * - 响应兼容：{ results: [{ title, url, content }] }（Tavily / 博查主形态），
 *   并兼容 { data: [{ title, url, snippet | content }] }（部分国内厂商）。
 * 未配置时 isWebSearchConfigured() = false，search_web 工具返回明确的「未配置」结果。
 */

const SETTINGS_KEY = 'search_web_config';

export type WebSearchConfig = {
  enabled: boolean;
  baseUrl: string;
  /** SM4 密文入库，读出时解密 */
  apiKeyEncrypted: string | null;
};

export type WebSearchHit = {
  title: string;
  url: string;
  snippet: string;
};

export function getWebSearchConfig(): WebSearchConfig {
  const raw = db
    .prepare('SELECT value FROM platform_settings WHERE key = ?')
    .get(SETTINGS_KEY) as { value: string } | undefined;
  if (!raw?.value) {
    return { enabled: false, baseUrl: '', apiKeyEncrypted: null };
  }
  try {
    const parsed = JSON.parse(raw.value) as {
      enabled?: boolean;
      baseUrl?: string;
      apiKeyEncrypted?: string | null;
    };
    return {
      enabled: Boolean(parsed.enabled),
      baseUrl: String(parsed.baseUrl ?? '').trim(),
      apiKeyEncrypted: parsed.apiKeyEncrypted ?? null,
    };
  } catch {
    return { enabled: false, baseUrl: '', apiKeyEncrypted: null };
  }
}

export function isWebSearchConfigured(): boolean {
  const cfg = getWebSearchConfig();
  return cfg.enabled && Boolean(cfg.baseUrl) && Boolean(decryptSecret(cfg.apiKeyEncrypted)?.trim());
}

export function setWebSearchConfig(
  input: { enabled: boolean; baseUrl: string; apiKey?: string },
  updatedBy: string | null
): void {
  const current = getWebSearchConfig();
  const baseUrl = input.baseUrl.trim();
  if (baseUrl) {
    let url: URL;
    try { url = new URL(baseUrl); } catch { throw new Error('搜索服务地址必须是完整的 HTTP/HTTPS URL'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('搜索服务地址必须是无账号密码的 HTTP/HTTPS URL');
    }
  }
  // apiKey 留空 = 保留旧 Key；传 '__clear__' 表示清除
  let apiKeyEncrypted = current.apiKeyEncrypted;
  if (input.apiKey === '__clear__') {
    apiKeyEncrypted = null;
  } else if (input.apiKey?.trim()) {
    apiKeyEncrypted = encryptSecret(input.apiKey.trim());
  }
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(
    SETTINGS_KEY,
    JSON.stringify({ enabled: Boolean(input.enabled), baseUrl, apiKeyEncrypted }),
    new Date().toISOString(),
    updatedBy
  );
}

type ProviderHit = { title?: string; name?: string; url?: string; content?: string; snippet?: string; summary?: string };
type ProviderPayload = {
  results?: ProviderHit[];
  data?: ProviderHit[] | { webPages?: { value?: ProviderHit[] } };
};

function normalizeHits(payload: ProviderPayload): WebSearchHit[] {
  const list = Array.isArray(payload.results) ? payload.results
    : Array.isArray(payload.data) ? payload.data
    : payload.data?.webPages?.value;
  if (!Array.isArray(list)) throw new Error('搜索 API 返回格式不受支持');
  const hits: WebSearchHit[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const title = String(item.title ?? item.name ?? '').trim();
    const url = String(item.url ?? '').trim();
    const snippet = String(item.content ?? item.summary ?? item.snippet ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 300);
    if (!url) continue;
    hits.push({ title: title || url, url, snippet });
  }
  return hits;
}

/** 执行全网搜索；未配置抛错由调用方转为工具结果 */
export async function webSearch(query: string, limit = 6, signal?: AbortSignal): Promise<WebSearchHit[]> {
  const cfg = getWebSearchConfig();
  const apiKey = decryptSecret(cfg.apiKeyEncrypted)?.trim();
  if (!cfg.enabled || !cfg.baseUrl || !apiKey) {
    throw new Error('请到平台管理 → AI 问答 配置搜索服务（接口地址、API Key 和启用开关）');
  }
  const count = Math.min(10, Math.max(1, Number.isFinite(limit) ? Math.floor(limit) : 6));
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 10_000);
  try {
    const isBocha = new URL(cfg.baseUrl).hostname === 'api.bochaai.com';
    const res = await fetch(cfg.baseUrl, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(isBocha
        ? { query, count, summary: true }
        : { query, max_results: count, include_answer: false }),
      signal: controller.signal,
    });
    if (!res.ok) {
      await res.body?.cancel();
      // 不把上游响应体回显到聊天：部分供应商会在报错中包含请求凭据。
      throw new Error(`搜索 API 请求失败 (${res.status})`);
    }
    const json = (await res.json()) as ProviderPayload;
    return normalizeHits(json).slice(0, count);
  } catch (error) {
    if (signal?.aborted) throw new Error('已停止');
    if (controller.signal.aborted) throw new Error('搜索服务响应超时（10 秒）');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}
