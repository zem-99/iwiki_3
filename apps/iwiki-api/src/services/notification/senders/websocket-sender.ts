/**
 * WebSocket通知发送器
 * 实现INotificationSender接口，提供WebSocket通知发送功能
 */

import { 
  INotificationSender, 
  INotification,
  NotificationPriority
} from '../interfaces.js';

/**
 * WebSocket客户端连接管理器接口
 */
export interface IWebSocketConnectionManager {
  /**
   * 发送消息给指定用户
   */
  sendToUser(userId: string, message: any): void;
  
  /**
   * 获取用户连接数
   */
  getUserConnectionCount(userId: string): number;
}

/**
 * WebSocket发送器实现
 */
export class WebSocketNotificationSender implements INotificationSender {
  private connectionManager: IWebSocketConnectionManager;
  private readonly SENDER_NAME = 'websocket';
  
  // 支持的通知类型（默认支持所有类型）
  private supportedTypes: Set<string> = new Set();
  
  constructor(connectionManager: IWebSocketConnectionManager) {
    this.connectionManager = connectionManager;
    // 默认支持所有通知类型
    this.supportedTypes.add('*');
  }
  
  /**
   * 发送通知
   */
  async send(userId: string, notification: INotification): Promise<void> {
    try {
      // 检查用户是否有活跃连接
      const connectionCount = this.connectionManager.getUserConnectionCount(userId);
      
      if (connectionCount === 0) {
        console.log(`用户 ${userId} 没有活跃的WebSocket连接，跳过发送`);
        return;
      }
      
      // 构建WebSocket消息
      const message = {
        type: 'notification',
        notification: {
          id: notification.id,
          user_id: notification.user_id,
          type: notification.type,
          title: notification.title,
          content: notification.content,
          related_id: notification.related_id,
          related_type: notification.related_type,
          is_read: notification.is_read,
          created_at: notification.created_at,
          priority: notification.priority,
          metadata: notification.metadata
        },
        timestamp: new Date().toISOString()
      };
      
      // 发送消息
      this.connectionManager.sendToUser(userId, message);
      
    } catch (error) {
      console.error('WebSocket发送通知失败:', error);
      throw error;
    }
  }
  
  /**
   * 批量发送通知
   */
  async sendBatch(userNotifications: Map<string, INotification>): Promise<void> {
    const sendPromises: Promise<void>[] = [];
    
    for (const [userId, notification] of userNotifications) {
      sendPromises.push(this.send(userId, notification).catch(error => {
        console.error(`向用户 ${userId} 发送通知失败:`, error);
      }));
    }
    
    await Promise.allSettled(sendPromises);
  }
  
  /**
   * 是否支持指定的通知类型
   */
  supports(type: string): boolean {
    return this.supportedTypes.has('*') || this.supportedTypes.has(type);
  }
  
  /**
   * 获取发送器名称
   */
  getName(): string {
    return this.SENDER_NAME;
  }
  
  /**
   * 设置支持的通知类型
   */
  setSupportedTypes(types: string[]): void {
    this.supportedTypes = new Set(types);
  }
  
  /**
   * 添加支持的通知类型
   */
  addSupportedType(type: string): void {
    this.supportedTypes.add(type);
  }
  
  /**
   * 移除支持的通知类型
   */
  removeSupportedType(type: string): void {
    this.supportedTypes.delete(type);
  }
  
  /**
   * 获取支持的通知类型
   */
  getSupportedTypes(): string[] {
    return Array.from(this.supportedTypes);
  }
}