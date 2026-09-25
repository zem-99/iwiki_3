import { Router } from 'express';
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { authMiddleware } from '../middleware/auth.js';
import {
  canEditPage,
  canViewPage,
  getGrantedPageIds,
  getSpaceRow,
  getUserById,
  mapPage,
  mapSpace,
} from '../services/permission.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import {
  applyAccessRequestDecision,
  getAccessRequestRow,
  getPageApprovers,
  mapAccessRequestDetail,
  type AccessRequestRow,
  type AccessRequestType,
} from '../services/access-request.js';
import { consumeEmailActionToken } from '../services/email-action.js';
import { mailConfig } from '../services/mailer.js';
import { NotificationIntegration } from '../services/notification/notification-integration.js';
import { broadcastCatalogChange } from '../websocket-server-new.js';
import {
  applyCodeWikiQuotaDecision,
  getCodeWikiQuotaRequestRow,
  mapCodeWikiQuotaRequest,
  notifyCodeWikiQuotaApplicant,
} from '../services/code-wiki-quota-request.js';

const router = Router();

/** 站内提醒频率限制（邮件渠道已下线，改为重发站内通知） */
const REMIND_INTERVAL_MS = 5 * 60 * 1000;

function getPageRow(pageId: string) {
  return db.prepare('SELECT * FROM pages WHERE id = ? AND deleted_at IS NULL').get(pageId) as
    | Parameters<typeof mapPage>[0]
    | undefined;
}

/** 邮件一键审批（无需登录），返回 HTML 结果页 */
router.get('/email-action', async (req, res) => {
  const token = String(req.query.token ?? '').trim();
  const render = (title: string, desc: string, ok: boolean) => {
    res
      .status(200)
      .type('html')
      .send(emailActionResultPage(title, desc, ok));
  };
  if (!token) {
    render('链接无效', '缺少审批凭证，请使用邮件中的按钮访问。', false);
    return;
  }
  const result = consumeEmailActionToken(token);
  if (result.status === 'invalid') {
    render('链接无效', '审批凭证不存在或已失效，请登录 iWiki 处理。', false);
    return;
  }
  if (result.status === 'expired') {
    render('链接已过期', '审批链接有效期为 72 小时，请登录 iWiki 在「待我审批」中处理。', false);
    return;
  }

  if (result.kind === 'code_wiki_quota') {
    const request = getCodeWikiQuotaRequestRow(result.requestId);
    if (!request) {
      render('申请不存在', '该 CodeWiki 配额申请可能已被删除。', false);
      return;
    }
    if (result.status === 'used' || request.status !== 'pending') {
      const detail = mapCodeWikiQuotaRequest(request);
      render(
        '该申请已处理',
        `「${detail.userName}」的 CodeWiki 配额申请已是「${
          request.status === 'approved' ? '已通过' : request.status === 'rejected' ? '已拒绝' : '待处理'
        }」状态，无需重复操作。`,
        false
      );
      return;
    }
    const updated = applyCodeWikiQuotaDecision(request, result.action, null);
    notifyCodeWikiQuotaApplicant(updated, result.action === 'approve');
    const detail = mapCodeWikiQuotaRequest(updated);
    render(
      result.action === 'approve' ? '审批已通过' : '已拒绝该申请',
      `「${detail.userName}」申请将 CodeWiki 上限调整为 ${detail.requestedQuota} 已${
        result.action === 'approve' ? '通过，对方配额已更新' : '被拒绝'
      }。${detail.userName} 将收到邮件通知（若已绑定邮箱）。`,
      result.action === 'approve'
    );
    return;
  }

  // 访问申请的邮件审批渠道已下线：旧链接不再生效，引导到站内「待我审批」
  render(
    '链接已失效',
    '访问申请的邮件审批已下线，请登录 iWiki 在「待我审批」中处理。',
    false
  );
});

