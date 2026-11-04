import { getModelDefinition } from './ai-models.js';
import {
  getCustomEndpoint,
  isCustomEndpointConfigured,
  normalizeChatCompletionsUrl,
} from './ai-custom-endpoints.js';
import {
  getDeepSeekApiKey,
  isProviderConfigured,
} from './platform-settings.js';

export type ChatToolCall = {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
};

/** 多模态内容段（OpenAI 兼容协议） */
export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } };

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | ChatContentPart[] | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
  name?: string;
};

/**
 * 多模态内容的唯一文本读取入口。
 * content 现在可能是字符串或内容段数组；任何需要「看文字」的地方都必须走这里，
 * 不允许再直接 `message.content?.length` / `slice`（数组会退化成段数或 [object Object]）。
 */
export function textOfContent(content: ChatMessage['content']): string {
  if (typeof content === 'string') return content;
  if (!content) return '';
  return content
    .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('');
}

export function hasImageParts(content: ChatMessage['content']): boolean {
  return Array.isArray(content) && content.some((part) => part.type === 'image_url');
}

export function imageUrlsOfContent(content: ChatMessage['content']): string[] {
  if (!Array.isArray(content)) return [];
  return content
    .filter((part): part is { type: 'image_url'; image_url: { url: string } } => part.type === 'image_url')
    .map((part) => part.image_url?.url ?? '')
    .filter(Boolean);
}

/**
 * 去掉消息里的图片段（模型不支持图片输入时降级用）。
 * 返回新数组：只含图片的消息降级为文字占位「（图片已省略）」，其余保留文字段。
 */
export function stripImageParts(messages: ChatMessage[]): { messages: ChatMessage[]; droppedImages: number } {
  let droppedImages = 0;
  const next = messages.map((message) => {
    if (!hasImageParts(message.content)) return message;
    droppedImages += imageUrlsOfContent(message.content).length;
    const text = textOfContent(message.content);
    return { ...message, content: text || '（图片已省略）' };
  });
  return { messages: next, droppedImages };
}

export type ChatToolDefinition = {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
};

/**
 * 归一化后的 token 用量（状态栏展示用）。
 * 三种上游形态：
 * - OpenAI：usage.prompt_tokens_details.cached_tokens（缓存命中读取量）
 * - DeepSeek：usage.prompt_cache_hit_tokens / prompt_cache_miss_tokens
 * - 其它兼容端点：只有 prompt/completion/total（cached=0，全部算未缓存输入）
 */
export type UsageInfo = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** 命中缓存的输入 token（按缓存价计费的那部分） */
  cachedTokens: number;
  /** 未命中缓存的输入 token */
  cacheMissTokens: number;
  source: 'openai' | 'deepseek' | 'generic';
};

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 解析上游 usage 分片；字段残缺或非法一律返回 null（宁缺勿错，由调用方按估算兜底） */
export function normalizeUsage(raw: unknown): UsageInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as Record<string, unknown>;
  const prompt = finiteNumber(u.prompt_tokens);
  const completion = finiteNumber(u.completion_tokens);
  if (prompt === undefined && completion === undefined) return null;
  const p = Math.max(0, Math.floor(prompt ?? 0));
  const c = Math.max(0, Math.floor(completion ?? 0));
  const total = finiteNumber(u.total_tokens);

  const details = u.prompt_tokens_details;
  const openaiCached = details && typeof details === 'object'
    ? finiteNumber((details as Record<string, unknown>).cached_tokens)
    : undefined;
  const dsHit = finiteNumber(u.prompt_cache_hit_tokens);
  const dsMiss = finiteNumber(u.prompt_cache_miss_tokens);

  let cached = 0;
  let miss = p;
  let source: UsageInfo['source'] = 'generic';
  if (openaiCached !== undefined) {
    cached = Math.min(p, Math.max(0, Math.floor(openaiCached)));
    miss = Math.max(0, p - cached);
    source = 'openai';
  } else if (dsHit !== undefined) {
    cached = Math.min(p, Math.max(0, Math.floor(dsHit)));
    miss = dsMiss !== undefined ? Math.max(0, Math.floor(dsMiss)) : Math.max(0, p - cached);
    source = 'deepseek';
  }
  return {
    promptTokens: p,
    completionTokens: c,
    totalTokens: Math.max(p + c, Math.floor(total ?? 0)),
    cachedTokens: cached,
    cacheMissTokens: miss,
    source,
  };
}

