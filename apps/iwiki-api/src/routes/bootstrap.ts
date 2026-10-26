import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import {
  canViewSpace,
  canManageSpace,
  canCreateInSpace,
  getGrantedPageIds,
  getMyTeamIds,
  mapSpace,
} from '../services/permission.js';
import { getUserPendingRequestPageIds } from '../services/access-request.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { ensurePersonalSpace, repairPersonalSpaces } from '../services/personal-space.js';
import { countVisiblePagesByRoot } from '../services/space-tree.js';
import { db } from '../db/init.js';
import { DEFAULT_ORG_ID } from '../constants/organization.js';

const router = Router();

/** 进站只返回空间列表（目录骨架），不返回文档正文/全文目录 */
router.get('/bootstrap', authMiddleware, (req, res) => {
  const userId = req.user!.id;
  repairPersonalSpaces({userId});
  ensurePersonalSpace(userId, req.user!.name);
  const grantedPageIds = getGrantedPageIds(userId);

  // 只装配当前组织的内容（个人空间跟人走，任何组织下都可见）
  const orgId = req.organizationId ?? DEFAULT_ORG_ID;
  const spaceRows = db
    .prepare(
      `SELECT * FROM spaces
       WHERE is_personal = 1 OR COALESCE(NULLIF(org_id, ''), ?) = ?
       ORDER BY updated_at DESC`
    )
    .all(DEFAULT_ORG_ID, orgId) as Parameters<typeof mapSpace>[0][];
  const spaces = spaceRows
    .map(mapSpace)
    .filter((s) => canViewSpace(s, userId))
    .map((s) => ({
      ...s,
      canManage: canManageSpace(s, userId),
      canEdit: canCreateInSpace(s, userId),
    }));

  // 可见文档数统计：侧栏知识库列表直接展示，避免前端为计数再发一次请求。
  // 口径：递归聚合 —— 空间自身 + 全部后代子空间内、当前用户可见的文档数。
  // （根空间文档大多挂在子空间，只数直属层会全部显示 0）
  const countBySpace = countVisiblePagesByRoot(spaces, userId, grantedPageIds);

  const pendingRequestPageIds = getUserPendingRequestPageIds(userId);

  res.json({
    user: {
      id: req.user!.id,
      name: req.user!.name,
      email: req.user!.email,
      avatarUrl: req.user!.avatarUrl,
      oauthId: req.user!.oauthId,
      isPlatformAdmin: isPlatformAdmin(req.user!.id),
      organizationId: req.organizationId,
    },
    spaces: spaces.map((s) => ({ ...s, pageCount: countBySpace.get(s.id) ?? 0 })),
    pages: [],
    grantedPageIds,
    pendingRequestPageIds,
    /** 我所在的用户组 id：前端据此判断文档级用户组授权是否命中 */
    myTeamIds: getMyTeamIds(userId),
  });
});

export default router;
