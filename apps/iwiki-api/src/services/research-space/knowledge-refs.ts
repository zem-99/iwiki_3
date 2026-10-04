import type Database from 'better-sqlite3';
import { db } from '../../db/init.js';
import { canViewPage, getGrantedPageIds, getSpaceRow, mapPage, mapSpace } from '../permission.js';
import { isResearchAdmin, assertResearchAdmin } from './access.js';
import { ResearchSpaceError, validationError } from './errors.js';
import { buildPageResult, type Pagination } from './pagination.js';
import { KNOWLEDGE_REF_TYPES, type KnowledgeRefType } from './status.js';
import type { KnowledgeTargetDto } from './types.js';
import { newId, nowIso } from './projects-competitions-common.js';

export interface KnowledgeRefInput {
  type: KnowledgeRefType;
  key: string;
  label?: string;
}

export interface KnowledgeRefAdminDto extends KnowledgeTargetDto {
  id: string;
  targetKind: 'document' | 'route' | null;
  targetDocumentId: string | null;
  targetRoute: string | null;
  isEnabled: boolean;
  version: number;
  sourceSystem: string;
  externalKey: string | null;
  createdAt: string;
  updatedAt: string;
}

type KnowledgeRefRow = {
  id: string; ref_type: KnowledgeRefType; ref_key: string; label: string; definition: string;
  target_kind: 'document' | 'route' | null; target_document_id: string | null; target_route: string | null;
  is_enabled: number; version: number; source_system: string; external_key: string | null;
  created_at: string; updated_at: string;
};

function normalizeType(value: unknown): KnowledgeRefType {
  if (typeof value !== 'string' || !(KNOWLEDGE_REF_TYPES as readonly string[]).includes(value)) {
    throw validationError('type 不是有效的 KnowledgeRef 类型', { field: 'type', allowed: [...KNOWLEDGE_REF_TYPES] });
  }
  return value as KnowledgeRefType;
}

function normalizeKey(value: unknown): string {
  if (typeof value !== 'string') throw validationError('key 必须是字符串', { field: 'key' });
  const result = value.trim();
  if (!result) throw validationError('key 不能为空', { field: 'key' });
  if (result.length > 200) throw validationError('key 不能超过 200 个字符', { field: 'key', max: 200 });
  return result;
}

function optionalLabel(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw validationError('label 必须是字符串', { field: 'label' });
  const result = value.trim();
  if (!result) throw validationError('label 不能为空', { field: 'label' });
  if (result.length > 200) throw validationError('label 不能超过 200 个字符', { field: 'label', max: 200 });
  return result;
}

function fallback(type: KnowledgeRefType, key: string, label: string, definition: string, reason: KnowledgeTargetDto['reason']): KnowledgeTargetDto {
  return { type, key, label, definition, clickable: false, target: null, reason };
}

function safeInternalRoute(value: string | null): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\') || /[\u0000-\u0020\u007f]/.test(value)) return null;
  try {
    const url = new URL(value, 'https://iwiki.invalid');
    if (url.origin !== 'https://iwiki.invalid' || url.pathname.startsWith('//')) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return null; }
}

function resolveDocumentTarget(
  row: KnowledgeRefRow,
  viewerUserId: string,
  database: Database.Database,
): KnowledgeTargetDto {
  const { ref_type: type, ref_key: key, label, definition } = row;
  const pageId = row.target_document_id;
  if (!pageId) return fallback(type, key, label, definition, 'missing');

  // Read only the metadata required by the existing page ACL. Never return the
  // target identifiers until access has been established.
  const pageRow = database.prepare(`SELECT id,space_id,parent_id,title,visibility,editor_id,view_count,updated_at,
      editor_mode,published,collab_mode,allow_all_edit,page_type,page_config,deleted_at,permission_mode,latest_rev_no
    FROM pages WHERE id=?`).get(pageId) as Parameters<typeof mapPage>[0] | undefined;
  if (!pageRow) return fallback(type, key, label, definition, 'missing');
  if (pageRow.deleted_at) return fallback(type, key, label, definition, 'deleted');
  const spaceRow = getSpaceRow(pageRow.space_id);
  if (!spaceRow) return fallback(type, key, label, definition, 'missing');

  const page = mapPage({ ...pageRow, content: '', view_count: pageRow.view_count ?? 0 });
  const space = mapSpace(spaceRow);
  const readable = canViewPage(page, space, viewerUserId, getGrantedPageIds(viewerUserId));
  if (!readable) return fallback(type, key, label, definition, 'forbidden');

  return {
    type, key, label, definition, clickable: true, reason: null,
    target: {
      kind: 'document',
      href: `/space/${encodeURIComponent(page.spaceId)}/page/${encodeURIComponent(page.id)}`,
      documentId: page.id,
      spaceId: page.spaceId,
    },
  };
}

