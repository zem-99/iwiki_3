/**
 * 通知系统核心接口定义
 * 提供完全解耦的接口契约
 */

/**
 * 通知数据接口
 */
export interface INotificationData {
  id?: string;
  user_id: string;
  type: string;
  /** 可选：由模板引擎按 type 渲染填充；模板缺失时由存储层兜底 */
  title?: string;
  content?: string;
  related_id?: string;
  related_type?: string;
  metadata?: Record<string, any>;
  priority?: NotificationPriority;
  expires_at?: string;
  status?: string;
}

/**
 * 通知接口
 */
export interface INotification extends INotificationData {
  id: string;
  is_read: number;
  created_at: string;
  read_at?: string;
  metadata?: Record<string, any>;
}

/**
 * 通知优先级枚举
 */
export enum NotificationPriority {
  LOW = 0,
  NORMAL = 1,
  HIGH = 2,
  URGENT = 3
}

/**
 * 通知状态枚举
 */
export enum NotificationStatus {
  CREATED = 'created',
  SENDING = 'sending',
  SENT = 'sent',
  FAILED = 'failed',
  RETRYING = 'retrying',
  EXPIRED = 'expired'
}

/**
 * 通知过滤器接口
 */
export interface INotificationFilters {
  user_id?: string;
  type?: string;
  priority?: NotificationPriority;
  status?: NotificationStatus;
  is_read?: boolean;
  limit?: number;
  offset?: number;
  start_date?: string;
  end_date?: string;
}

/**
 * 通知更新数据接口
 */
export interface INotificationUpdateData {
  is_read?: boolean;
  read_at?: string;
  status?: NotificationStatus;
  metadata?: Record<string, any>;
  error_message?: string;
}

/**
 * 通知发送器接口
 */
export interface INotificationSender {
  /**
   * 发送通知
   */
  send(userId: string, notification: INotification): Promise<void>;
  
  /**
   * 批量发送通知
   */
  sendBatch(userNotifications: Map<string, INotification>): Promise<void>;
  
  /**
   * 是否支持指定的通知类型
   */
  supports(type: string): boolean;
  
  /**
   * 发送器名称
   */
  getName(): string;
}

/**
 * 通知模板接口
 */
export interface INotificationTemplate {
  /**
   * 模板ID
   */
  id: string;
  
  /**
   * 模板类型
   */
  type: string;
  
  /**
   * 模板标题
   */
  titleTemplate: string;
  
  /**
   * 模板内容
   */
  contentTemplate: string;
  
  /**
   * 渲染模板
   */
  render(context: Record<string, any>): { title: string; content: string };
  
  /**
   * 验证上下文
   */
  validate(context: Record<string, any>): boolean;
}

/**
 * 通知存储接口
 */
export interface INotificationStorage {
  /**
   * 创建通知
   */
  create(data: INotificationData): Promise<string>;
  
  /**
   * 批量创建通知
   */
  createBatch(dataArray: INotificationData[]): Promise<string[]>;
  
  /**
   * 获取通知
   */
  getById(id: string, userId?: string): Promise<INotification | null>;
  
  /**
   * 获取通知列表
   */
  getMany(filters: INotificationFilters): Promise<INotification[]>;
  
  /**
   * 获取通知总数
   */
  count(filters: INotificationFilters): Promise<number>;
  
  /**
   * 更新通知
   */
  update(id: string, data: INotificationUpdateData, userId?: string): Promise<void>;
  
  /**
   * 删除通知
   */
  delete(id: string, userId?: string): Promise<void>;
  
  /**
   * 批量删除通知
   */
  deleteBatch(ids: string[], userId?: string): Promise<void>;
  
  /**
   * 获取未读数量
   */
  getUnreadCount(userId: string, type?: string): Promise<number>;
  
  /**
   * 标记已读
   */
  markAsRead(id: string, userId: string): Promise<void>;
  
  /**
   * 批量标记已读
   */
  markAllAsRead(userId: string, filters?: INotificationFilters): Promise<number>;
}

