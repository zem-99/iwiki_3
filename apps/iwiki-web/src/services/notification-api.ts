import { apiUrl } from '@/config/api-base';
import { getToken } from './auth-token';
import type {
  Notification,
  NotificationFilters,
  NotificationResponse,
  UnreadCountResponse
} from '@/types/notification';

/** 通知接口统一响应结构：{ code, data, ... } */
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(apiUrl(path), { ...options, headers });
  const body = (await res.json().catch(() => ({}))) as T & { code?: number; msg?: string };
  if (!res.ok) {
    throw new Error(body.msg ?? `请求失败 (${res.status})`);
  }
  return body;
}

export class NotificationAPI {
  /**
   * 获取通知列表
   */
  static async getNotifications(filters: NotificationFilters = {}): Promise<NotificationResponse> {
    const params = new URLSearchParams();

    if (filters.type) {
      params.append('type', filters.type);
    }
    if (filters.limit) {
      params.append('limit', filters.limit.toString());
    }
    if (filters.offset) {
      params.append('offset', filters.offset.toString());
    }

    const queryString = params.toString();
    // apiUrl() 会自动追加 /api 前缀（开发走 Vite 代理，生产反代 /iwiki-api）
    const url = queryString ? `/notifications?${queryString}` : '/notifications';

    return await request<NotificationResponse>(url);
  }

  /**
   * 获取未读通知数量
   */
  static async getUnreadCount(): Promise<UnreadCountResponse> {
    return await request<UnreadCountResponse>('/notifications/unread-count');
  }

  /**
   * 标记通知为已读
   */
  static async markAsRead(notificationId: string): Promise<void> {
    await request(`/notifications/${notificationId}/read`, { method: 'PUT' });
  }

  /**
   * 批量标记通知为已读
   */
  static async markAllAsRead(type?: string): Promise<void> {
    const params = type ? `?type=${type}` : '';
    await request(`/notifications/read-all${params}`, { method: 'PUT' });
  }

  /**
   * 删除通知
   */
  static async deleteNotification(notificationId: string): Promise<void> {
    await request(`/notifications/${notificationId}`, { method: 'DELETE' });
  }

  /**
   * 删除所有通知
   */
  static async deleteAllNotifications(type?: string): Promise<void> {
    const params = type ? `?type=${type}` : '';
    await request(`/notifications${params}`, { method: 'DELETE' });
  }

  /**
   * 获取通知详情
   */
  static async getNotificationById(notificationId: string): Promise<{ code: number; data: Notification }> {
    return await request<{ code: number; data: Notification }>(`/notifications/${notificationId}`);
  }
}
