import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';

/**
 * fetch_url 工具的服务端抓取实现。
 *
 * 安全约束（SSRF 防护）：
 * - 仅 http/https，拒绝 userinfo；
 * - 每一跳（含重定向）都重新做 DNS 解析校验，拒绝回环/内网/链路本地/保留网段；
 * - 手动跟随重定向（≤3 跳），不用 fetch 自动 redirect（自动跟随不复查目标）；
 * - 全程 10s 超时 + 响应体 2MB 上限。
 *
 * 提取约束：不引第三方依赖，内置轻量 HTML → Markdown（标题/列表/链接/段落/代码），
 * 正文 2 万字符截断。
 */

export const FETCH_URL_TIMEOUT_MS = 10_000;
export const FETCH_URL_MAX_BYTES = 2 * 1024 * 1024;
export const FETCH_URL_MAX_CHARS = 20_000;
const FETCH_URL_MAX_REDIRECTS = 3;
const UA = 'iWiki-AgentBot/1.0 (+https://iwiki.ssemarket.cn)';

export type FetchUrlResult = {
  url: string;
  finalUrl: string;
  title: string;
  content: string;
  truncated: boolean;
  fetchedBytes: number;
  contentType: string;
};

export class FetchUrlError extends Error {
  readonly reason: 'invalid_url' | 'private_address' | 'timeout' | 'unsupported_type' | 'too_large' | 'http_error' | 'fetch_failed';
  constructor(reason: FetchUrlError['reason'], message: string) {
    super(message);
    this.reason = reason;
  }
}

