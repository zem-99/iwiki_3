export interface Notification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  content: string;
  related_id?: string;
  related_type?: string;
  is_read: number;
  created_at: string;
  read_at?: string;
  metadata?: any;
}

export interface NotificationFilters {
  type?: string;
  limit?: number;
  offset?: number;
}

export interface NotificationUpdateData {
  is_read?: boolean;
  read_at?: string;
}

export interface NotificationResponse {
  code: number;
  data: Notification[];
  pagination?: {
    limit: number;
    offset: number;
    total: number;
  };
}

export interface UnreadCountResponse {
  code: number;
  data: {
    count: number;
  };
}

// 通知类型常量
export const NOTIFICATION_TYPES = {
  PERMISSION_CHANGE: 'permission_change',
  COMMENT: 'comment',
  CODE_WIKI_COMPLETE: 'code_wiki_complete',
  PAGE_EDIT: 'page_edit',
  SPACE_INVITE: 'space_invite',
  TEAM_INVITE: 'team_invite',
  TEAM_JOIN_REQUEST: 'team_join_request',
  TEAM_JOIN_RESULT: 'team_join_result',
  ACCESS_REQUEST: 'access_request',
  ACCESS_GRANTED: 'access_granted'
} as const;

export type NotificationType = keyof typeof NOTIFICATION_TYPES;