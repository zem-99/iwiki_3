import { apiUrl } from '@/config/api-base';
import { ApiError } from './api';
import { getToken } from './auth-token';
import { consumeAgentStream } from './agent-stream-transport';
import type { AgentId } from './agent-definitions';

/** 与后端 services/agent/loop.ts 的 AgentSseEvent 对应 */

export interface AgentKbHit {
  pageId: string;
  spaceId: string;
  title: string;
  excerpt: string;
  score?: number;
}

export interface AgentWebHit {
  title: string;
  url: string;
  snippet: string;
}

export interface AgentNoteRef {
  pageId: string;
  spaceId: string;
  spaceName: string;
  title: string;
}

export type AgentStepStatus = 'running' | 'ok' | 'error';

/** 状态栏：run 级累计用量与耗时（与服务端 loop.ts 的 AgentUsageTotals 对应） */
export interface AgentUsageTotals {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens: number;
  cacheMissTokens: number;
  calls: number;
  /** 已完成的工具调用步数 */
  steps: number;
  turns: number;
  modelMs: number;
  toolMs: number;
  ttftMsSum: number;
  ttftCount: number;
  estimated: boolean;
}

/** 状态栏：上下文占用构成（估算后按真实 prompt_tokens 缩放） */
export interface AgentContextUsage {
  windowTokens: number;
  promptTokens: number;
  system: number;
  tools: number;
  dialogue: number;
  estimated: boolean;
}

/** 一次工具调用的完整生命周期（卡片） */
export interface AgentStep {
  id: string;
  name: string;
  argsSummary: string;
  turn: number;
  status: AgentStepStatus;
  /** 原始入参（失败重试用） */
  args?: Record<string, unknown>;
  /** 执行耗时 ms（完成才有） */
  ms?: number;
  /** 服务端工具降级但循环继续（未配置联网等） */
  degraded?: boolean;
  summary?: string;
  error?: string;
  kbHits?: AgentKbHit[];
  webHits?: AgentWebHit[];
  noteRef?: AgentNoteRef;
  /** 人类可读的工具结果详情（读取/检索类的正文或条目文本），卡片展开查看 */
  detail?: string;
  /** read_image 读取的原始图片地址（卡片缩略图；服务端事件只带 URL，不带 base64） */
  imageUrl?: string;
  startedAt?: number;
  progress?: string;
  linkIndex?: number;
}

export type AgentStreamEvent = (
  | { type: 'meta'; model: string; agent: true; agentId: AgentId; maxTurns: number }
  | { type: 'ping'; ts: number }
  | { type: 'thinking'; content: string }
  | { type: 'interlude'; content: string }
  | { type: 'delta'; content: string }
  | { type: 'tool_call'; id: string; name: string; argsSummary: string; args?: Record<string, unknown>; turn: number }
  | {
      type: 'tool_result';
      id: string;
      name: string;
      ok: boolean;
      ms: number;
      summary: string;
      degraded?: boolean;
      error?: string;
      kbHits?: AgentKbHit[];
      webHits?: AgentWebHit[];
      noteRef?: AgentNoteRef;
      detail?: string;
      /** read_image 的原始图片地址（只带 URL，data URL 绝不进事件） */
      imageUrl?: string;
    }
  | { type: 'clarify'; question: string }
  | { type: 'usage'; turn: number; totals: AgentUsageTotals; context: AgentContextUsage }
  | {
      type: 'done';
      kbCitations: AgentKbHit[];
      webCitations: AgentWebHit[];
      notes: AgentNoteRef[];
      turns: number;
    }
  | { type: 'error'; message: string; fatal: boolean }
  | { type: 'cancelled' }
  | { type: 'progress'; stage: string; toolCallId?: string; linkIndex?: number }
) & { run_id?: string; event_id?: number };

export interface AgentStreamHandlers {
  onEvent?: (event: AgentStreamEvent) => void;
  onReconnect?: () => void;
}

export interface AgentRunOptions {
  run_id?: string;
  resume?: boolean;
  lastEventId?: number;
  creation_token?: string;
  webSearchFirst?: boolean;
  question: string;
  model?: string;
  agentId?: AgentId;
  pageId?: string;
  spaceId?: string;
  /** 会话里挂载的知识库文档（自选文档模式）：告诉 Agent 它们存在，可按需读取 */
  mountedDocs?: { id: string; title?: string }[];
  /** 用户附加的本地文件正文（非知识库内容），直接进上下文 */
  localDocs?: { name: string; text: string }[];
  /** 用户上传的图片地址（只传 URL，服务端解析成多模态内容喂给模型） */
  images?: string[];
  /** 是否允许 search_web（前端「含全网」勾选，默认允许） */
  allowWeb?: boolean;
  history?: { role: 'user' | 'assistant'; content: string }[];
}

