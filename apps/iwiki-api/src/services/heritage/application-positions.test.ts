import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initHeritageSchema } from './schema.js';
import { HeritageAccess } from './access.js';
import { HeritageMembership } from './membership.js';
import { HeritageStructure } from './structure.js';

function fixture() {
  const db=new Database(':memory:'); db.pragma('foreign_keys=ON');
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('admin','管理员'),('chief','负责人'),('department','部门负责人'),('candidate','申请人'),('teacher','指导老师')");
  initHeritageSchema(db);
  db.exec("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('chief','chief','classes',NULL,'organization_leader','2026-09-01'),('department','department','classes','class-2025-0','department_leader','2026-09-01')");
  db.exec("INSERT INTO heritage_teachers(userId,grantedBy) VALUES ('teacher','admin')");
  const access=new HeritageAccess(db,user=>user==='admin');
  return {db,access,m:new HeritageMembership(access)};
}
const body={organizationId:'classes',departmentId:'class-2025-0',role:'member',applicantName:'张同学',admissionYear:2025};
const denied=(fn:()=>unknown,status:number)=>assert.throws(fn,(error:any)=>error.status===status);

test('class membership applications require a current leaf class beneath a grade for every role',()=>{
  for(const role of ['member','department_leader','organization_leader']) for(const departmentId of [null,'class-2025']) {
    const {db,m}=fixture();
    try {denied(()=>m.apply('candidate',{...body,role,departmentId}),400);}
    finally {db.close();}
  }
});

test('each class committee position keeps its exact title and class scope after platform approval',()=>{
  for(const positionTitle of ['班长','团支书','副班长','学习委员','组织委员','文娱委员','体育委员','生活委员']) {
    const {db,m,access}=fixture();
    try {
      const a=m.apply('candidate',{...body,role:'department_leader',positionTitle}) as any;
      assert.equal(a.positionTitle,positionTitle);
      m.decide('admin',a.id,{decision:'approved',expectedVersion:1});
      const membership=access.memberships('candidate')[0];
      assert.equal(membership.positionTitle,positionTitle);
      assert.equal(membership.role,'department_leader');
      assert.equal(membership.departmentId,'class-2025-0');
      assert.equal(access.leads('candidate','classes','class-2025-1'),false);
      const leave=m.leave('candidate',membership.id,{}) as any;
      assert.equal(leave.positionTitle,positionTitle);
    } finally {db.close();}
  }
});

test('class applicants cannot forge a grade relationship, use a grade as a class, or invent a position',()=>{
  const {db,m}=fixture();
  try {
    denied(()=>m.apply('candidate',{...body,role:'department_leader',positionTitle:'部长'}),400);
    denied(()=>m.apply('candidate',{...body,role:'member',positionTitle:'班长'}),400);
    denied(()=>m.apply('candidate',{...body,role:'organization_leader',positionTitle:'班长'}),400);
    denied(()=>m.apply('candidate',{...body,role:'department_leader'}),400);
    db.exec("INSERT INTO heritage_departments(id,organizationId,parentId,name) VALUES ('invalid-class','classes','class-2025-0','下属分组')");
    // Current structure is frozen on first request, so explicitly add the malformed node.
    const row=db.prepare("SELECT nodes FROM heritage_structure_years WHERE organizationId='classes' AND academicYear<>0").get() as any;
    const nodes=JSON.parse(row.nodes);nodes.push({id:'invalid-class',organizationId:'classes',parentId:'class-2025-0',name:'下属分组',version:1});
    db.prepare("UPDATE heritage_structure_years SET nodes=? WHERE organizationId='classes' AND academicYear<>0").run(JSON.stringify(nodes));
    denied(()=>m.apply('candidate',{...body,departmentId:'invalid-class'}),400);
  } finally {db.close();}
});

test('teachers and administrators approve leadership applications while organization leaders review only their own department leaders',()=>{
  for(const reviewer of ['teacher','admin']) for(const role of ['department_leader','organization_leader']) {
    const {db,m}=fixture();
    try {
      const a=m.apply('candidate',{organizationId:'student-union',departmentId:role==='department_leader'?'union-3':null,role,applicantName:'张同学',admissionYear:2025}) as any;
      db.exec("INSERT INTO heritage_memberships(id,userId,organizationId,role,startedAt) VALUES ('union-chief','chief','student-union','organization_leader','2026-09-01')");
      assert.equal(m.canApprove('chief',a),role==='department_leader');
      if(role==='organization_leader') denied(()=>m.decide('chief',a.id,{decision:'approved',expectedVersion:1}),403);
      assert.equal(m.pendingApprovalCount('chief').count,role==='department_leader'?1:0);
      assert.equal(m.pendingApprovalCount('admin').count,1);
      assert.equal(m.pendingApprovalCount('teacher').count,1);
      assert.equal(m.applications('teacher',{}).length,1);
      assert.equal(m.bootstrap('teacher').pendingApprovalCount,1);
      m.decide(reviewer,a.id,{decision:'approved',expectedVersion:1});
      assert.equal(m.pendingApprovalCount('teacher').count,0);
      assert.equal(m.canApprove('admin',{...a,userId:'admin'}),false);
      assert.equal(m.canApprove('teacher',{...a,userId:'teacher'}),false);
    } finally {db.close();}
  }
});

