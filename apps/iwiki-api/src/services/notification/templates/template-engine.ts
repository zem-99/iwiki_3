/**
 * 通知模板引擎
 * 提供可扩展的模板渲染功能
 */

import { INotificationTemplate, NotificationPriority } from '../interfaces.js';

/**
 * 基础模板类
 */
export abstract class BaseNotificationTemplate implements INotificationTemplate {
  abstract id: string;
  abstract type: string;
  abstract titleTemplate: string;
  abstract contentTemplate: string;
  
  /**
   * 渲染模板
   */
  render(context: Record<string, any>): { title: string; content: string } {
    return {
      title: this.renderTemplate(this.titleTemplate, context),
      content: this.renderTemplate(this.contentTemplate, context)
    };
  }
  
  /**
   * 验证上下文
   */
  validate(context: Record<string, any>): boolean {
    return this.getRequiredVariables().every(variable => 
      context[variable] !== undefined && context[variable] !== null
    );
  }
  
  /**
   * 获取必需的变量
   */
  protected abstract getRequiredVariables(): string[];
  
  /**
   * 渲染模板字符串
   */
  private renderTemplate(template: string, context: Record<string, any>): string {
    return template.replace(/\{\{(\w+)\}\}/g, (match, key) => {
      const value = this.getNestedValue(context, key);
      return value !== undefined ? String(value) : match;
    });
  }
  
  /**
   * 获取嵌套值
   */
  private getNestedValue(obj: Record<string, any>, path: string): any {
    return path.split('.').reduce((current, key) => current?.[key], obj);
  }
}

/**
 * 权限变更通知模板
 */
export class PermissionChangeTemplate extends BaseNotificationTemplate {
  id = 'permission_change';
  type = 'permission_change';
  titleTemplate = '权限变更通知';
  contentTemplate = '您在空间 "{{space_name}}" 的权限已变更为 {{permission}}';
  
  protected getRequiredVariables(): string[] {
    return ['space_name', 'permission'];
  }
}

/**
 * 评论通知模板
 */
/**
 * 文档收集提醒（老师催交）
 * context: collection_title / space_name / due_text
 */
export class AssignmentReminderTemplate extends BaseNotificationTemplate {
  id = 'assignment_reminder';
  type = 'assignment_reminder';
  titleTemplate = '收集提醒：{{collection_title}}';
  contentTemplate = '你在空间「{{space_name}}」的收集「{{collection_title}}」还没有提交{{due_text}}，请尽快提交。';
  protected getRequiredVariables(): string[] {
    return ['collection_title', 'space_name'];
  }
}

export class CommentTemplate extends BaseNotificationTemplate {
  id = 'comment';
  type = 'comment';
  titleTemplate = '{{commenter_name}} 评论了页面 "{{page_title}}"';
  contentTemplate = '{{commenter_name}} 评论了您的页面: "{{page_title}}"\n\n内容: {{comment_content}}';
  
  protected getRequiredVariables(): string[] {
    return ['commenter_name', 'page_title', 'comment_content'];
  }
}

/**
 * CodeWiki完成通知模板
 */
export class CodeWikiCompleteTemplate extends BaseNotificationTemplate {
  id = 'code_wiki_complete';
  type = 'code_wiki_complete';
  titleTemplate = '您的文档已生成完毕';
  contentTemplate = '仓库 "{{repo_name}}" 的文档已生成完毕，您可以在空间 "{{space_name}}" 中查看';
  
  protected getRequiredVariables(): string[] {
    return ['repo_name', 'space_name'];
  }
}

/**
 * 页面编辑通知模板
 */
export class PageEditTemplate extends BaseNotificationTemplate {
  id = 'page_edit';
  type = 'page_edit';
  titleTemplate = '{{editor_name}} {{action_type}}了页面 "{{page_title}}"';
  contentTemplate = '您关注的页面 "{{page_title}}" 被 {{editor_name}} {{action_type}}了';
  
  protected getRequiredVariables(): string[] {
    return ['editor_name', 'page_title', 'action_type'];
  }
}

/**
 * 空间邀请通知模板
 */
export class SpaceInviteTemplate extends BaseNotificationTemplate {
  id = 'space_invite';
  type = 'space_invite';
  titleTemplate = '空间邀请';
  contentTemplate = '{{inviter_name}} 邀请您加入空间 "{{space_name}}" 并担任 {{invited_role}} 角色';
  
  protected getRequiredVariables(): string[] {
    return ['inviter_name', 'space_name', 'invited_role'];
  }
}

/**
 * 团队邀请通知模板
 */
export class TeamInviteTemplate extends BaseNotificationTemplate {
  id = 'team_invite';
  type = 'team_invite';
  titleTemplate = '团队邀请';
  contentTemplate = '{{inviter_name}} 邀请您加入团队 "{{team_name}}" 并担任 {{invited_role}} 角色';
  
  protected getRequiredVariables(): string[] {
    return ['inviter_name', 'team_name', 'invited_role'];
  }
}

