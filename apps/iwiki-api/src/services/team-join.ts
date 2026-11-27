/**
 * 团队加入机制
 *
 * 三种加入方式：
 * 1. 自助加入 —— join_mode=open 直接入组；join_mode=approval 生成申请待管理员审批
 * 2. 邀请码   —— 管理员生成（可指定角色、有效期、使用次数），凭码直接入组，不走审批
 * 3. 管理员添加 —— 由管理员在成员列表直接加人（原路径）
 *
 * 入组后获得该团队名下全部空间的可见性（见 permission.canViewSpace）；
 * 成员在空间内的写权限由 spaces.member_access 控制（见 permission.canCreateInSpace）。
 */
import { customAlphabet, nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { isPlatformAdmin } from './platform-admin.js';
import { DEFAULT_TEAM_ID } from './default-team.js';
import { DEFAULT_ORG_ID } from '../constants/organization.js';
import { NotificationIntegration } from './notification/notification-integration.js';
import type {
  RequestStatus,
  TeamInvite,
  TeamJoinMode,
  TeamJoinRequest,
  TeamMemberRole,
} from '../types.js';

const ROLES = new Set<TeamMemberRole>(['owner', 'admin', 'member']);
const JOIN_MODES = new Set<TeamJoinMode>(['open', 'approval', 'closed']);
const ROLE_LABEL: Record<TeamMemberRole, string> = {
  owner: '所有者',
  admin: '管理员',
  member: '普通成员',
};

/** 邀请码字符集：去掉 0/O/1/I/l 等易混字符，方便口头转述 */
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
const generateCode = customAlphabet(CODE_ALPHABET, 10);

export interface TeamRow {
  id: string;
  name: string;
  description: string;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  join_mode: string | null;
}

interface InviteRow {
  code: string;
  team_id: string;
  role: string;
  created_by: string;
  created_at: string;
  expires_at: string | null;
  max_uses: number | null;
  used_count: number;
  revoked: number;
}

interface JoinRequestRow {
  id: string;
  team_id: string;
  user_id: string;
  message: string;
  status: string;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
}

export function normalizeRole(value: unknown, fallback: TeamMemberRole = 'member'): TeamMemberRole {
  return typeof value === 'string' && ROLES.has(value as TeamMemberRole)
    ? (value as TeamMemberRole)
    : fallback;
}

export function normalizeJoinMode(value: unknown, fallback: TeamJoinMode = 'approval'): TeamJoinMode {
  return typeof value === 'string' && JOIN_MODES.has(value as TeamJoinMode)
    ? (value as TeamJoinMode)
    : fallback;
}

export function getTeamRow(teamId: string): TeamRow | undefined {
  return db
    .prepare(
      `SELECT id, name, description, created_by, created_at, updated_at, join_mode
       FROM teams WHERE id = ?`
    )
    .get(teamId) as TeamRow | undefined;
}

/** 内部占位团队 team-default 不对外，视为不存在 */
export function teamExists(teamId: string): boolean {
  return Boolean(
    db.prepare('SELECT 1 FROM teams WHERE id = ? AND id <> ?').get(teamId, DEFAULT_TEAM_ID)
  );
}

export function getTeamName(teamId: string): string {
  return getTeamRow(teamId)?.name ?? '团队';
}

export function roleFor(teamId: string, userId: string): TeamMemberRole | undefined {
  return (
    db
      .prepare('SELECT role FROM team_members WHERE team_id = ? AND user_id = ?')
      .get(teamId, userId) as { role: TeamMemberRole } | undefined
  )?.role;
}

export function isTeamMember(teamId: string, userId: string): boolean {
  return Boolean(roleFor(teamId, userId));
}

/** 平台管理员 / 所有者 / 管理员 */
export function isTeamManager(teamId: string, userId: string): boolean {
  const role = roleFor(teamId, userId);
  return isPlatformAdmin(userId) || role === 'owner' || role === 'admin';
}

export function joinModeOf(teamId: string): TeamJoinMode {
  return normalizeJoinMode(getTeamRow(teamId)?.join_mode, 'approval');
}

/** 需要收到「入组申请」通知的人：所有者 + 管理员 */
export function listTeamManagers(teamId: string): { id: string; name: string }[] {
  return db
    .prepare(
      `SELECT u.id, u.name FROM team_members tm JOIN users u ON u.id = tm.user_id
       WHERE tm.team_id = ? AND tm.role IN ('owner', 'admin')`
    )
    .all(teamId) as { id: string; name: string }[];
}

export function addTeamMember(
  teamId: string,
  userId: string,
  role: TeamMemberRole,
  addedBy: string | null
): void {
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO team_members (team_id, user_id, role, joined_at, added_by)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(team_id, user_id) DO UPDATE SET role = excluded.role`
    ).run(teamId, userId, role, now, addedBy);
    db.prepare('UPDATE teams SET updated_at = ? WHERE id = ?').run(now, teamId);
  })();
}

/** 通知被加入者「你已进入某团队」（失败不影响入组结果） */
export function notifyJoined(
  userId: string,
  teamId: string,
  teamName: string,
  inviterName: string,
  role: TeamMemberRole
): void {
  void NotificationIntegration.sendTeamInviteNotification(
    userId,
    teamId,
    teamName,
    inviterName,
    ROLE_LABEL[role]
  ).catch((e) => console.error('[notify] 发送入组通知失败:', e));
}

// ---------------------------------------------------------------------------
// 自助加入 / 申请审批
// ---------------------------------------------------------------------------

export function findPendingJoinRequest(teamId: string, userId: string): JoinRequestRow | undefined {
  return db
    .prepare(
      `SELECT * FROM team_join_requests
       WHERE team_id = ? AND user_id = ? AND status = 'pending'
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(teamId, userId) as JoinRequestRow | undefined;
}

export type JoinOutcome =
  | { status: 'joined' }
  | { status: 'pending'; request: TeamJoinRequest };

/**
 * 自助加入：按团队加入模式决定直接入组还是生成待审批申请。
 * 已是成员 / 已有待审批申请时抛错，由路由层转成 4xx。
 */
export function joinOrApply(team: TeamRow, user: { id: string; name: string }, message = ''): JoinOutcome {
  if (isTeamMember(team.id, user.id)) {
    throw new Error('你已经是该团队成员');
  }
  const mode = normalizeJoinMode(team.join_mode, 'approval');
  if (mode === 'closed') {
    throw new Error('该团队未开放自助加入，请联系管理员添加');
  }

  const teamName = team.name || '团队';

  if (mode === 'open') {
    addTeamMember(team.id, user.id, 'member', null);
    notifyJoined(user.id, team.id, teamName, '自助加入', 'member');
    return { status: 'joined' };
  }

  // approval
  const existing = findPendingJoinRequest(team.id, user.id);
  if (existing) {
    return { status: 'pending', request: mapJoinRequest(existing) };
  }

  const id = `tjr-${nanoid(10)}`;
  const now = new Date().toISOString();
  const cleanMessage = String(message ?? '').slice(0, 500);
  db.prepare(
    `INSERT INTO team_join_requests (id, team_id, user_id, message, status, created_at)
     VALUES (?, ?, ?, ?, 'pending', ?)`
  ).run(id, team.id, user.id, cleanMessage, now);

  const created = db.prepare('SELECT * FROM team_join_requests WHERE id = ?').get(id) as JoinRequestRow;

  // 通知团队所有者 / 管理员来审批
  for (const manager of listTeamManagers(team.id)) {
    if (manager.id === user.id) continue;
    void NotificationIntegration.sendTeamJoinRequestNotification(
      manager.id,
      user.id,
      user.name,
      team.id,
      teamName,
      cleanMessage
    ).catch((e) => console.error('[notify] 发送入组申请通知失败:', e));
  }

  return { status: 'pending', request: mapJoinRequest(created) };
}

export function decideJoinRequest(
  teamId: string,
  requestId: string,
  action: 'approve' | 'reject',
  deciderId: string
): TeamJoinRequest {
  const row = db
    .prepare('SELECT * FROM team_join_requests WHERE id = ? AND team_id = ?')
    .get(requestId, teamId) as JoinRequestRow | undefined;
  if (!row) throw new Error('申请不存在');
  if (row.status !== 'pending') throw new Error('该申请已处理');

  const status: RequestStatus = action === 'approve' ? 'approved' : 'rejected';
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare(
      `UPDATE team_join_requests SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?`
    ).run(status, now, deciderId, requestId);
    if (action === 'approve') {
      addTeamMember(teamId, row.user_id, 'member', deciderId);
    }
  })();

  const teamName = getTeamName(teamId);
  void NotificationIntegration.sendTeamJoinResultNotification(
    row.user_id,
    teamId,
    teamName,
    action === 'approve'
  ).catch((e) => console.error('[notify] 发送入组结果通知失败:', e));

  return mapJoinRequest(db.prepare('SELECT * FROM team_join_requests WHERE id = ?').get(requestId) as JoinRequestRow);
}

