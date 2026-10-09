import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initResearchMeetingSchema, listPublicResearchMeetings } from './research-meetings.js';

const OriginalDate = Date;
function at(iso: string, action: () => void) {
  const fixed = new OriginalDate(iso).valueOf();
  globalThis.Date = class extends OriginalDate {
    constructor(value?: string | number) { super(value === undefined ? fixed : value); }
    static now() { return fixed; }
  } as DateConstructor;
  try { action(); } finally { globalThis.Date = OriginalDate; }
}
test('audited October 9 and October 12 source meetings are both expired on October 13', () => {
  const db = new Database(':memory:');
  try {
    initResearchMeetingSchema(db);
    at('2026-10-13T04:00:00Z', () => assert.deepEqual(listPublicResearchMeetings(db), []));
  } finally { db.close(); }
});
test('Shanghai midnight expires yesterday while future announcements remain visible', () => {
  const db = new Database(':memory:');
  try {
    initResearchMeetingSchema(db);
    db.prepare("UPDATE research_meetings SET valid_until='2026-10-09' WHERE id='meeting-wu-2026-autumn-plenary'").run();
    at('2026-10-09T16:01:00Z', () => {
      assert.deepEqual(listPublicResearchMeetings(db).map(row => row.id), ['meeting-smart-service-2026-autumn']);
    });
  } finally { db.close(); }
});

test('legacy bad seed expiries are corrected idempotently without changing curated dates', () => {
  const db = new Database(':memory:');
  try {
    initResearchMeetingSchema(db);
    db.prepare("UPDATE research_meetings SET valid_until='2027-01-31' WHERE id='meeting-wu-2026-autumn-plenary'").run();
    db.prepare("UPDATE research_meetings SET valid_until='2026-11-01' WHERE id='meeting-smart-service-2026-autumn'").run();
    initResearchMeetingSchema(db); initResearchMeetingSchema(db);
    db.prepare("UPDATE research_meetings SET valid_until='2027-01-11' WHERE id='meeting-smart-service-2026-autumn'").run();
    initResearchMeetingSchema(db);
    assert.equal((db.prepare("SELECT valid_until FROM research_meetings WHERE id='meeting-smart-service-2026-autumn'").get() as {valid_until:string}).valid_until,'2026-10-12');
    db.prepare("UPDATE research_meetings SET valid_until='2026-11-01' WHERE id='meeting-smart-service-2026-autumn'").run();
    initResearchMeetingSchema(db);
    const rows = db.prepare('SELECT id,valid_until FROM research_meetings ORDER BY id').all() as Array<{id:string;valid_until:string}>;
    assert.equal(rows.find(row => row.id==='meeting-wu-2026-autumn-plenary')?.valid_until,'2026-10-09');
    assert.equal(rows.find(row => row.id==='meeting-smart-service-2026-autumn')?.valid_until,'2026-11-01');
  } finally { db.close(); }
});
