import { isKnownModel, listAllModels, pickDefaultModel } from './ai-models.js';
import { isModelAvailableToUser, isModelConfigured } from './platform-settings.js';
import { streamChatCompletion, type ChatMessage } from './openai-chat.js';

/** CodeWiki 默认优先 deepseek-v4-pro，其次 flash，再按平台模型列表 */
export function pickCodeWikiDefaultModel(opts?: { forUser?: boolean }): string | null {
  const available = listAllModels()
    .filter((m) => {
      if (!isModelConfigured(m.id)) return false;
      if (opts?.forUser && !isModelAvailableToUser(m.id, false)) return false;
      return true;
    })
    .map((m) => m.id);
  if (available.includes('deepseek-v4-pro')) return 'deepseek-v4-pro';
  if (available.includes('deepseek-v4-flash')) return 'deepseek-v4-flash';
  return pickDefaultModel(available);
}

export function resolveCodeWikiModelId(
  requested?: string | null,
  opts?: { isAdmin?: boolean; bypassUserAccess?: boolean }
): string {
  const isAdmin = Boolean(opts?.isAdmin);
  const trimmed = requested?.trim();
  if (trimmed) {
    if (!isKnownModel(trimmed)) {
      throw Object.assign(new Error(`不支持的模型：${trimmed}`), { status: 400 });
    }
    if (!isModelConfigured(trimmed)) {
      throw Object.assign(new Error(`模型未配置可用密钥：${trimmed}`), { status: 400 });
    }
    if (!opts?.bypassUserAccess && !isModelAvailableToUser(trimmed, isAdmin)) {
      throw Object.assign(new Error(`模型未对普通用户开放：${trimmed}`), { status: 403 });
    }
    return trimmed;
  }
  const fallback = pickCodeWikiDefaultModel({ forUser: !isAdmin && !opts?.bypassUserAccess });
  if (!fallback) {
    throw Object.assign(
      new Error('未配置可用的 AI 模型（请管理员在「平台管理 → AI 问答」配置 API Key）'),
      { status: 400 }
    );
  }
  return fallback;
}

export function pickConfiguredModelId(): string | null {
  return pickCodeWikiDefaultModel();
}

/** 非流式补全：复用现有流式接口拼全文 */
export async function completeChat(
  messages: ChatMessage[],
  modelId?: string
): Promise<string> {
  const id = modelId ?? pickConfiguredModelId();
  if (!id) {
    throw new Error('未配置可用的 AI 模型（请管理员在「平台管理 → AI 问答」配置 API Key）');
  }
  let content = '';
  await streamChatCompletion(
    messages,
    {
      onContent: (t) => {
        content += t;
      },
      onThinking: () => {
        /* ignore thinking for doc generation */
      },
    },
    id
  );
  return content.trim();
}