export function listJoinableTeams(userId: string, q = '', orgId?: string): unknown[] {
  const keyword = q.trim().toLowerCase();
  const rows = db
    .prepare(
      `SELECT t.id, t.name, t.description, t.created_at, t.updated_at, t.join_mode,
              (SELECT COUNT(*) FROM team_members x WHERE x.team_id = t.id) AS memberCount
       FROM teams t
       WHERE t.id <> ?
         AND t.join_mode <> 'closed'
         AND COALESCE(NULLIF(t.org_id, ''), ?) = ?
         AND NOT EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = ?)
       ORDER BY COALESCE(t.updated_at, t.created_at, '') DESC, t.name COLLATE NOCASE`
    )
    .all(DEFAULT_TEAM_ID, DEFAULT_ORG_ID, orgId ?? DEFAULT_ORG_ID, userId) as (TeamRow & {
    memberCount: number;
  })[];

  return rows
    .filter((t) => !keyword || t.name.toLowerCase().includes(keyword) || (t.description ?? '').toLowerCase().includes(keyword))
    .map((t) => {
      const pending = findPendingJoinRequest(t.id, userId);
      return {
        id: t.id,
        name: t.name,
        description: t.description,
        joinMode: normalizeJoinMode(t.join_mode, 'approval'),
        memberCount: t.memberCount,
        requestStatus: pending ? 'pending' : null,
      };
    });
}

