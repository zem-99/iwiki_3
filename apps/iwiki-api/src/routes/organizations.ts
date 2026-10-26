import { Router, type Request, type Response } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { db } from '../db/init.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { getUserById } from '../services/permission.js';
import {
  addOrganizationMember,
  canManageOrganization,
  cancelOrgJoinRequest,
  createOrganization,
  createOrgJoinRequest,
  decideOrgJoinRequest,
  getOrganization,
  getOrganizationHome,
  getUserMembership,
  listAllOrganizations,
  listOrganizationMembers,
  listOrgJoinRequests,
  listUserJoinRequests,
  listUserOrganizations,
  removeOrganizationMember,
  resolveActiveOrganizationId,
  searchJoinableOrganizations,
  setOrganizationMemberRole,
  updateOrganization,
  type OrgJoinRequestStatus,
  type OrganizationRole,
} from '../services/organization.js';

const router = Router();

function canSeeOrganization(userId: string, orgId: string): boolean {
  return isPlatformAdmin(userId) || Boolean(getUserMembership(userId, orgId));
}

function parseName(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** 我的组织列表（登录即可）。平台管理员额外可拿全部组织用于管理页 */
router.get('/', authMiddleware, (req, res) => {
  const wantAll = String(req.query.all ?? '') === '1';
  if (wantAll && isPlatformAdmin(req.user!.id)) {
    res.json({ organizations: listAllOrganizations(), mine: listUserOrganizations(req.user!.id) });
    return;
  }
  res.json({
    organizations: listUserOrganizations(req.user!.id),
    activeOrganizationId: req.organizationId,
  });
});

/** 新建组织：仅平台管理员。默认同步建好根空间 + 首页，管理员再替换成自己的文档 */
router.post('/', authMiddleware, (req, res) => {
  if (!isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '仅平台管理员可创建组织' });
    return;
  }
  const body = req.body as {
    name?: unknown;
    slug?: unknown;
    description?: unknown;
    themeColor?: unknown;
    createRootSpace?: unknown;
  };
  const name = parseName(body.name);
  if (!name) {
    res.status(400).json({ error: '缺少组织名称' });
    return;
  }
  try {
    const result = createOrganization({
      name,
      slug: parseName(body.slug),
      description: typeof body.description === 'string' ? body.description : '',
      themeColor: typeof body.themeColor === 'string' ? body.themeColor : undefined,
      createdBy: req.user!.id,
      createRootSpace: body.createRootSpace !== false,
    });
    res.status(201).json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : '创建组织失败';
    res.status(message.includes('已被占用') ? 409 : 400).json({ error: message });
  }
});

/** 可搜索、可申请加入的组织（登录即可，未加入组织的用户也能用） */
router.get('/joinable', authMiddleware, (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  res.json({ organizations: searchJoinableOrganizations(req.user!.id, q) });
});

/** 我的加入申请（含审批状态） */
router.get('/join-requests/mine', authMiddleware, (req, res) => {
  res.json({ requests: listUserJoinRequests(req.user!.id) });
});

/** 撤销自己尚未审批的申请 */
router.post('/join-requests/:requestId/cancel', authMiddleware, (req, res) => {
  const ok = cancelOrgJoinRequest(req.params.requestId, req.user!.id);
  if (!ok) {
    res.status(404).json({ error: '申请不存在或已处理' });
    return;
  }
  res.json({ ok: true });
});

/** 提交加入申请 */
router.post('/:orgId/join-requests', authMiddleware, (req, res) => {
  const orgId = req.params.orgId;
  if (!getOrganization(orgId)) {
    res.status(404).json({ error: '组织不存在' });
    return;
  }
  const message = typeof (req.body as { message?: unknown }).message === 'string'
    ? (req.body as { message: string }).message
    : '';
  try {
    const request = createOrgJoinRequest(orgId, req.user!.id, message);
    res.status(201).json({ request });
  } catch (e) {
    const msg = e instanceof Error ? e.message : '提交申请失败';
    res.status(msg.includes('已经是') || msg.includes('等待') ? 409 : 400).json({ error: msg });
  }
});