/**
 * 通知管理器接口
 */
export interface INotificationManager {
  /**
   * 创建通知
   */
  createNotification(data: INotificationData): Promise<string>;
  
  /**
   * 发送通知
   */
  sendNotification(userId: string, notificationId: string): Promise<void>;
  
  /**
   * 获取通知列表
   */
  getNotifications(filters: INotificationFilters): Promise<INotification[]>;
  
  /**
   * 获取通知详情
   */
  getNotificationById(id: string, userId?: string): Promise<INotification | null>;
  
  /**
   * 标记已读
   */
  markAsRead(id: string, userId: string): Promise<void>;
  
  /**
   * 批量标记已读
   */
  markAllAsRead(userId: string, filters?: INotificationFilters): Promise<number>;
  
  /**
   * 删除通知
   */
  deleteNotification(id: string, userId: string): Promise<void>;
  
  /**
   * 删除所有通知
   */
  deleteAllNotifications(userId: string, filters?: INotificationFilters): Promise<number>;
  
  /**
   * 获取未读数量
   */
  getUnreadCount(userId: string, type?: string): Promise<number>;
  
  /**
   * 注册发送器
   */
  registerSender(sender: INotificationSender): void;
  
  /**
   * 注册模板
   */
  registerTemplate(template: INotificationTemplate): void;
  
  /**
   * 渲染通知
   */
  renderNotification(type: string, context: Record<string, any>): Promise<{ title: string; content: string }>;
}

/**
 * 通知队列接口
 */
export interface INotificationQueue {
  /**
   * 添加到队列
   */
  add(task: INotificationTask): Promise<void>;
  
  /**
   * 获取下一个任务
   */
  getNext(): Promise<INotificationTask | null>;
  
  /**
   * 标记完成
   */
  complete(taskId: string): Promise<void>;
  
  /**
   * 标记失败
   */
  fail(taskId: string, error: Error): Promise<void>;
  
  /**
   * 获取队列统计
   */
  getStats(): Promise<INotificationQueueStats>;
}

/**
 * 通知任务接口
 */
export interface INotificationTask {
  id: string;
  userId: string;
  notificationId: string;
  notification: INotification;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  createdAt: string;
  priority: NotificationPriority;
}

/**
 * 队列统计接口
 */
export interface INotificationQueueStats {
  pending: number;
  processing: number;
  completed: number;
  failed: number;
}

/**
 * 通知钩子接口
 */
export interface INotificationHook {
  /**
   * 钩子名称
   */
  name: string;
  
  /**
   * 钩子类型
   */
  type: 'beforeCreate' | 'afterCreate' | 'beforeSend' | 'afterSend' | 'onError';
  
  /**
   * 执行钩子
   */
  execute(context: INotificationHookContext): Promise<void>;
}

/**
 * 钩子上下文接口
 */
export interface INotificationHookContext {
  notification?: INotification;
  notificationData?: INotificationData;
  error?: Error;
  userId?: string;
  sender?: INotificationSender;
  metadata?: Record<string, any>;
}

/**
 * 用户通知偏好接口
 */
export interface IUserNotificationPreferences {
  user_id: string;
  enabled_types: string[];
  disabled_types: string[];
  quiet_hours: {
    enabled: boolean;
    start_time: string;
    end_time: string;
  };
  notification_methods: {
    [type: string]: string[]; // ['websocket', 'email', 'sms']
  };
  daily_limit: number;
}

/**
 * 通知统计接口
 */
export interface INotificationStats {
  total: number;
  unread: number;
  byType: Record<string, number>;
  byPriority: Record<string, number>;
  recentActivity: {
    date: string;
    count: number;
  }[];
}

/**
 * 通知事件接口
 */
export interface INotificationEvent {
  type: 'created' | 'sent' | 'failed' | 'read' | 'deleted';
  notificationId: string;
  userId: string;
  timestamp: string;
  metadata?: Record<string, any>;
}