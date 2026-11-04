<template>
  <div class="notifications-view">
    <div class="page-header">
      <h1>通知中心</h1>
      <div class="header-actions">
        <button 
          v-if="unreadCount > 0" 
          class="mark-all-read-btn"
          @click="markAllAsRead"
        >
          全部标记为已读
        </button>
      </div>
    </div>
    
    <div class="filters">
      <div class="filter-group">
        <button 
          v-for="filter in filters" 
          :key="filter.value"
          class="filter-btn"
          :class="{ active: currentFilter === filter.value }"
          @click="currentFilter = filter.value"
        >
          {{ filter.label }}
          <span v-if="filter.count && filter.count > 0" class="filter-count">
            {{ filter.count }}
          </span>
        </button>
      </div>
    </div>
    
    <div v-if="loading" class="loading-state">
      <div class="loading-spinner"></div>
      <p>加载中...</p>
    </div>
    
    <div v-else-if="filteredNotifications.length === 0" class="empty-state">
      <div class="empty-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
          <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
        </svg>
      </div>
      <h3>暂无通知</h3>
      <p>{{ currentFilter === 'unread' ? '没有未读通知' : '没有通知记录' }}</p>
    </div>
    
    <div v-else class="notifications-list">
      <div 
        v-for="notification in filteredNotifications" 
        :key="notification.id"
        class="notification-item"
        :class="{ 'unread': notification.isRead === 0 }"
      >
        <div class="notification-icon">
          <svg 
            :viewBox="getNotificationIcon(notification.type)" 
            fill="none" 
            stroke="currentColor" 
            stroke-width="2"
          >
            <path :d="getNotificationIcon(notification.type)"></path>
          </svg>
        </div>
        
        <div class="notification-content">
          <div class="notification-header">
            <h4 class="notification-title">{{ decodeHtmlEntities(notification.title) }}</h4>
            <span class="notification-time">{{ formatTime(notification.createdAt) }}</span>
          </div>
          
          <p class="notification-text">{{ decodeHtmlEntities(notification.content) }}</p>
          
          <div v-if="displayMeta(notification).length" class="notification-meta">
            <span 
              v-for="entry in displayMeta(notification)" 
              :key="entry.key"
              class="meta-tag"
            >
              {{ entry.label }}: {{ decodeHtmlEntities(entry.value) }}
            </span>
          </div>
          
          <div class="notification-actions">
            <template v-if="isPendingAccessRequest(notification)">
              <button
                class="access-btn approve"
                :disabled="actingId === notification.id"
                @click="handleAccessRequest(notification, true)"
              >
                允许
              </button>
              <button
                class="access-btn reject"
                :disabled="actingId === notification.id"
                @click="handleAccessRequest(notification, false)"
              >
                拒绝
              </button>
            </template>
            <button 
              v-else-if="notification.isRead === 0"
              class="mark-read-btn"
              @click="markAsRead(notification.id)"
            >
              标记为已读
            </button>
          </div>
        </div>
      </div>
    </div>
    
    <div v-if="hasMore" class="load-more">
      <button 
        class="load-more-btn"
        @click="loadMore"
        :disabled="loadingMore"
      >
        {{ loadingMore ? '加载中...' : '加载更多' }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { NotificationAPI } from '@/services/notification-api';
import { api } from '@/services/api';
import { onNotification, onUnreadCountChange } from '@/services/websocket-client';
import { useWikiStore } from '@/stores/wiki';
import { decodeHtmlEntities } from '@/utils/html-entity';
import type { Notification } from '@/types/notification';

/** 视图使用的通知行（由后端 snake_case 映射为 camelCase） */
interface NotificationRow {
  id: string;
  type: string;
  title: string;
  content: string;
  relatedId?: string;
  relatedType?: string;
  isRead: number;
  createdAt: string;
  readAt?: string;
  metadata?: Record<string, any>;
}

function toRow(n: Notification): NotificationRow {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    content: n.content,
    relatedId: n.related_id,
    relatedType: n.related_type,
    isRead: n.is_read,
    createdAt: n.created_at,
    readAt: n.read_at,
    metadata: n.metadata
  };
}

const PAGE_SIZE = 20;

const wiki = useWikiStore();

const loading = ref(true);
const loadingMore = ref(false);
const notifications = ref<NotificationRow[]>([]);
const unreadCount = ref(0);
const currentFilter = ref('all');
const currentPage = ref(0);
const hasMore = ref(true);
/** 正在处理的访问申请通知 id（禁用按钮防重复点击） */
const actingId = ref('');