/** 多次上游请求（重试/续写）的用量累加 */
function mergeUsage(base: UsageInfo | undefined, add: UsageInfo): UsageInfo {
  if (!base) return { ...add };
  return {
    promptTokens: base.promptTokens + add.promptTokens,
    completionTokens: base.completionTokens + add.completionTokens,
    totalTokens: base.totalTokens + add.totalTokens,
    cachedTokens: base.cachedTokens + add.cachedTokens,
    cacheMissTokens: base.cacheMissTokens + add.cacheMissTokens,
    source: base.source === add.source ? base.source : 'generic',
  };
}

/** 一次模型调用（含内部重试/续写）的观测结果 */
export type StreamCallResult = {
  /** 上游未返回 usage 时为 undefined，调用方自行按估算展示 */
  usage?: UsageInfo;
  timing: {
    /** 首 token 延迟（首个正文/思考/工具调用分片），毫秒；一个分片都没收到则为 null */
    ttftMs: number | null;
    /** 本次调用（含重试与续写）累计耗时毫秒 */
    durationMs: number;
    /** 实际发出的上游请求次数 */
    attempts: number;
  };
  /** 模型拒绝图片输入、已去图重发时，被忽略的图片数量 */
  imagesDropped: number;
  /** 去图原因（上游的原始报错，截断；用于把「为什么忽略图片」如实告诉用户） */
  imagesDroppedReason?: string;
};

/** 首字节都没等到就失败时的默认自动重试次数（用户最多看到 1+3 次尝试） */
export const DEFAULT_STREAM_RETRIES = 3;

export type StreamChunkHandlers = {
  onContent: (text: string) => void;
  onThinking: (text: string) => void;
  /** 流式返回 tool_calls 时在流结束后回调一次（Agent 工具循环用） */
  onToolCalls?: (toolCalls: ChatToolCall[], finishReason: string | null) => void;
  /** 每个工具调用分片累积后的即时状态，供界面提前展示调用过程。 */
  onToolCall?: (toolCall: ChatToolCall) => void;
};

export type ChatCompletionResult = {
  content: string;
  tool_calls: ChatToolCall[];
  finish_reason: string | null;
};

type StreamDelta = {
  content?: string | null;
  reasoning_content?: string | null;
  role?: string | null;
  tool_calls?: {
    index?: number;
    id?: string;
    type?: string;
    function?: { name?: string; arguments?: string };
  }[];
};

type ResolvedEndpoint = {
  apiUrl: string;
  apiKey: string | null;
  label: string;
  apiModel: string;
  /** vLLM 等自部署可无 Key */
  requireAuth: boolean;
};

function parseSseLines(buffer: string, onData: (payload: string) => void): string {
  const parts = buffer.split('\n');
  const rest = parts.pop() ?? '';

  for (const line of parts) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    onData(payload);
  }

  return rest;
}

function resolveProviderEndpoint(provider: 'deepseek'): Omit<ResolvedEndpoint, 'apiModel'> {
  if (provider === 'deepseek') {
    return {
      apiUrl: 'https://api.deepseek.com/chat/completions',
      apiKey: getDeepSeekApiKey(),
      label: 'DeepSeek',
      requireAuth: true,
    };
  }
  throw new Error(`不支持的供应商：${provider}`);
}

function resolveEndpoint(modelId: string): ResolvedEndpoint {
  const model = getModelDefinition(modelId);
  if (!model) {
    throw new Error(`不支持的模型：${modelId}`);
  }

  if (model.provider === 'custom') {
    const endpoint = getCustomEndpoint(modelId);
    if (!endpoint || !isCustomEndpointConfigured(endpoint)) {
      throw new Error(
        `${model.label} 未完整配置（baseUrl / model${endpoint?.format === 'openai' ? ' / apiKey' : ''}）`
      );
    }
    const apiKey = endpoint.apiKey.trim() || null;
    return {
      apiUrl: normalizeChatCompletionsUrl(endpoint.baseUrl),
      apiKey,
      label: model.label,
      apiModel: endpoint.model,
      requireAuth: endpoint.format === 'openai',
    };
  }

  const builtinProvider = model.provider;
  if (!isProviderConfigured(builtinProvider)) {
    throw new Error(`${model.label} 的 API Key 未配置，请在平台管理或 .env 中设置`);
  }
  const { apiUrl, apiKey, label, requireAuth } = resolveProviderEndpoint(builtinProvider);
  if (!apiKey) {
    throw new Error(`${label} API Key 未配置`);
  }
  return { apiUrl, apiKey, label, apiModel: model.apiModel, requireAuth };
}

