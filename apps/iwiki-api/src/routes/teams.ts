import { Router } from 'express';
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { authMiddleware } from '../middleware/auth.js';
import { enforceTeamOrganization } from '../middleware/org-scope.js';
import { DEFAULT_ORG_ID } from '../constants/organization.js';
import { isOrganizationMember, isTeamInOrganization } from '../services/organization.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { DEFAULT_TEAM_ID } from '../services/default-team.js';
import { getMyTeamIds, mapSpace } from '../services/permission.js';
import { NotificationIntegration } from '../services/notification/notification-integration.js';
import {
  addTeamMember,
  createInvite,
  decideJoinRequest,
  getInvite,
  getTeamRow,
  isTeamManager,
  joinOrApply,
  listInvites,
  listJoinableTeams,
  listMyJoinRequests,
  listTeamJoinRequests,
  normalizeJoinMode,
  normalizeRole,
  notifyJoined,
  redeemInvite,
  revokeInvite,
  roleFor,
  teamExists,
} from '../services/team-join.js';
import type { DocumentTemplate, EditorMode, TeamJoinMode, TeamMemberRole } from '../types.js';

const router = Router();

// 组织隔离：用户组按组织划分，跨组织的 teamId 一律 404
router.use(authMiddleware, enforceTeamOrganization);

const ROLE_LABEL: Record<TeamMemberRole, string> = {
  owner: '所有者',
  admin: '管理员',
  member: '普通成员',
};

type DocumentTemplateRow = {
  id: string;
  team_id: string;
  name: string;
  description: string;
  content: string;
  editor_mode: string;
  created_by: string;
  created_at: string;
  updated_at: string;
};

