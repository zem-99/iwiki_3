import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { ssoConfig } from '../config/sso.js';

type DiscoveryDocument = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  jwks_uri: string;
};

export type SsoEndpoints = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  jwksUri: string;
};

export type SsoTokenResult = {
  access_token: string;
  token_type: string;
  expires_in?: number;
  scope?: string;
  id_token?: string;
  sso_sub?: string;
  sse_sub?: string;
};

export type SsoUserInfo = {
  sub: string;
  sso_sub?: string;
  sse_sub?: string;
  internal?: boolean;
  preferred_username?: string;
  name?: string;
  picture?: string;
  avatar_url?: string;
  email?: string;
  email_verified?: boolean;
  student_id?: string;
  roles?: string[];
  [key: string]: unknown;
};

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

const REQUEST_TIMEOUT_MS = 10_000;
const DISCOVERY_TTL_MS = 60 * 60 * 1000;

let discoveryCache: { expiresAt: number; value: SsoEndpoints } | null = null;
let jwksCache: { uri: string; value: ReturnType<typeof createRemoteJWKSet> } | null = null;

async function fetchJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { Accept: 'application/json', ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown> & {
    error?: string;
    error_description?: string;
    message?: string;
  };
  if (!res.ok) {
    throw new Error(
      body.error_description ??
        body.message ??
        body.error ??
        `UniSSO 请求失败 (${res.status})`
    );
  }
  return body;
}

/**
 * 端点解析：优先使用显式环境变量（自测/内网），否则走 OIDC discovery。
 * 按照 skill 的要求，以 discovery 返回的 issuer 为准；若与配置冲突则拒绝。
 */
export async function getSsoEndpoints(forceRefresh = false): Promise<SsoEndpoints> {
  if (discoveryCache && !forceRefresh && Date.now() < discoveryCache.expiresAt) {
    return discoveryCache.value;
  }

  const explicit: Partial<SsoEndpoints> = {
    authorizationEndpoint: ssoConfig.authorizeUrl || undefined,
    tokenEndpoint: ssoConfig.tokenUrl || undefined,
    userinfoEndpoint: ssoConfig.userinfoUrl || undefined,
    jwksUri: ssoConfig.jwksUri || undefined,
  };

  if (explicit.authorizationEndpoint && explicit.tokenEndpoint && explicit.userinfoEndpoint && explicit.jwksUri) {
    const value: SsoEndpoints = {
      issuer: ssoConfig.issuer,
      authorizationEndpoint: explicit.authorizationEndpoint,
      tokenEndpoint: explicit.tokenEndpoint,
      userinfoEndpoint: explicit.userinfoEndpoint,
      jwksUri: explicit.jwksUri,
    };
    discoveryCache = { expiresAt: Date.now() + DISCOVERY_TTL_MS, value };
    return value;
  }

  const doc = (await fetchJson(ssoConfig.discoveryUrl)) as unknown as DiscoveryDocument;
  if (!doc?.issuer || !doc.authorization_endpoint || !doc.token_endpoint || !doc.userinfo_endpoint || !doc.jwks_uri) {
    throw new Error('UniSSO discovery 文档不完整');
  }
  if (doc.issuer.replace(/\/+$/, '') !== ssoConfig.issuer.replace(/\/+$/, '')) {
    throw new Error(`UniSSO issuer 与配置不一致：${doc.issuer}`);
  }

  const value: SsoEndpoints = {
    issuer: doc.issuer,
    authorizationEndpoint: explicit.authorizationEndpoint ?? doc.authorization_endpoint,
    tokenEndpoint: explicit.tokenEndpoint ?? doc.token_endpoint,
    userinfoEndpoint: explicit.userinfoEndpoint ?? doc.userinfo_endpoint,
    jwksUri: explicit.jwksUri ?? doc.jwks_uri,
  };
  discoveryCache = { expiresAt: Date.now() + DISCOVERY_TTL_MS, value };
  return value;
}

/** 测试隔离：清掉 discovery / JWKS 缓存 */
export function resetSsoCacheForTests() {
  discoveryCache = null;
  jwksCache = null;
}

function getJwks(uri: string) {
  if (!jwksCache || jwksCache.uri !== uri) {
    jwksCache = { uri, value: createRemoteJWKSet(new URL(uri)) };
  }
  return jwksCache.value;
}