async function readErrorMessage(res: Response, label: string): Promise<string> {
  const raw = await res.text().catch(() => '');
  let message = `${label} 请求失败 (${res.status})`;
  try {
    const json = JSON.parse(raw) as { error?: { message?: string }; message?: string };
    message = json.error?.message ?? json.message ?? message;
  } catch {
    if (raw.trim()) message = `${message}: ${raw.slice(0, 200)}`;
  }
  return message;
}

function formatFetchError(label: string, err: unknown): Error {
  const base = err instanceof Error ? err.message : String(err);
  const cause =
    err instanceof Error && err.cause instanceof Error
      ? err.cause.message
      : err instanceof Error && err.cause
        ? String(err.cause)
        : '';
  const detail = cause && cause !== base ? `${base} (${cause})` : base;
  return new Error(
    `${label} 网络请求失败：${detail}。请检查本机能否访问模型 API，或稍后重试。`
  );
}

function isRetryableFetchError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = `${err.message} ${err.cause instanceof Error ? err.cause.message : ''}`.toLowerCase();
  return (
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('econnrefused') ||
    msg.includes('socket') ||
    msg.includes('network')
  );
}

async function fetchChatCompletions(
  apiUrl: string,
  apiKey: string | null,
  body: Record<string, unknown>,
  label: string,
  requireAuth: boolean,
  signal?: AbortSignal
): Promise<Response> {
  if (requireAuth && !apiKey) {
    throw new Error(`${label} API Key 未配置`);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const doFetch = () =>
    fetch(apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });

  try {
    return await doFetch();
  } catch (err) {
    if (signal?.aborted) throw new Error('已停止');
    if (!isRetryableFetchError(err)) throw formatFetchError(label, err);
    try {
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new DOMException('已停止', 'AbortError'));
          return;
        }
        const timer = setTimeout(resolve, 400);
        signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('已停止', 'AbortError'));
        }, { once: true });
      });
      return await doFetch();
    } catch (err2) {
      if (signal?.aborted) throw new Error('已停止');
      throw formatFetchError(label, err2);
    }
  }
}

/** 单次尝试的进度（重试时要拿它判断「这一轮到底有没有吐过字」） */
type AttemptProgress = { receivedFirstByte: boolean };

/** 上游静默多久就记一条日志（实测 GLM 会有 20~30 秒的停顿，不是连接死了） */
const SILENCE_WARN_MS = 10_000;
/** 收到 finish_reason 后最多再等这么久：上游常常不关连接，干等会被误判成超时 */
const FINISH_GRACE_MS = 2_000;
/** 回答被切断时最多续写几次 */
const MAX_CONTINUATIONS = 2;

/** 回答写到一半被切断时的续写指令（别重复、别重开头、别加说明） */
const CONTINUE_PROMPT =
  '（上一条回答因连接中断被截断，请从中断处继续写，不要重复已写过的内容，不要重新开头，不要任何说明文字）';

/**
 * 续写衔接：模型续写时常常把断点前的内容重写一遍，直接拼会重复。
 * 先攒够一小段，找到「已写内容的结尾」与「续写开头」的最大重叠并剪掉，再往外交付。
 */
function makeSeamHandlers(
  base: StreamChunkHandlers,
  peekWritten: () => string,
  appendWritten: (text: string) => void
): { handlers: StreamChunkHandlers; finish: () => void } {
  const HOLDBACK = 40;
  let pending = '';
  let flushed = false;
  const flush = (final: boolean) => {
    if (flushed) return;
    if (!final && pending.length < HOLDBACK) return;
    const tail = peekWritten().slice(-240);
    let overlap = 0;
    for (let k = Math.min(tail.length, pending.length); k >= 4; k -= 1) {
      if (tail.slice(-k) === pending.slice(0, k)) { overlap = k; break; }
    }
    const out = pending.slice(overlap);
    pending = '';
    flushed = true;
    if (out) { appendWritten(out); base.onContent(out); }
  };
  return {
    handlers: {
      onThinking: base.onThinking,
      onContent: (text) => {
        if (flushed) { appendWritten(text); base.onContent(text); return; }
        pending += text;
        flush(false);
      },
      onToolCalls: base.onToolCalls,
    },
    finish: () => flush(true),
  };
}

