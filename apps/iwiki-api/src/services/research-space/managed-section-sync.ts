import { nanoid } from 'nanoid';
import type Database from 'better-sqlite3';
import { db } from '../../db/init.js';
import { getResearchDocumentConfig } from './config.js';
import { ResearchSpaceError } from './errors.js';
import { openProjectsForProfessor } from './showcase.js';
import { endExpiredRecruitments } from './projects-recruitments-team-posts.js';
import { insertDomainEvent } from './projects-competitions-common.js';
import {
  getOrCreateProfessorDocument,
  replaceManagedSection,
  updateTitle,
  type ManagedSectionBlockInput,
  type ManagedSectionKey,
} from './universal-document-adapter.js';

type DomainEventType =
  | 'recruitment.published'
  | 'recruitment.updated'
  | 'recruitment.ended'
  | 'recruitment.withdrawn'
  | 'project.activated'
  | 'project.updated'
  | 'project.completed'
  | 'project.cancelled'
  | 'professor.renamed';

interface DomainEventRow {
  id: string;
  event_type: DomainEventType;
  aggregate_type: 'recruitment' | 'project' | 'professor';
  aggregate_id: string;
  aggregate_version: number;
  professor_id: string;
  operation: string;
  status: 'pending' | 'processing' | 'processed' | 'failed';
  attempt_count: number;
  available_at: string;
  created_at: string;
}

interface RecruitmentProjectionRow {
  id: string;
  title: string;
  summary: string;
  requirements: string;
  needed_roles_json: string;
  deadline_at: string | null;
  status: 'published' | 'ended';
  version: number;
  updated_at: string;
}

export interface SyncLogDto {
  id: string;
  eventId: string;
  idempotencyKey: string;
  professorId: string | null;
  documentId: string | null;
  sectionKey: ManagedSectionKey;
  actorUserId: string | null;
  sourceType: string;
  sourceId: string;
  sourceVersion: number;
  operation: string;
  result: 'pending' | 'succeeded' | 'failed' | 'skipped';
  attemptNo: number;
  beforeHash: string | null;
  afterHash: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface SyncCycleResult {
  processed: number;
  failed: number;
  rescheduled: number;
}

const MAX_AUTO_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [1_000, 5_000] as const;
const DEFAULT_POLL_MS = 1_000;
const DEFAULT_BATCH_SIZE = 20;
const PROCESSING_LEASE_MS = 5 * 60 * 1_000;

let workerTimer: ReturnType<typeof setInterval> | null = null;
let activeCycle: Promise<SyncCycleResult> | null = null;

function nowIso(): string {
  return new Date().toISOString();
}

function textNode(text: string, marks?: Array<Record<string, unknown>>): Record<string, unknown> {
  return { type: 'text', text, ...(marks?.length ? { marks } : {}) };
}

function inlineText(text: string): Array<Record<string, unknown>> {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return lines.flatMap((line, index) => [
    ...(index ? [{ type: 'hardBreak' }] : []),
    ...(line ? [textNode(line)] : []),
  ]);
}

function heading(title: string): Record<string, unknown> {
  return { type: 'heading', attrs: { level: 3 }, content: [textNode(title)] };
}

function field(label: string, value: string): Record<string, unknown> {
  return {
    type: 'paragraph',
    content: [textNode(`${label}：`, [{ type: 'bold' }]), ...inlineText(value)],
  };
}

function detailLink(label: string, href: string): Record<string, unknown> {
  return {
    type: 'paragraph',
    content: [textNode(label, [{ type: 'link', attrs: { href } }])],
  };
}

function parseStringArray(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : [];
  } catch {
    return [];
  }
}

function recruitmentBlock(row: RecruitmentProjectionRow): ManagedSectionBlockInput {
  const roles = parseStringArray(row.needed_roles_json);
  const nodes: Record<string, unknown>[] = [
    heading(row.title),
    field('状态', row.status === 'published' ? '招募中' : '已结束'),
  ];
  if (row.summary) nodes.push(field('简介', row.summary));
  if (row.requirements) nodes.push(field('要求', row.requirements));
  if (roles.length) nodes.push(field('所需能力', roles.join('、')));
  if (row.deadline_at) nodes.push(field('截止日期', row.deadline_at));
  nodes.push(detailLink('查看招募详情', `/research#/projects?recruitment=${encodeURIComponent(row.id)}`));
  return { sourceType: 'recruitment', sourceId: row.id, sourceVersion: row.version, nodes };
}

