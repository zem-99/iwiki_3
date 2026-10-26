import { db } from '../db/init.js';
import { getUserById } from './permission.js';

function parseBootstrapOAuthIds(): string[] {
  const raw = process.env.PLATFORM_ADMIN_OAUTH_IDS ?? process.env.SEED_OAUTH_ADMIN ?? '561';
  return raw
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function ensureBootstrapAdmins() {
  const count = db.prepare('SELECT COUNT(*) as c FROM platform_admins').get() as { c: number };
  if (count.c > 0) return;

  const ids = parseBootstrapOAuthIds();
  const now = new Date().toISOString();
  const insert = db.prepare(
    'INSERT OR IGNORE INTO platform_admins (oauth_id, added_by, added_at) VALUES (?, ?, ?)'
  );
  for (const oauthId of ids) {
    insert.run(oauthId, null, now);
  }
  if (ids.length) {
    console.log('Platform admins bootstrapped from env:', ids.join(', '));
  }
}

export function isPlatformAdmin(userId: string): boolean {
  const user = getUserById(userId);
  if (!user) return false;
  // 历史 SSE 用户按 oauth_id 识别；SSO 新身份按 sso_sub 识别
  const ids = [user.oauthId, user.ssoSub].filter((v): v is string => Boolean(v));
  if (!ids.length) return false;
  return ids.some((id) =>
    Boolean(db.prepare('SELECT 1 FROM platform_admins WHERE oauth_id = ?').get(id))
  );
}

export function isPlatformAdminOAuthId(oauthId: string): boolean {
  return Boolean(
    db.prepare('SELECT 1 FROM platform_admins WHERE oauth_id = ?').get(String(oauthId))
  );
}

export function listPlatformAdmins() {
  const rows = db
    .prepare('SELECT oauth_id, added_by, added_at FROM platform_admins ORDER BY added_at ASC')
    .all() as { oauth_id: string; added_by: string | null; added_at: string }[];

  return rows.map((row) => {
    const user = db
      .prepare('SELECT id, name, avatar_url FROM users WHERE oauth_id = ? OR sso_sub = ?')
      .get(row.oauth_id, row.oauth_id) as
      | { id: string; name: string; avatar_url: string }
      | undefined;
    return {
      oauthId: row.oauth_id,
      userId: user?.id,
      name: user?.name,
      avatarUrl: user?.avatar_url || undefined,
      addedAt: row.added_at,
    };
  });
}

export function addPlatformAdmin(oauthId: string, addedBy: string | null) {
  const id = String(oauthId).trim();
  if (!id) throw new Error('OAuth ID 不能为空');
  const now = new Date().toISOString();
  db.prepare(
    'INSERT OR IGNORE INTO platform_admins (oauth_id, added_by, added_at) VALUES (?, ?, ?)'
  ).run(id, addedBy, now);
}

export function removePlatformAdmin(oauthId: string) {
  const id = String(oauthId).trim();
  const total = db.prepare('SELECT COUNT(*) as c FROM platform_admins').get() as { c: number };
  if (total.c <= 1) {
    throw new Error('至少保留一名平台管理员');
  }
  db.prepare('DELETE FROM platform_admins WHERE oauth_id = ?').run(id);
}