function mapDocumentTemplate(row: DocumentTemplateRow): DocumentTemplate {
  return {
    id: row.id,
    teamId: row.team_id,
    name: row.name,
    description: row.description,
    content: row.content,
    editorMode: row.editor_mode === 'markdown' ? 'markdown' : 'rich',
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeEditorMode(value: unknown): EditorMode {
  return value === 'markdown' ? 'markdown' : 'rich';
}

function canViewTeam(teamId: string, userId: string) {
  return isPlatformAdmin(userId) || Boolean(roleFor(teamId, userId));
}

const canManage = isTeamManager;

// ---------------------------------------------------------------------------
// 我的团队 / 新建团队
// ---------------------------------------------------------------------------

router.get('/', authMiddleware, (req, res) => {
  const userId = req.user!.id;
  const orgId = req.organizationId ?? DEFAULT_ORG_ID;
  const rows = db.prepare(`
    SELECT t.id, t.name, t.description, t.created_by AS createdBy,
           t.created_at AS createdAt, t.updated_at AS updatedAt, tm.role AS myRole,
           t.join_mode AS joinMode,
           (SELECT COUNT(*) FROM team_members x WHERE x.team_id = t.id) AS memberCount,
           (SELECT COUNT(*) FROM spaces s WHERE s.team_id = t.id) AS spaceCount,
           (SELECT COUNT(*) FROM team_join_requests jr WHERE jr.team_id = t.id AND jr.status = 'pending') AS pendingCount
    FROM teams t LEFT JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = ?
    WHERE t.id <> ?
      AND COALESCE(NULLIF(t.org_id, ''), ?) = ?
      AND (? = 1 OR tm.user_id IS NOT NULL)
    ORDER BY COALESCE(t.updated_at, t.created_at, '') DESC, t.name COLLATE NOCASE
  `).all(userId, DEFAULT_TEAM_ID, DEFAULT_ORG_ID, orgId, isPlatformAdmin(userId) ? 1 : 0);
  res.json({ teams: rows });
});

router.post('/', authMiddleware, (req, res) => {
  const { name, description = '' } = req.body as { name?: string; description?: string };
  if (!name?.trim()) return void res.status(400).json({ error: '缺少用户组名称' });
  const id = `team-${nanoid(8)}`;
  const now = new Date().toISOString();
  const orgId = req.organizationId ?? DEFAULT_ORG_ID;
  db.transaction(() => {
    db.prepare(
      `INSERT INTO teams (id, name, description, created_by, created_at, updated_at, join_mode, org_id)
       VALUES (?, ?, ?, ?, ?, ?, 'approval', ?)`
    ).run(id, name.trim(), description.trim(), req.user!.id, now, now, orgId);
    db.prepare(`INSERT INTO team_members (team_id, user_id, role, joined_at, added_by) VALUES (?, ?, 'owner', ?, ?)`)
      .run(id, req.user!.id, now, req.user!.id);
  })();
  res.status(201).json({
    team: {
      id,
      name: name.trim(),
      description: description.trim(),
      myRole: 'owner',
      memberCount: 1,
      spaceCount: 0,
      joinMode: 'approval',
    },
  });
});

// ---------------------------------------------------------------------------
// 可加入团队 / 我的申请（静态路径必须注册在 /:teamId 之前）
// ---------------------------------------------------------------------------

/** 浏览可自助加入的用户组（排除已加入的与 closed 的） */
router.get('/discover', authMiddleware, (req, res) => {
  const q = String(req.query.q ?? '');
  res.json({ teams: listJoinableTeams(req.user!.id, q, req.organizationId) });
});

/** 我发起的入组申请 */
router.get('/me/join-requests', authMiddleware, (req, res) => {
  res.json({ requests: listMyJoinRequests(req.user!.id) });
});

/**
 * 我所在的用户组 id 列表（轻量）。
 * 前端据此判断「文档级用户组授权」是否命中；入组/退组后可即时刷新，无需整站重新 bootstrap。
 */
router.get('/me/ids', authMiddleware, (req, res) => {
  res.json({ teamIds: getMyTeamIds(req.user!.id) });
});

/** 邀请码预览：登录后可见团队名与角色，用于加入确认页 */
router.get('/invites/:code', authMiddleware, (req, res) => {
  const invite = getInvite(req.params.code);
  // 邀请码指向的用户组必须属于当前组织，避免凭码跨组织入组
  if (!invite || !isTeamInOrganization(invite.teamId, req.organizationId)) {
    return void res.status(404).json({ error: '邀请码不存在' });
  }
  res.json({
    invite: {
      code: invite.code,
      teamId: invite.teamId,
      teamName: invite.teamName,
      role: invite.role,
      roleLabel: ROLE_LABEL[invite.role],
      expired: invite.expired,
      alreadyMember: Boolean(roleFor(invite.teamId, req.user!.id)),
    },
  });
});

/** 接受邀请码加入 */
router.post('/invites/:code/accept', authMiddleware, (req, res) => {
  try {
    const invite = getInvite(req.params.code);
    if (!invite || !isTeamInOrganization(invite.teamId, req.organizationId)) {
      res.status(404).json({ error: '邀请码不存在' });
      return;
    }
    const result = redeemInvite(req.params.code, req.user!);
    res.json({ outcome: result.status, teamId: result.teamId, teamName: result.teamName });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '加入失败' });
  }
});

// ---------------------------------------------------------------------------
// 文档模板库
// ---------------------------------------------------------------------------

router.get('/:teamId/templates', authMiddleware, (req, res) => {
  const teamId = req.params.teamId;
  const userId = req.user!.id;
  if (!teamExists(teamId)) return void res.status(404).json({ error: '用户组不存在' });
  if (!canViewTeam(teamId, userId)) return void res.status(403).json({ error: '无权查看该团队模板库' });

  const rows = db
    .prepare('SELECT * FROM document_templates WHERE team_id = ? ORDER BY updated_at DESC, name COLLATE NOCASE')
    .all(teamId) as DocumentTemplateRow[];
  res.json({ templates: rows.map(mapDocumentTemplate), canManage: canManage(teamId, userId) });
});

