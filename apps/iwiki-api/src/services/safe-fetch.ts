import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';

/**
 * 服务端「安全抓取」公共设施（SSRF 防护）。
 *
 * 从 url-fetch.ts 抽出：那边是 fetch_url 工具的网页抓取，这里给图片抓取（read_image /
 * 用户附图）复用同一套校验，避免两处实现各写一份 DNS 复检。
 *
 * 约束：
 * - 仅 http/https，拒绝 userinfo；
 * - 每一跳（含重定向）都重新做 DNS 解析校验，拒绝回环/内网/链路本地/保留网段；
 * - 手动跟随重定向，不用 fetch 自动 redirect（自动跟随不复查目标）。
 */

export const SAFE_FETCH_UA = 'iWiki-AgentBot/1.0 (+https://iwiki.ssemarket.cn)';

export class FetchUrlError extends Error {
  readonly reason: 'invalid_url' | 'private_address' | 'timeout' | 'unsupported_type' | 'too_large' | 'http_error' | 'fetch_failed';
  constructor(reason: FetchUrlError['reason'], message: string) {
    super(message);
    this.reason = reason;
  }
}

/** IP 是否为内网/保留段（SSRF 拒绝范围） */
export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 172 && b! >= 16 && b! <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b! >= 64 && b! <= 127) return true; // CGNAT
    return false;
  }
  if (v === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe80')) return true; // link-local
    if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true; // fc00::/7 unique local
    if (lower.startsWith('::ffff:')) return isPrivateIp(lower.slice(7)); // IPv4-mapped
    return false;
  }
  return true; // 解析失败一律拒绝
}

/** 主机是否允许访问：IP 字面量直接判，域名解析后逐个地址判 */
export async function assertHostAllowed(hostname: string): Promise<void> {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new FetchUrlError('private_address', '拒绝访问内网地址');
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new FetchUrlError('private_address', '拒绝访问内网地址');
    return;
  }
  let addrs: { address: string }[];
  try {
    addrs = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new FetchUrlError('invalid_url', `域名解析失败：${host}`);
  }
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
    throw new FetchUrlError('private_address', '拒绝访问内网地址');
  }
}

export function assertUrlAllowed(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new FetchUrlError('invalid_url', 'URL 格式无效');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new FetchUrlError('invalid_url', '仅支持 http/https 链接');
  }
  if (u.username || u.password) {
    throw new FetchUrlError('invalid_url', '不支持带账号密码的 URL');
  }
  if (!u.hostname) {
    throw new FetchUrlError('invalid_url', 'URL 缺少主机名');
  }
  return u;
}

/** 抓取单跳（手动 redirect），整链超时由外层 signal 控制 */
export async function fetchOnce(url: URL, signal: AbortSignal, accept?: string): Promise<Response> {
  try {
    return await fetch(url, {
      redirect: 'manual',
      signal,
      headers: {
        'user-agent': SAFE_FETCH_UA,
        accept: accept ?? 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5,*/*;q=0.1',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.6',
      },
    });
  } catch (e) {
    if (signal.aborted) {
      throw new FetchUrlError('timeout', '抓取超时');
    }
    throw new FetchUrlError('fetch_failed', `网络请求失败：${e instanceof Error ? e.message : '未知错误'}`);
  }
}

export type FetchBinaryResult = {
  url: string;
  finalUrl: string;
  bytes: Buffer;
  contentType: string;
};

/**
 * 抓取公网二进制（图片用）：逐跳 SSRF 复检 + 体积上限，mime 前缀不匹配直接拒绝。
 * SVG 一律拒绝：它可携带脚本，内嵌成 data URL 后有 XSS 面，视觉模型也基本不支持。
 */
export async function fetchPublicBinary(
  rawUrl: string,
  opts: {
    signal?: AbortSignal;
    maxBytes: number;
    timeoutMs: number;
    maxRedirects?: number;
    mimePrefix: string;
  }
): Promise<FetchBinaryResult> {
  const maxRedirects = opts.maxRedirects ?? 3;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  const abortExternal = () => controller.abort();
  opts.signal?.addEventListener('abort', abortExternal, { once: true });
  try {
    let current = assertUrlAllowed(rawUrl.trim());
    for (let hop = 0; ; hop += 1) {
      await assertHostAllowed(current.hostname);
      const res = await fetchOnce(current, controller.signal, `${opts.mimePrefix}*,*/*;q=0.1`);

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) throw new FetchUrlError('http_error', `目标返回 ${res.status} 且无重定向地址`);
        if (hop >= maxRedirects) throw new FetchUrlError('http_error', '重定向次数过多（>3 跳）');
        current = assertUrlAllowed(new URL(location, current).toString());
        continue;
      }
      if (!res.ok) throw new FetchUrlError('http_error', `目标返回 HTTP ${res.status}`);

      const contentType = (res.headers.get('content-type') ?? '').toLowerCase().split(';')[0]!.trim();
      if (!contentType.startsWith(opts.mimePrefix) || contentType.includes('svg')) {
        throw new FetchUrlError('unsupported_type', `仅支持图片内容（收到 ${contentType || '未知类型'}）`);
      }

      const reader = res.body?.getReader();
      if (!reader) throw new FetchUrlError('fetch_failed', '响应无内容');
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > opts.maxBytes) {
          void reader.cancel();
          throw new FetchUrlError('too_large', `图片超过 ${Math.round(opts.maxBytes / 1024 / 1024)}MB，已中止`);
        }
        chunks.push(value);
      }
      return {
        url: rawUrl.trim(),
        finalUrl: current.toString(),
        bytes: Buffer.concat(chunks.map((c) => Buffer.from(c))),
        contentType,
      };
    }
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', abortExternal);
  }
}
