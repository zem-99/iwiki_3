/** SSE Market OAuth user_id → 内部 users.id（user-oauth-{id}） */
export function oauthUserId(oauthId: string | number) {
  return `user-oauth-${oauthId}`;
}

export const SEED_OAUTH = {
  /** 种子管理员（OAuth identity=admin 时也会提升为管理员） */
  admin: process.env.SEED_OAUTH_ADMIN ?? '561',
} as const;

export const U = {
  admin: oauthUserId(SEED_OAUTH.admin),
} as const;
