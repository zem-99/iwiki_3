import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import express from 'express';
import {mkdtempSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHeritageRouter} from '../../routes/heritage.js';
import { initHeritageSchema } from './schema.js';
import { HeritageAccess } from './access.js';
import { HeritageMembership } from './membership.js';
import { HeritageStructure } from './structure.js';
const date=new Date(), current=date.getFullYear()-(date.getMonth()<8?1:0);
function fixture(){
 const db=new Database(':memory:');db.pragma('foreign_keys=ON');
 db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT);INSERT INTO users VALUES('leader','总负责人'),('dept','部门负责人'),('member','成员');");initHeritageSchema(db);
 db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('lead','leader','student-union',NULL,'organization_leader',?)").run(`${current}-09-01`);
 db.prepare("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('dep','dept','student-union','union-3','department_leader',?)").run(`${current}-09-01`);
 const access=new HeritageAccess(db);return {db,access,membership:new HeritageMembership(access),structure:new HeritageStructure(access)};
}
test('各学年的部门改名和移动独立保存，重启后仍独立',()=>{
 const {db,access,membership,structure}=fixture();try{
  const old=membership.organization('leader','student-union',{academicYear:current-2}) as any;
  const node=old.departments.find((d:any)=>d.id==='union-3');assert.ok(node);
  const changed=structure.save('leader',{name:'往届文体中心',parentId:null,expectedVersion:node.version,academicYear:current-2},node.id) as any;
  assert.equal(changed.name,'往届文体中心');
  const newer=membership.organization('leader','student-union',{academicYear:current-1}) as any;
  assert.equal(newer.departments.find((d:any)=>d.id===node.id)!.name,'文体部','尚未打开的其他学年也不能被污染');
  assert.equal(newer.departments.find((d:any)=>d.id===node.id)!.parentId,'union-presidium');
  assert.equal(membership.organization('leader','student-union').departments.find((d:any)=>d.id===node.id)!.name,'文体部');
  const restarted=new HeritageMembership(new HeritageAccess(db));
  assert.equal(restarted.organization('leader','student-union',{academicYear:current-2}).departments.find((d:any)=>d.id===node.id)!.name,'往届文体中心');
  assert.throws(()=>structure.save('leader',{name:'冲突',expectedVersion:node.version,academicYear:current-2},node.id),/刷新/);
 }finally{db.close();}
});
test('当前年新增部门不出现在历史学年，历史年新增不进入当前申请选项',()=>{
 const {db,membership,structure}=fixture();try{
  const now=structure.save('leader',{organizationId:'student-union',name:'今年新增部',parentId:null,academicYear:current}) as any;
  const past=membership.organization('leader','student-union',{academicYear:current-3});
  assert.ok(!past.departments.some((d:any)=>d.id===now.id));
  const before=structure.save('leader',{organizationId:'student-union',name:'往届特设组',parentId:null,academicYear:current-3}) as any;
  assert.ok(!membership.bootstrap('leader').departments.some((d:any)=>d.id===before.id));
  assert.throws(()=>membership.apply('member',{organizationId:'student-union',departmentId:before.id,role:'member',applicantName:'张同学',admissionYear:current-2}),/当前学年|有效部门/);
  assert.equal(membership.organization('leader','student-union',{academicYear:current-3}).departments.find((d:any)=>d.id===before.id)!.name,'往届特设组');
 }finally{db.close();}
});
test('删除一个学年的部门不会删除其他学年节点和历史记录',()=>{
 const {db,membership,structure}=fixture();try{
  const a=structure.save('leader',{organizationId:'student-union',name:'阶段工作组',parentId:null,academicYear:current-1}) as any;
  const old=membership.organization('leader','student-union',{academicYear:current-1});
  db.prepare("INSERT INTO heritage_archived_people(id,organizationId,departmentId,name,contextLabel,importedBy,batchId,createdAt,termLabel) VALUES('past','student-union',?,'往届同学','','leader','b','2024-01-01',?)").run(a.id,`${current-2}—${current-1}学年`);
  structure.remove('leader',a.id,a.version,current-1);
  assert.ok(!membership.organization('leader','student-union',{academicYear:current-1}).departments.some((d:any)=>d.id===a.id));
  assert.equal((db.prepare("SELECT departmentId FROM heritage_archived_people WHERE id='past'").get() as any).departmentId,a.id);
  assert.ok(db.prepare('SELECT 1 FROM heritage_departments WHERE id=?').get(a.id),'稳定部门注册仍保留');
  const legacy=old.departments.find((d:any)=>d.id==='union-4');assert.ok(legacy);
  structure.remove('leader',legacy.id,legacy.version,current-1);
  assert.ok(membership.organization('leader','student-union').departments.some((d:any)=>d.id===legacy.id));
 }finally{db.close();}
});
test('历史学年写入只允许当前总负责人，部门循环与跨年父节点被拒',()=>{
 const {db,membership,structure}=fixture();try{
  const old=membership.organization('leader','student-union',{academicYear:current-1});
  const node=old.departments.find((d:any)=>d.id==='union-3');assert.ok(node);
  assert.throws(()=>structure.save('dept',{name:'越权',expectedVersion:node.version,academicYear:current-1},node.id),/总负责人|权限/);
  assert.throws(()=>structure.save('leader',{parentId:'union-3',expectedVersion:1,academicYear:current-1},'union-presidium'),/子部门|循环/);
  const onlyNow=structure.save('leader',{organizationId:'student-union',name:'本年',parentId:null,academicYear:current}) as any;
  assert.throws(()=>structure.save('leader',{parentId:onlyNow.id,expectedVersion:node.version,academicYear:current-1},node.id),/所选学年|不存在/);
  assert.throws(()=>structure.save('member',{organizationId:'student-union',name:'越权',parentId:null,academicYear:current}),/权限/);
 }finally{db.close();}
});
test('当前年部门删去后无效申请被拒，后续初始化不复活已删除节点',()=>{
 const {db,access,membership,structure}=fixture();try{
  const node=membership.organization('leader','student-union').departments.find((d:any)=>d.id==='union-4');assert.ok(node);
  structure.remove('leader',node.id,node.version,current);
  assert.throws(()=>access.scopeCurrent('student-union',node.id),/当前学年|有效部门/);
  assert.ok(!new HeritageMembership(new HeritageAccess(db)).bootstrap('leader').departments.some((d:any)=>d.id===node.id));
  assert.ok(membership.organization('leader','student-union',{academicYear:current-1}).departments.some((d:any)=>d.id===node.id));
 }finally{db.close();}
});

