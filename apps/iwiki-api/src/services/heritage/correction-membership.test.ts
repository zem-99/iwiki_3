import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import express from 'express';
import {mkdtempSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initHeritageSchema} from './schema.js';
import {HeritageAccess} from './access.js';
import {HeritageMembership} from './membership.js';
import {HeritageStructure} from './structure.js';
import {HeritageArchive} from './archive.js';
import {HeritageDocuments} from './documents.js';
import {HeritageFiles} from './files.js';
import {createHeritageRouter} from '../../routes/heritage.js';
function fixture() {
 const db=new Database(':memory:'); db.pragma('foreign_keys=ON');
 db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('chief','market-chief'),('parent','market-parent'),('member','market-member'),('peer','market-peer'),('admin','market-admin');");
 initHeritageSchema(db);
 db.exec("INSERT INTO heritage_departments(id,organizationId,parentId,name) VALUES ('nested','student-union','union-3','子部门');");
 for(const [id,user,org,dep,role] of [['chief','chief','student-union',null,'organization_leader'],['parent','parent','student-union','union-3','department_leader'],['member','member','student-union','nested','member'],['other','member','student-union','union-4','member'],['external','member','turing',null,'member'],['peer','peer','student-union','union-4','department_leader']])
 db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,displayName,startedAt) VALUES (?,?,?,?,?,?,'2025-10-01')").run(id,user,org,dep,role,'实名'+user);
 db.exec("INSERT INTO heritage_archived_people(id,name,organizationId,departmentId,contextLabel,importedBy,batchId,createdAt,linkedUserId) VALUES ('archive','实名成员','student-union','nested','','chief','batch','2024-01-01','member');");
 const access=new HeritageAccess(db,u=>u==='admin');
 return {db,access,m:new HeritageMembership(access),s:new HeritageStructure(access),a:new HeritageArchive(access),d:new HeritageDocuments(access)};
}
const denied=(fn:()=>unknown,status:number)=>assert.throws(fn,(e:any)=>e.status===status);
test('linked archive plus two positions counts one person, never zero or twice',()=>{
 const {m,db}=fixture();
 db.exec("DELETE FROM heritage_memberships WHERE id='other'; INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('second','member','student-union','nested','department_leader','2025-10-01')");
 assert.equal(m.organization('chief','student-union').rosterCount,4);
});
test('ended appointments cannot edit, withdraw or attach files, while own history stays readable',()=>{
 const {db,d,s,m,a,access}=fixture();
 db.exec("INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES ('act','student-union','nested','活动','','2025-10-01','chief')");
 const record=d.save('member',{membershipId:'member',activityId:'act',title:'原稿',content:'正文',reflection:'',visibility:'organization'}) as any;
 s.removeMember('chief','student-union','member',{kind:'membership',expectedDepartmentId:'nested',expectedVersion:1});
 const body={title:'篡改',content:'',reflection:'',visibility:'organization',expectedVersion:1};
 denied(()=>d.save('member',body,record.id),403);
 denied(()=>d.remove('member',record.id,1),403);
 const dir=mkdtempSync(join(realpathSync(tmpdir()),'heritage-ended-'));
 try {denied(()=>new HeritageFiles(access,dir).upload('member',record.id,'file.txt',Buffer.from('a')),403);} finally {rmSync(dir,{recursive:true,force:true});}
 assert.equal(d.detail('member',record.id).content,'正文');
 db.exec("UPDATE heritage_memberships SET endedAt='2026-10-21' WHERE userId='member' AND organizationId='student-union'");
 denied(()=>m.organization('member','student-union'),403);
 denied(()=>a.list('member','student-union'),403);
 assert.equal(a.detail('member','archive').person.name,'实名成员');
 assert.equal(d.timeline('member','member',{organizationId:'student-union'}).length,1);
});
test('archive removal revokes linked account branch and preserves archive and independent appointments',()=>{
 const {s,db,a}=fixture();
 const result=s.removeMember('parent','student-union','archive',{kind:'archive',expectedDepartmentId:'nested',expectedVersion:1}) as any;
 assert.equal(result.endedCount,1);
 assert.ok((db.prepare("SELECT endedAt FROM heritage_memberships WHERE id='member'").get() as any).endedAt);
 assert.equal((db.prepare("SELECT endedAt FROM heritage_memberships WHERE id='other'").get() as any).endedAt,null);
 assert.equal((db.prepare("SELECT endedAt FROM heritage_archived_people WHERE id='archive'").get() as any).endedAt,null);
 assert.ok(a.list('chief','student-union').some((p:any)=>p.id==='archive'));
 db.exec("UPDATE heritage_archived_people SET linkedUserId=NULL WHERE id='archive'");
 denied(()=>s.removeMember('parent','student-union','archive',{kind:'archive',expectedDepartmentId:'nested',expectedVersion:1}),409);
});
test('historical roster uses explicit term and dated entries; unknown years never become selected year',()=>{
 const {db,a,m}=fixture();
 db.exec("UPDATE heritage_archived_people SET termLabel='2024—2025学年' WHERE id='archive'; UPDATE heritage_memberships SET startedAt='2024-09-01',endedAt='2025-09-01' WHERE id='member'; INSERT INTO heritage_archived_people(id,name,organizationId,departmentId,contextLabel,importedBy,batchId,createdAt,termLabel) VALUES ('spring','春季成员','student-union',NULL,'','chief','b','2026-10-21','2025年春季'),('unknown','未知成员','student-union',NULL,'','chief','b','2026-10-21','');");
 const selected=(a.list as any)('chief','student-union',{academicYear:'2024'});
 assert.deepEqual(selected.map((p:any)=>p.id).sort(),['archive','spring']);
 assert.equal(m.organization('chief','student-union',{academicYear:'2024'}).rosterCount,2);
 assert.deepEqual((a.list as any)('chief','student-union',{academicYear:'2026'}),[]);
});
test('partial source dates retain historical people without treating import time or class grade as appointment date',()=>{
 const {db,a}=fixture();
 db.exec("UPDATE heritage_archived_people SET linkedUserId=NULL,termLabel='2024年' WHERE id='archive'; INSERT INTO heritage_archived_people(id,name,organizationId,departmentId,contextLabel,importedBy,batchId,createdAt) VALUES ('dated-label','按来源月份','student-union',NULL,'','chief','b','2026-10-21'),('class-grade','班级未知任期','student-union',NULL,'2024级一班','chief','b','2026-10-21'); INSERT INTO heritage_archived_entries(id,personId,title,date,dateLabel,evidenceKind,content,sources,importedBy,batchId,createdAt) VALUES ('partial','dated-label','筹备',NULL,'2025年春季','planned','','[]','chief','b','2026-10-21')");
 assert.deepEqual(a.list('chief','student-union',{academicYear:'2024'}).map((p:any)=>p.id).sort(),['archive','dated-label']);
 assert.deepEqual(a.list('chief','student-union').map((p:any)=>p.id),['class-grade']);
});
test('removing an annual department preserves historical source documents and stable references',()=>{
 const {db,s}=fixture();
 db.exec("INSERT INTO heritage_departments(id,organizationId,name) VALUES ('retired','student-union','历史部门'); INSERT INTO heritage_archive_documents(id,organizationId,departmentId,title,content,fileKind,fileName,sha256,sizeBytes,createdBy,createdAt) VALUES ('source','student-union','retired','历史原件','','txt','a.txt','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',1,'chief','2026-10-21')");
 s.remove('chief','retired',1);
 assert.ok(!new HeritageMembership(new HeritageAccess(db)).organization('chief','student-union').departments.some(d=>d.id==='retired'));
 assert.equal((db.prepare("SELECT departmentId FROM heritage_archive_documents WHERE id='source'").get() as any).departmentId,'retired');
 assert.ok(new HeritageArchive(new HeritageAccess(db)).libraryDocuments('chief',{organizationId:'student-union'}).some(d=>d.id==='source'));
 assert.ok(db.prepare("SELECT id FROM heritage_departments WHERE id='retired'").get());
});
test('roster uses opaque person keys without exposing bindings and keeps historical assessment roster',()=>{
 const {a,m,db,access}=fixture();
 const profile=a.list('chief','student-union')[0];
 const appointment=m.organization('chief','student-union').members.find((m:any)=>m.id==='member')!;
 assert.equal(profile.personKey,access.personRef('member'));
 assert.equal(appointment.personKey,profile.personKey);
 assert.equal(profile.linkedUserId,undefined);
 assert.equal(profile.canRevokeAccess,true);
 db.exec("UPDATE heritage_archived_people SET termLabel='2024—2025学年' WHERE id='archive'");
 assert.equal(a.list('chief','student-union').length,0);
 assert.equal((a.list as any)('chief','student-union',{scope:'all'}).length,1);
 db.exec("UPDATE heritage_memberships SET endedAt='2026-10-21' WHERE userId='member' AND organizationId='student-union'");
 assert.equal((a.list as any)('chief','student-union',{scope:'all'})[0].canRevokeAccess,false);
});
test('new maintenance routes enforce scope, versions and transactional person revocation',async()=>{
 const {db}=fixture(); const dir=mkdtempSync(join(realpathSync(tmpdir()),'heritage-correction-')); const app=express();
 app.use(createHeritageRouter({db,privateRoot:dir,isAdmin:u=>u==='admin',authMiddleware:(req,_res,next)=>{req.user={id:req.header('x-user')||'chief'} as any;next();}}));
 const server=app.listen(0); await new Promise<void>(r=>server.once('listening',r)); const port=(server.address() as any).port;
 const call=(path:string,user='chief',method='GET',body?:unknown)=>fetch(`http://127.0.0.1:${port}${path}`,{method,headers:{'x-user':user,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 try {
  assert.equal((await call('/organizations/student-union/members/member','chief','DELETE',{kind:'membership',expectedDepartmentId:'nested'})).status,400);
  const count=(db.prepare('SELECT count(*) n FROM users').get() as any).n;
  const created=await call('/archives','parent','POST',{organizationId:'student-union',departmentId:'nested',name:'新增实名',roleTitle:'宣讲负责人',termLabel:'2024—2025学年',contextLabel:''});
  assert.equal(created.status,201); const person=await created.json() as any;
  assert.equal((db.prepare('SELECT count(*) n FROM users').get() as any).n,count);
  assert.equal(person.linkedUserId,undefined);
  assert.equal((await call(`/archives/${person.id}`,'peer','PUT',{name:'越权',departmentId:'nested',roleTitle:'部长',termLabel:'',contextLabel:'',expectedVersion:1})).status,403);
  assert.equal((await call(`/archives/${person.id}`,'parent','PUT',{name:'修订实名',departmentId:'nested',roleTitle:'部长',termLabel:'2024—2025学年',contextLabel:'',expectedVersion:1})).status,200);
  assert.equal((await call(`/archives/${person.id}`,'parent','PUT',{name:'旧版本',departmentId:'nested',roleTitle:'部长',termLabel:'',contextLabel:'',expectedVersion:1})).status,409);
  const update={departmentId:'nested',expectedDepartmentId:'nested',positionTitle:'部长',role:'department_leader',expectedVersion:1};
  assert.equal((await call('/organizations/student-union/members/member/appointment','parent','PUT',update)).status,403);
  const updated=await call('/organizations/student-union/members/member/appointment','parent','PUT',{...update,role:'member',positionTitle:'骨干'}); assert.equal(updated.status,200); const appointment=await updated.json() as any;
  assert.equal(appointment.id,'member'); assert.equal(appointment.positionTitle,'骨干');
  assert.equal((db.prepare("SELECT endedAt FROM heritage_memberships WHERE id='member'").get() as any).endedAt,null);
  assert.equal((await call('/organizations/student-union/members/other/appointment','parent','PUT',{...update,expectedDepartmentId:'union-4'})).status,403);
  assert.equal((await call(`/organizations/student-union/members/${appointment.id}/revocation?kind=membership&departmentId=union-3`,'peer')).status,403);
  const preview=await (await call(`/organizations/student-union/members/${appointment.id}/revocation?kind=membership&departmentId=union-3`,'parent')).json() as any;
  assert.equal(preview.appointments.length,1);
  const path=`/organizations/student-union/members/${appointment.id}/revocation`;
  assert.equal((await call(path,'parent','POST',{kind:'membership',departmentId:'union-3',expectedMemberships:[{id:appointment.id,version:99}]})).status,409);
  assert.equal((db.prepare('SELECT endedAt FROM heritage_memberships WHERE id=?').get(appointment.id) as any).endedAt,null);
  const done=await call(path,'parent','POST',{kind:'membership',departmentId:'union-3',expectedMemberships:preview.appointments.map((a:any)=>({id:a.id,version:a.version}))});
  assert.equal(done.status,200); assert.equal(((await done.json()) as any).endedCount,1);
  assert.equal((db.prepare("SELECT endedAt FROM heritage_memberships WHERE id='external'").get() as any).endedAt,null);
  const orgPreview=await (await call('/organizations/student-union/members/other/revocation?kind=membership')).json() as any;
  assert.deepEqual(orgPreview.appointments.map((a:any)=>a.id),['other']);
  assert.equal((await call('/organizations/student-union/members/other/revocation','chief','POST',{kind:'membership',departmentId:null,expectedMemberships:orgPreview.appointments.map((a:any)=>({id:a.id,version:a.version}))})).status,200);
  assert.equal((await call('/organizations/student-union','member')).status,403);
  const year=await call('/archives?organizationId=student-union&academicYear=2024'); assert.equal(year.status,200); assert.ok(((await year.json()) as any[]).some(p=>p.id===person.id));
 } finally {await new Promise<void>(r=>server.close(()=>r()));rmSync(dir,{recursive:true,force:true});db.close();}
});


test('position title correction preserves the appointment and its own editable contribution',()=>{
 const {db,s,d}=fixture();
 db.exec("INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES ('title-act','student-union','nested','活动','','2025-10-01','chief')");
 const record=d.save('member',{membershipId:'member',activityId:'title-act',title:'原稿',content:'正文',reflection:'',visibility:'organization'}) as any;
 const result=s.updateAppointment('chief','student-union','member',{departmentId:'nested',expectedDepartmentId:'nested',role:'member',positionTitle:'技术骨干',expectedVersion:1}) as any;
 assert.equal(result.id,'member'); assert.equal(result.version,2);
 assert.equal((db.prepare("SELECT endedAt FROM heritage_memberships WHERE id='member'").get() as any).endedAt,null);
 assert.equal(d.detail('member',record.id).canManage,true);
 assert.equal(d.save('member',{title:'原稿修改',content:'新正文',reflection:'',visibility:'organization',expectedVersion:1},record.id).content,'新正文');
});
