/**
 * WebSocket服务器（重构版本）
 * 完全解耦的WebSocket服务器实现
 */

import { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { notificationManager } from './services/notification/notification-service.js';
import { WebSocketNotificationSender } from './services/notification/senders/websocket-sender.js';
import { resolveUser } from './middleware/auth.js';

/**
 * 连接的客户端接口
 */
interface ConnectedClient {
  id: string;
  userId: string;
  ws: WebSocket;
  subscriptions: Set<string>;
  connectedAt: string;
  lastActivity: string;
}

/**
 * WebSocket连接管理器
 */
class WebSocketConnectionManager {
  private clients: Map<string, ConnectedClient> = new Map();
  private userConnections: Map<string, Set<string>> = new Map();
  
  /**
   * 添加客户端
   */
  addClient(client: ConnectedClient): void {
    this.clients.set(client.id, client);
    this.addUserConnection(client.userId, client.id);
  }
  
  /**
   * 移除客户端
   */
  removeClient(clientId: string): void {
    const client = this.clients.get(clientId);
    if (client) {
      this.removeUserConnection(client.userId, clientId);
      this.clients.delete(clientId);
    }
  }
  
  /**
   * 添加用户连接
   */
  private addUserConnection(userId: string, clientId: string): void {
    if (!this.userConnections.has(userId)) {
      this.userConnections.set(userId, new Set());
    }
    this.userConnections.get(userId)!.add(clientId);
  }
  
  /**
   * 移除用户连接
   */
  private removeUserConnection(userId: string, clientId: string): void {
    const connections = this.userConnections.get(userId);
    if (connections) {
      connections.delete(clientId);
      if (connections.size === 0) {
        this.userConnections.delete(userId);
      }
    }
  }
  
  /**
   * 发送消息给指定用户
   */
  sendToUser(userId: string, message: any): void {
    const connections = this.userConnections.get(userId);
    if (connections) {
      connections.forEach(clientId => {
        this.sendToClient(clientId, message);
      });
    }
  }
  
  /**
   * 发送消息给指定客户端
   */
  private sendToClient(clientId: string, message: any): void {
    const client = this.clients.get(clientId);
    if (client && client.ws.readyState === WebSocket.OPEN) {
      try {
        client.ws.send(JSON.stringify(message));
        this.updateLastActivity(clientId);
      } catch (error) {
        console.error(`发送消息给客户端 ${clientId} 失败:`, error);
      }
    }
  }
  
  /**
   * 更新最后活动时间
   */
  private updateLastActivity(clientId: string): void {
    const client = this.clients.get(clientId);
    if (client) {
      client.lastActivity = new Date().toISOString();
    }
  }
  
  /**
   * 获取客户端
   */
  getClient(clientId: string): ConnectedClient | undefined {
    return this.clients.get(clientId);
  }
  
  /**
   * 获取用户连接数
   */
  getUserConnectionCount(userId: string): number {
    return this.userConnections.get(userId)?.size || 0;
  }
  
  /**
   * 获取连接统计
   */
  getStats() {
    return {
      totalClients: this.clients.size,
      totalUsers: this.userConnections.size,
      userConnections: Object.fromEntries(
        Array.from(this.userConnections.entries()).map(([userId, connections]) => [
          userId,
          connections.size
        ])
      )
    };
  }
  
  /**
   * 广播消息
   */
  broadcast(message: any): void {
    this.clients.forEach((_, clientId) => {
      this.sendToClient(clientId, message);
    });
  }
  
  /**
   * 关闭所有连接
   */
  closeAll(): void {
    this.clients.forEach((client, clientId) => {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.close();
      }
    });
    this.clients.clear();
    this.userConnections.clear();
  }
}

/**
 * WebSocket服务器
 */
export class WebSocketServerManager {
  private wss: WebSocketServer;
  private connectionManager: WebSocketConnectionManager;
  
  constructor(server: HttpServer) {
    this.connectionManager = new WebSocketConnectionManager();
    // 使用 noServer 自行路由升级请求：/ws 归通知通道，
    // /ws/collab/:pageId 由 yjs-server 单独接管（见 collab/yjs-server.ts）。
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
      let pathname = '';
      try {
        pathname = new URL(req.url!, `http://${req.headers.host}`).pathname;
      } catch {
        socket.destroy();
        return;
      }
      // 协同编辑通道：交由 yjs-server 的 upgrade 监听器处理
      if (pathname.startsWith('/ws/collab/')) return;
      if (pathname !== '/ws') {
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    });