/** IP 是否为内网/保留段（SSRF 拒绝范围） */
function isPrivateIp(ip: string): boolean {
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
async function assertHostAllowed(hostname: string): Promise<void> {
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

function assertUrlAllowed(raw: string): URL {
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
async function fetchOnce(url: URL, signal: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, {
      redirect: 'manual',
      signal,
      headers: {
        'user-agent': UA,
        accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5,*/*;q=0.1',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.6',
      },
    });
  } catch (e) {
    if (signal.aborted) {
      throw new FetchUrlError('timeout', `抓取超时（${FETCH_URL_TIMEOUT_MS / 1000} 秒）`);
    }
    throw new FetchUrlError('fetch_failed', `网络请求失败：${e instanceof Error ? e.message : '未知错误'}`);
  }
}

/** 抓取 URL 正文（含 SSRF 校验、重定向、超时、体积上限）；type=raw 返回原始文本 */
export async function fetchUrlText(rawUrl: string, signal?: AbortSignal): Promise<FetchUrlResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_URL_TIMEOUT_MS);
  const abortExternal = () => controller.abort();
  signal?.addEventListener('abort', abortExternal, { once: true });
  try {
    let current = assertUrlAllowed(rawUrl.trim());
    for (let hop = 0; ; hop++) {
      await assertHostAllowed(current.hostname);
      const res = await fetchOnce(current, controller.signal);

      // 重定向：逐跳复检（SSRF 不能只查首跳）
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new FetchUrlError('http_error', `目标返回 ${res.status} 且无重定向地址`);
        if (hop >= FETCH_URL_MAX_REDIRECTS) {
          throw new FetchUrlError('http_error', '重定向次数过多（>3 跳）');
        }
        const next = assertUrlAllowed(new URL(loc, current).toString());
        if (next.protocol !== current.protocol && next.protocol !== 'https:' && next.protocol !== 'http:') {
          throw new FetchUrlError('invalid_url', '重定向到了不支持的协议');
        }
        current = next;
        continue;
      }

      if (!res.ok) {
        throw new FetchUrlError('http_error', `目标返回 HTTP ${res.status}`);
      }

      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      const isHtml = contentType.includes('text/html') || contentType.includes('xhtml');
      const isPlain = contentType.includes('text/plain') && !contentType.includes('html');
      if (!isHtml && !isPlain) {
        throw new FetchUrlError('unsupported_type', `暂不支持该类型（${contentType.split(';')[0] || '未知'}）；仅支持网页文本内容`);
      }

      // 体积上限：边读边累计，超限即断
      const reader = res.body?.getReader();
      if (!reader) throw new FetchUrlError('fetch_failed', '响应无内容');
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > FETCH_URL_MAX_BYTES) {
          void reader.cancel();
          throw new FetchUrlError('too_large', '页面超过 2MB，已中止抓取');
        }
        chunks.push(value);
      }
      const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      const text = buf.toString('utf8');
      const title = isPlain ? '' : extractTitle(text);
      const content = isPlain
        ? text.replace(/\r\n/g, '\n').trim()
        : htmlToMarkdown(text);
      const truncated = content.length > FETCH_URL_MAX_CHARS;
      return {
        url: rawUrl.trim(),
        finalUrl: current.toString(),
        title,
        content: truncated ? `${content.slice(0, FETCH_URL_MAX_CHARS)}\n…(已截断)` : content,
        truncated,
        fetchedBytes: total,
        contentType,
      };
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abortExternal);
  }
}

function extractTitle(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decodeEntities(m[1]!.trim()).slice(0, 200) : '';
}

/* ------------------------------------------------------------------ */
/* 轻量 HTML → Markdown（无第三方依赖；覆盖常规文章页足够）              */
/* ------------------------------------------------------------------ */

const BLOCK_CLOSE = /<\/(p|div|section|article|li|ul|ol|blockquote|pre|h[1-6]|tr|table|br|hr)>/gi;

export function htmlToMarkdown(html: string): string {
  // 1) 摘出代码块（先保护，避免内部标签被当 HTML 处理）
  const codeBlocks: string[] = [];
  let work = html.replace(/<pre[^>]*>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>|<pre[^>]*>([\s\S]*?)<\/pre>/gi,
    (_m, a, b) => {
      const body = a ?? b ?? '';
      codeBlocks.push('\n```\n' + decodeEntities(stripTags(body)).replace(/\n{3,}/g, '\n\n').trim() + '\n```\n');
      return ` CODE${codeBlocks.length - 1} `;
    });

  // 2) 剥离不进正文的结构与资源
  work = work
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|iframe|object|embed|template|form|button|input|select|textarea|video|audio|canvas|picture|source|nav|footer|aside|header)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|noscript|svg|iframe|object|embed|template|form|button|input|select|textarea|video|audio|canvas|picture|source|nav|footer|aside|header)\b[^>]*\/?>/gi, '')
    .replace(/<link\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*>/gi, '');

  // 3) 转换行内与列表结构
  work = work
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_m, href: string, inner: string) => {
        const text = stripTags(inner).replace(/\s+/g, ' ').trim();
        if (!text) return '';
        try {
          const abs = new URL(href, 'https://x.invalid').toString();
          return `[${text}](${abs})`;
        } catch {
          return text;
        }
      })
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, (_m, s) => `\n\n# ${inline(s)}\n\n`)
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, (_m, s) => `\n\n## ${inline(s)}\n\n`)
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, (_m, s) => `\n\n### ${inline(s)}\n\n`)
    .replace(/<h[4-6]\b[^>]*>([\s\S]*?)<\/h[4-6]>/gi, (_m, s) => `\n\n#### ${inline(s)}\n\n`)
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, s) => `\n- ${inline(s)}`)
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, s) => `**${inline(s)}**`)
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, s) => `*${inline(s)}*`)
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, s) => `\`${decodeEntities(stripTags(s)).trim()}\``)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '\n\n---\n\n');

  // 4) 块级结束符 → 换行；去余下标签；解实体；收敛空白
  work = work
    .replace(BLOCK_CLOSE, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/ CODE(\d+) /g, (_m, i) => codeBlocks[Number(i)] ?? '');

  // 5) 去广告残留：常见 class/id 已随结构剥掉，这里收敛纯噪声行
  const lines = decodeEntities(work)
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter((l, i, arr) => l.length > 0 || (i > 0 && arr[i - 1] !== ''));
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function inline(html: string): string {
  return decodeEntities(stripTags(html)).replace(/\s+/g, ' ').trim();
}

function stripTags(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, ' ');
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  middot: '·', laquo: '«', raquo: '»', deg: '°', plusmn: '±', times: '×', divide: '÷',
};

function decodeEntities(s: string): string {
  const safeCodePoint = (n: number) => {
    try {
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    } catch {
      return '';
    }
  };
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => safeCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
}
