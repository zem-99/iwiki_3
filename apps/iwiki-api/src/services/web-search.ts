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
  /** 结果来源引擎：provider=付费 API；bing=免费抓取兜底 */
  via?: 'provider' | 'bing';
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

/** 廉价兜底：抓取 Bing（国内版）搜索结果页解析标题/链接/摘要——无需 API Key */
async function scrapeBingSearch(query: string, limit: number, signal?: AbortSignal): Promise<WebSearchHit[]> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 8_000);
  try {
    const url = `https://cn.bing.com/search?q=${encodeURIComponent(query)}&count=${Math.max(10, limit)}&mkt=zh-CN`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        Accept: 'text/html',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Bing 结果页请求失败 (${res.status})`);
    const html = await res.text();

    const hits: WebSearchHit[] = [];
    const strip = (s: string) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const blockRe = /<li class="b_algo"[\s\S]*?<\/li>/g;
    for (const block of html.match(blockRe) ?? []) {
      const link = block.match(/<h2[^>]*><a[^>]+href="(http[^"]+)"[^>]*>([\s\S]*?)<\/a><\/h2>/);
      if (!link) continue;
      const href = link[1]!.replace(/&amp;/g, '&');
      if (!/^https?:\/\//.test(href)) continue;
      const title = strip(link[2] ?? '') || href;
      const snippet = strip(block.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? '').slice(0, 300);
      hits.push({ title, url: href, snippet, via: 'bing' });
      if (hits.length >= limit) break;
    }
    return hits;
  } catch (error) {
    if (signal?.aborted || controller.signal.aborted) throw new Error('免费搜索响应超时（8 秒）');
    throw error instanceof Error ? error : new Error('免费搜索失败');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

/** 执行全网搜索：已配置付费 API 用之；未配置（或付费失败）时自动降级为 Bing 抓取兜底 */
export async function webSearch(query: string, limit = 6, signal?: AbortSignal): Promise<WebSearchHit[]> {
  const cfg = getWebSearchConfig();
  const apiKey = decryptSecret(cfg.apiKeyEncrypted)?.trim();
  const count = Math.min(10, Math.max(1, Number.isFinite(limit) ? Math.floor(limit) : 6));

  if (cfg.enabled && cfg.baseUrl && apiKey) {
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
      const hits = normalizeHits(json).slice(0, count);
      if (hits.length) return hits.map((h) => ({ ...h, via: 'provider' as const }));
      // 付费端点返回空（配额/风控等）→ 降级 Bing 兜底
    } catch (error) {
      if (signal?.aborted) throw new Error('已停止');
      if (controller.signal.aborted) throw new Error('搜索服务响应超时（10 秒）');
      // 付费搜索失败不直接抛：降级免费引擎，保证 Agent 链路可用
      console.warn('[web-search] 付费搜索失败，降级 Bing 抓取：', error instanceof Error ? error.message : error);
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }
  }

  // 未配置 / 付费失败 / 空结果 → Bing 抓取兜底（廉价引擎，无需 Key）
  return scrapeBingSearch(query, count, signal);
}
