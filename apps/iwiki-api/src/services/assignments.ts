import { db } from '../db/init.js';
import type { SpaceAccessRole } from '../types.js';

/**
 * 作业收集（教学场景）的查询与判定辅助。
 *
 * 模型：老师（空间级「作业角色」= teacher）在空间里发起「收集」，
 * 学生各自在收集下提交一篇文档（assignment_submissions 关联一篇普通 page）。
 * 可见性：作业文档 private + 白名单仅本人；老师 / 批改同学（空间级 reviewer）
 * 在判权层动态放行（getAssignmentViewerRole），普通同学互相不可见。
 * 截止修改时间（due_at）过期后学生不能再提交或修改（老师不受限）。
 */

export type CollectionRow = {
  id: string;
  space_id: string;
  title: string;
  description: string;
  due_at: string | null;
  created_by: string;
  created_at: string;
  template_page_id?: string | null;
  /** 发起收集时自动创建的空间：提交文档都落在里面 */
  collection_space_id?: string | null;
};

/**
 * 应提交成员 id（用户组成员 ∪ 空间白名单用户）。
 * 只包含「能进这个空间的人」；个人空间 / 无用户组时就是白名单。
 * 收集进度条、未交名单、提醒收件人都以它为准。
 */
export function listSpaceAudienceIds(space: { teamId?: string; allowedUserIds?: string[] }): string[] {
  const ids = new Set<string>(space.allowedUserIds ?? []);
  if (space.teamId) {
    const rows = db
      .prepare('SELECT user_id FROM team_members WHERE team_id = ?')
      .all(space.teamId) as { user_id: string }[];
    for (const r of rows) ids.add(r.user_id);
  }
  return [...ids];
}

/** 应提交人数（收集页进度条的分母） */
export function countSpaceAudience(space: { teamId?: string; allowedUserIds?: string[] }): number {
  return listSpaceAudienceIds(space).length;
}

export type SubmissionRow = {
  id: string;
  collection_id: string;
  page_id: string;
  student_id: string;
  submitted_at: string;
  updated_at: string;
};

export function getCollectionRow(collectionId: string): CollectionRow | undefined {
  return db
    .prepare('SELECT * FROM assignment_collections WHERE id = ?')
    .get(collectionId) as CollectionRow | undefined;
}

export function getSubmissionByPage(pageId: string): (SubmissionRow & { due_at: string | null }) | undefined {
  return db
    .prepare(
      `SELECT s.*, c.due_at FROM assignment_submissions s
       JOIN assignment_collections c ON c.id = s.collection_id
       WHERE s.page_id = ?`
    )
    .get(pageId) as (SubmissionRow & { due_at: string | null }) | undefined;
}

export function getSubmissionByStudent(collectionId: string, userId: string): SubmissionRow | undefined {
  return db
    .prepare('SELECT * FROM assignment_submissions WHERE collection_id = ? AND student_id = ?')
    .get(collectionId, userId) as SubmissionRow | undefined;
}

/** 空间级作业角色：teacher 优先于 reviewer（teacher 隐含批改权） */
export function getSpaceAssignmentRole(
  spaceId: string,
  userId: string
): 'teacher' | 'reviewer' | undefined {
  const row = db
    .prepare(
      `SELECT role FROM space_assignment_roles
       WHERE space_id = ? AND user_id = ?
       ORDER BY CASE role WHEN 'teacher' THEN 0 ELSE 1 END
       LIMIT 1`
    )
    .get(spaceId, userId) as { role: 'teacher' | 'reviewer' } | undefined;
  return row?.role;
}

/** 该用户作为老师 / 批改同学可查看的全部作业页（供批量判权合并进 AccessContext） */
export function getAssignmentViewerPageIds(userId: string): Map<string, SpaceAccessRole> {
  const rows = db
    .prepare(
      `SELECT s.page_id, CASE r.role WHEN 'teacher' THEN 0 ELSE 1 END AS pri
       FROM assignment_submissions s
       JOIN assignment_collections c ON c.id = s.collection_id
       JOIN space_assignment_roles r ON r.space_id = c.space_id AND r.user_id = ?`
    )
    .all(userId) as { page_id: string; pri: number }[];
  return new Map(rows.map((r) => [r.page_id, 'viewer' as SpaceAccessRole]));
}

/** 单页判权用：该用户是否是这篇作业的老师 / 批改同学（均映射为只读查看权） */
export function getAssignmentViewerRole(pageId: string, userId: string): SpaceAccessRole | undefined {
  const row = db
    .prepare(
      `SELECT 1 FROM assignment_submissions s
       JOIN assignment_collections c ON c.id = s.collection_id
       JOIN space_assignment_roles r ON r.space_id = c.space_id AND r.user_id = ?
       WHERE s.page_id = ?`
    )
    .get(userId, pageId);
  return row ? 'viewer' : undefined;
}

/** 是否可发起 / 管理该空间的作业收集：指定老师，或用户组空间的管理角色 */
export function canManageAssignments(
  space: { id: string; teamId: string; ownerId?: string },
  userId: string,
  isAdmin: boolean
): boolean {
  if (isAdmin) return true;
  if (getSpaceAssignmentRole(space.id, userId) === 'teacher') return true;
  if (space.ownerId === userId) return true;
  // 用户组空间的组 owner / admin
  const row = db
    .prepare(
      `SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND role IN ('owner', 'admin')`
    )
    .get(space.teamId, userId);
  return Boolean(row);
}

/** 是否过了截止修改时间 */
export function isPastDue(dueAt: string | null | undefined): boolean {
  if (!dueAt) return false;
  const ts = new Date(dueAt).getTime();
  return Number.isFinite(ts) && ts < Date.now();
}