export type StreamChatOptions = {
  tools?: ChatToolDefinition[];
  tool_choice?: 'auto' | 'none' | 'required';
  temperature?: number;
  signal?: AbortSignal;
  firstByteTimeoutMs?: number;
  idleTimeoutMs?: number;
  /**
   * 首字节都没等到就失败时自动重试几次（默认 DEFAULT_STREAM_RETRIES）。
   * 只在「一个字节都还没收到」时重试：已经流给用户的内容重来一遍会变成重复文本。
   */
  retries?: number;
  /** 每次准备重试前回调，调用方用它给用户显示「正在重试」 */
  onRetry?: (info: { attempt: number; max: number; message: string; elapsedMs: number }) => void;
  /** 写到一半被切断时是否续写（默认开）；续写前回调，调用方用它告诉用户「正在接着写」 */
  continueOnCut?: boolean;
  onContinue?: (info: { attempt: number; writtenChars: number; message: string }) => void;
};

/**
 * 调用模型（流式）。
 * 模型服务偶发卡顿/抖动在真实环境里很常见，而首字节都没等到就失败时客户端什么都没收到——
 * 这种失败自动重试比直接甩一句「响应超时」合理得多，所以统一在这一层做重试。
 */
export async function streamChatCompletion(
  messages: ChatMessage[],
  handlers: StreamChunkHandlers,
  modelId: string,
  opts?: StreamChatOptions
): Promise<StreamCallResult> {
  const maxRetries = Math.max(0, opts?.retries ?? DEFAULT_STREAM_RETRIES);
  /** 已经吐给调用方的正文（续写要带着它接着写） */
  let emittedText = '';
  /** 是否已经往外吐过任何东西（正文或思考）：吐过了就不能重试，否则用户会看到重复内容 */
  let emittedAnything = false;
  /** 本轮是否出现过工具调用：半截的工具调用没法续写，只能重来 */
  let sawToolCalls = false;
  const forward: StreamChunkHandlers = {
    onThinking: (text) => {
      emittedAnything = true;
      handlers.onThinking(text);
    },
    onContent: (text) => {
      emittedAnything = true;
      emittedText += text;
      handlers.onContent(text);
    },
    onToolCall: (call) => {
      handlers.onToolCall?.(call);
    },
    onToolCalls: (calls, finishReason) => {
      sawToolCalls = true;
      handlers.onToolCalls?.(calls, finishReason);
    },
  };

  /*
   * 续写 / 重试的消息基线。
   * 若上游以「不支持图片输入」拒绝了本次请求，attemptStreamOnce 会去图重发，
   * 此时必须把去图后的版本作为基线——否则续写会把 base64 图片再发一遍，再次 400、死循环。
   */
  let baseMessages = messages;
  let workingMessages = baseMessages;
  let workingHandlers: StreamChunkHandlers = forward;
  let workingOpts: StreamChatOptions | undefined = opts;
  /** 续写流的收尾冲洗（把最后一段缓冲按接缝去重后交付） */
  let flushSeam: (() => void) | null = null;

  /** 跨 attempt / 续写累计的用量与耗时（状态栏展示用） */
  const totals: { usage?: UsageInfo; ttftMs: number | null; durationMs: number; attempts: number; imagesDropped: number; imagesDroppedReason?: string } = {
    ttftMs: null,
    durationMs: 0,
    attempts: 0,
    imagesDropped: 0,
  };
  const finish = (): StreamCallResult => ({
    usage: totals.usage,
    timing: { ttftMs: totals.ttftMs, durationMs: totals.durationMs, attempts: totals.attempts },
    imagesDropped: totals.imagesDropped,
    imagesDroppedReason: totals.imagesDroppedReason,
  });

  for (let attempt = 0, continuations = 0; ; attempt += 1) {
    const startedAt = Date.now();
    const progress: AttemptProgress = { receivedFirstByte: false };
    try {
      const result = await attemptStreamOnce(workingMessages, workingHandlers, modelId, workingOpts, progress);
      flushSeam?.();
      totals.durationMs += result.durationMs;
      totals.attempts += result.requests;
      if (result.usage) totals.usage = mergeUsage(totals.usage, result.usage);
      if (totals.ttftMs === null && result.ttftMs !== null) totals.ttftMs = result.ttftMs;
      if (result.imagesDropped > 0) {
        totals.imagesDropped += result.imagesDropped;
        totals.imagesDroppedReason = result.imagesDroppedReason ?? totals.imagesDroppedReason;
        baseMessages = result.messages;
        workingMessages = baseMessages;
      }
      return finish();
    } catch (error) {
      // 失败也计入耗时：这部分时间真实花在了模型请求上
      totals.durationMs += Date.now() - startedAt;
      totals.attempts += 1;
      // 失败也要冲洗：已经拿到的续写内容不能丢
      try { flushSeam?.(); } catch { /* 冲洗失败不影响报错 */ }
      flushSeam = null;
      const message = error instanceof Error ? error.message : String(error ?? '');
      const aborted = Boolean(opts?.signal?.aborted);
      // 空响应也当瞬时故障重试：上游偶发返回空的 200，重试一次通常就好了
      const transient =
        message.includes('响应超时') || message.includes('返回内容为空') || isRetryableFetchError(error);
      /*
       * 能不能重来：只看「有没有真的往外吐过东西」。
       * 上游先回一个空壳分片（角色/心跳注释）再卡死的情况很常见，
       * 按「收到过字节」判定会让这种可重试的失败直接判死。
       */
      const canRetry = !aborted && !emittedAnything && transient && attempt < maxRetries;
      console.warn(
        `[ai] 模型调用失败 model=${modelId} attempt=${attempt + 1}/${maxRetries + 1} ` +
          `elapsed=${Date.now() - startedAt}ms emitted=${progress.receivedFirstByte} ` +
          `written=${emittedText.length}字 retryable=${canRetry}: ${message}`
      );
      if (canRetry) {
        opts?.onRetry?.({
          attempt: attempt + 1,
          max: maxRetries,
          message,
          elapsedMs: Date.now() - startedAt,
        });
        // 退避一下再重试：瞬时抖动往往几百毫秒就恢复了，别把三次重试挤在同一瞬间打出去
        await new Promise((resolve) => setTimeout(resolve, 600 * attempt + 400));
        workingMessages = baseMessages;
        workingHandlers = forward;
        workingOpts = opts;
        continue;
      }
      /*
       * 写到一半被切断（上游静默超时）——这时候整轮判死最亏：
       * 前面检索、读文档、已经写出来的正文全白费，用户只看到一句「响应超时」。
       * 把已写内容当作半成品发回去让模型接着写，绝大多数情况能补完。
       */
      const cutMidAnswer =
        !aborted &&
        (message.includes('响应超时') || isRetryableFetchError(error)) &&
        !sawToolCalls &&
        emittedText.trim().length > 0;
      if (!cutMidAnswer || continuations >= MAX_CONTINUATIONS || opts?.continueOnCut === false) throw error;
      continuations += 1;
      console.warn(
        `[ai] 上游中断，改为续写 model=${modelId} 已写=${emittedText.length}字 第${continuations}/${MAX_CONTINUATIONS}次: ${message}`
      );
      opts?.onContinue?.({ attempt: continuations, writtenChars: emittedText.length, message });
      const seam = makeSeamHandlers(
        handlers,
        () => emittedText,
        (text) => { emittedText += text; }
      );
      flushSeam = seam.finish;
      workingHandlers = seam.handlers;
      workingMessages = [
        ...baseMessages,
        { role: 'assistant', content: emittedText },
        { role: 'user', content: CONTINUE_PROMPT },
      ];
      // 续写不再带工具：要的是把话说完，不是再发一次工具调用
      workingOpts = { ...opts, tools: undefined, tool_choice: 'none' };
    }
  }
}

