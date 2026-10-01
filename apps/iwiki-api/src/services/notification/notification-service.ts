/**
 * 通知管理器
 * 完全解耦的通知管理核心
 */

import {
  INotificationManager,
  INotificationData,
  INotification,
  INotificationFilters,
  INotificationSender,
  INotificationTemplate,
  NotificationPriority,
  NotificationStatus,
  INotificationHook,
  INotificationHookContext,
  INotificationStats
} from './interfaces.js';
import { DatabaseNotificationStorage } from './storage/database-storage.js';
import { NotificationTemplateEngine } from './templates/template-engine.js';

/**
 * 通知管理器实现
 */
export class NotificationManager implements INotificationManager {
  private storage: DatabaseNotificationStorage;
  private templateEngine: NotificationTemplateEngine;
  private senders: Map<string, INotificationSender> = new Map();
  private hooks: INotificationHook[] = [];
  
  constructor() {
    this.storage = new DatabaseNotificationStorage();
    this.templateEngine = new NotificationTemplateEngine();
    this.registerDefaultSenders();
  }
  
  /**
   * 注册默认发送器
   */
  private registerDefaultSenders(): void {
    // WebSocket发送器将在WebSocket服务器初始化时注册
    // Email发送器、短信发送器等可以在这里注册
  }
  
  /**
   * 创建通知
   */
  async createNotification(data: INotificationData): Promise<string> {
    // 执行创建前钩子
    await this.executeHooks('beforeCreate', { notificationData: data });
    
    // 渲染通知内容（如果有模板）
    let { title, content } = data;
    
    try {
      const rendered = await this.renderNotification(data.type, data.metadata || {});
      title = rendered.title;
      content = rendered.content;
    } catch (error) {
      // 如果模板渲染失败，使用原始内容
      console.warn('模板渲染失败，使用原始内容:', error);
    }
    
    const notificationData: INotificationData = {
      ...data,
      title,
      content,
      priority: data.priority ?? NotificationPriority.NORMAL,
      status: NotificationStatus.CREATED
    };
    
    const notificationId = await this.storage.create(notificationData);
    
    // 执行创建后钩子
    const notification = await this.storage.getById(notificationId);
    if (notification) {
      await this.executeHooks('afterCreate', { notification });
    }
    
    return notificationId;
  }
  
  /**
   * 发送通知
   */
  async sendNotification(userId: string, notificationId: string): Promise<void> {
    const notification = await this.storage.getById(notificationId, userId);
    
    if (!notification) {
      throw new Error('通知不存在');
    }
    
    // 检查是否过期
    if (notification.expires_at && new Date(notification.expires_at) < new Date()) {
      await this.storage.update(notificationId, { 
        status: NotificationStatus.EXPIRED 
      });
      return;
    }
    
    // 执行发送前钩子
    await this.executeHooks('beforeSend', { notification, userId });
    
    // 更新状态为发送中
    await this.storage.update(notificationId, { 
      status: NotificationStatus.SENDING 
    });
    
    try {
      // 获取支持该类型的发送器
      const availableSenders = Array.from(this.senders.values())
        .filter(sender => sender.supports(notification.type));
      
      if (availableSenders.length === 0) {
        throw new Error(`没有找到支持类型 ${notification.type} 的发送器`);
      }
      
      // 并行发送通知
      const sendPromises = availableSenders.map(sender => 
        sender.send(userId, notification).catch(error => {
          console.error(`发送器 ${sender.getName()} 发送失败:`, error);
          throw error;
        })
      );
      
      await Promise.allSettled(sendPromises);
      
      // 更新状态为已发送
      await this.storage.update(notificationId, { 
        status: NotificationStatus.SENT 
      });
      
      // 执行发送后钩子
      await this.executeHooks('afterSend', { notification, userId });
      
    } catch (error) {
      console.error('发送通知失败:', error);
      
      // 更新状态为失败
      await this.storage.update(notificationId, { 
        status: NotificationStatus.FAILED,
        error_message: error instanceof Error ? error.message : String(error)
      });
      
      // 执行错误钩子
      await this.executeHooks('onError', { 
        notification, 
        userId, 
        error: error instanceof Error ? error : new Error(String(error)) 
      });
      
      throw error;
    }
  }
  
  /**
   * 获取通知列表
   */
  async getNotifications(filters: INotificationFilters): Promise<INotification[]> {
    return await this.storage.getMany(filters);
  }

  /**
   * 统计通知数量（封装 storage 访问）
   */
  async count(filters: INotificationFilters): Promise<number> {
    return await this.storage.count(filters);
  }
  
