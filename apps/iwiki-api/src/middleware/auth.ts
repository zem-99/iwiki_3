import type { Request, Response, NextFunction } from 'express';
import { getUserById } from '../services/permission.js';
import { isApiToken, verifyApiToken, type ApiTokenScope } from '../services/api-token.js';
import { verifySession } from '../services/session.js';
import { resolveActiveOrganizationId } from '../services/organization.js';
import type { User } from '../types.js';

declare global {
  namespace Express {
    interface Request {
      user?: User;
      /** 本次请求的凭证类型：session=浏览器登录态，api=iwk_ API Token */
      authKind?: 'session' | 'api';
      /** 本次请求所属组织（浏览器会话按登录时选择的组织；API Token 用用户主组织） */
      organizationId?: string;
      /** 浏览器会话 id（API Token 请求没有） */
      sessionId?: string;
    }
  }
}

export type Credential = {
  user: User;
  kind: 'session' | 'api';
  /** API Token 的权限分级；会话凭证等价 full（就是本人） */
  scope: ApiTokenScope | 'full';
  /** 会话凭证的会话 id，退出登录时可用 */
  sessionId?: string;
  /** 原始 Bearer 值，退出登录时吊销当前会话要用 */
  bearer: string;
  /** 当前请求进入的组织 */
  organizationId?: string;
};

/**
 * 解析 Bearer 凭证。只接受两类服务端签发的凭证：
 * - `iwk_` 前缀：API Token（api_tokens 表，带 scope 分级）
 * - 其余：登录会话 token（user_sessions 表，按 token_hash 命中）
 *
 * 曾经这里对未命中 API Token 的凭证回退到 `getUserById(bearer)`——即「Bearer 用户 ID」
 * 也算登录。用户 ID 是可枚举的公开信息，那条回退等于把鉴权整个让掉了，已删除。
 */
export function resolveCredential(bearer: string): Credential | undefined {
  if (!bearer) return undefined;

  if (isApiToken(bearer)) {
    const hit = verifyApiToken(bearer);
    if (!hit) return undefined;
    const user = getUserById(hit.userId);
    if (!user) return undefined;
    const organizationId = resolveActiveOrganizationId(user.id, user.organizationId);
    return { user, kind: 'api', scope: hit.scope, bearer, organizationId };
  }

  const hit = verifySession(bearer);
  if (!hit) return undefined;
  const user = getUserById(hit.userId);
  if (!user) return undefined;
  const organizationId = resolveActiveOrganizationId(user.id, hit.orgId ?? user.organizationId);
  return {
    user,
    kind: 'session',
    scope: 'full',
    sessionId: hit.sessionId,
    bearer,
    organizationId,
  };
}

/** 只要用户（WebSocket / Yjs / MCP 等只需身份的场景用） */
export function resolveUser(bearer: string): User | undefined {
  return resolveCredential(bearer)?.user;
}

/**
 * 未加入任何组织的用户只能访问「登录 / 选择组织 / 申请加入」这几类接口。
 * 其余内容接口一律 403，避免未归属用户借用默认组织看到 SSE 数据。
 */
const ORG_FREE_PATH = [/^\/api\/auth(?:\/|$)/, /^\/api\/orgs(?:\/|$)/];

export function isOrgFreePath(path: string): boolean {
  return ORG_FREE_PATH.some((re) => re.test(path));
}

export function requireActiveOrganization(req: Request, res: Response, next: NextFunction) {
  if (!req.organizationId) {
    res.status(403).json({
      error: '你还没有加入任何组织，请先申请加入并等待管理员审批',
      code: 'ORG_REQUIRED',
    });
    return;
  }
  next();
}

export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: '未登录' });
    return;
  }
  const bearer = header.slice(7).trim();
  const credential = resolveCredential(bearer);
  if (!credential) {
    res.status(401).json({
      error: isApiToken(bearer)
        ? 'Token 无效或已吊销'
        : '登录状态无效或已过期，请重新登录',
    });
    return;
  }
  // Token 权限分级（MCP 安全模型）：只读 token 不允许调用写方法（GET/HEAD/OPTIONS 之外）。
  // 会话凭证（本人登录态）不受此限；MCP 层另有更细的工具级 scope 检查。
  if (
    req.method !== 'GET' &&
    req.method !== 'HEAD' &&
    req.method !== 'OPTIONS' &&
    credential.kind === 'api' &&
    credential.scope === 'read'
  ) {
    res.status(403).json({
      error:
        '该 Token 为只读权限（read），如需写入请创建 read-write 及以上权限的 Token',
    });
    return;
  }
  req.user = credential.user;
  req.authKind = credential.kind;
  req.organizationId = credential.organizationId;
  req.sessionId = credential.sessionId;
  if (!req.organizationId && !isOrgFreePath(req.originalUrl || req.path)) {
    res.status(403).json({
      error: '你还没有加入任何组织，请先申请加入并等待管理员审批',
      code: 'ORG_REQUIRED',
    });
    return;
  }
  next();
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const credential = resolveCredential(header.slice(7).trim());
    if (credential) {
      req.user = credential.user;
      req.organizationId = credential.organizationId;
      req.authKind = credential.kind;
    }
  }
  next();
}
