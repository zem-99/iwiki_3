<template>
  <div class="notification-bell">
    <!-- 通知图标 -->
    <div
      class="bell-icon"
      :class="{ 'has-unread': unreadCount > 0 }"
      role="button"
      tabindex="0"
      aria-label="通知"
      @click="toggleDropdown"
      @keydown.enter="toggleDropdown"
    >
      <svg 
        xmlns="http://www.w3.org/2000/svg" 
        width="20" 
        height="20" 
        viewBox="0 0 24 24" 
        fill="none" 
        stroke="currentColor" 
        stroke-width="2" 
        stroke-linecap="round" 
        stroke-linejoin="round"
      >
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
        <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
      </svg>
      <!-- 未读数量标记 -->
      <span v-if="unreadCount > 0" class="unread-badge">{{ unreadCount }}</span>
    </div>

    <!-- 通知下拉菜单 -->
    <div 
      v-if="showDropdown" 
      class="notification-dropdown"
      @click.stop
    >
      <div class="dropdown-header">
        <h3>通知</h3>
        <div class="dropdown-actions">
          <button 
            v-if="hasUnreadNotifications"
            @click="markAllAsRead"
            class="btn-text"
          >
            全部标记已读
          </button>
          <button 
            @click="clearAllNotifications"
            class="btn-text danger"
          >
            清空
          </button>
        </div>
      </div>

      <div class="notification-list">
        <div v-if="loading" class="loading">
          加载中...
        </div>
        
        <div v-else-if="notifications.length === 0" class="empty">
          <div class="empty-icon">
            <svg 
              xmlns="http://www.w3.org/2000/svg" 
              width="48" 
              height="48" 
              viewBox="0 0 24 24" 
              fill="none" 
              stroke="currentColor" 
              stroke-width="2" 
              stroke-linecap="round" 
              stroke-linejoin="round"
            >
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
              <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
            </svg>
          </div>
          <p>暂无通知</p>
        </div>

        <template v-else>
        <div v-for="group in groupedNotifications" :key="group.label" class="notification-group">
          <p class="notification-group-label">{{ group.label }}</p>
          <div
            class="notification-item"
            :class="{ 'unread': !notification.is_read }"
            v-for="notification in group.items"
            :key="notification.id"
            @click="markAsRead(notification.id)"
          >
          <div class="notification-content">
            <div class="notification-title">{{ decodeHtmlEntities(notification.title) }}</div>
            <div class="notification-text">{{ decodeHtmlEntities(notification.content) }}</div>
            <div class="notification-time">{{ formatTime(notification.created_at) }}</div>
          </div>
          <div
            v-if="isPendingAccessRequest(notification)"
            class="notification-actions"
            @click.stop
          >
            <button
              class="btn-approve"
              :disabled="actingId === notification.id"
              @click="handleAccessRequest(notification, true)"
            >
              允许
            </button>
            <button
              class="btn-reject"
              :disabled="actingId === notification.id"
              @click="handleAccessRequest(notification, false)"
            >
              拒绝
            </button>
          </div>
        </div>
        </div>
      </template>
      </div>

      <div v-if="hasMoreNotifications" class="dropdown-footer">
        <button 
          @click="loadMore"
          class="btn-load-more"
        >
          加载更多
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { NotificationAPI } from '@/services/notification-api';
import { api } from '@/services/api';
import { onNotification, onUnreadCountChange, wsConnected } from '@/services/websocket-client';
import { useWikiStore } from '@/stores/wiki';
import { decodeHtmlEntities } from '@/utils/html-entity';
import type { Notification } from '@/types/notification';

const props = defineProps<{
  // 可以添加props
}>();

const emit = defineEmits<{
  // 可以添加事件
}>();

const wiki = useWikiStore();

// 响应式数据
const showDropdown = ref(false);
const loading = ref(false);
const notifications = ref<Notification[]>([]);
const unreadCount = ref(0);
const pagination = ref({
  limit: 20,
  offset: 0,
  total: 0
});
const hasMoreNotifications = ref(false);
/** 正在处理的访问申请通知 id（禁用按钮防重复点击） */
const actingId = ref('');