function projectBlock(row: { id: string; title: string; href: string }): ManagedSectionBlockInput {
  return {
    sourceType: 'project',
    sourceId: row.id,
    nodes: [detailLink(row.title, row.href)],
  };
}

export function buildAuthoritativeManagedSection(
  professorId: string,
  sectionKey: ManagedSectionKey,
  database: Database.Database = db,
): { blocks: ManagedSectionBlockInput[]; watermark: string } {
  if (sectionKey === 'recruitments') {
    const rows = database.prepare(`
      SELECT id, title, summary, requirements, needed_roles_json, deadline_at,
             status, version, updated_at
        FROM research_recruitments
       WHERE professor_id = ? AND status IN ('published', 'ended')
       ORDER BY CASE status WHEN 'published' THEN 0 ELSE 1 END,
                deadline_at IS NULL, deadline_at, updated_at DESC, id
    `).all(professorId) as RecruitmentProjectionRow[];
    return {
      blocks: rows.map(recruitmentBlock),
      watermark: rows.map((row) => `recruitment:${row.id}:v${row.version}`).join('|'),
    };
  }

  const rows = openProjectsForProfessor(professorId, database);
  return {
    blocks: rows.map(projectBlock),
    watermark: rows.map((row) => `project:${row.id}:${row.title}:${row.href}`).join('|'),
  };
}

function sectionForEvent(event: DomainEventRow): ManagedSectionKey | null {
  if (event.event_type === 'project.updated' && event.operation.startsWith('recruitment.')) return 'projects';
  if (event.aggregate_type === 'recruitment') return 'recruitments';
  if (event.aggregate_type === 'project') return 'projects';
  return null;
}

function claimNextEvent(database: Database.Database, at: string): DomainEventRow | undefined {
  return database.transaction(() => {
    const row = database.prepare(`
      SELECT id, event_type, aggregate_type, aggregate_id, aggregate_version,
             professor_id, operation, status, attempt_count, available_at, created_at
        FROM research_domain_events
       WHERE status = 'pending' AND available_at <= ?
       ORDER BY available_at, created_at, id
       LIMIT 1
    `).get(at) as DomainEventRow | undefined;
    if (!row) return undefined;
    const leaseUntil = new Date(new Date(at).valueOf() + PROCESSING_LEASE_MS).toISOString();
    const claimed = database.prepare(`
      UPDATE research_domain_events
         SET status = 'processing', attempt_count = attempt_count + 1,
             available_at = ?, last_error = NULL
       WHERE id = ? AND status = 'pending'
    `).run(leaseUntil, row.id);
    if (claimed.changes !== 1) return undefined;
    return { ...row, status: 'processing' as const, attempt_count: row.attempt_count + 1 };
  }).immediate();
}

function idempotencyKey(event: DomainEventRow, sectionKey: ManagedSectionKey): string {
  return `${event.id}:${event.professor_id}:${sectionKey}`;
}

function actorForLog(actorUserId: string, database: Database.Database): string | null {
  return database.prepare('SELECT 1 FROM users WHERE id = ?').get(actorUserId) ? actorUserId : null;
}

function startSyncLog(
  event: DomainEventRow,
  sectionKey: ManagedSectionKey,
  actorUserId: string,
  database: Database.Database,
): void {
  database.prepare(`
    INSERT INTO research_sync_logs (
      id, event_id, idempotency_key, professor_id, document_id, section_key,
      actor_user_id, source_type, source_id, source_version, operation, result,
      attempt_no, started_at
    ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    ON CONFLICT(idempotency_key) DO UPDATE SET
      actor_user_id = excluded.actor_user_id,
      result = 'pending',
      attempt_no = excluded.attempt_no,
      before_hash = NULL,
      after_hash = NULL,
      error_code = NULL,
      error_message = NULL,
      started_at = excluded.started_at,
      finished_at = NULL
  `).run(
    `sync-log-${nanoid(8)}`,
    event.id,
    idempotencyKey(event, sectionKey),
    event.professor_id,
    sectionKey,
    actorForLog(actorUserId, database),
    event.aggregate_type,
    event.aggregate_id,
    event.aggregate_version,
    event.operation,
    event.attempt_count,
    nowIso(),
  );
}

