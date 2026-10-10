import type Database from 'better-sqlite3';
import type { ProjectDto, RecruitmentDto, TeamPostDto, ProfessorRefDto } from './types.js';
import type { Pagination } from './pagination.js';
import { buildPageResult } from './pagination.js';
import { PROJECT_PROFESSOR_ROLES, PROJECT_STATUSES, RECRUITMENT_STATUSES, TEAM_POST_STATUSES, TEAM_POST_TARGET_TYPES } from './status.js';
import { ResearchSpaceError } from './errors.js';
import { getSmartBedContent } from './content-completion.js';
import { assertResearchScopedPage, findResearchScopedPage, researchPageHref } from './page-bindings.js';
import {
  assertDateOrder, assertVersion, enumValue, escapeLike, expectedVersion, httpUrl,
  insertDomainEvent, integer, isoDate, isoDateTime, newId, nowIso, optionalText, parseJsonStringArray,
  queryText, requireCanManageProfessor, researchDb, stringArray, text, isResearchPublisher, requireResearchPublisher, isResearchAdministrator,
} from './projects-competitions-common.js';

type ProfessorRow = { id: string; name: string; title: string; avatar_url: string | null };
type ProjectRow = { id: string; title: string; summary: string; details: string; status: ProjectDto['status']; starts_on: string | null; ends_on: string | null; detail_url: string | null; page_id: string | null; external_key: string | null; version: number; updated_at: string; created_by: string };
type RecruitmentRow = { id: string; professor_id: string; project_id: string | null; competition_id: string | null; title: string; summary: string; details: string; requirements: string; contact: string; needed_roles_json: string; deadline_at: string | null; status: RecruitmentDto['status']; published_at: string | null; ended_at: string | null; withdrawn_at: string | null; version: number; updated_at: string; created_by: string };
type TeamPostRow = { id: string; created_by: string; target_type: TeamPostDto['targetType']; association_type: 'CATALOG_COMPETITION' | 'ACTIVITY_POST' | null; target_id: string | null; competition_id: string | null; project_id: string | null; title: string; summary: string; initiator_grade: string; contact: string; status: TeamPostDto['status']; expires_at: string | null; version: number; updated_at: string };

const professorRef = (row: ProfessorRow): ProfessorRefDto => ({ id: row.id, name: row.name, title: row.title, avatarUrl: row.avatar_url });
const makeHref = (kind: 'project' | 'recruitment' | 'competition' | 'activity', id: string) => `/research/${kind === 'project' ? 'projects' : `${kind}s`}/${encodeURIComponent(id)}`;
function isAdmin(userId: string, database: Database.Database): boolean {
  return isResearchAdministrator(userId,database);
}
function professor(database: Database.Database, id: string): ProfessorRow {
  const row = database.prepare('SELECT id,name,title,avatar_url FROM research_professors WHERE id=?').get(id) as ProfessorRow | undefined;
  if (!row) throw new ResearchSpaceError('NOT_FOUND', '导师不存在');
  return row;
}

function projectProfessors(database: Database.Database, projectId: string): Array<ProfessorRefDto & { role: 'lead' | 'member' }> {
  return (database.prepare(`SELECT p.id,p.name,p.title,p.avatar_url,pp.role FROM research_project_professors pp
    JOIN research_professors p ON p.id=pp.professor_id WHERE pp.project_id=? ORDER BY pp.role='lead' DESC,pp.sort_order,p.name,p.id`).all(projectId) as Array<ProfessorRow & { role: 'lead' | 'member' }>).map((row) => ({ ...professorRef(row), role: row.role }));
}

function canEditProject(database: Database.Database, row: ProjectRow, userId: string): boolean {
  return isResearchAdministrator(userId, database)
    || (row.created_by === userId && isResearchPublisher(userId, database));
}

function mapProject(database: Database.Database, row: ProjectRow, actorUserId: string): ProjectDto {
  const page = row.page_id ? findResearchScopedPage(row.page_id, database) : null;
  const documentUrl = researchPageHref(row.page_id, database);
  const smartBed = row.external_key === 'c16-smart-bed-huang-han' ? getSmartBedContent() : null;
  return { id: row.id, title: row.title, summary: row.summary, details: row.details, status: row.status, professors: projectProfessors(database, row.id), startsOn: row.starts_on, endsOn: row.ends_on, href: makeHref('project', row.id), pageId: page?.id ?? null, documentUrl,
    tags: smartBed?.tags ?? [],
    roles: smartBed?.roles ?? [],
    createdByUserId: row.created_by, canEdit: canEditProject(database, row, actorUserId), version: row.version, updatedAt: row.updated_at };
}

function getProjectRow(database: Database.Database, id: string): ProjectRow {
  const row = database.prepare('SELECT * FROM research_projects WHERE id=?').get(id) as ProjectRow | undefined;
  if (!row) throw new ResearchSpaceError('NOT_FOUND', '项目不存在');
  return row;
}

function canManageProject(database: Database.Database, projectId: string, userId: string): boolean {
  return isResearchPublisher(userId, database);
}

function canViewProject(database: Database.Database, row: ProjectRow, userId: string): boolean {
  return row.status === 'active' || row.status === 'completed' || isResearchAdministrator(userId,database) || (row.created_by===userId && isResearchPublisher(userId,database)) || Boolean(database.prepare(`SELECT 1 FROM research_project_professors pp JOIN research_professors p ON p.id=pp.professor_id WHERE pp.project_id=? AND p.user_id=?`).get(row.id, userId));
}