// 计算属性
const hasUnreadNotifications = computed(() => unreadCount.value > 0);

/** 通知按时间段分组：今天 / 昨天 / 本周 / 更早，便于扫读 */
const groupedNotifications = computed(() => {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86400000;
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  weekStart.setDate(weekStart.getDate() - (now.getDay() + 6) % 7);
  const startOfWeek = weekStart.getTime();
  const buckets: { label: string; items: Notification[] }[] = [
    { label: '今天', items: [] },
    { label: '昨天', items: [] },
    { label: '本周', items: [] },
    { label: '更早', items: [] },
  ];
  for (const n of notifications.value) {
    const t = new Date(n.created_at).getTime();
    if (t >= startOfToday) buckets[0].items.push(n);
    else if (t >= startOfYesterday) buckets[1].items.push(n);
    else if (t >= startOfWeek) buckets[2].items.push(n);
    else buckets[3].items.push(n);
  }
  return buckets.filter((b) => b.items.length > 0);
});

/** 是否为「待审批的访问申请」通知（metadata 里带 access_request_id） */
const isPendingAccessRequest = (notification: Notification): boolean =>
  notification.type === 'access_request' && Boolean(notification.metadata?.access_request_id);

/** 就地允许 / 拒绝访问申请 */
const handleAccessRequest = async (notification: Notification, approve: boolean) => {
  const requestId = notification.metadata?.access_request_id as string | undefined;
  if (!requestId || actingId.value) return;
  actingId.value = notification.id;
  try {
    if (approve) {
      await api.approveAccessRequest(requestId);
    } else {
      await api.rejectAccessRequest(requestId);
    }
    // 处理完成：就地更新为结果态（不再残留「允许/拒绝」），并标记已读
    const resultText = approve
      ? `您已通过 ${notification.metadata?.requester_name ?? '对方'} 的申请：${notification.metadata?.page_title ?? ''}`
      : `您已拒绝 ${notification.metadata?.requester_name ?? '对方'} 的申请：${notification.metadata?.page_title ?? ''}`;
    for (const item of notifications.value) {
      if (item.metadata?.access_request_id === requestId || item.id === notification.id) {
        item.type = 'access_request_handled';
        item.title = '审批结果';
        item.content = resultText;
        item.is_read = 1;
      }
    }
    await NotificationAPI.markAsRead(notification.id).catch(() => {});
    await updateUnreadCount();
    // 审批落库后立即刷新权限：本端协作者列表即时更新，申请人端由 WS 通知触发刷新
    const pageId =
      (notification.related_id as string) || (notification.metadata?.page_id as string) || '';
    await wiki.refreshPermissions(pageId || undefined);
  } catch (error) {
    console.error('处理访问申请失败:', error);
  } finally {
    actingId.value = '';
  }
};

/**
 * 兼容旧通知：部分历史 access_request 通知的 metadata 里没有 access_request_id，
 * 用「待我审批」列表按页面 + 申请人回填，保证「允许/拒绝」按钮始终可用。
 */
const enrichAccessRequestIds = async () => {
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
          n.is_read = 1;
        }
        continue;
      }
      const requesterId = n.metadata?.requester_id;
      const match = requests.find(
        (r) => r.pageId === n.related_id && (!requesterId || r.userId === requesterId)
      );
      if (match) {
        n.metadata = {
          ...(n.metadata || {}),
          access_request_id: match.id,
          request_type: n.metadata?.request_type ?? match.type,
        };
      }
    }
  } catch (error) {
    console.error('回填访问申请通知失败:', error);
  }
};

// 方法
const toggleDropdown = () => {
  showDropdown.value = !showDropdown.value;
  // 每次打开都拉取最新列表，避免在通知中心处理完审批后这里仍显示旧状态
  if (showDropdown.value) {
    loadNotifications();
  }
};

