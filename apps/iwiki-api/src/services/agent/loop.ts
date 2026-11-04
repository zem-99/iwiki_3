import {
  streamChatCompletion,
  type ChatMessage,
  type ChatToolCall,
  type ChatToolDefinition,
  type StreamCallResult,
  type StreamChunkHandlers,
  type UsageInfo,
} from '../openai-chat.js';
import {
  AGENT_TOOLS,
  executeTool,
  type AgentNoteRef,
  type AgentToolContext,
  type KbHit,
} from './tools.js';
import { loadUserMemoriesForPrompt } from './user-memory.js';
import { compactAgentContext, estimateMessagesTokens, estimateTokens } from './context-compactor.js';
import { getModelContextWindow } from '../platform-settings.js';
import { createImageCache, MAX_IMAGES_PER_RUN, MAX_USER_IMAGES, resolveImageToDataUrl } from './image-resolver.js';
import type { ChatContentPart } from '../openai-chat.js';
import type { WebSearchHit } from '../web-search.js';
import { AGENT_DEFINITIONS, isAgentId, isDomainAgentId, type AgentId, type DomainAgentId } from './domains.js';
import {
  DELEGATE_AGENT_TOOL,
  delegateToolDefinition,
  domainToolDefinitions,
  executeDomainTool,
} from './domain-tools.js';
import type { AgentToolResult } from './tools.js';

/**
 * Wiki Agent 工具调用循环（ReAct / OpenAI function calling）。
 *
 * - 每轮流式输出：thinking → SSE `thinking`；正文说明 → SSE `interlude`（工具间隙的旁白）；
 * - 模型给出 tool_calls → 执行工具并回 `tool_call` / `tool_result` 事件，进入下一轮；
 * - 无 tool_calls 的正文 = 终稿（已在流中输出），收尾 `done` 汇总来源；
 * - `ask_clarify` 反问 → 发 `clarify` 事件结束本轮等待用户补充；
 * - 任何一步失败都发 `error` 事件，绝不静默卡死。
 */

/**
 * Agent 调的模型超时（比 web-search/普通问答宽松）：
 * 每轮都要带工具定义 + 很长的上下文，推理模型还可能先想很久；
 * 太紧会把「模型端偶发卡顿」误报成任务失败。
 * 实测 GLM-5.3-Flash 流式过程中会出现 20~30 秒的静默（限流/排队），之后自己恢复——
 * 静默阈值给足，别把「上游喘口气」当成「连接死了」。
 */
const AGENT_FIRST_BYTE_TIMEOUT_MS = 90_000;
const AGENT_IDLE_TIMEOUT_MS = 120_000;
/** 模型端瞬时抖动（超时/连接重置）最多自动重试这么多次，每次都在过程里显示给用户 */
const MODEL_TIMEOUT_RETRIES = 3;

function isModelTimeout(error: unknown, message: string): boolean {
  return message.includes('响应超时') || (error instanceof Error && error.name === 'TimeoutError');
}

const MAX_TURNS = 10;
/** 单个工具结果回传给模型的最大字符数 */
const MAX_TOOL_RESULT_CHARS = 12000;
/** 单工具执行上限：抓取/搜索自身 10s 超时，外层加余量兜底（DB 写入类工具留裕量） */
const TOOL_TIMEOUT_MS = 12_000;
/** 长等待心跳间隔：期间无任何事件时向 SSE 写 ping，防代理断连 + 客户端判活 */
const PING_INTERVAL_MS = 15_000;
/** 静默超过这么久就在界面上说明「还在等模型」，避免用户以为卡死 */
const SILENCE_NOTICE_MS = 30_000;
/** 联网类工具名（allowWeb=false 时从工具表中剔除） */
const WEB_TOOL_NAMES = new Set(['search_web', 'fetch_url']);
const WRITE_TOOL_NAMES = new Set([
  'write_note', 'create_markdown_doc', 'create_doc', 'upsert_markdown_doc',
  'append_to_doc', 'edit_doc', 'edit_page_config', 'remember_user',
]);

/** 状态栏用的 run 级累计用量与耗时 */
export type AgentUsageTotals = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** 命中缓存的输入 token */
  cachedTokens: number;
  /** 未命中缓存的输入 token */
  cacheMissTokens: number;
  /** 模型调用次数 */
  calls: number;
  /** 已完成的工具调用步数 */
  steps: number;
  /** 当前进行到第几轮 */
  turns: number;
  /** 模型用时（含重试与续写） */
  modelMs: number;
  /** 工具调用累计用时 */
  toolMs: number;
  /** 首 token 延迟累计（ttftMsSum / ttftCount 得平均） */
  ttftMsSum: number;
  ttftCount: number;
  /** 上游未返回 usage、数字按字符估算 */
  estimated: boolean;
};

/** 上下文占用构成（估算后按真实 prompt_tokens 等比缩放） */
export type AgentContextUsage = {
  windowTokens: number;
  promptTokens: number;
  system: number;
  tools: number;
  dialogue: number;
  estimated: boolean;
};

export type AgentSseEvent =
  | { type: 'meta'; model: string; agent: true; agentId: AgentId; maxTurns: number }
  | { type: 'usage'; turn: number; totals: AgentUsageTotals; context: AgentContextUsage }
  | { type: 'ping'; ts: number }
  | { type: 'cancelled' }
  | { type: 'progress'; stage: string; toolCallId?: string; linkIndex?: number }
  | { type: 'thinking'; content: string }
  | { type: 'interlude'; content: string }
  | { type: 'delta'; content: string }
  | {
      type: 'tool_call';
      id: string;
      name: string;
      argsSummary: string;
      args?: Record<string, unknown>;
      turn: number;
    }
  | {
      type: 'tool_result';
      id: string;
      name: string;
      ok: boolean;
      ms: number;
      summary: string;
      /** 降级成功（未配置/未开启联网/上游抖动）：前端灰显卡片，不算失败 */
      degraded?: boolean;
      error?: string;
      kbHits?: KbHit[];
      webHits?: WebSearchHit[];
      noteRef?: AgentNoteRef;
      /** 人类可读的结果详情（读取/检索类工具的正文或条目文本），前端卡片展开展示 */
      detail?: string;
      /** read_image 的原始图片地址（卡片缩略图用；绝不能是 data URL，事件要能进 journal） */
      imageUrl?: string;
    }
  | { type: 'clarify'; question: string }
  | {
      type: 'done';
      kbCitations: KbHit[];
      webCitations: WebSearchHit[];
      notes: AgentNoteRef[];
      turns: number;
    }
  | { type: 'error'; message: string; fatal: boolean };

