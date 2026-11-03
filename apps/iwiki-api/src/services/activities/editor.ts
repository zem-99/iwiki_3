import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ActivityAwards, ActivityLink } from './contracts.js';
import { getActivity } from './service.js';

export interface ActivityEditInput {
  title: string;
  seriesName: string;
  aliases: string[];
  startsAt: string | null;
  endsAt: string | null;
  editionYear: number | null;
  typicalMonth: number | null;
  summary: string;
  awards: ActivityAwards;
  links: ActivityLink[];
}

function dateValue(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value);
  if (!Number.isFinite(Date.parse(text))) throw Object.assign(new Error(`${label}格式无效`), { status: 400 });
  return new Date(text).toISOString();
}

function countValue(value: unknown): number {
  return Math.max(0, Math.min(9999, Math.floor(Number(value)) || 0));
}

export function updateActivity(
  db: Database.Database,
  options: { organizationId: string; editorId: string; activityId: string; input: ActivityEditInput },
) {
  const { input } = options;
  const title = input.title.trim();
  const seriesName = input.seriesName.trim();
  if (!title || !seriesName) throw Object.assign(new Error('活动标题和系列名称不能为空'), { status: 400 });
  const startsAt = dateValue(input.startsAt, '开始时间');
  const endsAt = dateValue(input.endsAt, '截止时间');
  if (startsAt && endsAt && Date.parse(startsAt) > Date.parse(endsAt)) throw Object.assign(new Error('截止时间不能早于开始时间'), { status: 400 });
  const typicalMonth = input.typicalMonth === null ? null : Number(input.typicalMonth);
  if (typicalMonth !== null && (!Number.isInteger(typicalMonth) || typicalMonth < 1 || typicalMonth > 12)) throw Object.assign(new Error('通常开启月份无效'), { status: 400 });
  const editionYear = input.editionYear === null ? null : Number(input.editionYear);
  if (editionYear !== null && (!Number.isInteger(editionYear) || editionYear < 2000 || editionYear > 2200)) throw Object.assign(new Error('届次年份无效'), { status: 400 });
  const aliases = input.aliases.map((item) => String(item).trim()).filter(Boolean).slice(0, 30);
  const links = input.links.slice(0, 20).map((link) => ({ label: String(link.label).trim().slice(0, 100) || '相关链接', url: String(link.url).trim() }));
  if (links.some((link) => !/^https?:\/\//i.test(link.url))) throw Object.assign(new Error('相关链接仅支持 HTTP/HTTPS 地址'), { status: 400 });
  const awards: ActivityAwards = {
    national: countValue(input.awards.national), provincial: countValue(input.awards.provincial), school: countValue(input.awards.school), summary: String(input.awards.summary ?? '').trim(),
  };
  const now = new Date().toISOString();
  db.transaction(() => {
    const existing = db.prepare('SELECT a.*,s.name AS series_name,s.aliases_json AS series_aliases,s.typical_month FROM activities a JOIN activity_series s ON s.id=a.series_id WHERE a.organization_id=? AND a.id=?')
      .get(options.organizationId, options.activityId) as Record<string, unknown> | undefined;
    if (!existing) throw Object.assign(new Error('活动不存在'), { status: 404 });
    db.prepare('INSERT INTO activity_edit_history(id,activity_id,editor_id,snapshot_json,created_at) VALUES(?,?,?,?,?)')
      .run(randomUUID(), options.activityId, options.editorId, JSON.stringify(existing), now);
    db.prepare('UPDATE activity_series SET name=?,aliases_json=?,typical_month=?,updated_at=? WHERE id=?')
      .run(seriesName, JSON.stringify(aliases), typicalMonth, now, existing.series_id);
    db.prepare(`UPDATE activities SET title=?,aliases_json=?,summary=?,starts_at=?,ends_at=?,edition_year=?,awards_json=?,links_json=?,edited_by=?,edited_at=?,updated_at=? WHERE id=?`)
      .run(title, JSON.stringify(aliases), input.summary.trim(), startsAt, endsAt, editionYear, JSON.stringify(awards), JSON.stringify(links), options.editorId, now, now, options.activityId);
  })();
  return getActivity(db, options.organizationId, options.editorId, options.activityId)!;
}

export function listActivityEditHistory(db: Database.Database, organizationId: string, activityId: string) {
  if (!db.prepare('SELECT 1 FROM activities WHERE organization_id=? AND id=?').get(organizationId, activityId)) throw Object.assign(new Error('活动不存在'), { status: 404 });
  return db.prepare(`SELECT h.id,h.snapshot_json,h.created_at,u.id AS editor_id,u.name AS editor_name
    FROM activity_edit_history h LEFT JOIN users u ON u.id=h.editor_id WHERE h.activity_id=? ORDER BY h.created_at DESC`).all(activityId).map((row) => {
    const item = row as { id: string; snapshot_json: string; created_at: string; editor_id: string | null; editor_name: string | null };
    return { id: item.id, createdAt: item.created_at, editor: item.editor_id ? { id: item.editor_id, name: item.editor_name } : null, snapshot: JSON.parse(item.snapshot_json) };
  });
}
