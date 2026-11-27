import type Database from 'better-sqlite3';
import type { Pagination } from './pagination.js';
import { buildPageResult } from './pagination.js';
import type { ActivityDto, CompetitionDto, PageResult } from './types.js';
import { ACTIVITY_STATUSES, ACTIVITY_TYPES, COMPETITION_STATUSES } from './status.js';
import { ResearchSpaceError } from './errors.js';
import { getActivityContent } from './content-completion.js';
import { assertResearchScopedPage, findResearchScopedPage } from './page-bindings.js';
import { getResearchDocumentConfig } from './config.js';
import {
  assertDateOrder,
  assertVersion,
  booleanValue,
  enumValue,
  escapeLike,
  expectedVersion,
  httpUrl,
  integer,
  isoDateTime,
  newId,
  nowIso,
  queryText,
  requireResearchPublisher,
  isResearchPublisher,
  isResearchAdministrator,
  requireResearchAdministrator,
  researchDb,
  text,
} from './projects-competitions-common.js';

type CompetitionRow = {
  id: string; name: string; category: string; summary: string; typical_schedule: string;
  bonus_info: string; details: string; official_url: string | null; is_featured: number;
  status: 'active' | 'inactive'; version: number; created_by: string;
};

type ActivityRow = {
  id: string; title: string; activity_type: ActivityDto['activityType']; source_name: string;
  summary: string; details: string; detail_url: string | null; page_id: string | null; starts_at: string | null;
  ends_at: string | null; status: ActivityDto['status']; published_at: string | null; version: number; created_by: string;
  external_key: string | null; cancelled_from_status: Exclude<ActivityDto['status'], 'cancelled'> | null;
};

// 竞赛卡片上的编辑/撤销入口只对管理员和发布者（创建者）可见（PRD 权限④）。
const mapCompetition = (row: CompetitionRow, database: Database.Database, actorUserId: string): CompetitionDto => ({
  id: row.id, name: row.name, category: row.category, summary: row.summary,
  typicalSchedule: row.typical_schedule, bonusInfo: row.bonus_info, details: row.details,
  officialUrl: row.official_url, isFeatured: Boolean(row.is_featured), status: row.status, version: row.version,
  createdByUserId: row.created_by,
  canEdit: isResearchAdministrator(actorUserId, database) || row.created_by === actorUserId,
});

function mapActivity(row: ActivityRow, database: Database.Database, actorUserId: string): ActivityDto {
  const page = row.page_id ? findResearchScopedPage(row.page_id, database) : null;
  if (!page) throw new ResearchSpaceError('NOT_FOUND', '活动关联的万能文档暂不可用');
  const content = getActivityContent(row.external_key);
  return {
  id: row.id, title: row.title, activityType: row.activity_type, sourceName: row.source_name,
  summary: row.summary, details: row.details, detailUrl: row.detail_url, startsAt: row.starts_at,
  endsAt: row.ends_at, status: row.status, pageId: page.id,
  cancelledFromStatus: row.cancelled_from_status,
  englishTitle: content?.englishTitle ?? '', subtitle: content?.subtitle ?? '', organizer: content?.organizer ?? '',
  tags: content?.tags ?? [], facts: content?.facts ?? [], officialUrl: content?.officialUrl ?? null,
  deadline: content?.deadline ?? '', period: content?.period ?? '', statusLabel: row.status === 'cancelled' ? '已撤销' : content?.statusLabel ?? '',
  documentUrl: `/space/${encodeURIComponent(page.space_id)}/page/${encodeURIComponent(page.id)}`, version: row.version,
  createdByUserId: row.created_by, canEdit: isResearchAdministrator(actorUserId,database) || (isResearchPublisher(actorUserId,database) && row.created_by===actorUserId),
  };
}

export interface CompetitionListQuery {
  q?: unknown; status?: unknown; featured?: unknown; pagination: Pagination;
}