function setSyncLogDocument(
  event: DomainEventRow,
  sectionKey: ManagedSectionKey,
  documentId: string,
  beforeHash: string | null,
  database: Database.Database,
): void {
  database.prepare(`
    UPDATE research_sync_logs SET document_id = ?, before_hash = ?
     WHERE idempotency_key = ?
  `).run(documentId, beforeHash, idempotencyKey(event, sectionKey));
}

function finishManagedEvent(
  event: DomainEventRow,
  sectionKey: ManagedSectionKey,
  result: 'succeeded' | 'skipped',
  afterHash: string,
  database: Database.Database,
): void {
  const finishedAt = nowIso();
  database.transaction(() => {
    database.prepare(`
      UPDATE research_sync_logs
         SET result = ?, after_hash = ?, finished_at = ?, error_code = NULL, error_message = NULL
       WHERE idempotency_key = ?
    `).run(result, afterHash, finishedAt, idempotencyKey(event, sectionKey));
    database.prepare(`
      UPDATE research_domain_events
         SET status = 'processed', processed_at = ?, last_error = NULL
       WHERE id = ? AND status = 'processing'
    `).run(finishedAt, event.id);
  }).immediate();
}

function finishTitleEvent(event: DomainEventRow, database: Database.Database): void {
  database.prepare(`
    UPDATE research_domain_events
       SET status = 'processed', processed_at = ?, last_error = NULL
     WHERE id = ? AND status = 'processing'
  `).run(nowIso(), event.id);
}

function errorInfo(error: unknown): { code: string; message: string; retryable: boolean } {
  if (error instanceof ResearchSpaceError) {
    const boundaryInvalid = error.details?.reason === 'MANAGED_SECTION_BOUNDARY_INVALID';
    const retryable = !boundaryInvalid && (error.code === 'VERSION_CONFLICT' || error.code === 'SYNC_FAILED');
    return { code: error.code, message: error.message, retryable };
  }
  const candidate = error as { code?: unknown; message?: unknown };
  const code = typeof candidate?.code === 'string' ? candidate.code : 'INTERNAL_ERROR';
  const message = typeof candidate?.message === 'string' ? candidate.message : '未知同步错误';
  return {
    code,
    message,
    retryable: code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED' || code === 'INTERNAL_ERROR',
  };
}

function failEvent(
  event: DomainEventRow,
  sectionKey: ManagedSectionKey | null,
  error: unknown,
  database: Database.Database,
): 'failed' | 'rescheduled' {
  const info = errorInfo(error);
  const retry = info.retryable && event.attempt_count < MAX_AUTO_ATTEMPTS;
  const delay = RETRY_DELAYS_MS[Math.max(0, event.attempt_count - 1)] ?? RETRY_DELAYS_MS.at(-1)!;
  const availableAt = new Date(Date.now() + delay).toISOString();
  const finishedAt = nowIso();
  database.transaction(() => {
    if (sectionKey) {
      database.prepare(`
        UPDATE research_sync_logs
           SET result = 'failed', error_code = ?, error_message = ?, finished_at = ?
         WHERE idempotency_key = ?
      `).run(info.code, info.message.slice(0, 2_000), finishedAt, idempotencyKey(event, sectionKey));
    }
    database.prepare(`
      UPDATE research_domain_events
         SET status = ?, available_at = ?, processed_at = NULL, last_error = ?
       WHERE id = ? AND status = 'processing'
    `).run(
      retry ? 'pending' : 'failed',
      retry ? availableAt : event.available_at,
      `${info.code}: ${info.message}`.slice(0, 2_000),
      event.id,
    );
  }).immediate();
  return retry ? 'rescheduled' : 'failed';
}

