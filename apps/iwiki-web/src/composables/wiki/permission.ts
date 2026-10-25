import type { WikiPage, WikiSpace } from '@/stores/wiki';

/** 权限判断所需上下文（由 store 构造，纯函数只读入参，不依赖 store 状态） */
export interface PermissionContext {
  isPlatformAdmin: boolean;
  currentUserId: string;
  grantedPageIds: ReadonlyArray<string>;
  /** 当前用户可见的空间 id 集合 */
  spaceIds: ReadonlySet<string>;
  /** 当前用户所在的用户组 id（用于文档级用户组授权判定） */
  myTeamIds?: ReadonlyArray<string>;
  getSpace: (id: string) => WikiSpace | undefined;
}

/** 文档级用户组授权：当前用户经由用户组获得的最高权限 */
export function pageTeamAccess(
  page: WikiPage,
  ctx: PermissionContext,
  userId = ctx.currentUserId
): 'viewer' | 'editor' | undefined {
  const mine = ctx.myTeamIds ?? [];
  if (!mine.length || !page.allowedTeams?.length) return undefined;
  let best: 'viewer' | 'editor' | undefined;
  for (const grant of page.allowedTeams) {
    if (!mine.includes(grant.teamId)) continue;
    if (grant.role === 'editor') return 'editor';
    best = 'viewer';
  }
  return best;
}

/** 空间级用户组授权：当前用户经由空间用户组获得的最高权限（对应后端 getExtraTeamAccess） */
export function spaceTeamAccess(
  space: WikiSpace,
  ctx: PermissionContext,
  userId = ctx.currentUserId
): 'viewer' | 'editor' | undefined {
  const mine = ctx.myTeamIds ?? [];
  if (!mine.length || !space.allowedTeams?.length) return undefined;
  let best: 'viewer' | 'editor' | undefined;
  for (const grant of space.allowedTeams) {
    if (!mine.includes(grant.teamId)) continue;
    if (grant.role === 'editor') return 'editor';
    best = 'viewer';
  }
  return best;
}

export function isPersonalSpace(space: WikiSpace): boolean {
  return Boolean(
    space.isPersonal ||
      space.id.startsWith('space-personal-') ||
      space.description === '个人私密文稿'
  );
}

export function canViewSpace(
  space: WikiSpace,
  ctx: PermissionContext,
  userId = ctx.currentUserId
): boolean {
  if (isPersonalSpace(space)) return space.ownerId === userId;
  if (ctx.isPlatformAdmin) return true;
  if (space.visibility === 'public') return true;
  if (userId === ctx.currentUserId && ctx.spaceIds.has(space.id)) return true;
  if (space.visibility === 'private') return space.allowedUserIds.includes(userId);
  if (space.visibility === 'restricted') return space.allowedUserIds.includes(userId);
  return false;
}

export function canViewPage(
  page: WikiPage,
  ctx: PermissionContext,
  userId = ctx.currentUserId
): boolean {
  const space = ctx.getSpace(page.spaceId);
  if (!space) return false;
  /*
   * 文档自身的显式授权（白名单 / 用户组授权）突破「空间对这个人不可见」
   * （与后端 canViewPageCore 一致）。visibility=public 不是显式授权：
   * 用户组空间里的 public 文档只对组内可见，非成员不能凭链接穿透空间闸门。
   */
  const explicitlyAllowed =
    page.allowedUserIds.includes(userId) || Boolean(pageTeamAccess(page, ctx, userId));
  const pageAllowsSelf = page.visibility === 'public' || explicitlyAllowed;
  // 与后端 canViewPageCore 一致：访问申请获批（grant）同样能越过个人空间闸门，
  // 否则会出现「后端已放行、前端仍显示无权查看」的前后端判权劈叉。
  const isGranted = ctx.grantedPageIds.includes(page.id);
  if (isPersonalSpace(space) && space.ownerId !== userId && !isGranted && !pageAllowsSelf) return false;
  // 个人空间例外（与后端 canViewPageCore 的 !space.isPersonal 一致）：
  // 页面 public（拿到链接的人可查看）时凭链接可看，否则前端拦下、申请又被告知已有权限。
  if (!isPersonalSpace(space) && !isGranted && !canViewSpace(space, ctx, userId) && !explicitlyAllowed) return false;
  // 平台管理员放行**非个人空间**：个人空间保持对所有人（含管理员）私密，
  // 与后端 canViewPageCore 把管理员放行排在个人空间闸门之后一致。
  if (ctx.isPlatformAdmin && space && !isPersonalSpace(space)) return true;
  if (page.editorId === userId) return true;
  if (pageTeamAccess(page, ctx, userId)) return true;
  if (page.visibility === 'public') return true;
  if (page.visibility === 'private') return page.allowedUserIds.includes(userId);
  if (page.visibility === 'restricted') {
    return page.allowedUserIds.includes(userId) || ctx.grantedPageIds.includes(page.id);
  }
  return false;
}

