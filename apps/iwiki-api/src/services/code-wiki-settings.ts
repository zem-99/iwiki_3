import { db } from '../db/init.js';
import { getGiteeGitCredentialForAdmin } from './code-wiki-git-credentials.js';
import { isPlatformAdmin } from './platform-admin.js';

const QUOTA_KEY = 'code_wiki_quota_default';
const USER_QUOTA_PREFIX = 'code_wiki_quota_user:';
const DEFAULT_QUOTA = 10;

export function getCodeWikiDefaultQuota(): number {
  const row = db.prepare('SELECT value FROM platform_settings WHERE key = ?').get(QUOTA_KEY) as
    | { value: string }
    | undefined;
  const n = Number(row?.value ?? DEFAULT_QUOTA);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_QUOTA;
  return Math.min(Math.floor(n), 200);
}

export function setCodeWikiDefaultQuota(quota: number, updatedBy: string) {
  const n = Math.min(Math.max(Math.floor(quota), 1), 200);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(QUOTA_KEY, String(n), now, updatedBy);
  return n;
}

function userQuotaKey(userId: string) {
  return `${USER_QUOTA_PREFIX}${userId}`;
}

/** 用户专属配额覆盖；无覆盖返回 null */
export function getUserCodeWikiQuotaOverride(userId: string): number | null {
  const row = db
    .prepare('SELECT value FROM platform_settings WHERE key = ?')
    .get(userQuotaKey(userId)) as { value: string } | undefined;
  if (!row) return null;
  const n = Number(row.value);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(Math.floor(n), 500);
}

export function setUserCodeWikiQuota(userId: string, quota: number, updatedBy: string) {
  const n = Math.min(Math.max(Math.floor(quota), 1), 500);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(userQuotaKey(userId), String(n), now, updatedBy);
  return n;
}

/** 清除用户专属配额，恢复为默认 */
export function clearUserCodeWikiQuota(userId: string) {
  db.prepare('DELETE FROM platform_settings WHERE key = ?').run(userQuotaKey(userId));
}

export type CodeWikiQuotaInfo = {
  /** null 表示无上限（平台管理员） */
  quota: number | null;
  unlimited: boolean;
  /** 是否使用了管理员为该用户单独设置的配额 */
  hasOverride: boolean;
  used: number;
};

export function countUserCodeWikis(userId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) as c FROM code_wikis WHERE user_id = ?')
    .get(userId) as { c: number };
  return row.c;
}

/** 解析某用户有效配额：管理员无上限；否则专属覆盖 > 全局默认 */
export function getUserCodeWikiQuota(userId: string): CodeWikiQuotaInfo {
  const used = countUserCodeWikis(userId);
  if (isPlatformAdmin(userId)) {
    return { quota: null, unlimited: true, hasOverride: false, used };
  }
  const override = getUserCodeWikiQuotaOverride(userId);
  if (override != null) {
    return { quota: override, unlimited: false, hasOverride: true, used };
  }
  return {
    quota: getCodeWikiDefaultQuota(),
    unlimited: false,
    hasOverride: false,
    used,
  };
}

export function assertCanCreateCodeWiki(userId: string) {
  const info = getUserCodeWikiQuota(userId);
  if (info.unlimited) return info;
  if (info.used >= (info.quota ?? 0)) {
    throw Object.assign(
      new Error(
        `已达到 CodeWiki 数量上限（${info.quota}），请删除后再试或联系管理员调高配额`
      ),
      { status: 403 }
    );
  }
  return info;
}

export type CodeWikiUserQuotaRow = {
  userId: string;
  name: string;
  email?: string;
  used: number;
  quota: number | null;
  unlimited: boolean;
  hasOverride: boolean;
  isAdmin: boolean;
};

/** 管理后台：用户配额一览（有登记或有覆盖的用户 + 全部用户可查） */
export function listCodeWikiUserQuotas(): CodeWikiUserQuotaRow[] {
  const users = db
    .prepare(
      'SELECT id, name, email FROM users ORDER BY name COLLATE NOCASE ASC'
    )
    .all() as { id: string; name: string; email?: string }[];

  return users.map((u) => {
    const info = getUserCodeWikiQuota(u.id);
    return {
      userId: u.id,
      name: u.name,
      email: u.email,
      used: info.used,
      quota: info.quota,
      unlimited: info.unlimited,
      hasOverride: info.hasOverride,
      isAdmin: isPlatformAdmin(u.id),
    };
  });
}

export function getCodeWikiSettingsForAdmin() {
  return {
    defaultQuota: getCodeWikiDefaultQuota(),
    users: listCodeWikiUserQuotas(),
    gitCredentials: {
      gitee: getGiteeGitCredentialForAdmin(),
    },
  };
}
