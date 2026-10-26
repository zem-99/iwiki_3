import { Router, type Request } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { requirePlatformAdmin } from '../middleware/platform-admin.js';
import { db } from '../db/init.js';
import { isSsoConfigured, resolveSsoRedirectUri, ssoConfig } from '../config/sso.js';
import { getUserById } from '../services/permission.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { buildSsoAuthorizeUrl, completeSsoLogin, type SsoIdentity } from '../services/sso-client.js';
import { consumeSsoAuthRequest, createSsoAuthRequest } from '../services/sso-state.js';
import { upsertSsoUser } from '../services/oauth-user.js';
import {
  createPendingOrgLogin,
  consumePendingOrgLogin,
  getOrganization,
  getUserMembership,
  listUserOrganizations,
  peekPendingOrgLogin,
} from '../services/organization.js';
import {
  createSession,
  listSessions,
  revokeAllSessions,
  revokeSession,
  revokeSessionById,
  setSessionOrganization,
} from '../services/session.js';
import { isApiToken } from '../services/api-token.js';
import { proxyUserAvatar } from '../services/user-avatar.js';
import { createCallbackSession, consumeCallbackSession } from '../services/oauth-callback-session.js';

const router = Router();

/**
 * 登录成功后签发会话凭证。
 *
 * 返回的是随机不透明 token（不是 user id！）：user id 可枚举，当凭证用等于没有鉴权。
 * 会话同时绑定「进入的组织」，切换组织只影响当前设备。
 */
function issueSession(req: Request, userId: string, orgId?: string): string {
  return createSession(userId, {
    userAgent: String(req.headers['user-agent'] ?? ''),
    ip: req.ip ?? '',
    orgId,
  });
}

function mapUser(user: NonNullable<ReturnType<typeof getUserById>>, orgId?: string) {
  const organizations = listUserOrganizations(user.id);
  const active =
    organizations.find((org) => org.id === orgId) ??
    organizations.find((org) => org.id === user.organizationId) ??
    organizations[0] ??
    null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarUrl,
    oauthId: user.oauthId,
    ssoSub: user.ssoSub,
    isPlatformAdmin: isPlatformAdmin(user.id),
    onboardingCompleted: user.onboardingCompleted,
    onboardingStep: user.onboardingStep,
    organizationId: active?.id,
    organization: active,
    organizations,
  };
}

function mapOnboardingSettings(user: NonNullable<ReturnType<typeof getUserById>>) {
  return {
    onboardingCompleted: user.onboardingCompleted,
    onboardingStep: user.onboardingStep,
  };
}

function publicProfile(identity: SsoIdentity, scope?: string) {
  return {
    userId: identity.sub,
    ssoSub: identity.ssoSub,
    sseSub: identity.sseSub,
    name: identity.name,
    email: identity.email,
    avatarUrl: identity.avatarUrl,
    username: identity.username,
    studentId: identity.studentId,
    identityKind: identity.internal ? 'internal' : 'external',
    roles: identity.roles,
    scope,
  };
}

type LoginResult = {
  token?: string;
  user?: ReturnType<typeof mapUser>;
  requiresOrgSelection?: boolean;
  /** 新用户尚未加入任何组织：会话可用，但只能去「申请加入组织」页面 */
  requiresOrganizationJoin?: boolean;
  pendingToken?: string;
  organizations?: ReturnType<typeof listUserOrganizations>;
};

/**
 * 登录收尾：
 * - 没有组织 → 签发一个未绑定组织的会话，前端引导去申请加入（内容接口会 403）；
 * - 只有一个组织 → 直接签发会话进入；
 * - 多个组织 → 不签发会话，返回短期 pendingToken 与组织列表，由前端选择后再换取 token。
 *
 * 这样“登录时选择组织”是服务端强制的，前端无法绕过。
 */
function finishLogin(req: Request, userId: string): LoginResult {
  const user = getUserById(userId);
  if (!user) throw new Error('用户不存在');

  const organizations = listUserOrganizations(user.id);
  if (organizations.length > 1) {
    return {
      requiresOrgSelection: true,
      pendingToken: createPendingOrgLogin(user.id),
      organizations,
    };
  }

  if (organizations.length === 0) {
    const token = issueSession(req, user.id);
    return {
      token,
      user: mapUser(user),
      organizations: [],
      requiresOrganizationJoin: true,
    };
  }

  const orgId = organizations[0].id;
  const token = issueSession(req, user.id, orgId);
  return { token, user: mapUser(user, orgId), organizations };
}