function resolveRow(row: KnowledgeRefRow | undefined, input: KnowledgeRefInput, viewerUserId: string, database: Database.Database): KnowledgeTargetDto {
  const type = normalizeType(input.type); const key = normalizeKey(input.key); const requestedLabel = optionalLabel(input.label);
  if (!row) return fallback(type, key, requestedLabel ?? key, '', 'unbound');
  if (!row.is_enabled) return fallback(type, key, row.label, row.definition, 'disabled');
  if (row.target_kind === null) return fallback(type, key, row.label, row.definition, 'unbound');
  if (row.target_kind === 'document') return resolveDocumentTarget(row, viewerUserId, database);
  const href = safeInternalRoute(row.target_route);
  if (!href) return fallback(type, key, row.label, row.definition, 'missing');
  return { type, key, label: row.label, definition: row.definition, clickable: true, target: { kind: 'route', href }, reason: null };
}

/** Public seam used by resolver APIs and C04 direction DTO mapping. */
export function resolveKnowledgeRefTarget(
  typeInput: unknown,
  keyInput: unknown,
  viewerUserId: string,
  database: Database.Database = db,
  labelInput?: unknown,
): KnowledgeTargetDto {
  const type = normalizeType(typeInput); const key = normalizeKey(keyInput); const label = optionalLabel(labelInput);
  const row = database.prepare('SELECT * FROM research_knowledge_refs WHERE ref_type=? AND ref_key=?').get(type, key) as KnowledgeRefRow | undefined;
  return resolveRow(row, { type, key, ...(label === undefined ? {} : { label }) }, viewerUserId, database);
}

export function resolveKnowledgeRefBatch(
  input: unknown,
  viewerUserId: string,
  database: Database.Database = db,
): KnowledgeTargetDto[] {
  if (!Array.isArray(input)) throw validationError('refs 必须是数组', { field: 'refs' });
  if (input.length > 100) throw validationError('单次最多解析 100 个 KnowledgeRef', { field: 'refs', max: 100 });
  const normalized = input.map((value, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw validationError(`refs[${index}] 必须是对象`, { field: `refs[${index}]` });
    const item = value as Record<string, unknown>;
    const type = normalizeType(item.type); const key = normalizeKey(item.key); const label = optionalLabel(item.label);
    return { type, key, ...(label === undefined ? {} : { label }) } satisfies KnowledgeRefInput;
  });
  if (!normalized.length) return [];
  const unique = [...new Map(normalized.map((ref) => [`${ref.type}\u0000${ref.key}`, ref])).values()];
  const valuesSql = unique.map(() => '(?,?)').join(',');
  const rows = database.prepare(`SELECT * FROM research_knowledge_refs WHERE (ref_type,ref_key) IN (${valuesSql})`)
    .all(...unique.flatMap((ref) => [ref.type, ref.key])) as KnowledgeRefRow[];
  const byKey = new Map(rows.map((row) => [`${row.ref_type}\u0000${row.ref_key}`, row]));
  return normalized.map((ref) => resolveRow(byKey.get(`${ref.type}\u0000${ref.key}`), ref, viewerUserId, database));
}

