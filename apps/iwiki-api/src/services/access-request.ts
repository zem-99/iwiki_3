import { db } from '../db/init.js';
import { appPath } from './public-url.js';
import {
  addPageEditor,
  getSpaceRow,
  getUserById,
  mapPage,
  mapSpace,
} from './permission.js';
import { invalidateRequestTokens } from './email-action.js';

export type AccessRequestType = 'view' | 'edit';

export type AccessRequestRow = {
  id: string;
  page_id: string;
  user_id: string;
  status: string;
  created_at: string;
  type: AccessRequestType;
  message: string;
  last_notified_at: string | null;
};

export function getAccessRequestRow(requestId: string): AccessRequestRow | undefined {
  return db.prepare('SELECT * FROM access_requests WHERE id = ?').get(requestId) as
    | AccessRequestRow
    | undefined;
}

export function mapAccessRequestDetail(row: AccessRequestRow) {
  const pageRow = db.prepare('SELECT * FROM pages WHERE id = ? AND deleted_at IS NULL').get(row.page_id) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  const page = pageRow ? mapPage(pageRow) : null;
  const spaceRow = page ? getSpaceRow(page.spaceId) : undefined;
  const space = spaceRow ? mapSpace(spaceRow) : null;
  const applicant = getUserById(row.user_id);
  const approver = page ? getUserById(page.editorId) : undefined;

  return {
    id: row.id,
    type: (row.type ?? 'view') as AccessRequestType,
    message: row.message ?? '',
    pageId: row.page_id,
    pageTitle: page?.title ?? row.page_id,
    pageVisibility: page?.visibility ?? 'restricted',
    spaceId: page?.spaceId ?? '',
    spaceName: space?.name ?? '',
    userId: row.user_id,
    userName: applicant?.name ?? row.user_id,
    approverId: page?.editorId ?? '',
    approverName: approver?.name ?? '未知',
    status: row.status as 'pending' | 'approved' | 'rejected',
    createdAt: row.created_at,
    lastNotifiedAt: row.last_notified_at,
    approvalPath: page
      ? appPath(`/me?tab=approvals&pageId=${page.id}`)
      : appPath('/me?tab=approvals'),
    pagePath: page ? appPath(`/space/${page.spaceId}/page/${page.id}`) : '',
  };
}

export function getUserPendingRequestPageIds(userId: string): string[] {
  const rows = db
    .prepare(
      `SELECT ar.page_id FROM access_requests ar
       JOIN pages p ON p.id = ar.page_id AND p.deleted_at IS NULL
       WHERE ar.user_id = ? AND ar.status = ?`
    )
    .all(userId, 'pending') as { page_id: string }[];
  return rows.map((r) => r.page_id);
}

/** 审批落库：更新状态并授予对应权限（view → access_grants；edit → page_editors） */
export function applyAccessRequestDecision(
  request: AccessRequestRow,
  action: 'approve' | 'reject'
): AccessRequestRow {
  if (!db.prepare('SELECT 1 FROM pages WHERE id = ? AND deleted_at IS NULL').get(request.page_id)) {
    throw new Error('页面不存在');
  }
  const status = action === 'approve' ? 'approved' : 'rejected';
  db.prepare('UPDATE access_requests SET status = ? WHERE id = ?').run(status, request.id);
  if (action === 'approve') {
    const now = new Date().toISOString();
    if ((request.type ?? 'view') === 'edit') {
      addPageEditor(request.page_id, request.user_id);
    } else {
      db.prepare(`
        INSERT INTO access_grants (page_id, user_id, granted_at) VALUES (?, ?, ?)
        ON CONFLICT(page_id, user_id) DO NOTHING
      `).run(request.page_id, request.user_id, now);
    }
  }
  invalidateRequestTokens(request.id);
  return getAccessRequestRow(request.id)!;
}

export type Approver = {
  id: string;
  name: string;
  /** 是否设置了邮箱（未设置无法作为邮件收件人） */
  hasEmail: boolean;
  /** creator=文档创建人，admin=平台管理员 */
  roles: ('creator' | 'admin')[];
};

/** 该文档可选的审批人：文档创建人 + 平台管理员（去重、含是否有邮箱） */
export function getPageApprovers(pageEditorId: string): Approver[] {
  const map = new Map<string, Approver>();
  const creator = getUserById(pageEditorId);
  if (creator) {
    map.set(creator.id, {
      id: creator.id,
      name: creator.name,
      hasEmail: Boolean(creator.email?.trim()),
      roles: ['creator'],
    });
  }
  const adminRows = db
    .prepare(
      `SELECT u.id, u.name, u.email FROM users u
       INNER JOIN platform_admins pa ON pa.oauth_id = u.oauth_id`
    )
    .all() as { id: string; name: string; email?: string }[];
  for (const r of adminRows) {
    const existing = map.get(r.id);
    if (existing) {
      if (!existing.roles.includes('admin')) existing.roles.push('admin');
    } else {
      map.set(r.id, {
        id: r.id,
        name: r.name,
        hasEmail: Boolean(r.email?.trim()),
        roles: ['admin'],
      });
    }
  }
  return [...map.values()];
}