export function listCompetitions(
  query: CompetitionListQuery,
  actorUserId: string,
  database: Database.Database = researchDb,
): PageResult<CompetitionDto> {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const admin = isResearchAdministrator(actorUserId,database);
  const requestedStatus = queryText(query.status, 'status');
  if (requestedStatus) {
    const status = enumValue(requestedStatus, 'status', COMPETITION_STATUSES);
    if (status === 'inactive' && !admin) requireResearchAdministrator(actorUserId, database);
    clauses.push('status = ?'); params.push(status);
  } else {
    clauses.push('status = ?'); params.push('active');
  }
  const q = queryText(query.q, 'q');
  if (q) {
    clauses.push("(name LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\')");
    const pattern = `%${escapeLike(q)}%`; params.push(pattern, pattern, pattern);
  }
  if (query.featured !== undefined) {
    const featured = query.featured === true || query.featured === 'true' ? 1 : query.featured === false || query.featured === 'false' ? 0 : -1;
    if (featured < 0) throw new ResearchSpaceError('VALIDATION_ERROR', 'featured 必须是 true 或 false');
    clauses.push('is_featured = ?'); params.push(featured);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const total = (database.prepare(`SELECT COUNT(*) AS count FROM research_competitions ${where}`).get(...params) as { count: number }).count;
  const rows = database.prepare(`SELECT * FROM research_competitions ${where}
    ORDER BY is_featured DESC, sort_order, name, id LIMIT ? OFFSET ?`)
    .all(...params, query.pagination.limit, query.pagination.offset) as CompetitionRow[];
  return buildPageResult(rows.map((row) => mapCompetition(row, database, actorUserId)), total, query.pagination);
}

export function getCompetition(id: string, actorUserId: string, database: Database.Database = researchDb): CompetitionDto {
  const row = database.prepare('SELECT * FROM research_competitions WHERE id = ?').get(id) as CompetitionRow | undefined;
  if (!row) throw new ResearchSpaceError('NOT_FOUND', '竞赛不存在');
  if (row.status !== 'active' && !isResearchAdministrator(actorUserId, database) && row.created_by !== actorUserId)
    requireResearchAdministrator(actorUserId, database);
  return mapCompetition(row, database, actorUserId);
}

/** 指定负责人（content_publisher）即可发布竞赛；管理员仍保留全量权限（PRD 权限③）。 */
export function createCompetition(input: Record<string, unknown>, actorUserId: string, database: Database.Database = researchDb): CompetitionDto {
  requireResearchPublisher(actorUserId, database);
  const id = newId('competition'); const now = nowIso();
  database.prepare(`INSERT INTO research_competitions
    (id,name,category,summary,typical_schedule,bonus_info,details,official_url,is_featured,status,sort_order,
     source_system,external_key,version,created_at,updated_at,created_by,updated_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)`).run(
    id, text(input.name, 'name', { required: true, max: 200 }), text(input.category, 'category', { max: 100 }),
    text(input.summary, 'summary'), text(input.typicalSchedule, 'typicalSchedule'), text(input.bonusInfo, 'bonusInfo'),
    text(input.details, 'details'), httpUrl(input.officialUrl, 'officialUrl'), booleanValue(input.isFeatured, 'isFeatured') ? 1 : 0,
    enumValue(input.status, 'status', COMPETITION_STATUSES, 'active'), integer(input.sortOrder, 'sortOrder'),
    text(input.sourceSystem, 'sourceSystem', { max: 100 }) || 'manual', input.externalKey ? text(input.externalKey, 'externalKey', { max: 200 }) : null,
    now, now, actorUserId, actorUserId,
  );
  return getCompetition(id, actorUserId, database);
}

export function updateCompetition(id: string, input: Record<string, unknown>, actorUserId: string, database: Database.Database = researchDb): CompetitionDto {
  const current = database.prepare('SELECT * FROM research_competitions WHERE id = ?').get(id) as CompetitionRow | undefined;
  if (!current) throw new ResearchSpaceError('NOT_FOUND', '竞赛不存在');
  // 创建者（发布者）可编辑/撤销自己的竞赛；其余仅管理员（PRD 权限④）。
  if (current.created_by !== actorUserId) requireResearchAdministrator(actorUserId, database);
  assertVersion(current.version, expectedVersion(input.expectedVersion));
  const next = {
    name: input.name === undefined ? current.name : text(input.name, 'name', { required: true, max: 200 }),
    category: input.category === undefined ? current.category : text(input.category, 'category', { max: 100 }),
    summary: input.summary === undefined ? current.summary : text(input.summary, 'summary'),
    typical: input.typicalSchedule === undefined ? current.typical_schedule : text(input.typicalSchedule, 'typicalSchedule'),
    bonus: input.bonusInfo === undefined ? current.bonus_info : text(input.bonusInfo, 'bonusInfo'),
    details: input.details === undefined ? current.details : text(input.details, 'details'),
    url: input.officialUrl === undefined ? current.official_url : httpUrl(input.officialUrl, 'officialUrl'),
    featured: input.isFeatured === undefined ? current.is_featured : booleanValue(input.isFeatured, 'isFeatured') ? 1 : 0,
    status: input.status === undefined ? current.status : enumValue(input.status, 'status', COMPETITION_STATUSES),
  };
  database.prepare(`UPDATE research_competitions SET name=?,category=?,summary=?,typical_schedule=?,bonus_info=?,details=?,
    official_url=?,is_featured=?,status=?,version=version+1,updated_at=?,updated_by=? WHERE id=?`).run(
    next.name, next.category, next.summary, next.typical, next.bonus, next.details, next.url, next.featured, next.status,
    nowIso(), actorUserId, id,
  );
  return getCompetition(id, actorUserId, database);
}

/** 删除竞赛：仅管理员（PRD 权限③）。引用它的招募/组队帖经外键置空，不级联丢失。 */
export function deleteCompetition(id: string, actorUserId: string, database: Database.Database = researchDb): { ok: true } {
  requireResearchAdministrator(actorUserId, database);
  const current = database.prepare('SELECT * FROM research_competitions WHERE id = ?').get(id) as CompetitionRow | undefined;
  if (!current) throw new ResearchSpaceError('NOT_FOUND', '竞赛不存在');
  database.prepare('DELETE FROM research_competitions WHERE id = ?').run(id);
  return { ok: true };
}

export interface ActivityListQuery { q?: unknown; source?: unknown; type?: unknown; status?: unknown; upcoming?: unknown; pagination: Pagination }

export function listActivities(query: ActivityListQuery, actorUserId: string, database: Database.Database = researchDb): PageResult<ActivityDto> {
  const clauses: string[] = []; const params: unknown[] = [];
  const requestedStatus = queryText(query.status, 'status');
  if (requestedStatus) {
    const status = enumValue(requestedStatus, 'status', ACTIVITY_STATUSES);
    if (status === 'draft' || status === 'cancelled') requireResearchPublisher(actorUserId, database);
    clauses.push('status = ?'); params.push(status);
    if ((status === 'draft' || status === 'cancelled') && !isResearchAdministrator(actorUserId,database)) { clauses.push('created_by=?'); params.push(actorUserId); }
  } else { clauses.push("status IN ('published','ended')"); }
  // Source-only placeholders remain available for a later in-place import but
  // are never part of the formal student-facing feed.
  clauses.push("COALESCE(source_system,'') <> 'c16-wechat-source-pending'");
  clauses.push("title NOT LIKE '%标题待同步%' AND title NOT LIKE '%来源待同步%'");
  clauses.push("summary NOT LIKE '%source-pending%' AND details NOT LIKE '%source-pending%'");
  // Legacy C15 activity imports may predate the required public universal-page
  // binding. Keep such rows out of every feed instead of letting one bad row
  // make the whole list fail while mapActivity resolves document URLs.
  const researchScope = getResearchDocumentConfig().professorSpaceId;
  if (researchScope) {
    clauses.push(`EXISTS (SELECT 1 FROM pages p JOIN spaces s ON s.id=p.space_id
      WHERE p.id=research_activities.page_id AND p.space_id=? AND p.page_type='universal'
        AND p.visibility='public' AND p.deleted_at IS NULL
        AND s.visibility='public' AND s.is_personal=0)`);
    params.push(researchScope);
  } else clauses.push('0');
  const type = queryText(query.type, 'type'); if (type) { clauses.push('activity_type = ?'); params.push(enumValue(type, 'type', ACTIVITY_TYPES)); }
  const source = queryText(query.source, 'source'); if (source) { clauses.push("source_name LIKE ? ESCAPE '\\'"); params.push(`%${escapeLike(source)}%`); }
  const q = queryText(query.q, 'q'); if (q) { const p = `%${escapeLike(q)}%`; clauses.push("(title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\')"); params.push(p, p); }
  if (query.upcoming === true || query.upcoming === 'true') { clauses.push("(ends_at IS NULL OR ends_at >= ?)"); params.push(nowIso()); }
  else if (query.upcoming !== undefined && query.upcoming !== false && query.upcoming !== 'false') throw new ResearchSpaceError('VALIDATION_ERROR', 'upcoming 必须是 true 或 false');
  const where = `WHERE ${clauses.join(' AND ')}`;
  const total = (database.prepare(`SELECT COUNT(*) AS count FROM research_activities ${where}`).get(...params) as { count: number }).count;
  const rows = database.prepare(`SELECT * FROM research_activities ${where} ORDER BY starts_at IS NULL, starts_at, sort_order, id LIMIT ? OFFSET ?`)
    .all(...params, query.pagination.limit, query.pagination.offset) as ActivityRow[];
  return buildPageResult(rows.map((row) => mapActivity(row, database, actorUserId)), total, query.pagination);
}

export function getActivity(id: string, actorUserId: string, database: Database.Database = researchDb): ActivityDto {
  const row = database.prepare('SELECT * FROM research_activities WHERE id = ?').get(id) as ActivityRow | undefined;
  if (!row) throw new ResearchSpaceError('NOT_FOUND', '活动不存在');
  if (row.status === 'draft' || row.status === 'cancelled') requireResearchPublisher(actorUserId, database);
  if ((row.status==='draft'||row.status==='cancelled') && !isResearchAdministrator(actorUserId,database) && row.created_by!==actorUserId) throw new ResearchSpaceError('FORBIDDEN','Only the content publisher or research admin may view this activity');
  return mapActivity(row, database, actorUserId);
}

function validateActivityTransition(from: ActivityDto['status'], to: ActivityDto['status']): void {
  if (from === to) return;
  const allowed = (from === 'draft' && (to === 'published' || to === 'cancelled')) ||
  (from === 'cancelled' && (to === 'draft' || to === 'published' || to === 'ended')) ||
    (from === 'published' && to === 'ended') ||
    ((from === 'published' || from === 'ended') && to === 'cancelled');
  if (!allowed) throw new ResearchSpaceError('INVALID_TRANSITION', `活动不能从 ${from} 变为 ${to}`);
}

export function createActivity(input: Record<string, unknown>, actorUserId: string, database: Database.Database = researchDb): ActivityDto {
  requireResearchPublisher(actorUserId, database);
  const pageId = text(input.pageId, 'pageId', { required: true, max: 200 });
  assertResearchScopedPage(pageId, database);
  const id = newId('activity'); const now = nowIso();
  const starts = isoDateTime(input.startsAt, 'startsAt'); const ends = isoDateTime(input.endsAt, 'endsAt'); assertDateOrder(starts, ends, 'startsAt', 'endsAt');
  const status = enumValue(input.status, 'status', ACTIVITY_STATUSES, 'draft');
  if (status === 'ended' || status === 'cancelled') throw new ResearchSpaceError('INVALID_TRANSITION', '新活动只能是 draft 或 published');
  database.prepare(`INSERT INTO research_activities
    (id,title,activity_type,source_name,summary,details,detail_url,page_id,starts_at,ends_at,status,published_at,sort_order,
     source_system,external_key,version,created_at,updated_at,created_by,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)`).run(
    id, text(input.title, 'title', { required: true, max: 200 }), enumValue(input.activityType, 'activityType', ['competition', 'activity', 'lecture'] as const),
    text(input.sourceName, 'sourceName', { max: 200 }), text(input.summary, 'summary'), text(input.details, 'details'),
    httpUrl(input.detailUrl, 'detailUrl'), pageId, starts, ends, status, status === 'published' ? now : null, integer(input.sortOrder, 'sortOrder'),
    text(input.sourceSystem, 'sourceSystem', { max: 100 }) || 'manual', input.externalKey ? text(input.externalKey, 'externalKey', { max: 200 }) : null,
    now, now, actorUserId, actorUserId,
  );
  return getActivity(id, actorUserId, database);
}

export function updateActivity(id: string, input: Record<string, unknown>, actorUserId: string, database: Database.Database = researchDb): ActivityDto {
  requireResearchPublisher(actorUserId, database);
  const current = database.prepare('SELECT * FROM research_activities WHERE id = ?').get(id) as ActivityRow | undefined;
  if (current && !isResearchAdministrator(actorUserId,database) && current.created_by!==actorUserId) throw new ResearchSpaceError('FORBIDDEN','Only the content publisher or research admin may edit this activity');
  if (!current) throw new ResearchSpaceError('NOT_FOUND', '活动不存在');
  assertVersion(current.version, expectedVersion(input.expectedVersion));
  const status = input.status === undefined ? current.status : enumValue(input.status, 'status', ACTIVITY_STATUSES); validateActivityTransition(current.status, status);
  const restoreStatus = current.cancelled_from_status ?? 'published';
  if (current.status === 'cancelled' && status !== 'cancelled' && status !== restoreStatus) {
    throw new ResearchSpaceError('INVALID_TRANSITION', '已撤销活动只能恢复为撤销前的状态');
  }
  const cancelledFromStatus = status === 'cancelled' && current.status !== 'cancelled'
    ? current.status
    : current.status === 'cancelled' && status !== 'cancelled' ? null : current.cancelled_from_status;
  const pageId = input.pageId === undefined ? current.page_id : text(input.pageId, 'pageId', { required: true, max: 200 });
  if (pageId) assertResearchScopedPage(pageId, database);
  const starts = input.startsAt === undefined ? current.starts_at : isoDateTime(input.startsAt, 'startsAt');
  const ends = input.endsAt === undefined ? current.ends_at : isoDateTime(input.endsAt, 'endsAt'); assertDateOrder(starts, ends, 'startsAt', 'endsAt');
  database.prepare(`UPDATE research_activities SET title=?,activity_type=?,source_name=?,summary=?,details=?,detail_url=?,page_id=?,starts_at=?,ends_at=?,
    status=?,cancelled_from_status=?,published_at=?,version=version+1,updated_at=?,updated_by=? WHERE id=?`).run(
    input.title === undefined ? current.title : text(input.title, 'title', { required: true, max: 200 }),
    input.activityType === undefined ? current.activity_type : enumValue(input.activityType, 'activityType', ACTIVITY_TYPES),
    input.sourceName === undefined ? current.source_name : text(input.sourceName, 'sourceName', { max: 200 }),
    input.summary === undefined ? current.summary : text(input.summary, 'summary'), input.details === undefined ? current.details : text(input.details, 'details'),
    input.detailUrl === undefined ? current.detail_url : httpUrl(input.detailUrl, 'detailUrl'), pageId, starts, ends, status, cancelledFromStatus,
    status === 'published' ? (current.published_at ?? nowIso()) : current.published_at,
    nowIso(), actorUserId, id,
  );
  return getActivity(id, actorUserId, database);
}

/** Explicit user-facing withdrawal command. It keeps authorization and
 * optimistic locking server-side instead of treating a hidden card as revoked. */
export function withdrawActivity(
  id: string,
  expectedVersion: unknown,
  actorUserId: string,
  database: Database.Database = researchDb,
): ActivityDto {
  return updateActivity(id, { status: 'cancelled', expectedVersion }, actorUserId, database);
}

/** Restores a soft-withdrawn activity to its exact status before withdrawal. */
export function restoreActivity(
  id: string,
  expectedVersion: unknown,
  actorUserId: string,
  database: Database.Database = researchDb,
): ActivityDto {
  const current = database.prepare('SELECT * FROM research_activities WHERE id = ?').get(id) as ActivityRow | undefined;
  if (!current) throw new ResearchSpaceError('NOT_FOUND', '活动不存在');
  if (current.status !== 'cancelled') throw new ResearchSpaceError('INVALID_TRANSITION', '只有已撤销活动可以恢复');
  return updateActivity(id, { status: current.cancelled_from_status ?? 'published', expectedVersion }, actorUserId, database);
}