/** 组织管理员查看加入申请 */
router.get('/:orgId/join-requests', authMiddleware, (req, res) => {
  const orgId = req.params.orgId;
  if (!getOrganization(orgId)) {
    res.status(404).json({ error: '组织不存在' });
    return;
  }
  if (!canManageOrganization(req.user!.id, orgId)) {
    res.status(403).json({ error: '无权查看该组织的加入申请' });
    return;
  }
  const raw = String(req.query.status ?? 'pending');
  const status: OrgJoinRequestStatus =
    raw === 'approved' || raw === 'rejected' || raw === 'cancelled' ? raw : 'pending';
  res.json({ requests: listOrgJoinRequests(orgId, status) });
});

/** 审批通过 / 拒绝 */
function decideHandler(approve: boolean) {
  return (req: Request, res: Response) => {
    const orgId = req.params.orgId;
    if (!getOrganization(orgId)) {
      res.status(404).json({ error: '组织不存在' });
      return;
    }
    if (!canManageOrganization(req.user!.id, orgId)) {
      res.status(403).json({ error: '无权管理该组织成员' });
      return;
    }
    try {
      const request = decideOrgJoinRequest(orgId, req.params.requestId, req.user!.id, approve);
      res.json({ request });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : '处理申请失败' });
    }
  };
}

router.post('/:orgId/join-requests/:requestId/approve', authMiddleware, decideHandler(true));
router.post('/:orgId/join-requests/:requestId/reject', authMiddleware, decideHandler(false));

/** 组织详情（成员可见；含主页面/根页面/根空间配置） */
router.get('/:orgId', authMiddleware, (req, res) => {
  const org = getOrganization(req.params.orgId);
  if (!org || !canSeeOrganization(req.user!.id, org.id)) {
    res.status(404).json({ error: '组织不存在' });
    return;
  }
  res.json({
    organization: org,
    membership: getUserMembership(req.user!.id, org.id) ?? null,
    home: getOrganizationHome(org.id),
    canManage: canManageOrganization(req.user!.id, org.id),
  });
});

/** 修改组织信息 / 首页模式 / 主页面 / 根页面 / 根空间 */
router.put('/:orgId', authMiddleware, (req, res) => {
  const orgId = req.params.orgId;
  if (!getOrganization(orgId)) {
    res.status(404).json({ error: '组织不存在' });
    return;
  }
  if (!canManageOrganization(req.user!.id, orgId)) {
    res.status(403).json({ error: '无权管理该组织' });
    return;
  }
  const body = req.body as Record<string, unknown>;
  const homeModeRaw = body.homeMode;
  if (homeModeRaw !== undefined && homeModeRaw !== 'portal' && homeModeRaw !== 'page') {
    res.status(400).json({ error: 'homeMode 只能是 portal 或 page' });
    return;
  }
  try {
    const organization = updateOrganization(orgId, {
      name: parseName(body.name),
      description: typeof body.description === 'string' ? body.description : undefined,
      themeColor: typeof body.themeColor === 'string' ? body.themeColor : undefined,
      homeMode: homeModeRaw as 'portal' | 'page' | undefined,
      homePageId:
        body.homePageId === null
          ? null
          : typeof body.homePageId === 'string'
            ? body.homePageId
            : undefined,
      rootPageId:
        body.rootPageId === null
          ? null
          : typeof body.rootPageId === 'string'
            ? body.rootPageId
            : undefined,
      rootSpaceId:
        body.rootSpaceId === null
          ? null
          : typeof body.rootSpaceId === 'string'
            ? body.rootSpaceId
            : undefined,
      createRootSpace: body.createRootSpace === true,
      actorId: req.user!.id,
    });
    res.json({ organization, home: getOrganizationHome(orgId) });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '更新组织失败' });
  }
});

/** 删除组织：默认组织不可删；组织内还有共享空间时拒绝，避免误删内容 */
router.delete('/:orgId', authMiddleware, (req, res) => {
  if (!isPlatformAdmin(req.user!.id)) {
    res.status(403).json({ error: '仅平台管理员可删除组织' });
    return;
  }
  const org = getOrganization(req.params.orgId);
  if (!org) {
    res.status(404).json({ error: '组织不存在' });
    return;
  }
  if (org.isDefault) {
    res.status(409).json({ error: '默认组织（SSE）不可删除' });
    return;
  }
  const spaces = db
    .prepare('SELECT COUNT(*) AS c FROM spaces WHERE org_id = ? AND is_personal != 1')
    .get(org.id) as { c: number };
  if (spaces.c > 0) {
    res.status(409).json({ error: `组织内还有 ${spaces.c} 个共享空间，请先删除或转移` });
    return;
  }
  db.transaction(() => {
    db.prepare('DELETE FROM org_members WHERE org_id = ?').run(org.id);
    db.prepare('DELETE FROM organizations WHERE id = ?').run(org.id);
  })();
  res.json({ ok: true });
});

