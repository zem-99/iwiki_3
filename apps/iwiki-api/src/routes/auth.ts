import { Router, type Request } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { requirePlatformAdmin } from '../middleware/platform-admin.js';
import { db } from '../db/init.js';
import { oauthConfig, isOAuthConfigured, resolveOAuthAppSecret } from '../config/oauth.js';
import { getUserById } from '../services/permission.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { checkOAuthApp, exchangeCodeForToken, fetchOAuthUserInfo } from '../services/oauth-client.js';
import { createOAuthState, consumeOAuthState } from '../services/oauth-session.js';
import { buildOAuthAuthorizeUrl, resolveOAuthRedirectUri } from '../services/oauth-params.js';
import { upsertOAuthUser } from '../services/oauth-user.js';
import {
  createSession,
  listSessions,
  revokeAllSessions,
  revokeSession,
  revokeSessionById,
} from '../services/session.js';
import { isApiToken } from '../services/api-token.js';
import { proxyUserAvatar } from '../services/user-avatar.js';
import {
  createCallbackSession,
  consumeCallbackSession,
} from '../services/oauth-callback-session.js';

const router = Router();

/**
 * 登录成功后签发会话凭证。
 *
 * 返回的是随机不透明 token（不是 user id！）：user id 可枚举，当凭证用等于没有鉴权。
 * 设备信息一并落库，便于用户在个人页面核对「哪些设备还登录着」。
 */
function issueSession(req: Request, userId: string): string {
  return createSession(userId, {
    userAgent: String(req.headers['user-agent'] ?? ''),
    ip: req.ip ?? '',
  });
}

function mapUser(user: NonNullable<ReturnType<typeof getUserById>>) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarUrl,
    oauthId: user.oauthId,
    isPlatformAdmin: isPlatformAdmin(user.id),
    onboardingCompleted: user.onboardingCompleted,
    onboardingStep: user.onboardingStep,
  };
}

function mapOnboardingSettings(user: NonNullable<ReturnType<typeof getUserById>>) {
  return {
    onboardingCompleted: user.onboardingCompleted,
    onboardingStep: user.onboardingStep,
  };
}

router.get('/oauth/config', async (_req, res) => {
  if (!isOAuthConfigured()) {
    res.status(503).json({ error: 'OAuth 未配置，请设置 OAUTH_APP_ID 与 OAUTH_APP_SECRET' });
    return;
  }
  try {
    const app = await checkOAuthApp();
    res.json({
      appName: app.app_name,
      appIcon: app.app_icon,
      description: app.description,
      provider: oauthConfig.webBaseUrl,
    });
  } catch (e) {
    res.status(502).json({
      error: e instanceof Error ? e.message : '无法连接 OAuth 服务',
    });
  }
});

router.get('/oauth/login-url', (req, res) => {
  if (!isOAuthConfigured()) {
    res.status(503).json({ error: 'OAuth 未配置' });
    return;
  }
  const state = createOAuthState();
  const redirectUri = resolveOAuthRedirectUri(req);
  const authorizeUrl = buildOAuthAuthorizeUrl(state, redirectUri);
  res.json({ authorizeUrl, state, redirectUri });
});

