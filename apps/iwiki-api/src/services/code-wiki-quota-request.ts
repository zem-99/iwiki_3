import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { appPath } from './public-url.js';
import { getUserById } from './permission.js';
import { isPlatformAdmin } from './platform-admin.js';
import {
  getUserCodeWikiQuota,
  setUserCodeWikiQuota,
} from './code-wiki-settings.js';
import {
  buildCodeWikiQuotaRequestMail,
  buildCodeWikiQuotaResultMail,
  isMailConfigured,
  mailConfig,
  sendMail,
} from './mailer.js';
import { createEmailActionToken, invalidateRequestTokens } from './email-action.js';

export type CodeWikiQuotaRequestRow = {
  id: string;
  user_id: string;
  requested_quota: number;
  current_quota: number | null;
  used: number;
  message: string;
  status: string;
  created_at: string;
  last_notified_at: string | null;
  decided_by: string | null;
  decided_at: string | null;
};

export type CodeWikiQuotaApprover = {
  id: string;
  name: string;
  hasEmail: boolean;
  roles: ('admin')[];
};

export function getCodeWikiQuotaRequestRow(id: string): CodeWikiQuotaRequestRow | undefined {
  return db.prepare('SELECT * FROM code_wiki_quota_requests WHERE id = ?').get(id) as
    | CodeWikiQuotaRequestRow
    | undefined;
}

export function mapCodeWikiQuotaRequest(row: CodeWikiQuotaRequestRow) {
  const applicant = getUserById(row.user_id);
  const decider = row.decided_by ? getUserById(row.decided_by) : undefined;
  return {
    id: row.id,
    kind: 'code_wiki_quota' as const,
    userId: row.user_id,
    userName: applicant?.name ?? row.user_id,
    requestedQuota: row.requested_quota,
    currentQuota: row.current_quota,
    used: row.used,
    message: row.message ?? '',
    status: row.status as 'pending' | 'approved' | 'rejected',
    createdAt: row.created_at,
    lastNotifiedAt: row.last_notified_at,
    decidedBy: row.decided_by,
    decidedByName: decider?.name ?? null,
    decidedAt: row.decided_at,
    approvalPath: appPath('/me?tab=approvals'),
  };
}

/** 可选审批人：全部平台管理员 */
export function getCodeWikiQuotaApprovers(): CodeWikiQuotaApprover[] {
  const rows = db
    .prepare(
      `SELECT u.id, u.name, u.email FROM users u
       INNER JOIN platform_admins pa ON pa.oauth_id = u.oauth_id
       ORDER BY u.name COLLATE NOCASE ASC`
    )
    .all() as { id: string; name: string; email?: string }[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    hasEmail: Boolean(r.email?.trim()),
    roles: ['admin'] as ('admin')[],
  }));
}

function getApproverEmails(approverIds?: string[]): string[] {
  const approvers = getCodeWikiQuotaApprovers();
  const allowIds = approverIds?.length
    ? new Set(approverIds)
    : new Set(approvers.filter((a) => a.hasEmail).map((a) => a.id));
  const emails = new Set<string>();
  for (const a of approvers) {
    if (!allowIds.has(a.id)) continue;
    const user = getUserById(a.id);
    if (user?.email?.trim()) emails.add(user.email.trim());
  }
  return [...emails];
}

