import { db } from '../db/init.js';
import {
  listCustomEndpointsForAdmin,
  listCustomEndpoints,
  isCustomEndpointConfigured,
} from './ai-custom-endpoints.js';
import {
  getWebSearchConfig,
  isWebSearchConfigured,
  setWebSearchConfig,
} from './web-search.js';
import type { BuiltinAiProviderId } from './ai-models.js';
import { AI_MODELS, isCustomModelConfigured, isKnownModel, listAllModels, pickDefaultModel } from './ai-models.js';
import { decryptSecret, encryptSecret, isStoredEncrypted } from './secret-crypto.js';

const PROVIDER_KEYS: Record<BuiltinAiProviderId, string> = {
  deepseek: 'deepseek_api_key',
};

function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

function getDbSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  const value = row?.value?.trim();
  return value || null;
}

/* ---- Agent 上下文窗口（管理员按模型设置；达到阈值触发压缩） ---- */

const CONTEXT_WINDOWS_KEY = 'agent_context_windows';
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 32768;

export type AgentContextWindows = {
  /** 全局默认窗口（tokens） */
  default: number;
  /** 按模型 id 覆盖 */
  models: Record<string, number>;
};

export function getAgentContextWindows(): AgentContextWindows {
  const raw = getDbSetting(CONTEXT_WINDOWS_KEY);
  const fallback: AgentContextWindows = { default: DEFAULT_CONTEXT_WINDOW_TOKENS, models: {} };
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<AgentContextWindows>;
    return {
      default: Number(parsed.default) > 0 ? Math.floor(Number(parsed.default)) : DEFAULT_CONTEXT_WINDOW_TOKENS,
      models: parsed.models && typeof parsed.models === 'object' ? parsed.models : {},
    };
  } catch {
    return fallback;
  }
}

export function setAgentContextWindows(windows: AgentContextWindows, updatedBy: string | null) {
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(CONTEXT_WINDOWS_KEY, JSON.stringify(windows), new Date().toISOString(), updatedBy);
}

/** 某模型的上下文窗口（tokens）：模型级覆盖 → 全局默认 */
export function getModelContextWindow(modelId: string): number {
  const windows = getAgentContextWindows();
  const specific = windows.models[modelId];
  const n = Number(specific);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : windows.default;
}

/** 读取并解密供应商 Key（历史明文自动兼容） */
function getDbProviderKey(provider: BuiltinAiProviderId): string | null {
  return decryptSecret(getDbSetting(PROVIDER_KEYS[provider]));
}

/**
 * 供应商 API Key 一律从数据库（SM4 密文）读取。
 * 不再支持 DEEPSEEK_API_KEY 环境变量，避免两处配置互相覆盖。
 */
export function getDeepSeekApiKey(): string | null {
  return getDbProviderKey('deepseek');
}

export function isDeepSeekConfigured(): boolean {
  return Boolean(getDeepSeekApiKey());
}

export function isProviderConfigured(provider: BuiltinAiProviderId): boolean {
  if (provider === 'deepseek') return isDeepSeekConfigured();
  return false;
}

export function isAiConfigured(): boolean {
  if (
    AI_MODELS.some((model) =>
      model.provider === 'custom' ? false : isProviderConfigured(model.provider)
    )
  ) {
    return true;
  }
  return listCustomEndpoints().some((endpoint) => isCustomEndpointConfigured(endpoint));
}

export function isModelConfigured(modelId: string): boolean {
  const model = listAllModels().find((item) => item.id === modelId);
  if (!model) return false;
  if (model.provider === 'custom') return isCustomModelConfigured(modelId);
  return isProviderConfigured(model.provider);
}

const USER_MODELS_ENABLED_KEY = 'ai_models_user_enabled';

/** 普通用户可用模型开关；缺省为开启 */
export function getUserModelEnabledMap(): Record<string, boolean> {
  const raw = getDbSetting(USER_MODELS_ENABLED_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, boolean> = {};
    for (const [id, v] of Object.entries(parsed)) {
      out[id] = Boolean(v);
    }
    return out;
  } catch {
    return {};
  }
}

export function isModelEnabledForUsers(modelId: string): boolean {
  const map = getUserModelEnabledMap();
  if (Object.prototype.hasOwnProperty.call(map, modelId)) {
    return map[modelId] !== false;
  }
  return true;
}