export interface ProjectListQuery { professorId?: unknown; status?: unknown; q?: unknown; pagination: Pagination }
export function listProjects(query: ProjectListQuery, userId: string, database: Database.Database = researchDb) {
  const clauses: string[] = []; const params: unknown[] = [];
  const status = queryText(query.status, 'status');
  if (status) {
    const value = enumValue(status, 'status', PROJECT_STATUSES);
    clauses.push('p.status=?'); params.push(value);
    if (value === 'planned' || value === 'cancelled') {
      if (!isResearchAdministrator(userId, database)) {
        clauses.push(`(p.created_by=? OR EXISTS (SELECT 1 FROM research_project_professors pp JOIN research_professors pr ON pr.id=pp.professor_id WHERE pp.project_id=p.id AND pr.user_id=?))`); params.push(userId,userId);
      }
    }
  } else clauses.push("p.status IN ('active','completed')");
  const professorId = queryText(query.professorId, 'professorId');
  if (professorId) { clauses.push('EXISTS (SELECT 1 FROM research_project_professors pp WHERE pp.project_id=p.id AND pp.professor_id=?)'); params.push(professorId); }
  const q = queryText(query.q, 'q');
  if (q) { const pattern = `%${escapeLike(q)}%`; clauses.push("(p.title LIKE ? ESCAPE '\\' OR p.summary LIKE ? ESCAPE '\\')"); params.push(pattern, pattern); }
  const where = `WHERE ${clauses.join(' AND ')}`;
  const total = (database.prepare(`SELECT COUNT(*) AS count FROM research_projects p ${where}`).get(...params) as { count: number }).count;
  const rows = database.prepare(`SELECT p.* FROM research_projects p ${where} ORDER BY p.sort_order,p.updated_at DESC,p.id LIMIT ? OFFSET ?`).all(...params, query.pagination.limit, query.pagination.offset) as ProjectRow[];
  return buildPageResult(rows.map((row) => mapProject(database, row, userId)), total, query.pagination);
}

export function getProject(id: string, userId: string, database: Database.Database = researchDb): ProjectDto {
  const row = getProjectRow(database, id);
  if (!canViewProject(database, row, userId)) throw new ResearchSpaceError('FORBIDDEN', '无权查看该项目');
  return mapProject(database, row, userId);
}

type ProjectProfessorInput = { professorId: string; role: 'lead' | 'member' };
function projectAssociations(input: Record<string, unknown>, database: Database.Database, actor: string, create: boolean): ProjectProfessorInput[] {
  const raw = input.professors;
  let entries: ProjectProfessorInput[];
  if (raw === undefined && input.professorId !== undefined) entries = [{ professorId: text(input.professorId, 'professorId', { required: true, max: 100 }), role: 'lead' }];
  else if (Array.isArray(raw) && raw.length <= 50) entries = raw.map((entry, i) => {
    if (!entry || typeof entry !== 'object') throw new ResearchSpaceError('VALIDATION_ERROR', `professors[${i}] 必须是对象`);
    const item = entry as Record<string, unknown>;
    return { professorId: text(item.professorId, `professors[${i}].professorId`, { required: true, max: 100 }), role: enumValue(item.role, `professors[${i}].role`, PROJECT_PROFESSOR_ROLES, 'member') };
  }) as ProjectProfessorInput[];
  else if (raw === undefined && !create) return [];
  else throw new ResearchSpaceError('VALIDATION_ERROR', 'professors 必须是最多 50 项的数组');
  if (new Set(entries.map((item) => item.professorId)).size !== entries.length) throw new ResearchSpaceError('VALIDATION_ERROR', 'professors 不能重复');
  if (!entries.length || entries.filter((item) => item.role === 'lead').length !== 1) throw new ResearchSpaceError('VALIDATION_ERROR', '项目必须且只能有一位 lead 导师');
  for (const item of entries) professor(database, item.professorId);
  if (!isResearchPublisher(actor, database) && (entries.length !== 1 || entries[0].role !== 'lead' || !database.prepare('SELECT 1 FROM research_professors WHERE id=? AND user_id=?').get(entries[0].professorId, actor))) {
    throw new ResearchSpaceError('FORBIDDEN', '导师本人只能将自己设为项目 lead');
  }
  return entries;
}

function eventTypeForProject(from: ProjectDto['status'] | null, to: ProjectDto['status'], operation: 'create' | 'update'): 'project.activated' | 'project.updated' | 'project.completed' | 'project.cancelled' | null {
  if (to === 'active' && from !== 'active') return 'project.activated';
  if (to === 'active' && operation === 'update') return 'project.updated';
  if (to === 'completed' && from !== 'completed') return 'project.completed';
  if (to === 'cancelled' && from !== 'cancelled') return 'project.cancelled';
  if (operation === 'update' && to === 'active') return 'project.updated';
  return null;
}

function emitProjectEvents(database: Database.Database, id: string, version: number, status: ProjectDto['status'], priorStatus: ProjectDto['status'] | null, operation: 'create' | 'update', occurredAt: string, previousProfessorIds: string[] = []) {
  const eventType = eventTypeForProject(priorStatus, status, operation);
  if (!eventType) return;
  const professors = database.prepare(`SELECT professor_id FROM research_project_professors WHERE project_id=? ORDER BY professor_id`).all(id) as Array<{ professor_id: string }>;
  for (const professorId of new Set([...professors.map((row) => row.professor_id), ...previousProfessorIds])) insertDomainEvent({ eventType, aggregateType: 'project', aggregateId: id, aggregateVersion: version, professorId, operation, occurredAt }, database);
}

function replaceProjectProfessors(database: Database.Database, projectId: string, entries: ProjectProfessorInput[], at: string) {
  database.prepare('DELETE FROM research_project_professors WHERE project_id=?').run(projectId);
  const insert = database.prepare(`INSERT INTO research_project_professors (project_id,professor_id,role,sort_order,created_at) VALUES (?,?,?,?,?)`);
  entries.forEach((entry, i) => insert.run(projectId, entry.professorId, entry.role, i, at));
}

