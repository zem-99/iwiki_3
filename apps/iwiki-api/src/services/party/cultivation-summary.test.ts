import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { initPartySchema } from './schema.js';
import { PartyAccess } from './access.js';
import { PartyStats } from './stats.js';

function fixture() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys=ON');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('teacher','旧账号名'),('admin','管理员'),('secretary','支书昵称'),('student','学生昵称'),('other','其他昵称'),('guest','访客')");
  initPartySchema(db);
  const ts = new Date().toISOString();
  db.prepare('INSERT INTO party_teachers VALUES (?,?,?)').run('teacher','admin',ts);
  for (const [id,name] of [['teacher','林老师'],['student','张同学'],['secretary','李支书'],['other','王同学']])
    db.prepare('INSERT INTO party_profiles VALUES (?,?,?)').run(id,name,ts);
  const klass = db.prepare("SELECT id FROM party_classes WHERE grade='2026级' AND name='一班'").get() as {id:string};
  const add = (user:string, status='入党积极分子', memberType='member', endedAt:string|null=null) =>
    db.prepare('INSERT INTO party_members(id,userId,classId,memberType,politicalStatus,startedAt,endedAt,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(user,user,klass.id,memberType,status,ts,endedAt,ts,ts);
  const record = (user:string, type:string, value:number|null, status='approved', occurredAt=ts, milestone:string|null=null) =>
    db.prepare('INSERT INTO party_records(id,userId,classId,recordType,hours,status,occurredAt,milestoneType,submittedBy,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(randomUUID(),user,klass.id,type,value,status,occurredAt,milestone,user,ts,ts);
  add('secretary','共青团员','secretary');
  const access = new PartyAccess(db,user=>user==='admin');
  return {db,access,stats:new PartyStats(access),add,record};
}

test('cultivation summary permits teachers and administrators, rejects members, secretaries and guests',()=>{
  const {db,stats,add}=fixture();
  try {
    add('student');
    for (const user of ['teacher','admin']) assert.equal(stats.cultivationSummary(user).items.length,2);
    for (const user of ['student','secretary','guest']) assert.throws(()=>stats.cultivationSummary(user),(e:any)=>e.status===403);
    db.exec("INSERT INTO party_test_accounts VALUES ('admin','','2026-11-06'); INSERT INTO party_test_role_state(userId,target) VALUES ('admin','member:test')");
    assert.throws(()=>stats.cultivationSummary('admin'),(e:any)=>e.status===403);
  } finally {db.close();}
});

test('cultivation summary uses approved records and all three requirements, matching personal progress',()=>{
  const {db,stats,add,record}=fixture();
  try {
    add('student');add('other');
    record('student','study',10);record('student','volunteer',10);
    record('student','study',50,'pending');record('student','volunteer',50,'rejected');
    record('student','milestone',null,'approved',new Date(Date.now()-400*86400000).toISOString(),'确定为入党积极分子');
    record('other','study',10);record('other','volunteer',10);
    record('other','milestone',null,'pending',new Date(Date.now()-400*86400000).toISOString(),'确定为入党积极分子');
    const rows=stats.cultivationSummary('teacher').items;
    const student=rows.find(r=>r.userId==='student')!;
    assert.equal(student.studyHours,10);assert.equal(student.volunteerHours,10);
    assert.equal(student.eligibility,'eligible');assert.equal(student.name,'张同学');
    assert.deepEqual(student.progress,stats.memberStats('teacher','student').progress);
    assert.equal(rows.find(r=>r.userId==='other')!.eligibility,'incomplete');
    assert.equal(rows.find(r=>r.userId==='secretary')!.eligibility,'unconfigured');
    db.exec("UPDATE party_stage_config SET studyHours=20 WHERE stage='入党积极分子'");
    assert.equal(stats.cultivationSummary('teacher').items.find(r=>r.userId==='student')!.eligibility,'incomplete');
  } finally {db.close();}
});

test('cultivation summary excludes ended memberships and preserves class ordering and decimal totals',()=>{
  const {db,stats,add,record}=fixture();
  try {
    add('student');add('other','发展对象','member',new Date().toISOString());
    for(let i=0;i<10;i++)record('student','study',0.1);
    db.exec("UPDATE party_stage_config SET studyHours=1,volunteerHours=0,cultureMonths=0 WHERE stage='入党积极分子'");
    const second=db.prepare("SELECT id FROM party_classes WHERE grade='2026级' AND name='二班'").get() as any;
    db.prepare("UPDATE party_members SET classId=? WHERE userId='secretary'").run(second.id);
    const rows=stats.cultivationSummary('teacher').items;
    assert.deepEqual(rows.map(r=>r.userId),['student','secretary']);
    assert.equal(rows[0].studyHours,1);assert.equal(rows[0].eligibility,'eligible');
    assert.equal(stats.memberStats('teacher','student').studyHours,1);
  } finally {db.close();}
});
