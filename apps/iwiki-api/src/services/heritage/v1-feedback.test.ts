import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {initHeritageSchema} from './schema.js';
import {HeritageAccess} from './access.js';
import {HeritageMembership} from './membership.js';
import {HeritageStructure} from './structure.js';
import {HeritageDocuments} from './documents.js';
import {HeritageArchive} from './archive.js';
import {HeritageTestRoles} from './test-roles.js';
function fixture() {
 const db=new Database(':memory:'); db.pragma('foreign_keys=ON');
 db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('chief','market-chief'),('parent','market-parent'),('child','market-child'),('member','market-member'),('peer','market-peer'),('admin','market-admin');");
 initHeritageSchema(db);
 db.exec("INSERT INTO heritage_departments(id,organizationId,parentId,name) VALUES ('nested','student-union','union-3','子部门'),('deep','student-union','nested','小组');");
 for(const [id,user,dep,role] of [['chief','chief',null,'organization_leader'],['parent','parent','union-3','department_leader'],['child','child','nested','department_leader'],['member','member','deep','member'],['other','member','union-4','member'],['peer','peer','union-4','department_leader']])
 db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,displayName,startedAt) VALUES (?,?,'student-union',?,?,?,'2025-10-01')").run(id,user,dep,role,'实名'+user);
 const access=new HeritageAccess(db,u=>u==='admin');
 return {db,access,m:new HeritageMembership(access),s:new HeritageStructure(access),d:new HeritageDocuments(access),a:new HeritageArchive(access),roles:new HeritageTestRoles(access)};
}
const denied=(fn:()=>unknown,status:number)=>assert.throws(fn,(e:any)=>e.status===status);
test('ancestor leaders manage descendants, never siblings, and lose powers immediately on removal',()=>{
 const {access,s}=fixture();
 assert.equal(access.leads('parent','student-union','deep'),true); assert.equal(access.leads('parent','student-union','union-4'),false);
 denied(()=>s.removeMember('peer','student-union','member',{kind:'membership',expectedDepartmentId:'deep'}),403);
 s.removeMember('chief','student-union','parent',{kind:'membership',expectedDepartmentId:'union-3'});
 assert.equal(access.leads('parent','student-union','deep'),false);
});
test('real name is mandatory and profile is independent of Market nickname',()=>{
 const {m}=fixture(); denied(()=>m.apply('peer',{admissionYear:2025,organizationId:'turing',role:'member'}),400);
 m.updateProfile('peer',{realName:'张三'}); assert.equal(m.profile('peer').realName,'张三');
 assert.equal((m.apply('peer',{admissionYear:2025,organizationId:'turing',role:'member'}) as any).applicantName,'张三');
});
test('scoped remove and exit approval preserve other appointments and original records',()=>{
 const {m,s,db}=fixture();
 denied(()=>s.removeMember('parent','student-union','member',{kind:'membership',expectedDepartmentId:'nested'}),409);
 const leave=m.leave('member','member',{} ) as any; assert.equal(leave.kind,'leave');
 m.decide('parent',leave.id,{decision:'approved',expectedVersion:1});
 assert.ok((db.prepare("SELECT endedAt FROM heritage_memberships WHERE id='member'").get() as any).endedAt);
 assert.equal((db.prepare("SELECT endedAt FROM heritage_memberships WHERE id='other'").get() as any).endedAt,null);
});
test('selected membership movement does not move another role or linked archive',()=>{
 const {s,db}=fixture();
 db.exec("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('extra','member','student-union','deep','department_leader','2025-10-01'); INSERT INTO heritage_archived_people(id,name,organizationId,departmentId,contextLabel,importedBy,batchId,createdAt,linkedUserId) VALUES ('archive','实名成员','student-union','deep','','chief','batch','2025-10-01','member');");
 s.moveMember('parent','student-union','member',{kind:'membership',departmentId:'nested',expectedDepartmentId:'deep'});
 assert.equal((db.prepare("SELECT departmentId FROM heritage_memberships WHERE id='extra'").get() as any).departmentId,'deep');
 assert.equal((db.prepare("SELECT departmentId FROM heritage_archived_people WHERE id='archive'").get() as any).departmentId,'deep');
});
test('academic year uses September intersection and retains ended appointments',()=>{
 const {m,db}=fixture(); db.exec("UPDATE heritage_memberships SET startedAt='2024-09-01',endedAt='2025-09-01' WHERE id='member'");
 assert.ok(m.organization('chief','student-union',{academicYear:'2024'}).members.some((x:any)=>x.id==='member'));
 assert.ok(!m.organization('chief','student-union',{academicYear:'2025'}).members.some((x:any)=>x.id==='member'));
});
test('opaque roster references round trip without Market identity leakage',()=>{
 const {m,d,access}=fixture(); const roster=m.organization('chief','student-union');
 const member=roster.members.find((x:any)=>x.id==='member')!;
 assert.notEqual(member.userId,'member'); assert.ok(!JSON.stringify(roster).includes('market-'));
 assert.deepEqual(d.timeline('chief',member.userId,{organizationId:'student-union'}),[]);
 assert.equal(access.resolvePerson('chief',member.userId),'member');
});
test('leaders may edit shared descendant work, preserve version history and cannot change visibility or edit private work',()=>{
 const {d,db}=fixture(); db.exec("INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES ('activity','student-union','deep','活动','','2025-10-01','parent')");
 const record=d.save('member',{membershipId:'member',activityId:'activity',title:'原稿',content:'正文',reflection:'',visibility:'organization'}) as any;
 const body={title:'修订',content:'修改',reflection:'',visibility:'organization',expectedVersion:1};
 assert.equal(d.detail('parent',record.id).canManage,true); assert.equal(d.detail('parent',record.id).canDelete,false);
 denied(()=>d.save('peer',body,record.id),403); denied(()=>d.save('parent',{...body,visibility:'public'},record.id),403);
 d.save('parent',body,record.id); const history=d.history('parent',record.id); assert.equal(history.length,1); assert.equal(history[0].title,'原稿');
 denied(()=>d.save('parent',body,record.id),409); assert.equal(d.history('parent',record.id).length,1);
 const privateRecord=d.save('member',{membershipId:'member',activityId:'activity',title:'私密',content:'',reflection:'',visibility:'private'}) as any;
 denied(()=>d.save('parent',body,privateRecord.id),404);
});
test('test self approval requires a whitelist and active simulated scope',()=>{
 const {m,roles,db}=fixture();
 db.exec("INSERT INTO heritage_test_accounts(userId,createdAt) VALUES ('parent','2026-01-01')");
 const a=m.apply('parent',{admissionYear:2025,organizationId:'student-union',departmentId:'deep',role:'member',applicantName:'李四'}) as any;
 denied(()=>m.decide('parent',a.id,{decision:'approved',expectedVersion:1}),403);
 roles.switch('parent',{target:'department:union-3'});
 assert.ok(roles.state('parent').departments.some((x:any)=>x.id==='deep'));
 m.decide('parent',a.id,{decision:'approved',expectedVersion:1});
 const outside=m.apply('parent',{admissionYear:2025,organizationId:'student-union',departmentId:'union-4',role:'member',applicantName:'李四'}) as any;
 denied(()=>m.decide('parent',outside.id,{decision:'approved',expectedVersion:1}),403);
});
test('archive removal retains historical evidence and self-claim does not enumerate accounts',()=>{
 const {s,a,db}=fixture(); db.exec("INSERT INTO heritage_archived_people(id,name,organizationId,departmentId,contextLabel,importedBy,batchId,createdAt) VALUES ('archive','实名成员','student-union','deep','','chief','batch','2024-01-01')");
 assert.deepEqual(a.bindingCandidates('member','archive',{q:'market'}),[]);
 denied(()=>a.bind('chief','archive',{userId:'member',expectedVersion:1}),403);
 denied(()=>s.removeMember('parent','student-union','archive',{kind:'archive',expectedDepartmentId:'deep',expectedVersion:1}),409);
 assert.ok(db.prepare("SELECT id FROM heritage_archived_people WHERE id='archive'").get()); assert.ok(a.list('chief','student-union').some((x:any)=>x.id==='archive'));
 assert.equal(a.detail('chief','archive').person.name,'实名成员');
});
test('revoking the simulated appointment immediately blocks test self approval',()=>{
 const {m,roles,db,s}=fixture();
 db.exec("INSERT INTO heritage_test_accounts(userId,createdAt) VALUES ('parent','2026-01-01')"); roles.switch('parent',{target:'department:union-3'});
 const application=m.apply('parent',{admissionYear:2025,organizationId:'student-union',departmentId:'deep',role:'member',applicantName:'李四'}) as any;
 s.removeMember('chief','student-union','parent',{kind:'membership',expectedDepartmentId:'union-3'});
 denied(()=>m.decide('parent',application.id,{decision:'approved',expectedVersion:1}),403);
});
test('owner identifiers stay usable while account search cannot infer a Market identity',()=>{
 const {m,d}=fixture();
 const own=m.organization('member','student-union').members.find((x:any)=>x.id==='member')!;
 assert.equal(own.userId,'member'); assert.deepEqual(d.timeline('member',own.userId,{organizationId:'student-union'}),[]);
 assert.deepEqual(m.users('admin',{q:'market-member'}),[]);
 m.updateProfile('member',{realName:'实名成员'});
 const found=m.users('admin',{q:'实名成员'}) as any[]; assert.equal(found.length,1); assert.match(found[0].id,/^person_/); assert.equal(found[0].name,'实名成员');
 assert.equal(m.bootstrap('member').realName,'实名成员');
});
test('profile renaming alone cannot claim an archive without a matching approved appointment name',()=>{
 const {m,a,db}=fixture();
 db.exec("INSERT INTO heritage_archived_people(id,name,organizationId,departmentId,contextLabel,importedBy,batchId,createdAt) VALUES ('archive','张三','student-union','deep','','chief','batch','2024-01-01')");
 m.updateProfile('member',{realName:'张三'});
 denied(()=>a.bind('member','archive',{expectedVersion:1}),403);
 db.prepare("UPDATE heritage_memberships SET displayName='张三' WHERE id='member'").run();
 const linked=a.bind('member','archive',{expectedVersion:1}); assert.equal(linked.linkedUserId,undefined);
 assert.equal(a.detail('chief','archive').person.isLinked,false); assert.equal(a.detail('member','archive').person.isLinked,true);
});
test('grade/ancestor material and activity filtering includes descendants without siblings',()=>{
 const {d,a,db}=fixture();
 db.exec("INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES ('deep-activity','student-union','deep','子部门活动','','2025-10-01','chief'),('sibling-activity','student-union','union-4','旁支活动','','2025-10-01','chief'); INSERT INTO heritage_archive_documents(id,organizationId,departmentId,title,content,fileKind,fileName,sha256,sizeBytes,createdBy,createdAt) VALUES ('doc','student-union','deep','资料','正文','txt','资料.txt','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',10,'chief','2025-10-01');");
 const record=d.save('member',{membershipId:'member',activityId:'deep-activity',title:'资料',content:'',reflection:'',visibility:'public'}) as any;
 db.prepare("INSERT INTO heritage_files(id,recordId,name,sizeBytes,createdAt) VALUES ('deep-file',?,'资料附件.txt',10,'2025-10-02')").run(record.id);
 assert.deepEqual(d.activities('parent',{organizationId:'student-union',departmentId:'union-3'}).map(x=>x.id),['deep-activity']);
 assert.deepEqual(d.list('parent',{organizationId:'student-union',departmentId:'union-3'},true).map(x=>x.id),[record.id]);
 assert.deepEqual(a.libraryDocuments('parent',{organizationId:'student-union',departmentId:'union-3'}).map(x=>x.id),['doc']);
});
test('ancestor leader can relocate descendants only within their managed subtree',()=>{
 const {s,db}=fixture();
 db.exec("INSERT INTO heritage_departments(id,organizationId,parentId,name) VALUES ('branch','student-union','union-3','同范围分支')");
 assert.equal((s.save('parent',{parentId:'branch',expectedVersion:1},'nested') as any).parentId,'branch');
 denied(()=>s.save('parent',{parentId:'union-4',expectedVersion:2},'nested'),403);
 denied(()=>s.save('child',{parentId:'union-3',expectedVersion:2},'nested'),403);
});
test('ancestor timeline department filter includes descendant appointments',()=>{
 const {d,db,m}=fixture();
 db.exec("INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES ('activity','student-union','deep','活动','','2025-10-01','parent')");
 const record=d.save('member',{membershipId:'member',activityId:'activity',title:'工作',content:'',reflection:'',visibility:'organization'}) as any;
 const ref=m.organization('parent','student-union').members.find((r:any)=>r.id==='member')!.userId;
 assert.deepEqual(d.timeline('parent',ref,{organizationId:'student-union',departmentId:'union-3'}).map(r=>r.id),[record.id]);
});
test('academic-year intersection handles timestamps within September first accurately',()=>{
 const {m,db}=fixture();
 db.exec("UPDATE heritage_memberships SET startedAt='2024-09-01T00:00:00Z',endedAt='2025-09-01T12:00:00Z' WHERE id='member'");
 assert.ok(m.organization('chief','student-union',{academicYear:'2025'}).members.some((r:any)=>r.id==='member'));
 db.exec("UPDATE heritage_memberships SET endedAt='2025-09-01T00:00:00Z' WHERE id='member'");
 assert.ok(!m.organization('chief','student-union',{academicYear:'2025'}).members.some((r:any)=>r.id==='member'));
});
test('legacy saved evaluation reports and workbook exports scrub old Market identity fields',async()=>{
 const {db,access}=fixture();
 const {HeritageEvaluationReports}=await import('./evaluation-reports.js'); const {evaluationWorkbook}=await import('./evaluation-workbook.js'); const {default:Zip}=await import('adm-zip');
 db.exec("INSERT INTO heritage_teachers(userId,grantedBy) VALUES ('parent','chief')");
 const snapshot={id:'legacy',createdAt:'2025-10-01',teacherName:'market-parent',periodStart:'2025-09-01',periodEnd:'2026-08-31',organizationId:'student-union',organizationName:'学生会',departmentId:null,departmentName:'全部部门',rows:[{membershipId:'member',userId:'member',name:'market-member',avatar:'market-avatar',organizationId:'student-union',organizationName:'学生会',departmentId:'deep',departmentName:'小组',role:'member',startedAt:'2025-10-01',endedAt:null,evaluation:null}],archives:[{personId:'archive',name:'实名档案',organizationName:'学生会',departmentName:'小组',roleTitle:'成员',termLabel:'2025',ratings:[{rating:'优秀',teacherName:'market-parent',updatedAt:'2025-10-01'}]}],total:1,evaluated:0,missing:1};
 db.prepare("INSERT INTO heritage_evaluation_reports(id,teacherId,createdAt,snapshot) VALUES ('legacy','parent','2025-10-01',?)").run(JSON.stringify(snapshot));
 const reports=new HeritageEvaluationReports(access); const report=reports.detail('parent','legacy');
 assert.match(report.rows[0].userId,/^person_/); assert.ok(!JSON.stringify(report).includes('market-'));
 const zip=new Zip(evaluationWorkbook(report)); const xml=zip.getEntries().filter(e=>e.entryName.endsWith('.xml')).map(e=>zip.readAsText(e)).join(''); assert.ok(!xml.includes('market-'));
});
test('profile, leave, record history and scoped removal routes enforce the public contract',async()=>{
 const {db}=fixture(); const {default:express}=await import('express'); const {createHeritageRouter}=await import('../../routes/heritage.js');
 const {mkdtempSync,rmSync,realpathSync}=await import('node:fs'); const {tmpdir}=await import('node:os'); const {join}=await import('node:path');
 const root=realpathSync(mkdtempSync(join(tmpdir(),'heritage-v1-routes-'))); const app=express();
 app.use(createHeritageRouter({db,privateRoot:root,isAdmin:u=>u==='admin',authMiddleware:(req,_res,next)=>{(req as any).user={id:req.header('X-Actor')??'member'};next();}}));
 const server=app.listen(0,'127.0.0.1'); await new Promise<void>(resolve=>server.once('listening',resolve));
 const port=(server.address() as any).port;
 const call=(path:string,actor='member',method='GET',body?:unknown)=>fetch(`http://127.0.0.1:${port}${path}`,{method,headers:{'X-Actor':actor,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 try {
  const saved=await call('/profile','member','PUT',{realName:'张三'}); assert.equal(saved.status,200); assert.equal((await saved.json()).realName,'张三');
  const boot=await (await call('/bootstrap')).json(); assert.equal(boot.user.id,'member'); assert.equal(boot.realName,'张三');
  const roster=await (await call('/organizations/student-union','chief')).json(); const ref=roster.members.find((r:any)=>r.id==='member').userId;
  assert.match(ref,/^person_/); assert.equal((await call(`/members/${ref}/timeline?organizationId=student-union`,'chief')).status,200);
  assert.equal((await call('/members/member/timeline?organizationId=student-union','chief')).status,404);
  const leave=await call('/memberships/member/leave','member','POST',{}); assert.equal(leave.status,201); const application=await leave.json(); assert.equal(application.kind,'leave');
  assert.equal((await call(`/applications/${application.id}/decision`,'parent','POST',{decision:'approved',expectedVersion:1})).status,200);
  assert.equal((await call('/memberships/other/leave','peer','POST',{})).status,404);
  assert.equal((await call('/organizations/student-union/members/other','parent','DELETE',{kind:'membership',expectedDepartmentId:'union-4',expectedVersion:1})).status,403);
  assert.equal((await call('/organizations/student-union/members/other','chief','DELETE',{kind:'membership',expectedDepartmentId:'union-4',expectedVersion:1})).status,200);
  const recordDB="INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES ('activity','student-union','deep','活动','','2025-10-01','chief'); INSERT INTO heritage_records(id,userId,membershipId,activityId,organizationId,departmentId,title,content,reflection,visibility,createdAt,updatedAt) VALUES ('record','member','member','activity','student-union','deep','原始','原文','','organization','2025-10-01','2025-10-01')";
  db.exec(recordDB);
  assert.equal((await call('/records/record','parent','PUT',{title:'修订',content:'改文',reflection:'',visibility:'organization',expectedVersion:1})).status,200);
  const history=await (await call('/records/record/history','chief')).json(); assert.equal(history[0].title,'原始'); assert.match(history[0].editorId,/^person_/);
 } finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));rmSync(root,{recursive:true,force:true});db.close();}
});
test('admin grants cannot reveal the mapping from another actual account ID to its opaque reference',()=>{
 const {m,access}=fixture();
 denied(()=>m.grant('admin',{userId:'member',role:'teacher'}),404);
 const reference=m.organization('chief','student-union').members.find((r:any)=>r.id==='member')!.userId;
 m.grant('admin',{userId:reference,role:'teacher'}); assert.equal(access.teacher('member'),true);
});
test('legacy optional application nicknames are hidden in pending and decision responses',()=>{
 const {db,m}=fixture();
 db.exec("INSERT INTO heritage_applications(id,userId,organizationId,departmentId,role,applicantName,createdAt,admissionYear) VALUES ('legacy-app','member','student-union','nested','member','SECRET-OLD-MARKET-NAME','2025-01-01',2025); UPDATE users SET name='NEW-MARKET-NAME' WHERE id='member'");
 const pending=m.applications('chief',{}); assert.ok(!JSON.stringify(pending).includes('SECRET-OLD-MARKET-NAME'));
 const decided=m.decide('chief','legacy-app',{decision:'approved',expectedVersion:1}); assert.ok(!JSON.stringify(decided).includes('SECRET-OLD-MARKET-NAME'));
 assert.equal((db.prepare("SELECT applicantName FROM heritage_applications WHERE id='legacy-app'").get() as any).applicantName,'SECRET-OLD-MARKET-NAME');
});
test('saved explicit real name overrides legacy nickname copies across roster reports and workbook',async()=>{
 const {db,m,access}=fixture(); const {HeritageEvaluationReports}=await import('./evaluation-reports.js'); const {evaluationWorkbook}=await import('./evaluation-workbook.js'); const {default:Zip}=await import('adm-zip');
 db.exec("UPDATE heritage_memberships SET displayName='SECRET-OLD-MARKET-NAME' WHERE userId='member'; UPDATE users SET name='NEW-MARKET-NAME' WHERE id='member'; INSERT INTO heritage_teachers(userId,grantedBy) VALUES ('chief','admin')");
 m.updateProfile('member',{realName:'张三'});
 const roster=m.organization('chief','student-union'); const row=roster.members.find((r:any)=>r.id==='member')!; assert.equal(row.name,'张三'); assert.equal(row.displayName,'张三');
 const reports=new HeritageEvaluationReports(access); const filter={periodStart:'2025-09-01',periodEnd:'2026-08-31',organizationId:'student-union'};
 const preview=reports.preview('chief',filter); assert.ok(!JSON.stringify(preview).includes('SECRET-OLD-MARKET-NAME'));
 const report=reports.create('chief',{...filter,allowIncomplete:true}); assert.ok(!JSON.stringify(report).includes('SECRET-OLD-MARKET-NAME'));
 const zip=new Zip(evaluationWorkbook(reports.detail('chief',report.id))); assert.ok(!zip.getEntries().filter(e=>e.entryName.endsWith('.xml')).map(e=>zip.readAsText(e)).join('').includes('SECRET-OLD-MARKET-NAME'));
});
test('unverified legacy names stay stored but never become fallback heritage real names',()=>{
 const {db,m,access}=fixture(); db.exec("UPDATE heritage_memberships SET displayName='SECRET-OLD-MARKET-NAME' WHERE userId='member'; UPDATE users SET name='NEW-MARKET-NAME' WHERE id='member'");
 assert.equal(access.realName('member'),'未填写实名'); assert.ok(!JSON.stringify(m.organization('chief','student-union')).includes('SECRET-OLD-MARKET-NAME'));
 assert.equal((db.prepare("SELECT displayName FROM heritage_memberships WHERE id='member'").get() as any).displayName,'SECRET-OLD-MARKET-NAME');
});
test('record history enforces each old organization private and public visibility for outsiders and revoked members',()=>{
 const {db,d}=fixture(); db.exec("INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES ('history-act','student-union','deep','活动','','2025-10-01','chief')");
 const r=d.save('member',{membershipId:'member',activityId:'history-act',title:'资料',content:'ORG-SECRET',reflection:'',visibility:'organization'}) as any;
 d.save('member',{title:'资料',content:'PUBLIC-SUMMARY',reflection:'',visibility:'public',expectedVersion:1},r.id);
 assert.deepEqual(d.history('admin',r.id),[]); assert.equal(d.history('member',r.id).length,1); assert.equal(d.history('peer',r.id).length,1);
 db.exec("UPDATE heritage_memberships SET endedAt='2026-10-21' WHERE userId='peer'; INSERT INTO heritage_teachers(userId,grantedBy) VALUES ('chief','admin')");
 assert.deepEqual(d.history('peer',r.id),[]); assert.equal(d.history('chief',r.id).length,1);
 d.save('member',{title:'资料',content:'PRIVATE-SECRET',reflection:'',visibility:'private',expectedVersion:2},r.id);
 d.save('member',{title:'资料',content:'PUBLIC-FINAL',reflection:'',visibility:'public',expectedVersion:3},r.id);
 assert.deepEqual(d.history('admin',r.id).map(r=>r.visibility),['public']);
 assert.deepEqual(d.history('chief',r.id).map(r=>r.visibility),['public','organization']);
 assert.equal(d.history('member',r.id).length,3);
});
test('eligible selfclaim owner can reach the archive detail while unrelated same-name users cannot',()=>{
 const {db,m,a}=fixture();
 const app=m.apply('peer',{admissionYear:2025,organizationId:'student-union',departmentId:'deep',role:'member',realName:'张三'}) as any;
 m.decide('chief',app.id,{decision:'approved',expectedVersion:1});
 db.exec("INSERT INTO heritage_archived_people(id,name,organizationId,departmentId,contextLabel,importedBy,batchId,createdAt) VALUES ('eligible-archive','张三','student-union','deep','','chief','batch','2024-01-01')");
 const item=a.list('peer','student-union').find((r:any)=>r.id==='eligible-archive')!; assert.equal(item.canBind,true); assert.equal(item.canViewTimeline,true);
 assert.equal(a.detail('peer','eligible-archive').person.canBind,true);
 m.updateProfile('member',{realName:'张三'}); denied(()=>a.detail('member','eligible-archive'),404);
});
test('dated roster count deduplicates people with multiple appointments and excludes undated archives',()=>{
 const {db,m}=fixture(); db.exec("INSERT INTO heritage_archived_people(id,name,organizationId,departmentId,contextLabel,importedBy,batchId,createdAt,linkedUserId) VALUES ('undated','成员','student-union','deep','','chief','batch','2024-01-01','member')");
 const result=m.organization('chief','student-union',{academicYear:'2025'}); assert.equal(result.rosterCount,5); assert.equal(result.members.length,6);
});