async function processClaimedEvent(
  event: DomainEventRow,
  actorUserId: string,
  database: Database.Database,
): Promise<'processed' | 'failed' | 'rescheduled'> {
  const sectionKey = sectionForEvent(event);
  try {
    if (!sectionKey) {
      const { documentId } = getOrCreateProfessorDocument(event.professor_id, actorUserId);
      const professor = database.prepare('SELECT name FROM research_professors WHERE id = ?')
        .get(event.professor_id) as { name: string } | undefined;
      if (!professor) throw new ResearchSpaceError('NOT_FOUND', '导师不存在');
      const page = database.prepare('SELECT title FROM pages WHERE id = ?').get(documentId) as { title: string } | undefined;
      if (!page) throw new ResearchSpaceError('DOCUMENT_PERMISSION_SYNC_FAILED', '导师文档不存在');
      if (page.title !== professor.name) await updateTitle(event.professor_id, professor.name, actorUserId);
      finishTitleEvent(event, database);
      return 'processed';
    }

    startSyncLog(event, sectionKey, actorUserId, database);
    const { documentId } = getOrCreateProfessorDocument(event.professor_id, actorUserId);
    const previous = database.prepare(`
      SELECT last_render_hash FROM research_managed_sections
       WHERE professor_id = ? AND section_key = ?
    `).get(event.professor_id, sectionKey) as { last_render_hash: string | null } | undefined;
    setSyncLogDocument(event, sectionKey, documentId, previous?.last_render_hash ?? null, database);

    const projection = buildAuthoritativeManagedSection(event.professor_id, sectionKey, database);
    const replaced = await replaceManagedSection({
      professorId: event.professor_id,
      sectionKey,
      actorUserId,
      blocks: projection.blocks,
      sourceWatermark: projection.watermark,
    });
    finishManagedEvent(
      event,
      sectionKey,
      replaced.status === 'skipped' ? 'skipped' : 'succeeded',
      replaced.renderHash,
      database,
    );
    return 'processed';
  } catch (error) {
    return failEvent(event, sectionKey, error, database);
  }
}

export async function runResearchDocumentSyncCycle(
  options: { database?: Database.Database; batchSize?: number; at?: string } = {},
): Promise<SyncCycleResult> {
  const database = options.database ?? db;
  const config = getResearchDocumentConfig();
  const actorUserId = config.syncActorUserId;
  const result: SyncCycleResult = { processed: 0, failed: 0, rescheduled: 0 };
  if (!actorUserId || !config.professorSpaceId) return result;
  const at = options.at ?? nowIso();
  endExpiredRecruitments(database, at);
  recoverInterruptedResearchSyncEvents(database);
  enqueueOpenProjectProjectionRepairs(database, at);
  const batchSize = Math.max(1, Math.min(options.batchSize ?? DEFAULT_BATCH_SIZE, 100));
  for (let index = 0; index < batchSize; index += 1) {
    const event = claimNextEvent(database, at);
    if (!event) break;
    const outcome = await processClaimedEvent(event, actorUserId, database);
    result[outcome] += 1;
  }
  return result;
}

/**
 * One-time reconciliation for documents created under the former
 * “项目与竞赛动态” heading and for an open-project section whose visibility no
 * longer matches the live relations. A pending repair is de-duplicated, and a
 * successful sync removes the condition that caused it to be enqueued.
 */
export function enqueueOpenProjectProjectionRepairs(database: Database.Database = db, at = nowIso()): number {
  const rows = database.prepare(`SELECT binding.professor_id, page.content
    FROM research_professor_document_bindings binding
    JOIN pages page ON page.id=binding.document_id
    WHERE binding.status='active' AND page.deleted_at IS NULL`).all() as Array<{ professor_id: string; content: string }>;
  let count = 0;
  for (const row of rows) {
    const hasCurrentHeading = /^##\s+开放项目\s*$/m.test(row.content);
    const hasLegacyHeading = /^##\s+项目与竞赛动态\s*$/m.test(row.content);
    const shouldShow = openProjectsForProfessor(row.professor_id, database).length > 0;
    if (!hasLegacyHeading && hasCurrentHeading === shouldShow) continue;
    const pending = database.prepare(`SELECT 1 FROM research_domain_events
      WHERE professor_id=? AND status IN ('pending','processing','failed')
        AND (event_type LIKE 'project.%' OR operation LIKE 'recruitment.%') LIMIT 1`).get(row.professor_id);
    if (pending) continue;
    insertDomainEvent({
      eventType: 'project.updated', aggregateType: 'project',
      aggregateId: `open-project-projection:${row.professor_id}`, aggregateVersion: 1,
      professorId: row.professor_id, operation: 'recruitment.reconcile-open-projects', occurredAt: at,
    }, database);
    count += 1;
  }
  return count;
}

export function recoverInterruptedResearchSyncEvents(database: Database.Database = db): number {
  const now = nowIso();
  const result = database.prepare(`
    UPDATE research_domain_events
       SET status = 'pending', available_at = ?, last_error = COALESCE(last_error, 'sync worker restarted')
     WHERE status = 'processing' AND available_at <= ?
  `).run(now, now);
  return result.changes;
}

