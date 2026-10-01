import { loadEnvFile } from './load-env.js';

loadEnvFile();

function trimTrailingSlash(url: string) {
  return url.replace(/\/$/, '');
}

/** SSE Market 前端授权页根地址，如 https://ssemarket.cn/new */
const webBaseUrl = trimTrailingSlash(process.env.OAUTH_BASE_URL ?? 'https://ssemarket.cn');

/** OAuth API 根地址（无 /new），如 https://ssemarket.cn */
const apiBaseUrl = trimTrailingSlash(
  process.env.OAUTH_API_BASE_URL ?? (webBaseUrl.replace(/\/new$/, '') || 'https://ssemarket.cn')
);

export const oauthConfig = {
  webBaseUrl,
  apiBaseUrl,
  appId: process.env.OAUTH_APP_ID ?? '',
  appSecret: process.env.OAUTH_APP_SECRET ?? '',
  /** 子域入口（如 iwiki.ssemarket.cn）专用密钥，与 oauth2_apps 第二条记录对应 */
  appSecretSubdomain: process.env.OAUTH_APP_SECRET_SUBDOMAIN ?? '',
  redirectUri:
    process.env.OAUTH_REDIRECT_URI ?? 'http://localhost:5173/oauth/callback',
  /** 子域 OAuth 回调，默认 iwiki.ssemarket.cn */
  redirectUriSubdomain:
    process.env.OAUTH_REDIRECT_URI_SUBDOMAIN ??
    'https://iwiki.ssemarket.cn/oauth/callback',
  authorizePath: process.env.OAUTH_AUTHORIZE_PATH ?? '/connect',
  scope: 'read_basic',
};

export function isOAuthConfigured() {
  return Boolean(oauthConfig.appId && oauthConfig.appSecret);
}

/** 按 OAuth 回调地址选择对应的 app_secret（双域名双秘钥） */
export function resolveOAuthAppSecret(redirectUri: string): string {
  const subdomainUri = oauthConfig.redirectUriSubdomain.trim();
  const subdomainSecret = oauthConfig.appSecretSubdomain.trim();
  if (
    subdomainUri &&
    subdomainSecret &&
    redirectUri.trim() === subdomainUri
  ) {
    return subdomainSecret;
  }
  return oauthConfig.appSecret;
}