/** metadata 展示：隐藏内部 id 字段，友好化标签 */
const META_LABELS: Record<string, string> = {
  requester_name: '申请人',
  page_title: '文档',
  request_message: '留言',
  request_type: '类型'
};
const HIDDEN_META = new Set(['access_request_id', 'requester_id', 'page_id', 'path']);
const displayMeta = (n: NotificationRow) => {
  if (!n.metadata) return [];
  return Object.entries(n.metadata)
    .filter(([key, value]) => !HIDDEN_META.has(key) && value !== '' && value != null)
    .map(([key, value]) => ({
      key,
      label: META_LABELS[key] ?? key,
      value: key === 'request_type' ? (value === 'edit' ? '编辑' : '查看') : String(value)
    }));
};

/** 是否为「待审批的访问申请」通知（metadata 里带 access_request_id） */
const isPendingAccessRequest = (n: NotificationRow): boolean =>
  n.type === 'access_request' && Boolean(n.metadata?.access_request_id);

/** 就地允许 / 拒绝访问申请 */
const handleAccessRequest = async (n: NotificationRow, approve: boolean) => {
  const requestId = n.metadata?.access_request_id as string | undefined;
  if (!requestId || actingId.value) return;
  actingId.value = n.id;
  try {
    if (approve) {
      await api.approveAccessRequest(requestId);
    } else {
      await api.rejectAccessRequest(requestId);
    }
    // 处理完成：就地更新为结果态（不再残留「允许/拒绝」），并标记已读
    const resultText = approve
      ? `您已通过 ${n.metadata?.requester_name ?? '对方'} 的申请：${n.metadata?.page_title ?? ''}`
      : `您已拒绝 ${n.metadata?.requester_name ?? '对方'} 的申请：${n.metadata?.page_title ?? ''}`;
    for (const item of notifications.value) {
      if (item.metadata?.access_request_id === requestId || item.id === n.id) {
        item.type = 'access_request_handled';
        item.title = '审批结果';
        item.content = resultText;
        item.isRead = 1;
      }
    }
    await NotificationAPI.markAsRead(n.id).catch(() => {});
    try {
      const res = await NotificationAPI.getUnreadCount();
      if (res.code === 0) unreadCount.value = res.data.count;
    } catch {
      /* 未读数刷新失败不影响主流程 */
    }
    // 审批落库后立即刷新权限：本端协作者列表即时更新，申请人端由 WS 通知触发刷新
    const pageId = (n.relatedId as string) || (n.metadata?.page_id as string) || '';
    await wiki.refreshPermissions(pageId || undefined);
  } catch (e) {
    console.error('处理访问申请失败:', e);
  } finally {
    actingId.value = '';
  }
};

/**
 * 兼容旧通知：部分历史 access_request 通知的 metadata 里没有 access_request_id，
 * 用「待我审批」列表按页面 + 申请人回填，保证「允许/拒绝」按钮始终可用。
 */
async function enrichAccessRequestIds() {
  const accessNotifs = notifications.value.filter((n) => n.type === 'access_request');
  if (!accessNotifs.length) return;
  try {
    const { requests } = await api.getPendingApprovals();
    const pendingIds = new Set(requests.map((r) => r.id));
    for (const n of accessNotifs) {
      const existingId = n.metadata?.access_request_id as string | undefined;
      if (existingId) {
        // 已有申请 id 但不在待审批列表：该申请已处理，收起「允许/拒绝」
        if (!pendingIds.has(existingId)) {
          n.type = 'access_request_handled';
          n.title = '审批结果';
          n.content = `该申请已处理：${n.metadata?.page_title ?? ''}`;
          n.isRead = 1;
        }
        continue;
      }
      const requesterId = n.metadata?.requester_id;
      const match = requests.find(
        (r) => r.pageId === n.relatedId && (!requesterId || r.userId === requesterId)
      );
      if (match) {
        n.metadata = {
          ...(n.metadata || {}),
          access_request_id: match.id,
          request_type: n.metadata?.request_type ?? match.type,
        };
      }
    }
  } catch (e) {
    console.error('回填访问申请通知失败:', e);
  }
}

const filters = computed(() => [
  { label: '全部', value: 'all', count: notifications.value.length },
  { label: '未读', value: 'unread', count: notifications.value.filter(n => n.isRead === 0).length }
]);

const filteredNotifications = computed(() => {
  if (currentFilter.value === 'unread') {
    return notifications.value.filter(n => n.isRead === 0);
  }
  return notifications.value;
});

let offNotification: (() => void) | null = null;
let offUnreadCount: (() => void) | null = null;