/** 用户侧是否可用：已配置密钥，且（管理员 或 对普通用户开启） */
export function isModelAvailableToUser(modelId: string, isAdmin: boolean): boolean {
  if (!isModelConfigured(modelId) || getDisabledModelSet().has(modelId)) return false;
  if (isAdmin) return true;
  return isModelEnabledForUsers(modelId);
}

export function setUserModelEnabled(
  updates: Record<string, boolean>,
  updatedBy: string | null
) {
  const allModels = listAllModels();
  const next = { ...getUserModelEnabledMap() };
  for (const model of allModels) {
    if (Object.prototype.hasOwnProperty.call(updates, model.id)) {
      next[model.id] = Boolean(updates[model.id]);
    }
  }
  // 只保留已知模型 id
  const cleaned: Record<string, boolean> = {};
  for (const model of allModels) {
    cleaned[model.id] = Object.prototype.hasOwnProperty.call(next, model.id)
      ? next[model.id] !== false
      : true;
  }
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(USER_MODELS_ENABLED_KEY, JSON.stringify(cleaned), now, updatedBy);
  return cleaned;
}

export type AiProviderAdminStatus = {
  configured: boolean;
  source: 'database' | null;
  maskedKey: string | null;
  encrypted: boolean;
};

function getProviderAdminStatus(provider: BuiltinAiProviderId): AiProviderAdminStatus {
  const stored = getDbSetting(PROVIDER_KEYS[provider]);
  const activeKey = getDbProviderKey(provider);

  const status: AiProviderAdminStatus = {
    configured: Boolean(activeKey),
    source: stored ? 'database' : null,
    maskedKey: activeKey ? maskApiKey(activeKey) : null,
    encrypted: isStoredEncrypted(stored),
  };

  return status;
}

export function getAiSettingsForAdmin() {
  const enabledMap = getUserModelEnabledMap();
  const disabled = getDisabledModelSet();
  const availableIds = listAllModels()
    .filter((model) => isModelConfigured(model.id) && !disabled.has(model.id))
    .map((model) => model.id);
  return {
    configured: isAiConfigured(),
    defaultModel: getModelDefault(),
    effectiveDefaultModel: pickDefaultModel(availableIds, getModelDefault()),
    contextWindows: getAgentContextWindows(),
    providers: {
      deepseek: getProviderAdminStatus('deepseek'),
    },
    customEndpoints: listCustomEndpointsForAdmin(),
    agent: getAgentAdminSettings(),
    models: listAllModels().map((model) => ({
      id: model.id,
      label: model.label,
      provider: model.provider,
      format: model.format,
      apiModel: model.apiModel,
      configured: isModelConfigured(model.id),
      enabled: !disabled.has(model.id),
      enabledForUsers: Object.prototype.hasOwnProperty.call(enabledMap, model.id)
        ? enabledMap[model.id] !== false
        : true,
    })),
  };
}

/** @deprecated 兼容旧调用 */
export function getDeepSeekSettingsForAdmin() {
  const deepseek = getProviderAdminStatus('deepseek');
  return {
    configured: deepseek.configured,
    source: deepseek.source,
    maskedKey: deepseek.maskedKey,
    encrypted: deepseek.encrypted,
  };
}

/** 保存供应商 Key：SM4 加密后入库（不再依赖环境变量） */
export function setProviderApiKey(
  provider: BuiltinAiProviderId,
  apiKey: string,
  updatedBy: string | null
) {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    throw new Error('API Key 不能为空');
  }
  if (provider === 'deepseek' && !trimmed.startsWith('sk-')) {
    throw new Error('DeepSeek API Key 通常以 sk- 开头，请检查是否粘贴完整');
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(PROVIDER_KEYS[provider], encryptSecret(trimmed), now, updatedBy);
}

export function clearProviderApiKey(provider: BuiltinAiProviderId) {
  db.prepare('DELETE FROM platform_settings WHERE key = ?').run(PROVIDER_KEYS[provider]);
}

/** @deprecated 兼容旧调用 */
export function setDeepSeekApiKey(apiKey: string, updatedBy: string | null) {
  setProviderApiKey('deepseek', apiKey, updatedBy);
}

/** @deprecated 兼容旧调用 */
export function clearDeepSeekApiKey() {
  clearProviderApiKey('deepseek');
}

