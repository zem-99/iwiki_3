import { Router } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { agentRunStore, isRunId, RunStoreError } from '../services/agent/run-store.js';
import { authMiddleware } from '../middleware/auth.js';
import {
  buildRagSystemPrompt,
  retrieveForQuestion,
} from '../services/ai-rag.js';
import {
  getModelDefinition,
  isKnownModel,
  listAllModels,
  pickDefaultModel,
} from '../services/ai-models.js';
import { streamChatCompletion } from '../services/openai-chat.js';
import {
  getDisabledModelSet,
  getModelDefault,
  isAgentEnabled,
  isModelAvailableToUser,
  isModelConfigured,
} from '../services/platform-settings.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { runAgentStream, type AgentSseEvent } from '../services/agent/loop.js';
import {
  AGENT_TOOLS,
  executeTool,
  type AgentToolContext,
} from '../services/agent/tools.js';
import { isPlatformUploadUrl } from '../services/agent/image-resolver.js';
import { AGENT_DEFINITIONS, DOMAIN_AGENT_IDS, isAgentId, isDomainAgentId, type AgentId } from '../services/agent/domains.js';
import { domainToolDefinitions, executeDomainTool } from '../services/agent/domain-tools.js';

const AGENT_TOOL_NAMES = new Set(AGENT_TOOLS.map((t) => t.function.name));

const router = Router();

type AskScope = 'global' | 'document' | 'space' | 'pages';

/** 文档文本任务：总结 / 续写 / 翻译 / 润色 / 改成表格 */
type TextTaskKind = 'summarize' | 'continue' | 'translate' | 'polish' | 'table';

const TEXT_TASK_KINDS = new Set<TextTaskKind>([
  'summarize',
  'continue',
  'translate',
  'polish',
  'table',
]);
/** 单次文本任务的最大字符数（防止超长文本打爆模型上下文） */
const TEXT_TASK_MAX_CHARS = 30000;
/** 翻译目标语言默认值 */
const TEXT_TASK_DEFAULT_LANG = '英语';
/** 常见目标语言（可自由填写，此处仅做下拉选项） */
const TEXT_TASK_LANGS = [
  '英语',
  '日语',
  '韩语',
  '法语',
  '德语',
  '俄语',
  '西班牙语',
  '繁体中文',
];

/** 解析并校验用户可用的模型，供 ask / text-task 共用 */
function resolveModelForRequest(
  bodyModel: string | undefined,
  isAdmin: boolean
): { error: string; status: number } | { model: string } {
  const modelPayload = listModelsPayload(isAdmin);
  if (!modelPayload.configured) {
    return {
      error: 'AI 服务未配置，请管理员在「平台管理 → AI 问答」配置模型 API Key',
      status: 503,
    };
  }
  const resolvedModel = bodyModel?.trim() || modelPayload.default;
  if (!resolvedModel || !isKnownModel(resolvedModel)) {
    return { error: '不支持的模型', status: 400 };
  }
  if (!isModelConfigured(resolvedModel)) {
    const definition = getModelDefinition(resolvedModel);
    return {
      error: `${definition?.label ?? resolvedModel} 未配置 API Key`,
      status: 503,
    };
  }
  if (!isModelAvailableToUser(resolvedModel, isAdmin)) {
    const definition = getModelDefinition(resolvedModel);
    return {
      error: `${definition?.label ?? resolvedModel} 未对普通用户开放，请联系管理员`,
      status: 403,
    };
  }
  if (getDisabledModelSet().has(resolvedModel)) {
    const definition = getModelDefinition(resolvedModel);
    return {
      error: `${definition?.label ?? resolvedModel} 当前不可用，请切换其他模型`,
      status: 503,
    };
  }
  return { model: resolvedModel };
}