router.get('/oauth/config', (_req, res) => {
  if (!isSsoConfigured()) {
    res.status(503).json({
      error: 'UniSSO 未配置，请设置 UNISSO_CLIENT_ID / UNISSO_CLIENT_SECRET',
    });
    return;
  }
  res.json({
    appName: ssoConfig.displayName,
    description: 'UniSSO 统一身份登录',
    provider: ssoConfig.issuer,
    configured: true,
  });
});

router.get('/oauth/login-url', async (req, res) => {
  if (!isSsoConfigured()) {
    res.status(503).json({ error: 'UniSSO 未配置' });
    return;
  }
  const redirectUri = resolveSsoRedirectUri(req);
  const request = createSsoAuthRequest(redirectUri);
  try {
    const authorizeUrl = await buildSsoAuthorizeUrl({
      state: request.state,
      nonce: request.nonce,
      codeChallenge: request.codeChallenge,
      redirectUri,
    });
    res.json({ authorizeUrl, state: request.state, redirectUri });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : '无法连接 UniSSO' });
  }
});

/**
 * 第一步：code → token（服务端换 token + PKCE 校验 + 校验 id_token + 读 userinfo）。
 * 返回短期 sessionId，前端再调 /oauth/userinfo 完成落库与组织选择。
 */
router.post('/oauth/token', async (req, res) => {
  const { code, state } = req.body as { code?: string; state?: string };
  if (!code || !state) {
    res.status(400).json({ error: '缺少 code 或 state' });
    return;
  }
  const authRequest = consumeSsoAuthRequest(state);
  if (!authRequest) {
    res.status(400).json({ error: 'state 无效或已过期，请重新登录' });
    return;
  }
  if (!isSsoConfigured()) {
    res.status(503).json({ error: 'UniSSO 未配置' });
    return;
  }

  try {
    const { identity, token } = await completeSsoLogin({
      code,
      redirectUri: authRequest.redirectUri,
      codeVerifier: authRequest.codeVerifier,
      nonce: authRequest.nonce,
    });
    const sessionId = createCallbackSession(identity, {
      tokenType: token.token_type,
      expiresIn: token.expires_in,
      scope: token.scope,
    });
    res.json({
      sessionId,
      tokenType: token.token_type,
      expiresIn: token.expires_in,
      scope: token.scope,
    });
  } catch (e) {
    res.status(401).json({ error: e instanceof Error ? e.message : '换取 access_token 失败' });
  }
});

/**
 * 第二步：把身份落到本地用户，并决定直接进站还是先选择组织。
 * 这里不返回 UniSSO 的 access token，只发我们自己的会话凭证。
 */
router.post('/oauth/userinfo', (req, res) => {
  const { sessionId } = req.body as { sessionId?: string };
  if (!sessionId) {
    res.status(400).json({ error: '缺少 sessionId' });
    return;
  }
  const callback = consumeCallbackSession(sessionId);
  if (!callback) {
    res.status(400).json({ error: '授权会话已过期，请重新登录' });
    return;
  }

  try {
    const user = upsertSsoUser(callback.identity);
    const result = finishLogin(req, user.id);
    res.json({
      ...result,
      profile: publicProfile(callback.identity, callback.tokenMeta.scope),
    });
  } catch (e) {
    res.status(401).json({ error: e instanceof Error ? e.message : '获取用户信息失败' });
  }
});

/** 单步回调（兼容旧前端/脚本）：code + state 一次完成全部流程 */
router.post('/oauth/callback', async (req, res) => {
  const { code, state } = req.body as { code?: string; state?: string };
  if (!code || !state) {
    res.status(400).json({ error: '缺少 code 或 state' });
    return;
  }
  const authRequest = consumeSsoAuthRequest(state);
  if (!authRequest) {
    res.status(400).json({ error: 'state 无效或已过期，请重新登录' });
    return;
  }
  if (!isSsoConfigured()) {
    res.status(503).json({ error: 'UniSSO 未配置' });
    return;
  }

  try {
    const { identity, token } = await completeSsoLogin({
      code,
      redirectUri: authRequest.redirectUri,
      codeVerifier: authRequest.codeVerifier,
      nonce: authRequest.nonce,
    });
    const user = upsertSsoUser(identity);
    // 交给审计中间件：登录接口本身没有 req.user，这里补上「谁登录了」
    res.locals.auditUser = { id: user.id, name: user.name };
    res.json({
      ...finishLogin(req, user.id),
      profile: publicProfile(identity, token.scope),
    });
  } catch (e) {
    res.status(401).json({ error: e instanceof Error ? e.message : 'UniSSO 登录失败' });
  }
});