const loadNotifications = async (append = false) => {
  if (loading.value) return;
  const offset = append ? pagination.value.offset + pagination.value.limit : 0;
  loading.value = true;
  try {
    const response = await NotificationAPI.getNotifications({
      limit: pagination.value.limit,
      offset
    });

    if (response.code === 0) {
      const items = append ? [...notifications.value, ...response.data] : response.data;
      notifications.value = [...new Map(items.map((item) => [item.id, item])).values()];
      pagination.value = {
        ...pagination.value,
        offset,
        total: response.pagination?.total || 0
      };
      hasMoreNotifications.value = offset + pagination.value.limit < pagination.value.total;
      await enrichAccessRequestIds();
    }
  } catch (error) {
    console.error('加载通知失败:', error);
  } finally {
    loading.value = false;
  }
};

const loadMore = async () => {
  if (loading.value || !hasMoreNotifications.value) return;
  
  await loadNotifications(true);
};

const markAsRead = async (notificationId: string) => {
  try {
    await NotificationAPI.markAsRead(notificationId);
    // 更新本地状态
    const notification = notifications.value.find(n => n.id === notificationId);
    if (notification) {
      notification.is_read = 1;
    }
    // 更新未读数量
    await updateUnreadCount();
  } catch (error) {
    console.error('标记已读失败:', error);
  }
};

const markAllAsRead = async () => {
  try {
    await NotificationAPI.markAllAsRead();
    // 更新本地状态
    notifications.value.forEach(n => n.is_read = 1);
    // 更新未读数量
    await updateUnreadCount();
  } catch (error) {
    console.error('批量标记已读失败:', error);
  }
};

const clearAllNotifications = async () => {
  try {
    await NotificationAPI.deleteAllNotifications();
    // 清空本地数据
    notifications.value = [];
    pagination.value.total = 0;
    hasMoreNotifications.value = false;
    // 更新未读数量
    await updateUnreadCount();
  } catch (error) {
    console.error('清空通知失败:', error);
  }
};

const updateUnreadCount = async () => {
  try {
    const response = await NotificationAPI.getUnreadCount();
    if (response.code === 0) {
      unreadCount.value = response.data.count;
    }
  } catch (error) {
    console.error('获取未读数量失败:', error);
  }
};

const formatTime = (timeString: string) => {
  const date = new Date(timeString);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  
  // 一分钟内
  if (diff < 60000) {
    return '刚刚';
  }
  
  // 一小时内
  if (diff < 3600000) {
    const minutes = Math.floor(diff / 60000);
    return `${minutes}分钟前`;
  }
  
  // 一天内
  if (diff < 86400000) {
    const hours = Math.floor(diff / 3600000);
    return `${hours}小时前`;
  }
  
  // 超过一天显示日期
  return date.toLocaleDateString();
};

// 监听WebSocket通知
let notificationUnsubscribe: (() => void) | null = null;
let unreadCountUnsubscribe: (() => void) | null = null;

// 点击外部关闭下拉菜单
const handleClickOutside = (event: MouseEvent) => {
  const target = event.target as HTMLElement;
  const bell = document.querySelector('.notification-bell');
  if (bell && !bell.contains(target)) {
    showDropdown.value = false;
  }
};

onMounted(async () => {
  // 初始化加载数据
  await loadNotifications();
  await updateUnreadCount();

  document.addEventListener('click', handleClickOutside);

  // 监听WebSocket通知
  notificationUnsubscribe = onNotification((notification: Notification) => {
    // 添加新通知到列表顶部
    notifications.value.unshift(notification);
    // 更新未读数量
    if (!notification.is_read) {
      unreadCount.value++;
    }
    // 显示通知提示
    showNotificationToast(notification);
    // 实时通知若缺少申请 id（旧格式），回填
    void enrichAccessRequestIds();
    // 收到授权结果通知：刷新权限，申请人无需刷新页面即可获得编辑/查看权限
    if (notification.type === 'access_granted' || notification.type === 'access_rejected') {
      const pageId =
        (notification.related_id as string) || (notification.metadata?.page_id as string) || '';
      void wiki.refreshPermissions(pageId || undefined);
    }
  });

  // 监听未读数量变化
  unreadCountUnsubscribe = onUnreadCountChange((count: number) => {
    unreadCount.value = count;
  });
});

onUnmounted(() => {
  // 清理监听器
  notificationUnsubscribe?.();
  unreadCountUnsubscribe?.();
  document.removeEventListener('click', handleClickOutside);
});

