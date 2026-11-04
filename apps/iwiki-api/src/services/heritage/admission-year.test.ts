import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { initHeritageSchema } from './schema.js';
import { HeritageAccess } from './access.js';
import { HeritageMembership } from './membership.js';
import { HeritageArchive } from './archive.js';
import { HeritageStructure } from './structure.js';

function fixture() {
  const db=new Database(':memory:'); db.pragma('foreign_keys=ON');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('chief','login-chief'),('student','login-student'),('peer','login-peer')");
  initHeritageSchema(db);
  db.exec("INSERT INTO heritage_memberships(id,userId,organizationId,role,startedAt) VALUES ('chief','chief','blue-hub','organization_leader','2025-09-01')");
  const access=new HeritageAccess(db,()=>false);
  return {db,m:new HeritageMembership(access),a:new HeritageArchive(access),s:new HeritageStructure(access)};
}
const application={organizationId:'blue-hub',departmentId:null,role:'member',realName:'张同学'};
const denied=(fn:()=>unknown,status:number)=>assert.throws(fn,(e:any)=>e.status===status);

test('all joining and promotion applications require an explicit integer admission year',()=>{
  for(const role of ['member','department_leader','organization_leader']) for(const value of [undefined,null,'2025',2025.5,999,2201,10000,NaN]) {
    const {db,m}=fixture();
    denied(()=>m.apply('student',{...application,organizationId:role==='department_leader'?'student-union':'blue-hub',departmentId:role==='department_leader'?'union-3':null,role,...(value===undefined?{}:{admissionYear:value})}),400);
    assert.equal((db.prepare('SELECT count(*) n FROM heritage_applications').get() as any).n,0);
    db.close();
  }
});
test('admission year persists from application to membership and profile independently of appointment year',()=>{
  const {db,m}=fixture();
  const app=m.apply('student',{...application,admissionYear:2024}) as any;
  assert.equal(app.admissionYear,2024);
  assert.equal((m.bootstrap('student') as any).admissionYear,2024);
  assert.equal((m.profile('student') as any).admissionYear,2024);
  m.updateProfile('student',{realName:'张同学',admissionYear:2026});
  m.decide('chief',app.id,{decision:'approved',expectedVersion:1});
  assert.equal((db.prepare("SELECT admissionYear FROM heritage_memberships WHERE userId='student'").get() as any).admissionYear,2024);
  assert.equal(m.organization('chief','blue-hub').members.find((p:any)=>p.admissionYear===2024)?.name,'张同学');
  const leave=m.leave('student',(m.profile('student') as any).memberships[0].id,{}) as any;
  m.decide('chief',leave.id,{decision:'approved',expectedVersion:1});
  assert.ok((db.prepare("SELECT endedAt FROM heritage_memberships WHERE userId='student'").get() as any).endedAt);
  db.close();
});
test('legacy unknown cohorts stay null across repeated migration and can be explicitly completed',()=>{
  const {db,m,a}=fixture();
  const old=a.savePerson('chief',{organizationId:'blue-hub',name:'旧同学',contextLabel:'2024级一班',termLabel:'2025—2026学年'}) as any;
  assert.equal(old.admissionYear,null);
  initHeritageSchema(db); initHeritageSchema(db);
  assert.equal((m.profile('chief') as any).admissionYear,null);
  assert.equal((m.profile('chief') as any).memberships[0].admissionYear,null);
  const completed=a.savePerson('chief',{admissionYear:2025,expectedVersion:old.version},old.id) as any;
  assert.equal(completed.admissionYear,2025);
  assert.equal(a.list('chief','blue-hub',{scope:'all'})[0].admissionYear,2025);
  assert.equal(a.detail('chief',old.id).person.admissionYear,2025);
  denied(()=>a.savePerson('student',{admissionYear:2026,expectedVersion:completed.version},old.id),403);
  denied(()=>a.savePerson('chief',{admissionYear:'2026',expectedVersion:completed.version},old.id),400);
  const retained=a.savePerson('chief',{name:'改名',expectedVersion:completed.version},old.id) as any;
  assert.equal(retained.admissionYear,2025);
  assert.equal((a.savePerson('chief',{admissionYear:null,expectedVersion:retained.version},old.id) as any).admissionYear,null);
  m.updateProfile('student',{realName:'张同学',admissionYear:2026});
  assert.equal((m.updateProfile('student',{realName:'张三'}) as any).admissionYear,2026);
  db.close();
});
test('legacy pending applications can be approved without inventing a cohort; new applications still require it',()=>{
  const {db,m}=fixture();
  db.exec("INSERT INTO heritage_applications(id,userId,organizationId,role,applicantName,createdAt) VALUES ('old','student','blue-hub','member','张同学','2025-01-01')");
  denied(()=>m.decide('student','old',{decision:'approved',expectedVersion:1}),403);
  denied(()=>m.decide('peer','old',{decision:'approved',expectedVersion:1}),403);
  m.decide('chief','old',{decision:'approved',expectedVersion:1});
  assert.equal((db.prepare("SELECT status FROM heritage_applications WHERE id='old'").get() as any).status,'approved');
  assert.equal((db.prepare("SELECT admissionYear FROM heritage_memberships WHERE userId='student'").get() as any).admissionYear,null);
  denied(()=>m.decide('chief','old',{decision:'approved',expectedVersion:1}),409);
  denied(()=>m.apply('peer',application),400);
  db.close();
});
test('pending count includes every actionable application across pages and follows scope and decisions',()=>{
  const {db,m}=fixture();
  const insert=db.prepare("INSERT INTO heritage_applications(id,userId,organizationId,role,createdAt,admissionYear) VALUES (?,?,'blue-hub','member','2026-10-01',2025)");
  for(let i=0;i<113;i++){
    db.prepare('INSERT INTO users VALUES (?,?)').run('candidate'+i,'login'+i);
    insert.run('app'+i,'candidate'+i);
  }
  insert.run('own','chief');
  assert.equal(m.pendingApprovalCount('chief').count,113);
  assert.equal((m.bootstrap('chief') as any).pendingApprovalCount,113);
  assert.equal(m.applications('chief',{}).length,50);
  assert.equal(m.pendingApprovalCount('peer').count,0);
  assert.equal(m.pendingApprovalCount('student').count,0);
  m.decide('chief','app0',{decision:'approved',expectedVersion:1});
  m.decide('chief','app1',{decision:'rejected',expectedVersion:1});
  assert.equal(m.pendingApprovalCount('chief').count,111);
  db.exec("UPDATE heritage_memberships SET endedAt='2026-10-23' WHERE id='chief'");
  assert.equal(m.pendingApprovalCount('chief').count,0);
  db.close();
});

