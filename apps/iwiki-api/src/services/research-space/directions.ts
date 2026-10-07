import type Database from 'better-sqlite3';
import { nanoid } from 'nanoid';
import { db } from '../../db/init.js';
import { ResearchSpaceError, validationError } from './errors.js';
import { buildPageResult, type Pagination } from './pagination.js';
import { getProfessor } from './professors.js';
import { resolveKnowledgeRefTarget } from './knowledge-refs.js';
import { firstRealDirectionText, getDirectionSupplement } from './direction-content.js';
import type { PageResult, ProfessorRefDto, ResearchDirectionDto } from './types.js';

type SqlValue = string | number | null;

interface DirectionRow {
  id: string;
  name: string;
  plain_description: string;
  undergraduate_work: string;
  prerequisites: string;
  keywords_json: string;
  is_featured: number;
  is_enabled: number;
  sort_order: number;
  version: number;
  external_key: string | null;
}

export interface DirectionListQuery extends Pagination {
  q?: string;
  featured?: boolean;
  enabled?: boolean;
}

const FIELD_LIMITS = { name: 120, description: 4_000, work: 4_000, prerequisites: 4_000, keyword: 80 } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, field: string, max: number, fallback = ''): string {
  if (value === undefined) return fallback;
  if (typeof value !== 'string') throw validationError(`${field} 必须是字符串`, { field });
  const result = value.trim();
  if (result.length > max) throw validationError(`${field} 不能超过 ${max} 个字符`, { field, max });
  return result;
}

function requiredText(value: unknown, field: string, max: number): string {
  const result = text(value, field, max);
  if (!result) throw validationError(`${field} 不能为空`, { field });
  return result;
}

function bool(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw validationError(`${field} 必须是布尔值`, { field });
  return value;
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

function keywords(value: unknown, fallback: string[] = []): string[] {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.length > 30) {
    throw validationError('keywords 必须是最多 30 项的字符串数组', { field: 'keywords', max: 30 });
  }
  const cleaned = value.map((item, index) => requiredText(item, `keywords[${index}]`, FIELD_LIMITS.keyword));
  if (new Set(cleaned.map((item) => item.toLocaleLowerCase())).size !== cleaned.length) {
    throw validationError('keywords 不能重复', { field: 'keywords' });
  }
  return cleaned;
}

function constraintError(error: unknown): never {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('research_directions.name')) {
    throw new ResearchSpaceError('VALIDATION_ERROR', '研究方向名称已存在');
  }
  if (message.includes('research_directions_source_external')) {
    throw new ResearchSpaceError('VALIDATION_ERROR', '来源系统与外部标识已存在');
  }
  throw error;
}

function requireDirection(id: string, database: Database.Database): DirectionRow {
  const row = database.prepare('SELECT * FROM research_directions WHERE id = ?').get(id) as DirectionRow | undefined;
  if (!row) throw new ResearchSpaceError('NOT_FOUND', '研究方向不存在');
  return row;
}