// 初始化
onMounted(() => {
  // 实时新通知（websocket-client，经 Vite /ws 代理连到 API）
  offNotification = onNotification((n) => {
    notifications.value.unshift(toRow(n));
    unreadCount.value++;
    void enrichAccessRequestIds();
    // 收到授权结果通知：刷新权限，申请人无需刷新页面即可获得编辑/查看权限
    if (n.type === 'access_granted' || n.type === 'access_rejected') {
      const pageId = (n.related_id as string) || (n.metadata?.page_id as string) || '';
      void wiki.refreshPermissions(pageId || undefined);
    }
  });

  // 实时未读数推送
  offUnreadCount = onUnreadCountChange((count) => {
    unreadCount.value = count;
  });

  // 请求初始通知数据
  loadNotifications();
});

// 组件卸载时取消订阅
onUnmounted(() => {
  offNotification?.();
  offUnreadCount?.();
});

// 加载通知数据
const loadNotifications = async () => {
  loading.value = true;
  currentPage.value = 0;
  hasMore.value = true;

  try {
    const res = await NotificationAPI.getNotifications({ limit: PAGE_SIZE, offset: 0 });
    notifications.value = (res.data || []).map(toRow);
    hasMore.value = notifications.value.length < (res.pagination?.total ?? notifications.value.length);
    await enrichAccessRequestIds();
  } catch (e) {
    console.error('加载通知失败:', e);
  } finally {
    loading.value = false;
  }
};

// 加载更多
const loadMore = async () => {
  if (loadingMore.value || !hasMore.value) return;

  loadingMore.value = true;
  const nextPage = currentPage.value + 1;

  try {
    const res = await NotificationAPI.getNotifications({
      limit: PAGE_SIZE,
      offset: nextPage * PAGE_SIZE
    });
    const rows = (res.data || []).map(toRow);
    notifications.value.push(...rows);
    currentPage.value = nextPage;
    hasMore.value = notifications.value.length < (res.pagination?.total ?? notifications.value.length);
  } catch (e) {
    console.error('加载更多通知失败:', e);
  } finally {
    loadingMore.value = false;
  }
};

// 标记单个通知为已读
const markAsRead = async (notificationId: string) => {
  try {
    await NotificationAPI.markAsRead(notificationId);
    const n = notifications.value.find((item) => item.id === notificationId);
    if (n && n.isRead === 0) {
      n.isRead = 1;
      n.readAt = new Date().toISOString();
      unreadCount.value = Math.max(0, unreadCount.value - 1);
    }
  } catch (e) {
    console.error('标记已读失败:', e);
  }
};

// 标记所有通知为已读
const markAllAsRead = async () => {
  try {
    await NotificationAPI.markAllAsRead();
    notifications.value.forEach((n) => {
      n.isRead = 1;
      n.readAt = n.readAt || new Date().toISOString();
    });
    unreadCount.value = 0;
  } catch (e) {
    console.error('全部标记已读失败:', e);
  }
};

// 格式化时间
const formatTime = (timestamp: string) => {
  const date = new Date(timestamp);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  
  // 小于1分钟
  if (diff < 60000) return '刚刚';
  
  // 小于1小时
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  
  // 小于1天
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  
  // 小于7天
  if (diff < 604800000) return `${Math.floor(diff / 86400000)} 天前`;
  
  // 显示日期
  return date.toLocaleDateString();
};

// 获取通知图标
const getNotificationIcon = (type: string) => {
  switch (type) {
    case 'permission_change':
      return 'M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z';
    case 'comment':
      return 'M17 8h2a2 2 0 012 2v6a2 2 0 01-2 2h-2v4l-4-4H9a1.994 1.994 0 01-1.414-.586m0 0L11 14h4a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2v4l.586-.586z';
    case 'code_wiki_complete':
      return 'M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4';
    case 'page_edit':
      return 'M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z';
    case 'access_request':
      return 'M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z';
    case 'team_invite':
    case 'team_join_result':
      return 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zm10-3v6m3-3h-6';
    case 'team_join_request':
      return 'M9 11a4 4 0 100-8 4 4 0 000 8zm7 10v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75M21 21v-2a4 4 0 00-3-3.87';
    default:
      return 'M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9';
  }
};
</script>

<style scoped>
.notifications-view {
  max-width: 800px;
  margin: 0 auto;
  padding: 24px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 24px;
}

.page-header h1 {
  margin: 0;
  font-size: 28px;
  font-weight: 600;
  color: var(--iwiki-fg);
}

