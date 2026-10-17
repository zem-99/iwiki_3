import { db } from '../../db/init.js';
import type { ChatToolDefinition } from '../openai-chat.js';
import {
  buildAccessContext,
  canCreateInSpace,
  canEditPage,
  canViewPageInContext,
  canViewSpace,
  getSpaceRow,
  mapPageForList,
  mapSpace,
} from '../permission.js';
import { getAccessiblePages, retrieveForQuestion } from '../ai-rag.js';
import { ensurePersonalSpace, personalSpaceId } from '../personal-space.js';
import { savePageWithMerge } from '../collab/collab-service.js';
import { getLatestRevNo } from '../collab/revision-loader.js';
import { ensureInitialRevision } from '../collab/revision-writer.js';
import { createPage } from '../page-create.js';
import { setPublished } from '../page-state.js';
import { setAllowedUsers } from '../permission.js';
import { assertSpaceQuota } from '../space-quota.js';
import { emitRagEvent } from '../rag-outbox.js';
import { broadcastCatalogChange } from '../../websocket-server-new.js';
import { normalizeMarkdownContent } from '../markdown-normalize.js';
import { normalizePageConfig, pageTypeLabel } from '../page-types.js';
import { rememberUserMemory, recallUserMemories, normalizeKind, MEMORY_MAX_CHARS } from './user-memory.js';
import { resolveWikilinkTarget } from '../links/wikilink.js';
import { webSearch, isWebSearchConfigured, isFreeSearchFallbackAllowed, type WebSearchHit } from '../web-search.js';
import { fetchUrlText, FetchUrlError, FETCH_URL_MAX_CHARS } from '../url-fetch.js';
import {
  IMAGE_MAX_BYTES,
  ImageResolveError,
  isPlatformUploadUrl,
  resolveImageToDataUrl,
  type ImageCache,
} from './image-resolver.js';
import type { Page, Space } from '../../types.js';
import { nanoid } from 'nanoid';

/**
 * Wiki Agent 工具服务层 —— 聊天 Agent 与 MCP Server 共用的唯一业务实现。
 *
 * 硬约束：
 * - 所有读工具严格按当前用户权限过滤（越权返回 ok:false，不抛出）；
 * - 写操作走与网页端相同的暂存/发布语义（建页 published=0 → setPublished 发布；
 *   编辑走三路合并 savePageWithMerge）；
 * - 不修改数据表结构。
 */

/** read_doc 单次返回上限（字符） */
const READ_DOC_MAX_CHARS = 20000;
/** list_docs / list_spaces 单次返回条数上限 */
const LIST_LIMIT_MAX = 100;
/** list_recent_docs 默认/上限条数 */
const RECENT_LIMIT_DEFAULT = 10;

export type AgentToolContext = {
  /** 当前打开文档（阅读/编辑页传入；MCP 场景可空） */
  currentDocId?: string;
  currentSpaceId?: string;
  /** 会话里另外挂载的知识库文档（自选文档模式）：只告知存在，正文由模型按需 read_doc */
  mountedDocs?: { id: string; title?: string }[];
  /** 用户附加的本地文件（不在知识库里）：正文直接进上下文 */
  localDocs?: { name: string; text: string }[];
};

export type KbHit = {
  pageId: string;
  spaceId: string;
  title: string;
  heading?: string;
  score?: number;
  excerpt: string;
};

export type AgentNoteRef = {
  pageId: string;
  spaceId: string;
  spaceName: string;
  title: string;
};

export type AgentToolResult = {
  ok: boolean;
  /** 给模型看的结构化结果（循环层统一截断） */
  data: unknown;
  /** 给前端工具卡片的摘要（一行） */
  summary: string;
  /**
   * 仅供模型消费的图片（data URL）。硬约束：绝不进 SSE / journal / 日志 / MCP 文本结果 /
   * 前端事件——图片由 loop 以一条 user 消息的形式喂给模型；事件里只带原始 URL。
   */
  imageForModel?: { dataUrl: string; url: string; mimeType: string };
  /** 降级成功（如 search_web 未配置）：卡片灰显，不算失败 */
  degraded?: boolean;
  /** search_kb 命中（卡片展开 + 来源区「知识库来源」） */
  kbHits?: KbHit[];
  /** search_web 命中（卡片展开 + 来源区「网络来源」） */
  webHits?: WebSearchHit[];
  /** write_note 产物（卡片跳转链接） */
  noteRef?: AgentNoteRef;
  /** ask_clarify：结束本轮等待用户补充 */
  needClarify?: boolean;
  clarifyQuestion?: string;
};

/** 联网类工具：allowWeb=false 或未配置时的处理方式不同 */
const WEB_TOOLS = new Set<string>(['search_web', 'fetch_url']);

export type AgentToolName =
  | 'list_spaces'
  | 'list_docs'
  | 'read_current_doc'
  | 'read_doc'
  | 'read_image'
  | 'search_kb'
  | 'search_web'
  | 'fetch_url'
  | 'get_doc_outline'
  | 'list_recent_docs'
  | 'write_note'
  | 'create_markdown_doc'
  | 'create_doc'
  | 'upsert_markdown_doc'
  | 'append_to_doc'
  | 'edit_doc'
  | 'get_page_config'
  | 'edit_page_config'
  | 'list_doc_tree'
  | 'remember_user'
  | 'recall_user'
  | 'ask_clarify';

/* ------------------------------------------------------------------ */
/* 工具定义（JSON Schema，供 OpenAI function calling 与 MCP 共用）        */
/* ------------------------------------------------------------------ */