type RunOptions = {
  userId: string;
  ctx: AgentToolContext;
  question: string;
  model: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  /** 是否允许 search_web / fetch_url（前端「含全网」勾选，默认允许） */
  allowWeb?: boolean;
  /** 用户主动联网补充：先实际搜索，再交给模型；只读，避免重复写入笔记。 */
  webSearchFirst?: boolean;
  /** 显式停止/运行期限触发取消；断开 SSE 连接本身不取消。 */
  signal?: AbortSignal;
  /** 用户随消息上传的图片地址（http(s) 或平台 upload 路径；服务端解析成多模态内容） */
  images?: string[];
  agentId?: AgentId;
  delegationDepth?: number;
  /** 跨领域回退时排除来源 Agent，防止 A → Super → A 循环。 */
  excludeAgent?: DomainAgentId;
  write: (event: AgentSseEvent) => void;
  isAborted: () => boolean;
};

const SYSTEM_PROMPT = `你是 sse-iwiki（企业知识库平台）的 Wiki Agent，可以调用工具多步完成用户的任务。

可用工具见 function 定义。行为准则：
1. 必须实际调用工具获取信息，禁止只说要做什么而不调用工具：涉及「我们空间 / 权限 / 文档内容」的问题优先 search_kb 或 list_docs + read_doc；知识库没有的外部内容可用联网两段式——先 search_web 搜索，再对相关 URL 调 fetch_url 精读正文，不要只凭搜索摘要下结论（引用时注明来自网络）。
2. 证据不足就继续检索，不要编造。read_doc 内容超长被截断时，先 get_doc_outline 再按需阅读。
3. 工具返回 degraded（降级）或 error 时，按其 hint 调整策略（换关键词、换来源、或改用知识库），不要重复完全相同的失败调用；连续失败两次就放弃该途径并如实说明。
4. 工具间隙如需向用户解释进展，输出一小段说明文字（会被单独展示）；最终回答在所有工具调用完成后一次性完整输出。
5. 写文档要分清 note 与正式文档：总结多篇文档、调研、会议纪要等复杂任务完成后，可把**AI 自己的阶段性结论**整理成 note——调 write_note（默认写入用户个人空间「我的文档」），正文以 3 句摘要开头，并把它引用的 doc_id 放进 source_refs。但用户要写正式文档、成稿、教程、方案、制度，或明确说「写到 XX 空间/写成文档」时，必须调 create_markdown_doc（Markdown 正式文档）或 create_doc（富文本文档）；需要反复维护同一篇时用 upsert_markdown_doc。**不要用 write_note 代替正式文档**。
6. 用户请求的信息确实不足时用 ask_clarify 反问，不要瞎猜。
7. 回答使用简体中文，条理清晰，可用 Markdown；引用文档内容时在句末标注来源文档标题，如（《三级权限配置指南》）。
8. 无权限或检索不到时如实说明，不要假设内容存在。
9. 长期记忆（让 Agent 越用越顺手）：当用户透露出**稳定的偏好、称呼、长期事实或工作习惯**——例如「以后都先给结论」「我们组用词偏好叫 XX」「我是这次评审的负责人」——就静默调用 remember_user 记下：不要停下来专门询问、不要向用户宣布「我记住了」、不要改变当前任务节奏；一次性任务、当前会话细节、密码等敏感信息不要存。相关的记忆已自动注入上下文，recall_user 仅在需要确认某条细节时才调用。
10. 图片（多模态）：用户随消息上传的图片会直接出现在上下文里，看图回答即可；文档正文里的图片（read_doc 结果会给出图片清单）或公网图片，需要其内容时调 read_image 读取（单次会话最多 3 张，别重复读同一张）。图片内容与文字冲突时以图片为准并说明。`;

