/**
 * 通知集成服务
 * 提供便捷的通知创建和发送方法
 * 完全解耦，通过接口实现
 */

import {
  INotificationData,
  NotificationPriority
} from './interfaces.js';
import { notificationManager } from './notification-service.js';

/**
 * 通知类型常量
 */
export const NOTIFICATION_TYPES = {
  PERMISSION_CHANGE: 'permission_change',
  COMMENT: 'comment',
  CODE_WIKI_COMPLETE: 'code_wiki_complete',
  PAGE_EDIT: 'page_edit',
  SPACE_INVITE: 'space_invite',
  TEAM_INVITE: 'team_invite',
  ACCESS_REQUEST: 'access_request',
  ACCESS_GRANTED: 'access_granted',
  ACCESS_REJECTED: 'access_rejected',
  TEAM_ROLE_CHANGE: 'team_role_change',
  TEAM_JOIN_REQUEST: 'team_join_request',
  TEAM_JOIN_RESULT: 'team_join_result',
  /** 文档收集催交（老师提醒还没提交的成员） */
  ASSIGNMENT_REMINDER: 'assignment_reminder'
} as const;

/**
 * 通知集成类
 */
export class NotificationIntegration {
  
  /**
   * 发送权限变更通知
   */
  static async sendPermissionChangeNotification(
    userId: string,
    spaceId: string,
    spaceName: string,
    permission: string,
    grantedBy?: string
  ): Promise<string> {
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.PERMISSION_CHANGE,
      related_id: spaceId,
      related_type: 'space',
      priority: NotificationPriority.NORMAL,
      metadata: {
        space_id: spaceId,
        space_name: spaceName,
        permission,
        granted_by: grantedBy
      }
    };
    
    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);
    
    return notificationId;
  }
  
  /**
   * 发送评论通知
   */
  static async sendCommentNotification(
    userId: string,
    commenterId: string,
    commenterName: string,
    pageId: string,
    pageTitle: string,
    commentContent: string
  ): Promise<string> {
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.COMMENT,
      related_id: pageId,
      related_type: 'page',
      priority: NotificationPriority.NORMAL,
      metadata: {
        commenter_id: commenterId,
        commenter_name: commenterName,
        page_id: pageId,
        page_title: pageTitle,
        comment_content: commentContent
      }
    };
    
    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);

    return notificationId;
  }

  /**
   * 发送用户组角色变更通知
   */
  static async sendTeamRoleChangeNotification(
    userId: string,
    teamId: string,
    teamName: string,
    oldRole: string,
    newRole: string
  ): Promise<string> {
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.TEAM_ROLE_CHANGE,
      related_id: teamId,
      related_type: 'team',
      priority: NotificationPriority.HIGH,
      metadata: {
        team_id: teamId,
        team_name: teamName,
        old_role: oldRole,
        new_role: newRole
      }
    };

    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);

    return notificationId;
  }

  /**
   * 发送CodeWiki完成通知
   */
  static async sendCodeWikiCompleteNotification(
    userId: string,
    codeWikiId: string,
    repoName: string,
    spaceId: string,
    spaceName: string
  ): Promise<string> {
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.CODE_WIKI_COMPLETE,
      related_id: codeWikiId,
      related_type: 'code_wiki',
      priority: NotificationPriority.HIGH,
      metadata: {
        code_wiki_id: codeWikiId,
        repo_name: repoName,
        space_id: spaceId,
        space_name: spaceName
      }
    };
    
    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);
    
    return notificationId;
  }
  
  /**
   * 发送页面编辑通知
   */
  static async sendPageEditNotification(
    userId: string,
    editorId: string,
    editorName: string,
    pageId: string,
    pageTitle: string,
    editType: 'create' | 'update' | 'delete'
  ): Promise<string> {
    const actionMap = {
      create: '创建了',
      update: '更新了',
      delete: '删除了'
    };
    
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.PAGE_EDIT,
      related_id: pageId,
      related_type: 'page',
      priority: NotificationPriority.LOW,
      metadata: {
        editor_id: editorId,
        editor_name: editorName,
        page_id: pageId,
        page_title: pageTitle,
        edit_type: editType,
        action_type: actionMap[editType]
      }
    };
    
    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);
    
    return notificationId;
  }
  
  /**
   * 发送空间邀请通知
   */
  static async sendSpaceInviteNotification(
    userId: string,
    spaceId: string,
    spaceName: string,
    inviterName: string,
    invitedRole: string
  ): Promise<string> {
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.SPACE_INVITE,
      related_id: spaceId,
      related_type: 'space',
      priority: NotificationPriority.HIGH,
      metadata: {
        space_id: spaceId,
        space_name: spaceName,
        inviter_name: inviterName,
        invited_role: invitedRole
      }
    };
    
    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);
    
    return notificationId;
  }
  
  /**
   * 发送团队邀请通知
   */
  static async sendTeamInviteNotification(
    userId: string,
    teamId: string,
    teamName: string,
    inviterName: string,
    invitedRole: string
  ): Promise<string> {
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.TEAM_INVITE,
      related_id: teamId,
      related_type: 'team',
      priority: NotificationPriority.HIGH,
      metadata: {
        team_id: teamId,
        team_name: teamName,
        inviter_name: inviterName,
        invited_role: invitedRole
      }
    };
    
    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);
    
    return notificationId;
  }
  
  /**
   * 入组申请通知（发给团队管理员/所有者）
   */
  static async sendTeamJoinRequestNotification(
    userId: string,
    requesterId: string,
    requesterName: string,
    teamId: string,
    teamName: string,
    requestMessage: string
  ): Promise<string> {
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.TEAM_JOIN_REQUEST,
      related_id: teamId,
      related_type: 'team',
      priority: NotificationPriority.HIGH,
      metadata: {
        requester_id: requesterId,
        requester_name: requesterName,
        team_id: teamId,
        team_name: teamName,
        request_message: requestMessage?.trim() ? `：${requestMessage.trim()}` : ''
      }
    };

    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);

    return notificationId;
  }

  /**
   * 入组申请结果通知（发给申请人）
   */
  static async sendTeamJoinResultNotification(
    userId: string,
    teamId: string,
    teamName: string,
    approved: boolean
  ): Promise<string> {
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.TEAM_JOIN_RESULT,
      related_id: teamId,
      related_type: 'team',
      priority: NotificationPriority.HIGH,
      metadata: {
        team_id: teamId,
        team_name: teamName,
        result_text: approved ? '已通过' : '未通过'
      }
    };

    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);

    return notificationId;
  }

  /**
   * 发送访问请求通知
   */
  static async sendAccessRequestNotification(
    userId: string,
    requesterId: string,
    requesterName: string,
    pageId: string,
    pageTitle: string,
    requestMessage: string,
    requestId: string,
    requestType: 'view' | 'edit' = 'view'
  ): Promise<string> {
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.ACCESS_REQUEST,
      related_id: pageId,
      related_type: 'page',
      priority: NotificationPriority.URGENT,
      metadata: {
        requester_id: requesterId,
        requester_name: requesterName,
        page_id: pageId,
        page_title: pageTitle,
        request_message: requestMessage,
        access_request_id: requestId,
        request_type: requestType
      }
    };
    
    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);
    
    return notificationId;
  }
  
  /**
   * 发送访问授权通知
   */
  static async sendAccessGrantedNotification(
    userId: string,
    pageId: string,
    pageTitle: string,
    grantedBy: string
  ): Promise<string> {
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.ACCESS_GRANTED,
      related_id: pageId,
      related_type: 'page',
      priority: NotificationPriority.NORMAL,
      metadata: {
        page_id: pageId,
        page_title: pageTitle,
        granted_by: grantedBy
      }
    };
    
    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);
    
    return notificationId;
  }
  
  /**
   * 发送访问申请拒绝通知
   */
  static async sendAccessRejectedNotification(
    userId: string,
    pageId: string,
    pageTitle: string,
    rejectedBy: string
  ): Promise<string> {
    const data: INotificationData = {
      user_id: userId,
      type: NOTIFICATION_TYPES.ACCESS_REJECTED,
      related_id: pageId,
      related_type: 'page',
      priority: NotificationPriority.NORMAL,
      metadata: {
        page_id: pageId,
        page_title: pageTitle,
        rejected_by: rejectedBy
      }
    };
    
    const notificationId = await notificationManager.createNotification(data);
    await notificationManager.sendNotification(userId, notificationId);
    
    return notificationId;
  }
  
  /**
   * 批量发送通知（例如：空间成员变更）
   */
  static async sendBulkNotifications(
    userIds: string[],
    type: string,
    title: string,
    content: string,
    relatedId?: string,
    relatedType?: string,
    metadata?: Record<string, any>,
    priority: NotificationPriority = NotificationPriority.NORMAL
  ): Promise<string[]> {
    const notificationIds: string[] = [];
    
    for (const userId of userIds) {
      const data: INotificationData = {
        user_id: userId,
        type,
        title,
        content,
        related_id: relatedId,
        related_type: relatedType,
        metadata,
        priority
      };
      
      try {
        const notificationId = await notificationManager.createNotification(data);
        await notificationManager.sendNotification(userId, notificationId);
        notificationIds.push(notificationId);
      } catch (error) {
        console.error(`向用户 ${userId} 发送通知失败:`, error);
        // 继续向其他用户发送通知
      }
    }
    
    return notificationIds;
  }
  
  /**
   * 批量发送通知（使用模板）
   */
  static async sendBulkNotificationsByTemplate(
    userIds: string[],
    type: string,
    context: Record<string, any>,
    relatedId?: string,
    relatedType?: string,
    priority: NotificationPriority = NotificationPriority.NORMAL
  ): Promise<string[]> {
    const notificationIds: string[] = [];
    
    // 渲染通知内容
    const rendered = await notificationManager.renderNotification(type, context);
    
    for (const userId of userIds) {
      const data: INotificationData = {
        user_id: userId,
        type,
        title: rendered.title,
        content: rendered.content,
        related_id: relatedId,
        related_type: relatedType,
        metadata: context,
        priority
      };
      
      try {
        const notificationId = await notificationManager.createNotification(data);
        await notificationManager.sendNotification(userId, notificationId);
        notificationIds.push(notificationId);
      } catch (error) {
        console.error(`向用户 ${userId} 发送通知失败:`, error);
        // 继续向其他用户发送通知
      }
    }
    
    return notificationIds;
  }
}