export function canEditPage(
  page: WikiPage,
  ctx: PermissionContext,
  userId = ctx.currentUserId
): boolean {
  const space = ctx.getSpace(page.spaceId);
  if (!space || !canViewSpace(space, ctx, userId)) return false;
  // 「所有人可编辑」：公开文档 + 能进入该空间的人皆可编辑（镜像后端 canEditPage）
  if (page.allowAllEdit && page.visibility === 'public') return true;
  if (page.editorId === userId) return true;
  if (page.editorUserIds?.includes(userId)) return true;
  if (pageTeamAccess(page, ctx, userId) === 'editor') return true;
  if (ctx.isPlatformAdmin) return true;
  // 空间管理团队（团队 owner/admin）：对应后端 canEditPage 的 teamRole 判断
  if (space.canManage) return true;
  // 空间级用户组 editor 授权：对应后端 getExtraTeamAccess
  if (spaceTeamAccess(space, ctx, userId) === 'editor') return true;
  // 注意：不采用 space.canEdit（= canCreateInSpace，含普通成员/公开空间），
  // 否则前端会显示编辑器但后端 draft / collab 接口 403，导致协同编辑失败。
  return false;
}

export function canDeletePage(
  page: WikiPage,
  ctx: PermissionContext,
  userId = ctx.currentUserId
): boolean {
  const space = ctx.getSpace(page.spaceId);
  if (space && isPersonalSpace(space) && space.ownerId !== userId) return false;
  if (ctx.isPlatformAdmin) return true;
  if (!space || !canViewSpace(space, ctx, userId)) return false;
  return page.editorId === userId;
}

/** 判断当前用户是否可查看该文档的读者列表（owner / 空间 admin / 平台管理员） */
export function canViewReaders(
  page: WikiPage,
  ctx: PermissionContext,
  userId = ctx.currentUserId
): boolean {
  if (!userId) return false;
  if (ctx.isPlatformAdmin) return true;
  if (page.editorId === userId) return true;
  const space = ctx.getSpace(page.spaceId);
  if (space?.canManage) return true;
  if (space?.allowedTeams?.some((team) => team.role === 'editor')) return true;
  return false;
}

export function canCreateSubSpace(
  space: WikiSpace,
  ctx: PermissionContext,
  userId = ctx.currentUserId
): boolean {
  if (!canViewSpace(space, ctx, userId)) return false;
  if (isPersonalSpace(space)) return space.ownerId === userId;
  return space.canManage ?? ctx.isPlatformAdmin;
}

export function canCreatePageInSpace(
  space: WikiSpace,
  ctx: PermissionContext,
  userId = ctx.currentUserId
): boolean {
  if (!canViewSpace(space, ctx, userId)) return false;
  if (isPersonalSpace(space)) return space.ownerId === userId;
  return space.canEdit ?? ctx.isPlatformAdmin;
}

export function canManageSpace(
  space: WikiSpace,
  ctx: PermissionContext,
  userId = ctx.currentUserId
): boolean {
  if (isPersonalSpace(space)) return space.ownerId === userId;
  return space.canManage ?? ctx.isPlatformAdmin;
}

export function canDeleteSpace(
  space: WikiSpace,
  ctx: PermissionContext,
  userId = ctx.currentUserId
): boolean {
  if (isPersonalSpace(space) && !space.parentId) return false;
  return canManageSpace(space, ctx, userId);
}
