/**
 * 通知API路由（更新版本）
 * 使用解耦的通知管理器
 */

import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { notificationManager } from '../services/notification/notification-service.js';
import { INotificationFilters, NotificationPriority } from '../services/notification/interfaces.js';

const router = Router();

/**
 * 获取通知列表
 * GET /api/notifications
 */
router.get('/', authMiddleware, async (req, res) => {
  try {
    const { type, priority, limit = 20, offset = 0, start_date, end_date } = req.query;
    
    const filters: INotificationFilters = {
      user_id: req.user!.id,
      limit: Number(limit),
      offset: Number(offset)
    };
    
    if (type) {
      filters.type = type as string;
    }
    
    if (priority !== undefined) {
      filters.priority = Number(priority) as NotificationPriority;
    }
    
    if (start_date) {
      filters.start_date = start_date as string;
    }
    
    if (end_date) {
      filters.end_date = end_date as string;
    }
    
    const [notifications, total] = await Promise.all([
      notificationManager.getNotifications(filters),
      notificationManager.count(filters)
    ]);
    
    res.json({
      code: 0,
      data: notifications,
      pagination: {
        limit: Number(limit),
        offset: Number(offset),
        total
      }
    });
  } catch (error) {
    console.error('获取通知列表失败:', error);
    res.status(500).json({ code: 500, msg: '获取通知列表失败' });
  }
});

/**
 * 获取未读通知数量
 * GET /api/notifications/unread-count
 */
router.get('/unread-count', authMiddleware, async (req, res) => {
  try {
    const { type } = req.query;
    const count = await notificationManager.getUnreadCount(req.user!.id, type as string);
    
    res.json({
      code: 0,
      data: { count }
    });
  } catch (error) {
    console.error('获取未读数量失败:', error);
    res.status(500).json({ code: 500, msg: '获取未读数量失败' });
  }
});

/**
 * 获取通知统计
 * GET /api/notifications/stats
 */
router.get('/stats', authMiddleware, async (req, res) => {
  try {
    const stats = await notificationManager.getNotificationStats(req.user!.id);
    
    res.json({
      code: 0,
      data: stats
    });
  } catch (error) {
    console.error('获取通知统计失败:', error);
    res.status(500).json({ code: 500, msg: '获取通知统计失败' });
  }
});

/**
 * 获取通知详情
 * GET /api/notifications/:id
 */
router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const notification = await notificationManager.getNotificationById(id, req.user!.id);
    
    if (!notification) {
      return res.status(404).json({ code: 404, msg: '通知不存在' });
    }
    
    res.json({
      code: 0,
      data: notification
    });
  } catch (error) {
    console.error('获取通知详情失败:', error);
    res.status(500).json({ code: 500, msg: '获取通知详情失败' });
  }
});

/**
 * 标记通知为已读
 * PUT /api/notifications/:id/read
 */
router.put('/:id/read', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    
    await notificationManager.markAsRead(id, req.user!.id);
    
    res.json({
      code: 0,
      msg: '标记已读成功'
    });
  } catch (error) {
    console.error('标记已读失败:', error);
    res.status(500).json({ code: 500, msg: '标记已读失败' });
  }
});

/**
 * 批量标记通知为已读
 * PUT /api/notifications/read-all
 */
router.put('/read-all', authMiddleware, async (req, res) => {
  try {
    const { type, start_date, end_date } = req.query;
    
    const filters: INotificationFilters = { user_id: req.user!.id };
    
    if (type) {
      filters.type = type as string;
    }
    
    if (start_date) {
      filters.start_date = start_date as string;
    }
    
    if (end_date) {
      filters.end_date = end_date as string;
    }
    
    const count = await notificationManager.markAllAsRead(req.user!.id, filters);
    
    res.json({
      code: 0,
      msg: `成功标记 ${count} 条通知为已读`,
      data: { affected: count }
    });
  } catch (error) {
    console.error('批量标记已读失败:', error);
    res.status(500).json({ code: 500, msg: '批量标记已读失败' });
  }
});

/**
 * 删除通知
 * DELETE /api/notifications/:id
 */
router.delete('/:id', authMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    
    await notificationManager.deleteNotification(id, req.user!.id);
    
    res.json({
      code: 0,
      msg: '删除通知成功'
    });
  } catch (error) {
    console.error('删除通知失败:', error);
    res.status(500).json({ code: 500, msg: '删除通知失败' });
  }
});

/**
 * 删除所有通知
 * DELETE /api/notifications
 */
router.delete('/', authMiddleware, async (req, res) => {
  try {
    const { type, start_date, end_date } = req.query;
    
    const filters: INotificationFilters = { user_id: req.user!.id };
    
    if (type) {
      filters.type = type as string;
    }
    
    if (start_date) {
      filters.start_date = start_date as string;
    }
    
    if (end_date) {
      filters.end_date = end_date as string;
    }
    
    const count = await notificationManager.deleteAllNotifications(req.user!.id, filters);
    
    res.json({
      code: 0,
      msg: `成功删除 ${count} 条通知`,
      data: { affected: count }
    });
  } catch (error) {
    console.error('删除所有通知失败:', error);
    res.status(500).json({ code: 500, msg: '删除所有通知失败' });
  }
});

export default router;