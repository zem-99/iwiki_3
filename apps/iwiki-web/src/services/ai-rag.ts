export interface RagCitation {
  pageId: string;
  spaceId: string;
  title: string;
  excerpt: string;
}

import type { AgentNoteRef, AgentStep, AgentWebHit } from './ai-agent-client';

export interface RagMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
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
  /** 用户附加的本地文件正文（服务端会再校验长度上限） */
  localDocs?: { name: string; text: string }[];
}

export { askRag, askRagStream } from './ai-rag-client';
