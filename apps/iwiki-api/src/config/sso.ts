import { loadEnvFile } from './load-env.js';

loadEnvFile();

function trimTrailingSlash(url: string) {
  return url.replace(/\/+$/, '');
}

/** UniSSO 授权服务（默认线上地址；自测/内网可用环境变量覆盖） */
const issuer = trimTrailingSlash(process.env.UNISSO_ISSUER ?? 'https://sso.ssemarket.cn');

/**
 * UniSSO 客户端配置。
 *
 * 登录走无感模式：后端用 client 凭据调 password/verify，用户全程不离开
 * 本站页面（没有 authorize 跳转，redirect_uri/scopes 相关配置已随跳转
 * 方案一起删除）。client_secret 只放服务端环境变量。
 */
export const ssoConfig = {
  issuer,
  clientId: (process.env.UNISSO_CLIENT_ID ?? '').trim(),
  clientSecret: (process.env.UNISSO_CLIENT_SECRET ?? '').trim(),
  /** 健康探测用 discovery 文档 */
  discoveryUrl: (process.env.UNISSO_DISCOVERY_URL ?? `${issuer}/.well-known/openid-configuration`).trim(),
  /** M2M 密码校验端点（无感登录主路径） */
  passwordVerifyUrl: (
    process.env.UNISSO_PASSWORD_VERIFY_URL ?? `${issuer}/api/oauth/password/verify`
  ).trim(),
  /** 共享 SSO 会话校验（静默登录） */
  sessionVerifyUrl: (
    process.env.UNISSO_SESSION_VERIFY_URL ?? `${issuer}/api/oauth/session/verify`
  ).trim(),
  /** 共享 SSO 会话吊销（单点登出） */
  sessionRevokeUrl: (
    process.env.UNISSO_SESSION_REVOKE_URL ?? `${issuer}/api/oauth/session/revoke`
  ).trim(),
  /** 共享父域 Cookie 的默认属性（登录响应带 meta 时以响应为准） */
  ssoCookieName: (process.env.UNISSO_SSO_COOKIE_NAME ?? 'unisso_sid').trim() || 'unisso_sid',
  ssoCookieDomain: (process.env.UNISSO_SSO_COOKIE_DOMAIN ?? '.ssemarket.cn').trim() || '.ssemarket.cn',
  ssoCookieMaxAge: Number(process.env.UNISSO_SSO_MAX_AGE ?? 604800) || 604800,
  /** 授权页展示名（未配置应用名时用于登录页文案） */
  displayName: (process.env.UNISSO_DISPLAY_NAME ?? 'UniSSO').trim() || 'UniSSO',
} as const;

/**
 * 共享 Cookie 改名过渡（sse_sso→unisso_sid）的兼容序列：
 * 读时按序取第一个非空值（新名优先），清除时两个名都清。
 */
export const ssoCookieCompatNames: readonly string[] = Array.from(
  new Set([ssoConfig.ssoCookieName, 'unisso_sid', 'sse_sso'])
);

export function isSsoConfigured() {
  return Boolean(ssoConfig.clientId);
}
