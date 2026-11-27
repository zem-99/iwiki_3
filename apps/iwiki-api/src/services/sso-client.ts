import { ssoConfig } from '../config/sso.js';

const REQUEST_TIMEOUT_MS = 10_000;

/**
 * UniSSO 下来的标准身份。iWiki 本地一律以 sub（= sso_sub）为主键；
 * sse_sub 表示绑定的集市账号；internal 表示院内身份。
 */
export type SsoIdentity = {
  sub: string;
  ssoSub: string;
  sseSub?: string;
  internal: boolean;
  username?: string;
  name: string;
  email?: string;
  avatarUrl?: string;
  studentId?: string;
  roles: string[];
};

export type SsoVerifyFailure =
  | { kind: 'invalid_credentials' }
  | { kind: 'rate_limited' }
  | { kind: 'unavailable'; message: string };

/** 平台登录成功后要种到父域的 SSO 会话 Cookie（值来自 UniSSO 响应） */
export type SsoCookie = {
  name: string;
  value: string;
  domain: string;
  maxAge: number;
};

type PasswordVerifyUser = {
  sub?: unknown;
  sso_sub?: unknown;
  sse_sub?: unknown;
  internal?: unknown;
  preferred_username?: unknown;
  name?: unknown;
  email?: unknown;
  picture?: unknown;
  student_id?: unknown;
};

type PasswordVerifyResponse = {
  ok?: unknown;
  user?: PasswordVerifyUser;
  error?: unknown;
  sso_session?: unknown;
  sso_cookie_name?: unknown;
  sso_cookie_domain?: unknown;
  sso_max_age?: unknown;
};

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** 只认明确的 true / "true"：字符串 "false" 不能被当成院内用户 */
function asBool(value: unknown): boolean {
  return value === true || value === 'true';
}

function ssoCookieFromResponse(data: PasswordVerifyResponse): SsoCookie | undefined {
  const value = asString(data.sso_session);
  if (!value) return undefined;
  const maxAge = Number(data.sso_max_age);
  return {
    name: asString(data.sso_cookie_name) ?? ssoConfig.ssoCookieName,
    value,
    domain: asString(data.sso_cookie_domain) ?? ssoConfig.ssoCookieDomain,
    maxAge: Number.isFinite(maxAge) && maxAge > 0 ? maxAge : ssoConfig.ssoCookieMaxAge,
  };
}

export function identityFromPasswordVerify(user: PasswordVerifyUser): SsoIdentity | null {
  const sub = asString(user.sub);
  if (!sub) return null;
  const preferredUsername = asString(user.preferred_username);
  return {
    sub,
    ssoSub: asString(user.sso_sub) ?? sub,
    sseSub: asString(user.sse_sub),
    internal: asBool(user.internal),
    username: preferredUsername,
    name: asString(user.name) ?? preferredUsername ?? `用户 ${sub.slice(0, 8)}`,
    email: asString(user.email),
    avatarUrl: asString(user.picture),
    studentId: asString(user.student_id),
    roles: [],
  };
}

/**
 * 无感登录的验证端：平台自己的邮箱+密码表单，后端用 client 凭据调
 * UniSSO 的 password/verify。用户全程不离开本站，没有 authorize 跳转。
 *
 * 失败分三类：凭据错误（401）、限流（429，不要自动重试）、UniSSO 不可用
 * （网络/5xx，由调用方计入探测失败并提示稍后再试）。
 */
export async function verifySsoPassword(
  email: string,
  password: string
): Promise<{ identity: SsoIdentity; ssoCookie?: SsoCookie } | SsoVerifyFailure> {
  const body = new URLSearchParams({
    email,
    password,
    client_id: ssoConfig.clientId,
    client_secret: ssoConfig.clientSecret,
  });

  let res: Response;
  try {
    res = await fetch(ssoConfig.passwordVerifyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    return {
      kind: 'unavailable',
      message: e instanceof Error ? e.message : 'UniSSO 请求失败',
    };
  }

  if (res.status === 401) return { kind: 'invalid_credentials' };
  if (res.status === 429) return { kind: 'rate_limited' };

  const data = (await res.json().catch(() => ({}))) as PasswordVerifyResponse;
  if (!res.ok) {
    const detail = asString(data.error) ?? `UniSSO password/verify HTTP ${res.status}`;
    return { kind: 'unavailable', message: detail };
  }
  const identity = identityFromPasswordVerify(data.user ?? {});
  if (!data.ok || !identity) {
    return { kind: 'unavailable', message: 'UniSSO password/verify 返回缺少 sub' };
  }
  return { identity, ssoCookie: ssoCookieFromResponse(data) };
}

export type SsoSessionFailure = { kind: 'invalid_sso' } | { kind: 'unavailable'; message: string };

/**
 * 静默登录的验证端：浏览器带上父域 sse_sso Cookie，服务端拿它去
 * session/verify 换身份。Cookie 本身不可信，只当会话指针用。
 */
export async function verifySsoSession(
  session: string
): Promise<{ identity: SsoIdentity } | SsoSessionFailure> {
  const body = new URLSearchParams({
    session,
    client_id: ssoConfig.clientId,
    client_secret: ssoConfig.clientSecret,
  });

  let res: Response;
  try {
    res = await fetch(ssoConfig.sessionVerifyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    return { kind: 'unavailable', message: e instanceof Error ? e.message : 'UniSSO 请求失败' };
  }

  const data = (await res.json().catch(() => ({}))) as PasswordVerifyResponse;
  if (res.status === 401) return { kind: 'invalid_sso' };
  if (!res.ok) {
    return {
      kind: 'unavailable',
      message: asString(data.error) ?? `UniSSO session/verify HTTP ${res.status}`,
    };
  }

  const identity = identityFromPasswordVerify(data.user ?? {});
  if (!data.ok || !identity) {
    return { kind: 'unavailable', message: 'UniSSO session/verify 返回缺少 sub' };
  }
  return { identity };
}

/** 单点登出：吊销父域 SSO 会话（best-effort，失败不影响本地登出） */
export async function revokeSsoSession(session: string): Promise<void> {
  try {
    await fetch(ssoConfig.sessionRevokeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        session,
        client_id: ssoConfig.clientId,
        client_secret: ssoConfig.clientSecret,
      }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    /* 网络失败也照常清本地会话与 Cookie */
  }
}
