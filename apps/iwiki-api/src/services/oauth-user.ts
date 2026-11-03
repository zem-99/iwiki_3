import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { DEFAULT_ORG_ID } from '../constants/organization.js';
import { getUserById, invalidateUserNameMap, sanitizeUserName } from './permission.js';
import type { User } from '../types.js';
import { ensurePersonalSpace } from './personal-space.js';
import { normalizeAvatarUrl } from './user-avatar.js';
import { ensureUserInOrganization } from './organization.js';
import type { SsoIdentity } from './sso-client.js';

function safeUserIdForSub(sub: string): string {
  const readable = sub.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  return `user-sso-${readable || nanoid(8)}`;
}

/**
 * 把 UniSSO 身份落到本地 users 表。
 *
 * 身份规则（见 unisso-integration skill）：
 * - `sub` / `sso_sub` 是稳定主键；绝不用 email 自动关联。
 * - `sse_sub` 是账号绑定的 SSE Market 用户 id，既用于把改造前的老用户
 *   （users.oauth_id）接上 SSO，也代表该账号已经属于 SSE：只要 SSO 返回
 *   `sse_sub`，登录时就自动加入 SSE 组织，不需要再走加入申请。
 * - 没有 `sse_sub` 的 SSO 身份仍按新用户处理：不自动加入任何组织，
 *   必须自己申请、由组织管理员审批。
 */
export function upsertSsoUser(identity: SsoIdentity): User {
  const ssoSub = identity.sub;
  const name = sanitizeUserName(identity.name, '匿名用户');
  const email = identity.email ?? '';
  const avatarUrl = normalizeAvatarUrl(identity.avatarUrl) ?? '';
  const hasSseAccount = Boolean(identity.sseSub);

  let existing = db.prepare('SELECT id FROM users WHERE sso_sub = ?').get(ssoSub) as
    | { id: string }
    | undefined;

  // 兼容改造前的 SSE 用户：只按 SSO 返回的 sse_sub 精确关联
  if (!existing && identity.sseSub) {
    existing = db
      .prepare('SELECT id FROM users WHERE oauth_id = ? OR sse_sub = ?')
      .get(identity.sseSub, identity.sseSub) as { id: string } | undefined;
  }

  invalidateUserNameMap();

  if (existing) {
    db.prepare(
      `UPDATE users
       SET name = ?, email = ?, avatar_url = ?, sso_sub = ?,
           sse_sub = COALESCE(NULLIF(sse_sub, ''), ?),
           oauth_id = COALESCE(NULLIF(oauth_id, ''), ?)
       WHERE id = ?`
    ).run(name, email, avatarUrl, ssoSub, identity.sseSub ?? '', ssoSub, existing.id);
    const user = getUserById(existing.id)!;
    // 只要有 sse_sub，就说明该账号绑定了 SSE 集市账号 → 自动拥有 SSE 成员身份。
    // 没有 sse_sub 的已有用户保持原状，仍走「申请加入组织」流程。
    if (hasSseAccount) ensureUserInOrganization(user.id, DEFAULT_ORG_ID);
    ensurePersonalSpace(user.id, user.name);
    return getUserById(existing.id)!;
  }

  // 新用户：内部 id 可读且稳定；oauth_id 兼容平台管理员表（按 oauth_id 记录）
  let id = safeUserIdForSub(ssoSub);
  const idTaken = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
  if (idTaken) id = `${id}-${nanoid(4)}`;

  const oauthIdTaken = db
    .prepare('SELECT id FROM users WHERE oauth_id = ?')
    .get(ssoSub) as { id: string } | undefined;

  db.prepare(
    `INSERT INTO users
       (id, name, role, oauth_id, sso_sub, sse_sub, email, avatar_url, org_id)
     VALUES (?, ?, '编辑者', ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    name,
    oauthIdTaken ? null : ssoSub,
    ssoSub,
    identity.sseSub ?? null,
    email,
    avatarUrl,
    // 有 sse_sub 的新用户直接归入 SSE；没有的先申请、由组织管理员审批
    null
  );

  const user = getUserById(id)!;
  // sse_sub 是「已绑定 SSE 集市账号」的明确信号：自动加入 SSE 组织。
  if (hasSseAccount) ensureUserInOrganization(user.id, DEFAULT_ORG_ID);
  ensurePersonalSpace(user.id, user.name);
  return getUserById(id)!;
}