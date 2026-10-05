import { ref } from 'vue';
import type { Notification } from '@/types/notification';

// WebSocket连接状态
export const wsConnected = ref(false);
export const wsError = ref<string | null>(null);

// WebSocket实例
let ws: WebSocket | null = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAY = 3000;

// 通知回调
const notificationCallbacks = new Set<(notification: Notification) => void>();
const unreadCountCallbacks = new Set<(count: number) => void>();
/** 目录变更回调（文档/空间增删移）：参数为变更所属的 spaceId */
const catalogChangeCallbacks = new Set<(spaceId: string, parentId: string | null) => void>();
/** 文档元信息变更回调（标题/可见性/权限/字体等）：参数为变更的 pageId */
const pageMetaChangeCallbacks = new Set<(pageId: string) => void>();
/** 正文被外部改动（回档 / 发布 / 冲突处理 / 阅读页剪切）→ 打开该文档的端重拉正文 */
const pageContentChangeCallbacks = new Set<(pageId: string, revNo: number) => void>();

// 获取WebSocket URL
function getWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host;
  const token = localStorage.getItem('iwiki-token');

  // 浏览器 WebSocket API 在 wss 时会降级到 HTTP/1.1 握手，
  // 因此走 443（nginx 已配置 /ws 反代,带 Upgrade 头）即可。
  return `${protocol}//${host}/ws?token=${token}`;
}

// 连接WebSocket
export function connectWebSocket(): void {
  // 未登录（无 token）时不发起连接，避免无效连接报错
  if (!localStorage.getItem('iwiki-token')) return;
  if (ws && ws.readyState === WebSocket.OPEN) {
    return; // 已经连接
  }

  try {
    const url = getWebSocketUrl();
    ws = new WebSocket(url);

    ws.onopen = () => {
      console.log('WebSocket连接成功');
      wsConnected.value = true;
      wsError.value = null;
      reconnectAttempts = 0;
      
      // 订阅通知频道
      subscribeToNotifications();
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        
        switch (data.type) {
          case 'notification':
            handleNotification(data.notification);
            break;
          case 'unread_count':
            handleUnreadCount(data.count);
            break;
          case 'catalog_change':
            catalogChangeCallbacks.forEach((callback) => {
              try {
                callback(data.spaceId as string, (data.parentId as string | null) ?? null);
              } catch (error) {
                console.error('目录变更回调执行失败:', error);
              }
            });
            break;
          case 'page_meta_change':
            pageMetaChangeCallbacks.forEach((callback) => {
              try {
                callback(data.pageId as string);
              } catch (error) {
                console.error('文档元信息变更回调执行失败:', error);
              }
            });
            break;
          case 'page_content_change':
            pageContentChangeCallbacks.forEach((callback) => {
              try {
                callback(data.pageId as string, Number(data.revNo) || 0);
              } catch (error) {
                console.error('正文变更回调执行失败:', error);
              }
            });
            break;
          case 'connected':
          case 'subscribed':
          case 'marked_read':
            // 这些消息主要用于调试，可以忽略
            break;
          case 'pong':
            // 心跳响应
            break;
          default:
            console.warn('未知的WebSocket消息类型:', data.type);
        }
      } catch (error) {
        console.error('解析WebSocket消息失败:', error);
      }
    };

    ws.onclose = () => {
      console.log('WebSocket连接关闭');
      wsConnected.value = false;
      ws = null;
      
      // 尝试重连
      if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
        reconnectAttempts++;
        console.log(`尝试重连WebSocket (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})...`);
        setTimeout(connectWebSocket, RECONNECT_DELAY);
      } else {
        wsError.value = '连接已断开，请刷新页面重试';
      }
    };

    ws.onerror = () => {
      // 连接异常（如后端重启窗口期）。状态与重连由 onclose 统一处理，
      // error 事件本身不携带可诊断信息，降级为 warn 避免控制台噪音
      console.warn('WebSocket连接异常，将自动重连');
      wsConnected.value = false;
    };

  } catch (error) {
    console.error('创建WebSocket连接失败:', error);
    wsError.value = '连接失败';
  }
}