/** 组装文本任务的 system + user 消息（不检索文档，直接基于传入文本） */
function buildTextTaskMessages(
  task: TextTaskKind,
  text: string,
  options: { title?: string; targetLang?: string }
): { role: 'system' | 'user'; content: string }[] {
  const titleNote = options.title ? `\n（文档标题：${options.title}）` : '';
  const system =
    task === 'summarize'
      ? `你是 sse-iwiki 的写作助手。下面是一篇文档${titleNote}。请用简体中文输出 Markdown 结构化的内容摘要：
1. 开头先用一句话概括全文主旨；
2. 再用列表分点概括关键内容与结论；
3. 只依据给定原文，不要编造原文没有的信息；若原文没有实质内容，请如实说明。`
      : task === 'continue'
        ? `你是 sse-iwiki 的写作助手。下面是一篇文档的现有内容${titleNote}。请用与原文相同的语言与 Markdown 风格自然续写：
- 顺着末尾内容的逻辑继续展开，补充合理、具体的细节与示例；
- 不要重复已写内容，不要编造与原文冲突的设定；
- 直接输出续写出的内容本身，不要额外解释。`
        : task === 'polish'
          ? `你是专业的文档润色助手。请润色下面这段文字${titleNote}：
- 修正错别字、语病与标点，使表达更准确流畅；
- 保持原意与信息量不变，不新增观点或编造内容；
- 保持原文语言与 Markdown 结构（标题、列表、代码块等原样保留）；
- 直接输出润色后的全文，不要解释改动。`
          : task === 'table'
            ? `你是专业的文档整理助手。请把下面这段内容整理成 Markdown 表格${titleNote}：
- 提取其中的关键信息（名称、属性、步骤、对比项等）组织为表格，信息多时可拆成多张表并加小标题；
- 表格必须有表头行，内容忠实原文，不遗漏关键信息、不编造数据；
- 保留原文中不适合进表格的说明文字作为表格前后的简短备注；
- 直接输出整理结果。`
            : `你是专业的文档翻译助手。请把下面这篇文档${titleNote}完整翻译成${options.targetLang || TEXT_TASK_DEFAULT_LANG}：
- 保留 Markdown 结构（标题层级、列表、表格、代码块、引用）；
- 忠实原文，不增删内容，不添加额外说明；
- 直接输出译文本身。`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: `## 原文\n\n${text}` },
  ];
}

type AskBody = {
  question?: string;
  model?: string;
  scope?: AskScope;
  pageId?: string;
  spaceId?: string;
  pageIds?: string[];
  searchQuery?: string;
  history?: { role: 'user' | 'assistant'; content: string }[];
  /** 会话里挂载的知识库文档（自选文档模式） */
  mountedDocs?: { id?: string; title?: string }[];
  /** 用户附加的本地文件正文 */
  localDocs?: { name?: string; text?: string }[];
  /** 用户随消息上传的图片地址（多模态；服务端解析后喂给模型） */
  images?: string[];
  /** 是否允许 Agent 联网（search_web / fetch_url），缺省允许 */
  allowWeb?: boolean;
};

/** 本地文件上限：单文件 2 万字、最多 5 个、合计 6 万字，超出直接拒绝而不是悄悄截断 */
const LOCAL_DOC_MAX_CHARS = 20_000;
const LOCAL_DOC_MAX_FILES = 5;
const LOCAL_DOC_TOTAL_CHARS = 60_000;
const MOUNTED_DOC_MAX = 50;
/** 用户附图上限（只收 URL：base64 会撑爆 localStorage 与请求体） */
const USER_IMAGE_MAX = 4;
const USER_IMAGE_URL_MAX_CHARS = 2048;

/**
 * 归一化用户附图：只允许「平台 upload 地址」或 http(s) 公网地址，
 * 由服务端在 loop 里抓取/读取并转成多模态内容（见 agent/image-resolver）。
 */
function sanitizeImages(body: { images?: unknown }): { images: string[] } | { error: string } {
  const raw = Array.isArray(body.images) ? body.images : [];
  if (!raw.length) return { images: [] };
  if (raw.length > USER_IMAGE_MAX) return { error: `图片最多 ${USER_IMAGE_MAX} 张` };
  const seen = new Set<string>();
  const images: string[] = [];
  for (const item of raw) {
    const url = String(item ?? '').trim();
    if (!url) continue;
    if (url.length > USER_IMAGE_URL_MAX_CHARS) return { error: '图片地址过长' };
    if (url.startsWith('data:')) return { error: '图片请先上传后再发送（不支持直接传 base64）' };
    if (!/^https?:\/\//i.test(url) && !isPlatformUploadUrl(url)) {
      return { error: '图片地址必须是 http(s) 链接或本平台上传的图片' };
    }
    if (seen.has(url)) continue;
    seen.add(url);
    images.push(url);
  }
  return { images };
}