function parseSseBuffer(buffer: string, onEvent: (payload: string) => void): string {
  const parts = buffer.split('\n');
  const rest = parts.pop() ?? '';
  for (const line of parts) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload) continue;
    onEvent(payload);
  }
  return rest;
}

export interface AgentCreationTicket { run_id: string; creation_token: string; expires_at: number }

export function createAgentRun(): Promise<AgentCreationTicket> {
  return apiRequest('/ai/agent/runs/creation-token');
}

export const activeAgentReaders = new Map<string, AbortController>();

export function cancelAgentRun(runId: string, creationToken?: string): Promise<unknown> {
  return apiRequest(`/ai/agent/runs/${encodeURIComponent(runId)}/cancel`, {
    method: 'POST', headers: creationToken ? { 'X-Agent-Creation-Token': creationToken } : {},
  });
}

/**
 * 幂等取消（需求12 补发用）：服务端已无该任务（404 不存在 / 410 已过保留期）视为取消成功，
 * 只有网络或其它错误才抛出，调用方据此保留「待补发意图」。不改变流式协议与取消接口本身。
 */
export async function cancelAgentRunIdempotent(runId: string, creationToken?: string): Promise<void> {
  try {
    await cancelAgentRun(runId, creationToken);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 410)) return;
    throw error;
  }
}

/** Abort disconnects this reader; only cancelAgentRun stops server work. */
export async function runAgentStream(
  options: AgentRunOptions,
  handlers: AgentStreamHandlers = {},
  signal?: AbortSignal
): Promise<void> {
  const { resume, lastEventId, creation_token, ...request } = options;
  if (!request.run_id) throw new Error('缺少任务编号');
  return consumeAgentStream<AgentStreamEvent>({
    url: apiUrl('/ai/agent/stream'), token: getToken(),
    options: { ...request, run_id: request.run_id }, creationToken: creation_token,
    resume, lastEventId, signal, ...handlers,
  });
}

export interface AgentToolRetryResult {
  ok: boolean;
  ms: number;
  summary: string;
  data?: unknown;
  kbHits?: AgentKbHit[];
  webHits?: AgentWebHit[];
  noteRef?: AgentNoteRef;
  error?: string;
}

/** 失败步骤重试：单独执行一次工具（同一权限过滤） */
export async function retryAgentTool(
  name: string,
  args: Record<string, unknown> | undefined,
  ctx: { pageId?: string; spaceId?: string; agentId?: AgentId } = {}
): Promise<AgentToolRetryResult> {
  return apiRequest<AgentToolRetryResult>('/ai/agent/tool', {
    method: 'POST',
    body: JSON.stringify({ name, args, ...ctx }),
  });
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...init.headers as Record<string, string> };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(apiUrl(path), { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  // 带 status 抛出：补发取消需要按 404/410 判定「服务端已无该任务」
  if (!res.ok) throw new ApiError(data.error ?? `请求失败 (${res.status})`, res.status);
  return data;
}

export type TextTaskKind = 'summarize' | 'continue' | 'translate' | 'polish' | 'table';

/** 选中文本伴写：POST /api/ai/text-task/stream（SSE meta/delta/done/error） */
export async function runTextTaskStream(
  options: {
    task: TextTaskKind;
    text: string;
    title?: string;
    targetLang?: string;
  },
  handlers: { onDelta?: (chunk: string) => void; onError?: (message: string) => void } = {},
  signal?: AbortSignal
): Promise<string> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(apiUrl('/ai/text-task/stream'), {
    method: 'POST',
    headers,
    body: JSON.stringify(options),
    signal,
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `请求失败 (${res.status})`);
  }
  if (!res.body) throw new Error('未收到流式响应');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let output = '';
  let streamError: string | null = null;

  const handlePayload = (payload: string) => {
    try {
      const event = JSON.parse(payload) as {
        type: 'meta' | 'delta' | 'done' | 'error';
        content?: string;
        message?: string;
      };
      if (event.type === 'delta' && event.content) {
        output += event.content;
        handlers.onDelta?.(event.content);
      } else if (event.type === 'error' && event.message) {
        streamError = event.message;
        handlers.onError?.(event.message);
      }
    } catch {
      /* ignore malformed chunk */
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: true });
      buffer = parseSseBuffer(buffer, handlePayload);
    }
    if (done) break;
  }
  if (buffer.trim()) parseSseBuffer(`${buffer}\n`, handlePayload);
  if (streamError) throw new Error(streamError);
  return output;
}
