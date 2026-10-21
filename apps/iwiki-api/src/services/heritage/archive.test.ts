import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { HeritageAccess } from './access.js';
import { initHeritageSchema } from './schema.js';

test('historical profiles persist without accounts or grants, imports are atomic and idempotent', async () => {
  const module = await import('./archive.js').catch(() => null);
  assert.ok(module?.HeritageArchive, 'historical archive support must exist');
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec('CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES (\'admin\',\'管理员\'),(\'teacher\',\'教师\'),(\'leader\',\'负责人\'),(\'dept\',\'部门负责人\'),(\'peer\',\'成员\');');
  initHeritageSchema(db);
  db.prepare('INSERT INTO heritage_teachers VALUES (?,?)').run('teacher','admin');
  for (const [user, dep, role] of [['leader',null,'organization_leader'],['dept','union-3','department_leader'],['peer','union-3','member']])
    db.prepare('INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES (?,?,?,?,?,?)').run(user,user,'student-union',dep,role,'2026-10-01');
  const archive = new module.HeritageArchive(new HeritageAccess(db,id => id === 'admin'));
  const person = {id:'plan-person-1',name:'张同学',organizationId:'student-union',departmentId:'union-3',contextLabel:'策划组（文件记载）'};
  const entry = {id:'plan-entry-1',personId:person.id,title:'活动策划分工',date:'2024-06-22',dateLabel:'2024年6月22日（策划日期）',evidenceKind:'planned',content:'策划案安排负责总策划；完成情况待本人确认。',sources:[{file:'晚会策划.docx',sha256:'a'.repeat(64),locator:'活动工作人员组别'}]};
  const batch = {batchId:'test-import',people:[person],entries:[entry]};
  try {
    assert.throws(() => archive.importBatch('teacher',batch),/管理员/);
    assert.deepEqual(archive.importBatch('admin',batch),{peopleInserted:1,entriesInserted:1});
    assert.deepEqual(archive.importBatch('admin',batch),{peopleInserted:0,entriesInserted:0});
    assert.equal((db.prepare('SELECT count(*) n FROM users').get() as {n:number}).n,5);
    assert.equal((db.prepare('SELECT count(*) n FROM heritage_memberships').get() as {n:number}).n,3);
    assert.equal(archive.list('teacher','student-union',{academicYear:'2023'})[0].recordCount,1);
    assert.equal(archive.detail('leader',person.id).entries[0].evidenceKind,'planned');
    assert.equal(archive.detail('dept',person.id).person.name,'张同学');
    assert.throws(() => archive.detail('peer',person.id),/无权/);
    assert.throws(() => archive.list('dept','turing'),/加入组织/);
    assert.throws(() => archive.importBatch('admin',{...batch,entries:[{...entry,content:'silently overwrite'}]}),/冲突/);
    assert.equal(archive.detail('teacher',person.id).entries[0].content,entry.content);
    assert.throws(() => archive.importBatch('admin',{batchId:'bad',people:[{...person,id:'another'}],entries:[{...entry,id:'bad-entry',personId:'missing'}]}),/档案/);
    assert.equal((db.prepare("SELECT count(*) n FROM heritage_archived_people WHERE id='another'").get() as {n:number}).n,0);
    assert.throws(() => archive.importBatch('admin',{...batch,entries:[{...entry,id:'bad-date',date:'2024-02-30'}]}),/日期/);
    const undated = {...entry,id:'undated',date:null,dateLabel:'日期未注明',evidenceKind:'authored'};
    archive.importBatch('admin',{...batch,entries:[undated]});
    assert.equal(archive.detail('teacher',person.id).entries.at(-1).date,null);
  } finally { db.close(); }
});


test('roster profiles appear before binding, binding preserves identity and evidence without granting roles', async () => {
  const { HeritageArchive } = await import('./archive.js');
  const { HeritageMembership } = await import('./membership.js');
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('admin','管理员'),('teacher','教师'),('peer','成员'),('target','新账号'),('outsider','外人');");
  initHeritageSchema(db);
  initHeritageSchema(db);
  db.prepare('INSERT INTO heritage_teachers VALUES (?,?)').run('teacher','admin');
  db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('peer','peer','student-union','union-3','member','2026-10-01')").run();
  const access = new HeritageAccess(db,id => id === 'admin');
  const archive = new HeritageArchive(access);
  const person = {id:'roster-1',name:'张同学',organizationId:'student-union',departmentId:'union-3',contextLabel:'文体部负责人｜2024—2025学年'};
  archive.importBatch('admin',{batchId:'roster-test',people:[person,{...person,id:'roster-2',name:'李同学'}],entries:[{id:'e1',personId:person.id,title:'筹备活动',date:null,dateLabel:'2024年',evidenceKind:'reported',content:'活动分工',sources:[{file:'方案.docx',sha256:'a'.repeat(64),locator:'分工'}]}]});
  try {
    assert.equal(new HeritageMembership(access).organization('teacher','student-union').rosterCount,1);
    const roster = archive.list('peer','student-union',{academicYear:'2024'});
    assert.equal(roster.length,2);
    assert.equal(roster[0].linkedUserId,undefined);
    assert.equal(roster[0].canViewTimeline,false);
    assert.equal(roster[0].canBind,false);
    assert.throws(() => archive.detail('peer',person.id),/无权/);
    assert.throws(() => archive.list('outsider','student-union'),/加入组织/);
    assert.equal(archive.list('teacher','student-union',{academicYear:'2024'})[0].canBind,false);
    assert.throws(() => archive.bind('peer',person.id,{userId:'target',expectedVersion:1}),/本人/);
    assert.throws(() => archive.bind('teacher',person.id,{userId:'missing',expectedVersion:1}),/本人/);
    assert.deepEqual(archive.bindingCandidates('peer',person.id,{q:'新账'}),[]);
    assert.deepEqual(archive.bindingCandidates('teacher',person.id,{q:'新账'}),[]);
    db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,displayName,role,startedAt) VALUES ('reviewed','target','student-union','union-3','张同学','member','2026-10-01')").run();
    new HeritageMembership(access).updateProfile('target',{realName:'张同学'});
    const before = db.prepare('SELECT count(*) n FROM heritage_memberships').get();
    const linked = archive.bind('target',person.id,{expectedVersion:1});
    assert.equal(linked.linkedUserId,undefined);
    assert.equal(linked.id,person.id);
    assert.equal(linked.version,2);
    assert.equal(archive.detail('target',person.id).entries[0].id,'e1');
    assert.equal(new HeritageMembership(access).bootstrap('target').linkedProfiles[0].id,person.id);
    assert.throws(() => archive.bind('teacher',person.id,{userId:'outsider',expectedVersion:1}),/本人/);
    assert.throws(() => archive.bind('teacher','roster-2',{userId:'target',expectedVersion:1}),/本人/);
    assert.equal(archive.detail('teacher','roster-2').person.linkedUserId,undefined);
    assert.deepEqual(db.prepare('SELECT count(*) n FROM heritage_memberships').get(),before);
    assert.equal((db.prepare('SELECT count(*) n FROM users').get() as any).n,5);
  } finally { db.close(); }
});
