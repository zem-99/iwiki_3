import type Database from 'better-sqlite3';
import { nanoid } from 'nanoid';
import { db } from '../../db/init.js';
import { ResearchSpaceError, validationError } from './errors.js';

export const researchDb = db;

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(prefix: string): string {
  return `${prefix}-${nanoid(8)}`;
}

export function isResearchAdministrator(userId: string, database: Database.Database = researchDb): boolean {
  return Boolean(database.prepare('SELECT 1 FROM research_space_role_memberships WHERE user_id=? AND role=\'research_admin\'').get(userId)) ||
    Boolean(database.prepare('SELECT 1 FROM research_space_admins WHERE user_id = ?').get(userId));
}

export type ResearchRole = 'research_admin' | 'meeting_publisher' | 'content_publisher' | 'professor_manager';
export function hasResearchRole(userId: string, role: ResearchRole, database: Database.Database = researchDb): boolean {
  return role === 'research_admin' ? isResearchAdministrator(userId, database) : Boolean(database.prepare('SELECT 1 FROM research_space_role_memberships WHERE user_id=? AND role=?').get(userId, role));
}
export function isMeetingPublisher(userId: string, database: Database.Database = researchDb): boolean {
  return isResearchAdministrator(userId,database) || hasResearchRole(userId,'meeting_publisher',database);
}

export function requireResearchAdministrator(userId: string, database: Database.Database = researchDb): void {
  if (!isResearchAdministrator(userId, database)) {
    throw new ResearchSpaceError('FORBIDDEN', '需要科研空间管理员权限');
  }
}

/** Backend authority for publishing and editing Projects Hub content. */
export function isResearchPublisher(userId: string, database: Database.Database = researchDb): boolean {
  return isResearchAdministrator(userId,database) || hasResearchRole(userId,'content_publisher',database);
}

export function requireResearchPublisher(userId: string, database: Database.Database = researchDb): void {
  if (!isResearchPublisher(userId, database)) throw new ResearchSpaceError('FORBIDDEN', '需要科研内容发布权限');
}

export function isProfessorUser(professorId: string, userId: string, database: Database.Database = researchDb): boolean {
  return Boolean(
    database.prepare('SELECT 1 FROM research_professors WHERE id = ? AND user_id = ?').get(professorId, userId),
  );
}

export function requireProfessorExists(professorId: string, database: Database.Database = researchDb): void {
  if (!database.prepare('SELECT 1 FROM research_professors WHERE id = ?').get(professorId)) {
    throw new ResearchSpaceError('NOT_FOUND', '导师不存在');
  }
}

export function requireCanManageProfessor(
  professorId: string,
  userId: string,
  database: Database.Database = researchDb,
): void {
  if (!isResearchAdministrator(userId, database) && !isProfessorUser(professorId, userId, database)) {
    throw new ResearchSpaceError('FORBIDDEN', '无权管理该导师的项目或招募');
  }
}

export function text(value: unknown, field: string, options: { required?: boolean; max?: number } = {}): string {
  if (value === undefined || value === null) {
    if (options.required) throw validationError(`${field} 不能为空`, { field });
    return '';
  }
  if (typeof value !== 'string') throw validationError(`${field} 必须是字符串`, { field });
  const result = value.trim();
  if (options.required && !result) throw validationError(`${field} 不能为空`, { field });
  if (result.length > (options.max ?? 10_000)) {
    throw validationError(`${field} 过长`, { field, max: options.max ?? 10_000 });
  }
  return result;
}

export function optionalText(value: unknown, field: string, max = 10_000): string | null {
  if (value === undefined || value === null || value === '') return null;
  return text(value, field, { max }) || null;
}

export function integer(value: unknown, field: string, fallback = 0): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value)) throw validationError(`${field} 必须是整数`, { field });
  return value as number;
}

export function booleanValue(value: unknown, field: string, fallback = false): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw validationError(`${field} 必须是布尔值`, { field });
  return value;
}

export function enumValue<const T extends readonly string[]>(
  value: unknown,
  field: string,
  values: T,
  fallback?: T[number],
): T[number] {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    throw validationError(`${field} 取值无效`, { field, allowed: [...values] });
  }
  return value as T[number];
}

export function stringArray(value: unknown, field: string, maxItems = 50): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems) {
    throw validationError(`${field} 必须是字符串数组`, { field, maxItems });
  }
  const result = value.map((item, index) => text(item, `${field}[${index}]`, { required: true, max: 100 }));
  if (new Set(result).size !== result.length) throw validationError(`${field} 不能包含重复项`, { field });
  return result;
}

export function httpUrl(value: unknown, field: string): string | null {
  const result = optionalText(value, field, 2_000);
  if (!result) return null;
  try {
    const url = new URL(result);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('protocol');
  } catch {
    throw validationError(`${field} 必须是 http/https URL`, { field });
  }
  return result;
}

export function isoDateTime(value: unknown, field: string): string | null {
  const result = optionalText(value, field, 100);
  if (!result) return null;
  const date = new Date(result);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(result) || Number.isNaN(date.valueOf())) {
    throw validationError(`${field} 必须是 ISO-8601 时间`, { field });
  }
  return date.toISOString();
}

export function isoDate(value: unknown, field: string): string | null {
  const result = optionalText(value, field, 10);
  if (!result) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(Date.parse(`${result}T00:00:00Z`))) {
    throw validationError(`${field} 必须是 YYYY-MM-DD 日期`, { field });
  }
  return result;
}

export function assertDateOrder(start: string | null, end: string | null, startField: string, endField: string): void {
  if (start && end && start > end) {
    throw validationError(`${endField} 不能早于 ${startField}`, { startField, endField });
  }
}

export function expectedVersion(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw validationError('expectedVersion 必须是正整数', { field: 'expectedVersion' });
  }
  return value as number;
}

export function assertVersion(actual: number, expected: number | undefined): void {
  if (expected !== undefined && actual !== expected) {
    throw new ResearchSpaceError('VERSION_CONFLICT', '数据已被其他操作更新', {
      details: { expectedVersion: expected, actualVersion: actual },
    });
  }
}

export function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((item) => typeof item === 'string') ? parsed : [];
  } catch {
    return [];
  }
}

export function queryText(value: unknown, field: string, max = 100): string | undefined {
  if (value === undefined || value === '') return undefined;
  return text(Array.isArray(value) ? value[0] : value, field, { max }) || undefined;
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export interface DomainEventInput {
  eventType:
    | 'recruitment.published'
    | 'recruitment.updated'
    | 'recruitment.ended'
    | 'recruitment.withdrawn'
    | 'project.activated'
    | 'project.updated'
    | 'project.completed'
    | 'project.cancelled';
  aggregateType: 'recruitment' | 'project';
  aggregateId: string;
  aggregateVersion: number;
  professorId: string;
  operation: string;
  occurredAt: string;
}

export function insertDomainEvent(input: DomainEventInput, database: Database.Database = researchDb): string {
  const id = newId('research-event');
  const payload = {
    id,
    type: input.eventType,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    aggregateVersion: input.aggregateVersion,
    professorId: input.professorId,
    operation: input.operation,
    occurredAt: input.occurredAt,
  };
  database.prepare(`
    INSERT INTO research_domain_events (
      id, event_type, aggregate_type, aggregate_id, aggregate_version, professor_id,
      operation, payload_json, status, attempt_count, available_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)
  `).run(
    id,
    input.eventType,
    input.aggregateType,
    input.aggregateId,
    input.aggregateVersion,
    input.professorId,
    input.operation,
    JSON.stringify(payload),
    input.occurredAt,
    input.occurredAt,
  );
  return id;
}
