import type Database from 'better-sqlite3';
import { nanoid } from 'nanoid';
import { db } from '../../db/init.js';
import { broadcastPageMetaChange } from '../../websocket-server-new.js';
import {
  canEditPage,
  canViewPage,
  getSpaceRow,
  mapPage,
  mapSpace,
} from '../permission.js';
import { isResearchAdmin } from './access.js';
import { ResearchSpaceError, validationError } from './errors.js';
import { buildPageResult, type Pagination } from './pagination.js';
import { hasResearchRole } from './projects-competitions-common.js';
import { PROFESSOR_STATUSES, isEnumValue, type ProfessorStatus } from './status.js';
import type {
  DirectionRefDto,
  PageResult,
  ProfessorDocumentTargetDto,
  ProfessorDto,
  ProfessorOpportunityDto,
} from './types.js';
import {
  getProfessorDocument as resolveProfessorDocument,
  reconcileProfessorDocumentEditors,
  assertProfessorDocumentReconciliationAllowed,
} from './universal-document-adapter.js';

function canManageProfessors(userId: string, database: Database.Database): boolean {
  return isResearchAdmin(userId, database) || hasResearchRole(userId, 'professor_manager', database);
}

type SqlValue = string | number | null;

interface ProfessorRow {
  id: string;
  user_id: string | null;
  name: string;
  title: string;
  organization: string;
  avatar_url: string | null;
  profile_summary: string;
  homepage_url: string | null;
  contact_summary: string;
  status: ProfessorStatus;
  sort_order: number;
  source_system: string;
  external_key: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface ProfessorListQuery extends Pagination {
  q?: string;
  directionId?: string;
  hasActiveOpportunity?: boolean;
  /** Manager-only inventory view. The public library is active-only for every viewer. */
  includeInactive?: boolean;
  sort?: 'default' | 'name' | 'recentOpportunity';
}

export interface ProfessorCreateInput {
  name: string;
  userId?: string | null;
  title?: string;
  organization?: string;
  avatarUrl?: string | null;
  profileSummary?: string;
  homepageUrl?: string | null;
  contactSummary?: string;
  status?: ProfessorStatus;
  sortOrder?: number;
  sourceSystem?: string;
  externalKey?: string | null;
}

export interface ProfessorUpdateInput extends Partial<ProfessorCreateInput> {
  expectedVersion?: number;
}

export interface ProfessorDirectionInput {
  directionId: string;
  isPrimary?: boolean;
  sortOrder?: number;
}

export interface ProfessorBindingUserDto {
  id: string;
  name: string;
  email: string | null;
  boundProfessor: { id: string; name: string } | null;
}

const FIELD_LIMITS = {
  name: 100,
  title: 100,
  organization: 200,
  profileSummary: 2_000,
  contactSummary: 1_000,
  sourceSystem: 100,
  externalKey: 200,
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requiredText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw validationError(`${field} 必须是字符串`, { field });
  const text = value.trim();
  if (!text) throw validationError(`${field} 不能为空`, { field });
  if (text.length > max) throw validationError(`${field} 不能超过 ${max} 个字符`, { field, max });
  return text;
}

function optionalText(value: unknown, field: string, max: number, fallback = ''): string {
  if (value === undefined) return fallback;
  if (typeof value !== 'string') throw validationError(`${field} 必须是字符串`, { field });
  const text = value.trim();
  if (text.length > max) throw validationError(`${field} 不能超过 ${max} 个字符`, { field, max });
  return text;
}

function nullableText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw validationError(`${field} 必须是字符串或 null`, { field });
  const text = value.trim();
  if (!text) return null;
  if (text.length > max) throw validationError(`${field} 不能超过 ${max} 个字符`, { field, max });
  return text;
}

function nullableHttpUrl(value: unknown, field: string): string | null {
  const text = nullableText(value, field, 2_000);
  if (text === null) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw validationError(`${field} 必须是有效的 http/https URL`, { field });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw validationError(`${field} 只允许 http/https URL`, { field });
  }
  return text;
}

function integer(value: unknown, field: string, fallback = 0): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value)) throw validationError(`${field} 必须是整数`, { field });
  return value as number;
}

