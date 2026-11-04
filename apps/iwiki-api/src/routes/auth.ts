import { Router, type Request } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { requirePlatformAdmin } from '../middleware/platform-admin.js';
import { db } from '../db/init.js';
import { getUserById } from '../services/permission.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { verifySsoPassword, verifySsoSession, revokeSsoSession, type SsoIdentity, type SsoCookie } from '../services/sso-client.js';
import { ssoConfig, ssoCookieCompatNames } from '../config/sso.js';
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
import { getSsoAvailability } from '../services/sso-health.js';
import {
  hasLocalPassword,
  normalizeLocalEmail,
  setLocalPassword,
  validateLocalPassword,
  verifyLocalLogin,
} from '../services/local-auth.js';

const router = Router();

function readCookie(req: Request, name: string): string {
  const header = req.headers.cookie;
  if (!header) return '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    if (part.slice(0, i).trim() !== name) continue;
    const raw = part.slice(i + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return '';
}

function ssoCookieHeader(cookie: SsoCookie): string {
  return `${cookie.name}=${cookie.value}; Domain=${cookie.domain}; Path=/; Max-Age=${cookie.maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

function clearSsoCookieHeader(name: string, domain: string): string {
  return `${name}=; Domain=${domain}; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

function setSsoCookie(res: import('express').Response, cookie: SsoCookie): void {
  res.append('Set-Cookie', ssoCookieHeader(cookie));
}

/** 改名过渡双读：unisso_sid 优先，sse_sso 兜底 */
function readSsoSession(req: Request): string {
  for (const name of ssoCookieCompatNames) {
    const value = readCookie(req, name);
    if (value) return value;
  }
  return '';
}

/** 清父域 Cookie：值不可信/登出/会话失效时用（改名过渡：新旧名都清） */
function clearSsoCookie(res: import('express').Response): void {
  for (const name of ssoCookieCompatNames) {
    res.append('Set-Cookie', clearSsoCookieHeader(name, ssoConfig.ssoCookieDomain));
  }
}

/** 静默登录限流：同一 IP 每分钟最多 10 次 */
const SSO_TRY_WINDOW_MS = 60 * 1000;
const SSO_TRY_MAX = 10;
const ssoTryHits = new Map<string, { count: number; resetAt: number }>();

function allowSsoTry(ip: string): boolean {
  const now = Date.now();
  const entry = ssoTryHits.get(ip);
  if (!entry || now >= entry.resetAt) {
    ssoTryHits.set(ip, { count: 1, resetAt: now + SSO_TRY_WINDOW_MS });
    if (ssoTryHits.size > 10_000) {
      for (const [k, v] of ssoTryHits) if (now >= v.resetAt) ssoTryHits.delete(k);
    }
    return true;
  }
  entry.count += 1;
  return entry.count <= SSO_TRY_MAX;
}


/** 登录失败限流：同一 IP + 邮箱 10 分钟内最多 5 次失败 */
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const loginFailures = new Map<string, { count: number; resetAt: number }>();

function loginKey(req: Request, email: string): string {
  return `${req.ip ?? ''}|${email}`;
}

function isLoginBlocked(key: string): boolean {
  const entry = loginFailures.get(key);
  if (!entry) return false;
  if (Date.now() >= entry.resetAt) {
    loginFailures.delete(key);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILURES;
}

function recordLoginFailure(key: string): void {
  const now = Date.now();
  const entry = loginFailures.get(key);
  if (!entry || now >= entry.resetAt) {
    loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
  if (loginFailures.size > 10_000) {
    for (const [k, v] of loginFailures) if (now >= v.resetAt) loginFailures.delete(k);
  }
}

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

function publicProfile(identity: SsoIdentity) {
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

/**
 * 统一登录入口：平台自己的邮箱+密码表单（无感，不跳转 UniSSO）。
 *
 * 主路径：后端用 client 凭据调 UniSSO password/verify，按 sub upsert 本地
 * 用户（internal / sse_sub 自动入组织，见 upsertSsoUser）。
 * 兜底：UniSSO 连续探测失败时改用本地 local_credentials（bcrypt）校验，
 * 恢复后自动回主路径。
 */
router.post('/login', async (req, res) => {
  const emailRaw = (req.body as { email?: unknown })?.email;
  const password = (req.body as { password?: unknown })?.password;
  const email = typeof emailRaw === 'string' ? normalizeLocalEmail(emailRaw) : '';
  if (!email || typeof password !== 'string' || !password) {
    res.status(400).json({ error: '缺少邮箱或密码' });
    return;
  }

  const key = loginKey(req, email);
  if (isLoginBlocked(key)) {
    res.status(429).json({ error: '尝试过于频繁，请 10 分钟后再试' });
    return;
  }

  const fail = (status: number, error: string, extra?: Record<string, unknown>) => {
    recordLoginFailure(key);
    res.status(status).json({ error, ...extra });
  };

  // UniSSO 不可用（连续 3 次探测失败）：降级本地备用密码校验
  const availability = await getSsoAvailability();
  if (availability.fallback) {
    try {
      const userId = await verifyLocalLogin(email, password);
      if (!userId) {
        fail(401, '邮箱或密码错误');
        return;
      }
      loginFailures.delete(key);
      const user = getUserById(userId);
      if (!user) {
        fail(401, '邮箱或密码错误');
        return;
      }
      res.locals.auditUser = { id: user.id, name: user.name };
      res.json({
        ...finishLogin(req, user.id),
        profile: {
          userId: user.id,
          name: user.name,
          email: user.email,
          avatarUrl: user.avatarUrl,
          identityKind: 'local-password',
        },
      });
    } catch {
      res.status(500).json({ error: '本地登录失败，请稍后重试' });
    }
    return;
  }

  // 主路径：UniSSO M2M 密码校验
  const verified = await verifySsoPassword(email, password);
  if ('kind' in verified) {
    if (verified.kind === 'invalid_credentials') {
      fail(401, '邮箱或密码错误');
      return;
    }
    if (verified.kind === 'rate_limited') {
      // UniSSO 侧已限流：如实返回 429，前端不要自动重试
      res.status(429).json({ error: '尝试过于频繁，请稍后再试' });
      return;
    }
    void getSsoAvailability(true); // 本次网络失败计入探测，尽快进入兜底
    res.status(502).json({ error: 'UniSSO 暂时不可用，请稍后重试' });
    return;
  }

  const user = upsertSsoUser(verified.identity);
  if (verified.ssoCookie) setSsoCookie(res, verified.ssoCookie);
  res.locals.auditUser = { id: user.id, name: user.name };
  loginFailures.delete(key);
  res.json({
    ...finishLogin(req, user.id),
    profile: publicProfile(verified.identity),
  });
});

/**
 * 静默 SSO 登录：浏览器带上父域共享 Cookie（unisso_sid，兼容旧名 sse_sso），
 * 服务端向 UniSSO
 * session/verify 换取身份。Cookie 不可信，只当会话指针。
 *
 * 401 no_sso / invalid_sso、503 sso_unavailable 都由前端静默回落登录表单。
 */
router.post('/sso/try', async (req, res) => {
  if (!allowSsoTry(req.ip ?? '')) {
    res.status(429).json({ error: '尝试过于频繁，请稍后再试', code: 'rate_limited' });
    return;
  }

  const session = readSsoSession(req);
  if (!session) {
    res.status(401).json({ error: '无统一登录会话', code: 'no_sso' });
    return;
  }

  const verified = await verifySsoSession(session);
  if ('kind' in verified) {
    if (verified.kind === 'invalid_sso') {
      clearSsoCookie(res);
      res.status(401).json({ error: '统一登录会话已失效', code: 'invalid_sso' });
      return;
    }
    res.status(503).json({ error: '统一身份服务暂时不可用', code: 'sso_unavailable' });
    return;
  }

  const user = upsertSsoUser(verified.identity);
  res.locals.auditUser = { id: user.id, name: user.name };
  res.json({
    ...finishLogin(req, user.id),
    profile: publicProfile(verified.identity),
  });
});

/** 是否已设置故障备用密码 */
router.get('/local/password', authMiddleware, (req, res) => {
  res.json({ enabled: hasLocalPassword(req.user!.id) });
});

/** 设置/更新故障备用密码（UniSSO 不可用时的兜底登录凭据） */
router.put('/local/password', authMiddleware, async (req, res) => {
  const password = (req.body as { password?: unknown })?.password;
  const invalid = validateLocalPassword(password);
  if (invalid) {
    res.status(400).json({ error: invalid });
    return;
  }
  const updatedAt = await setLocalPassword(req.user!.id, password as string);
  res.json({ ok: true, enabled: true, updatedAt });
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

/** 退出登录：吊销当前会话 + 父域 SSO 会话；前端即使没带凭证也返回 ok（幂等）。 */
router.post('/logout', async (req, res) => {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const bearer = header.slice(7).trim();
    if (!isApiToken(bearer)) revokeSession(bearer);
  }

  // 改名过渡：两个 Cookie 名的会话都尝试吊销（同名去重）
  const revoked = new Set<string>();
  for (const name of ssoCookieCompatNames) {
    const session = readCookie(req, name);
    if (session && !revoked.has(session)) {
      revoked.add(session);
      await revokeSsoSession(session);
    }
  }
  clearSsoCookie(res);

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