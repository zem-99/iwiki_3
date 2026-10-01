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
  /** 结果来源：provider=付费 API；sogou=搜狗、so360=360 搜索（免费抓取兜底） */
  via?: 'provider' | 'sogou' | 'so360';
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

/**
 * 付费 API 未配置时，是否允许用免费搜索引擎抓取兜底。
 *
 * 例外：管理员**配置过**搜索服务却显式关掉（enabled=false 且有地址/Key）时不兜底——
 * 那是明确的「不要联网」，不能偷偷换成抓取；从没配置过（默认状态）则允许，
 * 否则「未配置」就等于「联网能力不存在」，而实际上 Bing/搜狗/百度 抓取就够用。
 */
export function isFreeSearchFallbackAllowed(): boolean {
  const cfg = getWebSearchConfig();
  const hasProvider = Boolean(cfg.baseUrl) && Boolean(decryptSecret(cfg.apiKeyEncrypted)?.trim());
  return !(hasProvider && !cfg.enabled);
}

/** 抓取用的浏览器 UA（三家引擎都按桌面浏览器返回桌面版结果页） */
const SCRAPE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** 统一的抓取请求：8 秒超时 + 跟随重定向 + 桌面 UA；顺带把 cookie 带回来 */
async function fetchSearchHtml(url: string, signal?: AbortSignal): Promise<{ html: string; cookie: string }> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 8_000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': SCRAPE_UA, 'Accept-Language': 'zh-CN,zh;q=0.9', Accept: 'text/html' },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`搜索结果页请求失败 (${res.status})`);
    // 跳转链接（/link?…）要求同一会话：没 cookie 会被打回首页
    const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
    return { html: await res.text(), cookie };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (controller.signal.aborted) throw new Error('免费搜索响应超时（8 秒）');
    throw error instanceof Error ? error : new Error('免费搜索失败');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

/** 剥标签取纯文本（结果页里标题/摘要是 HTML 片段） */
function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 搜狗 / 百度 的结果链接是跳转地址（/link?url=…），需要跟随一次重定向拿真实地址。
 * 拿不到（风控页、JS 跳转）就退回跳转地址本身——至少还能打开。
 */