router.post('/:teamId/templates', authMiddleware, (req, res) => {
  const teamId = req.params.teamId;
  const userId = req.user!.id;
  if (!teamExists(teamId)) return void res.status(404).json({ error: '用户组不存在' });
  if (!canManage(teamId, userId)) return void res.status(403).json({ error: '仅团队管理员可新建模板' });

  const { name, description = '', content = '', editorMode = 'rich' } = req.body as {
    name?: string;
    description?: string;
    content?: string;
    editorMode?: EditorMode;
  };
  if (!name?.trim()) return void res.status(400).json({ error: '缺少模板名称' });

  const id = `tpl-${nanoid(10)}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO document_templates
      (id, team_id, name, description, content, editor_mode, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, teamId, name.trim(), description.trim(), content, normalizeEditorMode(editorMode),
    userId, now, now
  );
  const row = db.prepare('SELECT * FROM document_templates WHERE id = ?').get(id) as DocumentTemplateRow;
  res.status(201).json({ template: mapDocumentTemplate(row) });
});

router.put('/:teamId/templates/:templateId', authMiddleware, (req, res) => {
  const { teamId, templateId } = req.params;
  const userId = req.user!.id;
  if (!teamExists(teamId)) return void res.status(404).json({ error: '用户组不存在' });
  if (!canManage(teamId, userId)) return void res.status(403).json({ error: '仅团队管理员可编辑模板' });

  const existing = db
    .prepare('SELECT * FROM document_templates WHERE id = ? AND team_id = ?')
    .get(templateId, teamId) as DocumentTemplateRow | undefined;
  if (!existing) return void res.status(404).json({ error: '模板不存在' });

  const body = req.body as {
    name?: string;
    description?: string;
    content?: string;
    editorMode?: EditorMode;
  };
  const name = body.name === undefined ? existing.name : body.name.trim();
  if (!name) return void res.status(400).json({ error: '模板名称不能为空' });
  const description = body.description === undefined ? existing.description : body.description.trim();
  const content = body.content === undefined ? existing.content : body.content;
  const editorMode = body.editorMode === undefined
    ? normalizeEditorMode(existing.editor_mode)
    : normalizeEditorMode(body.editorMode);
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE document_templates
       SET name = ?, description = ?, content = ?, editor_mode = ?, updated_at = ?
     WHERE id = ? AND team_id = ?
  `).run(name, description, content, editorMode, now, templateId, teamId);
  const row = db.prepare('SELECT * FROM document_templates WHERE id = ?').get(templateId) as DocumentTemplateRow;
  res.json({ template: mapDocumentTemplate(row) });
});

router.delete('/:teamId/templates/:templateId', authMiddleware, (req, res) => {
  const { teamId, templateId } = req.params;
  const userId = req.user!.id;
  if (!teamExists(teamId)) return void res.status(404).json({ error: '用户组不存在' });
  if (!canManage(teamId, userId)) return void res.status(403).json({ error: '仅团队管理员可删除模板' });

  const result = db
    .prepare('DELETE FROM document_templates WHERE id = ? AND team_id = ?')
    .run(templateId, teamId);
  if (!result.changes) return void res.status(404).json({ error: '模板不存在' });
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 自助加入 / 入组申请审批
// ---------------------------------------------------------------------------

/** 自助加入：open 直接入组，approval 生成待审批申请 */
router.post('/:teamId/join', authMiddleware, (req, res) => {
  const teamId = req.params.teamId;
  if (!teamExists(teamId)) return void res.status(404).json({ error: '用户组不存在' });
  const { message = '' } = req.body as { message?: string };
  try {
    const team = getTeamRow(teamId)!;
    const outcome = joinOrApply(team, req.user!, message);
    if (outcome.status === 'joined') {
      return void res.json({ status: 'joined', teamId, joinMode: 'open' });
    }
    res.status(202).json({ status: 'pending', joinMode: 'approval', request: outcome.request });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : '加入失败' });
  }
});

