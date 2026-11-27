/**
 * 密钥存储迁移（启动时执行一次，幂等）。
 *
 * 历史状态：
 *  - 部分 Key 只存在于 .env（如 SILICONFLOW_API_KEY）；
 *  - 部分 Key 以明文存于 platform_settings。
 * 目标状态：全部只存在于 platform_settings，且为 SM4 密文。
 *
 * 迁移策略：
 *  1) 环境变量 → 数据库（仅当库中还没有该 Key 时，避免覆盖管理员刚改的值）；
 *  2) 库中明文 → 重新加密为密文（幂等：已是密文则跳过）。
 */
import { db } from '../db/init.js';
import { encryptSecret, isEncryptedValue } from './secret-crypto.js';

type SettingsRow = { key: string; value: string };

function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  const value = row?.value?.trim();
  return value || null;
}

function upsert(key: string, value: string, updatedBy: string | null = null) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(key, value, now, updatedBy);
}

/** 环境变量占位值（历史上 API Key=not-needed 之类）视为未配置 */
function envValue(name: string): string | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  if (/^(not-needed|none|null|changeme|your_.*)$/i.test(raw)) return null;
  return raw;
}

/** 单值密钥：env 兜底导入 + 明文重加密 */
function migrateSingleKey(dbKey: string, envName: string, label: string) {
  const stored = getSetting(dbKey);
  if (stored) {
    if (!isEncryptedValue(stored)) {
      upsert(dbKey, encryptSecret(stored));
      console.info(`[crypto] 已将 ${label}（${dbKey}）明文迁移为 SM4 密文`);
    }
    return;
  }
  const fromEnv = envValue(envName);
  if (fromEnv) {
    upsert(dbKey, encryptSecret(fromEnv));
    console.info(`[crypto] 已把环境变量 ${envName} 中的 ${label} 迁移到数据库（密文）`);
  }
}

/** 自定义端点 JSON：把每个 apiKey 字段转为密文 */
function migrateCustomEndpoints() {
  const key = 'ai_custom_endpoints';
  const stored = getSetting(key);
  if (!stored) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return;
  }
  if (!Array.isArray(parsed)) return;

  let changed = false;
  const next = parsed.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const raw = item as Record<string, unknown>;
    const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
    if (!apiKey || isEncryptedValue(apiKey)) return item;
    changed = true;
    return { ...raw, apiKey: encryptSecret(apiKey) };
  });

  if (changed) {
    upsert(key, JSON.stringify(next));
    console.info(`[crypto] 已将 ${next.length} 个自定义 AI 端点的 API Key 迁移为 SM4 密文`);
  }
}

/** Gitee 拉取凭证：env 兜底导入 + secret 明文重加密 */
function migrateGiteeCredential() {
  const keyUsername = 'code_wiki_git_gitee_username';
  const keySecret = 'code_wiki_git_gitee_secret';
  const username = getSetting(keyUsername);
  const secret = getSetting(keySecret);

  if (secret && !isEncryptedValue(secret)) {
    upsert(keySecret, encryptSecret(secret));
    console.info('[crypto] 已将 Gitee 拉取凭证明文迁移为 SM4 密文');
    return;
  }
  if (username && secret) return;

  const envUser = envValue('CODE_WIKI_GITEE_USERNAME');
  const envSecret = envValue('CODE_WIKI_GITEE_TOKEN');
  if (envUser && envSecret) {
    upsert(keyUsername, envUser);
    upsert(keySecret, encryptSecret(envSecret));
    console.info('[crypto] 已把环境变量中的 Gitee 拉取凭证迁移到数据库（密文）');
  }
}

let migrated = false;

export function migrateLegacySecrets() {
  if (migrated) return;
  migrated = true;
  try {
    migrateSingleKey('deepseek_api_key', 'DEEPSEEK_API_KEY', 'DeepSeek API Key');
    migrateSingleKey('siliconflow_api_key', 'SILICONFLOW_API_KEY', 'SiliconFlow API Key');
    migrateSingleKey('dingtalk_client_id', 'DINGTALK_CLIENT_ID', '钉钉 Client ID');
    migrateSingleKey('dingtalk_client_secret', 'DINGTALK_CLIENT_SECRET', '钉钉 Client Secret');
    migrateCustomEndpoints();
    migrateGiteeCredential();
  } catch (e) {
    console.error(
      `[crypto] 密钥迁移失败：${e instanceof Error ? e.message : String(e)}（已存密钥仍可读取）`
    );
  }
}

/** 供测试/运维查看：库中还有多少明文密钥 */
export function countPlaintextSecrets(): number {
  const rows = db
    .prepare(
      `SELECT key, value FROM platform_settings
       WHERE key IN ('deepseek_api_key', 'siliconflow_api_key', 'code_wiki_git_gitee_secret', 'dingtalk_client_id', 'dingtalk_client_secret')`
    )
    .all() as SettingsRow[];
  let count = rows.filter((r) => r.value.trim() && !isEncryptedValue(r.value.trim())).length;
  const custom = getSetting('ai_custom_endpoints');
  if (custom) {
    try {
      const parsed = JSON.parse(custom) as unknown;
      if (Array.isArray(parsed)) {
        count += parsed.filter(
          (item) =>
            item &&
            typeof item === 'object' &&
            typeof (item as Record<string, unknown>).apiKey === 'string' &&
            (item as { apiKey: string }).apiKey.trim() &&
            !isEncryptedValue((item as { apiKey: string }).apiKey.trim())
        ).length;
      }
    } catch {
      /* ignore */
    }
  }
  return count;
}