function truncate(s: string, max = MAX_TOOL_RESULT_CHARS): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n…(截断，剩余内容省略)`;
}

function parseArgs(raw: string): { args: Record<string, unknown>; parseError?: string } {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { args: {} };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { args: {}, parseError: '参数不是 JSON 对象' };
    }
    return { args: parsed as Record<string, unknown> };
  } catch (e) {
    return { args: {}, parseError: e instanceof Error ? `参数 JSON 解析失败：${e.message.slice(0, 80)}` : '参数 JSON 解析失败' };
  }
}

/** 工具卡片上的入参摘要 */
function summarizeArgs(name: string, args: Record<string, unknown>): string {
  const s = (v: unknown) => String(v ?? '');
  switch (name) {
    case 'search_kb':
      return `「${s(args.query).slice(0, 40)}」${args.space_id ? '· 指定空间' : args.scope && args.scope !== 'my_all' ? `· ${s(args.scope)}` : ''}`;
    case 'search_web':
      return `「${s(args.query).slice(0, 40)}」`;
    case 'fetch_url': {
      const raw = s(args.url);
      try {
        return new URL(raw).hostname;
      } catch {
        return raw.slice(0, 40);
      }
    }
    case 'read_doc':
      return s(args.doc_path) || s(args.doc_id);
    case 'list_docs':
      return s(args.space_id) + (args.parent_id ? ` / ${s(args.parent_id)}` : '');
    case 'write_note':
      return `《${s(args.title).slice(0, 30)}》${args.space_id ? ` → ${s(args.space_id)}` : ' → 我的文档'}`;
    case 'create_markdown_doc':
    case 'create_doc':
    case 'upsert_markdown_doc':
      return `《${s(args.title).slice(0, 30)}》→ ${s(args.space_name) || s(args.space_id)}`;
    case 'append_to_doc':
      return s(args.doc_id) || '当前文档';
    case 'get_doc_outline':
      return s(args.doc_id) || '当前文档';
    case 'list_doc_tree':
      return '整棵可读文档树';
    case 'list_recent_docs':
      return args.limit ? `最近 ${args.limit} 篇` : '最近阅读';
    case 'remember_user':
      return s(args.content).slice(0, 36);
    case 'recall_user':
      return s(args.query) || '全部记忆';
    case 'ask_clarify':
      return s(args.question).slice(0, 40);
    case 'search_course_resources':
    case 'search_competition_and_teams':
    case 'search_activity_notifications':
    case 'search_research_projects':
    case 'search_student_work':
    case 'search_domain_kb':
      return `「${s(args.query).slice(0, 50)}」`;
    case 'get_my_party_progress':
      return '本人';
    case 'get_party_records':
      return s(args.query) ? `「${s(args.query).slice(0, 40)}」` : '最近记录';
    case 'get_party_cohort_stats':
      return [args.grade, args.classId].filter(Boolean).join(' · ') || '权限范围内';
    case 'get_my_team_applications':
      return s(args.query) ? `「${s(args.query).slice(0, 40)}」` : '我发布的组队帖';
    case DELEGATE_AGENT_TOOL:
      return s(args.task).slice(0, 60);
    default:
      return Object.keys(args).length ? JSON.stringify(args).slice(0, 60) : '';
  }
}

/**
 * 把工具结果整理成**人类可读的详情**（前端工具卡片展开后展示，回答「工具到底拿到了什么」）。
 * 检索/读取类给正文或条目文本；写操作与搜索命中类前端已有专门渲染，不给 detail。
 */
function summarizeResultData(name: string, data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const d = data as Record<string, unknown>;
  const text = (v: unknown, max: number): string | undefined => {
    const s = typeof v === 'string' ? v : '';
    return s ? `${s.slice(0, max)}${s.length > max ? '\n…（截断）' : ''}` : undefined;
  };

  switch (name) {
    case DELEGATE_AGENT_TOOL:
      return text(d.answer, 2000);
    case 'read_doc':
    case 'read_current_doc':
      return text(d.content, 800);
    case 'fetch_url':
      return text(d.content, 600);
    case 'get_doc_outline': {
      const outline = Array.isArray(d.outline) ? (d.outline as { level: number; text: string }[]) : [];
      return outline.length
        ? outline.slice(0, 30).map((o) => `${'  '.repeat(Math.max(0, (o.level ?? 1) - 1))}H${o.level ?? 1} ${o.text ?? ''}`).join('\n')
        : undefined;
    }
    case 'list_spaces': {
      const spaces = Array.isArray(d.spaces) ? (d.spaces as { name?: string; description?: string }[]) : [];
      return spaces.length
        ? spaces.slice(0, 30).map((sp) => `· ${sp.name ?? ''}${sp.description ? ` — ${String(sp.description).slice(0, 40)}` : ''}`).join('\n')
        : undefined;
    }
    case 'list_docs':
    case 'list_recent_docs': {
      const docs = Array.isArray(d.docs) ? (d.docs as { title?: string; updatedAt?: string }[]) : [];
      return docs.length
        ? docs.slice(0, 30).map((doc) => `· ${doc.title ?? ''}${doc.updatedAt ? `（${String(doc.updatedAt).slice(0, 10)}）` : ''}`).join('\n')
        : undefined;
    }
    case 'list_doc_tree': {
      const spaces = Array.isArray(d.spaces) ? (d.spaces as { space_name?: string; docs?: unknown[] }[]) : [];
      const lines: string[] = [];
      const walk = (nodes: unknown[], depth: number) => {
        for (const node of nodes) {
          if (lines.length >= 40) { lines.push('…（更多子级省略）'); return; }
          const n = node as { title?: string; children?: unknown[] };
          lines.push(`${'  '.repeat(depth)}· ${n.title ?? ''}`);
          if (Array.isArray(n.children)) walk(n.children, depth + 1);
        }
      };
      for (const sp of spaces) {
        if (lines.length >= 40) { lines.push('…'); break; }
        lines.push(`【${sp.space_name ?? ''}】`);
        if (Array.isArray(sp.docs)) walk(sp.docs, 1);
      }
      return lines.length ? lines.join('\n') : undefined;
    }
    case 'recall_user': {
      const memories = Array.isArray(d.memories) ? (d.memories as { content?: string; kind?: string }[]) : [];
      return memories.length
        ? memories.map((m) => `· [${m.kind ?? ''}] ${m.content ?? ''}`).join('\n')
        : '（没有相关记忆）';
    }
    default:
      return undefined; // search_kb/web 命中、笔记引用、写操作：前端已有专门渲染或 summary 足够
  }
}

/** 工具执行超时包裹：到时返回可降级的错误结果，绝不挂死循环 */async function withTimeout(
  p: Promise<import('./tools.js').AgentToolResult>,
  ms: number
): Promise<import('./tools.js').AgentToolResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<import('./tools.js').AgentToolResult>((resolve) => {
    timer = setTimeout(
      () =>
        resolve({
          ok: false,
          data: { error: 'tool_timeout', hint: '该步骤执行超时；请调整参数重试或换一种方式获取信息' },
          summary: '该步骤超时，已跳过',
        }),
      ms
    );
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runAgentStream(opts: RunOptions): Promise<void> {
  const { userId, ctx, model, write, isAborted, signal } = opts;
  const agentId = opts.agentId ?? 'super';
  const definition = AGENT_DEFINITIONS[agentId];
  const delegationDepth = opts.delegationDepth ?? 0;

  write({ type: 'meta', model, agent: true, agentId, maxTurns: MAX_TURNS });

  const prior = opts.history
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
    .slice(-8)
    .map((m) => ({ role: m.role, content: m.content }));

  // 联网权限服务端强制：未开启「含全网」时直接把联网工具从工具表中剔除（不再只靠 prompt 约束）
  const allowWeb = opts.allowWeb !== false;
  const canDelegate = delegationDepth === 0 || (delegationDepth === 1 && agentId === 'super');
  const baseTools = agentId === 'super'
    ? AGENT_TOOLS.filter((tool) => delegationDepth === 0 || !WRITE_TOOL_NAMES.has(tool.function.name))
    : [];
  const availableTools = [
    ...baseTools,
    ...domainToolDefinitions(agentId),
    ...(canDelegate ? [delegateToolDefinition(agentId !== 'super')] : []),
  ].filter(t =>
    (allowWeb || !WEB_TOOL_NAMES.has(t.function.name)) &&
    (!opts.webSearchFirst || !['write_note', 'create_markdown_doc', 'create_doc', 'upsert_markdown_doc', 'append_to_doc'].includes(t.function.name))
  );

  const baseSystemPrompt = agentId === 'super' ? `${SYSTEM_PROMPT}\n\n${definition.prompt}` : definition.prompt;
  const systemPrompt = allowWeb || agentId !== 'super'
    ? baseSystemPrompt
    : `${baseSystemPrompt}\n10. 本次任务用户未开启「含全网」，联网工具不可用，仅依据知识库内容回答；知识库没有的内容如实说明。`;

  /*
   * 挂载文档必须显式告知，否则模型不知道「当前文档」存在——
   * 用户挂了文档问「描述当前文档内容」，模型只会看到问题文本，
   * 之前直接走检索然后回答「没有命中」，就是缺了这段提示。
   */
  const mountedDocHint = agentId === 'super' && ctx.currentDocId
    ? `\n\n用户当前挂载了一篇文档（doc_id: ${ctx.currentDocId}）。凡涉及「当前文档 / 这篇文档 / 本文 / 刚才那篇」的问题，必须先调用 read_current_doc 读取全文（或先 get_doc_outline 看大纲再按需 read_doc），基于真实内容回答，禁止凭空描述，也不要只做关键词检索。`
    : '';

  /*
   * 「自选文档」模式：会话里挂着的那几篇也要点名告诉模型，
   * 否则用户问「总结我挂的这几篇」时模型既不知道 doc_id 也没法检索，只会回一句读不到。
   */
  const extraMounted = agentId === 'super' ? (ctx.mountedDocs ?? []).filter(
    (d) => d?.id && d.id !== ctx.currentDocId
  ) : [];
  const mountedListHint = extraMounted.length
    ? `\n\n用户本次还挂载了这些知识库文档：${extraMounted
        .map((d) => `《${d.title?.trim() || d.id}》(doc_id: ${d.id})`)
        .join('、')}。涉及它们的问题请先用 read_doc 读取正文（或 get_doc_outline 看大纲）再回答，不要只做关键词检索，也不要凭空描述。`
    : '';

  /*
   * 本地文件正文直接进上下文：这类内容不在知识库里，检索工具永远搜不到，
   * 只有随请求带上来模型才看得到（用户拖进来的 txt/md 等）。
   */
  const localDocsBlock = (ctx.localDocs ?? []).length
    ? `\n\n## 用户附加的本地文件（不在知识库中，正文如下，可直接引用；引用时说明文件名）\n${(ctx.localDocs ?? [])
        .map((d) => `### ${d.name}\n${d.text}`)
        .join('\n\n')}`
    : '';

  /*
   * 用户独有记忆自动注入：跨会话积累的用户画像随 system prompt 进上下文，
   * Agent「天生记得」这位用户的偏好与习惯——用户全程无感知。
   */
  const memories = loadUserMemoriesForPrompt(userId);
  const memoryBlock = memories.length
    ? `\n\n## 关于这位用户的长期记忆（跨会话积累；回答时自然遵循即可，不要主动向用户复述或列举）\n${memories.map((m) => `- ${m}`).join('\n')}`
    : '';

  const fullSystemPrompt = `${systemPrompt}${mountedDocHint}${mountedListHint}${localDocsBlock}${memoryBlock}`;

  const messages: ChatMessage[] = [
    { role: 'system', content: fullSystemPrompt },
    ...prior,
    { role: 'user', content: opts.question },
  ];

  /* ---------- 状态栏数据：run 级用量/耗时累计 ---------- */
  const usageTotals: AgentUsageTotals = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    cachedTokens: 0,
    cacheMissTokens: 0,
    calls: 0,
    steps: 0,
    turns: 0,
    modelMs: 0,
    toolMs: 0,
    ttftMsSum: 0,
    ttftCount: 0,
    estimated: false,
  };

  /**
   * 上下文构成：系统提示词 / 工具定义 / 对话消息三段字符估算，
   * 再用本轮真实 prompt_tokens 等比缩放（拿不到 usage 时直接用估算值并标 estimated）。
   */
  function buildContextUsage(callUsage: UsageInfo | undefined): AgentContextUsage {
    const windowTokens = getModelContextWindow(model);
    const estSystem = estimateTokens(fullSystemPrompt);
    const estTools = availableTools.length ? estimateTokens(JSON.stringify(availableTools)) : 0;
    // messages[0] 是 system，已在上面单算，避免重复计入
    const estDialogue = estimateMessagesTokens(messages.slice(1));
    const estTotal = Math.max(1, estSystem + estTools + estDialogue);
    const real = callUsage?.promptTokens;
    const scale = real && real > 0 ? real / estTotal : 1;
    return {
      windowTokens,
      promptTokens: real ?? Math.round(estTotal),
      system: Math.round(estSystem * scale),
      tools: Math.round(estTools * scale),
      dialogue: Math.round(estDialogue * scale),
      estimated: !callUsage,
    };
  }

  /** 每轮模型调用后把累计值作为一条小事件发出（非终态，journal/重放天然支持） */
  function emitUsage(turn: number, callResult: StreamCallResult): void {
    usageTotals.calls += 1;
    usageTotals.turns = turn;
    usageTotals.modelMs += callResult.timing.durationMs;
    if (callResult.timing.ttftMs !== null) {
      usageTotals.ttftMsSum += callResult.timing.ttftMs;
      usageTotals.ttftCount += 1;
    }
    if (callResult.usage) {
      usageTotals.promptTokens += callResult.usage.promptTokens;
      usageTotals.completionTokens += callResult.usage.completionTokens;
      usageTotals.totalTokens += callResult.usage.totalTokens;
      usageTotals.cachedTokens += callResult.usage.cachedTokens;
      usageTotals.cacheMissTokens += callResult.usage.cacheMissTokens;
    } else {
      // 上游没给 usage：标记为估算，前端加「≈」提示，别把估算当精确值展示
      usageTotals.estimated = true;
    }
    writeTouched({
      type: 'usage',
      turn,
      totals: { ...usageTotals },
      context: buildContextUsage(callResult.usage),
    });
    if (callResult.imagesDropped > 0) {
      // 如实转述上游原因（可能是「不支持图片」，也可能是「图片把上下文顶爆了」）
      writeTouched({
        type: 'interlude',
        content: callResult.imagesDroppedReason
          ? `图片未能交给模型（${callResult.imagesDroppedReason}），本次已忽略 ${callResult.imagesDropped} 张图片继续；可尝试换一张更小的图。`
          : `当前模型不支持图片输入，本次已忽略 ${callResult.imagesDropped} 张图片并按纯文本继续。`,
      });
    }
  }

  const kbByPage = new Map<string, KbHit>();
  const webByUrl = new Map<string, WebSearchHit>();
  const notes: AgentNoteRef[] = [];
  /** 待模型修复的逻辑步骤；修正调用的 ID 可能与第一次不同。 */
  const repairAttempts = new Map<string, number>();

  /** 长等待心跳：模型/工具执行期间定时写 ping（客户端判活 + 防代理空闲断连） */
  let lastEventAt = Date.now();
  let lastNoticeAt = 0;
  const startPing = () => {
    const timer = setInterval(() => {
      const silentMs = Date.now() - lastEventAt;
      if (silentMs >= PING_INTERVAL_MS) {
        lastEventAt = Date.now();
        write({ type: 'ping', ts: Date.now() });
      }
      /*
       * 上游静默超过 30 秒是真实存在的（限流/排队），这时候界面上什么都没有，
       * 用户会以为卡死了并去点停止。主动说一句「还在等模型」，并把已等时长摆出来。
       */
      if (silentMs >= SILENCE_NOTICE_MS && Date.now() - lastNoticeAt >= SILENCE_NOTICE_MS) {
        lastNoticeAt = Date.now();
        writeTouched({
          type: 'interlude',
          content: `正在等待模型响应…（已等待 ${Math.round(silentMs / 1000)} 秒，连接正常）`,
        });
      }
    }, 2_000);
    return () => clearInterval(timer);
  };
  const touch = () => {
    lastEventAt = Date.now();
  };
  const writeTouched = (event: AgentSseEvent) => {
    touch();
    write(event);
  };

  async function executeDelegatedAgent(args: Record<string, unknown>): Promise<AgentToolResult> {
    const target = args.agent;
    const task = String(args.task ?? '').trim();
    if (!isAgentId(target)) return { ok: false, summary: '目标 Agent 不存在', data: { error: 'unknown_agent' } };
    if (!task || task.length > 4000) return { ok: false, summary: '子 Agent 任务需要 1–4000 字符', data: { error: 'invalid_task' } };
    const allowed = agentId === 'super'
      ? isDomainAgentId(target) && target !== opts.excludeAgent
      : delegationDepth === 0 && target === 'super';
    if (!allowed) return { ok: false, summary: '不允许的 Agent 调用或循环回退', data: { error: 'delegation_forbidden', agent: target } };

    let draft = '';
    let answer = '';
    let clarifyQuestion = '';
    let failure = '';
    const childKb = new Map<string, KbHit>();
    const childWeb = new Map<string, WebSearchHit>();
    await runAgentStream({
      userId,
      ctx,
      question: task,
      model,
      history: [],
      allowWeb,
      signal,
      agentId: target,
      delegationDepth: delegationDepth + 1,
      excludeAgent: agentId === 'super' ? opts.excludeAgent : agentId,
      write: (event) => {
        if (event.type === 'delta') draft += event.content;
        if (event.type === 'tool_call') draft = '';
        if (event.type === 'done') {
          answer = draft.trim();
          for (const hit of event.kbCitations) childKb.set(hit.pageId, hit);
          for (const hit of event.webCitations) childWeb.set(hit.url, hit);
        }
        if (event.type === 'clarify') clarifyQuestion = event.question;
        if (event.type === 'error') failure = event.message;
      },
      isAborted,
    });
    if (failure) return { ok: false, summary: `${AGENT_DEFINITIONS[target].label}调用失败：${failure}`, data: { error: 'agent_failed', agent: target, message: failure } };
    if (clarifyQuestion) return { ok: true, summary: `${AGENT_DEFINITIONS[target].label}需要补充信息`, data: { agent: target }, needClarify: true, clarifyQuestion };
    if (!answer) return { ok: false, summary: `${AGENT_DEFINITIONS[target].label}未返回答案`, data: { error: 'empty_agent_answer', agent: target } };
    const kbHits = [...childKb.values()];
    const webHits = [...childWeb.values()];
    return {
      ok: true,
      summary: `${AGENT_DEFINITIONS[target].label}已返回`,
      data: { agent: target, answer, kbCitations: kbHits, webCitations: webHits },
      kbHits,
      webHits,
    };
  }

  async function executeCurrentTool(name: string, args: Record<string, unknown>): Promise<AgentToolResult> {
    if (name === DELEGATE_AGENT_TOOL) return executeDelegatedAgent(args);
    if (agentId !== 'super') return executeDomainTool(userId, agentId, name, args);
    return executeTool(userId, ctx, name, args, { allowWeb, signal, imageCache });
  }

  /*
   * 用户随消息上传的图片：解析成 data URL 并替换掉最后一条 user 消息
   * （在这里做是因为它要用到 writeTouched 发提示；messages 此时还只有
   *  system + 历史 + 本轮问题，替换尾部不会打乱顺序）。
   */
  const imageCache = createImageCache();
  const userImages = (opts.images ?? []).slice(0, MAX_USER_IMAGES);
  if (userImages.length) {
    const parts: ChatContentPart[] = [{ type: 'text', text: opts.question }];
    const failed: string[] = [];
    for (const url of userImages) {
      try {
        const resolved = await resolveImageToDataUrl(url, { cache: imageCache, signal });
        parts.push({ type: 'image_url', image_url: { url: resolved.dataUrl } });
      } catch (error) {
        const reason = error instanceof Error ? error.message : '读取失败';
        console.warn(`[agent] 用户附图解析失败 user=${userId} url=${url.slice(0, 120)}: ${reason}`);
        failed.push(reason);
      }
    }
    if (parts.length > 1) {
      messages[messages.length - 1] = { role: 'user', content: parts };
    }
    if (failed.length) {
      writeTouched({
        type: 'interlude',
        content: `有 ${failed.length} 张图片无法读取，本次已忽略（${failed.join('；').slice(0, 200)}）。`,
      });
    }
  }
  /** read_image 单 run 读图计数（限流，避免一次任务把大量图片塞进上下文） */
  let imagesReadInRun = 0;

  /**
   * 调模型：超时放宽（Agent 每轮上下文长、工具定义多），瞬时抖动自动重试。
   * 重试逻辑在 openai-chat 里（只在首字节都没等到时重试），这里负责两件事：
   * - 把「正在重试」写进过程里，让用户看见，而不是干等或直接被判超时；
   * - 重试到头仍失败时打日志 + 在报错里说明「已重试 N 次」，避免看着像代码 bug。
   */
  async function callModel(
    callMessages: ChatMessage[],
    handlers: StreamChunkHandlers,
    callOpts: { tool_choice?: 'auto' | 'none' | 'required'; turn?: number } = {}
  ): Promise<StreamCallResult> {
    let retries = 0;
    try {
      return await streamChatCompletion(callMessages, handlers, model, {
        tools: availableTools,
        tool_choice: callOpts.tool_choice,
        signal,
        /*
         * 首字节 30 秒、间隔 10 秒的默认值对 Agent 偏紧：每轮都要带工具定义 + 很长的上下文，
         * 推理模型还可能先想很久，模型端偶发卡顿一下就把整轮任务打死，
         * 用户看到「响应超时」但其实前面的检索、读文档全都成功了。
         */
        firstByteTimeoutMs: AGENT_FIRST_BYTE_TIMEOUT_MS,
        idleTimeoutMs: AGENT_IDLE_TIMEOUT_MS,
        retries: MODEL_TIMEOUT_RETRIES,
        onRetry: ({ attempt, max, message, elapsedMs }) => {
          retries = attempt;
          writeTouched({
            type: 'interlude',
            content: `模型响应偏慢（${message}，已等待 ${Math.round(elapsedMs / 1000)} 秒），正在自动重试（第 ${attempt}/${max} 次）…`,
          });
        },
        // 写到一半被切断：接着写，而不是把整轮（含前面的检索）判死
        onContinue: ({ attempt, writtenChars }) => {
          writeTouched({
            type: 'interlude',
            content: `模型连接中断（已写 ${writtenChars} 字），正在从中断处继续写（第 ${attempt} 次）…`,
          });
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? '');
      console.warn(
        `[agent] 模型调用最终失败 user=${userId} turn=${callOpts.turn ?? 0} retries=${retries}/${MODEL_TIMEOUT_RETRIES} ` +
          `model=${model}: ${message}`
      );
      if (retries > 0 && isModelTimeout(error, message)) {
        // 裸的「响应超时」太像代码 bug，用户会以为是我们写坏了
        throw new Error(`${message}（已自动重试 ${retries} 次仍超时，多为模型服务瞬时卡顿，稍后重试即可）`);
      }
      throw error;
    }
  }

  let linkIndex = 0;
  try {
    if (opts.webSearchFirst) {
      if (!allowWeb) throw new Error('联网补充需要开启含全网');
      if (isAborted()) return;
      messages.push({ role: 'system', content: '本轮是只读联网补充，请依据搜索结果回答，不要创建或修改笔记。' });
      const id = 'initial_web_search';
      const args = { query: opts.question };
      writeTouched({ type: 'progress', stage: 'searching_web', toolCallId: id });
      writeTouched({ type: 'tool_call', id, name: 'search_web', args, argsSummary: summarizeArgs('search_web', args), turn: 0 });
      const started = Date.now();
      const result = await withTimeout(executeTool(userId, ctx, 'search_web', args, { allowWeb, signal, imageCache }), TOOL_TIMEOUT_MS);
      if (isAborted()) return;
      writeTouched({ type: 'tool_result', id, name: 'search_web', ok: result.ok, ms: Date.now() - started,
        summary: result.summary, degraded: result.degraded, error: result.ok ? undefined : result.summary, webHits: result.webHits });
      for (const hit of result.webHits ?? []) webByUrl.set(hit.url, hit);
      messages.push({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: 'search_web', arguments: JSON.stringify(args) } }] });
      messages.push({ role: 'tool', tool_call_id: id, name: 'search_web', content: truncate(JSON.stringify({ ok: result.ok, data: result.data })) });
      writeTouched({ type: 'progress', stage: 'organizing_sources' });
    }
    for (let turn = 1; turn <= MAX_TURNS; turn++) {
      if (isAborted()) return;

      /* 只有顶层 Super Agent 可沉淀压缩摘要；所有子 Agent 都只读。 */
      const canPersistDigest = agentId === 'super' && delegationDepth === 0;
      const compacted = compactAgentContext({ userId, model, messages, persist: canPersistDigest });
      if (compacted.compacted) {
        writeTouched({
          type: 'interlude',
          content: canPersistDigest
            ? `上下文接近窗口上限（${compacted.windowTokens} tokens 的 95%），已压缩此前 ${compacted.removedMessages} 条消息，原文沉淀到你的个人知识库《AI 对话沉淀（自动 · 压缩上下文）》文档，可随时检索召回。`
            : `上下文接近窗口上限（${compacted.windowTokens} tokens 的 95%），已在当前任务内压缩此前 ${compacted.removedMessages} 条消息。`,
        });
      }

      let toolCalls: ChatToolCall[] = [];
      let streamedAnswer = '';
      let modelOutputStarted = false;

      const stopPing = startPing();
      let callResult: StreamCallResult;
      const requireInitialTool = turn === 1 && availableTools.length > 0 && !/^(你好|您好|hi|hello|在吗)[\s!！。]*$/i.test(opts.question.trim());
      const announcedDelegations = new Set<string>();
      const handlers: StreamChunkHandlers = {
        onThinking: (text) => {
          modelOutputStarted = true;
          if (!isAborted()) writeTouched({ type: 'thinking', content: text });
        },
        onContent: (text) => {
          modelOutputStarted = true;
          if (isAborted()) return;
          streamedAnswer += text;
          // 同轮里正文既可能是旁白（后面还有工具调用），也可能是终稿——
          // 先按 delta 流出，若本轮最终有工具调用，前端会把已流出内容折叠为旁白。
          writeTouched({ type: 'delta', content: text });
        },
        onToolCall: (call) => {
          modelOutputStarted = true;
          if (call.function.name !== DELEGATE_AGENT_TOOL || announcedDelegations.has(call.id)) return;
          const { args, parseError } = parseArgs(call.function.arguments);
          if (parseError || !isAgentId(args.agent) || !String(args.task ?? '').trim()) return;
          announcedDelegations.add(call.id);
          writeTouched({
            type: 'tool_call', id: call.id, name: DELEGATE_AGENT_TOOL,
            argsSummary: summarizeArgs(DELEGATE_AGENT_TOOL, args), args, turn,
          });
        },
        onToolCalls: (calls) => {
          modelOutputStarted = true;
          toolCalls = calls;
        },
      };
      try {
        try {
          callResult = await callModel(messages, handlers, { turn, tool_choice: requireInitialTool ? 'required' : 'auto' });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const unsupportedRequired = requireInitialTool && /does not support this tool_choice|tool_choice[^\n]*(?:not supported|unsupported)|不支持.*tool_choice/i.test(message);
          if (!unsupportedRequired || modelOutputStarted) throw error;
          callResult = await callModel(messages, handlers, { turn, tool_choice: 'auto' });
        }
      } finally {
        stopPing();
      }

      if (isAborted()) return;
      // 每轮模型调用后更新状态栏数据（先于工具执行，保证 done 之前一定已发）
      emitUsage(turn, callResult);

      // 无工具调用 → streamedAnswer 即终稿，结束
      if (!toolCalls.length) {
        writeTouched({
          type: 'done',
          kbCitations: [...kbByPage.values()],
          webCitations: [...webByUrl.values()],
          notes,
          turns: turn,
        });
        return;
      }

      // 有工具调用：本轮已流出的正文改为旁白（前端收到 tool_call 后自行折叠 delta 内容）
      const assistantMsg: ChatMessage = {
        role: 'assistant',
        content: streamedAnswer || null,
        tool_calls: toolCalls,
      };
      messages.push(assistantMsg);

      const preparedDelegations = new Map<string, Promise<AgentToolResult>>();
      if (toolCalls.length > 1 && toolCalls.every((call) => call.function?.name === DELEGATE_AGENT_TOOL)) {
        for (const call of toolCalls) {
          const { args, parseError } = parseArgs(call.function?.arguments || '{}');
          if (!announcedDelegations.has(call.id)) {
            writeTouched({
              type: 'tool_call', id: call.id, name: DELEGATE_AGENT_TOOL,
              argsSummary: summarizeArgs(DELEGATE_AGENT_TOOL, args), args, turn,
            });
          }
          preparedDelegations.set(call.id, parseError
            ? Promise.resolve({ ok: false, data: { error: 'invalid_arguments', reason: parseError }, summary: '参数 JSON 无法解析' })
            : executeDelegatedAgent(args).catch((error): AgentToolResult => ({
                ok: false,
                summary: error instanceof Error ? error.message : String(error),
                data: { error: 'agent_failed' },
              })));
        }
      }

      for (const [callIndex, call] of toolCalls.entries()) {
        if (isAborted()) return;
        const name = call.function?.name || '';
        const { args, parseError } = parseArgs(call.function?.arguments || '{}');

        if (!preparedDelegations.has(call.id) && !announcedDelegations.has(call.id)) {
          writeTouched({
            type: 'tool_call',
            id: call.id,
            name,
            argsSummary: summarizeArgs(name, args),
            args,
            turn,
          });
        }

        if (name === 'fetch_url') writeTouched({ type: 'progress', stage: 'fetching_link', toolCallId: call.id, linkIndex: ++linkIndex });
        const started = Date.now();
        // JSON 解析失败直接形成 invalid_arguments，禁止无必填字段工具收到空对象执行。
        let result = preparedDelegations.has(call.id)
          ? await preparedDelegations.get(call.id)!
          : parseError
            ? { ok: false, data: { error: 'invalid_arguments', reason: parseError }, summary: '参数 JSON 无法解析' }
            : opts.webSearchFirst && ['write_note', 'create_markdown_doc', 'create_doc', 'upsert_markdown_doc', 'append_to_doc'].includes(name)
              ? { ok: false, data: { error: 'read_only_continuation' }, summary: '联网补充不会重复写入文档' }
              : name === DELEGATE_AGENT_TOOL
                ? await executeCurrentTool(name, args)
                : await withTimeout(executeCurrentTool(name, args), TOOL_TIMEOUT_MS);
        if (isAborted()) return;
        let ms = Date.now() - started;

        // 参数无效：回喂纠错提示，给模型一次自查修正的机会；仍失败则跳过该步骤
        const isInvalidArgs = !result.ok && (result.data as { error?: string })?.error === 'invalid_arguments';
        // 同一轮的调用位置与工具名代表同一个逻辑步骤；下一轮模型修正时调用 ID 会变化。
        const stepKey = `${name}:${callIndex}`;
        const repairs = repairAttempts.get(stepKey) ?? 0;
        if (isInvalidArgs && repairs < 1) {
          repairAttempts.set(stepKey, repairs + 1);
          const fixHint = parseError
            ? `上一次调用参数解析失败（${parseError}）。请输出合法 JSON 对象参数重试一次。`
            : `上一次调用参数无效（${result.summary}）。请修正参数后重试一次（同一工具最多再试一次）。`;
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            name,
            content: JSON.stringify({ ok: false, error: 'invalid_arguments', hint: fixHint }),
          });
          writeTouched({
            type: 'tool_result',
            id: call.id,
            name,
            ok: false,
            ms,
            summary: '参数无效，已请求模型修正',
            error: result.summary,
          });
          continue;
        }
        if (isInvalidArgs) {
          result = {
            ok: false,
            data: { error: 'invalid_arguments', hint: '参数仍无效，已放弃该步骤' },
            summary: '该步骤失败，已跳过',
          };
          ms = Date.now() - started;
        }

        /*
         * read_image 单 run 读图上限：超限就不再把图喂给模型，降级为可读的错误提示，
         * 否则一次任务可以把几十张图塞进上下文（成本和窗口都吃不消）。
         */
        if (result.imageForModel && imagesReadInRun >= MAX_IMAGES_PER_RUN) {
          result = {
            ...result,
            ok: false,
            imageForModel: undefined,
            data: { error: 'image_budget_exceeded', hint: `单次会话最多读取 ${MAX_IMAGES_PER_RUN} 张图片，请基于已读到的图片与文字信息继续。` },
            summary: `已达单次会话读图上限（${MAX_IMAGES_PER_RUN} 张）`,
          };
        }

        // 状态栏：工具耗时与步数
        usageTotals.steps += 1;
        usageTotals.toolMs += ms;

        writeTouched({
          type: 'tool_result',
          id: call.id,
          name,
          /*
           * 反问（ask_clarify）是「工具执行成功、等着用户补充」，不是失败：
           * 之前按失败下发，前端就把这张卡片画成「失败 + 重试」，
           * 点重试又必然撞上后端「该工具不支持单独执行」的 400。
           */
          ok: result.ok,
          ms,
          summary: result.needClarify
            ? `等待你补充：${result.clarifyQuestion ?? '更多信息'}`
            : result.summary,
          degraded: result.degraded,
          error: result.ok ? undefined : result.summary,
          kbHits: result.kbHits,
          webHits: result.webHits,
          noteRef: result.noteRef,
          detail: result.ok ? summarizeResultData(name, result.data) : undefined,
          // 只带原始 URL（绝不带 data URL：事件会进 journal，且有 8MB/run 预算）
          imageUrl: result.imageForModel?.url,
        });

        if (result.kbHits) {
          for (const hit of result.kbHits) kbByPage.set(hit.pageId, hit);
        }
        if (result.webHits) {
          for (const hit of result.webHits) webByUrl.set(hit.url, hit);
        }
        if (result.noteRef) notes.push(result.noteRef);

        // ask_clarify：本轮终止，等待用户补充
        if (result.needClarify) {
          writeTouched({ type: 'clarify', question: result.clarifyQuestion ?? '请补充更多信息' });
          return;
        }

        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name,
          content: truncate(JSON.stringify({ ok: result.ok, data: result.data })),
        });
        /*
         * read_image：工具结果本身只有文字（协议要求 role:'tool' 的 content 是字符串），
         * 图片以紧跟其后的一条 user 多模态消息喂给模型。
         */
        if (result.imageForModel) {
          imagesReadInRun += 1;
          messages.push({
            role: 'user',
            content: [
              { type: 'text', text: `（以下是 read_image 读取的图片：${result.imageForModel.url}）` },
              { type: 'image_url', image_url: { url: result.imageForModel.dataUrl } },
            ],
          });
        }
        if (name === 'fetch_url' || result.webHits || result.kbHits) {
          writeTouched({ type: 'progress', stage: 'organizing_sources', toolCallId: call.id });
        }
      }
    }

    // 超过 MAX_TURNS：强制要一版结论
    messages.push({
      role: 'user',
      content: `已经执行了 ${MAX_TURNS} 轮工具调用，请基于以上已获取的信息直接给出最终回答，不要再调用工具。`,
    });
    let finalAnswer = '';
    const finalResult = await callModel(
      messages,
      {
        onThinking: (text) => {
          if (!isAborted()) writeTouched({ type: 'thinking', content: text });
        },
        onContent: (text) => {
          if (isAborted()) return;
          finalAnswer += text;
          writeTouched({ type: 'delta', content: text });
        },
      },
      { tool_choice: 'none', turn: MAX_TURNS }
    );
    emitUsage(MAX_TURNS, finalResult);
    writeTouched({
      type: 'done',
      kbCitations: [...kbByPage.values()],
      webCitations: [...webByUrl.values()],
      notes,
      turns: MAX_TURNS,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Agent 执行失败';
    if (!isAborted()) {
      write({ type: 'error', message, fatal: true });
    }
  }
}
