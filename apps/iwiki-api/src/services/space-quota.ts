import type { Response } from 'express';
import { db } from '../db/init.js';
import { getSpacesMap } from './permission.js';

/** 单条 SQL 的 IN 参数批量上限保护 */
const SQL_VAR_CHUNK = 500;

export interface SpaceQuotaLimits {
  /** 文档数上限；null = 不限 */
  maxPages: number | null;
  /** 存储上限（正文 UTF-8 字节）；null = 不限 */
  maxBytes: number | null;
}

export interface SpaceQuotaUsage {
  pages: number;
  bytes: number;
}

export interface SpaceQuotaInfo {
  spaceId: string;
  limits: SpaceQuotaLimits;
  /** 本级 + 全部后代子空间的合计用量 */
  usage: SpaceQuotaUsage;
  /** 祖先空间上仍生效的配额（根知识库配额会覆盖整棵子树） */
  inherited: {
    spaceId: string;
    spaceName: string;
    limits: SpaceQuotaLimits;
    usage: SpaceQuotaUsage;
  }[];
}

interface QuotaRow {
  space_id: string;
  max_pages: number | null;
  max_bytes: number | null;
}

function normalizeLimit(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function mapQuotaRow(row: QuotaRow | undefined): SpaceQuotaLimits {
  return {
    maxPages: row?.max_pages ?? null,
    maxBytes: row?.max_bytes ?? null,
  };
}

function isUnlimited(limits: SpaceQuotaLimits) {
  return limits.maxPages === null && limits.maxBytes === null;
}

function chunk<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += SQL_VAR_CHUNK) out.push(list.slice(i, i + SQL_VAR_CHUNK));
  return out;
}