export function listMyJoinRequests(userId: string): TeamJoinRequest[] {
  const rows = db
    .prepare(
      `SELECT r.*, t.name AS team_name FROM team_join_requests r
       JOIN teams t ON t.id = r.team_id
       WHERE r.user_id = ? ORDER BY r.created_at DESC LIMIT 100`
    )
    .all(userId) as (JoinRequestRow & { team_name: string })[];
  return rows.map((r) => mapJoinRequest(r, r.team_name));
}

export function listTeamJoinRequests(teamId: string, status?: string): TeamJoinRequest[] {
  const rows = (
    status === 'pending'
      ? db
          .prepare(
            `SELECT r.*, u.name AS user_name, u.email AS user_email, u.avatar_url AS user_avatar FROM team_join_requests r
             JOIN users u ON u.id = r.user_id
             WHERE r.team_id = ? AND r.status = 'pending' ORDER BY r.created_at DESC`
          )
          .all(teamId)
      : db
          .prepare(
            `SELECT r.*, u.name AS user_name, u.email AS user_email, u.avatar_url AS user_avatar FROM team_join_requests r
             JOIN users u ON u.id = r.user_id
             WHERE r.team_id = ? ORDER BY r.created_at DESC LIMIT 200`
          )
          .all(teamId)
  ) as (JoinRequestRow & { user_name: string; user_email: string | null; user_avatar: string | null })[];
  return rows.map((r) =>
    mapJoinRequest(r, undefined, {
      id: r.user_id,
      name: r.user_name,
      email: r.user_email ?? undefined,
      avatarUrl: r.user_avatar ?? undefined,
    })
  );
}

// ---------------------------------------------------------------------------
// 邀请码
// ---------------------------------------------------------------------------

export function isInviteExpired(row: InviteRow): boolean {
  if (row.revoked) return true;
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) return true;
  if (row.max_uses != null && row.used_count >= row.max_uses) return true;
  return false;
}

export function createInvite(
  teamId: string,
  role: TeamMemberRole,
  createdBy: string,
  opts: { expiresInDays?: number | null; maxUses?: number | null } = {}
): TeamInvite {
  const code = generateCode();
  const now = new Date();
  const expiresInDays = opts.expiresInDays === undefined ? 7 : opts.expiresInDays;
  const expiresAt = expiresInDays && expiresInDays > 0
    ? new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1000).toISOString()
    : null;
  const maxUses = opts.maxUses && opts.maxUses > 0 ? Math.floor(opts.maxUses) : null;

  db.prepare(
    `INSERT INTO team_invites (code, team_id, role, created_by, created_at, expires_at, max_uses, used_count, revoked)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)`
  ).run(code, teamId, normalizeRole(role), createdBy, now.toISOString(), expiresAt, maxUses);

  return mapInvite(db.prepare('SELECT * FROM team_invites WHERE code = ?').get(code) as InviteRow);
}