.header-actions {
  display: flex;
  gap: 12px;
}

.mark-all-read-btn {
  background: var(--iwiki-primary);
  color: white;
  border: none;
  padding: 8px 16px;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.2s;
}

.mark-all-read-btn:hover {
  background-color: var(--iwiki-primary-hover);
}

.filters {
  display: flex;
  gap: 8px;
  margin-bottom: 24px;
  border-bottom: 1px solid var(--iwiki-border-subtle);
  padding-bottom: 12px;
}

.filter-btn {
  background: none;
  border: none;
  padding: 8px 16px;
  border-radius: 6px;
  font-size: 14px;
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  gap: 6px;
}

.filter-btn:hover {
  color: var(--iwiki-fg);
  background-color: var(--iwiki-muted);
}

.filter-btn.active {
  color: var(--iwiki-primary);
  background-color: var(--iwiki-primary-soft);
}

.filter-count {
  background-color: var(--iwiki-border-subtle);
  color: var(--iwiki-fg);
  font-size: 12px;
  padding: 2px 6px;
  border-radius: 12px;
  min-width: 20px;
  text-align: center;
}

.filter-btn.active .filter-count {
  background-color: var(--iwiki-primary);
  color: white;
}

.loading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px;
  color: var(--iwiki-muted-fg);
}

.loading-spinner {
  width: 40px;
  height: 40px;
  border: 3px solid var(--iwiki-border-subtle);
  border-top-color: var(--iwiki-primary);
  border-radius: 50%;
  animation: spin 1s linear infinite;
  margin-bottom: 16px;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px;
  text-align: center;
  color: var(--iwiki-muted-fg);
}

.empty-icon {
  width: 64px;
  height: 64px;
  margin-bottom: 16px;
  color: var(--iwiki-border-strong);
}

.empty-state h3 {
  margin: 0 0 8px 0;
  font-size: 18px;
  font-weight: 500;
  color: var(--iwiki-fg);
}

.empty-state p {
  margin: 0;
  font-size: 14px;
}

.notifications-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.notification-item {
  display: flex;
  gap: 16px;
  padding: 16px;
  background: white;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  transition: all 0.2s;
  cursor: pointer;
}

.notification-item:hover {
  border-color: var(--iwiki-border-strong);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
}

.notification-item.unread {
  background-color: var(--iwiki-primary-soft);
  border-color: var(--iwiki-primary);
}

.notification-icon {
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  color: var(--iwiki-primary);
  background-color: var(--iwiki-primary-soft);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.notification-content {
  flex: 1;
  min-width: 0;
}

.notification-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 8px;
}

.notification-title {
  margin: 0;
  font-size: 16px;
  font-weight: 500;
  color: var(--iwiki-fg);
}

.notification-time {
  font-size: 12px;
  color: var(--iwiki-muted-fg);
  white-space: nowrap;
}

.notification-text {
  margin: 0 0 12px 0;
  font-size: 14px;
  color: var(--iwiki-fg-secondary);
  line-height: 1.5;
}

.notification-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.meta-tag {
  background-color: var(--iwiki-muted);
  color: var(--iwiki-fg);
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 4px;
}

.notification-actions {
  display: flex;
  justify-content: flex-end;
}

.access-btn {
  border: none;
  padding: 6px 12px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.2s, border-color 0.2s;
}

.access-btn + .access-btn {
  margin-left: 8px;
}

.access-btn.approve {
  background: var(--iwiki-primary);
  color: #fff;
}

.access-btn.approve:hover:not(:disabled) {
  background: var(--iwiki-primary-hover);
}

.access-btn.reject {
  background: #fff;
  color: #ff4d4f;
  border: 1px solid #ffccc7;
}

.access-btn.reject:hover:not(:disabled) {
  background: #fff1f0;
}

.access-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* 触屏：审批/已读按钮提到可用触点 */
@media (hover: none) and (pointer: coarse) {
  .access-btn,
  .mark-read-btn { padding: 10px 14px; min-height: 2.25rem; }
}

.mark-read-btn {
  background: var(--iwiki-success);
  color: white;
  border: none;
  padding: 6px 12px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.2s;
}

.mark-read-btn:hover {
  background-color: #059669;
}

.load-more {
  display: flex;
  justify-content: center;
  margin-top: 24px;
}

.load-more-btn {
  background: white;
  color: var(--iwiki-primary);
  border: 1px solid var(--iwiki-primary);
  padding: 8px 16px;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
}

.load-more-btn:hover:not(:disabled) {
  background-color: var(--iwiki-primary-soft);
}

.load-more-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>