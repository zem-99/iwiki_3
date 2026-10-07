import assert from 'node:assert/strict';
import test from 'node:test';
import type { MeetingScheduleDto } from '@/types/research-space';
import { copyMeetingCode, isMeetingUpcoming, isPublicMeetingCurrent, isPublicMeetingVisible, meetingAccessLabel, meetingCalendarFilename, meetingCalendarIcs, meetingModeLabel, meetingOccursToday, meetingTimeLabel } from './meetings-view-model';

const meeting = (overrides: Partial<MeetingScheduleDto> = {}): MeetingScheduleDto => ({
  id: 'meeting-fixture',
  group: { id: 'group-fixture', kind: 'research_group', name: 'Fixture Group' },
  professor: null,
  subgroupName: 'Fixture subgroup',
  topic: 'Fixture topic',
  weekday: 3,
  startTime: '14:00',
  endTime: '15:30',
  timezone: 'Asia/Shanghai',
  meetingMode: 'online',
  location: null,
  meetingCode: null,
  joinUrl: null,
  joinNote: '',
  audienceNote: '',
  validFrom: null,
  validUntil: null,
  status: 'active',
  isPublic: true,
  createdByUserId: 'fixture-user',
  canEdit: false,
  version: 1,
  ...overrides,
});

test('keeps only active, public meetings inside their validity range', () => {
  assert.equal(isPublicMeetingCurrent(meeting(), '2026-10-05'), true);
  assert.equal(isPublicMeetingCurrent(meeting({ status: 'inactive' }), '2026-10-05'), false);
  assert.equal(isPublicMeetingCurrent(meeting({ isPublic: false }), '2026-10-05'), false);
  assert.equal(isPublicMeetingCurrent(meeting({ validFrom: '2026-10-06' }), '2026-10-05'), false);
  assert.equal(isPublicMeetingCurrent(meeting({ validUntil: '2026-10-04' }), '2026-10-05'), false);
  assert.equal(isPublicMeetingCurrent(meeting({ validFrom: '2026-10-05', validUntil: '2026-10-05' }), '2026-10-05'), true);
});

test('showcase keeps unended public meetings, including upcoming schedules', () => {
  assert.equal(isPublicMeetingVisible(meeting({ validFrom: '2026-10-09', validUntil: '2026-10-09' }), '2026-10-06'), true);
  assert.equal(isMeetingUpcoming(meeting({ validFrom: '2026-10-09', validUntil: '2026-10-09' }), '2026-10-06'), true);
  assert.equal(isPublicMeetingVisible(meeting({ validUntil: '2026-10-04' }), '2026-10-06'), false);
  assert.equal(isPublicMeetingVisible(meeting({ status: 'inactive' }), '2026-10-06'), false);
  assert.equal(isPublicMeetingVisible(meeting({ isPublic: false }), '2026-10-06'), false);
  assert.equal(isMeetingUpcoming(meeting({ validFrom: '2026-10-05' }), '2026-10-06'), false);
});

test('formats weekly time, meeting mode, and public audience label', () => {
  assert.equal(meetingTimeLabel(meeting()), '星期三 14:00–15:30');
  assert.equal(meetingModeLabel('hybrid'), '线上 / 线下');
  assert.equal(meetingAccessLabel(meeting()), '公开线上旁听');
  assert.equal(meetingAccessLabel(meeting({ audienceNote: '欢迎预约旁听' })), '欢迎预约旁听');
});

test('copies the meeting code without triggering the parent action', async () => {
  let stopped = false;
  let prevented = false;
  let copied = '';
  const event = {
    stopPropagation: () => { stopped = true; },
    preventDefault: () => { prevented = true; },
  };
  await copyMeetingCode('fixture-code', event, { writeText: async (text) => { copied = text; } });
  assert.equal(stopped, true);
  assert.equal(prevented, true);
  assert.equal(copied, 'fixture-code');
});

test('identifies today in the meeting timezone', () => {
  const sundayUtc = new Date('2026-10-04T16:30:00.000Z');
  assert.equal(meetingOccursToday(meeting({ weekday: 1 }), sundayUtc), true);
  assert.equal(meetingOccursToday(meeting({ weekday: 7 }), sundayUtc), false);
  assert.doesNotThrow(() => meetingOccursToday(meeting({ timezone: 'invalid/timezone' }), sundayUtc));
});

test('builds a recurring calendar event from the public schedule', () => {
  const item = meeting({
    id: 'meeting/fixture',
    subgroupName: 'AI / Systems',
    meetingCode: '123,456',
    joinUrl: 'https://meet.example.test/room',
    validUntil: '2026-12-31',
  });
  const ics = meetingCalendarIcs(item, new Date('2026-10-05T01:00:00.000Z'));
  assert.match(ics, /DTSTART;TZID=Asia\/Shanghai:20261007T140000/);
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=WE;UNTIL=20261231T235959/);
  assert.match(ics, /会议号：123\\,456/);
  assert.match(ics, /URL:https:\/\/meet\.example\.test\/room/);
  assert.equal(meetingCalendarFilename(item), 'AI - Systems.ics');
});
