import { assertManagedPageMutation, runHostPageAccessMutation } from './course-resources/managed-page-policy.js';
import { db } from '../db/init.js';
import {
  canCreateInSpace,
  canDeletePage,
  canEditPage,
  getSpaceRow,
  mapPage,
  mapSpace,
  resolveInheritedPermission,
  setAllowedPageTeams,
  setAllowedUsers,
  withCreatorAllowed,
} from './permission.js';
import { deletePageById } from './page-delete.js';
import { personalSpaceId } from './personal-space.js';
import type { Visibility } from '../types.js';

export function publishPageToSpace(
  pageId: string,
  userId: string,
  targetSpaceId: string,
  visibility?: Visibility,
  allowedUserIds?: string[]
) {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) throw new Error('文档不存在');

  const page = mapPage(row);
  const sourceRow = getSpaceRow(page.spaceId);
  if (!sourceRow) throw new Error('源空间不存在');

  const sourceSpace = mapSpace(sourceRow);
  if (page.spaceId !== personalSpaceId(userId)) {
    throw new Error('仅可从个人空间发布文档');
  }
  if (!canEditPage(page, sourceSpace, userId)) {
    throw new Error('无权发布该文档');
  }

  const targetRow = getSpaceRow(targetSpaceId);
  if (!targetRow) throw new Error('目标空间不存在');
  const targetSpace = mapSpace(targetRow);
  if (targetSpace.isPersonal) {
    throw new Error('不能发布到个人空间');
  }
  if (!canCreateInSpace(targetSpace, userId)) {
    throw new Error('无权在该空间发布');
  }

  assertManagedPageMutation(pageId,'content');
  /*
   * 发布到用户组空间时不能默认 public（否则非组成员凭链接就能看）：
   * 未显式指定权限时，继承目标空间的权限并把所属用户组物化到页面上。
   */
  const inherited = resolveInheritedPermission({ space: targetSpace });
  const vis = visibility ?? inherited.visibility;
  const allowed =
    vis === 'public' ? [] : withCreatorAllowed(userId, allowedUserIds ?? inherited.allowedUserIds);
  const now = new Date().toISOString().slice(0, 10);

  runHostPageAccessMutation({userId},[pageId],()=>{
  db.prepare(
    'UPDATE pages SET space_id = ?, visibility = ?, editor_id = ?, updated_at = ? WHERE id = ?'
  ).run(targetSpaceId, vis, userId, now, pageId);
  setAllowedUsers('page', pageId, allowed);
  setAllowedPageTeams(pageId, inherited.allowedTeams);
  db.prepare('UPDATE spaces SET updated_at = ? WHERE id = ?').run(now, targetSpaceId);

  });
  return mapPage(
    db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as Parameters<typeof mapPage>[0]
  );
}

export function deleteOwnPage(pageId: string, userId: string) {
  const row = db.prepare('SELECT * FROM pages WHERE id = ?').get(pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!row) throw new Error('文档不存在');

  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  if (!spaceRow) throw new Error('空间不存在');
  const space = mapSpace(spaceRow);

  const canDelete = canDeletePage(page, space, userId);
  if (!canDelete) throw new Error('无权删除该文档');

  return deletePageById(pageId, userId);
}