async function resolveRedirectTarget(
  url: string,
  ctx: { cookie?: string; referer?: string } = {},
  signal?: AbortSignal
): Promise<string> {
  const headers: Record<string, string> = { 'User-Agent': SCRAPE_UA };
  if (ctx.cookie) headers.Cookie = ctx.cookie;
  if (ctx.referer) headers.Referer = ctx.referer;
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'manual', headers, signal });
    const location = res.headers.get('location');
    if (location && /^https?:\/\//i.test(location)) {
      if (res.body) await res.body.cancel().catch(() => undefined);
      return location;
    }
    const body = await res.text().catch(() => '');
    /*
     * 搜狗/360 的跳转页不是 302，而是正文里带跳转脚本：
     *   <script>window.location.replace("https://目标")</script>
     *   <META http-equiv="refresh" content="0;URL='https://目标'">
     * 只认这几种明确的跳转写法，避免把页面里的图片/统计地址当成目标。
     */
    const patterns = [
      /location\.(?:replace|href\s*=)\s*\(?\s*["'](https?:\/\/[^"']+)["']/i,
      /http-equiv=["']refresh["'][^>]*URL=['"]?(https?:\/\/[^"'\s>]+)/i,
    ];
    for (const pattern of patterns) {
      const target = body.match(pattern)?.[1];
      if (target && !/\/\/(www\.)?(sogou|so)\.com\//i.test(target)) return target;
    }
  } catch {
    /* 解析失败就用原地址（点开仍能在浏览器里跳转） */
  }
  return url;
}

/**
 * 免费引擎抓取（无需任何 API Key）：搜狗 → 360 搜索 依次尝试，够条数即止。
 *
 * 为什么是这两家（2026-10-01 在生产同网段实测）：
 * - 必应（cn.bing.com / www.bing.com）对该服务器 IP 返回的是与查询无关的缓存页，
 *   拿到结果反而更糟；百度直接返「安全验证」页；360 与搜狗正常且结果相关。
 * - 两家结果里给的都是跳转链接（/link?url=… 、/link?m=…），跟随一次重定向取真实地址；
 *   拿不到（风控/JS 跳转）就退回跳转地址本身，至少还能打开。
 *
 * 单家失败不影响另一家；全部失败时抛错，由工具层给模型「联网暂不可用」的降级提示。
 */
async function scrapeSogouSearch(query: string, limit: number, signal?: AbortSignal): Promise<WebSearchHit[]> {
  const url = `https://www.sogou.com/web?query=${encodeURIComponent(query)}`;
  const { html, cookie } = await fetchSearchHtml(url, signal);
  const hits: WebSearchHit[] = [];
  for (const block of html.split(/<div class="vrwrap"/).slice(1)) {
    const link = block.slice(0, 4000).match(/<h3[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    let href = link[1]!.replace(/&amp;/g, '&');
    if (href.startsWith('/')) href = `https://www.sogou.com${href}`;
    if (!/^https?:\/\//.test(href)) continue;
    if (href.includes('sogou.com/link')) href = await resolveRedirectTarget(href, { cookie, referer: url }, signal);
    const title = stripTags(link[2] ?? '') || href;
    const snippet = stripTags(
      block.match(/<div class="(?:str_info|text-layout|fz-mid|space-txt)[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1]
      ?? block.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1]
      ?? ''
    ).slice(0, 300);
    hits.push({ title, url: href, snippet, via: 'sogou' });
    if (hits.length >= limit) break;
  }
  return hits;
}

/** 360 搜索：结果块 .res-list，标题在 h3 > a（href 是 www.so.com/link?m=… 跳转地址） */
async function scrapeSo360Search(query: string, limit: number, signal?: AbortSignal): Promise<WebSearchHit[]> {
  const url = `https://www.so.com/s?q=${encodeURIComponent(query)}&rn=${Math.max(10, limit)}`;
  const { html, cookie } = await fetchSearchHtml(url, signal);
  const hits: WebSearchHit[] = [];
  for (const block of html.split(/<li class="res-list/).slice(1)) {
    const link = block.slice(0, 4000).match(/<h3[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    let href = link[1]!.replace(/&amp;/g, '&');
    if (href.startsWith('/')) href = `https://www.so.com${href}`;
    if (!/^https?:\/\//.test(href)) continue;
    if (href.includes('so.com/link')) href = await resolveRedirectTarget(href, { cookie, referer: url }, signal);
    const title = stripTags(link[2] ?? '') || href;
    const snippet = stripTags(
      block.match(/<p class="res-desc"[^>]*>([\s\S]*?)<\/p>/)?.[1]
      ?? block.match(/<div class="res-desc"[^>]*>([\s\S]*?)<\/div>/)?.[1]
      ?? ''
    ).slice(0, 300);
    hits.push({ title, url: href, snippet, via: 'so360' });
    if (hits.length >= limit) break;
  }
  return hits;
}

/** 免费引擎依次兜底：搜狗 → 360 搜索；按 URL 去重后返回 */
export async function scrapeFreeSearch(query: string, limit: number, signal?: AbortSignal): Promise<WebSearchHit[]> {
  const engines: { name: string; run: (q: string, n: number, sig?: AbortSignal) => Promise<WebSearchHit[]> }[] = [
    { name: 'sogou', run: scrapeSogouSearch },
    { name: 'so360', run: scrapeSo360Search },
  ];
  const merged: WebSearchHit[] = [];
  const seen = new Set<string>();
  let lastError: Error | null = null;
  for (const engine of engines) {
    if (signal?.aborted) break;
    try {
      const hits = await engine.run(query, limit, signal);
      for (const hit of hits) {
        const key = hit.url.replace(/[#?].*$/, '');
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(hit);
        if (merged.length >= limit) return merged;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error instanceof Error ? error : new Error(String(error));
      console.warn(`[web-search] ${engine.name} 抓取失败：`, lastError.message);
    }
  }
  if (!merged.length && lastError) throw lastError;
  return merged;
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

  // 未配置 / 付费失败 / 空结果 → 免费引擎抓取兜底（搜狗 → 360 搜索，无需 Key）
  if (!isFreeSearchFallbackAllowed()) return [];
  return scrapeFreeSearch(query, count, signal);
}
