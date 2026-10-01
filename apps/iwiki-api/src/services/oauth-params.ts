import { oauthConfig } from '../config/oauth.js';

/** 授权页 query：同时带 appid（SSE Market 新约定）与 app_id（AuthorizeOAuth2App Bind 字段） */
export function buildOAuthAuthorizeParams(state: string, redirectUri?: string) {
  const params = new URLSearchParams({
    appid: oauthConfig.appId,
    redirect_uri: redirectUri ?? oauthConfig.redirectUri,
    response_type: 'code',
    scope: oauthConfig.scope,
    state,
  });
  params.set('app_id', oauthConfig.appId);
  return params;
}

export function buildOAuthAuthorizeUrl(state: string, redirectUri?: string) {
  const params = buildOAuthAuthorizeParams(state, redirectUri);
  return `${oauthConfig.webBaseUrl}${oauthConfig.authorizePath}?${params}`;
}

/** 允许的 OAuth 回调地址（主 + 子域 + 额外） */
export function getAllowedOAuthRedirectUris(): string[] {
  const primary = oauthConfig.redirectUri.trim();
  const subdomain = oauthConfig.redirectUriSubdomain.trim();
  const extra =
    process.env.OAUTH_REDIRECT_URIS?.split(',')
      .map((s) => s.trim())
      .filter(Boolean) ?? [];
  return [...new Set([primary, subdomain, ...extra].filter(Boolean))];
}

/** 按请求 Origin / Referer 选择匹配的回调地址 */
export function resolveOAuthRedirectUri(req: {
  get(name: string): string | undefined;
}): string {
  const allowed = getAllowedOAuthRedirectUris();
  const origin = req.get('origin')?.replace(/\/$/, '');
  if (origin) {
    const match = allowed.find((uri) => uri.startsWith(`${origin}/`));
    if (match) return match;
  }

  const referer = req.get('referer');
  if (referer) {
    try {
      const u = new URL(referer);
      const refOrigin = `${u.protocol}//${u.host}`;
      const match = allowed.find((uri) => uri.startsWith(`${refOrigin}/`));
      if (match) return match;
    } catch {
      /* ignore */
    }
  }

  return oauthConfig.redirectUri;
}
