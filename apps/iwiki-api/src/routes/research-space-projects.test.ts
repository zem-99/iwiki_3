import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';

const dataDir = mkdtempSync(join(tmpdir(), 'iwiki-c06-routes-'));
process.env.IWIKI_DATA_DIR = dataDir;
const { db, initSchema } = await import('../db/init.js');
const { importCompetitionCatalog } = await import('../db/research-space-schema.js');
const catalogSource = (await import('../data/competition-catalog.json', { with: { type: 'json' } })).default;
const router = (await import('./research-space-projects.js')).default;
const adapter = await import('../services/research-space/universal-document-adapter.js');
const app = express(); app.use(express.json()); app.use('/api/research-space', router);
const server = app.listen(0, '127.0.0.1');
let baseUrl = '';

before(async () => {
  await new Promise<void>((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/research-space`;
  initSchema();
  db.prepare('INSERT INTO users (id,name) VALUES (?,?),(?,?),(?,?),(?,?),(?,?),(?,?)').run('admin-route-c06','Admin','prof-route-c06','Professor','student-route-c06','Student','student-b-route-c13r','Student B','publisher-route-c13r','Publisher A','publisher-b-route-c13r','Publisher B');
  db.prepare("INSERT INTO research_space_role_memberships(user_id,role,added_by,created_at) VALUES(?,'content_publisher',?,?),(?,'content_publisher',?,?)").run('publisher-route-c13r','admin-route-c06',new Date().toISOString(),'publisher-b-route-c13r','admin-route-c06',new Date().toISOString());
  db.prepare('INSERT INTO research_space_admins (user_id,created_at) VALUES (?,?)').run('admin-route-c06', new Date().toISOString());
  db.prepare('INSERT INTO research_space_publishers (user_id,added_by,created_at) VALUES (?,?,?)').run('publisher-route-c13r','admin-route-c06',new Date().toISOString());
  const now = new Date().toISOString();
  db.prepare('INSERT INTO research_professors (id,user_id,name,created_at,updated_at) VALUES (?,?,?,?,?)').run('professor-route-c06','prof-route-c06','Professor',now,now);
  db.prepare('INSERT INTO teams(id,name) VALUES(?,?)').run('team-route-c13r','Research');
  db.prepare('INSERT INTO spaces(id,team_id,name,updated_at) VALUES(?,?,?,?)').run('space-route-c13r','team-route-c13r','Research',now);
  db.prepare('INSERT INTO pages(id,space_id,title,editor_id,updated_at,page_type,visibility) VALUES(?,?,?,?,?,?,?)').run('page-route-c13r','space-route-c13r','Activity','publisher-route-c13r',now,'universal','public');
});
after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  db.close(); rmSync(dataDir, { recursive: true, force: true });
});

async function request(path: string, userId?: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(userId ? { Authorization: `Bearer ${userId}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, json: await response.json() as Record<string, unknown> };
}

test('routes require login and enforce project create permissions', async () => {
  assert.equal((await request('/projects')).status, 401);
  assert.equal((await request('/projects', 'student-route-c06')).status, 200);
  assert.equal((await request('/projects', 'student-route-c06', 'POST', { title: 'Forbidden', professorId: 'professor-route-c06' })).status, 403);
  assert.equal((await request('/projects', 'prof-route-c06', 'POST', { title: 'Professor forbidden', professorId: 'professor-route-c06' })).status, 403);
  const created = await request('/projects', 'publisher-route-c13r', 'POST', { title: 'Route Project', professorId: 'professor-route-c06' });
  assert.equal(created.status, 201);
  assert.equal((created.json as { status: string }).status, 'planned');
  assert.equal((created.json as { pageId: string | null }).pageId, null);
  assert.equal((created.json as { documentUrl: string | null }).documentUrl, null);
  const ownProjectId=(created.json as {id:string}).id;
  assert.equal((await request(`/projects/${ownProjectId}`,'publisher-route-c13r','PATCH',{summary:'Owner update',expectedVersion:1})).status,200);
  const projectB=await request('/projects','publisher-b-route-c13r','POST',{title:'Publisher B project',professorId:'professor-route-c06'});assert.equal(projectB.status,201);
  const projectBId=(projectB.json as {id:string}).id;
  assert.equal((await request(`/projects/${projectBId}`,'publisher-route-c13r','PATCH',{summary:'Not mine',expectedVersion:1})).status,403);
  assert.equal((await request(`/projects/${projectBId}`,'admin-route-c06','PATCH',{summary:'Admin update',expectedVersion:1})).status,200);
});

test('publisher capability, required activity document, republish and project optional pageId', async () => {
  assert.deepEqual(await request('/publisher-capability', 'student-route-c06'), { status: 200, json: { canPublish: false } });
  assert.deepEqual(await request('/publisher-capability', 'publisher-route-c13r'), { status: 200, json: { canPublish: true } });
  assert.equal((await request('/activities', 'student-route-c06', 'POST', { title: 'Denied', activityType: 'activity' })).status, 403);
  const missingDocument = await request('/activities', 'publisher-route-c13r', 'POST', { title: 'Missing page', activityType: 'activity' });
  assert.equal(missingDocument.status, 400);
  const activity = await request('/activities', 'publisher-route-c13r', 'POST', { title: 'Bound activity', activityType: 'activity', pageId: 'page-route-c13r', summary: 'A concise promo', status: 'published' });
  assert.equal(activity.status, 201,JSON.stringify(activity.json));
  assert.equal((activity.json as { pageId: string }).pageId, 'page-route-c13r');
  assert.equal((activity.json as { documentUrl: string }).documentUrl, '/space/space-route-c13r/page/page-route-c13r');
  const id = (activity.json as { id: string }).id;
  const ownEdit=await request(`/activities/${id}`, 'publisher-route-c13r', 'PATCH', { summary:'Edited by owner', expectedVersion:1 });assert.equal(ownEdit.status,200);
  const activityB=await request('/activities','publisher-b-route-c13r','POST',{title:'Publisher B activity',activityType:'activity',pageId:'page-route-c13r',status:'published'});assert.equal(activityB.status,201);
  const idB=(activityB.json as {id:string}).id;
  assert.equal((await request(`/activities/${idB}`, 'publisher-route-c13r', 'PATCH', { summary:'Not mine', expectedVersion:1 })).status,403);
  assert.equal((await request(`/activities/${idB}`, 'admin-route-c06', 'PATCH', { summary:'Admin manages B', expectedVersion:1 })).status,200);
  assert.equal((await request(`/activities/${id}`, 'publisher-route-c13r', 'PATCH', { status: 'cancelled', expectedVersion: 2 })).status, 200);
  assert.equal((await request(`/activities/${id}`, 'publisher-route-c13r', 'PATCH', { status: 'published', expectedVersion: 3 })).status, 200);
  const team = await request('/team-posts', 'student-route-c06', 'POST', { title: 'Activity teammates', targetType: 'ACTIVITY_POST', targetId: id, neededRoles: [] });
  assert.equal(team.status, 201);
  assert.equal((team.json as { targetType: string }).targetType, 'ACTIVITY_POST');
  assert.equal((team.json as { targetId: string }).targetId, id);
  assert.equal((team.json as { target: { href: string } }).target.href, '/space/space-route-c13r/page/page-route-c13r');
  assert.equal((await request(`/team-posts/${(team.json as {id:string}).id}`,'student-b-route-c13r','PATCH',{title:'Not own',expectedVersion:1})).status,403);
  assert.equal((await request(`/team-posts/${(team.json as {id:string}).id}`,'student-route-c06','PATCH',{title:'Owner edit',expectedVersion:1})).status,200);
  assert.equal((await request(`/team-posts/${(team.json as {id:string}).id}`,'admin-route-c06','PATCH',{title:'Admin edit',expectedVersion:2})).status,200);
});

test('team association integrity and complete workbook catalog preserve grouped rows and special dates', async () => {
  const bad = await request('/team-posts', 'student-route-c06', 'POST', { title: 'Bad', targetType: 'ACTIVITY_POST', targetId: 'missing', neededRoles: [] });
  assert.equal(bad.status, 400);
  const catalog = await request('/competition-catalog', 'student-route-c06');
  const data = catalog.json as { technology: Array<{ competitionName: string; previousEventDate: string; awards: unknown[] }>; nonTechnology: Array<{ competitionName: string; previousEventDate: string; awards: unknown[] }>; notices: { '科技类': string[]; '非科技类': string[] } };
  assert.equal(data.technology.length, 25);
  assert.equal(data.nonTechnology.length, 7);
  assert.equal(data.technology.reduce((sum, item) => sum + item.awards.length, 0), 90);
  assert.equal(data.nonTechnology.reduce((sum, item) => sum + item.awards.length, 0), 30);
  const youth = data.nonTechnology.find((item) => item.competitionName.includes('创青春'));
  assert.equal(youth?.previousEventDate, '');
  assert.ok((data.technology.find((item) => item.competitionName === '中山大学人工智能新手赛')?.previousEventDate) === '2026-04-18');
  assert.ok(data.technology.some((item) => item.awards.length > 1));
  assert.equal(data.notices['科技类'].length, 1);
  assert.equal(data.notices['非科技类'].length, 1);
  const before = db.prepare('SELECT group_key FROM research_competition_catalog WHERE competition_name=? LIMIT 1').get('中山大学人工智能新手赛') as { group_key: string };
  const rowCount = (db.prepare('SELECT COUNT(*) AS count FROM research_competition_catalog').get() as { count: number }).count;
  initSchema();
  const after = db.prepare('SELECT group_key FROM research_competition_catalog WHERE competition_name=? LIMIT 1').get('中山大学人工智能新手赛') as { group_key: string };
  assert.equal(after.group_key, before.group_key);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM research_competition_catalog').get() as { count: number }).count, rowCount);
  const stableTarget = db.prepare('SELECT group_key FROM research_competition_catalog WHERE competition_name=? LIMIT 1').get('中山大学人工智能新手赛') as { group_key: string };
  importCompetitionCatalog(db, { ...catalogSource, '科技类': [...catalogSource['科技类']].reverse() });
  const reorderedTarget = db.prepare('SELECT group_key FROM research_competition_catalog WHERE competition_name=? LIMIT 1').get('中山大学人工智能新手赛') as { group_key: string };
  assert.equal(reorderedTarget.group_key, stableTarget.group_key);
  const metadataEdit={...catalogSource,'科技类':catalogSource['科技类'].map((group)=>group.competitionName==='中山大学人工智能新手赛'?{...group,classLevel:`${group.classLevel} updated`}:group)};
  importCompetitionCatalog(db,metadataEdit);
  const metadataTarget=db.prepare('SELECT group_key FROM research_competition_catalog WHERE competition_name=? LIMIT 1').get('中山大学人工智能新手赛') as {group_key:string};
  assert.equal(metadataTarget.group_key,stableTarget.group_key);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM research_competition_catalog').get() as { count: number }).count, rowCount);
  const team = await request('/team-posts', 'student-route-c06', 'POST', { title: 'Catalog teammates', targetType: 'CATALOG_COMPETITION', targetId: stableTarget.group_key, neededRoles: [] });
  assert.equal(team.status, 201);
  assert.equal((team.json as { targetType: string }).targetType, 'CATALOG_COMPETITION');
  assert.equal((team.json as { targetId: string }).targetId, stableTarget.group_key);
});

test('recruitment publish route is idempotent and commits its domain event', async () => {
  const created = await request('/recruitments', 'prof-route-c06', 'POST', { professorId: 'professor-route-c06', title: 'Route Recruitment' });
  assert.equal(created.status, 201);
  const id = (created.json as { id: string }).id;
  assert.equal((await request(`/recruitments/${id}/publish`, 'prof-route-c06', 'POST', {})).status, 200);
  const published = await request(`/recruitments/${id}`, 'student-route-c06');
  assert.equal(published.status, 200);
  assert.equal((published.json as { status: string }).status, 'published');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM research_domain_events WHERE aggregate_id=?').get(id) as { n: number }).n, 1);
});

test('capabilities and research-admin role management are server-backed',async()=>{
  const student=await request('/capabilities','student-route-c06');
  assert.deepEqual(student.json,{isResearchAdmin:false,canManageProfessors:false,canPublishMeeting:false,canPublishActivity:false,canPublishMentorProject:false,canPublishTeamPost:true});
  const admin=await request('/capabilities','admin-route-c06');assert.equal((admin.json as {isResearchAdmin:boolean}).isResearchAdmin,true);
  const denied=await request('/permissions/users','student-route-c06');assert.equal(denied.status,403);
  assert.equal((await request('/permissions/student-b-route-c13r/content_publisher','student-route-c06','PUT',{})).status,403);
  assert.equal((await request('/permissions/student-b-route-c13r/content_publisher','student-route-c06','DELETE',{})).status,403);
  assert.equal((await request('/permissions/student-b-route-c13r/professor_editor','admin-route-c06','PUT',{})).status,400);
  const users=await request('/permissions/users?q=Student','admin-route-c06');assert.equal(users.status,200);assert.ok(Array.isArray(users.json));
  const grant=await request('/permissions/student-b-route-c13r/content_publisher','admin-route-c06','PUT',{});assert.equal(grant.status,200);
  const publisherCapability=await request('/capabilities','student-b-route-c13r');assert.equal((publisherCapability.json as {canPublishActivity:boolean}).canPublishActivity,true);
  assert.equal((await request('/permissions/student-b-route-c13r/content_publisher','admin-route-c06','DELETE',{})).status,200);
});

test('permission API grants and revokes admin Page ACL and preserves last-admin protection',async()=>{
  process.env.RESEARCH_PROFESSOR_SPACE_ID='space-route-c13r';
  const bound=adapter.getOrCreateProfessorDocument('professor-route-c06','admin-route-c06');
  assert.equal((await request('/permissions/student-b-route-c13r/research_admin','admin-route-c06','PUT',{})).status,200);
  assert.equal(adapter.getProfessorDocument('professor-route-c06','student-b-route-c13r').canEdit,true);
  assert.equal(Boolean(db.prepare('SELECT 1 FROM page_editors WHERE page_id=? AND user_id=?').get(bound.documentId,'student-b-route-c13r')),true);
  assert.equal((await request('/permissions/admin-route-c06/research_admin','admin-route-c06','DELETE',{})).status,400);
  assert.equal((await request('/permissions/student-b-route-c13r/research_admin','admin-route-c06','DELETE',{})).status,200);
  assert.equal(adapter.getProfessorDocument('professor-route-c06','student-b-route-c13r').canEdit,false);
  assert.equal(Boolean(db.prepare('SELECT 1 FROM page_editors WHERE page_id=? AND user_id=?').get(bound.documentId,'student-b-route-c13r')),false);
});