/**
 * 归一化「额外挂载文档 / 本地文件」：两个 AI 入口（/ask/stream 旧协议、/agent/stream）共用，
 * 免得一边支持一边漏。返回 error 时按 400 处理。
 */
function sanitizeContextDocs(
  body: { mountedDocs?: unknown; localDocs?: unknown }
): { mountedDocs: { id: string; title?: string }[]; localDocs: { name: string; text: string }[] } | { error: string } {
  const rawMounted = Array.isArray(body.mountedDocs) ? body.mountedDocs : [];
  const mountedDocs = rawMounted
    .map((d) => d as { id?: unknown; title?: unknown })
    .map((d) => ({ id: String(d?.id ?? '').trim(), title: String(d?.title ?? '').trim().slice(0, 300) || undefined }))
    .filter((d) => d.id && d.id.length <= 256)
    .slice(0, MOUNTED_DOC_MAX);
  if (rawMounted.length > MOUNTED_DOC_MAX) return { error: '挂载文档过多' as const };

  const rawLocal = Array.isArray(body.localDocs) ? body.localDocs : [];
  if (rawLocal.length > LOCAL_DOC_MAX_FILES) return { error: `本地文件最多 ${LOCAL_DOC_MAX_FILES} 个` as const };
  const localDocs: { name: string; text: string }[] = [];
  let total = 0;
  for (const item of rawLocal) {
    const d = item as { name?: unknown; text?: unknown };
    const name = String(d?.name ?? '').trim().slice(0, 200) || '未命名文件';
    const text = String(d?.text ?? '');
    if (!text.trim()) return { error: `本地文件「${name}」内容为空` as const };
    if (text.length > LOCAL_DOC_MAX_CHARS) return { error: `本地文件「${name}」超过 ${LOCAL_DOC_MAX_CHARS / 1000}000 字上限` as const };
    total += text.length;
    if (total > LOCAL_DOC_TOTAL_CHARS) return { error: '本地文件合计内容过长' as const };
    localDocs.push({ name, text });
  }
  return { mountedDocs, localDocs };
}

const ASK_SCOPES = new Set<AskScope>(['global', 'document', 'space', 'pages']);

function listModelsPayload(isAdmin: boolean) {
  // 管理员显式标记「当前不可用」的模型（如端点宕机）：对所有用户灰显
  const disabled = getDisabledModelSet();
  const models = listAllModels().map((model) => ({
    id: model.id,
    label: model.label,
    provider: model.provider,
    format: model.format,
    available: isModelAvailableToUser(model.id, isAdmin) && !disabled.has(model.id),
  }));
  const availableIds = models.filter((model) => model.available).map((model) => model.id);
  const defaultModel = pickDefaultModel(availableIds, getModelDefault());

  return {
    models,
    default: defaultModel,
    configured: availableIds.length > 0,
    /** Wiki Agent 工具模式总开关（管理后台） */
    agentEnabled: isAgentEnabled(),
    agents: ['super' as const, ...DOMAIN_AGENT_IDS].map((id) => ({
      id,
      label: AGENT_DEFINITIONS[id].label,
      greeting: AGENT_DEFINITIONS[id].greeting,
    })),
  };
}