function expectedVersion(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw validationError('expectedVersion 必须是正整数', { field: 'expectedVersion' });
  }
  return value as number;
}

function optionalUserId(value: unknown): string | null {
  return nullableText(value, 'userId', 200);
}

function assertUserExists(userId: string | null, database: Database.Database): void {
  if (userId && !database.prepare('SELECT 1 FROM users WHERE id = ?').get(userId)) {
    throw validationError('userId 对应的用户不存在', { field: 'userId' });
  }
}

function sqliteCode(error: unknown): string {
  return isRecord(error) && typeof error.code === 'string' ? error.code : '';
}

function mapProfessorConstraint(error: unknown): never {
  const message = error instanceof Error ? error.message : '';
  if (sqliteCode(error).startsWith('SQLITE_CONSTRAINT') && message.includes('research_professors.user_id')) {
    throw new ResearchSpaceError('PROFESSOR_USER_CONFLICT', '该用户已绑定其他导师');
  }
  if (sqliteCode(error).startsWith('SQLITE_CONSTRAINT')) {
    throw validationError('导师数据违反唯一性或关联约束');
  }
  throw error;
}

function getProfessorRow(professorId: string, database: Database.Database = db): ProfessorRow | undefined {
  return database.prepare('SELECT * FROM research_professors WHERE id = ?').get(professorId) as
    | ProfessorRow
    | undefined;
}

function requireProfessorRow(professorId: string, database: Database.Database = db): ProfessorRow {
  const row = getProfessorRow(professorId, database);
  if (!row) throw new ResearchSpaceError('NOT_FOUND', '导师不存在');
  return row;
}

function getDirections(
  professorId: string,
  includeDisabled: boolean,
  database: Database.Database = db,
): DirectionRefDto[] {
  return database
    .prepare(
      `SELECT d.id, d.name, pd.is_primary
       FROM research_professor_directions pd
       JOIN research_directions d ON d.id = pd.direction_id
       WHERE pd.professor_id = ? ${includeDisabled ? '' : 'AND d.is_enabled = 1'}
       ORDER BY pd.is_primary DESC, pd.sort_order, d.sort_order, d.name, d.id`,
    )
    .all(professorId)
    .map((row) => {
      const value = row as { id: string; name: string; is_primary: number };
      return { id: value.id, name: value.name, isPrimary: Boolean(value.is_primary) };
    });
}

function getOpportunity(
  professorId: string,
  database: Database.Database = db,
): ProfessorOpportunityDto | null {
  const recruitment = database
    .prepare(
      `SELECT id, title, summary, deadline_at
       FROM research_recruitments
       WHERE professor_id = ? AND status = 'published'
       ORDER BY updated_at DESC, id DESC LIMIT 1`,
    )
    .get(professorId) as
    | { id: string; title: string; summary: string; deadline_at: string | null }
    | undefined;
  if (recruitment) {
    return {
      id: recruitment.id,
      kind: 'recruitment',
      title: recruitment.title,
      summary: recruitment.summary,
      status: 'published',
      deadlineAt: recruitment.deadline_at,
      href: `/research/recruitments/${encodeURIComponent(recruitment.id)}`,
    };
  }

  const project = database
    .prepare(
      `SELECT p.id, p.title, p.summary
       FROM research_project_professors pp
       JOIN research_projects p ON p.id = pp.project_id
       WHERE pp.professor_id = ? AND p.status = 'active'
       ORDER BY p.updated_at DESC, p.id DESC LIMIT 1`,
    )
    .get(professorId) as { id: string; title: string; summary: string } | undefined;
  return project
    ? {
        id: project.id,
        kind: 'project',
        title: project.title,
        summary: project.summary,
        status: 'active',
        deadlineAt: null,
        href: `/research/projects/${encodeURIComponent(project.id)}`,
      }
    : null;
}

