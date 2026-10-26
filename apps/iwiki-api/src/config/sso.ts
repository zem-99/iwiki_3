import { loadEnvFile } from './load-env.js';

loadEnvFile();

function trimTrailingSlash(url: string) {
  return url.replace(/\/+$/, '');
}

/** UniSSO 授权服务（默认线上地址；自测/内网可用环境变量覆盖） */
const issuer = trimTrailingSlash(process.env.UNISSO_ISSUER ?? 'https://sso.ssemarket.cn');

/**
 * UniSSO OAuth2/OIDC 客户端配置。
 *
 * 只把 client_secret 放服务端环境变量，绝不进前端产物。redirect_uri 必须与
 * UniSSO 应用管理里登记的地址**完全一致**（不带 query/hash）。
 */
export const ssoConfig = {
  issuer,
  clientId: (process.env.UNISSO_CLIENT_ID ?? '').trim(),
  clientSecret: (process.env.UNISSO_CLIENT_SECRET ?? '').trim(),
  redirectUri:
    (process.env.UNISSO_REDIRECT_URI ?? 'http://localhost:5173/oauth/callback').trim(),
  /** 额外允许的回调地址（测试站 / 子域 / 旧入口），逗号分隔 */
  extraRedirectUris:
    process.env.UNISSO_REDIRECT_URIS?.split(',')
      .map((s) => s.trim())
      .filter(Boolean) ?? [],
  /** 默认申请的最小信息集：身份 + 用户名 + 姓名 + 头像 + 邮箱 */
  scopes:
    (process.env.UNISSO_SCOPES ?? 'openid profile:username profile:name profile:avatar email').trim(),
  /** 可选显式端点覆盖；留空则走 OIDC discovery */
  authorizeUrl: (process.env.UNISSO_AUTHORIZE_URL ?? '').trim(),
  tokenUrl: (process.env.UNISSO_TOKEN_URL ?? '').trim(),
  userinfoUrl: (process.env.UNISSO_USERINFO_URL ?? '').trim(),
  jwksUri: (process.env.UNISSO_JWKS_URL ?? '').trim(),
  discoveryUrl: (process.env.UNISSO_DISCOVERY_URL ?? `${issuer}/.well-known/openid-configuration`).trim(),
  /** 授权页展示名（未配置应用名时用于登录页文案） */
  displayName: (process.env.UNISSO_DISPLAY_NAME ?? 'UniSSO').trim() || 'UniSSO',
} as const;

export function isSsoConfigured() {
  return Boolean(ssoConfig.clientId);
}

/** 允许的回调地址：主地址 + 额外地址（去重） */
export function getAllowedSsoRedirectUris(): string[] {
  return [...new Set([ssoConfig.redirectUri, ...ssoConfig.extraRedirectUris].filter(Boolean))];
}

/** 按请求 Origin / Referer 选择匹配的回调地址；匹配不到回落到主地址 */
export function resolveSsoRedirectUri(req: { get(name: string): string | undefined }): string {
  const allowed = getAllowedSsoRedirectUris();
  const matchOrigin = (value: string | undefined) => {
    const origin = value?.replace(/\/$/, '');
    if (!origin) return undefined;
    return allowed.find((uri) => uri.startsWith(`${origin}/`));
  };

  const byOrigin = matchOrigin(req.get('origin'));
  if (byOrigin) return byOrigin;

  const referer = req.get('referer');
  if (referer) {
    try {
      const url = new URL(referer);
      const byReferer = matchOrigin(`${url.protocol}//${url.host}`);
      if (byReferer) return byReferer;
    } catch {
      /* ignore malformed referer */
    }
  }

  return ssoConfig.redirectUri;
}