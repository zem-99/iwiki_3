import { db } from '../db/init.js';
import { decryptSecret, encryptSecret, isStoredEncrypted } from './secret-crypto.js';

const KEY_USERNAME = 'code_wiki_git_gitee_username';
const KEY_SECRET = 'code_wiki_git_gitee_secret';

export type GitHostCredential = {
  host: 'gitee';
  username: string;
  secret: string;
};

export type GitCredentialAdminStatus = {
  host: 'gitee';
  configured: boolean;
  source: 'database' | null;
  username: string | null;
  maskedSecret: string | null;
  encrypted: boolean;
};

function getDbSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  const value = row?.value?.trim();
  return value || null;
}

function setDbSetting(key: string, value: string, updatedBy: string) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(key, value, now, updatedBy);
}

function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

/** 运行时读取凭证：一律来自数据库（secret 为 SM4 密文） */
function getDbGiteeCred(): GitHostCredential | null {
  const username = getDbSetting(KEY_USERNAME);
  const secret = decryptSecret(getDbSetting(KEY_SECRET));
  if (!username || !secret) return null;
  return { host: 'gitee', username, secret };
}

export function getGiteeGitCredential(): GitHostCredential | null {
  return getDbGiteeCred();
}

/**
 * 按仓库 host 解析可用凭证（目前仅 Gitee；后续可扩展 GitHub PAT）。
 */
export function getGitCredentialForHost(hostname: string): GitHostCredential | null {
  if (hostname.toLowerCase().includes('gitee')) {
    return getGiteeGitCredential();
  }
  return null;
}

export function getGiteeGitCredentialForAdmin(): GitCredentialAdminStatus {
  const dbCred = getDbGiteeCred();
  if (dbCred) {
    return {
      host: 'gitee',
      configured: true,
      source: 'database',
      username: dbCred.username,
      maskedSecret: maskSecret(dbCred.secret),
      encrypted: isStoredEncrypted(getDbSetting(KEY_SECRET)),
    };
  }
  return {
    host: 'gitee',
    configured: false,
    source: null,
    username: null,
    maskedSecret: null,
    encrypted: false,
  };
}

export function setGiteeGitCredential(
  input: { username: string; secret: string },
  updatedBy: string
) {
  const username = input.username.trim();
  const secret = input.secret.trim();
  if (!username) throw new Error('缺少 Gitee 用户名');
  if (!secret) throw new Error('缺少 Gitee 密码或私人令牌');
  setDbSetting(KEY_USERNAME, username, updatedBy);
  setDbSetting(KEY_SECRET, encryptSecret(secret), updatedBy);
  return getGiteeGitCredentialForAdmin();
}

export function clearGiteeGitCredential() {
  db.prepare('DELETE FROM platform_settings WHERE key = ?').run(KEY_USERNAME);
  db.prepare('DELETE FROM platform_settings WHERE key = ?').run(KEY_SECRET);
  return getGiteeGitCredentialForAdmin();
}
