import type { Request, Response, NextFunction } from 'express';
import { isPlatformAdmin } from '../services/platform-admin.js';

export function requirePlatformAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: '未登录' });
    return;
  }
  if (!isPlatformAdmin(req.user.id)) {
    res.status(403).json({ error: '需要平台管理员权限' });
    return;
  }
  next();
}
