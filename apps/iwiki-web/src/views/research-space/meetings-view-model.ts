import type { MeetingScheduleDto } from '@/types/research-space';

const WEEKDAYS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];

export function isPublicMeetingCurrent(meeting: MeetingScheduleDto, today = new Date().toISOString().slice(0, 10)) {
  return meeting.status === 'active'
    && meeting.isPublic
    && (!meeting.validFrom || meeting.validFrom <= today)
    && (!meeting.validUntil || meeting.validUntil >= today);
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

export async function copyMeetingCode(code: string, event: Pick<MouseEvent, 'stopPropagation' | 'preventDefault'>, clipboard: Pick<Clipboard, 'writeText'>) {
  event.stopPropagation();
  event.preventDefault();
  if (!code) return false;
  await clipboard.writeText(code);
  return true;
}