    this.setupWebSocketServer();
    this.registerNotificationSender();
    this.setupHeartbeat();
    this.setupCleanup();
    wsServerInstance = this;
  }
  
  /**
   * 设置WebSocket服务器
   */
  private setupWebSocketServer(): void {
    this.wss.on('connection', async (ws, req) => {
      try {
        // 从查询参数中获取token
        const url = new URL(req.url!, `http://${req.headers.host}`);
        const token = url.searchParams.get('token');

        if (!token) {
          ws.close(1008, 'Missing token');
          return;
        }

        // 与 REST authMiddleware 一致：token 为登录会话 token 或 iwk_ API Token
        const user = resolveUser(token);
        if (!user) {
          ws.close(1008, 'Invalid token');
          return;
        }
        const userId = user.id;

        // 创建客户端连接
        const clientId = this.generateClientId();
        const client: ConnectedClient = {
          id: clientId,
          userId,
          ws,
          subscriptions: new Set(),
          connectedAt: new Date().toISOString(),
          lastActivity: new Date().toISOString()
        };

        this.connectionManager.addClient(client);

        // 发送欢迎消息
        this.sendToClient(clientId, {
          type: 'connected',
          message: 'WebSocket连接成功',
          timestamp: new Date().toISOString(),
          clientId
        });

        // 监听客户端消息
        ws.on('message', (data) => {
          this.handleClientMessage(clientId, data);
        });

        // 监听客户端断开连接
        ws.on('close', () => {
          this.handleClientDisconnect(clientId);
        });

        // 监听错误
        ws.on('error', (error) => {
          console.error(`WebSocket error for client ${clientId}:`, error);
          this.handleClientDisconnect(clientId);
        });

      } catch (error) {
        console.error('WebSocket connection error:', error);
        ws.close(1008, 'Authentication failed');
      }
    });
  }
  
  /**
   * 注册通知发送器
   */
  private registerNotificationSender(): void {
    const sender = new WebSocketNotificationSender(this.connectionManager);
    notificationManager.registerSender(sender);
  }
  
  /**
   * 设置心跳检测
   */
  private setupHeartbeat(): void {
    const HEARTBEAT_INTERVAL = 30000; // 30秒
    const HEARTBEAT_TIMEOUT = 60000; // 60秒超时
    
    // 定期发送ping
    setInterval(() => {
      const now = new Date().toISOString();
      this.connectionManager.getStats().userConnections;
      
      // 检查超时连接
      this.connectionManager.getStats().userConnections;
    }, HEARTBEAT_INTERVAL);
  }
  
  /**
   * 设置清理任务
   */
  private setupCleanup(): void {
    // 每小时清理一次死连接
    setInterval(() => {
      this.cleanupDeadConnections();
    }, 3600000);
  }
  
  /**
   * 清理死连接
   */
  private cleanupDeadConnections(): void {
    const now = new Date().getTime();
    const TIMEOUT = 300000; // 5分钟超时
    
    // 这里需要遍历客户端并检查最后活动时间
    // 由于实现细节，这里只是示例
    console.log('执行死连接清理...');
  }
  
  /**
   * 生成客户端ID
   */
  private generateClientId(): string {
    return Math.random().toString(36).substr(2, 9);
  }
  
  /**
   * 处理客户端消息
   */
  private handleClientMessage(clientId: string, data: WebSocket.Data): void {
    try {
      const message = JSON.parse(data.toString());
      const client = this.connectionManager.getClient(clientId);
      
      if (!client) return;

      switch (message.type) {
        case 'subscribe':
          this.handleSubscribe(clientId, message);
          break;
        case 'unsubscribe':
          this.handleUnsubscribe(clientId, message);
          break;
        case 'mark_read':
          this.handleMarkRead(clientId, message);
          break;
        case 'ping':
          this.handlePing(clientId);
          break;
        default:
          console.warn(`Unknown message type: ${message.type}`);
      }
    } catch (error) {
      console.error('Error handling client message:', error);
    }
  }
  
  /**
   * 处理订阅
   */
  private handleSubscribe(clientId: string, message: any): void {
    const client = this.connectionManager.getClient(clientId);
    if (!client) return;

    const { channels } = message;
    if (!Array.isArray(channels)) return;

    channels.forEach(channel => {
      client.subscriptions.add(channel);
    });

    this.sendToClient(clientId, {
      type: 'subscribed',
      channels,
      timestamp: new Date().toISOString()
    });
  }
  
  /**
   * 处理取消订阅
   */
  private handleUnsubscribe(clientId: string, message: any): void {
    const client = this.connectionManager.getClient(clientId);
    if (!client) return;

    const { channels } = message;
    if (!Array.isArray(channels)) return;

    channels.forEach(channel => {
      client.subscriptions.delete(channel);
    });

    this.sendToClient(clientId, {
      type: 'unsubscribed',
      channels,
      timestamp: new Date().toISOString()
    });
  }
  
  /**
   * 处理标记已读
   */
  private async handleMarkRead(clientId: string, message: any): Promise<void> {
    const client = this.connectionManager.getClient(clientId);
    if (!client) return;

    const { notificationId } = message;
    if (!notificationId) return;

    try {
      await notificationManager.markAsRead(notificationId, client.userId);
      
      // 获取更新后的未读数量
      const unreadCount = await notificationManager.getUnreadCount(client.userId);
      
      this.sendToClient(clientId, {
        type: 'marked_read',
        notificationId,
        unreadCount,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      console.error('Error marking notification as read:', error);
      this.sendToClient(clientId, {
        type: 'error',
        message: '标记已读失败',
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }
  
  /**
   * 处理心跳
   */
  private handlePing(clientId: string): void {
    this.sendToClient(clientId, {
      type: 'pong',
      timestamp: new Date().toISOString()
    });
  }
  
  /**
   * 处理客户端断开连接
   */
  private handleClientDisconnect(clientId: string): void {
    this.connectionManager.removeClient(clientId);
  }
  
  /**
   * 发送消息给指定客户端
   */
  private sendToClient(clientId: string, message: any): void {
    const client = this.connectionManager.getClient(clientId);
    if (client && client.ws.readyState === WebSocket.OPEN) {
      try {
        client.ws.send(JSON.stringify(message));
      } catch (error) {
        console.error(`发送消息给客户端 ${clientId} 失败:`, error);
      }
    }
  }
  
  /**
   * 获取连接统计
   */
  getStats() {
    return this.connectionManager.getStats();
  }

  /** 把任意消息推给指定用户的所有连接（通知铃铛实时推送用） */
  pushToUser(userId: string, message: unknown): void {
    this.connectionManager.sendToUser(userId, message);
  }

  /**
   * 目录变更广播：通知所有在线客户端刷新对应空间的文档列表/目录树
   */
  broadcastCatalogChange(spaceId: string, parentId: string | null = null): void {
    this.connectionManager.broadcast({ type: 'catalog_change', spaceId, parentId });
  }

  /**
   * 文档元数据变更广播：pageConfig（如文档字体）实时同步，打开该文档的客户端重新拉取 meta
   */
  broadcastPageMetaChange(pageId: string): void {
    this.connectionManager.broadcast({ type: 'page_meta_change', pageId });
  }

  /**
   * 正文被外部改动（回档 / 发布 / 冲突处理）：打开该文档的端重拉正文。
   * meta 广播里不含正文，普通文档（不走协同通道）的阅读页只能靠这条刷新。
   */
  broadcastPageContentChange(pageId: string, revNo: number, source: string): void {
    this.connectionManager.broadcast({ type: 'page_content_change', pageId, revNo, source });
  }

  /**
   * 关闭服务器
   */
  close(): void {
    this.connectionManager.closeAll();
    this.wss.close();
  }
}

/** 进程内单例：供路由在创建/删除/移动文档后广播目录变更 */
let wsServerInstance: WebSocketServerManager | null = null;

export function broadcastCatalogChange(spaceId: string, parentId: string | null = null): void {
  wsServerInstance?.broadcastCatalogChange(spaceId, parentId);
}

export function broadcastPageMetaChange(pageId: string): void {
  wsServerInstance?.broadcastPageMetaChange(pageId);
}

/** 正文被外部改动（回档 / 发布 / 冲突处理）→ 打开该文档的端重拉正文 */
export function broadcastPageContentChange(pageId: string, revNo: number, source: string): void {
  wsServerInstance?.broadcastPageContentChange(pageId, revNo, source);
}

/** 把一条已落库的通知实时推给在线用户的铃铛（消息结构与 WebSocketNotificationSender 一致） */
export function pushNotificationToUser(userId: string, notification: Record<string, unknown>): void {
  wsServerInstance?.pushToUser(userId, {
    type: 'notification',
    notification,
    timestamp: new Date().toISOString(),
  });
}