/**
 * 拒绝 stream_options 的端点（如部分老版本 vLLM 网关）：探测一次后就别再发了。
 * key = `${apiUrl}|${apiModel}`。
 */
const ENDPOINTS_WITHOUT_STREAM_OPTIONS = new Set<string>();

/** 单次尝试的结果（usage/耗时/去图情况 + 实际发给上游的消息基线） */
type AttemptResult = {
  usage: UsageInfo | null;
  ttftMs: number | null;
  durationMs: number;
  imagesDropped: number;
  /** 本次尝试真实发出的上游请求次数（含 stream_options / 去图的探测重发） */
  requests: number;
  /** 去图时上游的原始报错（截断；供上层如实转述） */
  imagesDroppedReason?: string;
  /** 实际使用的消息数组：图片被拒时是去图后的版本，必须作为续写基线 */
  messages: ChatMessage[];
};

/** 单次请求：建立流、解析 SSE、回调 handlers。失败原样抛出，由上层决定要不要重试 */
async function attemptStreamOnce(
  messages: ChatMessage[],
  handlers: StreamChunkHandlers,
  modelId: string,
  opts: StreamChatOptions | undefined,
  progress: AttemptProgress
): Promise<AttemptResult> {
  const { apiUrl, apiKey, label, apiModel, requireAuth } = resolveEndpoint(modelId);
  const firstByteTimeoutMs = opts?.firstByteTimeoutMs ?? 30_000;
  /*
   * 上游静默多久算「连接死了」：实测 GLM 会有 20~30 秒的停顿，之后自己接着吐字。
   * 原来 10 秒就把整轮打死，长回答经常莫名失败。真正死掉的连接反正有
   * 外层 finished/静默日志兜着，宁可等久一点也别误杀。
   */
  const idleTimeoutMs = opts?.idleTimeoutMs ?? 60_000;
  const linked = new AbortController();
  const abortLinked = () => linked.abort();
  opts?.signal?.addEventListener('abort', abortLinked, { once: true });
  let firstByteTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const startedAt = Date.now();
  /** 首 token 延迟：首个正文/思考/工具调用分片到达的时间 */
  let ttftMs: number | null = null;
  let usage: UsageInfo | null = null;
  let imagesDropped = 0;
  let imagesDroppedReason: string | undefined;
  let requests = 0;
  let effectiveMessages = messages;

  const armTimer = (ms: number) => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => linked.abort(), ms);
  };
  const armFirstByte = () => {
    if (firstByteTimer) clearTimeout(firstByteTimer);
    firstByteTimer = setTimeout(() => linked.abort(), firstByteTimeoutMs);
  };
  const markFirstToken = () => {
    if (ttftMs === null) ttftMs = Date.now() - startedAt;
  };

  try {
    const body: Record<string, unknown> = { model: apiModel, messages: effectiveMessages, stream: true };
    if (opts?.tools?.length) {
      body.tools = opts.tools;
      body.tool_choice = opts.tool_choice ?? 'auto';
    }
    if (opts?.temperature != null) body.temperature = opts.temperature;
    /*
     * include_usage：让上游在流尾附一条 usage 分片（token 用量/缓存命中的唯一真实来源）。
     * 状态栏展示需要它，但老网关可能不认这个字段——下面按 400/422 探测降级。
     */
    const endpointKey = `${apiUrl}|${apiModel}`;
    if (!ENDPOINTS_WITHOUT_STREAM_OPTIONS.has(endpointKey)) {
      body.stream_options = { include_usage: true };
    }

    armFirstByte();
    requests += 1;
    let res = await fetchChatCompletions(apiUrl, apiKey, body, label, requireAuth, linked.signal);

    /** 端点不认 stream_options：去掉字段重发一次并记住，此后不再发（仅失去 usage 数据） */
    if (!res.ok && (res.status === 400 || res.status === 422) && body.stream_options) {
      ENDPOINTS_WITHOUT_STREAM_OPTIONS.add(endpointKey);
      delete body.stream_options;
      armFirstByte();
      requests += 1;
      res = await fetchChatCompletions(apiUrl, apiKey, body, label, requireAuth, linked.signal);
    }

    /*
     * 模型不支持图片输入（400/422 且消息里带图）：去掉图片重发一次，
     * 并把去图后的消息作为后续续写基线（见 streamChatCompletion 的 baseMessages）。
     */
    if (!res.ok && (res.status === 400 || res.status === 422) && effectiveMessages.some((m) => hasImageParts(m.content))) {
      const stripped = stripImageParts(effectiveMessages);
      if (stripped.droppedImages > 0) {
        // 留证据：到底是不是「不支持图片」，还是图片格式/体积被拒（否则用户只看到一句「已忽略」）
        const rejectMessage = await readErrorMessage(res, label);
        console.warn(
          `[ai] 上游拒绝带图请求（HTTP ${res.status}）→ 去图重试 model=${modelId} 图片=${stripped.droppedImages} 张：${rejectMessage}`
        );
        imagesDropped = stripped.droppedImages;
        imagesDroppedReason = rejectMessage.slice(0, 160);
        effectiveMessages = stripped.messages;
        body.messages = effectiveMessages;
        armFirstByte();
        requests += 1;
        res = await fetchChatCompletions(apiUrl, apiKey, body, label, requireAuth, linked.signal);
      }
    }

    if (!res.ok) throw new Error(await readErrorMessage(res, label));
    if (!res.body) throw new Error(`${label} 未返回流式响应`);

    reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let gotContent = false;
    let gotThinking = false;
    let finishReason: string | null = null;
    const toolAcc = new Map<number, { id: string; name: string; arguments: string }>();

    const handlePayload = (payload: string) => {
      try {
        const json = JSON.parse(payload) as {
          choices?: { delta?: StreamDelta; finish_reason?: string | null }[];
          usage?: unknown;
          error?: { message?: string };
        };
        if (json.error?.message) throw new Error(json.error.message);
        // usage 分片通常在流尾（choices 为空数组）：拿到就记下，取最后一条
        const parsedUsage = normalizeUsage(json.usage);
        if (parsedUsage) usage = parsedUsage;
        const choice = json.choices?.[0];
        const delta = choice?.delta;
        if (choice?.finish_reason) {
          finishReason = choice.finish_reason;
          // 已经收尾了：静默计时立刻停下，改由「收尾宽限」兜底，
          // 否则是看谁先到点（静默 60s vs 宽限 2s）——上游不关连接时就会误判成超时。
          if (idleTimer) { clearTimeout(idleTimer); idleTimer = undefined; }
        }
        const content = typeof delta?.content === 'string' ? delta.content : '';
        const thinking = typeof delta?.reasoning_content === 'string' ? delta.reasoning_content : '';
        if (thinking) { gotThinking = true; markFirstToken(); handlers.onThinking(thinking); }
        if (content) { gotContent = true; markFirstToken(); handlers.onContent(content); }
        for (const tc of delta?.tool_calls ?? []) {
          markFirstToken();
          const idx = typeof tc.index === 'number' ? tc.index : toolAcc.size;
          const acc = toolAcc.get(idx) ?? { id: '', name: '', arguments: '' };
          if (tc.id) acc.id = tc.id;
          if (tc.function?.name) acc.name = tc.function.name;
          if (tc.function?.arguments) acc.arguments += tc.function.arguments;
          toolAcc.set(idx, acc);
          if (acc.name) {
            handlers.onToolCall?.({
              id: acc.id || `call_${acc.name}`,
              type: 'function',
              function: { name: acc.name, arguments: acc.arguments || '{}' },
            });
          }
        }
      } catch (e) {
        if (e instanceof Error && e.message && !e.message.includes('JSON')) throw e;
      }
    };

    armTimer(firstByteTimeoutMs);
    let lastChunkAt = Date.now();
    while (true) {
      let next: ReadableStreamReadResult<Uint8Array>;
      if (finishReason !== null) {
        /*
         * 模型已经收尾（finish_reason），但上游常常不关连接。
         * 再等一小会儿收尾分片就够了，别干等到静默超时——那会把一份写完的回答误判成「响应超时」。
         */
        const raced = await Promise.race([
          reader.read(),
          new Promise<'grace'>((resolve) => { graceTimer = setTimeout(() => resolve('grace'), FINISH_GRACE_MS); }),
        ]);
        if (graceTimer) { clearTimeout(graceTimer); graceTimer = undefined; }
        if (raced === 'grace') {
          console.warn(`[ai] 上游已发送 finish_reason=${finishReason} 但未关闭连接，按正常结束处理 model=${modelId}`);
          break;
        }
        next = raced as ReadableStreamReadResult<Uint8Array>;
      } else {
        next = await reader.read();
      }
      if (next.value) {
        const gap = Date.now() - lastChunkAt;
        lastChunkAt = Date.now();
        if (gap >= SILENCE_WARN_MS) {
          // 上游静默是可观测的真实现象（限流/排队），留证据方便判断「超时」到底是谁的锅
          console.warn(
            `[ai] 上游静默 ${(gap / 1000).toFixed(1)}s model=${modelId} 已有正文=${gotContent} 已有思考=${gotThinking}`
          );
        }
        if (!progress.receivedFirstByte) {
          progress.receivedFirstByte = true;
          if (firstByteTimer) clearTimeout(firstByteTimer);
        }
        // 收尾之后不再按「静默」计时（只剩用量分片之类的尾巴）
        if (finishReason === null) armTimer(idleTimeoutMs);
        buffer += decoder.decode(next.value, { stream: true });
        buffer = parseSseLines(buffer, handlePayload);
      }
      if (next.done) break;
    }
    if (buffer.trim()) parseSseLines(`${buffer}\n`, handlePayload);

    const toolCalls: ChatToolCall[] = [...toolAcc.values()]
      .filter((tc) => tc.name)
      .map((tc) => ({
        id: tc.id || `call_${tc.name}`,
        type: 'function' as const,
        function: { name: tc.name, arguments: tc.arguments || '{}' },
      }));
    if (toolCalls.length) handlers.onToolCalls?.(toolCalls, finishReason);
    if (!gotContent && !gotThinking && !toolCalls.length) throw new Error(`${label} 返回内容为空`);
    return {
      usage,
      ttftMs,
      durationMs: Date.now() - startedAt,
      imagesDropped,
      imagesDroppedReason,
      requests,
      messages: effectiveMessages,
    };
  } catch (e) {
    if (opts?.signal?.aborted) throw new Error('已停止');
    if (linked.signal.aborted) throw new Error(`${label} 响应超时，可重试`);
    throw e;
  } finally {
    if (firstByteTimer) clearTimeout(firstByteTimer);
    if (idleTimer) clearTimeout(idleTimer);
    if (graceTimer) clearTimeout(graceTimer);
    opts?.signal?.removeEventListener('abort', abortLinked);
    try { await reader?.cancel(); } catch { /* reader 已结束 */ }
  }
}