/** 成员列表：组织管理员或平台管理员可见 */
router.get('/:orgId/members', authMiddleware, (req, res) => {
  const orgId = req.params.orgId;
  if (!getOrganization(orgId)) {
    res.status(404).json({ error: '组织不存在' });
    return;
  }
  if (!canManageOrganization(req.user!.id, orgId)) {
    res.status(403).json({ error: '无权查看该组织成员' });
    return;
  }
  res.json({ members: listOrganizationMembers(orgId) });
});

/** 添加成员：必须是站内已有用户（先由本人 SSO 登录一次，或由平台管理员添加） */
router.post('/:orgId/members', authMiddleware, (req, res) => {
  const orgId = req.params.orgId;
  if (!getOrganization(orgId)) {
    res.status(404).json({ error: '组织不存在' });
    return;
  }
  if (!canManageOrganization(req.user!.id, orgId)) {
    res.status(403).json({ error: '无权管理该组织成员' });
    return;
  }
  const body = req.body as { userId?: unknown; role?: unknown };
  const userIds = Array.isArray(body.userId)
    ? body.userId.filter((v): v is string => typeof v === 'string')
    : typeof body.userId === 'string'
      ? [body.userId]
      : [];
  if (!userIds.length) {
    res.status(400).json({ error: '缺少 userId' });
    return;
  }
  const role = body.role === 'owner' || body.role === 'admin' ? body.role : 'member';
  // 只有平台管理员或组织 owner 能授予 owner/admin
  const actorRole = getUserMembership(req.user!.id, orgId)?.role;
  if (role !== 'member' && !isPlatformAdmin(req.user!.id) && actorRole !== 'owner') {
    res.status(403).json({ error: '仅组织所有者可添加管理员/所有者' });
    return;
  }
  const added: string[] = [];
  try {
    db.transaction(() => {
      for (const userId of [...new Set(userIds)]) {
        if (!getUserById(userId)) throw new Error(`用户不存在：${userId}`);
        addOrganizationMember(orgId, userId, role);
        added.push(userId);
      }
    })();
    res.status(201).json({ ok: true, added: added.length });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '添加成员失败' });
  }
});

/** 调整成员角色 */
router.put('/:orgId/members/:userId', authMiddleware, (req, res) => {
  const orgId = req.params.orgId;
  if (!getOrganization(orgId)) {
    res.status(404).json({ error: '组织不存在' });
    return;
  }
  if (!canManageOrganization(req.user!.id, orgId)) {
    res.status(403).json({ error: '无权管理该组织成员' });
    return;
  }
  const role = (req.body as { role?: unknown }).role;
  if (role !== 'owner' && role !== 'admin' && role !== 'member') {
    res.status(400).json({ error: '角色无效' });
    return;
  }
  const target = getUserMembership(req.params.userId, orgId);
  if (!target) {
    res.status(404).json({ error: '成员不存在' });
    return;
  }
  if (
    (role === 'owner' || target.role === 'owner') &&
    !isPlatformAdmin(req.user!.id) &&
    getUserMembership(req.user!.id, orgId)?.role !== 'owner'
  ) {
    res.status(403).json({ error: '仅组织所有者可调整所有者身份' });
    return;
  }
  try {
    setOrganizationMemberRole(orgId, req.params.userId, role as OrganizationRole);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '调整角色失败' });
  }
});

/** 移除成员：至少保留一名所有者 */
router.delete('/:orgId/members/:userId', authMiddleware, (req, res) => {
  const orgId = req.params.orgId;
  if (!getOrganization(orgId)) {
    res.status(404).json({ error: '组织不存在' });
    return;
  }
  if (!canManageOrganization(req.user!.id, orgId)) {
    res.status(403).json({ error: '无权管理该组织成员' });
    return;
  }
  try {
    removeOrganizationMember(orgId, req.params.userId);
    // 被移除的用户如果把这个组织设为主组织，回退到仍属于的组织；一个都不剩则清空
    const remaining = resolveActiveOrganizationId(req.params.userId) ?? null;
    db.prepare(
      `UPDATE users SET org_id = ? WHERE id = ? AND (org_id IS NULL OR org_id = '' OR org_id = ?)`
    ).run(remaining, req.params.userId, orgId);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '移除成员失败' });
  }
});

export default router;