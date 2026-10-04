import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import {
  deleteCodeWiki,
  cancelQueuedCodeWiki,
  getCodeWikiRow,
  listUserCodeWikis,
  mapCodeWiki,
  registerCodeWiki,
  requestCodeWikiUpdate,
} from '../services/code-wiki.js';
import { getCodeWikiQueueSnapshot } from '../services/code-wiki-queue.js';
import {
  getCodeWikiSettingsForAdmin,
  getUserCodeWikiQuota,
  setCodeWikiDefaultQuota,
} from '../services/code-wiki-settings.js';
import { getCodeWikiProQuota } from '../services/code-wiki-pro-quota.js';
import { ensureCodeWikiSpace, CODE_WIKI_SPACE_ID } from '../services/code-wiki-space.js';
import { isMailConfigured } from '../services/mailer.js';
import {
  applyCodeWikiQuotaDecision,
  createCodeWikiQuotaRequest,
  getCodeWikiQuotaApprovers,
  getCodeWikiQuotaRequestRow,
  listMyCodeWikiQuotaRequests,
  listPendingCodeWikiQuotaRequests,
  mapCodeWikiQuotaRequest,
  notifyCodeWikiQuotaApplicant,
  sendCodeWikiQuotaRequestMail,
} from '../services/code-wiki-quota-request.js';

const router = Router();
const REMIND_INTERVAL_MS = 5 * 60 * 1000;

router.post('/', authMiddleware, (req, res) => {
  const { repoUrl, modelId } = req.body as { repoUrl?: string; modelId?: string };
  if (!repoUrl?.trim()) {
    res.status(400).json({ error: '请填写 Git 仓库地址' });
    return;
  }
  try {
    ensureCodeWikiSpace({userId:req.user!.id});
    const result = registerCodeWiki(req.user!.id, repoUrl.trim(), modelId);
    const status = result.kind === 'created' ? 201 : 200;
    const quotaInfo = getUserCodeWikiQuota(req.user!.id);
    const proQuota = getCodeWikiProQuota(req.user!.id);
    res.status(status).json({
      ...result,
      quota: quotaInfo.quota,
      unlimited: quotaInfo.unlimited,
      used: quotaInfo.used,
      proModelQuota: proQuota,
      spaceId: CODE_WIKI_SPACE_ID,
    });
  } catch (e) {
    const status = (e as { status?: number }).status ?? 400;
    res.status(status).json({ error: e instanceof Error ? e.message : '登记失败' });
  }
});

router.get('/me', authMiddleware, (req, res) => {
  ensureCodeWikiSpace({userId:req.user!.id});
  const quotaInfo = getUserCodeWikiQuota(req.user!.id);
  const proQuota = getCodeWikiProQuota(req.user!.id);
  res.json({
    items: listUserCodeWikis(req.user!.id).map((wiki) => ({
      ...wiki,
      queue: getCodeWikiQueueSnapshot(wiki.id),
    })),
    quota: quotaInfo.quota,
    unlimited: quotaInfo.unlimited,
    used: quotaInfo.used,
    proModelQuota: proQuota,
    spaceId: CODE_WIKI_SPACE_ID,
  });
});

/** 平台管理员列表（配额申请可选审批人） */
router.get('/quota-approvers', authMiddleware, (_req, res) => {
  res.json({ approvers: getCodeWikiQuotaApprovers() });
});

router.get('/quota-requests/me', authMiddleware, (req, res) => {
  res.json({ requests: listMyCodeWikiQuotaRequests(req.user!.id) });
});

router.get('/quota-requests/pending', authMiddleware, (req, res) => {
  if (!isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '需要平台管理员' });
    return;
  }
  res.json({ requests: listPendingCodeWikiQuotaRequests() });
});

router.post('/quota-requests', authMiddleware, (req, res) => {
  const { requestedQuota, message } = (req.body || {}) as {
    requestedQuota?: number;
    message?: string;
  };
  if (requestedQuota == null || !Number.isFinite(Number(requestedQuota))) {
    res.status(400).json({ error: '请填写申请上限数目' });
    return;
  }
  try {
    const result = createCodeWikiQuotaRequest(
      req.user!.id,
      Number(requestedQuota),
      message
    );
    res.status(result.kind === 'created' ? 201 : 200).json(result);
  } catch (e) {
    const status = (e as { status?: number }).status ?? 400;
    res.status(status).json({ error: e instanceof Error ? e.message : '申请失败' });
  }
});