/** ===== Wiki Agent 工具模式开关（管理后台可控，默认开启） ===== */
const AGENT_ENABLED_KEY = 'ai_agent_enabled';

export function isAgentEnabled(): boolean {
  return getDbSetting(AGENT_ENABLED_KEY) !== 'false';
}

export function setAgentEnabled(enabled: boolean, updatedBy: string | null): void {
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(AGENT_ENABLED_KEY, enabled ? 'true' : 'false', new Date().toISOString(), updatedBy);
}

/** ===== Agent / search_web 管理后台聚合读取与保存 ===== */
export function getAgentAdminSettings() {
  const cfg = getWebSearchConfig();
  const plainKey = decryptSecret(cfg.apiKeyEncrypted);
  return {
    agentEnabled: isAgentEnabled(),
    searchWeb: {
      enabled: cfg.enabled,
      baseUrl: cfg.baseUrl,
      configured: isWebSearchConfigured(),
      maskedKey: plainKey ? maskApiKey(plainKey) : null,
    },
  };
}

export function setAgentAdminSettings(
  input: {
    agentEnabled?: boolean;
    searchWeb?: { enabled?: boolean; baseUrl?: string; apiKey?: string };
  },
  updatedBy: string | null
): void {
  if (typeof input.agentEnabled === 'boolean') {
    setAgentEnabled(input.agentEnabled, updatedBy);
  }
  if (input.searchWeb && typeof input.searchWeb === 'object') {
    const current = getWebSearchConfig();
    setWebSearchConfig(
      {
        enabled: input.searchWeb.enabled ?? current.enabled,
        baseUrl: input.searchWeb.baseUrl ?? current.baseUrl,
        apiKey: input.searchWeb.apiKey,
      },
      updatedBy
    );
  }
}

/** ===== 默认模型（管理员持久化偏好；自定义端点 id 随机生成，不能写死在前端/代码里） ===== */
const DEFAULT_MODEL_KEY = 'ai_default_model';

export function getModelDefault(): string | null {
  const v = getDbSetting(DEFAULT_MODEL_KEY);
  return v && isModelConfigured(v) && !getDisabledModelSet().has(v) ? v : null;
}

export function setModelDefault(modelId: string | null, updatedBy: string | null): void {
  if (modelId !== null && (typeof modelId !== 'string' || !isKnownModel(modelId))) {
    throw new Error('未知的模型 id');
  }
  if (modelId && (!isModelConfigured(modelId) || getDisabledModelSet().has(modelId))) {
    throw new Error('默认模型必须已配置且全局启用');
  }
  const now = new Date().toISOString();
  if (!modelId) {
    db.prepare('DELETE FROM platform_settings WHERE key = ?').run(DEFAULT_MODEL_KEY);
    return;
  }
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(DEFAULT_MODEL_KEY, modelId, now, updatedBy);
}

/** ===== 管理员显式标记「当前不可用」的模型（端点宕机等；对所有用户灰显，且不再作为默认） ===== */
const DISABLED_MODELS_KEY = 'ai_models_disabled';

export function getDisabledModelSet(): Set<string> {
  const raw = getDbSetting(DISABLED_MODELS_KEY);
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return new Set();
    return new Set(
      Object.entries(parsed)
        .filter(([, v]) => v === true)
        .map(([id]) => id)
    );
  } catch {
    return new Set();
  }
}

export function setModelsDisabled(
  updates: Record<string, boolean>,
  updatedBy: string | null
): Record<string, boolean> {
  const allModels = listAllModels();
  const raw = getDbSetting(DISABLED_MODELS_KEY);
  let current: Record<string, boolean> = {};
  if (raw) {
    try {
      current = (JSON.parse(raw) as Record<string, boolean>) ?? {};
    } catch {
      current = {};
    }
  }
  const next: Record<string, boolean> = { ...current };
  for (const model of allModels) {
    if (Object.prototype.hasOwnProperty.call(updates, model.id)) {
      next[model.id] = Boolean(updates[model.id]);
    }
  }
  // 只保留已知模型 id，未提及的视为未禁用
  const cleaned: Record<string, boolean> = {};
  for (const model of allModels) {
    if (next[model.id] === true) cleaned[model.id] = true;
  }
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(DISABLED_MODELS_KEY, JSON.stringify(cleaned), now, updatedBy);
  return cleaned;
}