/** 多组织登录：用户选择组织后换取正式会话 */
router.post('/org/select', (req, res) => {
  const { pendingToken, organizationId } = req.body as {
    pendingToken?: string;
    organizationId?: string;
  };
  if (!pendingToken || !organizationId) {
    res.status(400).json({ error: '缺少 pendingToken 或 organizationId' });
    return;
  }
  const pending = peekPendingOrgLogin(pendingToken);
  if (!pending) {
    res.status(400).json({ error: '组织选择已过期，请重新登录' });
    return;
  }
  if (!pending.orgIds.includes(organizationId)) {
    res.status(403).json({ error: '你不是该组织成员' });
    return;
  }
  const userId = consumePendingOrgLogin(pendingToken);
  if (!userId) {
    res.status(400).json({ error: '组织选择已过期，请重新登录' });
    return;
  }
  const user = getUserById(userId);
  if (!user) {
    res.status(401).json({ error: '用户不存在' });
    return;
  }
  const token = issueSession(req, user.id, organizationId);
  res.json({
    token,
    user: mapUser(user, organizationId),
    organization: getOrganization(organizationId),
    organizations: listUserOrganizations(user.id),
  });
});

/** 当前用户可进入的组织列表 */
router.get('/orgs', authMiddleware, (req, res) => {
  res.json({
    organizations: listUserOrganizations(req.user!.id),
    activeOrganizationId: req.organizationId,
  });
});

/** 切换当前会话进入的组织（只影响当前设备） */
router.post('/org/switch', authMiddleware, (req, res) => {
  const { organizationId } = req.body as { organizationId?: string };
  if (!organizationId) {
    res.status(400).json({ error: '缺少 organizationId' });
    return;
  }
  if (req.authKind !== 'session' || !req.sessionId) {
    res.status(400).json({ error: '只有浏览器登录态可以切换组织' });
    return;
  }
  if (!getUserMembership(req.user!.id, organizationId)) {
    res.status(403).json({ error: '你不是该组织成员' });
    return;
  }
  if (!setSessionOrganization(req.sessionId, organizationId)) {
    res.status(400).json({ error: '会话已失效，请重新登录' });
    return;
  }
  req.organizationId = organizationId;
  res.json({
    ok: true,
    user: mapUser(req.user!, organizationId),
    organization: getOrganization(organizationId),
    organizations: listUserOrganizations(req.user!.id),
  });
});

router.get('/users', authMiddleware, requirePlatformAdmin, (req, res) => {
  const orgId = typeof req.query.orgId === 'string' ? req.query.orgId.trim() : '';
  const users = orgId
    ? db
        .prepare(
          `SELECT u.id, u.name, u.role, u.oauth_id AS oauthId, u.sso_sub AS ssoSub
           FROM users u JOIN org_members m ON m.user_id = u.id
           WHERE m.org_id = ? ORDER BY u.name COLLATE NOCASE`
        )
        .all(orgId)
    : db
        .prepare('SELECT id, name, role, oauth_id AS oauthId, sso_sub AS ssoSub FROM users')
        .all();
  res.json({ users });
});

/**
 * 轻量用户搜索（所有登录用户可用），仅返回 id/name/avatar。
 *
 * 组织隔离：只搜索当前组织成员，避免 A 组织看到 B 组织的用户目录。
 * - `q`：按 name 或 id 子串匹配（大小写不敏感），空则返回全部。
 * - `scope=teams`：只返回与当前用户同属至少一个团队的用户（评论 @提及 默认使用）；
 *   `scope=all`（默认）：本组织用户，同团队者排在前面。
 */
router.get('/users/search', authMiddleware, (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase();
  const scope = String(req.query.scope ?? 'all');
  const myId = req.user!.id;
  const orgId = req.organizationId ?? '';
  const limit = 50;
  const orgFilter = orgId
    ? 'AND u.id IN (SELECT user_id FROM org_members WHERE org_id = ?)'
    : '';
  const orgFilterParam = orgId ? [orgId] : [];

  let rows: { id: string; name: string; avatar_url: string | null }[];
  if (scope === 'teams') {
    rows = db
      .prepare(
        `SELECT DISTINCT u.id, u.name, u.avatar_url
         FROM team_members tm JOIN users u ON u.id = tm.user_id
         WHERE tm.team_id IN (SELECT team_id FROM team_members WHERE user_id = ?)
           AND tm.team_id IN (
             SELECT id FROM teams WHERE org_id IS NULL OR org_id = ? OR org_id = ''
           )
           ${orgFilter}
         ORDER BY u.name COLLATE NOCASE ASC`
      )
      .all(myId, orgId, ...orgFilterParam) as { id: string; name: string; avatar_url: string | null }[];
  } else {
    rows = db
      .prepare(
        `SELECT u.id, u.name, u.avatar_url,
                EXISTS(
                  SELECT 1 FROM team_members tm
                  WHERE tm.user_id = u.id
                    AND tm.team_id IN (SELECT team_id FROM team_members WHERE user_id = ?)
                ) AS shared
         FROM users u
         WHERE 1 = 1 ${orgFilter}
         ORDER BY shared DESC, u.name COLLATE NOCASE ASC`
      )
      .all(myId, ...orgFilterParam) as { id: string; name: string; avatar_url: string | null; shared: number }[];
  }

  const users = rows
    .filter((u) => !q || u.name.toLowerCase().includes(q) || u.id.toLowerCase().includes(q))
    .slice(0, limit)
    .map((u) => ({ id: u.id, name: u.name, avatarUrl: u.avatar_url?.trim() || undefined }));
  res.json({ users });
});