/**
 * 非流式补全（支持 tools）。
 * 若返回 tool_calls，调用方必须执行工具并进入下一轮（见 code-wiki-agent-runtime）。
 */
export async function chatCompletion(
  messages: ChatMessage[],
  opts: {
    modelId: string;
    tools?: ChatToolDefinition[];
    tool_choice?: 'auto' | 'none' | 'required';
    temperature?: number;
  }
): Promise<ChatCompletionResult> {
  const { apiUrl, apiKey, label, apiModel, requireAuth } = resolveEndpoint(opts.modelId);

  const body: Record<string, unknown> = {
    model: apiModel,
    messages,
    stream: false,
  };
  if (opts.temperature != null) body.temperature = opts.temperature;
  if (opts.tools?.length) {
    body.tools = opts.tools;
    body.tool_choice = opts.tool_choice ?? 'auto';
  }

  const res = await fetchChatCompletions(apiUrl, apiKey, body, label, requireAuth);

  if (!res.ok) {
    throw new Error(await readErrorMessage(res, label));
  }

  const json = (await res.json()) as {
    choices?: {
      message?: {
        content?: string | null;
        tool_calls?: ChatToolCall[];
      };
      finish_reason?: string | null;
    }[];
    error?: { message?: string };
  };

  if (json.error?.message) {
    throw new Error(json.error.message);
  }

  const choice = json.choices?.[0];
  const message = choice?.message;
  const tool_calls = Array.isArray(message?.tool_calls) ? message!.tool_calls! : [];
  const content = typeof message?.content === 'string' ? message.content : '';

  if (!content.trim() && !tool_calls.length) {
    throw new Error(`${label} 返回内容为空`);
  }

  return {
    content: content.trim(),
    tool_calls,
    finish_reason: choice?.finish_reason ?? null,
  };
}
