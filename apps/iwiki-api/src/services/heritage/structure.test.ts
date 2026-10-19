import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { HeritageAccess } from './access.js';
import { HeritageStructure } from './structure.js';
import { HeritageArchive } from './archive.js';
import { initHeritageSchema } from './schema.js';
import { HeritageTestRoles } from './test-roles.js';

function fixture() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('leader','负责人'),('member','成员'),('dept','部门负责人'),('teacher','老师');");
  initHeritageSchema(db);
  for (const [id, role, dep] of [['leader','organization_leader',null],['member','member',null],['dept','department_leader','union-3']]) {
    db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES (?,?,'student-union',?,?,?)").run(id,id,dep,role,'2026-10-01');
  }
  db.prepare("INSERT INTO heritage_teachers VALUES ('teacher','leader')").run();
  const access = new HeritageAccess(db);
  const structure = new HeritageStructure(access);
  return { db, structure, archive: new HeritageArchive(access) };
}

test('moving a department without renaming preserves its name, including promotion to root', () => {
  const { db, structure } = fixture();
  try {
    const child = structure.save('leader',{organizationId:'student-union',parentId:'union-3',name:'12'}) as any;
    const promoted = structure.save('leader',{parentId:null,expectedVersion:child.version},child.id) as any;
    assert.equal(promoted.parentId,null);
    assert.equal(promoted.name,'12');
    assert.equal(promoted.version,2);
    const moved = structure.save('leader',{parentId:'union-4',expectedVersion:2},child.id) as any;
    assert.equal(moved.parentId,'union-4');
    assert.equal(moved.name,'12');
    assert.throws(()=>structure.save('leader',{name:'',expectedVersion:3},child.id),/文字内容/);
    assert.throws(()=>structure.save('leader',{parentId:null,expectedVersion:2},child.id),/刷新/);
    assert.throws(()=>structure.save('dept',{parentId:null,expectedVersion:3},child.id),/权限/);
  } finally { db.close(); }
});

test('assigning an organization-level member creates a new appointment and preserves past records', () => {
  const { db, structure } = fixture();
  try {
    db.exec("INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES ('act','student-union',NULL,'活动','','2026-10-01','leader'); INSERT INTO heritage_records(id,userId,membershipId,activityId,organizationId,departmentId,title,content,reflection,visibility,createdAt,updatedAt) VALUES ('record','member','member','act','student-union',NULL,'足迹','正文','','public','2026-10-01','2026-10-01');");
    const result = structure.moveMember('leader','student-union','member',{kind:'membership',departmentId:'union-3',expectedDepartmentId:null});
    assert.equal(result.departmentId,'union-3');
    assert.ok((db.prepare("SELECT endedAt FROM heritage_memberships WHERE id='member'").get() as any).endedAt);
    const active = db.prepare("SELECT * FROM heritage_memberships WHERE userId='member' AND endedAt IS NULL").all() as any[];
    assert.equal(active.length,1);
    assert.equal(active[0].departmentId,'union-3');
    assert.equal(active[0].role,'member');
    assert.deepEqual(db.prepare("SELECT membershipId,departmentId,content FROM heritage_records WHERE id='record'").get(),{membershipId:'member',departmentId:null,content:'正文'});
    assert.throws(()=>structure.moveMember('leader','student-union','member',{kind:'membership',departmentId:'union-4',expectedDepartmentId:null}),/刷新|变化/);
  } finally { db.close(); }
});

test('member placement requires the matching organization leader and never grants or drops leader roles', () => {
  const { db, structure } = fixture();
  try {
    const body={kind:'membership',departmentId:'union-3',expectedDepartmentId:null};
    for (const actor of ['member','dept','teacher']) assert.throws(()=>structure.moveMember(actor,'student-union','member',body),/负责人/);
    assert.throws(()=>structure.moveMember('leader','turing','member',body),/负责人/);
    assert.throws(()=>structure.moveMember('leader','student-union','member',{...body,departmentId:'sports-0'}),/不存在|不属于/);
    assert.throws(()=>structure.moveMember('leader','student-union','leader',body),/组织负责人/);
    assert.throws(()=>structure.moveMember('leader','student-union','dept',{kind:'membership',departmentId:null,expectedDepartmentId:'union-3'}),/部门负责人/);
    assert.throws(()=>structure.moveMember('leader','student-union','member',{kind:'membership',departmentId:'union-3'}),/当前部门/);
    assert.equal((db.prepare("SELECT departmentId FROM heritage_memberships WHERE id='member'").get() as any).departmentId,null);
  } finally { db.close(); }
});

