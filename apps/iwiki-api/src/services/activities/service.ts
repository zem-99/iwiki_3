import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  activityState,
  activityTimeLabel,
  EMPTY_AWARDS,
  heatLevel,
  type ActivityAwards,
  type ActivityDto,
  type ActivityState,
  type ActivityTargetType,
  type SeriesDto,
} from './contracts.js';

interface ActivityRow {
  id: string;
  organization_id: string;
  series_id: string;
  title: string;
  aliases_json: string;
  summary: string;
  starts_at: string | null;
  ends_at: string | null;
  edition_year: number | null;
  awards_json: string;
  links_json: string;
  created_at: string;
  series_name: string;
  typical_month: number | null;
  comment_count: number;
  edition_count: number;
  favorited_at: string | null;
  reminder_subscribed: number | null;
}

interface SeriesRow {
  id: string;
  organization_id: string;
  name: string;
  aliases_json: string;
  typical_month: number | null;
  created_at: string;
  comment_count: number;
  favorited_at: string | null;
}

function json<T>(value: string, fallback: T): T {
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function query(userId: string): string {
  return `
    SELECT a.*, s.name AS series_name, s.typical_month,
      (SELECT COUNT(*) FROM activity_comments c WHERE c.target_type='activity' AND c.target_id=a.id) AS comment_count,
      (SELECT COUNT(*) FROM activities editions WHERE editions.series_id=a.series_id AND editions.id<>a.id) AS edition_count,
      (SELECT f.created_at FROM activity_favorites f WHERE f.user_id=${userId} AND f.target_type='activity' AND f.target_id=a.id) AS favorited_at,
      (SELECT 1 FROM activity_reminders r WHERE r.user_id=${userId} AND r.activity_id=a.id) AS reminder_subscribed
    FROM activities a JOIN activity_series s ON s.id=a.series_id
  `;
}

function mapActivity(row: ActivityRow, now: Date): ActivityDto {
  const state = activityState(row.starts_at, row.ends_at, now);
  const comments = Number(row.comment_count) || 0;
  return {
    id: row.id,
    seriesId: row.series_id,
    seriesName: row.series_name,
    title: row.title,
    aliases: json<string[]>(row.aliases_json, []),
    summary: row.summary,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    editionYear: row.edition_year,
    typicalMonth: row.typical_month,
    editionCount: Number(row.edition_count) || 0,
    awards: json<ActivityAwards>(row.awards_json, { ...EMPTY_AWARDS }),
    links: json(row.links_json, []),
    state,
    timeLabel: activityTimeLabel(state, row.starts_at, row.ends_at, now),
    comments,
    heat: heatLevel(comments),
    favorited: row.favorited_at !== null,
    reminderSubscribed: row.reminder_subscribed === 1,
    editedAt: (row as ActivityRow & { edited_at: string | null }).edited_at ?? null,
    createdAt: row.created_at,
  };
}

function activityRows(db: Database.Database, organizationId: string, userId: string): ActivityRow[] {
  return db.prepare(`${query('?')} WHERE a.organization_id=?`).all(userId, userId, organizationId) as ActivityRow[];
}

function matchesActivity(activity: ActivityDto, keyword: string): boolean {
  if (!keyword) return true;
  const haystack = [activity.title, activity.seriesName, activity.summary, activity.editionYear, ...activity.aliases]
    .filter(Boolean).join(' ').toLowerCase();
  return haystack.includes(keyword);
}

function compareActivities(a: ActivityDto, b: ActivityDto): number {
  const order: Record<ActivityState, number> = { deadline: 0, ongoing: 1, upcoming: 2, ended: 3, archived: 4 };
  if (order[a.state] !== order[b.state]) return order[a.state] - order[b.state];
  if (a.state === 'upcoming') return (Date.parse(a.startsAt ?? '') || Number.MAX_SAFE_INTEGER) - (Date.parse(b.startsAt ?? '') || Number.MAX_SAFE_INTEGER);
  if (a.state === 'ended' || a.state === 'archived') return (Date.parse(b.endsAt ?? '') || 0) - (Date.parse(a.endsAt ?? '') || 0);
  return (Date.parse(a.endsAt ?? '') || Number.MAX_SAFE_INTEGER) - (Date.parse(b.endsAt ?? '') || Number.MAX_SAFE_INTEGER);
}

export function listActivities(
  db: Database.Database,
  options: { organizationId: string; userId: string; q?: string; state?: string; offset?: number; limit?: number; now?: Date },
) {
  const now = options.now ?? new Date();
  const keyword = options.q?.trim().toLowerCase() ?? '';
  const all = activityRows(db, options.organizationId, options.userId).map((row) => mapActivity(row, now));
  const visible = all.filter((item) => item.state !== 'archived');
  const counts = {
    total: visible.length,
    deadline: visible.filter((item) => item.state === 'deadline').length,
    ongoing: visible.filter((item) => item.state === 'ongoing').length,
    upcoming: visible.filter((item) => item.state === 'upcoming').length,
    ended: visible.filter((item) => item.state === 'ended').length,
  };
  const filtered = visible.filter((item) => matchesActivity(item, keyword))
    .filter((item) => !options.state || options.state === 'all' || item.state === options.state)
    .sort(compareActivities);
  const offset = Math.max(0, options.offset ?? 0);
  const limit = Math.min(50, Math.max(1, options.limit ?? 20));
  return { items: filtered.slice(offset, offset + limit), total: filtered.length, counts };
}

function seriesRows(db: Database.Database, organizationId: string, userId: string): SeriesRow[] {
  return db.prepare(`
    SELECT s.*,
      (SELECT COUNT(*) FROM activity_comments c WHERE c.target_type='series' AND c.target_id=s.id) AS comment_count,
      (SELECT f.created_at FROM activity_favorites f WHERE f.user_id=? AND f.target_type='series' AND f.target_id=s.id) AS favorited_at
    FROM activity_series s WHERE s.organization_id=?
  `).all(userId, organizationId) as SeriesRow[];
}

function mapSeries(row: SeriesRow, editions: ActivityDto[]): SeriesDto {
  const comments = Number(row.comment_count) || 0;
  return {
    id: row.id,
    name: row.name,
    aliases: json<string[]>(row.aliases_json, []),
    typicalMonth: row.typical_month,
    editions: editions.sort((a, b) => (b.editionYear ?? 0) - (a.editionYear ?? 0) || b.createdAt.localeCompare(a.createdAt)),
    comments,
    heat: heatLevel(comments),
    favorited: row.favorited_at !== null,
    createdAt: row.created_at,
  };
}

function matchesSeries(series: SeriesDto, keyword: string): boolean {
  if (!keyword) return true;
  const years = series.editions.map((item) => String(item.editionYear ?? ''));
  const haystack = [series.name, ...series.aliases, ...years, ...series.editions.map((item) => item.summary)].join(' ').toLowerCase();
  return haystack.includes(keyword);
}

export function listSeries(
  db: Database.Database,
  options: { organizationId: string; userId: string; q?: string; offset?: number; limit?: number; now?: Date },
) {
  const now = options.now ?? new Date();
  const activities = activityRows(db, options.organizationId, options.userId).map((row) => mapActivity(row, now));
  const all = seriesRows(db, options.organizationId, options.userId)
    .map((row) => mapSeries(row, activities.filter((activity) => activity.seriesId === row.id)))
    .filter((series) => series.editions.length > 0);
  const keyword = options.q?.trim().toLowerCase() ?? '';
  const currentMonth = now.getMonth() + 1;
  const filtered = all.filter((series) => matchesSeries(series, keyword)).sort((a, b) => {
    const aMonth = a.typicalMonth ?? a.editions[0]?.typicalMonth ?? 13;
    const bMonth = b.typicalMonth ?? b.editions[0]?.typicalMonth ?? 13;
    return ((aMonth - currentMonth + 12) % 12) - ((bMonth - currentMonth + 12) % 12) || a.name.localeCompare(b.name, 'zh-CN');
  });
  const offset = Math.max(0, options.offset ?? 0);
  const limit = Math.min(50, Math.max(1, options.limit ?? 20));
  return { items: filtered.slice(offset, offset + limit), total: filtered.length };
}

export function getActivity(db: Database.Database, organizationId: string, userId: string, id: string, now = new Date()): ActivityDto | undefined {
  const row = db.prepare(`${query('?')} WHERE a.organization_id=? AND a.id=?`).get(userId, userId, organizationId, id) as ActivityRow | undefined;
  return row ? mapActivity(row, now) : undefined;
}

export function getSeries(db: Database.Database, organizationId: string, userId: string, id: string, now = new Date()): SeriesDto | undefined {
  const row = seriesRows(db, organizationId, userId).find((item) => item.id === id);
  if (!row) return undefined;
  const editions = activityRows(db, organizationId, userId).filter((activity) => activity.series_id === id).map((activity) => mapActivity(activity, now));
  return mapSeries(row, editions);
}

function targetExists(db: Database.Database, organizationId: string, type: ActivityTargetType, id: string): boolean {
  const table = type === 'activity' ? 'activities' : 'activity_series';
  return Boolean(db.prepare(`SELECT 1 FROM ${table} WHERE organization_id=? AND id=?`).get(organizationId, id));
}

export function setFavorite(
  db: Database.Database,
  options: { organizationId: string; userId: string; targetType: ActivityTargetType; targetId: string; favorite: boolean },
): { favorited: boolean; favoritedAt: string | null } {
  if (!targetExists(db, options.organizationId, options.targetType, options.targetId)) throw Object.assign(new Error('内容不存在'), { status: 404 });
  if (!options.favorite) {
    db.prepare('DELETE FROM activity_favorites WHERE user_id=? AND target_type=? AND target_id=?').run(options.userId, options.targetType, options.targetId);
    return { favorited: false, favoritedAt: null };
  }
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO activity_favorites(user_id,target_type,target_id,created_at) VALUES(?,?,?,?)
    ON CONFLICT(user_id,target_type,target_id) DO NOTHING`).run(options.userId, options.targetType, options.targetId, now);
  const row = db.prepare('SELECT created_at FROM activity_favorites WHERE user_id=? AND target_type=? AND target_id=?')
    .get(options.userId, options.targetType, options.targetId) as { created_at: string };
  return { favorited: true, favoritedAt: row.created_at };
}

export function listFavorites(db: Database.Database, organizationId: string, userId: string, q = '', now = new Date()) {
  const rows = db.prepare('SELECT target_type,target_id,created_at FROM activity_favorites WHERE user_id=? ORDER BY created_at DESC').all(userId) as Array<{ target_type: ActivityTargetType; target_id: string; created_at: string }>;
  type FavoriteItem =
    | { targetType: 'activity'; favoritedAt: string; activity: ActivityDto }
    | { targetType: 'series'; favoritedAt: string; series: SeriesDto };
  const items = rows.flatMap<FavoriteItem>((row) => {
    if (row.target_type === 'activity') {
      const activity = getActivity(db, organizationId, userId, row.target_id, now);
      return activity && matchesActivity(activity, q.trim().toLowerCase()) ? [{ targetType: 'activity' as const, favoritedAt: row.created_at, activity }] : [];
    }
    const series = getSeries(db, organizationId, userId, row.target_id, now);
    return series && matchesSeries(series, q.trim().toLowerCase()) ? [{ targetType: 'series' as const, favoritedAt: row.created_at, series }] : [];
  });
  return { items, total: items.length };
}

export function listComments(db: Database.Database, organizationId: string, targetType: ActivityTargetType, targetId: string) {
  if (!targetExists(db, organizationId, targetType, targetId)) throw Object.assign(new Error('内容不存在'), { status: 404 });
  return db.prepare(`
    SELECT c.id,c.parent_id,c.content,c.created_at,u.id AS user_id,u.name AS user_name,u.avatar_url AS user_avatar_url
    FROM activity_comments c JOIN users u ON u.id=c.user_id
    WHERE c.organization_id=? AND c.target_type=? AND c.target_id=?
    ORDER BY c.created_at ASC
  `).all(organizationId, targetType, targetId).map((row) => {
    const item = row as { id: string; parent_id: string | null; content: string; created_at: string; user_id: string; user_name: string; user_avatar_url: string | null };
    return { id: item.id, parentId: item.parent_id, content: item.content, createdAt: item.created_at, user: { id: item.user_id, name: item.user_name, avatarUrl: item.user_avatar_url?.trim() || undefined } };
  });
}

export function addComment(
  db: Database.Database,
  options: { organizationId: string; userId: string; targetType: ActivityTargetType; targetId: string; parentId?: string | null; content: string },
) {
  if (!targetExists(db, options.organizationId, options.targetType, options.targetId)) throw Object.assign(new Error('内容不存在'), { status: 404 });
  const content = options.content.trim();
  if (!content) throw Object.assign(new Error('评论内容不能为空'), { status: 400 });
  if (content.length > 8000) throw Object.assign(new Error('评论不能超过 8000 字'), { status: 400 });
  let parentId: string | null = null;
  let parentUserId: string | null = null;
  if (options.parentId) {
    const parent = db.prepare('SELECT id,parent_id,user_id FROM activity_comments WHERE id=? AND organization_id=? AND target_type=? AND target_id=?')
      .get(options.parentId, options.organizationId, options.targetType, options.targetId) as { id: string; parent_id: string | null; user_id: string } | undefined;
    if (!parent) throw Object.assign(new Error('被回复的评论不存在'), { status: 404 });
    if (parent.parent_id) throw Object.assign(new Error('只支持两级评论'), { status: 400 });
    parentId = parent.id;
    parentUserId = parent.user_id;
  }
  const id = randomUUID();
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare('INSERT INTO activity_comments(id,organization_id,target_type,target_id,user_id,parent_id,content,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(id, options.organizationId, options.targetType, options.targetId, options.userId, parentId, content, now);
    if (!parentUserId || parentUserId === options.userId) return;
    const replier = db.prepare('SELECT name FROM users WHERE id=?').get(options.userId) as { name: string };
    const target = options.targetType === 'activity'
      ? db.prepare('SELECT title AS name FROM activities WHERE id=?').get(options.targetId) as { name: string }
      : db.prepare('SELECT name FROM activity_series WHERE id=?').get(options.targetId) as { name: string };
    const path = options.targetType === 'activity' ? `/flows/activities/${options.targetId}` : `/flows/series/${options.targetId}`;
    db.prepare(`INSERT INTO notifications(id,user_id,type,title,content,related_id,related_type,is_read,created_at,metadata)
      VALUES(?,?,?,?,?,?,?,0,?,?)`).run(randomUUID(), parentUserId, 'activity_comment_reply', `${replier.name} 回复了你的评论`, `${target.name}：${content.slice(0, 200)}`, options.targetId, options.targetType, now, JSON.stringify({ path }));
  })();
  return listComments(db, options.organizationId, options.targetType, options.targetId).find((item) => item.id === id)!;
}

export function setReminder(db: Database.Database, organizationId: string, userId: string, activityId: string, subscribed: boolean) {
  const activity = getActivity(db, organizationId, userId, activityId);
  if (!activity) throw Object.assign(new Error('活动不存在'), { status: 404 });
  if (!subscribed) {
    db.prepare('DELETE FROM activity_reminders WHERE user_id=? AND activity_id=?').run(userId, activityId);
    return { subscribed: false };
  }
  if (activity.state !== 'upcoming' || !activity.startsAt) throw Object.assign(new Error('只有尚未开始且时间确定的活动可以订阅提醒'), { status: 400 });
  db.prepare('INSERT INTO activity_reminders(user_id,activity_id,created_at) VALUES(?,?,?) ON CONFLICT(user_id,activity_id) DO NOTHING')
    .run(userId, activityId, new Date().toISOString());
  return { subscribed: true };
}

export function runDueActivityReminders(db: Database.Database, now = new Date()): number {
  const rows = db.prepare(`
    SELECT r.user_id,r.activity_id,a.title FROM activity_reminders r
    JOIN activities a ON a.id=r.activity_id
    WHERE r.notified_at IS NULL AND a.starts_at IS NOT NULL AND a.starts_at<=?
  `).all(now.toISOString()) as Array<{ user_id: string; activity_id: string; title: string }>;
  const timestamp = now.toISOString();
  const insert = db.prepare(`INSERT INTO notifications(id,user_id,type,title,content,related_id,related_type,is_read,created_at,metadata)
    VALUES(?,?,?,?,?,?,?,0,?,?) ON CONFLICT(id) DO NOTHING`);
  const mark = db.prepare('UPDATE activity_reminders SET notified_at=? WHERE user_id=? AND activity_id=? AND notified_at IS NULL');
  const transaction = db.transaction(() => {
    let sent = 0;
    for (const row of rows) {
      if (mark.run(timestamp, row.user_id, row.activity_id).changes !== 1) continue;
      insert.run(randomUUID(), row.user_id, 'activity_start', `${row.title}已开始`, '你订阅的活动已开始，可前往流程与通知查看。', row.activity_id, 'activity', timestamp, JSON.stringify({ path: `/flows/activities/${row.activity_id}` }));
      sent += 1;
    }
    return sent;
  });
  return transaction();
}