router.post('/quota-requests/:requestId/remind', authMiddleware, async (req, res) => {
  const request = getCodeWikiQuotaRequestRow(req.params.requestId);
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
  if (!isMailConfigured()) {
    res.status(503).json({ error: '未配置邮件服务' });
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
  const { approverIds } = (req.body || {}) as { approverIds?: string[] };
  const cleanIds = Array.isArray(approverIds)
    ? approverIds.filter((id): id is string => typeof id === 'string' && !!id)
    : undefined;
  try {
    const sentTo = await sendCodeWikiQuotaRequestMail(request, cleanIds);
    res.json({
      ok: true,
      sentTo,
      request: mapCodeWikiQuotaRequest(getCodeWikiQuotaRequestRow(request.id)!),
    });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : '邮件发送失败' });
  }
});

function handleQuotaDecision(action: 'approve' | 'reject') {
  return (req: import('express').Request, res: import('express').Response) => {
    if (!isPlatformAdmin(req.user!.id)) {
      res.status(403).json({ error: '需要平台管理员' });
      return;
    }
    const request = getCodeWikiQuotaRequestRow(req.params.requestId as string);
    if (!request) {
      res.status(404).json({ error: '申请不存在' });
      return;
    }
    if (request.status !== 'pending') {
      res.status(400).json({ error: '该申请已处理' });
      return;
    }
    const updated = applyCodeWikiQuotaDecision(request, action, req.user!.id);
    notifyCodeWikiQuotaApplicant(updated, action === 'approve');
    res.json({ request: mapCodeWikiQuotaRequest(updated) });
  };
}

router.post(
  '/quota-requests/:requestId/approve',
  authMiddleware,
  handleQuotaDecision('approve')
);
router.post(
  '/quota-requests/:requestId/reject',
  authMiddleware,
  handleQuotaDecision('reject')
);

router.get('/:id', authMiddleware, (req, res) => {
  const row = getCodeWikiRow(req.params.id);
  if (!row) {
    res.status(404).json({ error: '记录不存在' });
    return;
  }
  if (row.user_id !== req.user!.id && !isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '无权查看该任务' });
    return;
  }
  res.json({
    wiki: {
      ...mapCodeWiki(row),
      queue: getCodeWikiQueueSnapshot(row.id),
    },
    spaceId: CODE_WIKI_SPACE_ID,
  });
});

/** 取消排队（仅尚未开始执行时可取消） */
router.post('/:id/cancel', authMiddleware, (req, res) => {
  try {
    const asAdmin = isPlatformAdmin(req.user!.id);
    const result = cancelQueuedCodeWiki(req.user!.id, req.params.id, asAdmin);
    res.json(result);
  } catch (e) {
    const status = (e as { status?: number }).status ?? 400;
    res.status(status).json({ error: e instanceof Error ? e.message : '取消失败' });
  }
});

router.post('/:id/update', authMiddleware, (req, res) => {
  try {
    const { modelId } = (req.body || {}) as { modelId?: string };
    const wiki = requestCodeWikiUpdate(req.user!.id, req.params.id, modelId);
    res.json({ wiki });
  } catch (e) {
    const status = (e as { status?: number }).status ?? 400;
    res.status(status).json({ error: e instanceof Error ? e.message : '更新失败' });
  }
});

/** 失败后重试（与 update 相同入队逻辑，语义更清晰） */
router.post('/:id/retry', authMiddleware, (req, res) => {
  try {
    const { modelId } = (req.body || {}) as { modelId?: string };
    const wiki = requestCodeWikiUpdate(req.user!.id, req.params.id, modelId);
    res.json({ wiki });
  } catch (e) {
    const status = (e as { status?: number }).status ?? 400;
    res.status(status).json({ error: e instanceof Error ? e.message : '重试失败' });
  }
});

router.delete('/:id', authMiddleware, (req, res) => {
  try {
    const asAdmin = isPlatformAdmin(req.user!.id);
    const result = deleteCodeWiki(req.user!.id, req.params.id, asAdmin);
    res.json(result);
  } catch (e) {
    const status = (e as { status?: number }).status ?? 400;
    res.status(status).json({ error: e instanceof Error ? e.message : '删除失败' });
  }
});

/** 管理员：配额设置（挂在本路由下需 admin 校验） */
router.get('/admin/settings', authMiddleware, (req, res) => {
  if (!isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '需要平台管理员' });
    return;
  }
  res.json(getCodeWikiSettingsForAdmin());
});

router.put('/admin/settings', authMiddleware, (req, res) => {
  if (!isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '需要平台管理员' });
    return;
  }
  const { defaultQuota } = req.body as { defaultQuota?: number };
  if (defaultQuota == null || !Number.isFinite(Number(defaultQuota))) {
    res.status(400).json({ error: '缺少 defaultQuota' });
    return;
  }
  const n = setCodeWikiDefaultQuota(Number(defaultQuota), req.user!.id);
  res.json({ defaultQuota: n });
});

export default router;
