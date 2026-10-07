import type { MeetingScheduleDto } from '@/types/research-space';

const WEEKDAYS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
const ICAL_WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

function datePartsInTimezone(now: Date, timezone: string) {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
    });
  }
  const parts = formatter.formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(value('weekday')) + 1;
  return { date: `${value('year')}-${value('month')}-${value('day')}`, weekday };
}

export function isPublicMeetingCurrent(meeting: MeetingScheduleDto, today = new Date().toISOString().slice(0, 10)) {
  return meeting.status === 'active'
    && meeting.isPublic
    && (!meeting.validFrom || meeting.validFrom <= today)
    && (!meeting.validUntil || meeting.validUntil >= today);
}

/**
 * 橱窗展示口径：未结束的公开组会就要展示——已经开始的（进行中）与
 * 尚未到 validFrom 的（即将开始）都算；只有过期（validUntil < today）
 * 或停用/非公开的才隐藏。「今天」页签仍用 isPublicMeetingCurrent。
 */
export function isPublicMeetingVisible(meeting: MeetingScheduleDto, today = new Date().toISOString().slice(0, 10)) {
  return meeting.status === 'active'
    && meeting.isPublic
    && (!meeting.validUntil || meeting.validUntil >= today);
}

/** 未到 validFrom 的排期属于「即将开始」，用于卡片角标 */
export function isMeetingUpcoming(meeting: MeetingScheduleDto, today = new Date().toISOString().slice(0, 10)) {
  return Boolean(meeting.validFrom) && meeting.validFrom! > today;
}

export function meetingTimeLabel(meeting: MeetingScheduleDto) {
  return `${WEEKDAYS[meeting.weekday - 1]} ${meeting.startTime}–${meeting.endTime}`;
}

export function meetingModeLabel(mode: MeetingScheduleDto['meetingMode']) {
  return { online: '线上', offline: '线下', hybrid: '线上 / 线下' }[mode];
}

export function meetingAccessLabel(meeting: MeetingScheduleDto) {
  if (meeting.audienceNote.trim()) return meeting.audienceNote;
  if (meeting.meetingMode === 'online') return '公开线上旁听';
  if (meeting.meetingMode === 'hybrid') return '公开旁听';
  return '公开线下旁听';
}

export function meetingOccursToday(meeting: MeetingScheduleDto, now = new Date()) {
  const { date, weekday } = datePartsInTimezone(now, meeting.timezone);
  return isPublicMeetingCurrent(meeting, date) && meeting.weekday === weekday;
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function nextOccurrenceDate(meeting: MeetingScheduleDto, now = new Date()) {
  const { date, weekday } = datePartsInTimezone(now, meeting.timezone);
  let days = (meeting.weekday - weekday + 7) % 7;
  let occurrence = addDays(date, days);
  if (meeting.validFrom && occurrence < meeting.validFrom) {
    const validFrom = new Date(`${meeting.validFrom}T12:00:00Z`);
    const candidate = new Date(`${occurrence}T12:00:00Z`);
    const weeks = Math.ceil((validFrom.getTime() - candidate.getTime()) / (7 * 86_400_000));
    occurrence = addDays(occurrence, weeks * 7);
  }
  return occurrence;
}

function escapeIcal(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function icalDateTime(date: string, time: string) {
  return `${date.replace(/-/g, '')}T${time.replace(':', '')}00`;
}

export function meetingCalendarFilename(meeting: MeetingScheduleDto) {
  const safeName = (meeting.subgroupName || meeting.group.name).replace(/[\\/:*?"<>|]/g, '-').trim() || '组会';
  return `${safeName}.ics`;
}

export function meetingCalendarIcs(meeting: MeetingScheduleDto, now = new Date()) {
  const occurrence = nextOccurrenceDate(meeting, now);
  const until = meeting.validUntil ? `;UNTIL=${meeting.validUntil.replace(/-/g, '')}T235959` : '';
  const title = meeting.subgroupName || meeting.group.name;
  const description = [meeting.topic, meeting.joinNote, meeting.meetingCode ? `会议号：${meeting.meetingCode}` : ''].filter(Boolean).join('\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//iWiki//Research Meetings//ZH-CN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${escapeIcal(meeting.id)}@iwiki`,
    `DTSTAMP:${now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`,
    `DTSTART;TZID=${meeting.timezone}:${icalDateTime(occurrence, meeting.startTime)}`,
    `DTEND;TZID=${meeting.timezone}:${icalDateTime(occurrence, meeting.endTime)}`,
    `RRULE:FREQ=WEEKLY;BYDAY=${ICAL_WEEKDAYS[meeting.weekday - 1]}${until}`,
    `SUMMARY:${escapeIcal(title)}`,
    `DESCRIPTION:${escapeIcal(description)}`,
  ];
  if (meeting.location) lines.push(`LOCATION:${escapeIcal(meeting.location)}`);
  if (meeting.joinUrl) lines.push(`URL:${escapeIcal(meeting.joinUrl)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR', '');
  return lines.join('\r\n');
}

export async function copyMeetingCode(code: string, event: Pick<MouseEvent, 'stopPropagation' | 'preventDefault'>, clipboard: Pick<Clipboard, 'writeText'>) {
  event.stopPropagation();
  event.preventDefault();
  if (!code) return false;
  await clipboard.writeText(code);
  return true;
}