// 显示通知提示
const showNotificationToast = (notification: Notification) => {
  // 这里可以使用更优雅的通知方式，比如toast
  console.log('收到新通知:', notification);
};
</script>

<style scoped>
.notification-bell {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.25rem;
  height: 2.25rem;
  border: 1px solid transparent;
  background: transparent;
  border-radius: var(--iwiki-radius);
  color: var(--iwiki-fg-secondary);
  cursor: pointer;
  flex-shrink: 0;
  transition: background var(--iwiki-duration) var(--iwiki-ease),
              color var(--iwiki-duration) var(--iwiki-ease),
              border-color var(--iwiki-duration) var(--iwiki-ease);
}

.notification-bell:hover {
  background: var(--iwiki-muted);
  color: var(--iwiki-fg);
  border-color: var(--iwiki-border-subtle);
}

.bell-icon {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: inherit;
  transition: color 0.2s;
}

.bell-icon.has-unread {
  color: var(--iwiki-primary, #1890ff);
}

.unread-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  background: #ff4d4f;
  color: white;
  font-size: 10px;
  font-weight: bold;
  padding: 2px 4px;
  border-radius: 10px;
  min-width: 16px;
  text-align: center;
}

.notification-dropdown {
  position: absolute;
  top: 100%;
  right: 0;
  margin-top: 8px;
  width: 320px;
  max-width: calc(100vw - 16px);
  max-height: 400px;
  background: white;
  border: 1px solid #e8e8e8;
  border-radius: 8px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
  z-index: 1000;
  overflow: hidden;
}

.dropdown-header {
  padding: 16px;
  border-bottom: 1px solid #e8e8e8;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.dropdown-header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.dropdown-actions {
  display: flex;
  gap: 8px;
}

.btn-text {
  background: none;
  border: none;
  color: #1890ff;
  cursor: pointer;
  font-size: 14px;
  padding: 4px 0;
}

/* 触屏：文字按钮与审批按钮提到可用触点（审批是关键操作） */
@media (hover: none) and (pointer: coarse) {
  .btn-text { padding: 8px 4px; }
  .notification-actions button { padding: 10px; min-height: 2.25rem; }
}

.btn-text.danger {
  color: #ff4d4f;
}

.notification-list {
  max-height: 300px;
  overflow-y: auto;
}

.loading {
  padding: 40px;
  text-align: center;
  color: #999;
}

.empty {
  padding: 40px;
  text-align: center;
  color: #999;
}

.empty-icon {
  margin-bottom: 16px;
  opacity: 0.3;
}

.notification-group-label {
  margin: 0;
  padding: 8px 16px 4px;
  font-size: 12px;
  font-weight: 600;
  color: #94a3b8;
  position: sticky;
  top: 0;
  background: #fff;
  z-index: 1;
}

.notification-item {
  padding: 12px 16px;
  border-bottom: 1px solid #f0f0f0;
  cursor: pointer;
  transition: background-color 0.2s;
}

.notification-item:hover {
  background-color: #f5f5f5;
}

.notification-item.unread {
  background-color: #f0f9ff;
  border-left: 3px solid #1890ff;
}

.notification-content {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.notification-title {
  font-weight: 500;
  color: #333;
}

.notification-text {
  font-size: 14px;
  color: #666;
  line-height: 1.4;
}

.notification-time {
  font-size: 12px;
  color: #999;
}

.notification-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

.notification-actions button {
  flex: 1;
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid transparent;
  transition: background-color 0.2s, border-color 0.2s, color 0.2s;
}

.notification-actions button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-approve {
  background: #1890ff;
  color: #fff;
}

.btn-approve:hover:not(:disabled) {
  background: #40a9ff;
}

.btn-reject {
  background: #fff;
  color: #ff4d4f;
  border-color: #ffccc7;
}

.btn-reject:hover:not(:disabled) {
  background: #fff1f0;
}

.dropdown-footer {
  padding: 12px;
  border-top: 1px solid #e8e8e8;
  text-align: center;
}

.btn-load-more {
  background: #f0f0f0;
  color: #666;
  border: none;
  padding: 6px 16px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 14px;
  transition: all 0.2s;
}

.btn-load-more:hover {
  background: #e0e0e0;
  color: #333;
}
</style>