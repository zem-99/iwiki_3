import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import express from 'express';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-research-meetings-'));
process.env.IWIKI_DATA_DIR = dataDir;
const { db, initSchema } = await import('../../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
const { createProfessor } = await import('./professors.js');
const {
  createResearchGroup, createMeetingSchedule, deactivateMeetingSchedule, deactivateResearchGroup,
  getMeetingSchedule, listMeetingSchedules, listResearchGroups,
} = await import('./meetings.js');
const { groupsRouter, meetingsRouter, adminMeetingsRouter } = await import('../../routes/research-space/meetings.js');
const { ResearchSpaceError } = await import('./errors.js');
initSchema();
const now = new Date().toISOString();
const today = now.slice(0, 10);
const dateOffset = (days: number) => new Date(Date.parse(`${today}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
db.prepare('INSERT INTO users(id,name,role) VALUES(?,?,?)').run('admin-c05', 'Admin', '编辑者');
db.prepare('INSERT INTO users(id,name,role) VALUES(?,?,?)').run('student-c05', 'Student', '编辑者');
db.prepare('INSERT INTO research_space_admins(user_id,added_by,created_at) VALUES(?,?,?)').run('admin-c05', 'admin-c05', now);
pinTestSessionsForAllUsers();
after(() => { db.close(); rmSync(dataDir, { recursive: true, force: true }); });

test('public lists always apply current public visibility regardless of filters or caller role', () => {
  const professor = createProfessor({ name: 'C05 Professor' }, 'admin-c05', db);
  const group = createResearchGroup({ kind: 'lab', name: 'Systems Lab', professorIds: [professor.id] }, 'admin-c05', db);
  const inactiveGroup = createResearchGroup({ kind: 'research_group', name: 'Inactive Group' }, 'admin-c05', db);
  deactivateResearchGroup(inactiveGroup.id, 'admin-c05', db);
  assert.equal(group.kind, 'lab');
  assert.deepEqual(group.professorIds, [professor.id]);
  const pagination = { page: 1, pageSize: 20, limit: 20, offset: 0 };
  const base = {
    groupId: group.id, professorId: professor.id, weekday: 2, startTime: '10:00', endTime: '11:00',
    meetingMode: 'offline', location: 'Room 1', isPublic: true,
    validFrom: dateOffset(-5), validUntil: dateOffset(5),
  };
  const current = createMeetingSchedule({ ...base, topic: 'Current' }, 'admin-c05', db);
  const otherDay = createMeetingSchedule({ ...base, topic: 'Other weekday', weekday: 3 }, 'admin-c05', db);
  const privateMeeting = createMeetingSchedule({ ...base, topic: 'Private', isPublic: false }, 'admin-c05', db);
  const expired = createMeetingSchedule({ ...base, topic: 'Expired', validUntil: dateOffset(-1) }, 'admin-c05', db);
  const future = createMeetingSchedule({ ...base, topic: 'Future', validFrom: dateOffset(1) }, 'admin-c05', db);
  const inactiveGroupMeeting = createMeetingSchedule({ ...base, groupId: inactiveGroup.id, topic: 'Inactive group' }, 'admin-c05', db);
  const inactive = createMeetingSchedule({ ...base, topic: 'Inactive schedule', status: 'inactive' }, 'admin-c05', db);

  const publicSchedules = listMeetingSchedules({ pagination }, 'student-c05', db);
  assert.equal(publicSchedules.total, 3);
  assert.deepEqual(publicSchedules.items.map(x => x.id).sort(), [current.id, otherDay.id, future.id].sort());
  assert.ok([privateMeeting, expired, inactiveGroupMeeting, inactive].every(({ id }) => !publicSchedules.items.some(item => item.id === id)));
  assert.ok(listMeetingSchedules({ pagination, professorId: professor.id }, 'student-c05', db).items.some(x => x.id === current.id));
  assert.equal(listMeetingSchedules({ pagination, groupId: group.id, weekday: '2' }, 'student-c05', db).total, 2);
  assert.deepEqual(listMeetingSchedules({ pagination, status: 'active' }, 'student-c05', db).items.map(x => x.id).sort(), [current.id, otherDay.id, future.id].sort());
  assert.deepEqual(listMeetingSchedules({ pagination, status: 'active' }, 'admin-c05', db).items.map(x => x.id).sort(), [current.id, otherDay.id, future.id].sort());
  assert.equal(getMeetingSchedule(privateMeeting.id, 'admin-c05', db).isPublic,false);
  assert.equal(listMeetingSchedules({ pagination }, 'admin-c05', db, 'admin').total, 7);
  assert.equal(listMeetingSchedules({ pagination, status: 'active' }, 'admin-c05', db, 'admin').total, 6);
  assert.throws(() => listMeetingSchedules({ pagination, weekday: '0' }, 'student-c05', db), (e: unknown) => e instanceof ResearchSpaceError && e.code === 'VALIDATION_ERROR');
  assert.throws(() => listMeetingSchedules({ pagination, weekday: '2.5' }, 'student-c05', db), (e: unknown) => e instanceof ResearchSpaceError && e.code === 'VALIDATION_ERROR');

  assert.equal(deactivateMeetingSchedule(current.id, 'admin-c05', db).status, 'inactive');
  assert.equal(listMeetingSchedules({ pagination }, 'student-c05', db).total, 2);
  assert.equal(listMeetingSchedules({ pagination, status: 'inactive' }, 'admin-c05', db, 'admin').total, 2);
  assert.equal(listResearchGroups({ pagination }, 'student-c05', db).total, 1);
  assert.equal(deactivateResearchGroup(group.id, 'admin-c05', db).status, 'inactive');
  assert.equal(listResearchGroups({ pagination }, 'student-c05', db).total, 0);
  assert.equal(listResearchGroups({ pagination, status: 'inactive' }, 'admin-c05', db).total, 2);
});

test('composable routers expose frozen groups, public meetings, and administrator list paths', async () => {
  const routeGroup = createResearchGroup({ kind: 'lab', name: 'Route Visibility Lab' }, 'admin-c05', db);
  const routeMeeting = createMeetingSchedule({
    groupId: routeGroup.id, weekday: 4, startTime: '14:00', endTime: '15:00',
    meetingMode: 'offline', location: 'Route Room', isPublic: true,
    validFrom: dateOffset(1), validUntil: dateOffset(5), topic: 'Future route meeting',
  }, 'admin-c05', db);
  const app = express();
  app.use(express.json());
  app.use('/api/research-space/groups', groupsRouter);
  app.use('/api/research-space/meetings', meetingsRouter);
  app.use('/api/research-space/admin/meetings', adminMeetingsRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/research-space`;
  const request = (path: string, token: string) => fetch(`${base}${path}`, { headers: { authorization: `Bearer ${token}` } });
  try {
    assert.equal((await request('/groups', 'student-c05')).status, 200);
    assert.equal((await request('/meetings', 'student-c05')).status, 200);
    assert.equal((await request('/admin/meetings', 'student-c05')).status, 403);
    const publicAdminView = await request('/meetings?status=active', 'admin-c05');
    assert.equal(publicAdminView.status, 200);
    const publicAdminList = await publicAdminView.json() as { total: number; items: Array<{ id: string }> };
    assert.ok(publicAdminList.items.some((item) => item.id === routeMeeting.id));
    const allAdminView = await request('/admin/meetings?status=active', 'admin-c05');
    assert.equal(allAdminView.status, 200);
    const allAdminList = await allAdminView.json() as { total: number };
    assert.ok(allAdminList.total >= publicAdminList.total);
  } finally {
    server.close();
    await once(server, 'close');
  }
});

test('meeting service validates scheduling constraints', () => {
  const g = createResearchGroup({ kind: 'research_group', name: 'Validation Group' }, 'admin-c05', db);
  assert.throws(() => createMeetingSchedule({ groupId: g.id, weekday: 8, startTime: '11:00', endTime: '10:00', meetingMode: 'online' }, 'admin-c05', db), (e: unknown) => e instanceof ResearchSpaceError && e.code === 'VALIDATION_ERROR');
  assert.throws(() => createMeetingSchedule({ groupId: g.id, weekday: 1, startTime: '09:00', endTime: '10:00', meetingMode: 'online' }, 'admin-c05', db), (e: unknown) => e instanceof ResearchSpaceError && e.code === 'VALIDATION_ERROR');
});

test('meeting publishers manage only their own meetings while research admins manage all', async () => {
  const now=new Date().toISOString();
  db.prepare('INSERT INTO users(id,name,role) VALUES(?,?,?),(?,?,?)').run('meeting-pub-a','Meeting A','student','meeting-pub-b','Meeting B','student');
  db.prepare("INSERT INTO research_space_role_memberships(user_id,role,added_by,created_at) VALUES(?,'meeting_publisher',?,?),(?,'meeting_publisher',?,?)").run('meeting-pub-a','admin-c05',now,'meeting-pub-b','admin-c05',now);
  pinTestSessionsForAllUsers();
  const group=createResearchGroup({kind:'lab',name:'Publisher-owned meetings'},'admin-c05',db);
  const app=express();app.use(express.json());app.use('/api/research-space/meetings',meetingsRouter);
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');const address=server.address();assert.ok(address&&typeof address!=='string');
  const base=`http://127.0.0.1:${address.port}/api/research-space/meetings`;
  const req=async(method:string,path:string,user:string,body?:Record<string,unknown>)=>fetch(`${base}${path}`,{method,headers:{authorization:`Bearer ${user}`,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const payload={groupId:group.id,topic:'Own schedule',weekday:2,startTime:'10:00',endTime:'11:00',meetingMode:'offline',location:'Room 8'};
  try {
    assert.equal((await req('POST','/','student-c05',payload)).status,403);
    const a=await req('POST','/','meeting-pub-a',payload);assert.equal(a.status,201);const aDto=await a.json() as {id:string;version:number;canEdit:boolean};assert.equal(aDto.canEdit,true);
    const b=await req('POST','/','meeting-pub-b',{...payload,topic:'B schedule'});assert.equal(b.status,201);const bDto=await b.json() as {id:string;version:number};
    assert.equal((await req('PATCH',`/${aDto.id}`,'meeting-pub-a',{topic:'A updated',expectedVersion:aDto.version})).status,200);
    assert.equal((await req('PATCH',`/${bDto.id}`,'meeting-pub-a',{topic:'Not mine',expectedVersion:bDto.version})).status,403);
    const ownWithdraw=await req('POST',`/${aDto.id}/disable`,'meeting-pub-a',{});assert.equal(ownWithdraw.status,200);assert.equal((await ownWithdraw.json() as {status:string}).status,'inactive');
    assert.equal((await req('POST',`/${bDto.id}/disable`,'meeting-pub-a',{})).status,403);
    assert.equal((await req('PATCH',`/${bDto.id}`,'admin-c05',{topic:'Admin updated',expectedVersion:bDto.version})).status,200);
  } finally { server.close(); await once(server,'close'); }
});
