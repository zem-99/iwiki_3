import assert from 'node:assert/strict';
import test from 'node:test';

test('source chronology retains known precision, September boundary, and never uses import timestamps', async () => {
  const chronology = await import('./chronology.js').catch(() => null);
  assert.ok(chronology?.sourceChronology, 'source chronology helper is required');
  const source = chronology.sourceChronology;
  assert.equal(source({activityDate:'2024-08-31',createdAt:'2026-10-21'}).sourceAcademicYear,2023);
  assert.equal(source({activityDate:'2024-09-01'}).sourceAcademicYear,2024);
  assert.equal(source({title:'2023年迎新策划案',createdAt:'2026-10-21'}).sourceCalendarYear,2023);
  assert.equal(source({title:'2023年迎新策划案'}).sourceDate,null);
  assert.equal(source({title:'2023年迎新策划案'}).sourceAcademicYear,null);
  assert.equal(source({title:'迎新策划案',createdAt:'2026-10-21'}).sourceTimePrecision,'unknown');
  assert.equal(source({termLabel:'2024—2025学年'}).sourceAcademicYear,2024);
  assert.equal(source({entries:[{date:null,dateLabel:'2025年春季'}]}).sourceAcademicYear,2024);
  assert.equal(source({entries:[{date:null,dateLabel:'2024年6月'}]}).sourceTimePrecision,'month');
  assert.equal(source({entries:[{date:'2024-02-30',dateLabel:'未标日期'}]}).sourceTimePrecision,'unknown');
  assert.equal(source({entries:[{date:'2023-06-22',dateLabel:'2023年6月22日（策划日期）'}],title:'2026年策划'}).sourceDate,'2023-06-22');
  assert.equal(source({sourceAcademicYear:2022,entries:[{date:'2023-06-22'}]}).sourceAcademicYear,2022);
  assert.equal(source({activityDate:'2025-09-01',entries:[{date:'2023-06-22'}]}).sourceDate,'2025-09-01');
  const coarse=source({entries:[{date:null,dateLabel:'2024年',termLabel:'2024—2025学年'}]});
  assert.equal(coarse.sourceAcademicYear,2024);assert.equal(coarse.sourceCalendarYear,2024);assert.equal(coarse.sourceTimePrecision,'year');assert.equal(coarse.sourceDate,null);
});