export interface KnowledgeRefListQuery extends Pagination { type?: unknown; q?: unknown; enabled?: boolean }
export function listKnowledgeRefs(query: KnowledgeRefListQuery, actorUserId: string, database: Database.Database = db) {
  assertResearchAdmin(actorUserId, database);
  const clauses: string[] = []; const values: unknown[] = [];
  if (query.type !== undefined) { clauses.push('ref_type=?'); values.push(normalizeType(query.type)); }
  if (query.enabled !== undefined) { clauses.push('is_enabled=?'); values.push(query.enabled ? 1 : 0); }
  if (query.q !== undefined) {
    if (typeof query.q !== 'string') throw validationError('q 必须是字符串', { field: 'q' });
    const q = query.q.trim(); if (q.length > 100) throw validationError('q 不能超过 100 个字符', { field: 'q' });
    if (q) { const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`; clauses.push("(ref_key LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\')"); values.push(pattern, pattern); }
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const total = (database.prepare(`SELECT COUNT(*) AS count FROM research_knowledge_refs ${where}`).get(...values) as { count: number }).count;
  const rows = database.prepare(`SELECT * FROM research_knowledge_refs ${where} ORDER BY ref_type,ref_key LIMIT ? OFFSET ?`)
    .all(...values, query.pageSize, query.offset) as KnowledgeRefRow[];
  const items = rows.map((row) => mapAdminRow(row, actorUserId, database));
  return buildPageResult(items, total, query);
}

function mapAdminRow(row: KnowledgeRefRow, viewerUserId: string, database: Database.Database): KnowledgeRefAdminDto {
  const resolved = resolveRow(row, { type: row.ref_type, key: row.ref_key }, viewerUserId, database);
  return { ...resolved, id: row.id, targetKind: row.target_kind, targetDocumentId: row.target_document_id, targetRoute: row.target_route, isEnabled: Boolean(row.is_enabled), version: row.version, sourceSystem: row.source_system, externalKey: row.external_key, createdAt: row.created_at, updatedAt: row.updated_at };
}

function requiredText(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw validationError(`${field} 必须是字符串`, { field });
  const result = value.trim(); if (!result) throw validationError(`${field} 不能为空`, { field });
  if (result.length > max) throw validationError(`${field} 不能超过 ${max} 个字符`, { field, max });
  return result;
}
function optionalText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw validationError(`${field} 必须是字符串`, { field });
  const result = value.trim(); if (result.length > max) throw validationError(`${field} 不能超过 ${max} 个字符`, { field, max });
  return result || null;
}
function boolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw validationError(`${field} 必须是布尔值`, { field });
  return value;
}

type TargetInput = { kind: 'document' | 'route' | null; documentId: string | null; route: string | null };
function targetInput(body: Record<string, unknown>, current?: TargetInput, database: Database.Database = db): TargetInput {
  const rawKind = body.targetKind === undefined ? current?.kind : body.targetKind;
  if (rawKind !== null && rawKind !== undefined && rawKind !== 'document' && rawKind !== 'route') throw validationError('targetKind 必须是 document、route 或 null', { field: 'targetKind' });
  const kind = (rawKind ?? null) as TargetInput['kind'];
  const documentId = kind === 'document'
    ? requiredText(body.targetDocumentId === undefined ? current?.documentId : body.targetDocumentId, 'targetDocumentId', 200)
    : null;
  const route = kind === 'route'
    ? requiredText(body.targetRoute === undefined ? current?.route : body.targetRoute, 'targetRoute', 2_000)
    : null;
  if (kind === null && ((body.targetDocumentId !== undefined && body.targetDocumentId !== null) || (body.targetRoute !== undefined && body.targetRoute !== null))) {
    throw validationError('targetKind 为空时不能提供 targetDocumentId 或 targetRoute');
  }
  if (kind === 'document') {
    const page = database.prepare('SELECT deleted_at FROM pages WHERE id=?').get(documentId) as { deleted_at: string | null } | undefined;
    if (!page) throw new ResearchSpaceError('NOT_FOUND', 'KnowledgeRef 目标文档不存在');
  }
  if (kind === 'route' && !safeInternalRoute(route)) throw validationError('targetRoute 必须是站内绝对路径', { field: 'targetRoute' });
  return { kind, documentId, route };
}

function recordInput(body: Record<string, unknown>, current?: KnowledgeRefRow, database: Database.Database = db) {
  const type = body.type === undefined && current ? current.ref_type : normalizeType(body.type);
  const key = body.key === undefined && current ? current.ref_key : normalizeKey(body.key);
  const label = body.label === undefined && current ? current.label : requiredText(body.label, 'label', 200);
  const definition = body.definition === undefined && current ? current.definition : (body.definition === undefined ? '' : optionalText(body.definition, 'definition', 5_000) ?? '');
  const enabled = boolean(body.isEnabled, 'isEnabled', current ? Boolean(current.is_enabled) : true);
  const currentTarget = current ? { kind: current.target_kind, documentId: current.target_document_id, route: current.target_route } : undefined;
  const target = body.targetKind === undefined && body.targetDocumentId === undefined && body.targetRoute === undefined && current
    ? currentTarget!
    : targetInput(body, currentTarget, database);
  const sourceSystem = body.sourceSystem === undefined && current ? current.source_system : optionalText(body.sourceSystem ?? 'manual', 'sourceSystem', 100) ?? 'manual';
  const externalKey = body.externalKey === undefined && current ? current.external_key : optionalText(body.externalKey, 'externalKey', 200);
  return { type, key, label, definition, enabled, target, sourceSystem, externalKey };
}

function constraintError(error: unknown): never {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('UNIQUE constraint failed: research_knowledge_refs.ref_type, research_knowledge_refs.ref_key')) throw new ResearchSpaceError('VALIDATION_ERROR', '该类型与 key 已存在');
  if (message.includes('uq_research_knowledge_refs_source_external')) throw new ResearchSpaceError('VALIDATION_ERROR', 'sourceSystem 与 externalKey 已存在');
  throw error;
}

export function createKnowledgeRef(body: Record<string, unknown>, actorUserId: string, database: Database.Database = db): KnowledgeRefAdminDto {
  assertResearchAdmin(actorUserId, database);
  const input = recordInput(body, undefined, database); const id = newId('knowledge-ref'); const now = nowIso();
  try {
    database.prepare(`INSERT INTO research_knowledge_refs (id,ref_type,ref_key,label,definition,target_kind,target_document_id,target_route,is_enabled,source_system,external_key,version,created_at,updated_at,created_by,updated_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)`).run(id,input.type,input.key,input.label,input.definition,input.target.kind,input.target.documentId,input.target.route,input.enabled?1:0,input.sourceSystem,input.externalKey,now,now,actorUserId,actorUserId);
  } catch (error) { constraintError(error); }
  return getKnowledgeRefAdmin(id, actorUserId, database);
}

export function getKnowledgeRefAdmin(id: string, actorUserId: string, database: Database.Database = db): KnowledgeRefAdminDto {
  assertResearchAdmin(actorUserId, database);
  const row = database.prepare('SELECT * FROM research_knowledge_refs WHERE id=?').get(id) as KnowledgeRefRow | undefined;
  if (!row) throw new ResearchSpaceError('NOT_FOUND', 'KnowledgeRef 不存在');
  return mapAdminRow(row, actorUserId, database);
}

export function updateKnowledgeRef(id: string, body: Record<string, unknown>, actorUserId: string, database: Database.Database = db): KnowledgeRefAdminDto {
  assertResearchAdmin(actorUserId, database);
  const current = database.prepare('SELECT * FROM research_knowledge_refs WHERE id=?').get(id) as KnowledgeRefRow | undefined;
  if (!current) throw new ResearchSpaceError('NOT_FOUND', 'KnowledgeRef 不存在');
  const expected = body.expectedVersion;
  if (expected !== undefined && (!Number.isSafeInteger(expected) || (expected as number) < 1)) throw validationError('expectedVersion 必须是正整数', { field: 'expectedVersion' });
  if (expected !== undefined && expected !== current.version) throw new ResearchSpaceError('VERSION_CONFLICT', 'KnowledgeRef 已被其他操作更新', { details: { expectedVersion: expected, actualVersion: current.version } });
  const input = recordInput(body, current, database); const now = nowIso();
  try {
    const result = database.prepare(`UPDATE research_knowledge_refs SET ref_type=?,ref_key=?,label=?,definition=?,target_kind=?,target_document_id=?,target_route=?,is_enabled=?,source_system=?,external_key=?,version=version+1,updated_at=?,updated_by=? WHERE id=? AND version=?`)
      .run(input.type,input.key,input.label,input.definition,input.target.kind,input.target.documentId,input.target.route,input.enabled?1:0,input.sourceSystem,input.externalKey,now,actorUserId,id,current.version);
    if (!result.changes) throw new ResearchSpaceError('VERSION_CONFLICT', 'KnowledgeRef 已被其他操作更新');
  } catch (error) { if (error instanceof ResearchSpaceError) throw error; constraintError(error); }
  return getKnowledgeRefAdmin(id, actorUserId, database);
}

export function disableKnowledgeRef(id: string, actorUserId: string, database: Database.Database = db): KnowledgeRefAdminDto {
  return updateKnowledgeRef(id, { isEnabled: false }, actorUserId, database);
}

export function isKnowledgeRefAdmin(userId: string, database: Database.Database = db): boolean {
  return isResearchAdmin(userId, database);
}