function validateAskBody(body: AskBody, isAdmin: boolean) {
  const {
    question,
    model,
    scope: rawScope = 'global',
    pageId,
    spaceId,
    pageIds,
    searchQuery,
    history = [],
    allowWeb,
  } = body;

  if (!question?.trim()) {
    return { error: '缺少 question' as const };
  }

  const scope: AskScope = ASK_SCOPES.has(rawScope) ? rawScope : 'global';

  if (scope === 'document' && !pageId?.trim()) {
    return { error: 'document 范围需要 pageId' as const };
  }
  if (scope === 'space' && !spaceId?.trim()) {
    return { error: 'space 范围需要 spaceId' as const };
  }
  if (scope === 'pages' && (!Array.isArray(pageIds) || pageIds.length === 0)) {
    return { error: 'pages 范围需要非空 pageIds' as const };
  }

  const modelRes = resolveModelForRequest(model, isAdmin);
  if ('error' in modelRes) {
    return { error: modelRes.error, status: modelRes.status };
  }
  const resolvedModel = modelRes.model;

  const cleanedPageIds = Array.isArray(pageIds)
    ? [...new Set(pageIds.map((id) => String(id).trim()).filter(Boolean))].slice(0, 200)
    : undefined;

  const docsRes = sanitizeContextDocs(body);
  if ('error' in docsRes) return { error: docsRes.error };

  const imagesRes = sanitizeImages(body);
  if ('error' in imagesRes) return { error: imagesRes.error };

  return {
    question: question.trim(),
    model: resolvedModel,
    scope,
    pageId: pageId?.trim() || undefined,
    spaceId: spaceId?.trim() || undefined,
    pageIds: cleanedPageIds,
    mountedDocs: docsRes.mountedDocs,
    localDocs: docsRes.localDocs,
    images: imagesRes.images,
    searchQuery,
    history,
    allowWeb,
  };
}

function buildChatMessages(
  userId: string,
  question: string,
  options: {
    scope: AskScope;
    pageId?: string;
    spaceId?: string;
    pageIds?: string[];
    searchQuery?: string;
    history: { role: 'user' | 'assistant'; content: string }[];
  }
) {
  return retrieveForQuestion(userId, question, {
    scope: options.scope,
    pageId: options.pageId,
    spaceId: options.spaceId,
    pageIds: options.pageIds,
    searchQuery: options.searchQuery,
    history: options.history,
  }).then(({ citations, contextBlocks, scopePage }) => {
    if (options.scope === 'document' && options.pageId && !scopePage) {
      return { error: '无权访问该文档' as const, status: 403 as const };
    }

    const system = buildRagSystemPrompt(contextBlocks);
    const prior = options.history
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));

    return {
      citations,
      messages: [
        { role: 'system' as const, content: system },
        ...prior,
        { role: 'user' as const, content: question },
      ],
    };
  });
}

function writeSse(res: import('express').Response, data: unknown) {
  if (res.writableEnded || res.destroyed || !res.writable) return;
  res.write(`data: ${JSON.stringify(data)}\n\n`);
  (res as import('express').Response & { flush?: () => void }).flush?.();
}

router.get('/models', authMiddleware, (req, res) => {
  res.json(listModelsPayload(isPlatformAdmin(req.user!.id)));
});

router.post('/ask', authMiddleware, async (req, res) => {
  const validated = validateAskBody(req.body as AskBody, isPlatformAdmin(req.user!.id));
  if ('error' in validated) {
    res.status(validated.status ?? 400).json({ error: validated.error });
    return;
  }

  const userId = req.user!.id;
  const built = await buildChatMessages(userId, validated.question, {
    scope: validated.scope,
    pageId: validated.pageId,
    spaceId: validated.spaceId,
    pageIds: validated.pageIds,
    searchQuery: validated.searchQuery,
    history: validated.history,
  });

  if ('error' in built) {
    res.status(built.status ?? 403).json({ error: built.error });
    return;
  }

  try {
    let answer = '';
    await streamChatCompletion(
      built.messages,
      {
        onContent: (delta) => {
          answer += delta;
        },
        onThinking: () => {},
      },
      validated.model
    );

    res.json({ answer, citations: built.citations, model: validated.model });
  } catch (e) {
    res.status(502).json({
      error: e instanceof Error ? e.message : 'AI 服务暂时不可用',
    });
  }
});