/** 管理端：待审批 / 历史入组申请 */
router.get('/:teamId/join-requests', authMiddleware, (req, res) => {
  const teamId = req.params.teamId;
  if (!teamExists(teamId)) return void res.status(404).json({ error: '用户组不存在' });
  if (!canManage(teamId, req.user!.id)) return void res.status(403).json({ error: '无权查看入组申请' });
  const status = String(req.query.status ?? 'pending');
  res.json({ requests: listTeamJoinRequests(teamId, status === 'all' ? undefined : 'pending') });
});

function handleJoinDecision(action: 'approve' | 'reject') {
  return (req: import('express').Request, res: import('express').Response) => {
    const teamId = req.params.teamId;
    if (!teamExists(teamId)) return void res.status(404).json({ error: '用户组不存在' });
    if (!canManage(teamId, req.user!.id)) return void res.status(403).json({ error: '无权审批入组申请' });
    try {
      const updated = decideJoinRequest(teamId, req.params.requestId, action, req.user!.id);
      res.json({ request: updated });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : '处理失败' });
    }
  };
}

router.post('/:teamId/join-requests/:requestId/approve', authMiddleware, handleJoinDecision('approve'));
router.post('/:teamId/join-requests/:requestId/reject', authMiddleware, handleJoinDecision('reject'));

// ---------------------------------------------------------------------------
// 邀请码
// ---------------------------------------------------------------------------

router.get('/:teamId/invites', authMiddleware, (req, res) => {
  const teamId = req.params.teamId;
  if (!teamExists(teamId)) return void res.status(404).json({ error: '用户组不存在' });
  if (!canManage(teamId, req.user!.id)) return void res.status(403).json({ error: '无权查看邀请码' });
  res.json({ invites: listInvites(teamId) });
});

router.post('/:teamId/invites', authMiddleware, (req, res) => {
  const teamId = req.params.teamId;
  if (!teamExists(teamId)) return void res.status(404).json({ error: '用户组不存在' });
  if (!canManage(teamId, req.user!.id)) return void res.status(403).json({ error: '无权生成邀请码' });
  const { role = 'member', expiresInDays = 7, maxUses = null } = req.body as {
    role?: TeamMemberRole;
    expiresInDays?: number | null;
    maxUses?: number | null;
  };
  const normalizedRole = normalizeRole(role);
  if (normalizedRole === 'owner' && roleFor(teamId, req.user!.id) !== 'owner' && !isPlatformAdmin(req.user!.id)) {
    return void res.status(403).json({ error: '仅所有者可生成所有者角色的邀请码' });
  }
  const invite = createInvite(teamId, normalizedRole, req.user!.id, { expiresInDays, maxUses });
  res.status(201).json({ invite });
});