export function createCodeWikiQuotaRequest(
  userId: string,
  requestedQuota: number,
  message = ''
) {
  if (isPlatformAdmin(userId)) {
    throw Object.assign(new Error('管理员无配额限制，无需申请'), { status: 400 });
  }
  const n = Math.min(Math.max(Math.floor(requestedQuota), 1), 500);
  const info = getUserCodeWikiQuota(userId);
  if (!info.unlimited && info.quota != null && n <= info.quota) {
    throw Object.assign(
      new Error(`申请上限须高于当前有效配额（${info.quota}）`),
      { status: 400 }
    );
  }

  const existing = db
    .prepare(
      `SELECT * FROM code_wiki_quota_requests WHERE user_id = ? AND status = 'pending'`
    )
    .get(userId) as CodeWikiQuotaRequestRow | undefined;
  if (existing) {
    return { kind: 'existing' as const, request: mapCodeWikiQuotaRequest(existing) };
  }

  const id = `cwq-${nanoid(8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO code_wiki_quota_requests (
      id, user_id, requested_quota, current_quota, used, message, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).run(
    id,
    userId,
    n,
    info.quota,
    info.used,
    String(message ?? '').slice(0, 500),
    now
  );
  return {
    kind: 'created' as const,
    request: mapCodeWikiQuotaRequest(getCodeWikiQuotaRequestRow(id)!),
  };
}

export function listMyCodeWikiQuotaRequests(userId: string) {
  const rows = db
    .prepare(
      `SELECT * FROM code_wiki_quota_requests WHERE user_id = ? ORDER BY created_at DESC`
    )
    .all(userId) as CodeWikiQuotaRequestRow[];
  return rows.map(mapCodeWikiQuotaRequest);
}

export function listPendingCodeWikiQuotaRequests() {
  const rows = db
    .prepare(
      `SELECT * FROM code_wiki_quota_requests WHERE status = 'pending' ORDER BY created_at DESC`
    )
    .all() as CodeWikiQuotaRequestRow[];
  return rows.map(mapCodeWikiQuotaRequest);
}

export function applyCodeWikiQuotaDecision(
  request: CodeWikiQuotaRequestRow,
  action: 'approve' | 'reject',
  decidedBy?: string | null
): CodeWikiQuotaRequestRow {
  const status = action === 'approve' ? 'approved' : 'rejected';
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE code_wiki_quota_requests
     SET status = ?, decided_by = ?, decided_at = ?
     WHERE id = ?`
  ).run(status, decidedBy ?? null, now, request.id);

  if (action === 'approve') {
    setUserCodeWikiQuota(
      request.user_id,
      request.requested_quota,
      decidedBy ?? 'email-action'
    );
  }
  invalidateRequestTokens(request.id);
  return getCodeWikiQuotaRequestRow(request.id)!;
}

export async function sendCodeWikiQuotaRequestMail(
  request: CodeWikiQuotaRequestRow,
  approverIds?: string[]
): Promise<number> {
  if (!isMailConfigured()) {
    throw new Error('未配置邮件服务');
  }
  const recipients = getApproverEmails(approverIds);
  if (!recipients.length) {
    throw new Error('所选管理员均未设置邮箱，无法发送提醒');
  }
  const detail = mapCodeWikiQuotaRequest(request);
  const approveToken = createEmailActionToken(request.id, 'approve', 'code_wiki_quota');
  const rejectToken = createEmailActionToken(request.id, 'reject', 'code_wiki_quota');
  const actionBase = `${mailConfig.publicApiUrl}/permissions/email-action?token=`;

  const { subject, html } = buildCodeWikiQuotaRequestMail({
    applicantName: detail.userName,
    used: detail.used,
    currentQuota: detail.currentQuota,
    requestedQuota: detail.requestedQuota,
    message: detail.message,
    createdAt: detail.createdAt,
    approveUrl: `${actionBase}${approveToken}`,
    rejectUrl: `${actionBase}${rejectToken}`,
    detailUrl: `${mailConfig.publicWebUrl}/me?tab=approvals`,
  });
  await sendMail(recipients, subject, html);
  db.prepare(
    'UPDATE code_wiki_quota_requests SET last_notified_at = ? WHERE id = ?'
  ).run(new Date().toISOString(), request.id);
  return recipients.length;
}

export function notifyCodeWikiQuotaApplicant(
  request: CodeWikiQuotaRequestRow,
  approved: boolean
) {
  if (!isMailConfigured()) return;
  const applicant = getUserById(request.user_id);
  const email = applicant?.email?.trim();
  if (!email) return;
  const { subject, html } = buildCodeWikiQuotaResultMail({
    applicantName: applicant?.name ?? request.user_id,
    requestedQuota: request.requested_quota,
    approved,
    profileUrl: `${mailConfig.publicWebUrl}/me`,
  });
  sendMail(email, subject, html).catch((e) => {
    console.error('[mail] CodeWiki 配额结果邮件失败:', e instanceof Error ? e.message : e);
  });
}