router.post('/:pageId/access-requests', authMiddleware, (req, res) => {
  const row = getPageRow(req.params.pageId);
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const {
    type = 'view',
    message = '',
    approverIds,
  } = req.body as {
    type?: AccessRequestType;
    message?: string;
    approverIds?: string[];
  };
  if (type !== 'view' && type !== 'edit') {
    res.status(400).json({ error: 'type 仅支持 view / edit' });
    return;
  }
  const page = mapPage(row);
  const spaceRow = getSpaceRow(page.spaceId);
  const space = spaceRow ? mapSpace(spaceRow) : null;
  if (type === 'view') {
    const granted = getGrantedPageIds(req.user!.id);
    if (space && canViewPage(page, space, req.user!.id, granted, req.user!.role)) {
      res.status(400).json({ error: '已有访问权限' });
      return;
    }
  } else if (space && canEditPage(page, space, req.user!.id, req.user!.role)) {
    res.status(400).json({ error: '已有编辑权限' });
    return;
  }
  const existing = db
    .prepare(
      'SELECT * FROM access_requests WHERE page_id = ? AND user_id = ? AND type = ? AND status = ?'
    )
    .get(req.params.pageId, req.user!.id, type, 'pending') as AccessRequestRow | undefined;
  if (existing) {
    res.status(200).json({ request: mapAccessRequestDetail(existing) });
    return;
  }
  const id = `req-${nanoid(8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO access_requests (id, page_id, user_id, status, created_at, type, message)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, req.params.pageId, req.user!.id, 'pending', now, type, String(message ?? '').slice(0, 500));

  const created = getAccessRequestRow(id)!;

  // 站内通知：默认告知所有审批人（文档创建人 + 平台管理员），排除申请人自己；
  // 指定 approverIds 时只通知所选审批人，避免与提交后再次提醒造成重复通知。
  const requester = req.user!;
  const requestMessage = String(message ?? '').slice(0, 500);
  const allApprovers = getPageApprovers(page.editorId).filter((a) => a.id !== requester.id);
  const selected =
    Array.isArray(approverIds) && approverIds.length
      ? allApprovers.filter((a) => approverIds.includes(a.id))
      : allApprovers;
  for (const approver of selected.length ? selected : allApprovers) {
    NotificationIntegration.sendAccessRequestNotification(
      approver.id,
      requester.id,
      requester.name,
      page.id,
      page.title,
      requestMessage,
      id,
      type
    ).catch((e) => console.error('[notify] 发送访问申请通知失败:', e));
  }

  res.status(201).json({ request: mapAccessRequestDetail(created) });
});

/** 某文档可选的审批人列表（文档创建人 + 平台管理员），供申请人选择发给谁 */
router.get('/:pageId/approvers', authMiddleware, (req, res) => {
  const row = getPageRow(req.params.pageId);
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  res.json({ approvers: getPageApprovers(page.editorId) });
});

/** 申请人重发站内提醒给审批人（5 分钟频率限制），可指定发给哪些审批人；不再发送邮件 */
router.post('/access-requests/:requestId/remind', authMiddleware, (req, res) => {
  const request = getAccessRequestRow(req.params.requestId);
  if (!request) {
    res.status(404).json({ error: '申请不存在' });
    return;
  }
  if (request.user_id !== req.user!.id) {
    res.status(403).json({ error: '仅申请人可发送提醒' });
    return;
  }
  if (request.status !== 'pending') {
    res.status(400).json({ error: '该申请已处理，无需提醒' });
    return;
  }
  if (request.last_notified_at) {
    const elapsed = Date.now() - new Date(request.last_notified_at).getTime();
    if (elapsed < REMIND_INTERVAL_MS) {
      const waitSec = Math.ceil((REMIND_INTERVAL_MS - elapsed) / 1000);
      res.status(429).json({ error: `发送过于频繁，请 ${Math.ceil(waitSec / 60)} 分钟后再试` });
      return;
    }
  }
  const pageRow = getPageRow(request.page_id);
  const page = pageRow ? mapPage(pageRow) : null;
  if (!page) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const { approverIds } = req.body as { approverIds?: string[] };
  const cleanIds = Array.isArray(approverIds)
    ? approverIds.filter((id): id is string => typeof id === 'string' && !!id)
    : undefined;
  const requester = getUserById(request.user_id);
  const targets = (cleanIds?.length ? cleanIds : getPageApprovers(page.editorId).map((a) => a.id))
    .filter((id) => id !== request.user_id);
  for (const approverId of targets) {
    // 先清掉该审批人对本申请的旧通知，保证「一个申请对一个审批人只有一条待办通知」
    db.prepare(
      `DELETE FROM notifications
         WHERE user_id = ? AND type = 'access_request' AND instr(metadata, ?) > 0`
    ).run(approverId, `"access_request_id":"${request.id}"`);
    NotificationIntegration.sendAccessRequestNotification(
      approverId,
      request.user_id,
      requester?.name ?? request.user_id,
      page.id,
      page.title,
      request.message ?? '',
      request.id,
      request.type ?? 'view'
    ).catch((e) => console.error('[notify] 发送申请提醒失败:', e));
  }
  db.prepare('UPDATE access_requests SET last_notified_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    request.id
  );
  res.json({
    ok: true,
    sentTo: targets.length,
    request: mapAccessRequestDetail(getAccessRequestRow(request.id)!),
  });
});

router.get('/me/access-requests', authMiddleware, (req, res) => {
  const rows = db
    .prepare(
      `SELECT ar.* FROM access_requests ar
       JOIN pages p ON p.id = ar.page_id AND p.deleted_at IS NULL
       WHERE ar.user_id = ? ORDER BY ar.created_at DESC`
    )
    .all(req.user!.id) as AccessRequestRow[];
  res.json({ requests: rows.map(mapAccessRequestDetail) });
});

router.get('/me/pending-approvals', authMiddleware, (req, res) => {
  const userId = req.user!.id;
  const isAdmin = isPlatformAdmin(req.user!.id);
  const rows = db
    .prepare(
      `SELECT ar.* FROM access_requests ar
       INNER JOIN pages p ON p.id = ar.page_id
       WHERE p.deleted_at IS NULL AND ar.status = 'pending' AND (p.editor_id = ? OR ? = 1)
       ORDER BY ar.created_at DESC`
    )
    .all(userId, isAdmin ? 1 : 0) as AccessRequestRow[];
  res.json({ requests: rows.map(mapAccessRequestDetail) });
});

router.get('/:pageId/access-requests/pending', authMiddleware, (req, res) => {
  const row = getPageRow(req.params.pageId);
  if (!row) {
    res.status(404).json({ error: '页面不存在' });
    return;
  }
  const page = mapPage(row);
  if (page.editorId !== req.user!.id && !isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '无权审批' });
    return;
  }
  const rows = db
    .prepare(
      'SELECT * FROM access_requests WHERE page_id = ? AND status = ? ORDER BY created_at DESC'
    )
    .all(req.params.pageId, 'pending') as AccessRequestRow[];
  res.json({ requests: rows.map(mapAccessRequestDetail) });
});

function handleDecision(action: 'approve' | 'reject') {
  return (req: import('express').Request, res: import('express').Response) => {
    const request = getAccessRequestRow(req.params.requestId as string);
    if (!request) {
      res.status(404).json({ error: '申请不存在' });
      return;
    }
    const pageRow = getPageRow(request.page_id);
    if (!pageRow) {
      res.status(404).json({ error: '页面不存在' });
      return;
    }
    const page = mapPage(pageRow);
    if (page.editorId !== req.user!.id && !isPlatformAdmin(req.user!.id)) {
      res.status(403).json({ error: '无权审批' });
      return;
    }
    if (request.status !== 'pending') {
      res.status(400).json({ error: '该申请已处理' });
      return;
    }
    const updated = applyAccessRequestDecision(request, action);

    // 审批完成后，把审批人收到的「访问请求」通知就地更新为结果态，避免残留「允许/拒绝」按钮
    const applicantName = getUserById(request.user_id)?.name ?? request.user_id;
    const resultText =
      action === 'approve'
        ? `您已通过 ${applicantName} 的申请：${page.title}`
        : `您已拒绝 ${applicantName} 的申请：${page.title}`;
    db.prepare(
      `UPDATE notifications
         SET type = 'access_request_handled', title = '审批结果', content = ?, is_read = 1, updated_at = ?
       WHERE type = 'access_request' AND instr(metadata, ?) > 0`
    ).run(resultText, new Date().toISOString(), `"access_request_id":"${request.id}"`);

    // 站内通知：告知申请人审批结果
    const approver = req.user!;
    const notifyResult =
      action === 'approve'
        ? NotificationIntegration.sendAccessGrantedNotification(request.user_id, page.id, page.title, approver.id)
        : NotificationIntegration.sendAccessRejectedNotification(request.user_id, page.id, page.title, approver.id);
    notifyResult.catch((e) => console.error('[notify] 发送审批结果通知失败:', e));

    // 通过申请 = 申请人可见范围变化 → 他在线端的列表实时刷新
    if (action === 'approve') {
      broadcastCatalogChange(page.spaceId, page.parentId ?? null);
    }

    res.json({ request: mapAccessRequestDetail(updated) });
  };
}

router.post('/access-requests/:requestId/approve', authMiddleware, handleDecision('approve'));
router.post('/access-requests/:requestId/reject', authMiddleware, handleDecision('reject'));

router.get('/me/grants', authMiddleware, (req, res) => {
  const grantedPageIds = getGrantedPageIds(req.user!.id);
  res.json({ grantedPageIds });
});

function emailActionResultPage(title: string, desc: string, ok: boolean): string {
  const escape = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const icon = ok
    ? `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#059669" stroke-width="2.5"><path d="M20 6L9 17l-5-5"/></svg>`
    : `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#6b7280" stroke-width="2.5"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>`;
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · iWiki</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f3f4f6;font-family:-apple-system,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">
  <div style="max-width:420px;margin:24px;padding:40px 36px;background:#fff;border:1px solid #e5e7eb;border-radius:16px;text-align:center;">
    <div style="display:inline-flex;align-items:center;justify-content:center;width:56px;height:56px;border-radius:50%;background:${ok ? '#ecfdf5' : '#f3f4f6'};margin-bottom:16px;">${icon}</div>
    <h1 style="margin:0 0 10px;font-size:20px;color:#111827;">${escape(title)}</h1>
    <p style="margin:0 0 24px;font-size:14px;line-height:1.7;color:#6b7280;">${escape(desc)}</p>
    <a href="${mailConfig.publicWebUrl}/me?tab=approvals" style="display:inline-block;padding:10px 24px;background:#1d4ed8;color:#fff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">打开 iWiki</a>
    <p style="margin:20px 0 0;font-size:12px;color:#9ca3af;">iWiki · 软工学院知识库</p>
  </div>
</body>
</html>`;
}

export default router;