function appointed() {
  const f=fixture();
  f.db.exec("INSERT INTO heritage_departments(id,organizationId,name) VALUES ('first','blue-hub','原部门'),('second','blue-hub','目标部门'); INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt,admissionYear) VALUES ('student','student','blue-hub','first','member','2024-09-01',2024)");
  return f;
}
test('moving copies the existing cohort while a new leader role requires an administrator-reviewed application',()=>{
  const {db,s}=appointed();
  const moved=s.moveMember('chief','blue-hub','student',{kind:'membership',departmentId:'second',expectedDepartmentId:'first',expectedVersion:1});
  assert.equal((db.prepare('SELECT admissionYear FROM heritage_memberships WHERE id=?').get(moved.id) as any).admissionYear,2024);
  denied(()=>s.updateAppointment('chief','blue-hub',moved.id,{departmentId:'second',expectedDepartmentId:'second',role:'department_leader',positionTitle:'部长',expectedVersion:1}),403);
  assert.equal((db.prepare('SELECT endedAt FROM heritage_memberships WHERE id=?').get(moved.id) as any).endedAt,null);
  assert.equal((db.prepare("SELECT admissionYear FROM heritage_memberships WHERE id='student'").get() as any).admissionYear,2024);
  assert.equal((db.prepare('SELECT admissionYear FROM heritage_memberships WHERE id=?').get(moved.id) as any).admissionYear,2024);
  db.close();
});
test('leaders can complete or clear a cohort in place without ending a stable appointment',()=>{
  const {db,s}=appointed();
  db.exec("UPDATE heritage_memberships SET admissionYear=NULL WHERE id='student'");
  const body={departmentId:'first',expectedDepartmentId:'first',role:'member',positionTitle:'',expectedVersion:1};
  const filled=s.updateAppointment('chief','blue-hub','student',{...body,admissionYear:2025}) as any;
  assert.equal(filled.id,'student'); assert.equal(filled.admissionYear,2025); assert.equal(filled.version,2); assert.equal(filled.endedAt,null);
  const retained=s.updateAppointment('chief','blue-hub','student',{...body,positionTitle:'骨干',expectedVersion:2}) as any;
  assert.equal(retained.id,'student');assert.equal(retained.admissionYear,2025);
  denied(()=>s.updateAppointment('peer','blue-hub','student',{...body,admissionYear:2026,expectedVersion:3}),403);
  denied(()=>s.updateAppointment('chief','blue-hub','student',{...body,admissionYear:'2026',expectedVersion:3}),400);
  denied(()=>s.updateAppointment('chief','blue-hub','student',{...body,admissionYear:2026}),409);
  const cleared=s.updateAppointment('chief','blue-hub','student',{...body,admissionYear:null,expectedVersion:3}) as any;
  assert.equal(cleared.admissionYear,null);assert.equal(cleared.id,'student');assert.equal(cleared.endedAt,null);
  db.close();
});
test('placement cohort changes remain scoped and support explicit null without guessing from appointment dates',()=>{
  const {db,s,a}=appointed();
  const filled=s.moveMember('chief','blue-hub','student',{kind:'membership',departmentId:'first',expectedDepartmentId:'first',expectedVersion:1,admissionYear:2026}) as any;
  assert.equal(filled.id,'student');
  assert.equal((db.prepare("SELECT admissionYear FROM heritage_memberships WHERE id='student'").get() as any).admissionYear,2026);
  const moved=s.moveMember('chief','blue-hub','student',{kind:'membership',departmentId:'second',expectedDepartmentId:'first',expectedVersion:2,admissionYear:null}) as any;
  assert.equal((db.prepare('SELECT admissionYear FROM heritage_memberships WHERE id=?').get(moved.id) as any).admissionYear,null);
  const person=a.savePerson('chief',{organizationId:'blue-hub',departmentId:'first',name:'旧档案',admissionYear:2024}) as any;
  s.moveMember('chief','blue-hub',person.id,{kind:'archive',departmentId:'second',expectedDepartmentId:'first',expectedVersion:1});
  assert.equal(a.detail('chief',person.id).person.admissionYear,2024);
  db.close();
});
