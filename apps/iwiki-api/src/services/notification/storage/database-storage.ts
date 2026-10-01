/**
 * 数据库存储实现
 * 完全解耦的数据库操作层
 */

import { db } from '../../../db/init.js';
import { nanoid } from 'nanoid';
import {
  INotificationStorage,
  INotification,
  INotificationData,
  INotificationUpdateData,
  INotificationFilters,
  NotificationPriority,
  NotificationStatus
} from '../interfaces.js';

export class DatabaseNotificationStorage implements INotificationStorage {
  
  /**
   * 创建通知
   */
  async create(data: INotificationData): Promise<string> {
    const id = data.id || nanoid();
    const now = new Date().toISOString();
    
    const stmt = db.prepare(`
      INSERT INTO notifications (
        id, user_id, type, title, content, 
        related_id, related_type, created_at, metadata,
        priority, expires_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    
    stmt.run(
      id,
      data.user_id,
      data.type,
      data.title ?? '',
      data.content ?? '',
      data.related_id || null,
      data.related_type || null,
      now,
      data.metadata ? JSON.stringify(data.metadata) : null,
      data.priority ?? NotificationPriority.NORMAL,
      data.expires_at || null,
      NotificationStatus.CREATED
    );
    
    return id;
  }
  
  /**
   * 批量创建通知
   */
  async createBatch(dataArray: INotificationData[]): Promise<string[]> {
    const ids = dataArray.map(data => data.id || nanoid());
    const now = new Date().toISOString();
    
    const stmt = db.prepare(`
      INSERT INTO notifications (
        id, user_id, type, title, content, 
        related_id, related_type, created_at, metadata,
        priority, expires_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    
    const tx = db.transaction(() => {
      for (let i = 0; i < dataArray.length; i++) {
        const data = dataArray[i];
        stmt.run(
          ids[i],
          data.user_id,
          data.type,
          data.title ?? '',
          data.content ?? '',
          data.related_id || null,
          data.related_type || null,
          now,
          data.metadata ? JSON.stringify(data.metadata) : null,
          data.priority ?? NotificationPriority.NORMAL,
          data.expires_at || null,
          NotificationStatus.CREATED
        );
      }
    });
    
    try {
      tx();
      return ids;
    } catch (error) {
      console.error('批量创建通知失败:', error);
      throw new Error('批量创建通知失败');
    }
  }
  
  /**
   * 获取通知
   */
  async getById(id: string, userId?: string): Promise<INotification | null> {
    let query = 'SELECT * FROM notifications WHERE id = ?';
    const params: any[] = [id];
    
    if (userId) {
      query += ' AND user_id = ?';
      params.push(userId);
    }
    
    const row = db.prepare(query).get(...params) as any;
    
    if (!row) {
      return null;
    }
    
    return this.mapRowToNotification(row);
  }
  
  /**
   * 获取通知列表
   */
  async getMany(filters: INotificationFilters): Promise<INotification[]> {
    let query = 'SELECT * FROM notifications WHERE 1=1';
    const params: any[] = [];
    
    // 用户过滤
    if (filters.user_id) {
      query += ' AND user_id = ?';
      params.push(filters.user_id);
    }
    
    // 类型过滤
    if (filters.type) {
      query += ' AND type = ?';
      params.push(filters.type);
    }
    
    // 优先级过滤
    if (filters.priority !== undefined) {
      query += ' AND priority = ?';
      params.push(filters.priority);
    }
    
    // 状态过滤
    if (filters.status) {
      query += ' AND status = ?';
      params.push(filters.status);
    }
    
    // 已读状态过滤
    if (filters.is_read !== undefined) {
      query += ' AND is_read = ?';
      params.push(filters.is_read ? 1 : 0);
    }
    
    // 时间范围过滤
    if (filters.start_date) {
      query += ' AND created_at >= ?';
      params.push(filters.start_date);
    }
    
    if (filters.end_date) {
      query += ' AND created_at <= ?';
      params.push(filters.end_date);
    }
    
    // 排序和分页
    query += ' ORDER BY priority DESC, created_at DESC';
    
    if (filters.limit) {
      query += ' LIMIT ?';
      params.push(filters.limit);
      
      if (filters.offset) {
        query += ' OFFSET ?';
        params.push(filters.offset);
      }
    }
    
    const rows = db.prepare(query).all(...params) as any[];
    return rows.map(row => this.mapRowToNotification(row));
  }
  
  /**
   * 获取通知总数
   */
  async count(filters: INotificationFilters): Promise<number> {
    let query = 'SELECT COUNT(*) as count FROM notifications WHERE 1=1';
    const params: any[] = [];
    
    // 应用相同的过滤条件
    if (filters.user_id) {
      query += ' AND user_id = ?';
      params.push(filters.user_id);
    }
    
    if (filters.type) {
      query += ' AND type = ?';
      params.push(filters.type);
    }
    
    if (filters.priority !== undefined) {
      query += ' AND priority = ?';
      params.push(filters.priority);
    }
    
    if (filters.status) {
      query += ' AND status = ?';
      params.push(filters.status);
    }
    
    if (filters.is_read !== undefined) {
      query += ' AND is_read = ?';
      params.push(filters.is_read ? 1 : 0);
    }
    
    if (filters.start_date) {
      query += ' AND created_at >= ?';
      params.push(filters.start_date);
    }
    
    if (filters.end_date) {
      query += ' AND created_at <= ?';
      params.push(filters.end_date);
    }
    
    const row = db.prepare(query).get(...params) as { count: number };
    return row.count;
  }
  
  /**
   * 更新通知
   */
  async update(id: string, data: INotificationUpdateData, userId?: string): Promise<void> {
    const now = new Date().toISOString();
    const updates: string[] = [];
    const params: any[] = [];
    
    if (data.is_read !== undefined) {
      updates.push('is_read = ?');
      params.push(data.is_read ? 1 : 0);
    }
    
    if (data.read_at !== undefined) {
      updates.push('read_at = ?');
      params.push(data.read_at);
    }
    
    if (data.status) {
      updates.push('status = ?');
      params.push(data.status);
    }
    
    if (data.metadata !== undefined) {
      updates.push('metadata = ?');
      params.push(JSON.stringify(data.metadata));
    }
    
    if (data.error_message !== undefined) {
      updates.push('error_message = ?');
      params.push(data.error_message);
    }
    
    if (updates.length === 0) {
      return; // 没有需要更新的字段
    }
    
    updates.push('updated_at = ?');
    params.push(now);
    params.push(id);
    
    if (userId) {
      updates.push('AND user_id = ?');
      params.push(userId);
    }
    
    const query = `UPDATE notifications SET ${updates.join(', ')} WHERE id = ?`;
    db.prepare(query).run(...params);
  }
  
  /**
   * 删除通知
   */
  async delete(id: string, userId?: string): Promise<void> {
    let query = 'DELETE FROM notifications WHERE id = ?';
    const params: any[] = [id];
    
    if (userId) {
      query += ' AND user_id = ?';
      params.push(userId);
    }
    
    db.prepare(query).run(...params);
  }
  
  /**
   * 批量删除通知
   */
  async deleteBatch(ids: string[], userId?: string): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    
    const placeholders = ids.map(() => '?').join(',');
    let query = `DELETE FROM notifications WHERE id IN (${placeholders})`;
    const params = [...ids];
    
    if (userId) {
      query += ' AND user_id = ?';
      params.push(userId);
    }
    
    db.prepare(query).run(...params);
  }
  
  /**
   * 获取未读数量
   */
  async getUnreadCount(userId: string, type?: string): Promise<number> {
    let query = 'SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0';
    const params: any[] = [userId];
    
    if (type) {
      query += ' AND type = ?';
      params.push(type);
    }
    
    const row = db.prepare(query).get(...params) as { count: number };
    return row.count;
  }
  
  /**
   * 标记已读
   */
  async markAsRead(id: string, userId: string): Promise<void> {
    const now = new Date().toISOString();
    
    const query = `
      UPDATE notifications 
      SET is_read = 1, read_at = ?, updated_at = ? 
      WHERE id = ? AND user_id = ?
    `;
    
    db.prepare(query).run(now, now, id, userId);
  }
  
  /**
   * 批量标记已读
   */
  async markAllAsRead(userId: string, filters?: INotificationFilters): Promise<number> {
    const now = new Date().toISOString();
    
    let query = `
      UPDATE notifications 
      SET is_read = 1, read_at = ?, updated_at = ? 
      WHERE user_id = ? AND is_read = 0
    `;
    const params: any[] = [now, now, userId];
    
    if (filters?.type) {
      query += ' AND type = ?';
      params.push(filters.type);
    }
    
    if (filters?.start_date) {
      query += ' AND created_at >= ?';
      params.push(filters.start_date);
    }
    
    if (filters?.end_date) {
      query += ' AND created_at <= ?';
      params.push(filters.end_date);
    }
    
    const result = db.prepare(query).run(...params);
    return result.changes;
  }
  
  /**
   * 映射数据库行到通知对象
   */
  private mapRowToNotification(row: any): INotification {
    return {
      id: row.id,
      user_id: row.user_id,
      type: row.type,
      title: row.title,
      content: row.content,
      related_id: row.related_id,
      related_type: row.related_type,
      is_read: row.is_read,
      created_at: row.created_at,
      read_at: row.read_at,
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
      priority: row.priority,
      expires_at: row.expires_at,
      status: row.status
    };
  }
}