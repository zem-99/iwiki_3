export interface RagCitation {
  pageId: string;
  spaceId: string;
  title: string;
  excerpt: string;
  /** 内容源：body = 文档正文；file = 附件 OCR 派生（可定位到页） */
  sourceType?: 'body' | 'file';
  /** file 时：原文件名 */
  fileName?: string;
  /** file 时：命中页码（1 起），跳转拼 ?page=N */
  pageNo?: number;
  /** file 时：总页数 */
  pageCount?: number;
}

import type { AgentNoteRef, AgentStep, AgentWebHit } from './ai-agent-client';

/** 用户随消息上传的图片（只存 URL；服务端负责解析成多模态内容） */
export interface RagMessageImage {
  url: string;
  name?: string;
  alt?: string;
}

export interface RagMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** 用户消息附带的图片（在气泡里渲染缩略图） */
  images?: RagMessageImage[];
  thinking?: string;
  citations?: RagCitation[];
  /** 检索阶段说明：让用户看到搜了什么、读了哪些文档 */
  retrieval?: {
    query: string;
    scope?: string;
    documents: { pageId: string; spaceId: string; title: string }[];
  };
  /** 检索仍在进行（首个正文片段到达后置 false） */
  retrievalRunning?: boolean;
  /** Agent 模式：过程步骤卡片 */
  agentSteps?: AgentStep[];
  /** Agent 模式：知识库来源（去重后） */
  kbCitations?: import('./ai-agent-client').AgentKbHit[];
  /** Agent 模式：网络来源 */
  webCitations?: AgentWebHit[];
  /** Agent 模式：本次生成的笔记 */
  notes?: AgentNoteRef[];
  streaming?: boolean;
  agentRun?: {
    runId: string;
    cursor: number;
    status: 'running' | 'done' | 'clarify' | 'error' | 'cancelled';
    request: import('./ai-agent-client').AgentRunOptions;
    startedAt: number;
    progress?: string;
    linkIndex?: number;
    reconnecting?: boolean;
    webFollowupUsed?: boolean;
    /** 状态栏：本次 run 的累计用量/耗时（服务端逐个快照下发，重放幂等） */
    usage?: import('./ai-agent-client').AgentUsageTotals;
    /** 状态栏：最近一次模型调用的上下文占用构成 */
    context?: import('./ai-agent-client').AgentContextUsage;
  };
}

export type AiScope = 'global' | 'document' | 'space' | 'pages';

export interface AskRagOptions {
  scope?: AiScope;
  pageId?: string;
  spaceId?: string;
  pageIds?: string[];
  searchQuery?: string;
  model?: string;
  history?: { role: 'user' | 'assistant'; content: string }[];
  /** 用户随消息上传的图片地址（服务端解析成多模态内容） */
  images?: string[];
  /** 用户附加的本地文件正文（服务端会再校验长度上限） */
  localDocs?: { name: string; text: string }[];
}

export { askRag, askRagStream } from './ai-rag-client';
