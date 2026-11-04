export type ActivityTargetType = 'activity' | 'series';
export type ActivityState = 'deadline' | 'ongoing' | 'upcoming' | 'ended' | 'archived';

export interface ActivityAwards {
  national: number;
  provincial: number;
  school: number;
  summary: string;
}

export interface ActivityLink {
  label: string;
  url: string;
}

export interface ParsedActivity {
  isActivity: boolean;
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

export interface ActivityDto {
  id: string;
  seriesId: string;
  seriesName: string;
  title: string;
  aliases: string[];
  summary: string;
  startsAt: string | null;
  endsAt: string | null;
  editionYear: number | null;
  typicalMonth: number | null;
  editionCount: number;
  awards: ActivityAwards;
  links: ActivityLink[];
  state: ActivityState;
  timeLabel: string;
  comments: number;
  heat: 0 | 1 | 2;
  favorited: boolean;
  reminderSubscribed: boolean;
  editedAt: string | null;
  createdAt: string;
}

export interface SeriesDto {
  id: string;
  name: string;
  aliases: string[];
  typicalMonth: number | null;
  editions: ActivityDto[];
  comments: number;
  heat: 0 | 1 | 2;
  favorited: boolean;
  createdAt: string;
}

export const EMPTY_AWARDS: ActivityAwards = { national: 0, provincial: 0, school: 0, summary: '' };

export function activityState(startsAt: string | null, endsAt: string | null, now = new Date()): ActivityState {
  const time = now.getTime();
  const start = startsAt ? Date.parse(startsAt) : Number.NaN;
  const explicitEnd = endsAt ? Date.parse(endsAt) : Number.NaN;
  const end = Number.isFinite(explicitEnd) ? explicitEnd : start;
  if (Number.isFinite(end) && time >= end + 30 * 86400000) return 'archived';
  if (Number.isFinite(end) && time >= end) return 'ended';
  if (Number.isFinite(end) && end - time <= 7 * 86400000) return 'deadline';
  if (Number.isFinite(start) && time < start) return 'upcoming';
  return 'ongoing';
}

export function activityTimeLabel(state: ActivityState, startsAt: string | null, endsAt: string | null, now = new Date()): string {
  if (state === 'ended' || state === 'archived') return '已截止';
  const starting = state === 'upcoming' || (state === 'deadline' && !endsAt);
  const target = starting ? startsAt : endsAt ?? startsAt;
  if (!target || !Number.isFinite(Date.parse(target))) return '时间待定';
  const milliseconds = Date.parse(target) - now.getTime();
  const prefix = starting ? '距开始' : '剩';
  if (milliseconds < 86400000) return `${prefix} ${Math.max(1, Math.ceil(milliseconds / 3600000))} 小时`;
  return `${prefix} ${Math.max(1, Math.ceil(milliseconds / 86400000))} 天`;
}

export function heatLevel(comments: number): 0 | 1 | 2 {
  if (comments >= 5) return 2;
  return comments >= 3 ? 1 : 0;
}