test('当前年显示的未标任期实名名录阻止删除其部门',()=>{
 const {db,membership,structure}=fixture();try{
  db.prepare("INSERT INTO heritage_archived_people(id,organizationId,departmentId,name,contextLabel,importedBy,batchId,createdAt,termLabel) VALUES('active-undated','student-union','union-4','在册同学','','leader','b','2024-01-01','')").run();
  const node=membership.organization('leader','student-union').departments.find(d=>d.id==='union-4');assert.ok(node);
  assert.throws(()=>structure.remove('leader',node.id,node.version,current),/仍有成员/);
  assert.ok(membership.organization('leader','student-union').departments.some(d=>d.id===node.id));
 }finally{db.close();}
});

test('真实HTTP按所选学年创建、更新和删除，不能泄漏到当前申请部门',async()=>{
 const {db}=fixture(),dir=realpathSync(mkdtempSync(join(tmpdir(),'annual-tree-http-')));
 const app=express();app.use(createHeritageRouter({db,privateRoot:dir,isAdmin:()=>false,authMiddleware:(req,_res,next)=>{req.user={id:req.header('x-user')||'leader'} as any;next();}}));
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
 const base=`http://127.0.0.1:${(server.address() as any).port}`;
 const call=(path:string,method='GET',body?:unknown,user='leader')=>fetch(base+path,{method,headers:{'x-user':user,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 try {
  const response=await call('/departments','POST',{organizationId:'student-union',parentId:null,name:'HTTP往届部门',academicYear:current-1});assert.equal(response.status,201);
  const created=await response.json() as any;
  const update=await call(`/departments/${created.id}`,'PUT',{name:'HTTP改名',expectedVersion:1,academicYear:current-1});assert.equal(update.status,200);
  const snapshot=await (await call(`/organizations/student-union?academicYear=${current-1}`)).json() as any;
  assert.equal(snapshot.departments.find((d:any)=>d.id===created.id).name,'HTTP改名');assert.equal(snapshot.structureAcademicYear,current-1);
  const currentTree=await (await call('/organizations/student-union')).json() as any;assert.ok(!currentTree.departments.some((d:any)=>d.id===created.id));
  assert.equal((await call('/applications','POST',{organizationId:'student-union',departmentId:created.id,role:'member',realName:'申请同学',admissionYear:2025},'member')).status,400);
  assert.equal((await call(`/departments/${created.id}?expectedVersion=2&academicYear=${current-1}`,'DELETE',undefined,'dept')).status,403);
  assert.equal((await call(`/departments/${created.id}?expectedVersion=2&academicYear=${current-1}`,'DELETE')).status,200);
  const after=await (await call(`/organizations/student-union?academicYear=${current-1}`)).json() as any;assert.ok(!after.departments.some((d:any)=>d.id===created.id));
 }finally{await new Promise<void>(r=>server.close(()=>r()));db.close();rmSync(dir,{recursive:true,force:true});}
});
