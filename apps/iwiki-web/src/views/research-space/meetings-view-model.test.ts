import assert from 'node:assert/strict';
import test from 'node:test';
import type { MeetingScheduleDto } from '@/types/research-space';
import { copyMeetingCode, isPublicMeetingCurrent, meetingAccessLabel, meetingModeLabel, meetingTimeLabel } from './meetings-view-model';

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