router.post('/ask/stream', authMiddleware, async (req, res) => {
  const validated = validateAskBody(req.body as AskBody, isPlatformAdmin(req.user!.id));
  if ('error' in validated) {
    res.status(validated.status ?? 400).json({ error: validated.error });
    return;
  }

  const userId = req.user!.id;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  /*
   * 「AI 问答」已从写死的「检索 → 生成」升级为 Agent 工具循环（runAgentStream）：
   * 模型自主决定调 search_kb / read_doc / read_current_doc / search_web + fetch_url /
   * list_doc_tree / write_note 等工具，多步完成任务。
   * 这里把 Agent 的 SSE 事件**转换**成旧协议（meta/retrieval/thinking/delta/done/error），
   * 前端按 type 白名单分发、未知事件静默忽略——因此旧客户端零改动可用；
   * 过程可见性通过把工具调用折叠进 thinking 区实现。
   */
  writeSse(res, { type: 'meta', citations: [], model: validated.model });

  let clientAborted = false;
  req.on('aborted', () => {
    clientAborted = true;
  });

  const convert = (event: AgentSseEvent) => {
    if (clientAborted) return;
    switch (event.type) {
      case 'thinking':
      case 'interlude':
        writeSse(res, { type: 'thinking', content: event.content });
        break;
      /*
       * 正文必须原样透传成旧协议的 delta：Agent 的终稿是逐段 delta 流出来的，
       * 早先这里漏了 delta 分支，落进 default 被丢掉——旧协议客户端（Agent 开关
       * 关闭的面板）于是只看到「思考中 + 检索卡片」，正文一个字都不显示。
       */
      case 'delta':
        writeSse(res, { type: 'delta', content: event.content });
        break;
      case 'tool_call':
        writeSse(res, {
          type: 'thinking',
          content: `调用工具 ${event.name}${event.argsSummary ? `（${event.argsSummary}）` : ''}…`,
        });
        break;
      case 'tool_result': {
        const status = event.ok ? '完成' : `失败：${event.error ?? event.summary}`;
        writeSse(res, {
          type: 'thinking',
          content: `${event.name} ${status}${event.ms ? `（${(event.ms / 1000).toFixed(1)}s）` : ''}`,
        });
        // 知识库命中同步到「检索了什么」卡片，保持与旧版一致的过程可见性
        if (event.kbHits?.length) {
          writeSse(res, {
            type: 'retrieval',
            query: event.summary,
            scope: 'agent',
            documents: event.kbHits.slice(0, 8).map((h) => ({
              pageId: h.pageId,
              spaceId: h.spaceId,
              title: h.title,
            })),
          });
        }
        break;
      }
      case 'clarify':
        writeSse(res, { type: 'delta', content: event.question });
        writeSse(res, { type: 'done' });
        break;
      case 'done':
        // 引用来源在收尾时下发（Agent 是多轮工具调用，开头无法预知引用了哪些）
        writeSse(res, {
          type: 'meta',
          citations: event.kbCitations.slice(0, 12).map((h) => ({
            pageId: h.pageId,
            spaceId: h.spaceId,
            title: h.title,
            score: h.score,
            excerpt: h.excerpt,
          })),
        });
        writeSse(res, { type: 'done' });
        break;
      case 'error':
        writeSse(res, { type: 'error', message: event.message });
        break;
      default:
        break; // ping / progress / cancelled / meta：旧协议无需感知
    }
  };

  try {
    await runAgentStream({
      userId,
      ctx: {
        currentDocId: validated.pageId,
        currentSpaceId: validated.spaceId,
        mountedDocs: validated.mountedDocs,
        localDocs: validated.localDocs,
      },
      question: validated.question,
      model: validated.model,
      history: validated.history ?? [],
      // 旧协议（Agent 开关关闭）也支持附图：同一套多模态解析
      images: validated.images,
      allowWeb: validated.allowWeb !== false,
      write: convert,
      isAborted: () => clientAborted,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'AI 服务暂时不可用';
    if (!clientAborted) {
      writeSse(res, {
        type: 'error',
        message,
      });
    }
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

type TextTaskBody = {
  task?: string;
  text?: string;
  title?: string;
  targetLang?: string;
  model?: string;
};

router.post('/text-task', authMiddleware, async (req, res) => {
  const body = (req.body ?? {}) as TextTaskBody;
  const task = String(body.task ?? '').trim() as TextTaskKind;
  const text = String(body.text ?? '').trim();
  const title = String(body.title ?? '').trim().slice(0, 200) || undefined;
  const targetLang = String(body.targetLang ?? '').trim().slice(0, 20) || undefined;

  if (!TEXT_TASK_KINDS.has(task)) {
    res.status(400).json({ error: '不支持的 task，可选：summarize / continue / translate' });
    return;
  }
  if (!text) {
    res.status(400).json({ error: '缺少 text' });
    return;
  }
  if (text.length > TEXT_TASK_MAX_CHARS) {
    res.status(400).json({
      error: `文本过长（${text.length} 字符），单次最多 ${TEXT_TASK_MAX_CHARS} 字符`,
    });
    return;
  }
  if (task === 'translate' && !targetLang) {
    res.status(400).json({ error: '翻译任务缺少 targetLang' });
    return;
  }

  const modelRes = resolveModelForRequest(body.model, isPlatformAdmin(req.user!.id));
  if ('error' in modelRes) {
    res.status(modelRes.status).json({ error: modelRes.error });
    return;
  }

  const messages = buildTextTaskMessages(task, text, { title, targetLang });
  try {
    let answer = '';
    await streamChatCompletion(
      messages,
      {
        onContent: (delta) => {
          answer += delta;
        },
        onThinking: () => {},
      },
      modelRes.model
    );
    res.json({ answer, model: modelRes.model, task });
  } catch (e) {
    res.status(502).json({
      error: e instanceof Error ? e.message : 'AI 服务暂时不可用',
    });
  }
});

/** 选中文本伴写等场景的流式文本任务（SSE：meta/delta/done/error） */
router.post('/text-task/stream', authMiddleware, async (req, res) => {
  const body = (req.body ?? {}) as TextTaskBody;
  const task = String(body.task ?? '').trim() as TextTaskKind;
  const text = String(body.text ?? '').trim();
  const title = String(body.title ?? '').trim().slice(0, 200) || undefined;
  const targetLang = String(body.targetLang ?? '').trim().slice(0, 20) || undefined;

  if (!TEXT_TASK_KINDS.has(task)) {
    res.status(400).json({ error: '不支持的 task，可选：summarize / continue / translate / polish / table' });
    return;
  }
  if (!text) {
    res.status(400).json({ error: '缺少 text' });
    return;
  }
  if (text.length > TEXT_TASK_MAX_CHARS) {
    res.status(400).json({
      error: `文本过长（${text.length} 字符），单次最多 ${TEXT_TASK_MAX_CHARS} 字符`,
    });
    return;
  }
  if (task === 'translate' && !targetLang) {
    res.status(400).json({ error: '翻译任务缺少 targetLang' });
    return;
  }

  const modelRes = resolveModelForRequest(body.model, isPlatformAdmin(req.user!.id));
  if ('error' in modelRes) {
    res.status(modelRes.status).json({ error: modelRes.error });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  writeSse(res, { type: 'meta', model: modelRes.model, task });

  let clientAborted = false;
  req.on('aborted', () => {
    clientAborted = true;
  });

  try {
    await streamChatCompletion(
      buildTextTaskMessages(task, text, { title, targetLang }),
      {
        onContent: (delta) => {
          if (clientAborted) return;
          writeSse(res, { type: 'delta', content: delta });
        },
        onThinking: () => {},
      },
      modelRes.model
    );
    if (!clientAborted) writeSse(res, { type: 'done' });
  } catch (e) {
    if (!clientAborted) {
      writeSse(res, {
        type: 'error',
        message: e instanceof Error ? e.message : 'AI 服务暂时不可用',
      });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
});

type AgentStreamBody = {
  run_id?: string;
  resume?: boolean;
  question?: string;
  model?: string;
  agentId?: AgentId;
  pageId?: string;
  spaceId?: string;
  mountedDocs?: { id?: string; title?: string }[];
  localDocs?: { name?: string; text?: string }[];
  images?: string[];
  allowWeb?: boolean;
  webSearchFirst?: boolean;
  history?: { role: 'user' | 'assistant'; content: string }[];
};

/** Obtain once per NEW logical task; persist before posting the initial request.
 * Reuse the exact ticket on ambiguous pre-response retries, then resume after any
 * stream response. A fresh ticket is a new task, never a retry of an old one.
 */
router.get('/agent/runs/creation-token', authMiddleware, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(agentRunStore.issueTicket(req.user!.id));
});

router.post('/agent/runs/:runId/cancel', authMiddleware, (req, res) => {
  try {
    if (!isRunId(req.params.runId)) throw new RunStoreError(400, '无效的 run_id');
    agentRunStore.cancel(req.user!.id, req.params.runId.toLowerCase(), req.get('X-Agent-Creation-Token'));
    res.json({ run_id: req.params.runId.toLowerCase(), cancelled: true });
  } catch (error) {
    res.status(error instanceof RunStoreError ? error.status : 500).json({ error: error instanceof Error ? error.message : '停止失败' });
  }
});

/** Journal admission/subscription is synchronous; disconnect only detaches transport. */
router.post('/agent/stream', authMiddleware, (req, res) => {
  try {
    const body = (req.body ?? {}) as AgentStreamBody;
    const userId = req.user!.id;
    const legacy = body.run_id === undefined && body.resume !== true;
    if (!legacy && !isRunId(body.run_id)) throw new RunStoreError(400, '无效的 run_id');
    const runId = legacy ? randomUUID() : body.run_id!.toLowerCase();
    const cursorHeader = req.get('Last-Event-ID') ?? '0';
    if (!/^\d+$/.test(cursorHeader) || !Number.isSafeInteger(Number(cursorHeader))) throw new RunStoreError(400, '无效的 Last-Event-ID');
    const after = Number(cursorHeader);

    if (body.resume !== true) {
      // Fingerprint requested options, not the current resolved default model: an
      // identical retry must still replay if platform settings changed meanwhile.
      if (body.model !== undefined && typeof body.model !== 'string') throw new RunStoreError(400, '无效的 model');
      if (body.allowWeb !== undefined && typeof body.allowWeb !== 'boolean') throw new RunStoreError(400, '无效的 allowWeb');
      if (body.webSearchFirst !== undefined && typeof body.webSearchFirst !== 'boolean') throw new RunStoreError(400, '无效的 webSearchFirst');
      if (body.agentId !== undefined && !isAgentId(body.agentId)) throw new RunStoreError(400, '无效的 Agent');
      const agentId = body.agentId ?? 'super';
      const question = String(body.question ?? '').trim();
      if (!question || question.length > 4000) throw new RunStoreError(400, 'question 需要 1–4000 字符');
      const docsRes = sanitizeContextDocs(body);
      if ('error' in docsRes) throw new RunStoreError(400, docsRes.error);
      const imagesRes = sanitizeImages(body);
      if ('error' in imagesRes) throw new RunStoreError(400, imagesRes.error);
      const ctx: AgentToolContext = {
        currentDocId: String(body.pageId ?? '').trim() || undefined,
        currentSpaceId: String(body.spaceId ?? '').trim() || undefined,
        mountedDocs: docsRes.mountedDocs,
        localDocs: docsRes.localDocs,
      };
      const history = Array.isArray(body.history) ? body.history.filter(
        (m): m is { role: 'user' | 'assistant'; content: string } =>
          (m?.role === 'user' || m?.role === 'assistant') && typeof m?.content === 'string'
      ).slice(-8).map(m => ({ role: m.role, content: m.content })) : [];
      if (history.reduce((n, m) => n + m.content.length, 0) > 64_000 ||
          (ctx.currentDocId?.length ?? 0) > 256 || (ctx.currentSpaceId?.length ?? 0) > 256) throw new RunStoreError(400, '上下文过长');
      const allowWeb = body.allowWeb !== false;
      const webSearchFirst = body.webSearchFirst === true;
      if (webSearchFirst && !allowWeb) throw new RunStoreError(400, '联网补充需要开启含全网');
      // 所有影响执行的选项都进指纹：同一 run_id 不能换成另一 Agent 或另一组图片。
      const fingerprint = createHash('sha256').update(JSON.stringify({ question, model: body.model?.trim() || '', agentId, ctx, images: imagesRes.images, history, allowWeb, webSearchFirst })).digest('hex');
      if (!agentRunStore.existing(userId, runId, fingerprint)) {
        if (after !== 0) throw new RunStoreError(410, '运行不存在，不能从此事件继续');
        if (!isAgentEnabled()) throw new RunStoreError(403, 'Agent 工具模式未开启，请联系管理员');
        const modelRes = resolveModelForRequest(body.model, isPlatformAdmin(userId));
        if ('error' in modelRes) throw new RunStoreError(modelRes.status, modelRes.error);
        agentRunStore.create(userId, runId, fingerprint, req.get('X-Agent-Creation-Token'),
          (write, signal) => runAgentStream({ userId, ctx, question, model: modelRes.model, agentId,
            history, images: imagesRes.images, allowWeb, webSearchFirst, signal, write, isAborted: () => signal.aborted }), legacy);
      }
    }
    agentRunStore.validateCursor(userId, runId, after);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('X-Agent-Run-ID', runId);
    res.flushHeaders?.();
    let unsubscribe: (() => void) | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      req.off('aborted', close);
      res.off('close', close);
      unsubscribe?.();
      if (!res.writableEnded && !res.destroyed) res.end();
    };
    req.on('aborted', close);
    res.on('close', close);
    unsubscribe = agentRunStore.subscribe(userId, runId, after, {
      write: frame => {
        if (closed || res.destroyed || res.writableEnded) return false;
        const accepted = res.write(frame);
        (res as typeof res & { flush?: () => void }).flush?.();
        return accepted && res.writableLength < 64 * 1024;
      },
      close,
    });
    if (closed) unsubscribe();
    else {
      heartbeat = setInterval(() => {
        try {
          if (!res.write(': heartbeat\n\n')) close();
          (res as typeof res & { flush?: () => void }).flush?.();
        } catch { close(); }
      }, 15_000);
      heartbeat.unref();
    }
  } catch (error) {
    if (res.headersSent) { res.end(); return; }
    res.status(error instanceof RunStoreError ? error.status : 500).json({ error: error instanceof Error ? error.message : 'Agent 执行失败' });
  }
});

/** 单工具重试：失败步骤卡片「重试」按钮用（与 Agent 循环同一权限过滤） */
router.post('/agent/tool', authMiddleware, async (req, res) => {
  if (!isAgentEnabled()) {
    res.status(403).json({ error: 'Agent 工具模式未开启' });
    return;
  }
  const body = (req.body ?? {}) as {
    name?: string;
    args?: Record<string, unknown>;
    agentId?: AgentId;
    pageId?: string;
    spaceId?: string;
  };
  const name = String(body.name ?? '');
  const agentId = body.agentId ?? 'super';
  if (!isAgentId(agentId)) {
    res.status(400).json({ error: '不支持的 Agent' });
    return;
  }
  const supported = agentId === 'super'
    ? AGENT_TOOL_NAMES.has(name)
    : domainToolDefinitions(agentId).some((tool) => tool.function.name === name);
  if (!supported || name === 'delegate_agent') {
    res.status(400).json({ error: '不支持的工具' });
    return;
  }
  if (name === 'ask_clarify') {
    res.status(400).json({ error: '该工具不支持单独执行' });
    return;
  }
  const ctx: AgentToolContext = {
    currentDocId: String(body.pageId ?? '').trim() || undefined,
    currentSpaceId: String(body.spaceId ?? '').trim() || undefined,
  };
  const started = Date.now();
  try {
    const result = agentId === 'super'
      ? await executeTool(req.user!.id, ctx, name, body.args ?? {})
      : await executeDomainTool(req.user!.id, agentId, name, body.args ?? {});
    res.json({
      ok: result.ok && !result.needClarify,
      ms: Date.now() - started,
      summary: result.summary,
      degraded: result.degraded,
      data: result.data,
      kbHits: result.kbHits,
      webHits: result.webHits,
      noteRef: result.noteRef,
    });
  } catch (e) {
    res.status(500).json({
      ok: false,
      error: e instanceof Error ? e.message : '执行失败',
    });
  }
});

export default router;