/**
 * 访问请求通知模板
 */
export class AccessRequestTemplate extends BaseNotificationTemplate {
  id = 'access_request';
  type = 'access_request';
  titleTemplate = '访问请求';
  contentTemplate = '{{requester_name}} 请求访问页面 "{{page_title}}"';
  
  protected getRequiredVariables(): string[] {
    return ['requester_name', 'page_title'];
  }
}

/**
 * 访问授权通知模板
 */
export class AccessGrantedTemplate extends BaseNotificationTemplate {
  id = 'access_granted';
  type = 'access_granted';
  titleTemplate = '访问授权';
  contentTemplate = '您已被授权访问页面 "{{page_title}}"';
  
  protected getRequiredVariables(): string[] {
    return ['page_title'];
  }
}

/**
 * 访问申请拒绝通知模板
 */
export class AccessRejectedTemplate extends BaseNotificationTemplate {
  id = 'access_rejected';
  type = 'access_rejected';
  titleTemplate = '访问申请未通过';
  contentTemplate = '您对页面 "{{page_title}}" 的访问申请未被通过';
  
  protected getRequiredVariables(): string[] {
    return ['page_title'];
  }
}

/**
 * 用户组角色变更通知模板
 */
export class TeamRoleChangeTemplate extends BaseNotificationTemplate {
  id = 'team_role_change';
  type = 'team_role_change';
  titleTemplate = '角色变更通知';
  contentTemplate = '您在用户组 "{{team_name}}" 的角色已由 {{old_role}} 变更为 {{new_role}}';

  protected getRequiredVariables(): string[] {
    return ['team_name', 'old_role', 'new_role'];
  }
}

/**
 * 入组申请通知模板（发给团队管理员）
 */
export class TeamJoinRequestTemplate extends BaseNotificationTemplate {
  id = 'team_join_request';
  type = 'team_join_request';
  titleTemplate = '入组申请';
  contentTemplate = '{{requester_name}} 申请加入团队 "{{team_name}}"{{request_message}}';

  protected getRequiredVariables(): string[] {
    return ['requester_name', 'team_name'];
  }
}

/**
 * 入组申请结果通知模板（发给申请人）
 */
export class TeamJoinResultTemplate extends BaseNotificationTemplate {
  id = 'team_join_result';
  type = 'team_join_result';
  titleTemplate = '入组申请结果';
  contentTemplate = '您加入团队 "{{team_name}}" 的申请{{result_text}}';

  protected getRequiredVariables(): string[] {
    return ['team_name', 'result_text'];
  }
}

/**
 * 模板引擎
 */
export class NotificationTemplateEngine {
  private templates: Map<string, INotificationTemplate> = new Map();
  
  constructor() {
    this.registerDefaultTemplates();
  }
  
  /**
   * 注册默认模板
   */
  private registerDefaultTemplates(): void {
    this.registerTemplate(new PermissionChangeTemplate());
    this.registerTemplate(new CommentTemplate());
    this.registerTemplate(new CodeWikiCompleteTemplate());
    this.registerTemplate(new PageEditTemplate());
    this.registerTemplate(new SpaceInviteTemplate());
    this.registerTemplate(new TeamInviteTemplate());
    this.registerTemplate(new AccessRequestTemplate());
    this.registerTemplate(new AccessGrantedTemplate());
    this.registerTemplate(new AccessRejectedTemplate());
    this.registerTemplate(new TeamRoleChangeTemplate());
    this.registerTemplate(new TeamJoinRequestTemplate());
    this.registerTemplate(new TeamJoinResultTemplate());
    this.registerTemplate(new AssignmentReminderTemplate());
  }
  
  /**
   * 注册模板
   */
  registerTemplate(template: INotificationTemplate): void {
    this.templates.set(template.type, template);
  }
  
  /**
   * 获取模板
   */
  getTemplate(type: string): INotificationTemplate | undefined {
    return this.templates.get(type);
  }
  
  /**
   * 渲染通知
   */
  render(type: string, context: Record<string, any>): { title: string; content: string } {
    const template = this.getTemplate(type);
    
    if (!template) {
      // 如果没有找到模板，使用默认渲染
      return this.renderDefault(type, context);
    }
    
    if (!template.validate(context)) {
      throw new Error(`缺少必需的上下文变量，类型: ${type}`);
    }
    
    return template.render(context);
  }
  
  /**
   * 默认渲染
   */
  private renderDefault(type: string, context: Record<string, any>): { title: string; content: string } {
    const title = context.title || type;
    const content = context.content || JSON.stringify(context);
    
    return {
      title: this.sanitizeHtml(title),
      content: this.sanitizeHtml(content)
    };
  }
  
  /**
   * 获取所有模板类型
   */
  getTemplateTypes(): string[] {
    return Array.from(this.templates.keys());
  }
  
  /**
   * HTML转义
   */
  private sanitizeHtml(text: string): string {
    const map: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    };
    
    return text.replace(/[&<>"']/g, (char) => map[char]);
  }
}