export function getProfessorDocumentTarget(
  professorId: string,
  viewerUserId: string,
  database: Database.Database = db,
): ProfessorDocumentTargetDto {
  // C07 is the authority for Page visibility, soft-delete state and the
  // stricter bound-professor edit gate. Keep this C04 seam for callers.
  if (database === db) return resolveProfessorDocument(professorId, viewerUserId);
  requireProfessorRow(professorId, database);
  const binding = database
    .prepare(
      `SELECT document_id, status
       FROM research_professor_document_bindings WHERE professor_id = ?`,
    )
    .get(professorId) as
    | { document_id: string; status: 'active' | 'soft_deleted' | 'unavailable' }
    | undefined;
  if (!binding) {
    return { state: 'missing', clickable: false, pageId: null, spaceId: null, href: null, canEdit: false };
  }
  if (binding.status !== 'active') {
    return {
      state: binding.status,
      clickable: false,
      pageId: binding.document_id,
      spaceId: null,
      href: null,
      canEdit: false,
    };
  }

  const pageRow = database.prepare('SELECT * FROM pages WHERE id = ?').get(binding.document_id) as
    | Parameters<typeof mapPage>[0]
    | undefined;
  if (!pageRow) {
    return {
      state: 'unavailable',
      clickable: false,
      pageId: binding.document_id,
      spaceId: null,
      href: null,
      canEdit: false,
    };
  }
  if (pageRow.deleted_at) {
    return {
      state: 'soft_deleted',
      clickable: false,
      pageId: pageRow.id,
      spaceId: pageRow.space_id,
      href: null,
      canEdit: false,
    };
  }
  const spaceRow = getSpaceRow(pageRow.space_id);
  if (!spaceRow) {
    return {
      state: 'unavailable',
      clickable: false,
      pageId: pageRow.id,
      spaceId: null,
      href: null,
      canEdit: false,
    };
  }
  const page = mapPage(pageRow);
  const space = mapSpace(spaceRow);
  const grantRows = database
    .prepare('SELECT page_id FROM access_grants WHERE user_id = ?')
    .all(viewerUserId) as { page_id: string }[];
  const canView = canViewPage(page, space, viewerUserId, grantRows.map((row) => row.page_id));
  if (!canView) {
    return { state: 'forbidden', clickable: false, pageId: null, spaceId: null, href: null, canEdit: false };
  }
  return {
    state: 'ready',
    clickable: true,
    pageId: page.id,
    spaceId: page.spaceId,
    href: `/space/${encodeURIComponent(page.spaceId)}/page/${encodeURIComponent(page.id)}`,
    canEdit: canEditPage(page, space, viewerUserId),
  };
}

