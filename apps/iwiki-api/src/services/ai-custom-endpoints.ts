import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import type { AiApiFormat } from './ai-models.js';
import { decryptSecret, encryptSecret, isStoredEncrypted } from './secret-crypto.js';

const SETTINGS_KEY = 'ai_custom_endpoints';

export type AiCustomEndpoint = {
  id: string;
  label: string;
  baseUrl: string;
  /** 运行时明文 Key（内存中，用于发起请求） */
  apiKey: string;
  model: string;
  format: AiApiFormat;
};

type StoredAiCustomEndpoint = Omit<AiCustomEndpoint, 'apiKey'> & {
  /** 库中存的 SM4 密文（或历史明文） */
  apiKey: string;
};

export type AiCustomEndpointInput = {
  label: string;
  baseUrl: string;
  apiKey?: string;
  model: string;
  format: AiApiFormat;
};

export type AiCustomEndpointAdminView = Omit<AiCustomEndpoint, 'apiKey'> & {
  configured: boolean;
  maskedKey: string | null;
  hasApiKey: boolean;
  encrypted: boolean;
};

function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

function parseFormat(value: unknown): AiApiFormat | null {
  if (value === 'openai' || value === 'vllm') return value;
  return null;
}

function upsertSetting(value: string, updatedBy: string | null) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at,
       updated_by = excluded.updated_by`
  ).run(SETTINGS_KEY, value, now, updatedBy);
}

/** 读取库中原始（密文）配置 */
function readStored(): StoredAiCustomEndpoint[] {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(SETTINGS_KEY) as
    | { value: string }
    | undefined;
  if (!row?.value?.trim()) return [];
  try {
    const parsed = JSON.parse(row.value) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: StoredAiCustomEndpoint[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const raw = item as Record<string, unknown>;
      const id = typeof raw.id === 'string' ? raw.id.trim() : '';
      const label = typeof raw.label === 'string' ? raw.label.trim() : '';
      const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '';
      const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey : '';
      const model = typeof raw.model === 'string' ? raw.model.trim() : '';
      const format = parseFormat(raw.format);
      if (!id || !label || !baseUrl || !model || !format) continue;
      out.push({ id, label, baseUrl, apiKey, model, format });
    }
    return out;
  } catch {
    return [];
  }
}

function writeAll(list: StoredAiCustomEndpoint[], updatedBy: string | null) {
  upsertSetting(JSON.stringify(list), updatedBy);
}

export function normalizeChatCompletionsUrl(baseUrl: string): string {
  let base = baseUrl.trim().replace(/\/$/, '');
  base = base.replace(/\/chat\/completions$/i, '');
  return `${base}/chat/completions`;
}

/** openai：建议有 Key；vllm：Key 可空（自部署常无鉴权） */
export function isCustomEndpointConfigured(endpoint: AiCustomEndpoint): boolean {
  if (!endpoint.baseUrl.trim() || !endpoint.model.trim()) return false;
  if (endpoint.format === 'openai' && !endpoint.apiKey.trim()) return false;
  return true;
}

/** 运行时读取：解密 Key，供发起模型请求 */
export function listCustomEndpoints(): AiCustomEndpoint[] {
  return readStored().map((item) => ({
    ...item,
    apiKey: decryptSecret(item.apiKey) ?? '',
  }));
}

export function getCustomEndpoint(id: string): AiCustomEndpoint | undefined {
  return listCustomEndpoints().find((item) => item.id === id);
}

export function toAdminView(endpoint: StoredAiCustomEndpoint): AiCustomEndpointAdminView {
  const plain = decryptSecret(endpoint.apiKey) ?? '';
  const key = plain.trim();
  return {
    id: endpoint.id,
    label: endpoint.label,
    baseUrl: endpoint.baseUrl,
    model: endpoint.model,
    format: endpoint.format,
    configured: isCustomEndpointConfigured({ ...endpoint, apiKey: plain }),
    hasApiKey: Boolean(key),
    maskedKey: key ? maskApiKey(key) : null,
    encrypted: isStoredEncrypted(endpoint.apiKey),
  };
}

export function listCustomEndpointsForAdmin(): AiCustomEndpointAdminView[] {
  return readStored().map(toAdminView);
}

function normalizeInput(input: AiCustomEndpointInput, existingKey?: string): AiCustomEndpointInput {
  const format = parseFormat(input.format);
  if (!format) {
    throw new Error('format 须为 openai 或 vllm');
  }
  const label = input.label?.trim();
  const baseUrl = input.baseUrl?.trim();
  const model = input.model?.trim();
  if (!label) throw new Error('缺少显示名称');
  if (!baseUrl) throw new Error('缺少 baseUrl');
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error('baseUrl 须以 http:// 或 https:// 开头');
  }
  if (!model) throw new Error('缺少 model');

  const apiKeyRaw = input.apiKey?.trim() ?? '';
  const apiKey = apiKeyRaw || existingKey || '';
  if (format === 'openai' && !apiKey) {
    throw new Error('OpenAI 兼容格式需要 apiKey');
  }

  return { label, baseUrl, apiKey, model, format };
}

export function createCustomEndpoint(
  input: AiCustomEndpointInput,
  updatedBy: string | null
): AiCustomEndpointAdminView {
  const normalized = normalizeInput(input);
  const endpoint: StoredAiCustomEndpoint = {
    id: `custom-${nanoid(8)}`,
    label: normalized.label,
    baseUrl: normalized.baseUrl,
    apiKey: encryptSecret(normalized.apiKey ?? ''),
    model: normalized.model,
    format: normalized.format,
  };
  const list = readStored();
  list.push(endpoint);
  writeAll(list, updatedBy);
  return toAdminView(endpoint);
}

export function updateCustomEndpoint(
  id: string,
  input: AiCustomEndpointInput,
  updatedBy: string | null
): AiCustomEndpointAdminView {
  const list = readStored();
  const index = list.findIndex((item) => item.id === id);
  if (index < 0) {
    throw new Error('自定义 AI 配置不存在');
  }
  const existing = list[index]!;
  // 未提交新 Key 时沿用原明文（不能把库中密文当明文再加密一次）
  const existingPlainKey = decryptSecret(existing.apiKey) ?? '';
  const normalized = normalizeInput(input, existingPlainKey);
  const next: StoredAiCustomEndpoint = {
    id: existing.id,
    label: normalized.label,
    baseUrl: normalized.baseUrl,
    apiKey: encryptSecret(normalized.apiKey ?? ''),
    model: normalized.model,
    format: normalized.format,
  };
  list[index] = next;
  writeAll(list, updatedBy);
  return toAdminView(next);
}

export function deleteCustomEndpoint(id: string, updatedBy: string | null): void {
  const list = readStored();
  const next = list.filter((item) => item.id !== id);
  if (next.length === list.length) {
    throw new Error('自定义 AI 配置不存在');
  }
  writeAll(next, updatedBy);
}
