import type Database from 'better-sqlite3';

export type ResearchMeetingItem = {
  id: string;
  title: string;
  groupName: string;
  subgroupName: string;
  professorName: string;
  weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  startTime: string;
  endTime: string;
  timezone: string;
  meetingMode: 'online' | 'offline' | 'hybrid';
  location: string;
  meetingCode: string;
  joinUrl: string;
  joinNote: string;
  audienceNote: string;
  validFrom: string;
  validUntil: string | null;
};

type MeetingRow = {
  id: string;
  title: string;
  group_name: string;
  subgroup_name: string;
  professor_name: string;
  weekday: number;
  start_time: string;
  end_time: string;
  timezone: string;
  meeting_mode: ResearchMeetingItem['meetingMode'];
  location: string;
  meeting_code: string;
  join_url: string;
  join_note: string;
  audience_note: string;
  valid_from: string;
  valid_until: string | null;
};

function mapMeeting(row: MeetingRow): ResearchMeetingItem {
  return {
    id: row.id,
    title: row.title,
    groupName: row.group_name,
    subgroupName: row.subgroup_name,
    professorName: row.professor_name,
    weekday: row.weekday as ResearchMeetingItem['weekday'],
    startTime: row.start_time,
    endTime: row.end_time,
    timezone: row.timezone,
    meetingMode: row.meeting_mode,
    location: row.location,
    meetingCode: row.meeting_code,
    joinUrl: row.join_url,
    joinNote: row.join_note,
    audienceNote: row.audience_note,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
  };
}

export function initResearchMeetingSchema(database: Database.Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS research_meetings (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      group_name TEXT NOT NULL,
      subgroup_name TEXT NOT NULL DEFAULT '',
      professor_name TEXT NOT NULL DEFAULT '',
      weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
      meeting_mode TEXT NOT NULL DEFAULT 'online' CHECK (meeting_mode IN ('online', 'offline', 'hybrid')),
      location TEXT NOT NULL DEFAULT '',
      meeting_code TEXT NOT NULL DEFAULT '',
      join_url TEXT NOT NULL DEFAULT '',
      join_note TEXT NOT NULL DEFAULT '',
      audience_note TEXT NOT NULL DEFAULT '',
      valid_from TEXT NOT NULL,
      valid_until TEXT,
      is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_research_meetings_public
      ON research_meetings(status, is_public, valid_from);
  `);

  // One-time delivery of the audited branch source records. Admin-curated rows survive restarts.
  const count = database.prepare('SELECT COUNT(*) AS count FROM research_meetings').get() as { count: number };
  if (count.count > 0) return;

  const now = new Date().toISOString();
  const insert = database.prepare(`
    INSERT INTO research_meetings
      (id, title, group_name, subgroup_name, professor_name, weekday, start_time, end_time,
       timezone, meeting_mode, location, meeting_code, join_url, join_note, audience_note,
       valid_from, valid_until, is_public, status, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', ?, ?, ?)
  `);
  insert.run(
    'meeting-wu-2026-autumn-plenary', '26秋季 第一次大组会', '吴嘉婧课题组', '大组会', '吴嘉婧',
    4, '15:00', '16:30', 'Asia/Shanghai', 'online', '钉钉', '992 762 574',
    'https://meeting.dingtalk.com/j/WNY7dJRF5EW', '可通过浏览器直接入会，无需下载钉钉。',
    '公开线上旁听', '2026-09-17', '2027-01-31', 1, now, now,
  );
  insert.run(
    'meeting-smart-service-2026-autumn', '2026秋季学期 智能服务小分队组会', '吴嘉婧课题组',
    '智能服务小分队', '汪冉冉 · 吴嘉婧', 1, '10:00', '11:00', 'Asia/Shanghai', 'online',
    '钉钉', '117255003', 'https://meeting.dingtalk.com/j/kLAIJCte8qb',
    '由博士后汪冉冉带领，吴嘉婧教授参加。', '公开线上旁听', '2026-10-12', '2027-01-11', 2, now, now,
  );
}

export function listPublicResearchMeetings(database: Database.Database): ResearchMeetingItem[] {
  const today = new Date().toISOString().slice(0, 10);
  const rows = database.prepare(`
    SELECT id, title, group_name, subgroup_name, professor_name, weekday, start_time, end_time,
           timezone, meeting_mode, location, meeting_code, join_url, join_note, audience_note,
           valid_from, valid_until
    FROM research_meetings
    WHERE status = 'active' AND is_public = 1
      AND (valid_until IS NULL OR valid_until >= ?)
    ORDER BY valid_from, sort_order, weekday, start_time, id
  `).all(today) as MeetingRow[];
  return rows.map(mapMeeting);
}