router.post('/oauth/token', async (req, res) => {
  const { code, state } = req.body as { code?: string; state?: string };
  if (!code || !state) {
    res.status(400).json({ error: '缺少 code 或 state' });
    return;
  }
  if (!consumeOAuthState(state)) {
    res.status(400).json({ error: 'state 无效或已过期，请重新登录' });
    return;
  }
  if (!isOAuthConfigured()) {
    res.status(503).json({ error: 'OAuth 未配置' });
    return;
  }

  try {
    const redirectUri = resolveOAuthRedirectUri(req);
    const appSecret = resolveOAuthAppSecret(redirectUri);
    const token = await exchangeCodeForToken(code, appSecret);
    const sessionId = createCallbackSession(token.access_token);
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

router.post('/oauth/userinfo', async (req, res) => {
  const { sessionId } = req.body as { sessionId?: string };
  if (!sessionId) {
    res.status(400).json({ error: '缺少 sessionId' });
    return;
  }
  if (!isOAuthConfigured()) {
    res.status(503).json({ error: 'OAuth 未配置' });
    return;
  }

  const accessToken = consumeCallbackSession(sessionId);
  if (!accessToken) {
    res.status(400).json({ error: '授权会话已过期，请重新登录' });
    return;
  }

  try {
    const profile = await fetchOAuthUserInfo(accessToken);
    const user = upsertOAuthUser(profile);
    res.json({
      token: issueSession(req, user.id),
      user: mapUser(user),
      profile: {
        userId: profile.user_id,
        name: profile.name,
        email: profile.email,
        avatarUrl: profile.avatar_url,
        intro: profile.intro,
        identity: profile.identity,
      },
    });
  } catch (e) {
    res.status(401).json({ error: e instanceof Error ? e.message : '获取用户信息失败' });
  }
});

router.post('/oauth/callback', async (req, res) => {
  const { code, state } = req.body as { code?: string; state?: string };
  if (!code || !state) {
    res.status(400).json({ error: '缺少 code 或 state' });
    return;
  }
  if (!consumeOAuthState(state)) {
    res.status(400).json({ error: 'state 无效或已过期，请重新登录' });
    return;
  }
  if (!isOAuthConfigured()) {
    res.status(503).json({ error: 'OAuth 未配置' });
    return;
  }

  try {
    const redirectUri = resolveOAuthRedirectUri(req);
    const appSecret = resolveOAuthAppSecret(redirectUri);
    const token = await exchangeCodeForToken(code, appSecret);
    const profile = await fetchOAuthUserInfo(token.access_token);
    const user = upsertOAuthUser(profile);
    // 交给审计中间件：登录接口本身没有 req.user，这里补上「谁登录了」
    res.locals.auditUser = { id: user.id, name: user.name };
    res.json({ token: issueSession(req, user.id), user: mapUser(user) });
  } catch (e) {
    res.status(401).json({ error: e instanceof Error ? e.message : 'OAuth 登录失败' });
  }
});

router.get('/users', authMiddleware, requirePlatformAdmin, (_req, res) => {
  const users = db.prepare('SELECT id, name, role FROM users').all();
  res.json({ users });
});

/**
 * 轻量用户搜索（所有登录用户可用），仅返回 id/name/avatar。
 *
 * - `q`：按 name 或 id 子串匹配（大小写不敏感），空则返回全部。
 * - `scope=teams`：只返回与当前用户同属至少一个团队的用户（评论 @提及 默认使用）；
 *   `scope=all`（默认）：全平台用户，同团队者排在前面。
 * - 排序不区分大小写（COLLATE NOCASE），避免 1/2/3 等账号因二进制排序压掉字母开头用户。
 */
router.get('/users/search', authMiddleware, (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase();
  const scope = String(req.query.scope ?? 'all');
  const myId = req.user!.id;
  const limit = 50;

  let rows: { id: string; name: string; avatar_url: string | null }[];
  if (scope === 'teams') {
    // 与我有同团队关系的人：团队内成员去重
    rows = db
      .prepare(
        `SELECT DISTINCT u.id, u.name, u.avatar_url
         FROM team_members tm JOIN users u ON u.id = tm.user_id
         WHERE tm.team_id IN (SELECT team_id FROM team_members WHERE user_id = ?)
         ORDER BY u.name COLLATE NOCASE ASC`
      )
      .all(myId) as { id: string; name: string; avatar_url: string | null }[];
  } else {
    // 全平台：同团队成员优先，其余按 name 排序
    rows = db
      .prepare(
        `SELECT u.id, u.name, u.avatar_url,
                EXISTS(
                  SELECT 1 FROM team_members tm
                  WHERE tm.user_id = u.id
                    AND tm.team_id IN (SELECT team_id FROM team_members WHERE user_id = ?)
                ) AS shared
         FROM users u
         ORDER BY shared DESC, u.name COLLATE NOCASE ASC`
      )
      .all(myId) as { id: string; name: string; avatar_url: string | null; shared: number }[];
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
  res.json({ user: mapUser(req.user!) });
});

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

router.post('/logout', (_req, res) => {
  res.json({ ok: true });
});

export default router;
