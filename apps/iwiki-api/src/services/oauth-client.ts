import { oauthConfig } from '../config/oauth.js';

type ApiEnvelope<T> = {
  code?: number;
  data?: T;
  msg?: string;
  message?: string;
};

function unwrap<T>(json: ApiEnvelope<T> | T): T {
  if (json && typeof json === 'object' && 'data' in (json as ApiEnvelope<T>)) {
    return (json as ApiEnvelope<T>).data as T;
  }
  return json as T;
}

export interface OAuthTokenResult {
  access_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
}

export interface OAuthUserInfo {
  user_id: number | string;
  name: string;
  email?: string;
  avatar_url?: string;
  intro?: string;
  identity?: string;
}

export async function exchangeCodeForToken(
  code: string,
  appSecret?: string
): Promise<OAuthTokenResult> {
  const body = new URLSearchParams({
    code,
    appid: oauthConfig.appId,
    app_secret: appSecret ?? oauthConfig.appSecret,
  });
  body.set('app_id', oauthConfig.appId);

  const res = await fetch(`${oauthConfig.apiBaseUrl}/api/auth/connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const json = (await res.json().catch(() => ({}))) as ApiEnvelope<OAuthTokenResult> & {
    error?: string;
    msg?: string;
  };

  if (!res.ok) {
    throw new Error(json.msg ?? json.message ?? json.error ?? `Token 交换失败 (${res.status})`);
  }

  const data = unwrap(json);
  if (!data?.access_token) {
    throw new Error('未获取到 access_token');
  }
  return data;
}

export async function fetchOAuthUserInfo(accessToken: string): Promise<OAuthUserInfo> {
  const res = await fetch(`${oauthConfig.apiBaseUrl}/api/auth/connect/userinfo`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  });

  const json = (await res.json().catch(() => ({}))) as ApiEnvelope<OAuthUserInfo> & {
    error?: string;
    msg?: string;
  };

  if (!res.ok) {
    throw new Error(json.msg ?? json.message ?? json.error ?? `用户信息获取失败 (${res.status})`);
  }

  const data = unwrap(json);
  if (!data?.user_id || !data?.name) {
    throw new Error('用户信息不完整');
  }
  const raw = data as OAuthUserInfo & { avatarUrl?: string; AvatarURL?: string };
  const avatarRaw = raw.avatar_url ?? raw.avatarUrl ?? raw.AvatarURL ?? '';
  return {
    ...raw,
    avatar_url: avatarRaw,
  };
}

export async function checkOAuthApp() {
  const res = await fetch(`${oauthConfig.apiBaseUrl}/api/auth/connect/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appid: oauthConfig.appId }),
  });
  const json = (await res.json().catch(() => ({}))) as ApiEnvelope<{
    app_id: string;
    app_name: string;
    app_icon?: string;
    description?: string;
  }>;
  if (!res.ok) {
    throw new Error((json as { msg?: string }).msg ?? 'OAuth 应用校验失败');
  }
  return unwrap(json);
}