export const AGENT_TOOLS: ChatToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_spaces',
      description:
        '列出当前用户可访问的知识库空间（id / 名称 / 介绍 / 类型 / 用户角色；默认不含他人的个人空间）。用户问「我们空间里…」时，先用它确认空间与 id，再 list_docs 或 search_kb。空间的 description 说明了它的定位与用途，回答「该发到哪个空间」类问题时先读它。空间多时用 q 按名称过滤。',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string', description: '按空间名称模糊过滤（可选）' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_docs',
      description:
        '列出某空间（或某目录文档）下的文档：标题 / 类型 / 更新时间。需要 space_id（可从 list_spaces 获得）；可选 parent_id 只列某父文档的直接子文档。',
      parameters: {
        type: 'object',
        properties: {
          space_id: { type: 'string', description: '空间 id' },
          parent_id: { type: 'string', description: '父文档 id（可选，缺省列空间根级文档）' },
        },
        required: ['space_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_current_doc',
      description:
        '读取用户当前打开文档的全文（Markdown）。仅当会话附带了当前文档上下文时可用；无上下文时返回失败提示改用 read_doc。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_doc',
      description:
        '按 doc_id 或 doc_path 读取指定文档全文（Markdown）。单次最多返回 2 万字符：超长文档会截断，此时应先调 get_doc_outline 再按章节要点阅读。doc_path 形如「空间名/文档标题」或「空间名/父标题/文档标题」。',
      parameters: {
        type: 'object',
        properties: {
          doc_id: { type: 'string', description: '文档 id（与 doc_path 二选一）' },
          doc_path: { type: 'string', description: '路径「空间名/父标题/文档标题」（与 doc_id 二选一）' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_image',
      description:
        '读取一张图片并直接查看其内容（多模态，支持截图 / 图表 / 扫描件 / 照片）。url 可以是文档正文里的图片地址（read_doc 会返回图片清单），也可以是公网图片地址。读取成功后图片会进入你的上下文，请直接看图回答，不要靠文件名猜测。单次会话最多读 3 张；未开启「含全网」时只能读本平台上传的图片。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '图片地址（平台图片 /api/uploads/files/xx.png 或公网 http(s) 地址）' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_kb',
      description:
        '知识库混合检索（向量 + 关键词，已按用户权限过滤）。返回命中文档片段（doc_id / 标题 / 相关度 / 摘要）。scope：current_doc=仅当前文档、current_space=当前空间、my_all=我有权限的全部、或直接给 space_id 限定某空间。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '检索问题或关键词' },
          scope: {
            type: 'string',
            enum: ['current_doc', 'current_space', 'my_all'],
            description: '检索范围，缺省 my_all',
          },
          space_id: { type: 'string', description: '指定空间 id（与 scope 互斥，优先级更高）' },
          limit: { type: 'number', description: '返回片段数，缺省 6，最大 10' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_web',
      description:
        '全网搜索（优先用平台配置的搜索 API；未配置时自动回退到搜狗/360 免费抓取）。返回网页标题 / 摘要 / URL。知识库没有的内容（外部技术、新闻）可用；引用时注明来自网络。两段式用法：先 search_web 拿 URL 列表，再对相关结果调 fetch_url 精读正文，不要只凭搜索摘要下结论。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索词' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description:
        '抓取公开网页正文并转为 Markdown（服务端抓取，10 秒超时，单次最多返回 2 万字符；仅支持 HTML/纯文本页面，PDF/图片等暂不支持）。两段式联网流程的第二段：先用 search_web 搜索拿到 URL 列表，再挑相关的 1-3 个调本工具精读全文，不要只凭搜索摘要下结论。仅限 http/https 公网地址。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '要抓取的网页 URL（http/https）' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_doc_outline',
      description:
        '返回文档大纲（H1/H2/H3 层级树），用于超长文档先看结构再按需 read_doc。doc_id 缺省读当前文档。',
      parameters: {
        type: 'object',
        properties: {
          doc_id: { type: 'string', description: '文档 id（可选，缺省为当前打开文档）' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_recent_docs',
      description: '列出当前用户最近访问 / 阅读过的文档（标题 / 空间 / 时间）。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '条数，缺省 10，最大 20' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_note',
      description:
        '把 AI 自己的阶段性总结/速记落成一篇 note（带「> 🤖 由 AI Agent 生成」头部，默认写入个人空间「我的文档」且仅创建者可见）。**note 只用于 AI 自行总结，不是正式文档**；用户要写正式文档/成稿/教程/方案/制度时，必须改用 create_markdown_doc / create_doc（反复维护同一篇用 upsert_markdown_doc）。结构建议：3 句摘要 + 正文 + 来源列表；source_refs 传引用的 doc_id 列表。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'note 标题（简洁、概括结论）' },
          content: { type: 'string', description: 'Markdown 正文（含 3 句摘要开头）' },
          space_id: { type: 'string', description: '目标空间 id（缺省写入用户个人空间）' },
          source_refs: {
            type: 'array',
            items: { type: 'string' },
            description: '引用来源 doc_id 列表（可选）',
          },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_markdown_doc',
      description:
        '在知识库中创建一篇正式的 Markdown 文档（不是 AI note），用于把成稿、方案、教程、制度、会议纪要等正式内容写进空间，供用户长期阅读与协作；正文按 Markdown 原样保存。**写文档用这个接口，不要用 write_note（note 一般用于 AI 自行总结）**。目标空间必须用 space_id 或 space_name 指定（先用 list_spaces 查询）；可选 parent_id 放到某个目录文档下。写入即发布并保留修订记录，权限与网页端新建文档一致（默认继承空间/父文档；公开空间新建默认仅自己可见，可在网页端调整）。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '文档标题（≤200 字符）' },
          content: { type: 'string', description: '完整 Markdown 正文（整篇，不是补丁）' },
          space_id: { type: 'string', description: '目标空间 id（与 space_name 二选一）' },
          space_name: { type: 'string', description: '目标空间名称（与 space_id 二选一，精确匹配）' },
          parent_id: { type: 'string', description: '父文档 id（可选，作为该文档的子文档创建）' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_doc',
      description:
        '在知识库中创建一篇正式的富文本文档（doc，块编辑器），用于把正式成稿、方案、说明书、会议纪要等写进空间；content 用 Markdown 编写，平台会按富文档渲染并保留结构。**写文档用这个接口，不要用 write_note（note 一般用于 AI 自行总结）**。目标空间必须用 space_id 或 space_name 指定（先用 list_spaces 查询）；可选 parent_id 放到某个目录文档下。写入即发布并保留修订记录，权限与网页端新建文档一致（默认继承空间/父文档；公开空间新建默认仅自己可见，可在网页端调整）。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '文档标题（≤200 字符）' },
          content: { type: 'string', description: '完整 Markdown 正文（整篇，不是补丁）' },
          space_id: { type: 'string', description: '目标空间 id（与 space_name 二选一）' },
          space_name: { type: 'string', description: '目标空间名称（与 space_id 二选一，精确匹配）' },
          parent_id: { type: 'string', description: '父文档 id（可选，作为该文档的子文档创建）' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'upsert_markdown_doc',
      description:
        '按「目标空间 + 标题（+ 可选 parent_id）」写入一篇正式 Markdown 文档：不存在则创建，已存在则整篇更新（走三路合并与版本链，并发冲突会如实报错，不静默覆盖）。适合 AI 反复维护同一篇正式文档。**写文档用这个接口；note 一般用于 AI 自行总结，请用 write_note**。目标空间用 space_id 或 space_name 指定（先用 list_spaces 查询）。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '文档标题（≤200 字符；用于定位已有文档或新建）' },
          content: { type: 'string', description: '完整 Markdown 正文（整篇，不是补丁）' },
          space_id: { type: 'string', description: '目标空间 id（与 space_name 二选一）' },
          space_name: { type: 'string', description: '目标空间名称（与 space_id 二选一，精确匹配）' },
          parent_id: { type: 'string', description: '父文档 id（可选；限定在同级目录下查找/创建）' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'append_to_doc',
      description:
        '在文档末尾追加一段 Markdown 内容（当前文档或指定 doc_id）。走与人工编辑相同的三路合并保存，冲突时会返回错误。需要文档编辑权限。',
      parameters: {
        type: 'object',
        properties: {
          doc_id: { type: 'string', description: '文档 id（可选，缺省追加到当前打开文档）' },
          content: { type: 'string', description: '要追加的 Markdown 内容' },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_doc',
      description:
        '整体替换文档正文为新的 Markdown（当前文档或指定 doc_id），可选顺带改标题。这是全量覆盖写：调用前必须先 read_doc 拿到当前内容，在其基础上改写后提交完整正文（content 是整篇，不是补丁）。走与人工编辑相同的三路合并保存（并发冲突会返回错误），改动可在「历史版本」回滚。需要文档编辑权限。用户说「改写 / 更新 / 替换这篇文档」时调用。',
      parameters: {
        type: 'object',
        properties: {
          doc_id: { type: 'string', description: '文档 id（可选，缺省编辑当前打开文档）' },
          content: {
            type: 'string',
            description: '替换后的完整 Markdown 正文（整篇，不是增量；空内容会被拒绝）',
          },
          title: { type: 'string', description: '新标题（可选，不传保持原标题）' },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_page_config',
      description:
        '读取结构化文档（简历 / PPT / 表格 / 画布 / 流程图）的完整配置 JSON。调用 edit_page_config 前必须先用它拿到当前配置，在其基础上修改后整体提交。富文档 / Markdown 的正文不在这里——用 read_doc 读取、edit_doc 修改。',
      parameters: {
        type: 'object',
        properties: {
          doc_id: { type: 'string', description: '文档 id（可选，缺省取当前打开文档）' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_page_config',
      description:
        '整体替换结构化文档（简历 / PPT / 表格 / 画布 / 流程图）的配置 JSON——例如改简历的姓名与经历、增删 PPT 页面、改表格数据。调用前必须先 get_page_config 拿到当前配置，在其基础上修改后把完整配置作为 config 提交（不是补丁）。服务端按文档类型做结构规范化（缺省字段自动补齐），保存走版本链可回滚。富文档 / Markdown 正文请用 edit_doc。需要文档编辑权限。',
      parameters: {
        type: 'object',
        properties: {
          doc_id: { type: 'string', description: '文档 id（可选，缺省编辑当前打开文档）' },
          config: {
            type: 'object',
            description: '替换后的完整配置对象（结构与 get_page_config 返回一致，可缺省字段）',
          },
          title: { type: 'string', description: '新标题（可选，不传保持原标题）' },
        },
        required: ['config'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_doc_tree',
      description:
        '一次性返回当前用户可读的整棵文档树（按空间分组、含父子层级：id / 标题 / 类型 / children）。适合「我们有哪些文档」「整个知识库结构」「某主题的文档大概在哪」这类需要全局视野的问题；节点多时会截断，常规找文档优先 search_kb / list_docs。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remember_user',
      description:
        '把这位用户的长期特性写入记忆（跨会话生效，越用越顺手）：称呼、语言与回复风格偏好、文档格式习惯、所在团队/角色、固定的批改流程等**稳定且可复用**的信息。要求：一句第三人称中文描述；不要存一次性任务、当前会话细节、密码等敏感信息；同一内容重复调用会更新既有记忆。通常**静默调用**，不要向用户宣布「我记住了」。',
      parameters: {
        type: 'object',
        properties: {
          content: {
            type: 'string',
            description: '一句第三人称描述，如「用户希望回复尽量简短、先给结论」',
          },
          kind: {
            type: 'string',
            enum: ['preference', 'fact', 'habit', 'goal'],
            description: '记忆类型：preference=偏好 / fact=长期事实 / habit=工作习惯 / goal=目标',
          },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recall_user',
      description:
        '检索这位用户的长期记忆。query 可选（关键词模糊匹配内容与类型）；不传则返回最近的记忆列表。与当前任务相关的记忆通常已自动注入上下文，仅在需要确认某条细节或记忆较多时调用。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '关键词（可选）' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ask_clarify',
      description:
        '向用户反问以澄清关键信息（如「要总结哪个空间？」「要写进哪个空间？」）。调用后本轮结束、等待用户回答；只在信息确实不足时使用。',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: '要问用户的问题' },
        },
        required: ['question'],
      },
    },
  },
];

/* ------------------------------------------------------------------ */
/* 内部工具函数                                                         */
/* ------------------------------------------------------------------ */

function err(message: string): AgentToolResult {
  return { ok: false, data: { error: message }, summary: message };
}

/** 当前用户可见页面集合（权限过滤热路径，与 RAG 同源） */
function accessiblePages(userId: string): Page[] {
  return getAccessiblePages(userId);
}

function spaceById(spaceId: string): Space | undefined {
  const row = getSpaceRow(spaceId);
  return row ? mapSpace(row) : undefined;
}

/** 解析用户在空间中的角色标签（owner / admin / editor / viewer） */
function spaceRoleLabel(space: Space, userId: string, isAdmin: boolean): string {
  if (space.ownerId === userId) return 'owner';
  if (isAdmin && !space.isPersonal) return 'admin';
  if (canCreateInSpace(space, userId)) return 'editor';
  return 'viewer';
}

/** 解析 H1–H3 大纲（跳过代码块内内容） */
function parseOutline(content: string): { level: number; text: string; path: string }[] {
  const out: { level: number; text: string; path: string }[] = [];
  const stack: string[] = [];
  let inFence = false;
  for (const line of content.split('\n')) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^(#{1,3})\s+(.+?)\s*$/);
    if (!m) continue;
    const level = m[1]!.length;
    const text = m[2]!.replace(/#+\s*$/, '').trim();
    stack[level - 1] = text;
    stack.length = level;
    out.push({ level, text, path: stack.slice(0, level).join(' / ') });
  }
  return out;
}

/** doc_path 解析：FM 规范 §3.3 唯一实现（services/links/wikilink.ts）在「用户可见集合」上的应用 */
function resolveDocPath(
  path: string,
  pages: Page[],
  spacesMap: Map<string, Space>
): Page | undefined {
  const spaceNames = new Map<string, string>();
  for (const [id, s] of spacesMap) spaceNames.set(id, s.name);
  const resolved = resolveWikilinkTarget({
    raw: path,
    sourceSpaceId: null, // doc_path 总是含空间名前缀或全库唯一寻址，源空间缺省
    candidates: pages.map((p) => ({
      id: p.id,
      spaceId: p.spaceId,
      parentId: p.parentId,
      title: p.title,
      updatedAt: p.updatedAt,
    })),
    spaceNames,
  });
  if (!resolved) return undefined;
  return pages.find((p) => p.id === resolved.pageId);
}

function pageRef(p: Page) {
  return { doc_id: p.id, space_id: p.spaceId, title: p.title, updated_at: p.updatedAt };
}

/* ------------------------------------------------------------------ */
/* 工具执行入口                                                         */
/* ------------------------------------------------------------------ */

export type ExecuteToolOptions = {
  /** false 时拒绝执行联网类工具（search_web / fetch_url），返回降级提示 */
  allowWeb?: boolean;
  /** 取消信号：传入的工具内部支持时提前终止 */
  signal?: AbortSignal;
  /** run 级图片缓存（read_image 同名图片多轮引用只取一次） */
  imageCache?: ImageCache;
};

/**
 * 逐工具入参校验：返回错误文案（null = 通过）。
 * loop / executeTool / 重试端点共用，替代过去的静默兜底（缺参数 → 空字符串、非法数字 → NaN）。
 */
export function validateToolArgs(name: string, args: Record<string, unknown>): string | null {
  const s = (v: unknown) => (typeof v === 'string' ? v : undefined);
  const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  switch (name) {
    case 'list_spaces':
    case 'read_current_doc':
      return null;
    case 'list_docs':
      if (!s(args.space_id)?.trim()) return '缺少必填参数 space_id';
      return null;
    case 'read_doc': {
      const hasId = Boolean(s(args.doc_id)?.trim());
      const hasPath = Boolean(s(args.doc_path)?.trim());
      if (!hasId && !hasPath) return '需要 doc_id 或 doc_path（二选一）';
      return null;
    }
    case 'read_image': {
      const url = s(args.url)?.trim();
      if (!url) return '缺少必填参数 url';
      if (url.length > 2048) return 'url 过长（上限 2048 字符）';
      if (!/^https?:\/\//i.test(url) && !isPlatformUploadUrl(url)) {
        return 'url 必须是以 http:// 或 https:// 开头的图片地址，或本平台的 /api/uploads/files/xx 图片地址';
      }
      return null;
    }
    case 'search_kb':
      if (!s(args.query)?.trim()) return '缺少必填参数 query';
      if (args.scope !== undefined && !['current_doc', 'current_space', 'my_all'].includes(String(args.scope))) {
        return 'scope 只能是 current_doc / current_space / my_all';
      }
      if (args.limit !== undefined && finite(args.limit) === undefined) return 'limit 必须是有限数字';
      return null;
    case 'search_web':
      if (!s(args.query)?.trim()) return '缺少必填参数 query';
      return null;
    case 'fetch_url': {
      const url = s(args.url)?.trim();
      if (!url) return '缺少必填参数 url';
      if (!/^https?:\/\//i.test(url)) return 'url 必须以 http:// 或 https:// 开头';
      return null;
    }
    case 'get_doc_outline':
      return null;
    case 'list_recent_docs':
      if (args.limit !== undefined && finite(args.limit) === undefined) return 'limit 必须是有限数字';
      return null;
    case 'write_note':
      if (!s(args.title)?.trim()) return '缺少必填参数 title';
      if (!s(args.content)?.trim()) return '缺少必填参数 content';
      return null;
    case 'create_markdown_doc':
    case 'create_doc':
    case 'upsert_markdown_doc': {
      const title = s(args.title)?.trim();
      if (!title) return '缺少必填参数 title';
      if (title.length > 200) return 'title 过长（上限 200 字符）';
      if (!s(args.content)?.trim()) return '缺少必填参数 content（正式文档正文不能为空）';
      if (!s(args.space_id)?.trim() && !s(args.space_name)?.trim()) {
        return '请传 space_id 或 space_name 指定目标空间（可用 list_spaces 查询）';
      }
      return null;
    }
    case 'append_to_doc':
      if (!s(args.content)?.trim()) return '缺少必填参数 content';
      return null;
    case 'edit_doc':
      if (!s(args.content)?.trim()) return '缺少必填参数 content（edit_doc 是整篇替换，空内容会被拒绝）';
      return null;
    case 'get_page_config':
      return null;
    case 'list_doc_tree':
      return null;
    case 'remember_user': {
      const content = s(args.content)?.trim();
      if (!content) return '缺少必填参数 content（一句第三人称描述）';
      if (content.length > 500) return 'content 请控制在 500 字以内';
      return null;
    }
    case 'recall_user':
      return null;
    case 'edit_page_config': {
      const cfg = args.config;
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
        return '缺少 config（必须是配置对象；先 get_page_config 拿到当前配置再整体提交）';
      }
      return null;
    }
    case 'ask_clarify':
      if (!s(args.question)?.trim()) return '缺少必填参数 question';
      return null;
    default:
      return `未知工具：${name}`;
  }
}

export async function executeTool(
  userId: string,
  ctx: AgentToolContext,
  name: string,
  args: Record<string, unknown>,
  toolOpts: ExecuteToolOptions = {}
): Promise<AgentToolResult> {
  // 入参先校验：错误文案会回喂给模型自查修正，而不是静默兜底执行
  const invalid = validateToolArgs(name, args);
  if (invalid) {
    return { ...err(`参数无效：${invalid}`), data: { error: 'invalid_arguments', reason: invalid, expected: '请修正参数后重试' } };
  }

  // 联网权限服务端强制：未开启「含全网」时不执行联网工具（过去只靠 system prompt 约束，模型可绕过）
  if (toolOpts.allowWeb === false && WEB_TOOLS.has(name)) {
    return {
      ok: true,
      degraded: true,
      data: { degraded: true, reason: 'web_disabled', hint: '本次会话未开启联网（含全网）；请仅依据知识库内容回答，并如实说明未联网。' },
      summary: '本次会话未开启联网，已跳过联网工具',
    };
  }

  const isAdmin = db
    .prepare('SELECT 1 FROM users WHERE id = ? AND role = ?')
    .get(userId, '平台管理员')
    ? true
    : false;

  try {
    switch (name as AgentToolName) {
      case 'list_spaces':
        return listSpaces(userId, isAdmin, args.q ? String(args.q) : undefined);
      case 'list_docs':
        return listDocs(userId, String(args.space_id ?? ''), args.parent_id ? String(args.parent_id) : undefined);
      case 'read_current_doc':
        return readCurrentDoc(userId, ctx);
      case 'read_doc':
        return readDoc(userId, args.doc_id ? String(args.doc_id) : undefined, args.doc_path ? String(args.doc_path) : undefined);
      case 'read_image':
        return await readImage(String(args.url ?? ''), toolOpts);
      case 'search_kb':
        return await searchKb(userId, ctx, {
          query: String(args.query ?? ''),
          scope: args.scope ? String(args.scope) : undefined,
          spaceId: args.space_id ? String(args.space_id) : undefined,
          limit: args.limit ? Number(args.limit) : undefined,
        });
      case 'search_web':
        return await searchWeb(String(args.query ?? ''), toolOpts.signal);
      case 'fetch_url':
        return await fetchUrl(String(args.url ?? ''), toolOpts.signal);
      case 'get_doc_outline':
        return getDocOutline(userId, ctx, args.doc_id ? String(args.doc_id) : undefined);
      case 'list_recent_docs':
        return listRecentDocs(userId, args.limit ? Number(args.limit) : undefined);
      case 'write_note':
        return await writeNote(userId, {
          title: String(args.title ?? ''),
          content: String(args.content ?? ''),
          spaceId: args.space_id ? String(args.space_id) : undefined,
          sourceRefs: Array.isArray(args.source_refs) ? args.source_refs.map(String) : [],
        });
      case 'create_markdown_doc':
        return createFormalDoc(userId, {
          title: String(args.title ?? ''),
          content: String(args.content ?? ''),
          spaceId: args.space_id ? String(args.space_id) : undefined,
          spaceName: args.space_name ? String(args.space_name) : undefined,
          parentId: args.parent_id ? String(args.parent_id) : undefined,
          format: 'markdown',
        });
      case 'create_doc':
        return createFormalDoc(userId, {
          title: String(args.title ?? ''),
          content: String(args.content ?? ''),
          spaceId: args.space_id ? String(args.space_id) : undefined,
          spaceName: args.space_name ? String(args.space_name) : undefined,
          parentId: args.parent_id ? String(args.parent_id) : undefined,
          format: 'doc',
        });
      case 'upsert_markdown_doc':
        return await upsertMarkdownDoc(userId, {
          title: String(args.title ?? ''),
          content: String(args.content ?? ''),
          spaceId: args.space_id ? String(args.space_id) : undefined,
          spaceName: args.space_name ? String(args.space_name) : undefined,
          parentId: args.parent_id ? String(args.parent_id) : undefined,
        });
      case 'append_to_doc':
        return appendToDoc(userId, ctx, args.doc_id ? String(args.doc_id) : undefined, String(args.content ?? ''));
      case 'edit_doc':
        return await editDoc(
          userId,
          ctx,
          args.doc_id ? String(args.doc_id) : undefined,
          String(args.content ?? ''),
          args.title ? String(args.title) : undefined
        );
      case 'get_page_config':
        return getPageConfig(userId, ctx, args.doc_id ? String(args.doc_id) : undefined);
      case 'list_doc_tree':
        return listDocTree(userId, isAdmin);
      case 'remember_user':
        return rememberUserTool(userId, String(args.content ?? ''), args.kind ? String(args.kind) : undefined);
      case 'recall_user':
        return recallUserTool(userId, args.query ? String(args.query) : undefined);
      case 'edit_page_config':
        return await editPageConfig(
          userId,
          ctx,
          args.doc_id ? String(args.doc_id) : undefined,
          (args.config ?? {}) as Record<string, unknown>,
          args.title ? String(args.title) : undefined
        );
      case 'ask_clarify':
        return {
          ok: true,
          needClarify: true,
          clarifyQuestion: String(args.question ?? '请补充更多信息'),
          data: { asked: String(args.question ?? '') },
          summary: `反问用户：${String(args.question ?? '')}`,
        };
      default:
        return err(`未知工具：${name}`);
    }
  } catch (e) {
    return err(e instanceof Error ? e.message : '工具执行失败');
  }
}

function listSpaces(userId: string, isAdmin: boolean, q?: string): AgentToolResult {
  const rows = db.prepare('SELECT * FROM spaces ORDER BY updated_at DESC').all() as Parameters<typeof mapSpace>[0][];
  const keyword = q?.trim().toLowerCase();
  const spaces = rows
    .map(mapSpace)
    .filter((s) => canViewSpace(s, userId))
    // 降噪：他人的个人空间对 AI 只是目录噪音（内容不可见），默认剔除
    .filter((s) => !s.isPersonal || s.ownerId === userId || isAdmin)
    .filter((s) => (keyword ? s.name.toLowerCase().includes(keyword) : true))
    .slice(0, LIST_LIMIT_MAX)
    .map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      kind: s.isPersonal ? ('personal' as const) : s.visibility === 'public' ? ('public' as const) : ('team' as const),
      open_edit: Boolean(s.openEdit),
      role: spaceRoleLabel(s, userId, isAdmin),
      is_personal: Boolean(s.isPersonal),
      updated_at: s.updatedAt,
    }));
  return {
    ok: true,
    data: { spaces, total: spaces.length, query: keyword ?? null },
    summary: keyword ? `名称含「${keyword}」的空间 ${spaces.length} 个` : `可访问 ${spaces.length} 个空间`,
  };
}

function listDocs(userId: string, spaceId: string, parentId?: string): AgentToolResult {
  const space = spaceById(spaceId);
  if (!space) return err('空间不存在');
  if (!canViewSpace(space, userId)) return err('无权访问该空间');

  const pages = accessiblePages(userId).filter(
    (p) => p.spaceId === spaceId && (parentId ? p.parentId === parentId : !p.parentId)
  );
  const docs = pages.slice(0, LIST_LIMIT_MAX).map((p) => ({
    ...pageRef(p),
    type: p.editorMode === 'markdown' ? 'markdown' : 'rich',
    collab: p.collabMode === 'normal' ? 'normal' : 'collab',
    ai_generated: p.content.startsWith('> 🤖'),
  }));
  return {
    ok: true,
    data: { space: { id: space.id, name: space.name }, docs, total: pages.length, truncated: pages.length > docs.length },
    summary: `《${space.name}》下 ${pages.length} 篇文档`,
  };
}

function readCurrentDoc(userId: string, ctx: AgentToolContext): AgentToolResult {
  if (!ctx.currentDocId) {
    return err('本次会话没有附带当前文档上下文；请改用 read_doc 指定文档');
  }
  return readDoc(userId, ctx.currentDocId, undefined);
}

/**
 * read_image：把图片读成 data URL，交给 loop 以多模态消息喂给模型。
 * 权限口径与 fetch_url 一致（公网图片需要「含全网」开启，平台图片不受限）。
 */
async function readImage(rawUrl: string, toolOpts: ExecuteToolOptions): Promise<AgentToolResult> {
  try {
    const image = await resolveImageToDataUrl(rawUrl, {
      signal: toolOpts.signal,
      cache: toolOpts.imageCache,
      allowRemote: toolOpts.allowWeb !== false,
    });
    const kb = Math.max(1, Math.round(image.bytes / 1024));
    return {
      ok: true,
      data: {
        url: image.url,
        mime_type: image.mimeType,
        size_kb: kb,
        note: '图片已附在随后一条消息中，请直接依据画面内容回答，不要仅凭文件名或地址猜测。',
      },
      summary: `已读取图片（${kb}KB）`,
      imageForModel: { dataUrl: image.dataUrl, url: image.url, mimeType: image.mimeType },
    };
  } catch (error) {
    if (error instanceof ImageResolveError) {
      const hint =
        error.reason === 'remote_disabled'
          ? '未开启「含全网」时只能读取本平台上传的图片；可请用户重新开启，或改用本平台内的图片。'
          : error.reason === 'unsupported_type'
            ? '该地址不是可读取的图片（或为 SVG）；请改用 fetch_url 看网页，或用 read_doc 看文档正文。'
            : error.reason === 'too_large'
              ? `${error.message}；请如实说明该图暂时读不了，并基于文档文字继续。`
              : '请检查地址是否有效、是否为公开可访问的图片。';
      return {
        ok: false,
        data: { error: error.reason, hint },
        summary: `读取图片失败：${error.message}`,
      };
    }
    return err(error instanceof Error ? error.message : '读取图片失败');
  }
}

/** 从 Markdown 正文提取图片清单（read_doc 结果里告知模型「有哪些图可读」） */
function extractMarkdownImages(content: string, limit = 10): { alt: string; url: string }[] {
  const out: { alt: string; url: string }[] = [];
  const re = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?[^)]*\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) && out.length < limit) {
    const url = (match[2] ?? '').trim();
    if (!url || url.startsWith('data:')) continue;
    out.push({ alt: (match[1] ?? '').trim().slice(0, 80), url: url.slice(0, 500) });
  }
  return out;
}

function loadVisiblePage(userId: string, pageId: string): { page?: Page; error?: string } {
  const pages = accessiblePages(userId);
  const hit = pages.find((p) => p.id === pageId);
  if (!hit) return { error: '文档不存在或无权访问' };
  return { page: hit };
}

function readDoc(userId: string, docId?: string, docPath?: string): AgentToolResult {
  if (!docId && !docPath) return err('read_doc 需要 doc_id 或 doc_path');
  const pages = accessiblePages(userId);
  let page: Page | undefined;
  if (docId) {
    page = pages.find((p) => p.id === docId);
    if (!page) return err('文档不存在或无权访问');
  } else {
    const spacesMap = new Map<string, Space>();
    const rows = db.prepare('SELECT * FROM spaces').all() as Parameters<typeof mapSpace>[0][];
    for (const row of rows) spacesMap.set(row.id, mapSpace(row));
    page = resolveDocPath(docPath!, pages, spacesMap);
    if (!page) return err('按路径未找到文档或无权访问');
  }

  const content = page.content ?? '';
  const truncated = content.length > READ_DOC_MAX_CHARS;
  const body = truncated ? `${content.slice(0, READ_DOC_MAX_CHARS)}\n…(已截断)` : content;
  // 文档里的图片：告诉模型有哪些图可读，需要看图内容时调 read_image
  const images = extractMarkdownImages(content);
  return {
    ok: true,
    data: {
      doc_id: page.id,
      title: page.title,
      space_id: page.spaceId,
      total_chars: content.length,
      truncated,
      hint: truncated ? '内容已截断：可调 get_doc_outline 查看结构后按章节 read_doc 关键部分' : undefined,
      content: body,
      images: images.length ? images : undefined,
      images_hint: images.length
        ? `文档含 ${images.length} 张图片：如需了解图片内容（图表 / 截图 / 流程图），调 read_image 传入对应地址。`
        : undefined,
    },
    summary: `已读取：${page.title}（${content.length} 字${truncated ? '，已截断' : ''}${images.length ? `，含 ${images.length} 张图` : ''}）`,
  };
}

async function searchKb(
  userId: string,
  ctx: AgentToolContext,
  opts: { query: string; scope?: string; spaceId?: string; limit?: number }
): Promise<AgentToolResult> {
  if (!opts.query.trim()) return err('search_kb 缺少 query');

  let scope: 'global' | 'document' | 'space' = 'global';
  let pageId: string | undefined;
  let spaceId: string | undefined;

  if (opts.spaceId) {
    scope = 'space';
    spaceId = opts.spaceId;
  } else if (opts.scope === 'current_doc') {
    if (!ctx.currentDocId) return err('当前会话没有附带当前文档上下文');
    scope = 'document';
    pageId = ctx.currentDocId;
  } else if (opts.scope === 'current_space') {
    if (!ctx.currentSpaceId) return err('当前会话没有附带空间上下文');
    scope = 'space';
    spaceId = ctx.currentSpaceId;
  }

  const limit = Math.min(10, Math.max(1, opts.limit ?? 6));
  const result = await retrieveForQuestion(userId, opts.query, { scope, pageId, spaceId });
  const hits: KbHit[] = result.citations.slice(0, limit).map((c) => ({
    pageId: c.pageId,
    spaceId: c.spaceId,
    title: c.title,
    heading: c.heading,
    score: c.score,
    excerpt: c.excerpt,
  }));
  if (!hits.length) {
    return {
      ok: true,
      data: {
        hits: [],
        note: '知识库中没有找到相关内容。可尝试：换一种说法或拆分关键词重新 search_kb；用 list_docs 浏览相关空间；若判断是知识库外的内容，在已开启联网时用 search_web + fetch_url（两段式）。',
      },
      summary: `检索「${opts.query.slice(0, 24)}」：无命中`,
      kbHits: [],
    };
  }
  return {
    ok: true,
    data: { hits, mode: result.mode },
    summary: `检索「${opts.query.slice(0, 24)}」：命中 ${hits.length} 篇`,
    kbHits: hits,
  };
}

async function searchWeb(query: string, signal?: AbortSignal): Promise<AgentToolResult> {
  if (!query.trim()) return err('search_web 缺少 query');
  /*
   * 未配置付费搜索 API 也能联网：web-search 里内置免费引擎抓取兜底
   * （必应 → 搜狗 → 百度）。只有管理员「配置过搜索服务又显式关掉」才降级——
   * 那是明确不要联网，不能偷偷换成抓取。
   */
  if (!isWebSearchConfigured() && !isFreeSearchFallbackAllowed()) {
    return {
      ok: true,
      degraded: true,
      data: {
        degraded: true,
        reason: 'not_configured',
        hits: [],
        hint: '联网搜索已被管理员关闭：请仅依据知识库内容回答，并如实告知用户当前未联网。',
      },
      summary: '联网搜索已被管理员关闭；当前仅使用知识库',
      webHits: [],
    };
  }
  let hits: WebSearchHit[];
  try {
    hits = await webSearch(query, 6, signal);
  } catch (e) {
    // 配置了但调用失败：同样降级（搜索 API 抖动不该把整轮回答打死）
    return {
      ok: true,
      degraded: true,
      data: {
        degraded: true,
        reason: 'provider_error',
        hits: [],
        hint: `联网搜索失败（${e instanceof Error ? e.message : '未知错误'}）。请仅依据知识库内容回答，并如实说明联网搜索暂不可用。`,
      },
      summary: `联网搜索失败，仅使用知识库（${e instanceof Error ? e.message.slice(0, 60) : '未知错误'}）`,
      webHits: [],
    };
  }
  const via = hits[0]?.via;
  const viaNote = via && via !== 'provider'
    ? `（未配置搜索 API，回退到免费引擎抓取：${via === 'sogou' ? '搜狗' : '360 搜索'}；结果质量有限，建议 fetch_url 精读原文）`
    : '';
  return {
    ok: true,
    data: { hits },
    summary: `全网搜索「${query.slice(0, 24)}」：${hits.length} 条结果${viaNote}`,
    webHits: hits,
  };
}

/** fetch_url 工具层：把抓取失败翻译成模型可自查的提示；成功摘要带域名与字数 */
async function fetchUrl(url: string, signal?: AbortSignal): Promise<AgentToolResult> {
  let result;
  try {
    result = await fetchUrlText(url, signal);
  } catch (e) {
    if (e instanceof FetchUrlError) {
      return { ...err(e.message), data: { error: e.reason, reason: e.message, hint: suggestFetchRetry(e.reason) } };
    }
    return err(e instanceof Error ? e.message : '网页抓取失败');
  }
  return {
    ok: true,
    data: {
      url: result.url,
      final_url: result.finalUrl,
      title: result.title || '(无标题)',
      total_chars: result.content.length,
      truncated: result.truncated,
      hint: result.truncated ? `正文已截断到 ${FETCH_URL_MAX_CHARS} 字符：如需其余部分请结合搜索摘要判断` : undefined,
      content: result.content,
    },
    summary: `已抓取：${hostOf(result.finalUrl)}（${result.content.length} 字）`,
  };
}

function suggestFetchRetry(reason: FetchUrlError['reason']): string | undefined {
  if (reason === 'unsupported_type') return '该地址不是网页文本；请换搜索结果中的其他 URL';
  if (reason === 'timeout') return '抓取超时；可重试一次或换其他来源';
  if (reason === 'invalid_url') return '请检查 URL 格式后重试';
  if (reason === 'private_address') return '内网地址不可抓取；请改用公网 URL';
  return undefined;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url.slice(0, 40);
  }
}

function getDocOutline(userId: string, ctx: AgentToolContext, docId?: string): AgentToolResult {
  const targetId = docId ?? ctx.currentDocId;
  if (!targetId) return err('get_doc_outline 需要 doc_id（或会话附带当前文档）');
  const { page, error } = loadVisiblePage(userId, targetId);
  if (!page) return err(error ?? '文档不存在或无权访问');
  const outline = parseOutline(page.content ?? '');
  return {
    ok: true,
    data: { doc_id: page.id, title: page.title, total_chars: page.content.length, outline },
    summary: `大纲：${page.title}（${outline.length} 个标题）`,
  };
}

function listRecentDocs(userId: string, limit?: number): AgentToolResult {
  const n = Math.min(20, Math.max(1, limit ?? RECENT_LIMIT_DEFAULT));
  const rows = db
    .prepare(
      `SELECT page_id, MAX(viewed_at) AS viewed_at
       FROM page_views WHERE user_id = ?
       GROUP BY page_id ORDER BY viewed_at DESC LIMIT ?`
    )
    .all(userId, n * 2) as { page_id: string; viewed_at: string }[];

  const ctx = buildAccessContext({ id: userId });
  const docs: Record<string, unknown>[] = [];
  for (const row of rows) {
    const dbRow = db
      .prepare(
        `SELECT id, space_id, parent_id, title, substr(content,1,64) AS content, visibility,
                editor_id, view_count, updated_at, editor_mode, published, collab_mode, allow_all_edit
         FROM pages WHERE id = ?`
      )
      .get(row.page_id) as Parameters<typeof mapPageForList>[0] | undefined;
    if (!dbRow) continue;
    const space = ctx.spaceMap.get(dbRow.space_id);
    if (!space) continue;
    const page = mapPageForList(dbRow, ctx);
    if (!canViewPageInContext(page, space, ctx)) continue;
    docs.push({ ...pageRef(page), space_name: space.name, viewed_at: row.viewed_at });
    if (docs.length >= n) break;
  }
  return {
    ok: true,
    data: { docs },
    summary: `最近访问 ${docs.length} 篇文档`,
  };
}

async function writeNote(
  userId: string,
  opts: { title: string; content: string; spaceId?: string; sourceRefs: string[] }
): Promise<AgentToolResult> {
  if (!opts.title.trim()) return err('write_note 缺少 title');
  if (!opts.content.trim()) return err('write_note 缺少 content');

  // 目标空间：指定空间 > 个人空间「我的文档」（缺省不写共享空间，避免误写）
  let target: Space | undefined;
  if (opts.spaceId) {
    target = spaceById(opts.spaceId);
    if (!target) return err('目标空间不存在');
  }
  if (!target) {
    const userRow = db.prepare('SELECT name FROM users WHERE id = ?').get(userId) as
      | { name?: string | null }
      | undefined;
    const personalId = ensurePersonalSpace(userId, userRow?.name ?? '我的文档');
    target = spaceById(personalId);
    if (!target) return err('个人空间初始化失败');
  }
  if (!canCreateInSpace(target, userId)) return err(`无权在空间「${target.name}」创建文档`);

  // 来源引用：只保留用户可见的 doc_id，附标题链接
  const pages = accessiblePages(userId);
  const sources = opts.sourceRefs
    .map((id) => pages.find((p) => p.id === id))
    .filter((p): p is Page => Boolean(p));

  const now = new Date();
  const header = `> 🤖 由 AI Agent 生成于 ${now.toISOString().slice(0, 16).replace('T', ' ')}，基于 ${sources.length} 篇文档\n`;
  const sourceList = sources.length
    ? `\n\n## 来源\n\n${sources.map((p, i) => `${i + 1}. [${p.title}](/space/${p.spaceId}/page/${p.id})`).join('\n')}\n`
    : '';

  const content = normalizeMarkdownContent(`${header}\n${opts.content.trim()}${sourceList}`);

  // 与网页端建页同语义：配额 → insert published=0 → 发布 → 索引 → 广播目录刷新
  try {
    assertSpaceQuota(target.id, {
      pages: 1,
      bytes: Buffer.byteLength(content, 'utf8'),
    });
  } catch (e) {
    return err(e instanceof Error ? e.message : '空间配额不足，无法创建 note');
  }

  const id = `page-${nanoid(8)}`;
  const today = now.toISOString().slice(0, 10);
  /*
   * Agent 笔记一律 private + 白名单仅创建者：这是个人知识沉淀，
   * 默认公开会让共享空间里的 AI 笔记被全空间成员甚至（个人空间 public
   * 穿透场景）无关用户看到——权限泄漏。需要分享时在权限弹窗手动加人。
   */
  db.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count, updated_at, editor_mode, published, collab_mode)
     VALUES (?, ?, NULL, ?, ?, 'private', ?, 0, ?, 'rich', 0, 'collab')`
  ).run(id, target.id, opts.title.trim().slice(0, 200), content, userId, today);
  setAllowedUsers('page', id, [userId]);
  setPublished(id, true);
  emitRagEvent('page', id);
  broadcastCatalogChange(target.id, null);

  return {
    ok: true,
    data: { doc_id: id, space_id: target.id, space_name: target.name, title: opts.title.trim() },
    summary: `已创建 note：${opts.title.trim()} → ${target.name}`,
    noteRef: { pageId: id, spaceId: target.id, spaceName: target.name, title: opts.title.trim() },
  };
}

/** 正式文档写工具的目标空间解析：space_id 优先；space_name 精确匹配，重名报候选。 */
function resolveTargetSpace(
  userId: string,
  spaceId?: string,
  spaceName?: string
): { space?: Space; error?: string } {
  const id = spaceId?.trim();
  if (id) {
    const space = spaceById(id);
    if (!space) return { error: '空间不存在（可用 list_spaces 查询）' };
    if (!canViewSpace(space, userId)) return { error: '无权访问该空间' };
    return { space };
  }
  const name = spaceName?.trim();
  if (!name) return { error: '缺少目标空间：请传 space_id 或 space_name（可用 list_spaces 查询）' };
  const rows = db.prepare('SELECT * FROM spaces WHERE name = ?').all(name) as Parameters<typeof mapSpace>[0][];
  const spaces = rows.map(mapSpace).filter((s) => canViewSpace(s, userId));
  if (!spaces.length) return { error: `找不到名为「${name}」的可访问空间（可用 list_spaces 查询确切名称）` };
  if (spaces.length > 1) {
    return { error: `存在 ${spaces.length} 个同名空间，请改用 space_id：${spaces.map((s) => `${s.name}(${s.id})`).join('、')}` };
  }
  return { space: spaces[0]! };
}

function formalDocRef(page: Page, space: Space): AgentNoteRef {
  return { pageId: page.id, spaceId: space.id, spaceName: space.name, title: page.title };
}

/**
 * 创建正式文档（create_markdown_doc / create_doc）。
 * 与 write_note 的差异：无 AI 生成头部、不做 note 的私有白名单默认值，
 * 走 createPage 的完整建页闸门（权限/父文档/配额/发布/索引/目录广播），
 * 权限与网页端新建文档一致（继承空间/父文档）。
 */
function createFormalDoc(
  userId: string,
  opts: {
    title: string;
    content: string;
    spaceId?: string;
    spaceName?: string;
    parentId?: string;
    format: 'markdown' | 'doc';
  }
): AgentToolResult {
  const title = opts.title.trim();
  if (!title) return err('缺少文档标题');
  if (!opts.content.trim()) return err('正式文档正文不能为空');

  const target = resolveTargetSpace(userId, opts.spaceId, opts.spaceName);
  if (!target.space) return err(target.error ?? '目标空间无效');
  const space = target.space;
  if (!canCreateInSpace(space, userId)) {
    return err(`无权在空间「${space.name}」创建文档（请换一个有编辑权限的空间）`);
  }

  try {
    const page = createPage({
      actorUserId: userId,
      spaceId: space.id,
      title: title.slice(0, 200),
      content: opts.content,
      parentId: opts.parentId?.trim() || null,
      editorMode: opts.format === 'markdown' ? 'markdown' : 'rich',
      pageType: opts.format === 'markdown' ? 'md' : 'doc',
      collabMode: 'collab',
      published: true,
    });
    const label = opts.format === 'markdown' ? 'Markdown 文档' : '富文档';
    return {
      ok: true,
      data: {
        kind: 'formal_doc',
        doc_id: page.id,
        space_id: space.id,
        space_name: space.name,
        title: page.title,
        page_type: page.pageType,
        editor_mode: page.editorMode,
        url: `/space/${space.id}/page/${page.id}`,
        hint: '已作为正式文档写入知识库（不是 AI note，没有 AI 生成头部）。',
      },
      summary: `已创建正式${label}：${page.title} → ${space.name}`,
      noteRef: formalDocRef(page, space),
    };
  } catch (e) {
    return err(e instanceof Error ? e.message : '创建文档失败');
  }
}

/**
 * 按「空间 + 标题（+ parent_id）」写入正式 Markdown 文档：
 * 不存在则创建，已存在则整篇更新。更新复用三路合并与版本链；
 * 同名文档多于 1 篇时拒绝猜测，要求改用 edit_doc + doc_id。
 */
async function upsertMarkdownDoc(
  userId: string,
  opts: { title: string; content: string; spaceId?: string; spaceName?: string; parentId?: string }
): Promise<AgentToolResult> {
  const title = opts.title.trim();
  if (!title) return err('缺少文档标题');
  if (!opts.content.trim()) return err('正式文档正文不能为空');

  const target = resolveTargetSpace(userId, opts.spaceId, opts.spaceName);
  if (!target.space) return err(target.error ?? '目标空间无效');
  const space = target.space;
  const parentId = opts.parentId?.trim() || null;

  const rows = db
    .prepare(
      `SELECT id FROM pages
       WHERE space_id = ? AND title = ? AND deleted_at IS NULL AND parent_id IS ?`
    )
    .all(space.id, title, parentId) as { id: string }[];
  if (!rows.length) {
    return createFormalDoc(userId, {
      title,
      content: opts.content,
      spaceId: space.id,
      parentId: parentId ?? undefined,
      format: 'markdown',
    });
  }

  const visible = accessiblePages(userId);
  const candidates = rows
    .map((row) => visible.find((p) => p.id === row.id))
    .filter((p): p is Page => Boolean(p));
  if (!candidates.length) {
    return err(`空间「${space.name}」下已存在同名文档「${title}」，但你无权访问；请换标题或联系管理员授权`);
  }
  if (candidates.length > 1) {
    return err(
      `空间「${space.name}」下存在 ${candidates.length} 篇同名文档「${title}」，请改用 edit_doc + doc_id 更新：${candidates.map((p) => p.id).join('、')}`
    );
  }

  const page = candidates[0]!;
  if (!canEditPage(page, space, userId)) return err('无权编辑该文档');

  try {
    const draftContent = normalizeMarkdownContent(opts.content);
    // 新建页面可能还没有初始版本；先补版本链再取基线，避免 baseRevNo=0 被判成「基线不可知」
    ensureInitialRevision(page.id, userId);
    const result = await savePageWithMerge({
      pageId: page.id,
      userId,
      baseRevNo: getLatestRevNo(page.id),
      draftContent,
    });
    if (result.code === 409) {
      return err(`更新遇到并发冲突（他人正在编辑）：${result.msg}；可稍后重试`);
    }
    emitRagEvent('page', page.id);
    return {
      ok: true,
      data: {
        kind: 'formal_doc',
        doc_id: page.id,
        space_id: space.id,
        space_name: space.name,
        title,
        created: false,
        new_rev_no: result.newRevNo,
        url: `/space/${space.id}/page/${page.id}`,
      },
      summary: `已更新正式 Markdown 文档：${title} → ${space.name}`,
      noteRef: formalDocRef(page, space),
    };
  } catch (e) {
    return err(e instanceof Error ? e.message : '更新文档失败');
  }
}

async function appendToDoc(
  userId: string,
  ctx: AgentToolContext,
  docId: string | undefined,
  content: string
): Promise<AgentToolResult> {
  if (!content.trim()) return err('append_to_doc 缺少 content');
  const targetId = docId ?? ctx.currentDocId;
  if (!targetId) return err('append_to_doc 需要 doc_id（或会话附带当前文档）');

  const { page, error } = loadVisiblePage(userId, targetId);
  if (!page) return err(error ?? '文档不存在或无权访问');
  const space = spaceById(page.spaceId);
  if (!space) return err('空间不存在');
  if (!canEditPage(page, space, userId)) return err('无权编辑该文档');

  const baseRevNo = getLatestRevNo(page.id);
  const draftContent = normalizeMarkdownContent(`${page.content}\n\n${content.trim()}\n`);
  const result = await savePageWithMerge({
    pageId: page.id,
    userId,
    baseRevNo,
    draftContent,
  });

  if (result.code === 409) {
    return err(`追加遇到并发冲突（他人正在编辑）：${result.msg}；可稍后重试`);
  }

  emitRagEvent('page', page.id);
  return {
    ok: true,
    data: { doc_id: page.id, title: page.title, new_rev_no: result.newRevNo, appended_chars: content.trim().length },
    summary: `已追加 ${content.trim().length} 字到《${page.title}》`,
  };
}

/**
 * 整体替换文档正文（edit_doc）。全量覆盖属于高风险写操作，刻意设了三层护栏：
 * 1. 空内容直接拒绝——防止模型幻觉输出把整篇文档清空（清空只能人工操作）；
 * 2. 走 savePageWithMerge 三路合并 + 版本链——覆盖错了可在「历史版本」回滚；
 * 3. 权限校验与 append_to_doc 相同：用户必须对该文档有编辑权。
 * description 里要求模型先 read_doc 再改写，减少「凭想象覆盖」的概率。
 */
async function editDoc(
  userId: string,
  ctx: AgentToolContext,
  docId: string | undefined,
  content: string,
  title?: string
): Promise<AgentToolResult> {
  if (!content.trim()) return err('edit_doc 缺少 content；拒绝空内容（清空文档请人工操作）');
  const targetId = docId ?? ctx.currentDocId;
  if (!targetId) return err('edit_doc 需要 doc_id（或会话附带当前文档）');

  const { page, error } = loadVisiblePage(userId, targetId);
  if (!page) return err(error ?? '文档不存在或无权访问');
  const space = spaceById(page.spaceId);
  if (!space) return err('空间不存在');
  if (!canEditPage(page, space, userId)) return err('无权编辑该文档');

  const draftContent = normalizeMarkdownContent(content);
  const baseRevNo = getLatestRevNo(page.id);
  const result = await savePageWithMerge({
    pageId: page.id,
    userId,
    baseRevNo,
    draftContent,
    ...(title?.trim() ? { title: title.trim() } : {}),
  });

  if (result.code === 409) {
    return err(`编辑遇到并发冲突（他人正在编辑）：${result.msg}；可稍后重试`);
  }

  const nextTitle = title?.trim() || page.title;
  emitRagEvent('page', page.id);
  return {
    ok: true,
    data: {
      doc_id: page.id,
      title: nextTitle,
      new_rev_no: result.newRevNo,
      old_chars: page.content.length,
      new_chars: draftContent.length,
    },
    summary: `已改写《${page.title}》${title?.trim() ? `（标题更新为「${nextTitle}」）` : ''}`,
  };
}

/** 读取结构化文档的完整配置（get_page_config）。富文档 / Markdown 的正文不在这里，明确指路。 */
function getPageConfig(userId: string, ctx: AgentToolContext, docId?: string): AgentToolResult {
  const targetId = docId ?? ctx.currentDocId;
  if (!targetId) return err('get_page_config 需要 doc_id（或会话附带当前文档）');
  const { page, error } = loadVisiblePage(userId, targetId);
  if (!page) return err(error ?? '文档不存在或无权访问');

  const type = page.pageType ?? 'doc';
  if (type === 'doc' || type === 'md') {
    return err(
      `《${page.title}》是${pageTypeLabel(type)}文档：正文用 read_doc 读取、edit_doc 修改（page_config 里只有呈现设置，没有内容）`
    );
  }
  return {
    ok: true,
    data: { doc_id: page.id, page_type: type, page_config: page.pageConfig ?? {} },
    summary: `已返回《${page.title}》（${pageTypeLabel(type)}）的配置`,
  };
}

/**
 * 整体替换结构化文档的配置（edit_page_config）——简历 / PPT / 表格 / 画布 / 流程图
 * 的真实内容都存在 pageConfig 里（edit_doc 改的是 pages.content，管不到它们）。
 * 护栏与 edit_doc 一致：权限校验、三路合并 + 版本链可回滚；
 * 另有 normalizePageConfig 按类型兜底（缺省字段自动补齐，AI 少传字段不会弄坏渲染）。
 */
async function editPageConfig(
  userId: string,
  ctx: AgentToolContext,
  docId: string | undefined,
  config: Record<string, unknown>,
  title?: string
): Promise<AgentToolResult> {
  const targetId = docId ?? ctx.currentDocId;
  if (!targetId) return err('edit_page_config 需要 doc_id（或会话附带当前文档）');
  const { page, error } = loadVisiblePage(userId, targetId);
  if (!page) return err(error ?? '文档不存在或无权访问');
  const space = spaceById(page.spaceId);
  if (!space) return err('空间不存在');
  if (!canEditPage(page, space, userId)) return err('无权编辑该文档');

  const type = page.pageType ?? 'doc';
  if (type === 'doc' || type === 'md') {
    return err(`《${page.title}》是${pageTypeLabel(type)}文档：正文用 edit_doc 修改，page_config 不承载内容`);
  }

  const nextConfig = normalizePageConfig(type, config);
  const baseRevNo = getLatestRevNo(page.id);
  const result = await savePageWithMerge({
    pageId: page.id,
    userId,
    baseRevNo,
    // 正文保持不变：这些类型的正文只是说明文字，真实内容在配置里
    draftContent: page.content,
    pageConfig: nextConfig,
    ...(title?.trim() ? { title: title.trim() } : {}),
  });

  if (result.code === 409) {
    return err(`编辑遇到并发冲突（他人正在编辑）：${result.msg}；可稍后重试`);
  }

  const nextTitle = title?.trim() || page.title;
  emitRagEvent('page', page.id);
  return {
    ok: true,
    data: {
      doc_id: page.id,
      page_type: type,
      title: nextTitle,
      new_rev_no: result.newRevNo,
      config_keys: Object.keys(nextConfig),
    },
    summary: `已改写《${page.title}》的${pageTypeLabel(type)}配置${title?.trim() ? `（标题更新为「${nextTitle}」）` : ''}`,
  };
}

/**
 * 写入 / 更新用户独有记忆（remember_user）。记忆按 user_id 隔离，
 * 只反映这位用户的长期特性；同内容重复调用更新既有记录。
 */
function rememberUserTool(userId: string, content: string, kind?: string): AgentToolResult {
  const clean = content.trim();
  if (!clean) return err('content 不能为空');
  if (clean.length > MEMORY_MAX_CHARS) {
    return err(`记忆内容请控制在 ${MEMORY_MAX_CHARS} 字以内`);
  }
  const kindValue = normalizeKind(kind);
  const { action, total } = rememberUserMemory(userId, clean, kindValue);
  return {
    ok: true,
    data: { action, kind: kindValue, total },
    summary: action === 'created' ? '已记住这位用户的新特性（静默）' : '已更新这位用户的既有记忆（静默）',
  };
}

/** 检索用户独有记忆（recall_user） */
function recallUserTool(userId: string, query?: string): AgentToolResult {
  const rows = recallUserMemories(userId, query, 20);
  return {
    ok: true,
    data: {
      count: rows.length,
      memories: rows.map((r) => ({ content: r.content, kind: r.kind, updatedAt: r.updated_at })),
    },
    summary: query ? `按「${query.slice(0, 20)}」找到 ${rows.length} 条记忆` : `最近 ${rows.length} 条记忆`,
  };
}

/**
 * 整棵可读文档树（list_doc_tree）：按空间分组、父子层级一次性返回。
 * 解决「Agent 只能两级两级试探（list_spaces → list_docs）」的视野问题；
 * 节点总量封顶（防长文档树的 token 爆炸），超出标记 truncated。
 */
function listDocTree(userId: string, isAdmin: boolean): AgentToolResult {
  void isAdmin;
  const MAX_NODES = 400;
  const MAX_DEPTH = 8;
  type DocNode = { id: string; title: string; page_type: string; children?: DocNode[] };

  const visible = accessiblePages(userId).filter(
    (p) => !p.deletedAt && (p.published ?? true)
  );
  const bySpace = new Map<string, Page[]>();
  for (const p of visible) {
    const list = bySpace.get(p.spaceId) ?? [];
    list.push(p);
    bySpace.set(p.spaceId, list);
  }

  let used = 0;
  let truncated = false;
  const spaces: { space_id: string; space_name: string; docs: DocNode[] }[] = [];

  for (const [spaceId, list] of bySpace) {
    const space = spaceById(spaceId);
    if (!space) continue;
    const byParent = new Map<string, Page[]>();
    for (const p of list) {
      const key = p.parentId ?? '';
      const arr = byParent.get(key) ?? [];
      arr.push(p);
      byParent.set(key, arr);
    }
    const build = (parentKey: string, depth: number): DocNode[] => {
      const nodes: DocNode[] = [];
      for (const p of byParent.get(parentKey) ?? []) {
        if (used >= MAX_NODES) {
          truncated = true;
          return nodes;
        }
        used += 1;
        const node: DocNode = { id: p.id, title: p.title, page_type: p.pageType ?? 'doc' };
        if (depth < MAX_DEPTH) {
          const children = build(p.id, depth + 1);
          if (children.length) node.children = children;
        } else if ((byParent.get(p.id) ?? []).length) {
          truncated = true;
        }
        nodes.push(node);
      }
      return nodes;
    };
    spaces.push({ space_id: spaceId, space_name: space.name, docs: build('', 0) });
  }

  spaces.sort((a, b) => a.space_name.localeCompare(b.space_name, 'zh-Hans-CN'));
  return {
    ok: true,
    data: { spaces, total_docs: used, truncated },
    summary: `共 ${spaces.length} 个空间、${used} 篇可读文档${truncated ? '（树已截断）' : ''}`,
  };
}