export function notifyResearchDocumentSyncWorker(): void {
  if (!workerTimer || activeCycle) return;
  activeCycle = runResearchDocumentSyncCycle()
    .catch((error) => {
      console.error('[research-sync] cycle failed', error);
      return { processed: 0, failed: 1, rescheduled: 0 };
    })
    .finally(() => { activeCycle = null; });
}

export function startResearchDocumentSyncWorker(): void {
  if (workerTimer) return;
  const config = getResearchDocumentConfig();
  if (config.professorSpaceId && config.syncActorUserId) recoverInterruptedResearchSyncEvents();
  const configured = Number(process.env.RESEARCH_SYNC_POLL_MS);
  const pollMs = Number.isFinite(configured) && configured >= 250 ? configured : DEFAULT_POLL_MS;
  workerTimer = setInterval(notifyResearchDocumentSyncWorker, pollMs);
  workerTimer.unref();
  notifyResearchDocumentSyncWorker();
}

export interface SyncLogListQuery {
  professorId?: string;
  result?: SyncLogDto['result'];
  sourceType?: string;
  page: number;
  pageSize: number;
}

export function listResearchSyncLogs(
  query: SyncLogListQuery,
  database: Database.Database = db,
): { items: SyncLogDto[]; total: number; page: number; pageSize: number; totalPages: number } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (query.professorId) { clauses.push('professor_id = ?'); params.push(query.professorId); }
  if (query.result) { clauses.push('result = ?'); params.push(query.result); }
  if (query.sourceType) { clauses.push('source_type = ?'); params.push(query.sourceType); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const total = (database.prepare(`SELECT COUNT(*) AS count FROM research_sync_logs ${where}`)
    .get(...params) as { count: number }).count;
  const rows = database.prepare(`
    SELECT id, event_id, idempotency_key, professor_id, document_id, section_key,
           actor_user_id, source_type, source_id, source_version, operation, result,
           attempt_no, before_hash, after_hash, error_code, error_message, started_at, finished_at
      FROM research_sync_logs ${where}
     ORDER BY started_at DESC, id DESC
     LIMIT ? OFFSET ?
  `).all(...params, query.pageSize, (query.page - 1) * query.pageSize) as Array<Record<string, unknown>>;
  const items = rows.map((row) => ({
    id: String(row.id),
    eventId: String(row.event_id),
    idempotencyKey: String(row.idempotency_key),
    professorId: row.professor_id === null ? null : String(row.professor_id),
    documentId: row.document_id === null ? null : String(row.document_id),
    sectionKey: row.section_key as ManagedSectionKey,
    actorUserId: row.actor_user_id === null ? null : String(row.actor_user_id),
    sourceType: String(row.source_type),
    sourceId: String(row.source_id),
    sourceVersion: Number(row.source_version),
    operation: String(row.operation),
    result: row.result as SyncLogDto['result'],
    attemptNo: Number(row.attempt_no),
    beforeHash: row.before_hash === null ? null : String(row.before_hash),
    afterHash: row.after_hash === null ? null : String(row.after_hash),
    errorCode: row.error_code === null ? null : String(row.error_code),
    errorMessage: row.error_message === null ? null : String(row.error_message),
    startedAt: String(row.started_at),
    finishedAt: row.finished_at === null ? null : String(row.finished_at),
  }));
  return {
    items,
    total,
    page: query.page,
    pageSize: query.pageSize,
    totalPages: total ? Math.ceil(total / query.pageSize) : 0,
  };
}

export function retryResearchSyncEvent(eventId: string, database: Database.Database = db): void {
  const event = database.prepare('SELECT status FROM research_domain_events WHERE id = ?')
    .get(eventId) as { status: DomainEventRow['status'] } | undefined;
  if (!event) throw new ResearchSpaceError('NOT_FOUND', '同步事件不存在');
  if (event.status !== 'failed') {
    throw new ResearchSpaceError('INVALID_TRANSITION', '只能重试 failed 同步事件');
  }
  database.prepare(`
    UPDATE research_domain_events
       SET status = 'pending', attempt_count = 0, available_at = ?, processed_at = NULL, last_error = NULL
     WHERE id = ?
  `).run(nowIso(), eventId);
  notifyResearchDocumentSyncWorker();
}