function mapProfessor(
  row: ProfessorRow,
  viewerUserId: string,
  canManage: boolean,
  database: Database.Database = db,
): ProfessorDto {
  const opportunity = getOpportunity(row.id, database);
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    organization: row.organization,
    avatarUrl: row.avatar_url,
    profileSummary: row.profile_summary,
    directions: getDirections(row.id, canManage, database),
    hasActiveOpportunity: opportunity !== null,
    opportunity,
    contactSummary: row.contact_summary,
    homepageUrl: row.homepage_url,
    document: getProfessorDocumentTarget(row.id, viewerUserId, database),
    userId: canManage ? row.user_id : null,
    status: row.status,
    sortOrder: row.sort_order,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getProfessor(
  professorId: string,
  viewerUserId: string,
  database: Database.Database = db,
): ProfessorDto {
  const row = requireProfessorRow(professorId, database);
  const canManage = canManageProfessors(viewerUserId, database);
  if (row.status !== 'active' && !canManage) throw new ResearchSpaceError('NOT_FOUND', '导师不存在');
  return mapProfessor(row, viewerUserId, canManage, database);
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export function listProfessors(
  query: ProfessorListQuery,
  viewerUserId: string,
  database: Database.Database = db,
): PageResult<ProfessorDto> {
  const canManage = canManageProfessors(viewerUserId, database);
  const conditions: string[] = [];
  const params: SqlValue[] = [];
  // Management permission must not change the normal library's content.  The
  // administrative inventory opts in explicitly to see soft-withdrawn rows.
  if (!canManage || !query.includeInactive) conditions.push("p.status = 'active'");

  const q = query.q?.trim();
  if (q) {
    if (q.length > 100) throw validationError('q 不能超过 100 个字符', { field: 'q', max: 100 });
    const like = `%${escapeLike(q)}%`;
    conditions.push(`(
      p.name LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR p.title LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR p.organization LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR p.profile_summary LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR EXISTS (
        SELECT 1 FROM research_professor_directions qpd
        JOIN research_directions qd ON qd.id = qpd.direction_id
        WHERE qpd.professor_id = p.id
          AND (qd.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR qd.keywords_json LIKE ? ESCAPE '\\' COLLATE NOCASE)
      )
      OR EXISTS (
        SELECT 1 FROM research_recruitments qr
        WHERE qr.professor_id = p.id AND qr.status = 'published'
          AND (qr.title LIKE ? ESCAPE '\\' COLLATE NOCASE OR qr.summary LIKE ? ESCAPE '\\' COLLATE NOCASE)
      )
      OR EXISTS (
        SELECT 1 FROM research_project_professors qpp
        JOIN research_projects qp ON qp.id = qpp.project_id
        WHERE qpp.professor_id = p.id AND qp.status = 'active'
          AND (qp.title LIKE ? ESCAPE '\\' COLLATE NOCASE OR qp.summary LIKE ? ESCAPE '\\' COLLATE NOCASE)
      )
    )`);
    params.push(like, like, like, like, like, like, like, like, like, like);
  }
  if (query.directionId) {
    conditions.push(
      'EXISTS (SELECT 1 FROM research_professor_directions fpd WHERE fpd.professor_id = p.id AND fpd.direction_id = ?)',
    );
    params.push(query.directionId);
  }
  if (query.hasActiveOpportunity) {
    conditions.push(`(
      EXISTS (SELECT 1 FROM research_recruitments fr WHERE fr.professor_id = p.id AND fr.status = 'published')
      OR EXISTS (
        SELECT 1 FROM research_project_professors fpp
        JOIN research_projects fp ON fp.id = fpp.project_id
        WHERE fpp.professor_id = p.id AND fp.status = 'active'
      )
    )`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const orderBy =
    query.sort === 'name'
      ? 'p.name COLLATE NOCASE, p.id'
      : query.sort === 'recentOpportunity'
        ? `MAX(
             COALESCE((SELECT MAX(updated_at) FROM research_recruitments r WHERE r.professor_id = p.id AND r.status = 'published'), ''),
             COALESCE((SELECT MAX(pr.updated_at) FROM research_project_professors pp JOIN research_projects pr ON pr.id = pp.project_id WHERE pp.professor_id = p.id AND pr.status = 'active'), '')
           ) DESC, p.sort_order, p.name COLLATE NOCASE, p.id`
        : 'p.sort_order, p.name COLLATE NOCASE, p.id';
  const total = (
    database.prepare(`SELECT COUNT(*) AS total FROM research_professors p ${where}`).get(...params) as {
      total: number;
    }
  ).total;
  const rows = database
    .prepare(
      `SELECT p.* FROM research_professors p ${where}
       ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    )
    .all(...params, query.limit, query.offset) as ProfessorRow[];
  return buildPageResult(
    rows.map((row) => mapProfessor(row, viewerUserId, canManage, database)),
    total,
    query,
  );
}

export function searchProfessorBindingUsers(
  query: unknown,
  database: Database.Database = db,
): ProfessorBindingUserDto[] {
  if (typeof query !== 'string') throw validationError('q 必须是字符串', { field: 'q' });
  const q = query.trim();
  if (q.length > 100) throw validationError('q 不能超过 100 个字符', { field: 'q', max: 100 });
  const like = `%${escapeLike(q)}%`;
  return database.prepare(`
    SELECT u.id, u.name, u.email, p.id AS professor_id, p.name AS professor_name
      FROM users u
      LEFT JOIN research_professors p ON p.user_id = u.id
     WHERE (? = '' OR u.name LIKE ? ESCAPE '\\' COLLATE NOCASE
       OR u.email LIKE ? ESCAPE '\\' COLLATE NOCASE
       OR u.id LIKE ? ESCAPE '\\' COLLATE NOCASE)
     ORDER BY u.name COLLATE NOCASE, u.id
     LIMIT 50
  `).all(q, like, like, like).map((value) => {
    const row = value as {
      id: string;
      name: string;
      email: string | null;
      professor_id: string | null;
      professor_name: string | null;
    };
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      boundProfessor: row.professor_id && row.professor_name
        ? { id: row.professor_id, name: row.professor_name }
        : null,
    };
  });
}

function parseCreateInput(input: unknown): Required<Omit<ProfessorCreateInput, 'userId' | 'externalKey'>> & {
  userId: string | null;
  externalKey: string | null;
} {
  if (!isRecord(input)) throw validationError('请求体必须是对象');
  const status = input.status ?? 'active';
  if (!isEnumValue(PROFESSOR_STATUSES, status)) {
    throw validationError('status 不是有效导师状态', { field: 'status' });
  }
  return {
    name: requiredText(input.name, 'name', FIELD_LIMITS.name),
    userId: optionalUserId(input.userId),
    title: optionalText(input.title, 'title', FIELD_LIMITS.title),
    organization: optionalText(input.organization, 'organization', FIELD_LIMITS.organization),
    avatarUrl: nullableHttpUrl(input.avatarUrl, 'avatarUrl'),
    profileSummary: optionalText(input.profileSummary, 'profileSummary', FIELD_LIMITS.profileSummary),
    homepageUrl: nullableHttpUrl(input.homepageUrl, 'homepageUrl'),
    contactSummary: optionalText(input.contactSummary, 'contactSummary', FIELD_LIMITS.contactSummary),
    status,
    sortOrder: integer(input.sortOrder, 'sortOrder'),
    sourceSystem: optionalText(input.sourceSystem, 'sourceSystem', FIELD_LIMITS.sourceSystem, 'manual') || 'manual',
    externalKey: nullableText(input.externalKey, 'externalKey', FIELD_LIMITS.externalKey),
  };
}

export function createProfessor(
  input: unknown,
  actorUserId: string,
  database: Database.Database = db,
): ProfessorDto {
  const value = parseCreateInput(input);
  assertUserExists(value.userId, database);
  const id = `prof-${nanoid(8)}`;
  const now = new Date().toISOString();
  try {
    database
      .prepare(
        `INSERT INTO research_professors (
          id, user_id, name, title, organization, avatar_url, profile_summary,
          homepage_url, contact_summary, status, sort_order, source_system, external_key,
          version, created_at, updated_at, created_by, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .run(
        id,
        value.userId,
        value.name,
        value.title,
        value.organization,
        value.avatarUrl,
        value.profileSummary,
        value.homepageUrl,
        value.contactSummary,
        value.status,
        value.sortOrder,
        value.sourceSystem,
        value.externalKey,
        now,
        now,
        actorUserId,
        actorUserId,
      );
  } catch (error) {
    mapProfessorConstraint(error);
  }
  return getProfessor(id, actorUserId, database);
}

export function updateProfessor(
  professorId: string,
  input: unknown,
  actorUserId: string,
  database: Database.Database = db,
): ProfessorDto {
  if (!isRecord(input)) throw validationError('请求体必须是对象');
  if (!canManageProfessors(actorUserId, database)) throw new ResearchSpaceError('FORBIDDEN', '需要导师资料管理权限');
  const current = requireProfessorRow(professorId, database);
  const expected = expectedVersion(input.expectedVersion);
  if (expected !== undefined && expected !== current.version) {
    throw new ResearchSpaceError('VERSION_CONFLICT', '导师记录已被其他请求更新', {
      details: { expectedVersion: expected, currentVersion: current.version },
    });
  }
  const sets: string[] = [];
  const values: SqlValue[] = [];
  const set = (column: string, value: SqlValue) => {
    sets.push(`${column} = ?`);
    values.push(value);
  };
  if ('name' in input) set('name', requiredText(input.name, 'name', FIELD_LIMITS.name));
  if ('title' in input) set('title', optionalText(input.title, 'title', FIELD_LIMITS.title));
  if ('organization' in input) set('organization', optionalText(input.organization, 'organization', FIELD_LIMITS.organization));
  if ('avatarUrl' in input) set('avatar_url', nullableHttpUrl(input.avatarUrl, 'avatarUrl'));
  if ('profileSummary' in input) set('profile_summary', optionalText(input.profileSummary, 'profileSummary', FIELD_LIMITS.profileSummary));
  if ('homepageUrl' in input) set('homepage_url', nullableHttpUrl(input.homepageUrl, 'homepageUrl'));
  if ('contactSummary' in input) set('contact_summary', optionalText(input.contactSummary, 'contactSummary', FIELD_LIMITS.contactSummary));
  if ('status' in input) {
    if (!isEnumValue(PROFESSOR_STATUSES, input.status)) {
      throw validationError('status 不是有效导师状态', { field: 'status' });
    }
    set('status', input.status);
  }
  if ('sortOrder' in input) set('sort_order', integer(input.sortOrder, 'sortOrder'));
  if ('sourceSystem' in input) {
    set('source_system', optionalText(input.sourceSystem, 'sourceSystem', FIELD_LIMITS.sourceSystem) || 'manual');
  }
  if ('externalKey' in input) set('external_key', nullableText(input.externalKey, 'externalKey', FIELD_LIMITS.externalKey));
  if ('userId' in input) {
    const userId = optionalUserId(input.userId);
    assertUserExists(userId, database);
    set('user_id', userId);
  }
  if (!sets.length) return getProfessor(professorId, actorUserId, database);

  const now = new Date().toISOString();
  const bindingChanged = 'userId' in input && optionalUserId(input.userId) !== current.user_id;
  let reconciledPageId: string | null = null;
  const transaction = database.transaction(() => {
    if (database === db && bindingChanged) assertProfessorDocumentReconciliationAllowed(professorId, actorUserId);
    try {
      const result = database
        .prepare(
          `UPDATE research_professors
           SET ${sets.join(', ')}, version = version + 1, updated_at = ?, updated_by = ?
           WHERE id = ? AND version = ?`,
        )
        .run(...values, now, actorUserId, professorId, current.version);
      if (result.changes !== 1) {
        throw new ResearchSpaceError('VERSION_CONFLICT', '导师记录已被其他请求更新');
      }
    } catch (error) {
      if (error instanceof ResearchSpaceError) throw error;
      mapProfessorConstraint(error);
    }
    const updated = requireProfessorRow(professorId, database);
    if (database === db && bindingChanged) {
      reconciledPageId = reconcileProfessorDocumentEditors(professorId, actorUserId, { broadcast: false });
    }
    if (updated.name !== current.name) {
      database
        .prepare(
          `INSERT INTO research_domain_events (
            id, event_type, aggregate_type, aggregate_id, aggregate_version,
            professor_id, operation, payload_json, status, attempt_count,
            available_at, created_at
          ) VALUES (?, 'professor.renamed', 'professor', ?, ?, ?, 'rename', ?, 'pending', 0, ?, ?)`,
        )
        .run(
          `rsevt-${nanoid(10)}`,
          professorId,
          updated.version,
          professorId,
          JSON.stringify({ oldName: current.name, newName: updated.name }),
          now,
          now,
        );
    }
  });
  transaction();
  if (reconciledPageId) broadcastPageMetaChange(reconciledPageId);
  return getProfessor(professorId, actorUserId, database);
}

export function setProfessorUserBinding(
  professorId: string,
  input: unknown,
  actorUserId: string,
  database: Database.Database = db,
): ProfessorDto {
  if (!isRecord(input) || !('userId' in input)) {
    throw validationError('userId 字段必填，可设为 null', { field: 'userId' });
  }
  if (!canManageProfessors(actorUserId, database)) throw new ResearchSpaceError('FORBIDDEN', '需要导师资料管理权限');
  const current = requireProfessorRow(professorId, database);
  const expected = expectedVersion(input.expectedVersion);
  if (expected !== undefined && expected !== current.version) {
    throw new ResearchSpaceError('VERSION_CONFLICT', '导师记录已被其他请求更新', {
      details: { expectedVersion: expected, currentVersion: current.version },
    });
  }
  const userId = optionalUserId(input.userId);
  assertUserExists(userId, database);
  if (userId === current.user_id) return getProfessor(professorId, actorUserId, database);
  let reconciledPageId: string | null = null;
  database.transaction(() => {
    if (database === db) assertProfessorDocumentReconciliationAllowed(professorId, actorUserId);
    try {
      const result = database
        .prepare(
          `UPDATE research_professors
           SET user_id = ?, version = version + 1, updated_at = ?, updated_by = ?
           WHERE id = ? AND version = ?`,
        )
        .run(userId, new Date().toISOString(), actorUserId, professorId, current.version);
      if (result.changes !== 1) throw new ResearchSpaceError('VERSION_CONFLICT', '导师记录已被其他请求更新');
    } catch (error) {
      if (error instanceof ResearchSpaceError) throw error;
      mapProfessorConstraint(error);
    }
    if (database === db) reconciledPageId = reconcileProfessorDocumentEditors(professorId, actorUserId, { broadcast: false });
  })();
  if (reconciledPageId) broadcastPageMetaChange(reconciledPageId);
  return getProfessor(professorId, actorUserId, database);
}

export function replaceProfessorDirections(
  professorId: string,
  input: unknown,
  actorUserId: string,
  database: Database.Database = db,
): ProfessorDto {
  if (!isRecord(input) || !Array.isArray(input.directions)) {
    throw validationError('directions 必须是数组', { field: 'directions' });
  }
  if (input.directions.length > 100) {
    throw validationError('directions 最多 100 项', { field: 'directions', max: 100 });
  }
  const current = requireProfessorRow(professorId, database);
  const expected = expectedVersion(input.expectedVersion);
  if (expected !== undefined && expected !== current.version) {
    throw new ResearchSpaceError('VERSION_CONFLICT', '导师记录已被其他请求更新', {
      details: { expectedVersion: expected, currentVersion: current.version },
    });
  }
  const seen = new Set<string>();
  let primaryCount = 0;
  const directions = input.directions.map((item, index) => {
    if (!isRecord(item)) throw validationError(`directions[${index}] 必须是对象`, { field: 'directions' });
    const directionId = requiredText(item.directionId, `directions[${index}].directionId`, 200);
    if (seen.has(directionId)) throw validationError('directions 不能包含重复 directionId', { directionId });
    seen.add(directionId);
    const isPrimary = item.isPrimary === undefined ? false : item.isPrimary;
    if (typeof isPrimary !== 'boolean') {
      throw validationError(`directions[${index}].isPrimary 必须是布尔值`);
    }
    if (isPrimary) primaryCount += 1;
    return {
      directionId,
      isPrimary,
      sortOrder: integer(item.sortOrder, `directions[${index}].sortOrder`, index),
    };
  });
  if (primaryCount > 1) throw validationError('一位导师最多一个主要研究方向', { field: 'directions' });

  const transaction = database.transaction(() => {
    if (directions.length) {
      const placeholders = directions.map(() => '?').join(',');
      const found = database
        .prepare(`SELECT id FROM research_directions WHERE id IN (${placeholders})`)
        .all(...directions.map((item) => item.directionId)) as { id: string }[];
      if (found.length !== directions.length) {
        const foundIds = new Set(found.map((row) => row.id));
        throw new ResearchSpaceError('NOT_FOUND', '研究方向不存在', {
          details: { directionIds: directions.filter((item) => !foundIds.has(item.directionId)).map((item) => item.directionId) },
        });
      }
    }
    database.prepare('DELETE FROM research_professor_directions WHERE professor_id = ?').run(professorId);
    const now = new Date().toISOString();
    const insert = database.prepare(
      `INSERT INTO research_professor_directions
       (professor_id, direction_id, is_primary, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const direction of directions) {
      insert.run(professorId, direction.directionId, direction.isPrimary ? 1 : 0, direction.sortOrder, now);
    }
    const result = database
      .prepare(
        `UPDATE research_professors
         SET version = version + 1, updated_at = ?, updated_by = ?
         WHERE id = ? AND version = ?`,
      )
      .run(now, actorUserId, professorId, current.version);
    if (result.changes !== 1) throw new ResearchSpaceError('VERSION_CONFLICT', '导师记录已被其他请求更新');
  });
  transaction();
  return getProfessor(professorId, actorUserId, database);
}