/** 空间自身 + 全部后代子空间的 id（这些空间的文档都算在该空间的配额里） */
function subtreeSpaceIds(spaceId: string, spaces = getSpacesMap()): string[] {
  const ids = [spaceId];
  let grew = true;
  while (grew) {
    grew = false;
    for (const space of spaces.values()) {
      if (space.parentId && ids.includes(space.parentId) && !ids.includes(space.id)) {
        ids.push(space.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** 祖先链（由近到远，不含自身） */
function ancestorSpaceIds(spaceId: string, spaces = getSpacesMap()): string[] {
  const ids: string[] = [];
  let cursor = spaces.get(spaceId)?.parentId ?? null;
  const guard = new Set<string>([spaceId]);
  while (cursor && !guard.has(cursor)) {
    guard.add(cursor);
    ids.push(cursor);
    cursor = spaces.get(cursor)?.parentId ?? null;
  }
  return ids;
}

/**
 * 统计若干空间下的文档数与正文总字节数（分批查询，避免 IN 参数超限）。
 * 只统计需要的字段：正文总字节要读 content（开销大），只设了文档数配额时不查它。
 */
export function computeSpaceUsage(
  spaceIds: string[],
  fields: { pages?: boolean; bytes?: boolean } = { pages: true, bytes: true }
): SpaceQuotaUsage {
  if (!spaceIds.length) return { pages: 0, bytes: 0 };
  const wantPages = fields.pages !== false;
  const wantBytes = fields.bytes !== false;
  if (!wantPages && !wantBytes) return { pages: 0, bytes: 0 };

  const select = wantPages
    ? wantBytes
      ? `COUNT(*) AS pages, COALESCE(SUM(length(CAST(content AS BLOB))), 0) AS bytes`
      : `COUNT(*) AS pages, 0 AS bytes`
    : `0 AS pages, COALESCE(SUM(length(CAST(content AS BLOB))), 0) AS bytes`;

  let pages = 0;
  let bytes = 0;
  for (const ids of chunk(spaceIds)) {
    const row = db
      .prepare(
        `SELECT ${select}
         FROM pages
         WHERE space_id IN (${ids.map(() => '?').join(',')})`
      )
      .get(...ids) as { pages: number; bytes: number };
    pages += Number(row?.pages ?? 0);
    bytes += Number(row?.bytes ?? 0);
  }
  return { pages, bytes };
}

export function getSpaceQuota(spaceId: string): SpaceQuotaLimits {
  const row = db.prepare('SELECT * FROM space_quotas WHERE space_id = ?').get(spaceId) as
    | QuotaRow
    | undefined;
  return mapQuotaRow(row);
}

/** 配额 + 本级用量 + 祖先配额（前端弹窗、超限校验都用它） */
export function getSpaceQuotaInfo(spaceId: string): SpaceQuotaInfo {
  // 一次读入空间树并复用：避免每个祖先都重读一遍 spaces 全表
  const spaces = getSpacesMap();
  const limits = getSpaceQuota(spaceId);
  const usage = computeSpaceUsage(subtreeSpaceIds(spaceId, spaces));
  const inherited = ancestorSpaceIds(spaceId, spaces)
    .map((ancestorId) => ({
      spaceId: ancestorId,
      spaceName: spaces.get(ancestorId)?.name ?? ancestorId,
      limits: getSpaceQuota(ancestorId),
      usage: computeSpaceUsage(subtreeSpaceIds(ancestorId, spaces)),
    }))
    .filter((item) => !isUnlimited(item.limits));
  return { spaceId, limits, usage, inherited };
}

/** 设置配额；两项都为空表示取消配额（回到不限） */
export function setSpaceQuota(
  spaceId: string,
  input: { maxPages?: unknown; maxBytes?: unknown },
  userId: string
) {
  const maxPages = normalizeLimit(input.maxPages);
  const maxBytes = normalizeLimit(input.maxBytes);
  if (maxPages === null && maxBytes === null) {
    db.prepare('DELETE FROM space_quotas WHERE space_id = ?').run(spaceId);
    return { maxPages: null, maxBytes: null };
  }
  db.prepare(
    `INSERT INTO space_quotas (space_id, max_pages, max_bytes, updated_at, updated_by)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(space_id) DO UPDATE SET
       max_pages = excluded.max_pages,
       max_bytes = excluded.max_bytes,
       updated_at = excluded.updated_at,
       updated_by = excluded.updated_by`
  ).run(spaceId, maxPages, maxBytes, new Date().toISOString(), userId);
  return { maxPages, maxBytes };
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

/**
 * 校验写入是否会超出配额：检查目标空间自身与全部祖先空间的配额。
 * 超出时抛错（status=403），由调用方转成响应。
 */
export function assertSpaceQuota(
  spaceId: string,
  delta: { pages?: number; bytes?: number } = {}
) {
  const deltaPages = Math.max(0, Math.floor(delta.pages ?? 0));
  const deltaBytes = Math.max(0, Math.floor(delta.bytes ?? 0));
  if (!deltaPages && !deltaBytes) return;

  const spaces = getSpacesMap();
  const targets = [spaceId, ...ancestorSpaceIds(spaceId, spaces)];
  for (const targetId of targets) {
    const limits = getSpaceQuota(targetId);
    if (isUnlimited(limits)) continue;
    // 只查有上限的那一项：只设了文档数配额时不必扫描正文算总字节
    const usage = computeSpaceUsage(subtreeSpaceIds(targetId, spaces), {
      pages: limits.maxPages !== null,
      bytes: limits.maxBytes !== null,
    });
    const name = spaces.get(targetId)?.name ?? targetId;
    if (limits.maxPages !== null && usage.pages + deltaPages > limits.maxPages) {
      throw Object.assign(
        new Error(
          `空间「${name}」文档数配额不足：已用 ${usage.pages}/${limits.maxPages} 篇，本次操作还需 ${deltaPages} 篇。请删除部分文档或联系管理员调整配额。`
        ),
        { status: 403 }
      );
    }
    if (limits.maxBytes !== null && usage.bytes + deltaBytes > limits.maxBytes) {
      throw Object.assign(
        new Error(
          `空间「${name}」存储配额不足：已用 ${formatBytes(usage.bytes)}/${formatBytes(
            limits.maxBytes
          )}，本次操作还需 ${formatBytes(deltaBytes)}。请清理内容或联系管理员调整配额。`
        ),
        { status: 403 }
      );
    }
  }
}

/**
 * 路由里的统一用法：超限则直接回 403 并返回 false，调用方 `if (!ensure...) return;`
 */
export function ensureSpaceQuota(
  res: Response,
  spaceId: string,
  delta: { pages?: number; bytes?: number } = {}
): boolean {
  try {
    assertSpaceQuota(spaceId, delta);
    return true;
  } catch (e) {
    const err = e as Error & { status?: number };
    res.status(err.status ?? 403).json({ error: err.message });
    return false;
  }
}