export function createProject(input: Record<string, unknown>, userId: string, database: Database.Database = researchDb): ProjectDto {
  requireResearchPublisher(userId, database);
  const id = newId('project'); const now = nowIso();
  const entries = projectAssociations(input, database, userId, true);
  const starts = isoDate(input.startsOn, 'startsOn'); const ends = isoDate(input.endsOn, 'endsOn'); assertDateOrder(starts, ends, 'startsOn', 'endsOn');
  const status = enumValue(input.status, 'status', PROJECT_STATUSES, 'planned');
  if (!isResearchPublisher(userId, database) && status !== 'planned') throw new ResearchSpaceError('FORBIDDEN', '导师本人只能创建 planned 项目');
  const run = database.transaction(() => {
    const pageId = input.pageId == null ? null : text(input.pageId, 'pageId', { max: 200 });
    if (pageId) assertResearchScopedPage(pageId, database);
    database.prepare(`INSERT INTO research_projects (id,title,summary,details,status,starts_on,ends_on,detail_url,page_id,sort_order,source_system,external_key,version,created_at,updated_at,created_by,updated_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)`).run(id, text(input.title, 'title', { required: true, max: 200 }), text(input.summary, 'summary'), text(input.details, 'details'), status, starts, ends, httpUrl(input.detailUrl, 'detailUrl'), pageId, integer(input.sortOrder, 'sortOrder'), text(input.sourceSystem, 'sourceSystem', { max: 100 }) || 'manual', optionalText(input.externalKey, 'externalKey', 200), now, now, userId, userId);
    replaceProjectProfessors(database, id, entries, now);
    emitProjectEvents(database, id, 1, status, null, 'create', now);
  });
  run(); return getProject(id, userId, database);
}

function validateProjectTransition(from: ProjectDto['status'], to: ProjectDto['status']) {
  if (from === to) return;
  const allowed = (from === 'planned' && (to === 'active' || to === 'cancelled')) || (from === 'active' && (to === 'completed' || to === 'cancelled'));
  if (!allowed) throw new ResearchSpaceError('INVALID_TRANSITION', `项目不能从 ${from} 变为 ${to}`);
}

export function updateProject(id: string, input: Record<string, unknown>, userId: string, database: Database.Database = researchDb): ProjectDto {
  const current = getProjectRow(database, id);
  if (!canEditProject(database, current, userId)) throw new ResearchSpaceError('FORBIDDEN','仅项目发布者或科研管理员可修改导师项目');
  assertVersion(current.version, expectedVersion(input.expectedVersion));
  const status = input.status === undefined ? current.status : enumValue(input.status, 'status', PROJECT_STATUSES); validateProjectTransition(current.status, status);
  const starts = input.startsOn === undefined ? current.starts_on : isoDate(input.startsOn, 'startsOn'); const ends = input.endsOn === undefined ? current.ends_on : isoDate(input.endsOn, 'endsOn'); assertDateOrder(starts, ends, 'startsOn', 'endsOn');
  const associations = input.professors === undefined && input.professorId === undefined ? null : projectAssociations(input, database, userId, false);
  const now = nowIso(); const nextVersion = current.version + 1;
  const previousProfessorIds = associations ? (database.prepare('SELECT professor_id FROM research_project_professors WHERE project_id=?').all(id) as Array<{ professor_id: string }>).map((row) => row.professor_id) : [];
  const run = database.transaction(() => {
    const pageId = input.pageId === undefined ? current.page_id : input.pageId == null ? null : text(input.pageId, 'pageId', { max: 200 });
    if (pageId) assertResearchScopedPage(pageId, database);
    database.prepare(`UPDATE research_projects SET title=?,summary=?,details=?,status=?,starts_on=?,ends_on=?,detail_url=?,page_id=?,sort_order=?,version=?,updated_at=?,updated_by=? WHERE id=?`).run(
      input.title === undefined ? current.title : text(input.title, 'title', { required: true, max: 200 }), input.summary === undefined ? current.summary : text(input.summary, 'summary'), input.details === undefined ? current.details : text(input.details, 'details'), status, starts, ends, input.detailUrl === undefined ? current.detail_url : httpUrl(input.detailUrl, 'detailUrl'), pageId, input.sortOrder === undefined ? (database.prepare('SELECT sort_order FROM research_projects WHERE id=?').get(id) as { sort_order: number }).sort_order : integer(input.sortOrder, 'sortOrder'), nextVersion, now, userId, id,
    );
    if (associations) replaceProjectProfessors(database, id, associations, now);
    emitProjectEvents(database, id, nextVersion, status, current.status, 'update', now, previousProfessorIds);
  });
  run(); return getProject(id, userId, database);
}

function canViewRecruitment(database: Database.Database, row: RecruitmentRow, userId: string): boolean {
  return row.status === 'published'
    || isAdmin(userId, database)
    || row.created_by === userId
    || Boolean(database.prepare('SELECT 1 FROM research_professors WHERE id=? AND user_id=?').get(row.professor_id, userId));
}
function canEditRecruitment(database: Database.Database, row: RecruitmentRow, userId: string): boolean {
  return isAdmin(userId, database)
    || (row.created_by === userId && isResearchPublisher(userId, database))
    || Boolean(database.prepare('SELECT 1 FROM research_professors WHERE id=? AND user_id=?').get(row.professor_id, userId));
}
function mapRecruitment(database: Database.Database, row: RecruitmentRow, userId: string): RecruitmentDto {
  const p = professor(database, row.professor_id);
  const project = row.project_id ? database.prepare('SELECT id,title FROM research_projects WHERE id=?').get(row.project_id) as { id: string; title: string } | undefined : undefined;
  const competition = row.competition_id ? database.prepare('SELECT id,name FROM research_competitions WHERE id=?').get(row.competition_id) as { id: string; name: string } | undefined : undefined;
  return { id: row.id, title: row.title, summary: row.summary, details: row.details, requirements: row.requirements, neededRoles: parseJsonStringArray(row.needed_roles_json), contact: row.contact, professor: professorRef(p), project: project ?? null, competition: competition ?? null, status: row.status, deadlineAt: row.deadline_at, publishedAt: row.published_at, endedAt: row.ended_at, withdrawnAt: row.withdrawn_at, href: makeHref('recruitment', row.id), canEdit: canEditRecruitment(database, row, userId), version: row.version, updatedAt: row.updated_at };
}
function getRecruitmentRow(database: Database.Database, id: string): RecruitmentRow {
  const row = database.prepare('SELECT * FROM research_recruitments WHERE id=?').get(id) as RecruitmentRow | undefined;
  if (!row) throw new ResearchSpaceError('NOT_FOUND', '招募不存在');
  return row;
}

