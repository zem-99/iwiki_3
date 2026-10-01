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

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
  name?: string;
};

export type ChatToolDefinition = {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
};

/** 首字节都没等到就失败时的默认自动重试次数（用户最多看到 1+3 次尝试） */
export const DEFAULT_STREAM_RETRIES = 3;

export type StreamChunkHandlers = {
  onContent: (text: string) => void;
  onThinking: (text: string) => void;
  /** 流式返回 tool_calls 时在流结束后回调一次（Agent 工具循环用） */
  onToolCalls?: (toolCalls: ChatToolCall[], finishReason: string | null) => void;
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
): Promise<void> {
  const maxRetries = Math.max(0, opts?.retries ?? DEFAULT_STREAM_RETRIES);
  for (let attempt = 0; ; attempt += 1) {
    const startedAt = Date.now();
    const progress: AttemptProgress = { receivedFirstByte: false };
    try {
      await attemptStreamOnce(messages, handlers, modelId, opts, progress);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? '');
      const aborted = Boolean(opts?.signal?.aborted);
      // 空响应也当瞬时故障重试：上游偶发返回空的 200，重试一次通常就好了
      const transient =
        message.includes('响应超时') || message.includes('返回内容为空') || isRetryableFetchError(error);
      const canRetry = !aborted && !progress.receivedFirstByte && transient && attempt < maxRetries;
      console.warn(
        `[ai] 模型调用失败 model=${modelId} attempt=${attempt + 1}/${maxRetries + 1} ` +
          `elapsed=${Date.now() - startedAt}ms emitted=${progress.receivedFirstByte} retryable=${canRetry}: ${message}`
      );
      if (!canRetry) throw error;
      opts?.onRetry?.({
        attempt: attempt + 1,
        max: maxRetries,
        message,
        elapsedMs: Date.now() - startedAt,
      });
      // 退避一下再重试：瞬时抖动往往几百毫秒就恢复了，别把三次重试挤在同一瞬间打出去
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt + 400));
    }
  }
}

/** 单次请求：建立流、解析 SSE、回调 handlers。失败原样抛出，由上层决定要不要重试 */
async function attemptStreamOnce(
  messages: ChatMessage[],
  handlers: StreamChunkHandlers,
  modelId: string,
  opts: StreamChatOptions | undefined,
  progress: AttemptProgress
): Promise<void> {
  const { apiUrl, apiKey, label, apiModel, requireAuth } = resolveEndpoint(modelId);
  const firstByteTimeoutMs = opts?.firstByteTimeoutMs ?? 30_000;
  const idleTimeoutMs = opts?.idleTimeoutMs ?? 10_000;
  const linked = new AbortController();
  const abortLinked = () => linked.abort();
  opts?.signal?.addEventListener('abort', abortLinked, { once: true });
  let firstByteTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

  const armTimer = (ms: number) => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => linked.abort(), ms);
  };

  try {
    const body: Record<string, unknown> = { model: apiModel, messages, stream: true };
    if (opts?.tools?.length) {
      body.tools = opts.tools;
      body.tool_choice = opts.tool_choice ?? 'auto';
    }
    if (opts?.temperature != null) body.temperature = opts.temperature;

    firstByteTimer = setTimeout(() => linked.abort(), firstByteTimeoutMs);
    const res = await fetchChatCompletions(apiUrl, apiKey, body, label, requireAuth, linked.signal);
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
          error?: { message?: string };
        };
        if (json.error?.message) throw new Error(json.error.message);
        const choice = json.choices?.[0];
        const delta = choice?.delta;
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        const content = typeof delta?.content === 'string' ? delta.content : '';
        const thinking = typeof delta?.reasoning_content === 'string' ? delta.reasoning_content : '';
        if (thinking) { gotThinking = true; handlers.onThinking(thinking); }
        if (content) { gotContent = true; handlers.onContent(content); }
        for (const tc of delta?.tool_calls ?? []) {
          const idx = typeof tc.index === 'number' ? tc.index : toolAcc.size;
          const acc = toolAcc.get(idx) ?? { id: '', name: '', arguments: '' };
          if (tc.id) acc.id = tc.id;
          if (tc.function?.name) acc.name = tc.function.name;
          if (tc.function?.arguments) acc.arguments += tc.function.arguments;
          toolAcc.set(idx, acc);
        }
      } catch (e) {
        if (e instanceof Error && e.message && !e.message.includes('JSON')) throw e;
      }
    };

    armTimer(firstByteTimeoutMs);
    while (true) {
      const next = await reader.read();
      if (next.value) {
        if (!progress.receivedFirstByte) {
          progress.receivedFirstByte = true;
          if (firstByteTimer) clearTimeout(firstByteTimer);
        }
        armTimer(idleTimeoutMs);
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
  } catch (e) {
    if (opts?.signal?.aborted) throw new Error('已停止');
    if (linked.signal.aborted) throw new Error(`${label} 响应超时，可重试`);
    throw e;
  } finally {
    if (firstByteTimer) clearTimeout(firstByteTimer);
    if (idleTimer) clearTimeout(idleTimer);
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