/** Authorization Code + PKCE S256 授权地址 */
export async function buildSsoAuthorizeUrl(input: {
  state: string;
  nonce: string;
  codeChallenge: string;
  redirectUri: string;
}): Promise<string> {
  const endpoints = await getSsoEndpoints();
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: ssoConfig.clientId,
    redirect_uri: input.redirectUri,
    scope: ssoConfig.scopes,
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${endpoints.authorizationEndpoint}?${params.toString()}`;
}

/** 服务端用 code + verifier 换 token；client_secret 永远不离开服务端 */
export async function exchangeSsoCode(input: {
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<SsoTokenResult> {
  const endpoints = await getSsoEndpoints();
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: ssoConfig.clientId,
    code_verifier: input.codeVerifier,
  });
  if (ssoConfig.clientSecret) body.set('client_secret', ssoConfig.clientSecret);

  const json = (await fetchJson(endpoints.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })) as unknown as SsoTokenResult;

  if (!json.access_token) throw new Error('UniSSO 未返回 access_token');
  return json;
}

/** 用 access token 读 identity（服务端调用） */
export async function fetchSsoUserInfo(accessToken: string): Promise<SsoUserInfo> {
  const endpoints = await getSsoEndpoints();
  const json = (await fetchJson(endpoints.userinfoEndpoint, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })) as unknown as SsoUserInfo;
  if (!json.sub) throw new Error('UniSSO userinfo 缺少 sub');
  return json;
}

/**
 * 校验 id_token：JWKS 验签 + iss/aud/exp + nonce。
 * 返回的 sub 才是本次授权的权威身份；不接受 email 作为主键。
 */
export async function verifySsoIdToken(
  idToken: string,
  expectedNonce: string
): Promise<JWTPayload> {
  const endpoints = await getSsoEndpoints();
  const { payload } = await jwtVerify(idToken, getJwks(endpoints.jwksUri), {
    issuer: endpoints.issuer,
    audience: ssoConfig.clientId,
    algorithms: ['RS256'],
  });
  // nonce 必须存在且匹配：缺省值不能被当成“跳过校验”
  if (!expectedNonce || payload.nonce !== expectedNonce) {
    throw new Error('UniSSO id_token nonce 不匹配');
  }
  if (!payload.sub) throw new Error('UniSSO id_token 缺少 sub');
  return payload;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => asString(item)).filter((item): item is string => Boolean(item));
}

/**
 * 合并 id_token 与 userinfo 的 claims。userinfo 优先（skill 建议以 userinfo 为准），
 * 但 sub 必须两边一致；sse_sub / sso_sub 在 token 顶层也可能出现，一并纳入。
 */
export function resolveSsoIdentity(input: {
  claims: JWTPayload;
  userinfo: SsoUserInfo;
  token?: SsoTokenResult;
}): SsoIdentity {
  const { claims, userinfo, token } = input;
  if (String(claims.sub) !== String(userinfo.sub)) {
    throw new Error('UniSSO id_token 与 userinfo 的 sub 不一致');
  }
  const sub = String(userinfo.sub);
  const preferredUsername =
    asString(userinfo.preferred_username) ?? asString(claims.preferred_username);
  const name =
    asString(userinfo.name) ??
    asString(claims.name) ??
    preferredUsername ??
    `用户 ${sub.slice(0, 8)}`;

  return {
    sub,
    ssoSub: asString(userinfo.sso_sub) ?? asString(token?.sso_sub) ?? asString(claims.sso_sub) ?? sub,
    sseSub: asString(userinfo.sse_sub) ?? asString(token?.sse_sub) ?? asString(claims.sse_sub),
    // 只认明确的 true / "true"：字符串 "false" 不能被当成院内用户
    internal:
      (userinfo.internal ?? claims.internal) === true ||
      (userinfo.internal ?? claims.internal) === 'true',
    username: preferredUsername,
    name,
    email: asString(userinfo.email) ?? asString(claims.email),
    avatarUrl:
      asString(userinfo.picture) ??
      asString(userinfo.avatar_url) ??
      asString(claims.picture),
    studentId: asString(userinfo.student_id) ?? asString(claims.student_id),
    roles: asStringArray(userinfo.roles).length
      ? asStringArray(userinfo.roles)
      : asStringArray(claims.roles),
  };
}

/** 一次性完成 code → token → 校验 → userinfo → identity，供单步回调使用 */
export async function completeSsoLogin(input: {
  code: string;
  redirectUri: string;
  codeVerifier: string;
  nonce: string;
}): Promise<{ identity: SsoIdentity; token: SsoTokenResult }> {
  const token = await exchangeSsoCode(input);
  if (!token.id_token) throw new Error('UniSSO 未返回 id_token');
  const claims = await verifySsoIdToken(token.id_token, input.nonce);
  const userinfo = await fetchSsoUserInfo(token.access_token);
  return { identity: resolveSsoIdentity({ claims, userinfo, token }), token };
}