/** @deprecated 请使用 openai-chat.ts */
export { streamChatCompletion as streamChatDeepSeek, type ChatMessage } from './openai-chat.js';
export { AI_MODELS } from './ai-models.js';

export const DEEPSEEK_MODEL = 'deepseek-v4-flash';
export { isDeepSeekConfigured } from './platform-settings.js';
