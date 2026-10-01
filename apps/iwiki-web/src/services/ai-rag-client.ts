import type { RagCitation, AskRagOptions } from './ai-rag';
import { api, askAiStream } from './api';

export async function askRag(
  question: string,
  options: AskRagOptions = {}
): Promise<{ answer: string; citations: RagCitation[] }> {
  return api.askAi(question, options);
}

export interface AskRagStreamHandlers {
  onCitations?: (citations: RagCitation[]) => void;
  /** 检索阶段说明：让用户看到在搜什么、读了哪些文档 */
  onRetrieval?: (info: {
    query: string;
    scope?: string;
    documents: { pageId: string; spaceId: string; title: string }[];
  }) => void;
  onDelta?: (content: string) => void;
  onThinking?: (content: string) => void;
  onError?: (message: string) => void;
}

export async function askRagStream(
  question: string,
  options: AskRagOptions = {},
  handlers: AskRagStreamHandlers = {},
  signal?: AbortSignal
): Promise<void> {
  await askAiStream(question, options, handlers, signal);
}
