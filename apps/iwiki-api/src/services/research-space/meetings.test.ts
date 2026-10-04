import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir=mkdtempSync(join(tmpdir(),'iwiki-research-meetings-'));
process.env.IWIKI_DATA_DIR=dataDir;
const {db,initSchema}=await import('../../db/init.js');
const {createProfessor}=await import('./professors.js');
const {createResearchGroup,createMeetingSchedule,deactivateMeetingSchedule,deactivateResearchGroup,getMeetingSchedule,listMeetingSchedules,listResearchGroups}=await import('./meetings.js');
const {ResearchSpaceError}=await import('./errors.js');
initSchema();
const now='2026-10-04T00:00:00.000Z';
db.prepare('INSERT INTO users(id,name,role) VALUES(?,?,?)').run('admin-c05','Admin','编辑者');
db.prepare('INSERT INTO users(id,name,role) VALUES(?,?,?)').run('student-c05','Student','编辑者');
db.prepare('INSERT INTO research_space_admins(user_id,added_by,created_at) VALUES(?,?,?)').run('admin-c05','admin-c05',now);
after(()=>{db.close();rmSync(dataDir,{recursive:true,force:true})});

test('groups and schedules expose only currently public active records to regular users',()=>{
 const professor=createProfessor({name:'C05 Professor'},'admin-c05',db);
 const group=createResearchGroup({kind:'lab',name:'Systems Lab',professorIds:[professor.id]},'admin-c05',db);
 assert.equal(group.kind,'lab');assert.deepEqual(group.professorIds,[professor.id]);
 const pagination={page:1,pageSize:20,limit:20,offset:0};
 const base={groupId:group.id,professorId:professor.id,weekday:2,startTime:'10:00',endTime:'11:00',meetingMode:'offline',location:'Room 1',isPublic:true,validFrom:'2026-10-01',validUntil:'2026-12-31'};
 const current=createMeetingSchedule({...base,topic:'Current'},'admin-c05',db);
 const privateMeeting=createMeetingSchedule({...base,topic:'Private',isPublic:false},'admin-c05',db);
 const expired=createMeetingSchedule({...base,topic:'Expired',validUntil:'2026-10-03'},'admin-c05',db);
 assert.equal(listMeetingSchedules({pagination},'student-c05',db).total,1);
 assert.equal(listMeetingSchedules({pagination,professorId:professor.id},'student-c05',db).items[0].topic,'Current');
 assert.equal(listMeetingSchedules({pagination,groupId:group.id},'admin-c05',db).total,3);
 assert.throws(()=>getMeetingSchedule(privateMeeting.id,'student-c05',db),(e:unknown)=>e instanceof ResearchSpaceError&&e.code==='NOT_FOUND');
 assert.equal(getMeetingSchedule(privateMeeting.id,'admin-c05',db).isPublic,false);
 assert.equal(deactivateMeetingSchedule(current.id,'admin-c05',db).status,'inactive');
 assert.equal(listMeetingSchedules({pagination},'student-c05',db).total,0);
 assert.equal(listMeetingSchedules({pagination,status:'inactive'},'admin-c05',db).total,1);
 assert.throws(()=>listMeetingSchedules({pagination,status:'inactive'},'student-c05',db),(e:unknown)=>e instanceof ResearchSpaceError&&e.code==='FORBIDDEN');
 assert.equal(listResearchGroups({pagination},'student-c05',db).total,1);
 assert.equal(deactivateResearchGroup(group.id,'admin-c05',db).status,'inactive');
 assert.equal(listResearchGroups({pagination},'student-c05',db).total,0);
 assert.equal(listResearchGroups({pagination,status:'inactive'},'admin-c05',db).total,1);
});

test('meeting service validates scheduling constraints and expected versions',()=>{
 const g=createResearchGroup({kind:'research_group',name:'Validation Group'},'admin-c05',db);
 assert.throws(()=>createMeetingSchedule({groupId:g.id,weekday:8,startTime:'11:00',endTime:'10:00',meetingMode:'online'},'admin-c05',db),(e:unknown)=>e instanceof ResearchSpaceError&&e.code==='VALIDATION_ERROR');
 assert.throws(()=>createMeetingSchedule({groupId:g.id,weekday:1,startTime:'09:00',endTime:'10:00',meetingMode:'online'},'admin-c05',db),(e:unknown)=>e instanceof ResearchSpaceError&&e.code==='VALIDATION_ERROR');
});
