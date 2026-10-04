import type { NextFunction, Request, Response } from 'express';
import { isResearchAdmin } from '../services/research-space/access.js';

/** 必须放在 authMiddleware 之后。 */
export function requireResearchAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: '未登录', code: 'AUTH_REQUIRED' });
    return;
  }
  if (!isResearchAdmin(req.user.id)) {
    res.status(403).json({ error: '需要科研空间管理员权限', code: 'FORBIDDEN' });
    return;
  }
  next();
}