router.get('/me/settings', authMiddleware, (req, res) => {
  res.json({ settings: mapOnboardingSettings(req.user!) });
});

router.put('/me/settings', authMiddleware, (req, res) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    onboardingCompleted?: unknown;
    onboardingStep?: unknown;
  };
  const hasCompleted = Object.prototype.hasOwnProperty.call(body, 'onboardingCompleted');
  const hasStep = Object.prototype.hasOwnProperty.call(body, 'onboardingStep');
  if (!hasCompleted && !hasStep) {
    res.status(400).json({ error: '至少提供一个设置字段' });
    return;
  }
  if (hasCompleted && typeof body.onboardingCompleted !== 'boolean') {
    res.status(400).json({ error: 'onboardingCompleted 必须是布尔值' });
    return;
  }
  if (
    hasStep &&
    (typeof body.onboardingStep !== 'number' ||
      !Number.isInteger(body.onboardingStep) ||
      body.onboardingStep < 0 ||
      body.onboardingStep > 6)
  ) {
    res.status(400).json({ error: 'onboardingStep 必须是 0 到 6 的整数' });
    return;
  }

  const updates: string[] = [];
  const values: (number | string)[] = [];
  if (hasCompleted) {
    updates.push('onboarding_completed = ?');
    values.push(body.onboardingCompleted ? 1 : 0);
  }
  if (hasStep) {
    updates.push('onboarding_step = ?');
    values.push(body.onboardingStep as number);
  }
  values.push(req.user!.id);
  db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  const user = getUserById(req.user!.id);
  res.json({ settings: mapOnboardingSettings(user!) });
});

/** 当前凭证对应的用户（会话 token 与 iwk_ API Token 都可用） */
router.get('/me', authMiddleware, (req, res) => {
  res.json({
    user: mapUser(req.user!, req.organizationId),
    organization: organizationsForRequest(req),
  });
});

function organizationsForRequest(req: Request) {
  return {
    activeOrganizationId: req.organizationId,
    organizations: listUserOrganizations(req.user!.id),
  };
}

/** 退出登录：吊销当前会话。前端即使没带凭证也返回 ok（幂等，不暴露 token 是否存在）。 */
router.post('/logout', (req, res) => {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const bearer = header.slice(7).trim();
    if (!isApiToken(bearer)) revokeSession(bearer);
  }
  res.json({ ok: true });
});

/** 本人其它登录会话（设备）列表；不含 token 本身 */
router.get('/sessions', authMiddleware, (req, res) => {
  res.json({ sessions: listSessions(req.user!.id) });
});

/** 吊销本人某个会话（下线某台设备） */
router.delete('/sessions/:sessionId', authMiddleware, (req, res) => {
  const ok = revokeSessionById(req.user!.id, req.params.sessionId);
  if (!ok) {
    res.status(404).json({ error: '会话不存在或已下线' });
    return;
  }
  res.json({ ok: true });
});

/** 全端下线：吊销本人所有会话（怀疑凭证泄露时用） */
router.post('/logout-all', authMiddleware, (req, res) => {
  res.json({ ok: true, revoked: revokeAllSessions(req.user!.id) });
});

router.get('/avatar/:userId', async (req, res) => {
  const userId = req.params.userId.trim();
  if (!userId) {
    res.status(400).end();
    return;
  }

  const upstream = await proxyUserAvatar(userId);
  if (!upstream) {
    res.status(404).end();
    return;
  }

  const contentType = upstream.headers.get('content-type');
  if (contentType) res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'public, max-age=600');
  res.send(Buffer.from(await upstream.arrayBuffer()));
});

export default router;