// 断开WebSocket连接
export function disconnectWebSocket(): void {
  if (ws) {
    ws.close();
    ws = null;
    wsConnected.value = false;
  }
}

// 订阅通知频道
function subscribeToNotifications(): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  
  const message = {
    type: 'subscribe',
    channels: ['notifications', 'unread_count']
  };
  
  ws.send(JSON.stringify(message));
}

// 处理通知消息
function handleNotification(notification: Notification): void {
  // 调用所有注册的回调函数
  notificationCallbacks.forEach(callback => {
    try {
      callback(notification);
    } catch (error) {
      console.error('通知回调执行失败:', error);
    }
  });
}

// 处理未读数量消息
function handleUnreadCount(count: number): void {
  // 调用所有注册的回调函数
  unreadCountCallbacks.forEach(callback => {
    try {
      callback(count);
    } catch (error) {
      console.error('未读数量回调执行失败:', error);
    }
  });
}

// 注册通知回调
export function onNotification(callback: (notification: Notification) => void): () => void {
  notificationCallbacks.add(callback);
  
  // 返回取消注册的函数
  return () => {
    notificationCallbacks.delete(callback);
  };
}

// 注册未读数量回调
export function onUnreadCountChange(callback: (count: number) => void): () => void {
  unreadCountCallbacks.add(callback);
  
  // 返回取消注册的函数
  return () => {
    unreadCountCallbacks.delete(callback);
  };
}

// 注册目录变更回调（文档/空间增删移时触发）
export function onCatalogChange(
  callback: (spaceId: string, parentId: string | null) => void
): () => void {
  catalogChangeCallbacks.add(callback);
  return () => {
    catalogChangeCallbacks.delete(callback);
  };
}

// 注册文档元信息变更回调（标题/可见性/权限/字体等 PATCH 保存时触发）
export function onPageContentChange(
  callback: (pageId: string, revNo: number) => void
): () => void {
  pageContentChangeCallbacks.add(callback);
  return () => {
    pageContentChangeCallbacks.delete(callback);
  };
}

export function onPageMetaChange(callback: (pageId: string) => void): () => void {
  pageMetaChangeCallbacks.add(callback);
  return () => {
    pageMetaChangeCallbacks.delete(callback);
  };
}

// 标记通知为已读
export function markNotificationAsRead(notificationId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      reject(new Error('WebSocket未连接'));
      return;
    }
    
    const message = {
      type: 'mark_read',
      notificationId
    };
    
    ws.send(JSON.stringify(message));
    
    // 监听响应
    const timeout = setTimeout(() => {
      reject(new Error('请求超时'));
    }, 5000);
    
    const checkResponse = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'marked_read' && data.notificationId === notificationId) {
          clearTimeout(timeout);
          ws!.removeEventListener('message', checkResponse);
          resolve();
        }
      } catch (error) {
        // 忽略解析错误
      }
    };
    
    ws.addEventListener('message', checkResponse);
  });
}

// 发送心跳
export function sendPing(): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'ping' }));
  }
}

// 心跳定时器
let heartbeatInterval: number | null = null;

// 启动心跳
export function startHeartbeat(interval = 30000): void {
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
  }
  
  heartbeatInterval = window.setInterval(() => {
    if (wsConnected.value) {
      sendPing();
    } else {
      connectWebSocket();
    }
  }, interval);
}

// 停止心跳
export function stopHeartbeat(): void {
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
}

// 组件挂载时自动连接
if (typeof window !== 'undefined') {
  // 等待DOM加载完成
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', connectWebSocket);
  } else {
    connectWebSocket();
  }
  
  // 启动心跳
  startHeartbeat();
}

// 页面卸载时清理
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    disconnectWebSocket();
    stopHeartbeat();
  });
}