router.delete('/:teamId/invites/:code', authMiddleware, (req, res) => {
  const teamId = req.params.teamId;
  if (!teamExists(teamId)) return void res.status(404).json({ error: '用户组不存在' });
  if (!canManage(teamId, req.user!.id)) return void res.status(403).json({ error: '无权撤销邀请码' });
  if (!revokeInvite(teamId, req.params.code)) {
    return void res.status(404).json({ error: '邀请码不存在' });
  }
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 团队自身
// ---------------------------------------------------------------------------

router.get('/:teamId', authMiddleware, (req, res) => {
  const id = req.params.teamId;
  if (!teamExists(id)) return void res.status(404).json({ error: '用户组不存在' });
  const myRole = roleFor(id, req.user!.id);
  if (!myRole && !isPlatformAdmin(req.user!.id)) return void res.status(403).json({ error: '无权查看该用户组' });
  const team = db.prepare(`SELECT id, name, description, created_by AS createdBy, created_at AS createdAt, updated_at AS updatedAt, join_mode AS joinMode FROM teams WHERE id = ?`).get(id);
  const memberCount = (db.prepare('SELECT COUNT(*) c FROM team_members WHERE team_id = ?').get(id) as { c: number }).c;
  const spaceCount = (db.prepare('SELECT COUNT(*) c FROM spaces WHERE team_id = ?').get(id) as { c: number }).c;
  const pendingCount = (
    db.prepare(`SELECT COUNT(*) c FROM team_join_requests WHERE team_id = ? AND status = 'pending'`).get(id) as { c: number }
  ).c;
  res.json({ team: { ...(team as object), myRole, memberCount, spaceCount, pendingCount } });
});

router.put('/:teamId', authMiddleware, (req, res) => {
  const id = req.params.teamId;
  if (!teamExists(id)) return void res.status(404).json({ error: '用户组不存在' });
  if (!canManage(id, req.user!.id)) return void res.status(403).json({ error: '无权管理该用户组' });
  const { name, description, joinMode } = req.body as {
    name?: string;
    description?: string;
    joinMode?: TeamJoinMode;
  };
  if (!name?.trim() && description === undefined && joinMode === undefined) {
    return void res.status(400).json({ error: '缺少要更新的字段' });
  }
  if (name?.trim()) db.prepare('UPDATE teams SET name = ? WHERE id = ?').run(name.trim(), id);
  if (description !== undefined) db.prepare('UPDATE teams SET description = ? WHERE id = ?').run(description.trim(), id);
  if (joinMode !== undefined) db.prepare('UPDATE teams SET join_mode = ? WHERE id = ?').run(normalizeJoinMode(joinMode), id);
  db.prepare('UPDATE teams SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  res.json({
    team: db.prepare('SELECT id, name, description, join_mode AS joinMode FROM teams WHERE id = ?').get(id),
  });
});

router.delete('/:teamId', authMiddleware, (req, res) => {
  const id = req.params.teamId;
  if (!teamExists(id)) return void res.status(404).json({ error: '用户组不存在' });
  const role = roleFor(id, req.user!.id);
  // 所有者与组管理员可解散；平台管理员兜底
  if (!isPlatformAdmin(req.user!.id) && role !== 'owner' && role !== 'admin') {
    return void res.status(403).json({ error: '仅所有者或组管理员可删除用户组' });
  }
  const count = (db.prepare('SELECT COUNT(*) c FROM spaces WHERE team_id = ?').get(id) as { c: number }).c;
  if (count) return void res.status(409).json({ error: '请先删除或转移该用户组的团队空间' });
  // 成员、邀请码、入组申请、空间/页面的用户组授权均随外键级联清理
  db.prepare('DELETE FROM teams WHERE id = ?').run(id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 成员
// ---------------------------------------------------------------------------

router.get('/:teamId/members', authMiddleware, (req, res) => {
  const id = req.params.teamId;
  if (!teamExists(id)) return void res.status(404).json({ error: '用户组不存在' });
  if (!roleFor(id, req.user!.id) && !isPlatformAdmin(req.user!.id)) return void res.status(403).json({ error: '无权查看成员' });
  const members = db.prepare(`
    SELECT u.id, u.name, u.email, u.avatar_url AS avatarUrl, tm.role, tm.joined_at AS joinedAt
    FROM team_members tm JOIN users u ON u.id = tm.user_id WHERE tm.team_id = ?
    ORDER BY CASE tm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.name COLLATE NOCASE
  `).all(id);
  res.json({ members });
});

router.post('/:teamId/members', authMiddleware, (req, res) => {
  const id = req.params.teamId;
  if (!teamExists(id)) return void res.status(404).json({ error: '用户组不存在' });
  if (!canManage(id, req.user!.id)) return void res.status(403).json({ error: '无权管理成员' });
  const body = req.body as { userIds?: string[]; role?: TeamMemberRole };
  const userIds = [...new Set((body.userIds ?? []).filter(Boolean))];
  const role = normalizeRole(body.role ?? 'member');
  if (!userIds.length) return void res.status(400).json({ error: '请选择要添加的用户' });
  if (role === 'owner' && roleFor(id, req.user!.id) !== 'owner' && !isPlatformAdmin(req.user!.id)) {
    return void res.status(403).json({ error: '仅所有者可添加其他所有者' });
  }
  const exists = db.prepare('SELECT 1 FROM users WHERE id = ?');
  const added: string[] = [];
  try {
    db.transaction(() => {
      for (const userId of userIds) {
        if (!exists.get(userId)) throw new Error(`用户不存在：${userId}`);
        // 只能把同一组织的成员加进本组织的用户组
        if (!req.organizationId || !isOrganizationMember(userId, req.organizationId)) {
          throw new Error(`用户不属于当前组织：${userId}`);
        }
        addTeamMember(id, userId, role, req.user!.id);
        added.push(userId);
      }
    })();
  } catch (e) {
    return void res.status(400).json({ error: e instanceof Error ? e.message : '添加成员失败' });
  }

  // 通知被加入者（原先静默加入，对方毫不知情）
  const teamName = getTeamRow(id)?.name ?? '用户组';
  for (const userId of added) {
    notifyJoined(userId, id, teamName, req.user!.name, role);
  }
  res.status(201).json({ ok: true, added: added.length });
});

router.put('/:teamId/members/:userId', authMiddleware, (req, res) => {
  const id = req.params.teamId;
  if (!canManage(id, req.user!.id)) return void res.status(403).json({ error: '无权管理成员' });
  const { role } = req.body as { role?: TeamMemberRole };
  if (role !== 'owner' && role !== 'admin' && role !== 'member') {
    return void res.status(400).json({ error: '成员角色无效' });
  }
  const actorRole = roleFor(id, req.user!.id);
  const targetRole = roleFor(id, req.params.userId);
  if (!targetRole) return void res.status(404).json({ error: '成员不存在' });
  if ((role === 'owner' || targetRole === 'owner') && actorRole !== 'owner' && !isPlatformAdmin(req.user!.id)) {
    return void res.status(403).json({ error: '仅所有者可调整所有者身份' });
  }
  if (targetRole === 'owner' && role !== 'owner') {
    const owners = (db.prepare(`SELECT COUNT(*) c FROM team_members WHERE team_id = ? AND role = 'owner'`).get(id) as { c: number }).c;
    if (owners <= 1) return void res.status(409).json({ error: '用户组至少需要保留一名所有者' });
  }
  db.prepare('UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ?').run(role, id, req.params.userId);
  res.json({ ok: true });

  // 角色实际变更：给被变更用户发送实时通知（失败不影响变更结果）
  if (targetRole !== role) {
    const team = db.prepare('SELECT name FROM teams WHERE id = ?').get(id) as { name: string } | undefined;
    void NotificationIntegration.sendTeamRoleChangeNotification(
      req.params.userId,
      id,
      team?.name || '用户组',
      ROLE_LABEL[targetRole],
      ROLE_LABEL[role]
    ).catch(() => { /* 通知失败不影响角色变更 */ });
  }
});

router.delete('/:teamId/members/:userId', authMiddleware, (req, res) => {
  const id = req.params.teamId;
  if (!canManage(id, req.user!.id)) return void res.status(403).json({ error: '无权管理成员' });
  const targetRole = roleFor(id, req.params.userId);
  if (!targetRole) return void res.status(404).json({ error: '成员不存在' });
  if (targetRole === 'owner') return void res.status(409).json({ error: '请先转移或取消所有者身份' });
  db.prepare('DELETE FROM team_members WHERE team_id = ? AND user_id = ?').run(id, req.params.userId);
  res.json({ ok: true });
});

router.get('/:teamId/spaces', authMiddleware, (req, res) => {
  const id = req.params.teamId;
  if (!roleFor(id, req.user!.id) && !isPlatformAdmin(req.user!.id)) return void res.status(403).json({ error: '无权查看团队空间' });
  const rows = db.prepare('SELECT * FROM spaces WHERE team_id = ? ORDER BY updated_at DESC').all(id) as Parameters<typeof mapSpace>[0][];
  res.json({ spaces: rows.map(mapSpace) });
});

export default router;