export function listInvites(teamId: string): TeamInvite[] {
  const rows = db
    .prepare(
      `SELECT i.*, u.name AS created_by_name FROM team_invites i
       LEFT JOIN users u ON u.id = i.created_by
       WHERE i.team_id = ? ORDER BY i.created_at DESC`
    )
    .all(teamId) as (InviteRow & { created_by_name: string | null })[];
  return rows.map((r) => mapInvite(r, r.created_by_name ?? undefined));
}

export function getInvite(code: string): TeamInvite | undefined {
  const row = db
    .prepare(
      `SELECT i.*, t.name AS team_name, u.name AS created_by_name FROM team_invites i
       JOIN teams t ON t.id = i.team_id
       LEFT JOIN users u ON u.id = i.created_by
       WHERE i.code = ?`
    )
    .get(code) as (InviteRow & { team_name: string; created_by_name: string | null }) | undefined;
  return row ? mapInvite(row, row.created_by_name ?? undefined, row.team_name) : undefined;
}

export function revokeInvite(teamId: string, code: string): boolean {
  const result = db
    .prepare('UPDATE team_invites SET revoked = 1 WHERE team_id = ? AND code = ?')
    .run(teamId, code);
  return result.changes > 0;
}

export type RedeemOutcome =
  | { status: 'joined'; teamId: string; teamName: string; role: TeamMemberRole }
  | { status: 'already-member'; teamId: string; teamName: string };

/** 凭邀请码入组：不走审批，直接采用邀请码上的角色 */
export function redeemInvite(code: string, user: { id: string; name: string }): RedeemOutcome {
  const row = db.prepare('SELECT * FROM team_invites WHERE code = ?').get(code) as InviteRow | undefined;
  if (!row) throw new Error('邀请码不存在');
  if (isInviteExpired(row)) throw new Error('邀请码已失效（过期、用尽或已撤销）');

  const teamName = getTeamName(row.team_id);
  if (isTeamMember(row.team_id, user.id)) {
    return { status: 'already-member', teamId: row.team_id, teamName };
  }

  const role = normalizeRole(row.role);
  db.transaction(() => {
    addTeamMember(row.team_id, user.id, role, row.created_by);
    db.prepare('UPDATE team_invites SET used_count = used_count + 1 WHERE code = ?').run(code);
  })();

  notifyJoined(user.id, row.team_id, teamName, '邀请链接', role);
  return { status: 'joined', teamId: row.team_id, teamName, role };
}

// ---------------------------------------------------------------------------
// 映射
// ---------------------------------------------------------------------------

type JoinRequestWithUser = JoinRequestRow & {
  user_name?: string;
  user_email?: string | null;
  user_avatar?: string | null;
};

export function mapJoinRequest(
  row: JoinRequestRow,
  teamName?: string,
  user?: { id: string; name: string; email?: string; avatarUrl?: string }
): TeamJoinRequest {
  const withUser = row as JoinRequestWithUser;
  return {
    id: row.id,
    teamId: row.team_id,
    teamName,
    userId: row.user_id,
    userName: user?.name ?? withUser.user_name,
    userEmail: user?.email ?? withUser.user_email ?? undefined,
    userAvatarUrl: user?.avatarUrl ?? withUser.user_avatar ?? undefined,
    message: row.message ?? '',
    status: row.status as RequestStatus,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
    decidedBy: row.decided_by,
  };
}

export function mapInvite(
  row: InviteRow,
  createdByName?: string,
  teamName?: string
): TeamInvite {
  return {
    code: row.code,
    teamId: row.team_id,
    teamName,
    role: normalizeRole(row.role),
    createdBy: row.created_by,
    createdByName,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    maxUses: row.max_uses,
    usedCount: row.used_count,
    revoked: Boolean(row.revoked),
    expired: isInviteExpired(row),
  };
}

export { ROLE_LABEL };
