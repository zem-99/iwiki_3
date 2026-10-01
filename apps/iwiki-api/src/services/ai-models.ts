import {
  getCustomEndpoint,
  isCustomEndpointConfigured,
  listCustomEndpoints,
} from './ai-custom-endpoints.js';

export type BuiltinAiProviderId = 'deepseek';
export type AiProviderId = BuiltinAiProviderId | 'custom';
export type AiApiFormat = 'openai' | 'vllm';

export type AiModelDefinition = {
  id: string;
  label: string;
  provider: AiProviderId;
  /** 请求体中的 model；自定义端点可与 id 不同 */
  apiModel: string;
  format?: AiApiFormat;
};

export const AI_MODELS: AiModelDefinition[] = [
  {
    id: 'deepseek-v4-flash',
    label: 'DeepSeek V4 Flash',
    provider: 'deepseek',
    apiModel: 'deepseek-v4-flash',
  },
  {
    id: 'deepseek-v4-pro',
    label: 'DeepSeek V4 Pro',
    provider: 'deepseek',
    apiModel: 'deepseek-v4-pro',
  },
];

function customEndpointsAsModels(): AiModelDefinition[] {
  return listCustomEndpoints().map((endpoint) => ({
    id: endpoint.id,
    label: endpoint.label,
    provider: 'custom' as const,
    apiModel: endpoint.model,
    format: endpoint.format,
  }));
}

/** 内置 + 管理员自定义端点 */
export function listAllModels(): AiModelDefinition[] {
  return [...AI_MODELS, ...customEndpointsAsModels()];
}

export function getModelDefinition(modelId: string): AiModelDefinition | undefined {
  const builtin = AI_MODELS.find((m) => m.id === modelId);
  if (builtin) return builtin;
  const custom = getCustomEndpoint(modelId);
  if (!custom) return undefined;
  return {
    id: custom.id,
    label: custom.label,
    provider: 'custom',
    apiModel: custom.model,
    format: custom.format,
  };
}

export function isKnownModel(modelId: string): boolean {
  return Boolean(getModelDefinition(modelId));
}

export function isCustomModelId(modelId: string): boolean {
  return modelId.startsWith('custom-') && Boolean(getCustomEndpoint(modelId));
}

export function isCustomModelConfigured(modelId: string): boolean {
  const endpoint = getCustomEndpoint(modelId);
  return endpoint ? isCustomEndpointConfigured(endpoint) : false;
}

/** 默认模型：优先管理员持久化的偏好（须仍可用），否则按内置列表顺序、再自定义 */
export function pickDefaultModel(
  availableIds: string[],
  preferred?: string | null
): string | null {
  if (preferred && availableIds.includes(preferred)) return preferred;
  for (const model of listAllModels()) {
    if (availableIds.includes(model.id)) return model.id;
  }
  return null;
}
