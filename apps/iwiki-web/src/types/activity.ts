export type ActivityState = 'deadline' | 'ongoing' | 'upcoming' | 'ended' | 'archived';
export type ActivityTargetType = 'activity' | 'series';

export interface ActivityAwards {
  national: number;
  provincial: number;
  school: number;
  summary: string;
}

export interface ActivityLink { label: string; url: string }

export interface Activity {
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

export interface ActivitySeries {
  id: string;
  name: string;
  aliases: string[];
  typicalMonth: number | null;
  editions: Activity[];
  comments: number;
  heat: 0 | 1 | 2;
  favorited: boolean;
  createdAt: string;
}

export interface ActivityComment {
  id: string;
  parentId: string | null;
  content: string;
  createdAt: string;
  user: { id: string; name: string; avatarUrl?: string };
}

export type FavoriteItem =
  | { targetType: 'activity'; favoritedAt: string; activity: Activity }
  | { targetType: 'series'; favoritedAt: string; series: ActivitySeries };