export interface RecruitmentListQuery { professorId?: unknown; projectId?: unknown; competitionId?: unknown; status?: unknown; q?: unknown; deadlineFrom?: unknown; deadlineTo?: unknown; sort?: unknown; pagination: Pagination }
export function listRecruitments(query: RecruitmentListQuery, userId: string, database: Database.Database = researchDb) {
  const clauses: string[] = []; const params: unknown[] = []; const admin = isAdmin(userId, database);
  const statusRaw = queryText(query.status, 'status');
  if (statusRaw) {
    const status = enumValue(statusRaw, 'status', RECRUITMENT_STATUSES); clauses.push('r.status=?'); params.push(status);
    if (status !== 'published' && !admin) { clauses.push('p.user_id=?'); params.push(userId); }
  } else clauses.push("r.status='published'");
  for (const [key, column] of [['professorId','r.professor_id'],['projectId','r.project_id'],['competitionId','r.competition_id']] as const) {
    const value = queryText(query[key], key); if (value) { clauses.push(`${column}=?`); params.push(value); }
  }
  if (!admin && !statusRaw) { /* Public default remains published regardless of ownership. */ }
  const q = queryText(query.q, 'q'); if (q) { const p = `%${escapeLike(q)}%`; clauses.push("(r.title LIKE ? ESCAPE '\\' OR r.summary LIKE ? ESCAPE '\\' OR r.details LIKE ? ESCAPE '\\')"); params.push(p,p,p); }
  const from = queryText(query.deadlineFrom, 'deadlineFrom'); const to = queryText(query.deadlineTo, 'deadlineTo');
  if (from) { const date = isoDate(from, 'deadlineFrom'); clauses.push('r.deadline_at>=?'); params.push(date); }
  if (to) { const date = isoDate(to, 'deadlineTo'); clauses.push('r.deadline_at<=?'); params.push(date); }
  const sort = queryText(query.sort, 'sort', 30) ?? 'deadline';
  if (sort !== 'deadline' && sort !== 'updated') throw new ResearchSpaceError('VALIDATION_ERROR', 'sort 仅支持 deadline 或 updated');
  const where = `WHERE ${clauses.join(' AND ')}`;
  const total = (database.prepare(`SELECT COUNT(*) AS count FROM research_recruitments r JOIN research_professors p ON p.id=r.professor_id ${where}`).get(...params) as { count: number }).count;
  const order = sort === 'updated' ? 'r.updated_at DESC,r.id' : 'r.deadline_at IS NULL,r.deadline_at,r.updated_at DESC,r.id';
  const rows = database.prepare(`SELECT r.* FROM research_recruitments r JOIN research_professors p ON p.id=r.professor_id ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, query.pagination.limit, query.pagination.offset) as RecruitmentRow[];
  return buildPageResult(rows.map((row) => mapRecruitment(database, row, userId)), total, query.pagination);
}

export function getRecruitment(id: string, userId: string, database: Database.Database = researchDb): RecruitmentDto {
  const row = getRecruitmentRow(database, id);
  if (!canViewRecruitment(database, row, userId)) throw new ResearchSpaceError('FORBIDDEN', '无权查看该招募');
  return mapRecruitment(database, row, userId);
}

function assertLinkedProjectOwner(database: Database.Database, projectId: string | null, actorUserId: string): void {
  if (projectId && !canEditProject(database, getProjectRow(database, projectId), actorUserId)) {
    throw new ResearchSpaceError('FORBIDDEN', '仅项目发布者或科研管理员可关联或变更项目招募');
  }
}

function validateRecruitmentLinks(input: Record<string, unknown>, professorId: string, database: Database.Database, actorUserId: string) {
  const projectId = optionalText(input.projectId, 'projectId', 100); const competitionId = optionalText(input.competitionId, 'competitionId', 100);
  if (projectId) {
    const row = getProjectRow(database, projectId);
    assertLinkedProjectOwner(database, projectId, actorUserId);
    if (!projectProfessors(database, projectId).some((item) => item.id === professorId)) throw new ResearchSpaceError('VALIDATION_ERROR', '关联项目必须包含负责导师');
    if (row.status === 'cancelled') throw new ResearchSpaceError('VALIDATION_ERROR', '不能关联已取消项目');
  }
  if (competitionId && !database.prepare('SELECT 1 FROM research_competitions WHERE id=?').get(competitionId)) throw new ResearchSpaceError('NOT_FOUND', '竞赛不存在');
  return { projectId, competitionId };
}

function emitOpenProjectProjectionEvent(
  database: Database.Database,
  projectId: string | null,
  recruitmentId: string,
  recruitmentVersion: number,
  professorId: string,
  operation: string,
  occurredAt: string,
): void {
  if (!projectId) return;
  if (!database.prepare('SELECT 1 FROM research_projects WHERE id=?').get(projectId)) return;
  insertDomainEvent({
    eventType: 'project.updated',
    aggregateType: 'recruitment',
    aggregateId: recruitmentId,
    aggregateVersion: recruitmentVersion,
    professorId,
    operation,
    occurredAt,
  }, database);
}

export function createRecruitment(input: Record<string, unknown>, userId: string, database: Database.Database = researchDb): RecruitmentDto {
  const professorId = text(input.professorId, 'professorId', { required: true, max: 100 });
  professor(database, professorId);
  if (!isResearchPublisher(userId, database)) requireCanManageProfessor(professorId, userId, database);
  const links = validateRecruitmentLinks(input, professorId, database, userId); const id = newId('recruitment'); const now = nowIso();
  database.prepare(`INSERT INTO research_recruitments (id,professor_id,project_id,competition_id,title,summary,details,requirements,contact,needed_roles_json,deadline_at,status,version,created_at,updated_at,created_by,updated_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,'draft',1,?,?,?,?)`).run(id, professorId, links.projectId, links.competitionId, text(input.title, 'title', { required: true, max: 200 }), text(input.summary, 'summary'), text(input.details, 'details'), text(input.requirements, 'requirements'), text(input.contact, 'contact'), JSON.stringify(stringArray(input.neededRoles, 'neededRoles')), isoDate(input.deadlineAt, 'deadlineAt'), now, now, userId, userId);
  return getRecruitment(id, userId, database);
}

/**
 * Product-level recruitment creation. The administrator supplies business
 * fields once; Project, Professor relation and the published Recruitment are
 * committed together. Nested better-sqlite3 transactions use savepoints, so
 * any validation or publish failure rolls the whole operation back.
 */
export function createPublishedProjectRecruitment(
  input: Record<string, unknown>,
  userId: string,
  database: Database.Database = researchDb,
): { project: ProjectDto; recruitment: RecruitmentDto } {
  requireResearchPublisher(userId, database);
  const professorId = text(input.professorId, 'professorId', { required: true, max: 100 });
  professor(database, professorId);
  const run = database.transaction(() => {
    const project = createProject({
      title: input.title,
      summary: input.summary,
      details: input.details,
      professorId,
      pageId: input.pageId,
      startsOn: input.startsOn,
      endsOn: input.deadlineAt,
      status: 'active',
    }, userId, database);
    const draft = createRecruitment({
      title: input.title,
      summary: input.summary,
      details: input.details,
      requirements: input.requirements,
      contact: input.contact,
      neededRoles: input.neededRoles,
      deadlineAt: input.deadlineAt,
      professorId,
      projectId: project.id,
    }, userId, database);
    return { project, recruitment: publishRecruitment(draft.id, userId, database) };
  });
  return run();
}

export function updatePublishedProjectRecruitment(
  recruitmentId: string,
  input: Record<string, unknown>,
  userId: string,
  database: Database.Database = researchDb,
): { project: ProjectDto; recruitment: RecruitmentDto } {
  const recruitment = getRecruitmentRow(database, recruitmentId);
  if (!recruitment.project_id) throw new ResearchSpaceError('VALIDATION_ERROR', '该招募未关联项目');
  if (!canEditRecruitment(database, recruitment, userId)) throw new ResearchSpaceError('FORBIDDEN', '仅负责导师或科研管理员可修改');
  const project = getProjectRow(database, recruitment.project_id);
  const run = database.transaction(() => {
    const updatedProject = updateProject(project.id, {
      title: input.title,
      summary: input.summary,
      details: input.details,
      pageId: input.pageId,
      startsOn: input.startsOn,
      endsOn: input.deadlineAt,
      expectedVersion: project.version,
    }, userId, database);
    const updatedRecruitment = updateRecruitment(recruitmentId, {
      title: input.title,
      summary: input.summary,
      details: input.details,
      requirements: input.requirements,
      contact: input.contact,
      neededRoles: input.neededRoles,
      deadlineAt: input.deadlineAt,
      expectedVersion: input.expectedVersion,
    }, userId, database);
    return { project: updatedProject, recruitment: updatedRecruitment };
  });
  return run();
}

export function updateRecruitment(id: string, input: Record<string, unknown>, userId: string, database: Database.Database = researchDb): RecruitmentDto {
  const current = getRecruitmentRow(database, id); if (!canEditRecruitment(database, current, userId)) throw new ResearchSpaceError('FORBIDDEN', '仅负责导师或科研管理员可修改');
  assertLinkedProjectOwner(database, current.project_id, userId);
  assertVersion(current.version, expectedVersion(input.expectedVersion));
  if (current.status === 'ended' || current.status === 'withdrawn') throw new ResearchSpaceError('INVALID_TRANSITION', '已结束或撤回的招募不可修改');
  const links = validateRecruitmentLinks({ projectId: input.projectId === undefined ? current.project_id : input.projectId, competitionId: input.competitionId === undefined ? current.competition_id : input.competitionId }, current.professor_id, database, userId);
  const nextVersion = current.version + 1; const now = nowIso(); const publishedContentChanged = current.status === 'published' && ['title','summary','details','requirements','contact','neededRoles','deadlineAt','projectId','competitionId'].some((key) => input[key] !== undefined);
  const tx = database.transaction(() => {
    database.prepare(`UPDATE research_recruitments SET project_id=?,competition_id=?,title=?,summary=?,details=?,requirements=?,contact=?,needed_roles_json=?,deadline_at=?,version=?,updated_at=?,updated_by=? WHERE id=?`).run(
      links.projectId, links.competitionId, input.title === undefined ? current.title : text(input.title, 'title', { required: true, max: 200 }), input.summary === undefined ? current.summary : text(input.summary, 'summary'), input.details === undefined ? current.details : text(input.details, 'details'), input.requirements === undefined ? current.requirements : text(input.requirements, 'requirements'), input.contact === undefined ? current.contact : text(input.contact, 'contact'), JSON.stringify(input.neededRoles === undefined ? parseJsonStringArray(current.needed_roles_json) : stringArray(input.neededRoles, 'neededRoles')), input.deadlineAt === undefined ? current.deadline_at : isoDate(input.deadlineAt, 'deadlineAt'), nextVersion, now, userId, id);
    if (publishedContentChanged) {
      insertDomainEvent({ eventType: 'recruitment.updated', aggregateType: 'recruitment', aggregateId: id, aggregateVersion: nextVersion, professorId: current.professor_id, operation: 'update', occurredAt: now }, database);
      emitOpenProjectProjectionEvent(database, links.projectId ?? current.project_id, id, nextVersion, current.professor_id, 'recruitment.update', now);
    }
  }); tx(); return getRecruitment(id, userId, database);
}

function transitionRecruitment(id: string, action: 'publish' | 'end' | 'withdraw', userId: string, database: Database.Database): RecruitmentDto {
  const current = getRecruitmentRow(database, id); if (!canEditRecruitment(database, current, userId)) throw new ResearchSpaceError('FORBIDDEN', '仅负责导师或科研管理员可修改');
  assertLinkedProjectOwner(database, current.project_id, userId);
  const target = action === 'publish' ? 'published' : action === 'end' ? 'ended' : 'withdrawn';
  if (current.status === target) return mapRecruitment(database, current, userId);
  const allowed = (current.status === 'draft' && (target === 'published' || target === 'withdrawn')) || (current.status === 'published' && (target === 'ended' || target === 'withdrawn'));
  if (!allowed) throw new ResearchSpaceError('INVALID_TRANSITION', `招募不能从 ${current.status} 变为 ${target}`);
  const now = nowIso(); const version = current.version + 1;
  const eventType = target === 'published' ? 'recruitment.published' : target === 'ended' ? 'recruitment.ended' : 'recruitment.withdrawn';
  const tx = database.transaction(() => {
    database.prepare(`UPDATE research_recruitments SET status=?,published_at=?,ended_at=?,withdrawn_at=?,version=?,updated_at=?,updated_by=? WHERE id=?`).run(target, target === 'published' ? now : current.published_at, target === 'ended' ? now : current.ended_at, target === 'withdrawn' ? now : current.withdrawn_at, version, now, userId, id);
    syncLinkedProjectStatus(database, current, target, userId, now);
    insertDomainEvent({ eventType, aggregateType: 'recruitment', aggregateId: id, aggregateVersion: version, professorId: current.professor_id, operation: action, occurredAt: now }, database);
    emitOpenProjectProjectionEvent(database, current.project_id, id, version, current.professor_id, `recruitment.${action}`, now);
  }); tx(); return getRecruitment(id, userId, database);
}

function syncLinkedProjectStatus(
  database: Database.Database,
  recruitment: RecruitmentRow,
  target: RecruitmentDto['status'],
  actorUserId: string | null,
  occurredAt: string,
): void {
  if (!recruitment.project_id) return;
  // Expiry is an explicit system operation; every human path must own the project.
  if (actorUserId !== null) assertLinkedProjectOwner(database, recruitment.project_id, actorUserId);
  const project = getProjectRow(database, recruitment.project_id);
  let status: ProjectDto['status'] | null = null;
  if (target === 'published' && project.status === 'planned') status = 'active';
  if (target === 'ended' || target === 'withdrawn') {
    const otherOpen = database.prepare("SELECT 1 FROM research_recruitments WHERE project_id=? AND id<>? AND status='published' LIMIT 1")
      .get(project.id, recruitment.id);
    if (!otherOpen && (project.status === 'planned' || project.status === 'active')) {
      status = target === 'ended' ? 'completed' : 'cancelled';
    }
  }
  if (!status || status === project.status) return;
  validateProjectTransition(project.status, status);
  const version = project.version + 1;
  database.prepare('UPDATE research_projects SET status=?,version=?,updated_at=?,updated_by=? WHERE id=?')
    .run(status, version, occurredAt, actorUserId, project.id);
  emitProjectEvents(database, project.id, version, status, project.status, 'update', occurredAt);
}
export const publishRecruitment = (id: string, userId: string, database: Database.Database = researchDb) => transitionRecruitment(id, 'publish', userId, database);
export const endRecruitment = (id: string, userId: string, database: Database.Database = researchDb) => transitionRecruitment(id, 'end', userId, database);
export const withdrawRecruitment = (id: string, userId: string, database: Database.Database = researchDb) => transitionRecruitment(id, 'withdraw', userId, database);

/** End elapsed published recruitments and enqueue their professor projection. */
export function endExpiredRecruitments(database: Database.Database = researchDb, at = nowIso()): number {
  const expired = database.prepare(`SELECT * FROM research_recruitments
    WHERE status='published' AND deadline_at IS NOT NULL AND date(deadline_at) < date(?)
    ORDER BY id`).all(at) as RecruitmentRow[];
  if (!expired.length) return 0;
  const run = database.transaction(() => {
    for (const current of expired) {
      const version = current.version + 1;
      database.prepare(`UPDATE research_recruitments
        SET status='ended',ended_at=?,version=?,updated_at=?,updated_by=NULL WHERE id=? AND status='published'`)
        .run(at, version, at, current.id);
      syncLinkedProjectStatus(database, current, 'ended', null, at);
      insertDomainEvent({ eventType: 'recruitment.ended', aggregateType: 'recruitment', aggregateId: current.id, aggregateVersion: version, professorId: current.professor_id, operation: 'expire', occurredAt: at }, database);
      emitOpenProjectProjectionEvent(database, current.project_id, current.id, version, current.professor_id, 'recruitment.expired', at);
    }
  });
  run();
  return expired.length;
}

function mapTeamPost(database: Database.Database, row: TeamPostRow, userId: string): TeamPostDto {
  const associationType = row.association_type ?? row.target_type;
  const author = database.prepare('SELECT name FROM users WHERE id=?').get(row.created_by) as { name: string } | undefined;
  let target: TeamPostDto['target'] = null;
  if (row.target_type === 'project' && row.project_id) { const item = database.prepare('SELECT id,title FROM research_projects WHERE id=?').get(row.project_id) as { id: string; title: string } | undefined; if (item) target = { id: item.id, label: item.title, href: makeHref('project', item.id) }; }
  if (row.target_type === 'competition' && row.competition_id) { const item = database.prepare('SELECT id,name FROM research_competitions WHERE id=?').get(row.competition_id) as { id: string; name: string } | undefined; if (item) target = { id: item.id, label: item.name, href: makeHref('competition', item.id) }; }
  if (associationType === 'CATALOG_COMPETITION' && row.target_id) {
    const item = database.prepare('SELECT group_key,competition_name FROM research_competition_catalog WHERE group_key=? LIMIT 1').get(row.target_id) as { group_key: string; competition_name: string } | undefined;
    if (item) target = { id: item.group_key, label: item.competition_name, href: null };
  }
  if (associationType === 'ACTIVITY_POST' && row.target_id) {
    const item = database.prepare(`SELECT id,title,page_id FROM research_activities
      WHERE id=? AND status='published'`).get(row.target_id) as { id: string; title: string; page_id: string | null } | undefined;
    if (item) target = { id: item.id, label: item.title, href: researchPageHref(item.page_id, database) };
  }
  const roles = database.prepare('SELECT role_key AS key,label FROM research_team_post_roles WHERE team_post_id=? ORDER BY sort_order,role_key').all(row.id) as Array<{ key: string; label: string }>;
  const expired = row.status === 'open' && row.expires_at !== null && row.expires_at < nowIso();
  return { id: row.id, title: row.title, summary: row.summary, targetType: 'other', targetId: null, initiatorName: author?.name ?? '', target: null, initiatorGrade: row.initiator_grade, neededRoles: roles, contact: row.contact, status: expired ? 'closed' : row.status, expiresAt: row.expires_at, canEdit: isAdmin(userId, database) || row.created_by === userId, version: row.version, updatedAt: row.updated_at };
}
function getTeamPostRow(database: Database.Database, id: string): TeamPostRow {
  const row = database.prepare('SELECT * FROM research_team_posts WHERE id=?').get(id) as TeamPostRow | undefined;
  if (!row) throw new ResearchSpaceError('NOT_FOUND', '组队招募不存在');
  return row;
}
export interface TeamPostListQuery { target?: unknown; status?: unknown; q?: unknown; pagination: Pagination }
export function listTeamPosts(query: TeamPostListQuery, userId: string, database: Database.Database = researchDb) {
  const clauses: string[] = []; const params: unknown[] = []; const requested = queryText(query.status, 'status');
  if (requested) { const value = enumValue(requested, 'status', TEAM_POST_STATUSES); clauses.push('status=?'); params.push(value); if ((value === 'draft' || value === 'withdrawn') && !isAdmin(userId, database)) { clauses.push('created_by=?'); params.push(userId); } }
  else clauses.push("status='open'");
  const target = queryText(query.target, 'target'); if (target) clauses.push('target_type=?'), params.push(enumValue(target, 'target', TEAM_POST_TARGET_TYPES));
  const q = queryText(query.q, 'q'); if (q) { const p = `%${escapeLike(q)}%`; clauses.push("(title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\')"); params.push(p,p); }
  const where = `WHERE ${clauses.join(' AND ')}`; const now = nowIso();
  // Expired open items are presented as closed without requiring a mutating read.
  const total = (database.prepare(`SELECT COUNT(*) AS count FROM research_team_posts ${where}`).get(...params) as { count: number }).count;
  const rows = database.prepare(`SELECT * FROM research_team_posts ${where} ORDER BY CASE WHEN status='open' AND expires_at IS NOT NULL AND expires_at<? THEN 1 ELSE 0 END,updated_at DESC,id LIMIT ? OFFSET ?`).all(...params, now, query.pagination.limit, query.pagination.offset) as TeamPostRow[];
  return buildPageResult(rows.map((row) => mapTeamPost(database, row, userId)), total, query.pagination);
}
/** Maintenance hook: persist the read-time expired=open -> closed projection. */
export function closeExpiredTeamPosts(database: Database.Database = researchDb, now = nowIso()): number {
  const result = database.prepare(`UPDATE research_team_posts SET status='closed',version=version+1,updated_at=?,updated_by=NULL
    WHERE status='open' AND expires_at IS NOT NULL AND expires_at<?`).run(now, now);
  return result.changes;
}
export function getTeamPost(id: string, userId: string, database: Database.Database = researchDb): TeamPostDto {
  const row = getTeamPostRow(database, id); if ((row.status === 'draft' || row.status === 'withdrawn') && row.created_by !== userId && !isAdmin(userId, database)) throw new ResearchSpaceError('FORBIDDEN', '无权查看该组队招募');
  return mapTeamPost(database, row, userId);
}
function teamPostInput(input: Record<string, unknown>, database: Database.Database, current?: TeamPostRow) {
  // Team-square posts are standalone calls for teammates.  They deliberately do
  // not expose or retain a competition/activity/project association.
  const targetType = ['other'][0] as TeamPostDto['targetType'];
  const targetId = targetType === 'CATALOG_COMPETITION' || targetType === 'ACTIVITY_POST' ? text(input.targetId === undefined ? current?.target_id : input.targetId, 'targetId', { required: true, max: 200 }) : null;
  if (targetType === 'CATALOG_COMPETITION' && !database.prepare('SELECT 1 FROM research_competition_catalog WHERE group_key=?').get(targetId)) throw new ResearchSpaceError('VALIDATION_ERROR', 'targetId 必须指向目录中的竞赛');
  if (targetType === 'ACTIVITY_POST' && !database.prepare("SELECT 1 FROM research_activities WHERE id=? AND status='published' AND page_id IS NOT NULL").get(targetId)) throw new ResearchSpaceError('VALIDATION_ERROR', 'targetId 必须指向已发布且绑定文档的活动');
  const competitionId = targetType === 'competition' ? optionalText(input.competitionId === undefined ? current?.competition_id : input.competitionId, 'competitionId', 100) : null;
  const projectId = targetType === 'project' ? optionalText(input.projectId === undefined ? current?.project_id : input.projectId, 'projectId', 100) : null;
  if (targetType === 'competition' && (!competitionId || !database.prepare('SELECT 1 FROM research_competitions WHERE id=?').get(competitionId))) throw new ResearchSpaceError('VALIDATION_ERROR', 'competition target 必须指向现存竞赛');
  if (targetType === 'project' && (!projectId || !database.prepare('SELECT 1 FROM research_projects WHERE id=?').get(projectId))) throw new ResearchSpaceError('VALIDATION_ERROR', 'project target 必须指向现存项目');
  const roles = input.neededRoles === undefined && current ? null : Array.isArray(input.neededRoles) ? input.neededRoles.map((item, i) => {
    if (!item || typeof item !== 'object') throw new ResearchSpaceError('VALIDATION_ERROR', `neededRoles[${i}] 必须是对象`);
    const value = item as Record<string, unknown>; return { key: text(value.key, `neededRoles[${i}].key`, { required: true, max: 100 }), label: text(value.label, `neededRoles[${i}].label`, { required: true, max: 200 }), sortOrder: i };
  }) : (() => { throw new ResearchSpaceError('VALIDATION_ERROR', 'neededRoles 必须是数组'); })();
  if (roles && new Set(roles.map((role) => role.key)).size !== roles.length) throw new ResearchSpaceError('VALIDATION_ERROR', 'neededRoles.key 不能重复');
  return { targetType, targetId, competitionId, projectId, roles };
}
export function createTeamPost(input: Record<string, unknown>, userId: string, database: Database.Database = researchDb): TeamPostDto {
  const target = teamPostInput(input, database); const id = newId('team-post'); const now = nowIso(); const expires = isoDateTime(input.expiresAt, 'expiresAt');
  const status = enumValue(input.status, 'status', TEAM_POST_STATUSES, 'open'); if (status === 'closed' || status === 'withdrawn') throw new ResearchSpaceError('INVALID_TRANSITION', '新组队招募只能是 draft 或 open');
  const tx = database.transaction(() => {
    const legacyType = target.targetType === 'CATALOG_COMPETITION' || target.targetType === 'ACTIVITY_POST' ? 'other' : target.targetType;
    const associationType = legacyType === 'other' && target.targetId ? target.targetType : null;
    database.prepare(`INSERT INTO research_team_posts (id,created_by,target_type,association_type,target_id,competition_id,project_id,title,summary,initiator_grade,contact,status,expires_at,version,created_at,updated_at,updated_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`).run(id,userId,legacyType,associationType,target.targetId,target.competitionId,target.projectId,text(input.title,'title',{required:true,max:200}),text(input.summary,'summary'),text(input.initiatorGrade,'initiatorGrade',{max:100}),text(input.contact,'contact'),status,expires,now,now,userId);
    const insert = database.prepare('INSERT INTO research_team_post_roles (team_post_id,role_key,label,sort_order) VALUES (?,?,?,?)'); target.roles?.forEach((role) => insert.run(id,role.key,role.label,role.sortOrder));
  }); tx(); return getTeamPost(id,userId,database);
}
export function updateTeamPost(id: string, input: Record<string, unknown>, userId: string, database: Database.Database = researchDb): TeamPostDto {
  const current = getTeamPostRow(database,id); if (current.created_by !== userId && !isAdmin(userId,database)) throw new ResearchSpaceError('FORBIDDEN','仅作者或科研管理员可修改'); assertVersion(current.version,expectedVersion(input.expectedVersion));
  const status = input.status === undefined ? current.status : enumValue(input.status,'status',TEAM_POST_STATUSES);
  const transitions: Record<TeamPostRow['status'], string[]> = { draft:['open','withdrawn'],open:['closed','withdrawn'],closed:[],withdrawn:[] };
  if (status !== current.status && !transitions[current.status].includes(status)) throw new ResearchSpaceError('INVALID_TRANSITION',`组队招募不能从 ${current.status} 变为 ${status}`);
  const target = teamPostInput(input,database,current); const now=nowIso(); const expires=input.expiresAt===undefined?current.expires_at:isoDateTime(input.expiresAt,'expiresAt');
  const tx=database.transaction(()=>{
    const legacyType = target.targetType === 'CATALOG_COMPETITION' || target.targetType === 'ACTIVITY_POST' ? 'other' : target.targetType;
    const associationType = legacyType === 'other' && target.targetId ? target.targetType : null;
    database.prepare(`UPDATE research_team_posts SET target_type=?,association_type=?,target_id=?,competition_id=?,project_id=?,title=?,summary=?,initiator_grade=?,contact=?,status=?,expires_at=?,version=version+1,updated_at=?,updated_by=? WHERE id=?`).run(legacyType,associationType,target.targetId,target.competitionId,target.projectId,input.title===undefined?current.title:text(input.title,'title',{required:true,max:200}),input.summary===undefined?current.summary:text(input.summary,'summary'),input.initiatorGrade===undefined?current.initiator_grade:text(input.initiatorGrade,'initiatorGrade',{max:100}),input.contact===undefined?current.contact:text(input.contact,'contact'),status,expires,now,userId,id);
    if(target.roles){database.prepare('DELETE FROM research_team_post_roles WHERE team_post_id=?').run(id);const ins=database.prepare('INSERT INTO research_team_post_roles (team_post_id,role_key,label,sort_order) VALUES (?,?,?,?)');target.roles.forEach(role=>ins.run(id,role.key,role.label,role.sortOrder));}
  }); tx(); return getTeamPost(id,userId,database);
}