test('archived placement preserves its identity and timeline, with version and scope checks', () => {
  const { db, structure, archive } = fixture();
  try {
    // The import facility is admin-only; this fixture inserts the same persistent profile shape.
    db.exec("INSERT INTO heritage_archived_people(id,name,organizationId,departmentId,contextLabel,importedBy,batchId,createdAt) VALUES ('profile','历史同学','student-union',NULL,'活动策划','leader','batch','2024-01-01'); INSERT INTO heritage_archived_entries(id,personId,title,dateLabel,evidenceKind,content,sources,importedBy,batchId,createdAt) VALUES ('entry','profile','活动','2024年','reported','原有足迹','[]','leader','batch','2024-01-01');");
    const body={kind:'archive',departmentId:'union-3',expectedDepartmentId:null,expectedVersion:1};
    structure.moveMember('leader','student-union','profile',body);
    assert.equal(archive.detail('leader','profile').person.departmentId,'union-3');
    assert.equal(archive.detail('leader','profile').entries[0].content,'原有足迹');
    assert.equal(archive.detail('leader','profile').person.version,2);
    assert.throws(()=>structure.moveMember('leader','student-union','profile',body),/刷新|变化/);
    assert.throws(()=>structure.moveMember('teacher','student-union','profile',{...body,expectedVersion:2}),/负责人/);
    assert.equal((db.prepare('SELECT count(*) n FROM users').get() as any).n,4);
  } finally { db.close(); }
});

test('bound profiles move with their current appointment, and duplicate target appointments roll back', () => {
  const { db, structure, archive } = fixture();
  try {
    db.exec("INSERT INTO heritage_archived_people(id,name,organizationId,departmentId,contextLabel,importedBy,batchId,createdAt,linkedUserId) VALUES ('bound','历史同学','student-union',NULL,'活动策划','leader','batch','2024-01-01','member');");
    structure.moveMember('leader','student-union','bound',{kind:'archive',departmentId:'union-3',expectedDepartmentId:null,expectedVersion:1});
    let active = db.prepare("SELECT * FROM heritage_memberships WHERE userId='member' AND endedAt IS NULL").get() as any;
    assert.equal(active.departmentId,'union-3');
    assert.equal(archive.detail('leader','bound').person.departmentId,'union-3');
    db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('duplicate','member','student-union','union-4','member','2026-10-01')").run();
    assert.throws(()=>structure.moveMember('leader','student-union','bound',{kind:'archive',departmentId:'union-4',expectedDepartmentId:'union-3',expectedVersion:2}),/已在目标部门/);
    assert.equal(archive.detail('leader','bound').person.version,2);
    assert.equal(archive.detail('leader','bound').person.departmentId,'union-3');
    assert.equal((db.prepare('SELECT endedAt FROM heritage_memberships WHERE id=?').get(active.id) as any).endedAt,null);
    const moved = structure.moveMember('leader','student-union',active.id,{kind:'membership',departmentId:null,expectedDepartmentId:'union-3'});
    assert.notEqual(moved.id,active.id);
    assert.equal(archive.detail('leader','bound').person.departmentId,null);
    assert.equal(archive.detail('leader','bound').person.version,3);
  } finally { db.close(); }
});

test('moving a bound live member keeps all current roles at that profile node together', () => {
  const { db, structure } = fixture();
  try {
    db.exec("UPDATE heritage_memberships SET departmentId='union-3' WHERE id='member'; INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('member-lead','member','student-union','union-3','department_leader','2026-10-01'); INSERT INTO heritage_archived_people(id,name,organizationId,departmentId,contextLabel,importedBy,batchId,createdAt,linkedUserId) VALUES ('bound','历史同学','student-union','union-3','技术组','leader','batch','2024-01-01','member');");
    const moved = structure.moveMember('leader','student-union','member',{kind:'membership',departmentId:'union-4',expectedDepartmentId:'union-3'});
    const active = db.prepare("SELECT * FROM heritage_memberships WHERE userId='member' AND endedAt IS NULL").all() as any[];
    assert.equal(active.length,2);
    assert.ok(active.every(m=>m.departmentId==='union-4'));
    assert.equal((db.prepare('SELECT role FROM heritage_memberships WHERE id=?').get(moved.id) as any).role,'member');
  } finally {db.close();}
});

test('repeated placement of a temporary test member still restores their real identity', () => {
  const { db, structure } = fixture();
  try {
    db.prepare("DELETE FROM heritage_memberships WHERE id='member'").run();
    db.prepare("INSERT INTO heritage_test_accounts(userId,note,createdAt) VALUES ('member','测试','2026-10-01')").run();
    const access = new HeritageAccess(db);
    const roles = new HeritageTestRoles(access);
    roles.switch('member',{target:'member:student-union'});
    const synthetic = access.memberships('member')[0];
    const moved = structure.moveMember('leader','student-union',synthetic.id,{kind:'membership',departmentId:'union-3',expectedDepartmentId:null});
    structure.moveMember('leader','student-union',moved.id,{kind:'membership',departmentId:'union-4',expectedDepartmentId:'union-3'});
    roles.switch('member',{target:'clear'});
    assert.equal(access.memberships('member').length,0);
    assert.equal((db.prepare("SELECT count(*) n FROM heritage_memberships WHERE userId='member'").get() as any).n,0);
  } finally {db.close();}
});
