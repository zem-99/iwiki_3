import { assertManagedPagesCanPurge, assertManagedSpacesCanPurge } from '../services/course-resources/managed-page-policy.js';
import { collectSpaceSubtreeIds, collectSpacePageIds } from '../services/space-tree.js';
import { Router, type Request, type Response } from 'express';
import { nanoid } from 'nanoid';
import { db } from '../db/init.js';
import { authMiddleware } from '../middleware/auth.js';
import { isPlatformAdmin } from '../services/platform-admin.js';
import { isSpaceInOrganization } from '../services/organization.js';
import { DEFAULT_ORG_ID } from '../constants/organization.js';
import {
  canCreateInSpace,
  canEditPage,
  getSpaceRow,
  getUserNameMap,
  mapPage,
  mapSpace,
  setAllowedUsers,
  normalizeTeamGrants,
  addPageEditor,
} from '../services/permission.js';
import {
  canManageAssignments,
  countSpaceAudience,
  getCollectionRow,
  getSpaceAssignmentRole,
  getSubmissionByPage,
  getSubmissionByStudent,
  isPastDue,
  type CollectionRow,
} from '../services/assignments.js';
import { createCollectionSpace, deleteCollectionSpace } from '../services/collection-space.js';
import {
  cancelCollectionReminder,
  listCollectionReminders,
  listNonSubmitters,
  parseChannels,
  runDueAssignmentReminders,
  scheduleCollectionReminder,
  sendCollectionReminder,
} from '../services/assignment-reminder.js';
import { ensureSpaceQuota } from '../services/space-quota.js';
import { normalizeMarkdownContent } from '../services/markdown-normalize.js';
import { emitRagEvent } from '../services/rag-outbox.js';
import { setPublished } from '../services/page-state.js';
import { broadcastCatalogChange } from '../websocket-server-new.js';
import { sanitizeUserName } from '../services/permission.js';

/**
 * 文档收集（教学场景）。
 *
 * - 老师在空间里发起收集（标题 / 描述 / 截止修改时间），学生在收集下各提交一篇文档；
 * - 收集文档 private + 白名单仅本人：**普通同学互相看不到对方的收集**；
 * - 指定老师与批改同学在**空间级收集角色**里设置，判权层动态放行其查看；
 * - 截止时间过后学生不能再提交或修改（老师不受限，便于补录评语场景）。
 */
const router = Router();

type CollectionBody = {
  title?: string;
  description?: string;
  dueAt?: string | null;
  templatePageId?: string | null;
};

function sanitizeDueAt(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ts = new Date(value).getTime();
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
}

function serializeCollection(
  row: CollectionRow & { template_page_id?: string | null },
  userNames: Map<string, string>,
  extra: { submissionCount?: number; audience?: number } = {}
) {
  const templateTitle = row.template_page_id
    ? (db.prepare('SELECT title FROM pages WHERE id = ? AND deleted_at IS NULL').get(row.template_page_id) as
        | { title: string }
        | undefined)?.title ?? null
    : null;
  // 收集空间：提交文档的落点（老数据没有时回落到发起空间）
  const collectionSpaceId = row.collection_space_id ?? null;
  const collectionSpace = collectionSpaceId
    ? (db.prepare('SELECT id, name FROM spaces WHERE id = ?').get(collectionSpaceId) as
        | { id: string; name: string }
        | undefined)
    : undefined;
  return {
    id: row.id,
    spaceId: row.space_id,
    title: row.title,
    description: row.description,
    dueAt: row.due_at,
    pastDue: isPastDue(row.due_at),
    createdBy: row.created_by,
    creatorName: sanitizeUserName(userNames.get(row.created_by)),
    createdAt: row.created_at,
    templatePageId: row.template_page_id ?? null,
    templateTitle,
    collectionSpaceId: collectionSpace?.id ?? null,
    collectionSpaceName: collectionSpace?.name ?? null,
    submissionCount: extra.submissionCount ?? 0,
    audience: extra.audience ?? 0,
  };
}