test('organization leaders can list, approve and reject department leadership applications only in their own organization',()=>{
  for(const decision of ['approved','rejected'] as const) {
    const {db,m,access}=fixture();
    try {
      db.exec("INSERT INTO heritage_memberships(id,userId,organizationId,role,startedAt) VALUES ('union-chief','chief','student-union','organization_leader','2026-09-01')");
      const a=m.apply('candidate',{...body,organizationId:'student-union',departmentId:'union-0',role:'department_leader'}) as any;
      const other=m.apply('candidate',{...body,organizationId:'sports',departmentId:'sports-0',role:'department_leader'}) as any;
      assert.equal(m.canApprove('chief',other),false);
      denied(()=>m.decide('chief',other.id,{decision,expectedVersion:1}),403);
      assert.equal(m.applications('chief',{}).length,1);
      assert.equal(m.pendingApprovalCount('chief').count,1);
      assert.equal(m.bootstrap('chief').pendingApprovalCount,1);
      assert.equal(m.decide('chief',a.id,{decision,expectedVersion:1}).status,decision);
      assert.equal(access.memberships('candidate').length,decision==='approved'?1:0);
      assert.equal(m.pendingApprovalCount('chief').count,0);
    } finally {db.close();}
  }
});

test('organization leaders approve member joins and member or department-leader exits without allowing self review',()=>{
  for(const role of ['member','department_leader']) {
    const {db,m,access}=fixture();
    try {
      if(role==='member') {
        const a=m.apply('candidate',body) as any;
        m.decide('chief',a.id,{decision:'approved',expectedVersion:1});
      } else {
        const a=m.apply('candidate',{...body,role,positionTitle:'班长'}) as any;
        m.decide('chief',a.id,{decision:'approved',expectedVersion:1});
      }
      const appointment=access.memberships('candidate')[0];
      const leave=m.leave('candidate',appointment.id,{}) as any;
      assert.equal(m.canApprove('candidate',leave),false);
      assert.equal(m.pendingApprovalCount('chief').count,1);
      m.decide('chief',leave.id,{decision:'approved',expectedVersion:1});
      assert.equal(access.memberships('candidate').length,0);
    } finally {db.close();}
  }
});

test('member applications retain approval by their class leader and do not give administrators extra member approval',()=>{
  const {db,m}=fixture();
  try {
    const a=m.apply('candidate',body) as any;
    assert.equal(m.canApprove('department',a),true);
    assert.equal(m.canApprove('admin',a),false);
    m.decide('department',a.id,{decision:'approved',expectedVersion:1});
  } finally {db.close();}
});

test('presidium is an organization leadership container and cannot be requested as a department',()=>{
  const {db,m}=fixture();
  try {
    for(const role of ['member','department_leader']) denied(()=>m.apply('candidate',{...body,organizationId:'student-union',departmentId:'union-presidium',role}),400);
  } finally {db.close();}
});

test('direct admin grants and appointment edits cannot bypass leader application approval',()=>{
  const {db,m,access}=fixture();
  try {
    denied(()=>m.grant('admin',{userId:access.personRef('candidate'),organizationId:'classes',role:'organization_leader',enabled:true}),403);
    db.exec("INSERT INTO heritage_memberships(id,userId,organizationId,departmentId,role,startedAt) VALUES ('candidate','candidate','classes','class-2025-0','member','2026-09-01')");
    const structure=new HeritageStructure(access);
    for(const role of ['department_leader','organization_leader']) denied(()=>structure.updateAppointment('chief','classes','candidate',{departmentId:role==='organization_leader'?null:'class-2025-0',expectedDepartmentId:'class-2025-0',positionTitle:'班长',role,expectedVersion:1}),403);
    assert.equal(access.memberships('candidate')[0].role,'member');
  } finally {db.close();}
});


test('one-account leadership approval only works while a whitelisted test account is a teacher',()=>{
  const {db,m}=fixture();
  try {
    const a=m.apply('candidate',{organizationId:'turing',role:'organization_leader',applicantName:'张同学',admissionYear:2025}) as any;
    db.exec("INSERT INTO heritage_teachers(userId,grantedBy) VALUES ('candidate','admin')");
    assert.equal(m.canApprove('candidate',a),false);
    db.exec("INSERT INTO heritage_test_accounts(userId,createdAt) VALUES ('candidate','2026-11-06'); INSERT INTO heritage_test_role_state(userId,target) VALUES ('candidate','clear')");
    assert.equal(m.canApprove('candidate',a),false);
    db.exec("UPDATE heritage_test_role_state SET target='teacher' WHERE userId='candidate'");
    assert.equal(m.pendingApprovalCount('candidate').count,1);
    m.decide('candidate',a.id,{decision:'approved',expectedVersion:1});
    assert.equal(m.pendingApprovalCount('candidate').count,0);
  } finally {db.close();}
});

test('an administrator testing a member identity cannot approve leadership applications',()=>{
  const {db,m}=fixture();
  try {
    const a=m.apply('candidate',{organizationId:'turing',role:'organization_leader',applicantName:'张同学',admissionYear:2025}) as any;
    db.exec("INSERT INTO heritage_test_accounts(userId,createdAt) VALUES ('admin','2026-11-06'); INSERT INTO heritage_test_role_state(userId,target) VALUES ('admin','member:turing')");
    assert.equal(m.canApprove('admin',a),false);
  } finally {db.close();}
});