function mapDirection(row: DirectionRow, database: Database.Database, viewerUserId?: string): ResearchDirectionDto {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.keywords_json);
  } catch {
    parsed = [];
  }
  const keywords = Array.isArray(parsed) && parsed.every((item) => typeof item === 'string') ? parsed : [];
  const professorCount = (
    database
      .prepare(`SELECT COUNT(*) AS count FROM research_professor_directions pd
        JOIN research_professors p ON p.id = pd.professor_id
        WHERE pd.direction_id = ? AND p.status = 'active'`)
      .get(row.id) as { count: number }
  ).count;
  const professorPreview = database
    .prepare(`SELECT p.id, p.name, p.title, p.avatar_url
      FROM research_professor_directions pd
      JOIN research_professors p ON p.id = pd.professor_id
      WHERE pd.direction_id = ? AND p.status = 'active'
      ORDER BY pd.is_primary DESC, pd.sort_order, p.sort_order, p.name COLLATE NOCASE, p.id LIMIT 5`)
    .all(row.id) as Array<{ id: string; name: string; title: string; avatar_url: string | null }>;
  const refs: ProfessorRefDto[] = professorPreview.map((p) => ({
    id: p.id,
    name: p.name,
    title: p.title,
    avatarUrl: p.avatar_url,
  }));
  const supplement = getDirectionSupplement(row.external_key);
  const description = firstRealDirectionText(row.plain_description, supplement?.definition, supplement?.intro);
  const knowledgeRef = viewerUserId
    ? resolveKnowledgeRefTarget('research_direction', row.id, viewerUserId, database, row.name)
    : null;
  return {
    id: row.id,
    name: row.name,
    definition: description,
    summary: description,
    href: knowledgeRef?.target?.href ?? null,
    plainDescription: description,
    undergraduateWork: row.undergraduate_work,
    prerequisites: row.prerequisites,
    keywords,
    isFeatured: Boolean(row.is_featured),
    isEnabled: Boolean(row.is_enabled),
    sortOrder: row.sort_order,
    professorCount,
    professorPreview: refs,
    knowledgeRef,
    version: row.version,
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export function listDirections(
  query: DirectionListQuery,
  canManage: boolean,
  database: Database.Database = db,
  viewerUserId?: string,
): PageResult<ResearchDirectionDto> {
  if (query.enabled === false && !canManage) {
    throw new ResearchSpaceError('FORBIDDEN', '无权查看已停用的研究方向');
  }
  const conditions: string[] = [];
  const params: SqlValue[] = [];
  if (query.enabled !== undefined) {
    conditions.push('d.is_enabled = ?');
    params.push(query.enabled ? 1 : 0);
  } else if (!canManage) {
    conditions.push('d.is_enabled = 1');
  }
  if (query.featured !== undefined) {
    conditions.push('d.is_featured = ?');
    params.push(query.featured ? 1 : 0);
  }
  const q = query.q?.trim();
  if (q) {
    if (q.length > 100) throw validationError('q 不能超过 100 个字符', { field: 'q', max: 100 });
    const like = `%${escapeLike(q)}%`;
    conditions.push(`(d.name LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR d.plain_description LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR d.undergraduate_work LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR d.prerequisites LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR d.keywords_json LIKE ? ESCAPE '\\' COLLATE NOCASE)`);
    params.push(like, like, like, like, like);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const total = (database.prepare(`SELECT COUNT(*) AS total FROM research_directions d ${where}`).get(...params) as { total: number }).total;
  const rows = database
    .prepare(`SELECT d.* FROM research_directions d ${where}
      ORDER BY d.is_featured DESC, d.sort_order, d.name COLLATE NOCASE, d.id LIMIT ? OFFSET ?`)
    .all(...params, query.limit, query.offset) as DirectionRow[];
  return buildPageResult(rows.map((row) => mapDirection(row, database, viewerUserId)), total, query);
}

export function getDirection(
  id: string,
  canManage: boolean,
  database: Database.Database = db,
  viewerUserId?: string,
): ResearchDirectionDto {
  const row = requireDirection(id, database);
  if (!row.is_enabled && !canManage) throw new ResearchSpaceError('NOT_FOUND', '研究方向不存在');
  return mapDirection(row, database, viewerUserId);
}

export function listDirectionProfessors(
  id: string,
  pagination: Pagination,
  viewerUserId: string,
  canManage: boolean,
  database: Database.Database = db,
): PageResult<import('./types.js').ProfessorCardDto> {
  const direction = requireDirection(id, database);
  if (!direction.is_enabled && !canManage) throw new ResearchSpaceError('NOT_FOUND', '研究方向不存在');
  const conditions = ['pd.direction_id = ?'];
  const params: SqlValue[] = [id];
  if (!canManage) conditions.push("p.status = 'active'");
  const where = conditions.join(' AND ');
  const total = (database.prepare(`SELECT COUNT(*) AS total FROM research_professor_directions pd JOIN research_professors p ON p.id = pd.professor_id WHERE ${where}`).get(...params) as { total: number }).total;
  const rows = database
    .prepare(`SELECT p.id FROM research_professor_directions pd JOIN research_professors p ON p.id = pd.professor_id
      WHERE ${where} ORDER BY pd.is_primary DESC, pd.sort_order, p.sort_order, p.name COLLATE NOCASE, p.id LIMIT ? OFFSET ?`)
    .all(...params, pagination.limit, pagination.offset) as Array<{ id: string }>;
  const items = rows.map(({ id: professorId }) => {
    const dto = getProfessor(professorId, viewerUserId, database);
    const { userId: _userId, status: _status, sortOrder: _sortOrder, version: _version, createdAt: _createdAt, updatedAt: _updatedAt, ...card } = dto;
    return card;
  });
  return buildPageResult(items, total, pagination);
}

export function createDirection(input: unknown, actorUserId: string, database: Database.Database = db): ResearchDirectionDto {
  if (!isRecord(input)) throw validationError('请求体必须是对象');
  const name = requiredText(input.name, 'name', FIELD_LIMITS.name);
  const plainDescription = text(input.plainDescription, 'plainDescription', FIELD_LIMITS.description);
  const undergraduateWork = text(input.undergraduateWork, 'undergraduateWork', FIELD_LIMITS.work);
  const prerequisites = text(input.prerequisites, 'prerequisites', FIELD_LIMITS.prerequisites);
  const directionKeywords = keywords(input.keywords);
  const isFeatured = bool(input.isFeatured, 'isFeatured', false);
  const isEnabled = bool(input.isEnabled, 'isEnabled', true);
  const sortOrder = integer(input.sortOrder, 'sortOrder');
  const sourceSystem = text(input.sourceSystem, 'sourceSystem', 100, 'manual') || 'manual';
  const externalKey = input.externalKey === undefined || input.externalKey === null ? null : requiredText(input.externalKey, 'externalKey', 200);
  const now = new Date().toISOString();
  const id = `dir-${nanoid(8)}`;
  try {
    database.prepare(`INSERT INTO research_directions
      (id,name,plain_description,undergraduate_work,prerequisites,keywords_json,is_featured,is_enabled,sort_order,source_system,external_key,version,created_at,updated_at,created_by,updated_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)`)
      .run(id, name, plainDescription, undergraduateWork, prerequisites, JSON.stringify(directionKeywords), isFeatured ? 1 : 0, isEnabled ? 1 : 0, sortOrder, sourceSystem, externalKey, now, now, actorUserId, actorUserId);
  } catch (error) { constraintError(error); }
  return getDirection(id, true, database);
}

export function updateDirection(id: string, input: unknown, actorUserId: string, database: Database.Database = db): ResearchDirectionDto {
  if (!isRecord(input)) throw validationError('请求体必须是对象');
  const current = requireDirection(id, database);
  const expected = expectedVersion(input.expectedVersion);
  if (expected !== undefined && expected !== current.version) {
    throw new ResearchSpaceError('VERSION_CONFLICT', '研究方向已被其他请求更新', { details: { expectedVersion: expected, currentVersion: current.version } });
  }
  const sets: string[] = [];
  const values: SqlValue[] = [];
  const set = (column: string, value: SqlValue) => { sets.push(`${column} = ?`); values.push(value); };
  if ('name' in input) set('name', requiredText(input.name, 'name', FIELD_LIMITS.name));
  if ('plainDescription' in input) set('plain_description', text(input.plainDescription, 'plainDescription', FIELD_LIMITS.description));
  if ('undergraduateWork' in input) set('undergraduate_work', text(input.undergraduateWork, 'undergraduateWork', FIELD_LIMITS.work));
  if ('prerequisites' in input) set('prerequisites', text(input.prerequisites, 'prerequisites', FIELD_LIMITS.prerequisites));
  if ('keywords' in input) set('keywords_json', JSON.stringify(keywords(input.keywords)));
  if ('isFeatured' in input) set('is_featured', bool(input.isFeatured, 'isFeatured', false) ? 1 : 0);
  if ('isEnabled' in input) set('is_enabled', bool(input.isEnabled, 'isEnabled', true) ? 1 : 0);
  if ('sortOrder' in input) set('sort_order', integer(input.sortOrder, 'sortOrder'));
  if ('sourceSystem' in input) set('source_system', text(input.sourceSystem, 'sourceSystem', 100) || 'manual');
  if ('externalKey' in input) set('external_key', input.externalKey === null ? null : requiredText(input.externalKey, 'externalKey', 200));
  if (!sets.length) return getDirection(id, true, database);
  const result = database.prepare(`UPDATE research_directions SET ${sets.join(', ')}, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ? AND version = ?`)
    .run(...values, new Date().toISOString(), actorUserId, id, current.version);
  if (result.changes !== 1) throw new ResearchSpaceError('VERSION_CONFLICT', '研究方向已被其他请求更新');
  return getDirection(id, true, database);
}