function loadSpace(spaceId: string) {
  const row = getSpaceRow(spaceId);
  return row ? mapSpace(row) : undefined;
}

/** 组织隔离：不能通过深链操作别的组织的空间 */
function requireSpaceOrg(req: Request, res: Response, next: () => void) {
  if (!isSpaceInOrganization(req.params.spaceId, req.organizationId)) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  next();
}

/* ------------------------------------------------------------------ */
/* 我的收集（全局入口）：跨空间列出与我相关的收集                          */
/* ------------------------------------------------------------------ */

/** 主页侧边栏「收集」入口：用户可见的收集 + 我的提交状态 + 我的管理身份 */
router.get('/my', authMiddleware, (req, res) => {
  const userId = req.user!.id;
  const isAdmin = isPlatformAdmin(userId);
  const userNames = getUserNameMap();

  const rows = db
    .prepare(
      `SELECT c.*, s.name AS space_name,
              m.page_id AS my_page_id, m.submitted_at AS my_submitted_at,
              (SELECT COUNT(*) FROM assignment_submissions s2 WHERE s2.collection_id = c.id) AS submission_count
       FROM assignment_collections c
       JOIN spaces s ON s.id = c.space_id
       LEFT JOIN assignment_submissions m ON m.collection_id = c.id AND m.student_id = ?
       WHERE (s.is_personal = 1 OR COALESCE(NULLIF(s.org_id, ''), ?) = ?)
       ORDER BY c.created_at DESC`
    )
    .all(userId, DEFAULT_ORG_ID, req.organizationId ?? DEFAULT_ORG_ID) as Array<
    CollectionRow & {
      space_name: string;
      my_page_id: string | null;
      my_submitted_at: string | null;
      submission_count: number;
    }
  >;

  const items = rows
    .map((row) => {
      const spaceRow = getSpaceRow(row.space_id);
      const space = spaceRow ? mapSpace(spaceRow) : undefined;
      // 无权访问的空间（被移出用户组等）不展示
      if (!space || !canCreateInSpace(space, userId)) {
        const stillMember = db
          .prepare('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?')
          .get(space?.teamId ?? '', userId);
        if (!stillMember && !isAdmin && space?.visibility !== 'public') return null;
      }
      const role = getSpaceAssignmentRole(row.space_id, userId);
      return {
        ...serializeCollection(row, userNames, {
          submissionCount: row.submission_count,
          audience: space ? countSpaceAudience(space) : 0,
        }),
        spaceName: row.space_name,
        myPageId: row.my_page_id,
        mySubmittedAt: row.my_submitted_at,
        myRole: role,
        canManage: canManageAssignments({ id: row.space_id, teamId: space?.teamId ?? '', ownerId: space?.ownerId }, userId, isAdmin),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  res.json({ items });
});

/* ------------------------------------------------------------------ */
/* 空间级收集角色：指定老师 / 批改同学                                    */
/* ------------------------------------------------------------------ */

router.get('/spaces/:spaceId/roles', authMiddleware, requireSpaceOrg, (req, res) => {
  const userId = req.user!.id;
  const rows = db
    .prepare(
      `SELECT r.user_id, r.role, u.name FROM space_assignment_roles r
       JOIN users u ON u.id = r.user_id
       WHERE r.space_id = ? ORDER BY r.role, u.name`
    )
    .all(req.params.spaceId) as { user_id: string; role: 'teacher' | 'reviewer'; name: string }[];
  const spaceRow = getSpaceRow(req.params.spaceId);
  res.json({
    teachers: rows.filter((r) => r.role === 'teacher').map((r) => ({ id: r.user_id, name: sanitizeUserName(r.name) })),
    reviewers: rows.filter((r) => r.role === 'reviewer').map((r) => ({ id: r.user_id, name: sanitizeUserName(r.name) })),
    myRole: getSpaceAssignmentRole(req.params.spaceId, userId),
    canManage: spaceRow
      ? canManageAssignments(mapSpace(spaceRow), userId, isPlatformAdmin(userId))
      : false,
  });
});

/** 全量覆盖空间的角色设置：老师与批改同学按名字解析（同名取第一个，找不到报错） */
router.put('/spaces/:spaceId/roles', authMiddleware, requireSpaceOrg, (req, res) => {
  const spaceRow = getSpaceRow(req.params.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const userId = req.user!.id;
  if (!canManageAssignments(space, userId, isPlatformAdmin(userId))) {
    res.status(403).json({ error: '无权设置收集角色' });
    return;
  }

  const body = (req.body ?? {}) as { teachers?: string[]; reviewers?: string[] };
  const resolveIds = (names: unknown): { ids: string[]; missing: string[] } => {
    const list = Array.isArray(names) ? names.map((n) => String(n).trim()).filter(Boolean) : [];
    const ids: string[] = [];
    const missing: string[] = [];
    const byName = new Map<string, string>();
    for (const row of db.prepare('SELECT id, name FROM users').all() as { id: string; name: string }[]) {
      if (!byName.has(row.name)) byName.set(row.name, row.id);
    }
    for (const name of list) {
      const id = byName.get(name);
      if (id) ids.push(id);
      else missing.push(name);
    }
    return { ids: [...new Set(ids)], missing };
  };

  const teachers = resolveIds(body.teachers);
  const reviewers = resolveIds(body.reviewers);
  if (teachers.missing.length || reviewers.missing.length) {
    res.status(400).json({
      error: `以下用户名未找到：${[...teachers.missing, ...reviewers.missing].join('、')}`,
    });
    return;
  }

  const replace = db.transaction(() => {
    db.prepare('DELETE FROM space_assignment_roles WHERE space_id = ?').run(space.id);
    const insert = db.prepare('INSERT OR IGNORE INTO space_assignment_roles (space_id, user_id, role) VALUES (?, ?, ?)');
    for (const id of teachers.ids) insert.run(space.id, id, 'teacher');
    for (const id of reviewers.ids) insert.run(space.id, id, 'reviewer');
  });
  replace();
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* 收集管理                                                             */
/* ------------------------------------------------------------------ */

/**
 * 我可发起收集的目标（主页「文档收集」发起弹窗用）：
 * 我管理的用户组团队空间 + 我被指定为老师/组管理的空间。
 */
router.get('/managed-targets', authMiddleware, (req, res) => {
  const userId = req.user!.id;
  const isAdmin = isPlatformAdmin(userId);
  const targets: { teamId: string; teamName: string; spaceId: string; spaceName: string }[] = [];
  const seen = new Set<string>();

  const rows = db
    .prepare(
      `SELECT t.id AS team_id, t.name AS team_name, s.id AS space_id, s.name AS space_name
       FROM team_members m
       JOIN teams t ON t.id = m.team_id
       JOIN spaces s ON s.team_id = t.id AND s.is_personal = 0
       WHERE m.user_id = ? AND m.role IN ('owner', 'admin')`
    )
    .all(userId) as { team_id: string; team_name: string; space_id: string; space_name: string }[];
  for (const r of rows) {
    if (seen.has(r.space_id)) continue;
    seen.add(r.space_id);
    targets.push({ teamId: r.team_id, teamName: r.team_name, spaceId: r.space_id, spaceName: r.space_name });
  }

  // 被指定为老师 / 拥有空间管理权（owner）的空间
  const extra = db
    .prepare(
      `SELECT DISTINCT s.id AS space_id, s.name AS space_name, s.team_id, t.name AS team_name
       FROM space_assignment_roles r
       JOIN spaces s ON s.id = r.space_id
       LEFT JOIN teams t ON t.id = s.team_id
       WHERE r.user_id = ? AND r.role = 'teacher'`
    )
    .all(userId) as { space_id: string; space_name: string; team_id: string; team_name: string | null }[];
  for (const r of extra) {
    if (seen.has(r.space_id)) continue;
    seen.add(r.space_id);
    targets.push({
      teamId: r.team_id ?? '',
      teamName: r.team_name ?? '未分组空间',
      spaceId: r.space_id,
      spaceName: r.space_name,
    });
  }

  // 平台管理员：追加全部团队空间
  if (isAdmin) {
    const all = db
      .prepare(
        `SELECT s.id AS space_id, s.name AS space_name, s.team_id, t.name AS team_name
         FROM spaces s LEFT JOIN teams t ON t.id = s.team_id WHERE s.is_personal = 0`
      )
      .all() as { space_id: string; space_name: string; team_id: string; team_name: string | null }[];
    for (const r of all) {
      if (seen.has(r.space_id)) continue;
      seen.add(r.space_id);
      targets.push({ teamId: r.team_id ?? '', teamName: r.team_name ?? '未分组空间', spaceId: r.space_id, spaceName: r.space_name });
    }
  }

  res.json({ targets });
});

/** 空间的文档收集列表（空间成员均可见列表；收集内容仍按各自权限过滤） */
router.get('/spaces/:spaceId/collections', authMiddleware, requireSpaceOrg, (req, res) => {
  const rows = db
    .prepare('SELECT * FROM assignment_collections WHERE space_id = ? ORDER BY created_at DESC')
    .all(req.params.spaceId) as CollectionRow[];
  const userNames = getUserNameMap();
  const userId = req.user!.id;
  const isAdmin = isPlatformAdmin(userId);
  const counts = new Map(
    (
      db
        .prepare(
          `SELECT s.collection_id, COUNT(*) c FROM assignment_submissions s
           JOIN assignment_collections c2 ON c2.id = s.collection_id
           WHERE c2.space_id = ? GROUP BY s.collection_id`
        )
        .all(req.params.spaceId) as { collection_id: string; c: number }[]
    ).map((r) => [r.collection_id, r.c])
  );
  // 「我的提交」状态：列表要能按「待我提交 / 已提交」筛选
  const mine = new Map(
    (
      db
        .prepare(
          `SELECT s.collection_id, s.page_id, s.submitted_at FROM assignment_submissions s
           JOIN assignment_collections c2 ON c2.id = s.collection_id
           WHERE c2.space_id = ? AND s.student_id = ?`
        )
        .all(req.params.spaceId, userId) as { collection_id: string; page_id: string; submitted_at: string }[]
    ).map((r) => [r.collection_id, r])
  );
  const spaceRow = getSpaceRow(req.params.spaceId);
  const space = spaceRow ? mapSpace(spaceRow) : undefined;
  const audience = space ? countSpaceAudience(space) : 0;
  const myRole = getSpaceAssignmentRole(req.params.spaceId, userId);
  const canManage = space
    ? canManageAssignments({ id: space.id, teamId: space.teamId, ownerId: space.ownerId }, userId, isAdmin)
    : false;

  res.json({
    collections: rows.map((row) => {
      const submission = mine.get(row.id);
      return {
        ...serializeCollection(row, userNames, {
          submissionCount: counts.get(row.id) ?? 0,
          audience,
        }),
        myPageId: submission?.page_id ?? null,
        mySubmittedAt: submission?.submitted_at ?? null,
        myRole,
        canManage,
      };
    }),
  });
});

router.post('/spaces/:spaceId/collections', authMiddleware, requireSpaceOrg, (req, res) => {
  const spaceRow = getSpaceRow(req.params.spaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const userId = req.user!.id;
  if (!canManageAssignments(space, userId, isPlatformAdmin(userId))) {
    res.status(403).json({ error: '仅指定的老师或空间管理角色可发起收集' });
    return;
  }
  const body = (req.body ?? {}) as CollectionBody;
  const title = String(body.title ?? '').trim();
  if (!title) {
    res.status(400).json({ error: '缺少 title' });
    return;
  }
  const templatePageId = typeof body.templatePageId === 'string' && body.templatePageId.trim()
    ? body.templatePageId.trim()
    : null;
  if (templatePageId) {
    const tpl = db
      .prepare('SELECT id, deleted_at FROM pages WHERE id = ?')
      .get(templatePageId) as { id: string; deleted_at: string | null } | undefined;
    if (!tpl || tpl.deleted_at) {
      res.status(400).json({ error: '模板文档不存在' });
      return;
    }
  }
  /*
   * 先建「收集空间」再落收集记录：所有提交都进这个空间，
   * 发起人和学生都能明确知道文档建在哪、去哪儿找。
   */
  let collectionSpaceId: string | null = null;
  try {
    const created = createCollectionSpace({ title, sourceSpaceId: space.id, creatorId: userId });
    collectionSpaceId = created.spaceId;
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '创建收集空间失败' });
    return;
  }

  const id = nanoid();
  db.prepare(
    `INSERT INTO assignment_collections
       (id, space_id, title, description, due_at, created_by, created_at, template_page_id, collection_space_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    space.id,
    title.slice(0, 200),
    String(body.description ?? '').slice(0, 2000),
    sanitizeDueAt(body.dueAt),
    userId,
    new Date().toISOString(),
    templatePageId,
    collectionSpaceId
  );
  res.json({ collection: serializeCollection(getCollectionRow(id)!, getUserNameMap()) });
});

function requireManagedCollection(
  req: Request,
  res: Response
): { row: CollectionRow; space: ReturnType<typeof mapSpace> } | undefined {
  const row = getCollectionRow(req.params.collectionId);
  if (!row) {
    res.status(404).json({ error: '文档收集不存在' });
    return undefined;
  }
  const spaceRow = getSpaceRow(row.space_id);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return undefined;
  }
  const space = mapSpace(spaceRow);
  if (!canManageAssignments(space, req.user!.id, isPlatformAdmin(req.user!.id))) {
    res.status(403).json({ error: '仅指定的老师或空间管理角色可管理文档收集' });
    return undefined;
  }
  return { row, space };
}

router.put('/collections/:collectionId', authMiddleware, (req, res) => {
  const managed = requireManagedCollection(req, res);
  if (!managed) return;
  const body = (req.body ?? {}) as CollectionBody;
  const title = body.title === undefined ? undefined : String(body.title).trim();
  if (title !== undefined && !title) {
    res.status(400).json({ error: 'title 不能为空' });
    return;
  }
  db.prepare(
    `UPDATE assignment_collections SET
       title = COALESCE(?, title),
       description = COALESCE(?, description),
       due_at = COALESCE(?, due_at),
       template_page_id = COALESCE(?, template_page_id)
     WHERE id = ?`
  ).run(
    title !== undefined ? title.slice(0, 200) : null,
    body.description !== undefined ? String(body.description).slice(0, 2000) : null,
    body.dueAt !== undefined ? sanitizeDueAt(body.dueAt) : null,
    body.templatePageId !== undefined ? (body.templatePageId ? body.templatePageId.trim() : null) : null,
    managed.row.id
  );
  res.json({ collection: serializeCollection(getCollectionRow(managed.row.id)!, getUserNameMap()) });
});

/**
 * 删除收集：连同**收集空间**一起删掉——空间、子空间、里面的全部提交文档，
 * 以及这些文档的 RAG 分块与向量（删空间前先清，否则向量表会留孤儿）。
 * 收集记录本身随 assignment_submissions 的外键级联清除。
 */
/* ---------------- 催交提醒 ---------------- */

/** 读请求里的渠道选择：默认站内信，邮件需显式勾选 */
function parseChannelInput(raw: unknown): { inApp: boolean; email: boolean } {
  const input = (raw ?? {}) as { inApp?: unknown; email?: unknown };
  return { inApp: input.inApp !== false, email: input.email === true };
}

/** 手动提醒未提交成员（立刻发） */
router.post('/collections/:collectionId/remind', authMiddleware, async (req, res) => {
  const managed = requireManagedCollection(req, res);
  if (!managed) return;
  const channels = parseChannelInput((req.body as { channels?: unknown })?.channels);
  try {
    const result = await sendCollectionReminder(managed.row, channels, req.user!.id);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : '提醒发送失败' });
  }
});

/** 设置定时提醒（到点自动催未交成员；同一收集只保留一条待发） */
router.post('/collections/:collectionId/reminders', authMiddleware, (req, res) => {
  const managed = requireManagedCollection(req, res);
  if (!managed) return;
  const body = (req.body ?? {}) as { remindAt?: string; channels?: unknown };
  const remindAt = new Date(String(body.remindAt ?? '')).getTime();
  if (!Number.isFinite(remindAt)) {
    res.status(400).json({ error: '提醒时间无效' });
    return;
  }
  if (remindAt <= Date.now()) {
    res.status(400).json({ error: '提醒时间需要晚于当前时间' });
    return;
  }
  const channels = parseChannelInput(body.channels);
  if (!channels.inApp && !channels.email) {
    res.status(400).json({ error: '请至少选择一种提醒方式' });
    return;
  }
  const row = scheduleCollectionReminder(managed.row.id, remindAt, channels, req.user!.id);
  res.status(201).json({
    reminder: {
      id: row.id,
      remindAt: row.remind_at,
      channels,
      status: row.status,
      sentAt: null,
      sentCount: 0,
      lastError: null,
    },
  });
});

/** 取消待发的定时提醒 */
router.delete('/collections/:collectionId/reminders/:reminderId', authMiddleware, (req, res) => {
  const managed = requireManagedCollection(req, res);
  if (!managed) return;
  const ok = cancelCollectionReminder(managed.row.id, req.params.reminderId);
  if (!ok) {
    res.status(404).json({ error: '提醒不存在或已发出' });
    return;
  }
  res.json({ ok: true });
});

router.delete('/collections/:collectionId', authMiddleware, (req, res) => {
  const managed = requireManagedCollection(req, res);
  if (!managed) return;
  const collectionSpaceId = managed.row.collection_space_id ?? null;
  if (collectionSpaceId) {
    try {
      const ids=collectSpaceSubtreeIds(collectionSpaceId);
      assertManagedPagesCanPurge(collectSpacePageIds(ids));
      assertManagedSpacesCanPurge(ids);
    } catch (error) {
      if ((error as {status?:number}).status !== 409) throw error;
      res.status(409).json({error:(error as Error).message});return;
    }
  }

  // 老数据（没有收集空间）：文档保留但脱离收集，白名单只剩学生本人
  if (!collectionSpaceId) {
    const pages = db
      .prepare('SELECT page_id FROM assignment_submissions WHERE collection_id = ?')
      .all(managed.row.id) as { page_id: string }[];
    const detach = db.prepare('DELETE FROM page_allowed_users WHERE page_id = ?');
    for (const { page_id } of pages) detach.run(page_id);
  }

  /*
   * 顺序要紧：先删收集记录（提交记录随外键级联），再删收集空间。
   * assignment_collections.collection_space_id 外键指着这个空间，
   * 反过来先删空间会撞外键约束（FOREIGN KEY constraint failed）。
   */
  db.prepare('DELETE FROM assignment_collections WHERE id = ?').run(managed.row.id);
  const removed = collectionSpaceId ? deleteCollectionSpace(collectionSpaceId) : { pages: 0, spaces: 0 };
  res.json({ ok: true, deletedPages: removed.pages, deletedSpaces: removed.spaces });
});

/* ------------------------------------------------------------------ */
/* 提交与查看                                                           */
/* ------------------------------------------------------------------ */

/** 收集详情：所有人拿到收集信息与自己是否已提交；老师/批改者额外拿到全部提交 */
router.get('/collections/:collectionId', authMiddleware, (req, res) => {
  const row = getCollectionRow(req.params.collectionId);
  if (!row) {
    res.status(404).json({ error: '文档收集不存在' });
    return;
  }
  const spaceRow = getSpaceRow(row.space_id);
  if (!spaceRow) {
    res.status(404).json({ error: '空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const userId = req.user!.id;
  const isTeacher = getSpaceAssignmentRole(row.space_id, userId) === 'teacher';
  const isManager = canManageAssignments(space, userId, isPlatformAdmin(userId));
  // 空间成员才能进入收集（目录里能看到收集入口的人）
  if (!canCreateInSpace(space, userId) && !isTeacher && !isManager) {
    // 只读成员也允许查看收集信息本身
    const canView = db.prepare('SELECT 1 FROM space_allowed_users WHERE space_id = ? AND user_id = ?').get(row.space_id, userId)
      || db.prepare('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(space.teamId, userId)
      || space.visibility === 'public'
      || space.allowedUserIds.includes(userId);
    if (!canView && !canCreateInSpace(space, userId)) {
      res.status(403).json({ error: '无权访问该文档收集' });
      return;
    }
  }

  const userNames = getUserNameMap();
  const mine = getSubmissionByStudent(row.id, userId);
  const submissions = isTeacher || isManager
    ? (
        db
          .prepare(
            `SELECT s.page_id, s.student_id, u.name AS student_name, s.submitted_at, s.updated_at,
                    p.title, p.updated_at AS page_updated_at
             FROM assignment_submissions s
             JOIN users u ON u.id = s.student_id
             JOIN pages p ON p.id = s.page_id AND p.deleted_at IS NULL
             WHERE s.collection_id = ? ORDER BY s.submitted_at`
          )
          .all(row.id) as { page_id: string; student_id: string; student_name: string; submitted_at: string; updated_at: string; title: string }[]
      ).map((r) => ({
        pageId: r.page_id,
        studentId: r.student_id,
        studentName: sanitizeUserName(r.student_name),
        title: r.title,
        submittedAt: r.submitted_at,
        updatedAt: r.updated_at,
      }))
    : undefined;

  const total = (
    db.prepare('SELECT COUNT(*) AS c FROM assignment_submissions WHERE collection_id = ?').get(row.id) as {
      c: number;
    }
  ).c;

  // 提醒状态（老师/管理才看得到未交名单与待发提醒）
  const pendingReminders = isTeacher || isManager ? listCollectionReminders(row.id) : [];
  const pendingCount =
    isTeacher || isManager
      ? listNonSubmitters(row, space).length
      : Math.max(0, countSpaceAudience(space) - total);

  res.json({
    collection: serializeCollection(row, userNames, {
      submissionCount: total,
      audience: countSpaceAudience(space),
    }),
    mySubmission: mine ? { pageId: mine.page_id, submittedAt: mine.submitted_at, updatedAt: mine.updated_at } : null,
    /** 截止后不能再提交/修改（老师不受限） */
    locked: isPastDue(row.due_at) && !isTeacher,
    submissions,
    /** 还没交的人数（进度条的补集） */
    pendingCount,
    /** 上次提醒时间（手动/定时共用） */
    lastReminderAt: (row as { last_reminder_at?: number | null }).last_reminder_at ?? null,
    /** 待发的定时提醒（同一收集最多一条）+ 最近的历史 */
    reminders: (isTeacher || isManager)
      ? pendingReminders.map((r) => ({
          id: r.id,
          remindAt: r.remind_at,
          channels: parseChannels(r.channels),
          status: r.status,
          sentAt: r.sent_at,
          sentCount: r.sent_count,
          lastError: r.last_error,
        }))
      : undefined,
  });
});

/** 学生提交收集：创建一篇 private 文档（白名单仅本人），登记提交记录 */
router.post('/collections/:collectionId/submit', authMiddleware, (req, res) => {
  const row = getCollectionRow(req.params.collectionId);
  if (!row) {
    res.status(404).json({ error: '文档收集不存在' });
    return;
  }
  /* 提交落在「收集空间」里（老数据没有收集空间时退回发起空间） */
  const targetSpaceId = row.collection_space_id ?? row.space_id;
  const spaceRow = getSpaceRow(targetSpaceId);
  if (!spaceRow) {
    res.status(404).json({ error: '收集空间不存在' });
    return;
  }
  const space = mapSpace(spaceRow);
  const userId = req.user!.id;
  if (!canCreateInSpace(space, userId)) {
    res.status(403).json({ error: '无权在该收集空间提交' });
    return;
  }
  const existing = getSubmissionByStudent(row.id, userId);
  if (existing) {
    res.status(409).json({ error: '你已提交过这篇文档，可直接编辑原文档', pageId: existing.page_id });
    return;
  }
  if (isPastDue(row.due_at)) {
    res.status(403).json({ error: '已过截止时间，不能再提交' });
    return;
  }

  const body = (req.body ?? {}) as { title?: string; content?: string };
  const userNames = getUserNameMap();
  const studentName = sanitizeUserName(userNames.get(userId)) || '同学';
  const title = (String(body.title ?? '').trim() || `${studentName} 的提交`).slice(0, 200);

  // 自定义模板：发起者选择了一篇文档作为模板时，提交的收集以模板内容为初始正文
  let initialContent = typeof body.content === 'string' ? body.content : '';
  if (row.template_page_id) {
    const template = db
      .prepare('SELECT content FROM pages WHERE id = ? AND deleted_at IS NULL')
      .get(row.template_page_id) as { content: string } | undefined;
    if (template?.content) initialContent = template.content;
  }
  const content = normalizeMarkdownContent(initialContent);

  if (!ensureSpaceQuota(res, targetSpaceId, { pages: 1, bytes: Buffer.byteLength(content, 'utf8') })) {
    return;
  }

  const pageId = nanoid();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO pages (id, space_id, parent_id, title, content, visibility, editor_id, view_count,
                        updated_at, published, page_type, collab_mode)
     VALUES (?, ?, NULL, ?, ?, 'private', ?, 0, ?, 1, 'doc', 'normal')`
  ).run(pageId, targetSpaceId, title, content, userId, now.slice(0, 10));
  // 白名单仅本人：收集内容只有学生自己能打开；老师 / 批改同学的查看权在判权层动态放行
  setAllowedUsers('page', pageId, [userId]);
  addPageEditor(pageId, userId);
  setPublished(pageId, true);

  db.prepare(
    `INSERT INTO assignment_submissions (id, collection_id, page_id, student_id, submitted_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(nanoid(), row.id, pageId, userId, now, now);

  emitRagEvent('page', pageId);
  broadcastCatalogChange(targetSpaceId, null);

  res.json({
    pageId,
    title,
    collection: serializeCollection(row, userNames),
  });
});

/** 编辑锁：收集文档在截止后不能再修改（老师不受限）。供 PUT/DELETE /pages/:id 前置调用 */
export function getAssignmentEditLock(pageId: string, userId: string): { locked: boolean; reason?: string } {
  const submission = getSubmissionByPage(pageId);
  if (!submission) return { locked: false };
  if (!isPastDue(submission.due_at)) return { locked: false };
  const row = getCollectionRow(submission.collection_id);
  if (!row) return { locked: false };
  // 指定老师不受截止限制（批改同学也不改学生收集）
  if (getSpaceAssignmentRole(row.space_id, userId) === 'teacher') return { locked: false };
  return { locked: true, reason: '收集已过截止修改时间，不能再修改' };
}

export default router;
