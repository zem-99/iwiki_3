import type { Request, Response, NextFunction } from 'express';
import { getUserById } from '../services/permission.js';
import { isApiToken, verifyApiToken } from '../services/api-token.js';
import type { User } from '../types.js';

declare global {
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

/** Bearer 值可为用户会话 token（users.id）或 API Token（iwk_ 前缀） */
export function resolveUser(bearer: string): User | undefined {
  if (isApiToken(bearer)) {
    const userId = verifyApiToken(bearer);
    return userId ? getUserById(userId) : undefined;
  }
  return getUserById(bearer);
}

export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: '未登录' });
    return;
  }
  const bearer = header.slice(7).trim();
  const user = resolveUser(bearer);
  if (!user) {
    res.status(401).json({ error: isApiToken(bearer) ? 'Token 无效或已吊销' : '用户不存在' });
    return;
  }
  req.user = user;
  next();
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const user = resolveUser(header.slice(7).trim());
    if (user) req.user = user;
  }
  next();
}