  /**
   * 获取通知详情
   */
  async getNotificationById(id: string, userId?: string): Promise<INotification | null> {
    return await this.storage.getById(id, userId);
  }
  
  /**
   * 标记已读
   */
  async markAsRead(id: string, userId: string): Promise<void> {
    await this.storage.markAsRead(id, userId);
  }
  
  /**
   * 批量标记已读
   */
  async markAllAsRead(userId: string, filters?: INotificationFilters): Promise<number> {
    return await this.storage.markAllAsRead(userId, filters);
  }
  
  /**
   * 删除通知
   */
  async deleteNotification(id: string, userId: string): Promise<void> {
    await this.storage.delete(id, userId);
  }
  
  /**
   * 删除所有通知
   */
  async deleteAllNotifications(userId: string, filters?: INotificationFilters): Promise<number> {
    const notifications = await this.storage.getMany({
      user_id: userId,
      ...filters
    });
    
    const ids = notifications.map(n => n.id);
    await this.storage.deleteBatch(ids, userId);
    
    return ids.length;
  }
  
  /**
   * 获取未读数量
   */
  async getUnreadCount(userId: string, type?: string): Promise<number> {
    return await this.storage.getUnreadCount(userId, type);
  }
  
  /**
   * 注册发送器
   */
  registerSender(sender: INotificationSender): void {
    this.senders.set(sender.getName(), sender);
  }
  
  /**
   * 注册模板
   */
  registerTemplate(template: INotificationTemplate): void {
    this.templateEngine.registerTemplate(template);
  }
  
  /**
   * 渲染通知
   */
  async renderNotification(type: string, context: Record<string, any>): Promise<{ title: string; content: string }> {
    return this.templateEngine.render(type, context);
  }
  
  /**
   * 注册钩子
   */
  registerHook(hook: INotificationHook): void {
    this.hooks.push(hook);
  }
  
  /**
   * 移除钩子
   */
  removeHook(hookName: string): void {
    this.hooks = this.hooks.filter(hook => hook.name !== hookName);
  }
  
  /**
   * 执行钩子
   */
  private async executeHooks(type: INotificationHook['type'], context: INotificationHookContext): Promise<void> {
    const applicableHooks = this.hooks.filter(hook => hook.type === type);
    
    for (const hook of applicableHooks) {
      try {
        await hook.execute(context);
      } catch (error) {
        console.error(`钩子 ${hook.name} 执行失败:`, error);
        // 不中断其他钩子的执行
      }
    }
  }
  
  /**
   * 获取通知统计
   */
  async getNotificationStats(userId: string): Promise<INotificationStats> {
    const [total, unread, byType] = await Promise.all([
      this.storage.count({ user_id: userId }),
      this.storage.getUnreadCount(userId),
      this.getNotificationsByType(userId)
    ]);
    
    return {
      total,
      unread,
      byType,
      byPriority: {
        [NotificationPriority.LOW]: await this.storage.count({ 
          user_id: userId, 
          priority: NotificationPriority.LOW 
        }),
        [NotificationPriority.NORMAL]: await this.storage.count({ 
          user_id: userId, 
          priority: NotificationPriority.NORMAL 
        }),
        [NotificationPriority.HIGH]: await this.storage.count({ 
          user_id: userId, 
          priority: NotificationPriority.HIGH 
        }),
        [NotificationPriority.URGENT]: await this.storage.count({ 
          user_id: userId, 
          priority: NotificationPriority.URGENT 
        })
      },
      recentActivity: await this.getRecentActivity(userId)
    };
  }
  
  /**
   * 按类型获取通知数量
   */
  private async getNotificationsByType(userId: string): Promise<Record<string, number>> {
    const types = this.templateEngine.getTemplateTypes();
    const result: Record<string, number> = {};
    
    for (const type of types) {
      result[type] = await this.storage.count({ user_id: userId, type });
    }
    
    return result;
  }
  
  /**
   * 获取最近活动
   */
  private async getRecentActivity(userId: string): Promise<{ date: string; count: number }[]> {
    const endDate = new Date();
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - 7);
    
    const notifications = await this.storage.getMany({
      user_id: userId,
      start_date: startDate.toISOString(),
      end_date: endDate.toISOString(),
      limit: 1000
    });
    
    // 按日期分组
    const activityMap = new Map<string, number>();
    
    for (const notification of notifications) {
      const date = notification.created_at.split('T')[0];
      activityMap.set(date, (activityMap.get(date) || 0) + 1);
    }
    
    return Array.from(activityMap.entries())
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }
}

// 创建单例实例
export const notificationManager = new NotificationManager();