import AdmZip from 'adm-zip';

/**
 * MinerU V1 HTTP Tasks 客户端（创建、上传、轮询、结果）。
 * 只识别服务返回的 task_id、状态与上传/下载链接；仅向 API 同源地址附加鉴权令牌，
 * 上传与结果链接必须落在允许的服务来源内，重定向逐跳复核来源。
 */
export type MineruOcrConfig = {
  baseUrl: string;
  apiKey?: string;
  allowedOrigins?: string[];
  ocrMode?: 'auto' | 'ocr' | 'txt';
  tier?: string;
  requestTimeoutMs?: number;
  taskTimeoutMs?: number;
  pollIntervalMs?: number;
  /** 参与缓存键的引擎/模型版本；未配置时以健康检查版本或 'unversioned' 兜底。 */
  modelVersion?: string;
};

export type OcrSubmitInput = { name: string; bytes: Buffer; sha256: string };
export type OcrPollResult =
  | { status: 'pending' }
  | { status: 'completed'; text: string }
  | { status: 'failed'; errorCode: string };

const MAX_JSON_BYTES = 4 * 1024 * 1024;
const MAX_RESULT_BYTES = 64 * 1024 * 1024;
const MAX_REDIRECTS = 6;
const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);

async function readBounded(response:Response,limit:number):Promise<Buffer>{
  const declared=response.headers.get('content-length');
  if(declared&&/^\d+$/.test(declared)&&Number(declared)>limit){await response.body?.cancel();throw new OcrProviderError('OCR 响应超出读取上限','SERVICE_ERROR',false);}
  const reader=response.body?.getReader();if(!reader)return Buffer.alloc(0);
  const chunks:Buffer[]=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw new OcrProviderError('OCR 响应超出读取上限','SERVICE_ERROR',false);}chunks.push(Buffer.from(value));}}
  finally{reader.releaseLock();}
  return Buffer.concat(chunks,size);
}

export class OcrProviderError extends Error {
  constructor(message: string, readonly errorCode: 'UNAVAILABLE' | 'SERVICE_ERROR' | 'TIMEOUT' | 'VALIDATION', readonly retryable: boolean, readonly httpStatus?: number) {
    super(message);
  }
}

function originOf(value: string): string {
  const url = new URL(value);
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.username || url.password) throw new OcrProviderError('OCR 服务地址必须是不含内嵌凭据的 http(s) URL', 'VALIDATION', false);
  return url.origin.toLowerCase();
}

function assertBoundedHeaders(headers: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (typeof name !== 'string' || typeof value !== 'string' || /[\r\n]/.test(name + value)) throw new OcrProviderError('服务返回的请求头非法', 'SERVICE_ERROR', false);
    result[name] = value;
  }
  return result;
}

