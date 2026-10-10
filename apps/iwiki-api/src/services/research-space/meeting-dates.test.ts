import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dataDir = mkdtempSync(join(tmpdir(), 'research-meeting-dates-'));
process.env.IWIKI_DATA_DIR = dataDir;
const { db, initSchema } = await import('../../db/init.js');
const {listPublicResearchMeetings} = await import('../research-meetings.js');
const { createResearchGroup, createMeetingSchedule, listMeetingSchedules, getMeetingSchedule } = await import('./meetings.js');
initSchema();
const now = '2026-10-09T10:00:00Z';
db.prepare('INSERT INTO users(id,name) VALUES(?,?),(?,?)').run('dates-admin','Admin','dates-student','Student');
db.prepare('INSERT INTO research_space_admins(user_id,added_by,created_at) VALUES(?,?,?)').run('dates-admin','dates-admin',now);
const group = createResearchGroup({ kind:'research_group', name:'Audited group' }, 'dates-admin', db);
const base = { groupId:group.id, weekday:1, startTime:'10:00', endTime:'11:00', meetingMode:'offline', location:'Room', timezone:'Asia/Shanghai', isPublic:true };
const original = Date;
function at(iso:string, action:()=>void) {
  const fixed = new original(iso).valueOf();
  globalThis.Date = class extends original {
    constructor(value?:string|number) { super(value === undefined ? fixed : value); }
    static now() { return fixed; }
  } as DateConstructor;
  try { action(); } finally { globalThis.Date = original; }
}
const pagination = { page:1, pageSize:100, limit:100, offset:0 };
after(() => { db.close(); rmSync(dataDir,{recursive:true,force:true}); });
test('source schedules ending October 9 and October 12 are expired on October 13', () => {
  createMeetingSchedule({...base, topic:'Plenary', validFrom:'2026-09-17', validUntil:'2026-10-09'},'dates-admin',db);
  createMeetingSchedule({...base, topic:'Smart service', validFrom:'2026-10-12', validUntil:'2026-10-12'},'dates-admin',db);
  at('2026-10-13T04:00:00Z', () => assert.equal(listMeetingSchedules({pagination},'dates-student',db).total,0));
});
test('Shanghai midnight uses the row timezone for list and detail; future announcements stay readable', () => {
  const future = createMeetingSchedule({...base, topic:'Upcoming',validFrom:'2026-10-20',validUntil:'2026-10-20'},'dates-admin',db);
  const western = createMeetingSchedule({...base, topic:'Western date',timezone:'America/Los_Angeles',validUntil:'2026-10-09'},'dates-admin',db);
  at('2026-10-09T16:01:00Z', () => {
    const items = listMeetingSchedules({pagination},'dates-student',db).items;
    assert.ok(!items.some(item => item.topic === 'Plenary'));
    assert.ok(items.some(item => item.id === western.id));
    assert.equal(getMeetingSchedule(future.id,'dates-student',db).id,future.id);
  });
});
test('invalid timezone is rejected at the scheduling boundary', () => {
  assert.throws(() => createMeetingSchedule({...base,timezone:'Moon/Sea'},'dates-admin',db), /timezone/);
});

test('invalid persisted timezones are excluded from public SQL pagination', () => {
  const invalid = createMeetingSchedule({...base, topic:'Invalid stored timezone',validFrom:'2026-10-01',validUntil:'2026-10-09'},'dates-admin',db);
  db.prepare('UPDATE research_meeting_schedules SET timezone=? WHERE id=?').run('Moon/Sea',invalid.id);
  try {
    at('2026-10-09T10:00:00Z', () => {
      assert.ok(!listMeetingSchedules({pagination},'dates-student',db).items.some(item=>item.id===invalid.id));
    });
  } finally {
    db.prepare('UPDATE research_meeting_schedules SET timezone=? WHERE id=?').run('Asia/Shanghai',invalid.id);
  }
});

test('legacy topic endpoint projects canonical schedules and never reintroduces seeded meetings',()=>{
  at('2026-10-13T04:00:00Z',()=>{
    const canonical=listMeetingSchedules({pagination},'dates-student',db).items.map(item=>item.id).sort();
    assert.deepEqual(listPublicResearchMeetings(db).map(item=>item.id).sort(),canonical);
    assert.equal(canonical.length,1);
  });
});