export function createMineruOcrProvider(config: MineruOcrConfig) {
  const base = config.baseUrl.trim().replace(/\/+$/, '');
  const serviceOrigin = originOf(base);
  const allowed = new Set([serviceOrigin, ...(config.allowedOrigins ?? []).map(value => originOf(value))]);
  const requestTimeoutMs = config.requestTimeoutMs ?? 30000;
  const taskTimeoutMs = config.taskTimeoutMs ?? 20 * 60000;
  const pollIntervalMs = config.pollIntervalMs ?? 2000;
  const ocrMode = config.ocrMode ?? 'ocr';
  if(!['auto','ocr','txt'].includes(ocrMode))throw new OcrProviderError('OCR 模式必须为 auto/ocr/txt','VALIDATION',false);
  let cachedVersion: string | null = null;

  function resolve(url: string): string {
    let resolved: URL;
    try { resolved = new URL(url, base + '/'); } catch { throw new OcrProviderError('OCR 服务返回了无法解析的链接', 'SERVICE_ERROR', false); }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') throw new OcrProviderError('OCR 链接协议不允许', 'SERVICE_ERROR', false);
    if(resolved.username||resolved.password)throw new OcrProviderError('OCR 链接不能含内嵌凭据','SERVICE_ERROR',false);
    if (!allowed.has(resolved.origin.toLowerCase())) throw new OcrProviderError('OCR 上传或结果链接超出允许的服务来源', 'SERVICE_ERROR', false);
    return resolved.toString();
  }

  function headersFor(url: string, extra?: Record<string, string>): Record<string, string> {
    const headers = { ...assertBoundedHeaders(extra ?? {}) };
    if (config.apiKey && originOf(url) === serviceOrigin && !Object.keys(headers).some(name => name.toLowerCase() === 'authorization')) headers['Authorization'] = `Bearer ${config.apiKey}`;
    return headers;
  }

  async function request(method: string, url: string, init?: { headers?: Record<string, string>; body?: BodyInit; length?: number; timeoutMs?: number }): Promise<Response> {
    let currentUrl=resolve(url),extra=init?.headers;
    for(let hops=0;;hops++){
      const headers=headersFor(currentUrl,extra);
      if(init?.length!==undefined){for(const name of Object.keys(headers))if(name.toLowerCase()==='content-length')delete headers[name];headers['Content-Length']=String(init.length);}
      let response:Response;
      try{response=await fetch(currentUrl,{method,headers,body:init?.body,redirect:'manual',signal:AbortSignal.timeout(init?.timeoutMs??requestTimeoutMs),duplex:'half'} as RequestInit);}
      catch(error){const aborted=error instanceof Error&&['TimeoutError','AbortError'].includes(error.name);throw new OcrProviderError('OCR 服务连接失败',aborted?'TIMEOUT':'UNAVAILABLE',true);}
      if(response.status<300||response.status>=400)return response;
      const location=response.headers.get('location');await response.body?.cancel();
      if(!location||hops>=MAX_REDIRECTS)throw new OcrProviderError('OCR 链接重定向过多或缺失','SERVICE_ERROR',false);
      if(!['GET','HEAD'].includes(method)&&![307,308].includes(response.status))throw new OcrProviderError('OCR 写请求拒绝改变方法的重定向','SERVICE_ERROR',false);
      const next=resolve(new URL(location,currentUrl).toString());
      // Signed headers belong to their original origin; regenerate only our own same-origin API credential.
      if(new URL(next).origin!==new URL(currentUrl).origin)extra=undefined;
      currentUrl=next;
    }
  }

  async function jsonRequest(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
    const response = await request(method, base + path, { headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!(response.status === 200 || response.status === 202)) {
      let detail = '';
      try {
        const payload = JSON.parse((await readBounded(response,MAX_JSON_BYTES)).toString('utf8')) as { error?: { code?: unknown; message?: unknown } };
        if (payload?.error && typeof payload.error === 'object') detail = `: ${String(payload.error.code ?? 'request_failed')}: ${String(payload.error.message ?? '')}`;
      } catch { /* 有界错误正文以外不再读取 */ }
      throw new OcrProviderError(`OCR 服务 HTTP ${response.status}${detail}`, 'SERVICE_ERROR', RETRYABLE.has(response.status), response.status);
    }
    const text = (await readBounded(response,MAX_JSON_BYTES)).toString('utf8');
    let payload: unknown;
    try { payload = JSON.parse(text); } catch { throw new OcrProviderError('OCR 任务响应不是合法 JSON', 'SERVICE_ERROR', false); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new OcrProviderError('OCR 任务响应必须是 JSON 对象', 'SERVICE_ERROR', false);
    return payload as Record<string, unknown>;
  }

  function parseTask(payload: Record<string, unknown>): { taskId: string; status: string; files: Array<Record<string, unknown>> } {
    const taskId = payload.task_id;
    if (typeof taskId !== 'string' || !taskId || taskId.includes('/')) throw new OcrProviderError('OCR 任务缺少有效 task_id', 'SERVICE_ERROR', false);
    const files = payload.files;
    if (!Array.isArray(files) || files.length !== 1 || !files.every(item => item && typeof item === 'object' && !Array.isArray(item))) throw new OcrProviderError('OCR 任务文件清单不符', 'SERVICE_ERROR', false);
    const file = files[0] as Record<string, unknown>;
    if (typeof file.file_id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(file.file_id)) throw new OcrProviderError('OCR 任务缺少有效 file_id', 'SERVICE_ERROR', false);
    if (typeof file.status !== 'string') throw new OcrProviderError('OCR 任务缺少文件状态', 'SERVICE_ERROR', false);
    return { taskId, status: String(payload.status ?? file.status), files: files as Array<Record<string, unknown>> };
  }

  async function putOnce(payload: Record<string, unknown>, input: OcrSubmitInput): Promise<void> {
    const file = (payload.files as Array<Record<string, unknown>>)[0];
    const link = file.upload;
    if (file.status !== 'waiting-file' || payload.status === 'failed' || payload.status === 'canceled') return;
    if (!link || typeof link !== 'object') return;
    const descriptor = link as { url: unknown; headers: unknown; expires_at?: unknown };
    if (typeof descriptor.url !== 'string' || !descriptor.url || !descriptor.headers || typeof descriptor.headers !== 'object') throw new OcrProviderError('OCR 上传链接描述不完整', 'SERVICE_ERROR', false);
    const headers = assertBoundedHeaders(descriptor.headers as Record<string, unknown>);
    const response = await request('PUT', descriptor.url, { headers, body: new Uint8Array(input.bytes), length: input.bytes.length });
    if (!(response.status >= 200 && response.status < 300)) throw new OcrProviderError(`OCR 文件上传被拒绝: HTTP ${response.status}`, 'SERVICE_ERROR', RETRYABLE.has(response.status) || [403, 410].includes(response.status), response.status);
  }

  /** 上传后确认已离开 waiting-file；请求可能已落盘但响应丢失时，先查状态再决定是否重传。 */
  async function uploadWithRetry(taskId: string, input: OcrSubmitInput): Promise<void> {
    let payload = await jsonRequest('GET', `/v1/tasks/${encodeURIComponent(taskId)}`);
    let attempts=0;const deadline=Date.now()+taskTimeoutMs;
    while(Date.now()<deadline){
      if(parseTask(payload).taskId!==taskId)throw new OcrProviderError('OCR 任务标识不符','SERVICE_ERROR',false);
      const file = (parseTask(payload).files)[0];
      if (file.status !== 'waiting-file') return;
      if(file.upload){
        if(attempts++>=3)throw new OcrProviderError('OCR 文件上传重试次数超限','SERVICE_ERROR',false);
        try{await putOnce(payload,input);}catch(error){if(!(error instanceof OcrProviderError)||(!error.retryable&&![403,410].includes(error.httpStatus??0)))throw error;}
      }
      await new Promise(resolve=>setTimeout(resolve,pollIntervalMs));
      payload = await jsonRequest('GET', `/v1/tasks/${encodeURIComponent(taskId)}`);
    }
    throw new OcrProviderError('OCR 文件准备超时','TIMEOUT',false);
  }

  async function fetchResultText(taskId: string, payload: Record<string, unknown>): Promise<string> {
    const file = (payload.files as Array<Record<string, unknown>>)[0];
    const resultUrl = file.result_url;
    if (typeof resultUrl !== 'string' || !resultUrl) throw new OcrProviderError('已完成文件缺少结果链接', 'SERVICE_ERROR', false);
    const response = await request('GET', resultUrl);
    if (response.status !== 200) throw new OcrProviderError(`OCR 结果下载失败: HTTP ${response.status}`, 'SERVICE_ERROR', RETRYABLE.has(response.status), response.status);
    const buffer = await readBounded(response,MAX_RESULT_BYTES);
    // We request default output, which is a ZIP. HTML may be a proxy login/error page.
    if (buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b) {
      const archive = new AdmZip(buffer);
      const entries=archive.getEntries();
      if(entries.length>2000)throw new OcrProviderError('OCR 结果文件数超出上限','SERVICE_ERROR',false);
      const markdowns = entries.filter(entry => !entry.isDirectory && /\.md$/i.test(entry.entryName)).sort((a, b) => b.header.size - a.header.size);
      if (!markdowns.length) throw new OcrProviderError('OCR 结果压缩包中没有 markdown 产物', 'SERVICE_ERROR', false);
      let total = 0;
      for (const entry of entries) { total += entry.header.size; if (total > MAX_RESULT_BYTES) throw new OcrProviderError('OCR 结果压缩包超出读取上限', 'SERVICE_ERROR', false); }
      if(markdowns[0].header.size>MAX_JSON_BYTES)throw new OcrProviderError('OCR 正文超出读取上限','SERVICE_ERROR',false);
      if(markdowns[0].header.size===0)return '';
      const text = markdowns[0].getData().toString('utf8');
      if (text.length > MAX_JSON_BYTES) throw new OcrProviderError('OCR 正文超出读取上限', 'SERVICE_ERROR', false);
      return text;
    }
    throw new OcrProviderError('OCR 默认结果必须是 ZIP 文档','SERVICE_ERROR',false);
  }

  return {
    id: 'mineru' as const,
    baseUrl: base,
    ocrMode,
    tier: config.tier ?? '',
    /** 参与缓存键的确定性版本标识；部署方更新引擎/模型时应同步提升 modelVersion 配置。 */
    versionKey: config.modelVersion ?? 'unversioned',
    async version(): Promise<string> {
      if (cachedVersion) return cachedVersion;
      if (config.modelVersion) { cachedVersion = config.modelVersion; return cachedVersion; }
      try {
        const payload = await jsonRequest('GET', '/v1/health');
        const raw = payload.version ?? payload.engine_version ?? payload.model_version;
        cachedVersion = typeof raw === 'string' && raw.trim() ? raw.trim() : 'unversioned';
      } catch { cachedVersion = 'unversioned'; }
      return cachedVersion;
    },
    async submit(input: OcrSubmitInput,onCreated?:(taskId:string)=>void): Promise<string> {
      const manifest: Record<string, unknown> = { file_name: input.name, bytes: input.bytes.length, sha256sum: input.sha256 };
      const created = await jsonRequest('POST', '/v1/tasks', { files: [manifest], ocr_mode: ocrMode, page_range: '', output_formats: ['default'], ...(config.tier ? { tier: config.tier } : {}) });
      const { taskId } = parseTask(created);
      onCreated?.(taskId);
      await uploadWithRetry(taskId, input);
      return taskId;
    },
    async resume(taskId:string,input:OcrSubmitInput):Promise<void>{await uploadWithRetry(taskId,input);},
    async cancel(taskId:string):Promise<void>{await jsonRequest('POST',`/v1/tasks/${encodeURIComponent(taskId)}/cancel`);},
    async poll(taskId: string): Promise<OcrPollResult> {
      const payload = await jsonRequest('GET', `/v1/tasks/${encodeURIComponent(taskId)}`);
      const { status, files } = parseTask(payload);
      if(parseTask(payload).taskId!==taskId)throw new OcrProviderError('OCR 任务标识不符','SERVICE_ERROR',false);
      if (status === 'canceled') return { status: 'failed', errorCode: 'CANCELED' };
      if (status === 'failed') return { status: 'failed', errorCode: 'SERVICE_ERROR' };
      const file = files[0];
      if (file.status === 'failed'||file.status==='canceled') return { status: 'failed', errorCode: file.status==='canceled'?'CANCELED':'SERVICE_ERROR' };
      if (file.status === 'completed' && (status === 'completed' || status === 'partial')) {
        return { status: 'completed', text: await fetchResultText(taskId, payload) };
      }
      return { status: 'pending' };
    },
    taskTimeoutMs, pollIntervalMs,
  };
}

export type MineruOcrProvider = ReturnType<typeof createMineruOcrProvider>;
