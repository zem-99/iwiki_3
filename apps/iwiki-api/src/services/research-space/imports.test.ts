import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir=mkdtempSync(join(tmpdir(),'iwiki-research-import-'));
process.env.IWIKI_DATA_DIR=dataDir;
const {db,initSchema}=await import('../../db/init.js');
const { pinTestSessionsForAllUsers } = await import('../../testing/test-sessions.js');
const {csvToEnvelope,importEnvelope,getImportRun}=await import('./imports.js');
const expressModule=await import('express');
const {default:researchSpaceRouter}=await import('../../routes/research-space.js');
initSchema();
db.prepare('INSERT INTO users(id,name,role) VALUES(?,?,?)').run('admin-c15','Import Admin','编辑者');
db.prepare('INSERT INTO research_space_admins(user_id,added_by,created_at) VALUES(?,?,?)').run('admin-c15','admin-c15',new Date().toISOString());
pinTestSessionsForAllUsers();
const app=expressModule.default();app.use(expressModule.default.json());app.use('/api/research-space',researchSpaceRouter);
const server=app.listen(0);await once(server,'listening');
const baseUrl=`http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}/api/research-space`;
after(async()=>{server.close();await once(server,'close');db.close();rmSync(dataDir,{recursive:true,force:true});});

const base={schemaVersion:1,sourceSystem:'c15-fixture',professors:[{externalKey:'prof-1',name:'Fixture Professor'}],directions:[{externalKey:'dir-1',name:'Fixture Direction',keywords:['a','b']}],professorDirections:[{professor:'prof-1',direction:'dir-1',isPrimary:true}]};

test('JSON import defaults to dry-run, supports stable-key upsert, and is repeatable',()=>{
  const preview=importEnvelope(base,'admin-c15');
  assert.deepEqual(preview.summary,{create:2,update:0,unchanged:0,error:0});
  assert.equal((db.prepare('SELECT COUNT(*) n FROM research_professors').get() as {n:number}).n,0);
  const first=importEnvelope(base,'admin-c15',false);
  assert.equal(first.summary.create,2);
  const id=(db.prepare('SELECT id FROM research_professors WHERE external_key=?').get('prof-1') as {id:string}).id;
  const again=importEnvelope(base,'admin-c15',false);
  assert.equal(again.summary.unchanged,2);
  assert.equal((db.prepare('SELECT id FROM research_professors WHERE external_key=?').get('prof-1') as {id:string}).id,id);
  assert.equal(getImportRun(first.runId).status,'succeeded');
});

test('multi-direction joins use SQLite BINARY ordering for idempotent comparisons',()=>{
  const now=new Date().toISOString();
  db.prepare("INSERT INTO research_professors(id,name,source_system,external_key,created_at,updated_at) VALUES('prof-binary','Binary Professor','binary-fixture','p',?,?)").run(now,now);
  db.prepare("INSERT INTO research_directions(id,name,source_system,external_key,created_at,updated_at) VALUES('A-direction','Upper','binary-fixture','upper',?,?),('a-direction','Lower','binary-fixture','lower',?,?)").run(now,now,now,now);
  db.prepare("INSERT INTO research_professor_directions(professor_id,direction_id,is_primary,sort_order,created_at) VALUES('prof-binary','A-direction',1,0,?),('prof-binary','a-direction',0,10,?)").run(now,now);
  const envelope={
    schemaVersion:1,
    sourceSystem:'binary-fixture',
    professors:[{externalKey:'p',name:'Binary Professor'}],
    directions:[{externalKey:'upper',name:'Upper'},{externalKey:'lower',name:'Lower'}],
    professorDirections:[
      {professor:'p',direction:'upper',isPrimary:true,sortOrder:0},
      {professor:'p',direction:'lower',isPrimary:false,sortOrder:10},
    ],
  };
  const result=importEnvelope(envelope,'admin-c15',false);
  assert.deepEqual(result.summary,{create:0,update:0,unchanged:3,error:0});
  assert.equal((db.prepare("SELECT version FROM research_professors WHERE id='prof-binary'").get() as {version:number}).version,1);
});

test('invalid references fail the complete envelope without writing domain rows',()=>{
  const invalid={...base,sourceSystem:'broken-import',meetings:[{externalKey:'meeting-1',group:'missing-group',weekday:2,startTime:'10:00',endTime:'11:00',meetingMode:'offline'}]};
  const result=importEnvelope(invalid,'admin-c15',false);
  assert.equal(result.status,'failed');
  assert.ok(result.errors.some(e=>e.message.includes('unknown groups externalKey')));
  assert.equal((db.prepare('SELECT COUNT(*) n FROM research_professors WHERE source_system=?').get('broken-import') as {n:number}).n,0);
  const pageLess=importEnvelope({...base,sourceSystem:'page-less-activity',activities:[{externalKey:'published-without-page',title:'Invalid published activity',activityType:'activity',status:'published'}]},'admin-c15',false);
  assert.equal(pageLess.status,'failed');
  assert.ok(pageLess.errors.some(e=>e.path==='activities[0].pageId'));
  assert.equal((db.prepare('SELECT COUNT(*) n FROM research_activities WHERE source_system=?').get('page-less-activity') as {n:number}).n,0);
});

test('imported meeting schedules use the same timezone and date validators',()=>{
  const groups=[{externalKey:'schedule-group',kind:'lab',name:'Schedule validation group'}];
  const meeting={externalKey:'schedule-meeting',group:'schedule-group',weekday:2,startTime:'10:00',endTime:'11:00',meetingMode:'offline'};
  const invalidTimezone=importEnvelope({schemaVersion:1,sourceSystem:'meeting-timezone',groups,meetings:[{...meeting,timezone:'Moon/Sea'}]},'admin-c15',false);
  assert.ok(invalidTimezone.errors.some(e=>e.path==='meetings[0].timezone'),JSON.stringify(invalidTimezone.errors));
  const invalidDates=importEnvelope({schemaVersion:1,sourceSystem:'meeting-dates',groups,meetings:[{...meeting,timezone:'Asia/Shanghai',validFrom:'2026-13-01',validUntil:'soon'}]},'admin-c15',false);
  assert.ok(invalidDates.errors.some(e=>e.path==='meetings[0].validFrom'),JSON.stringify(invalidDates.errors));
  assert.ok(invalidDates.errors.some(e=>e.path==='meetings[0].validUntil'),JSON.stringify(invalidDates.errors));
  assert.equal((db.prepare("SELECT COUNT(*) n FROM research_groups WHERE source_system IN ('meeting-timezone','meeting-dates')").get() as {n:number}).n,0);
});

test('imported project and activity Page bindings stay in configured research scope',()=>{
  const oldScope=process.env.RESEARCH_PROFESSOR_SPACE_ID;
  db.prepare('INSERT INTO teams(id,name) VALUES(?,?)').run('import-outside-team','Outside');
  db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at,is_personal) VALUES('import-research-scope','import-outside-team','Research','public',?,0),('import-public-scope','import-outside-team','Public','public',?,0)").run('2026-10-09','2026-10-09');
  db.prepare("INSERT INTO pages(id,space_id,title,editor_id,updated_at,page_type,visibility) VALUES('import-outside-page','import-public-scope','Outside','admin-c15','2026-10-09','universal','public')").run();
  process.env.RESEARCH_PROFESSOR_SPACE_ID='import-research-scope';
  try {
    const result=importEnvelope({schemaVersion:1,sourceSystem:'scoped-import-pages',professors:[{externalKey:'scoped-professor',name:'Scoped Import Professor'}],projects:[{externalKey:'import-project',title:'Scoped project',professors:'scoped-professor',pageId:'import-outside-page'}],projectProfessors:[{project:'import-project',professor:'scoped-professor',role:'lead'}],activities:[{externalKey:'import-activity',title:'Scoped activity',activityType:'activity',pageId:'import-outside-page'}]},'admin-c15',false);
    assert.equal(result.status,'failed');
    assert.ok(result.errors.some(e=>e.path==='projects[0].pageId'),JSON.stringify(result.errors));
    assert.ok(result.errors.some(e=>e.path==='activities[0].pageId'),JSON.stringify(result.errors));
    assert.equal((db.prepare("SELECT COUNT(*) n FROM research_projects WHERE source_system='scoped-import-pages'").get() as {n:number}).n,0);
  } finally { oldScope===undefined?delete process.env.RESEARCH_PROFESSOR_SPACE_ID:process.env.RESEARCH_PROFESSOR_SPACE_ID=oldScope; }
});

test('a SQL constraint failure rolls back every domain row in the envelope',()=>{
  const duplicate={schemaVersion:1,sourceSystem:'transaction-fixture',professors:[{externalKey:'should-rollback',name:'Not persisted'}],directions:[{externalKey:'duplicate-name',name:'Fixture Direction'}]};
  const result=importEnvelope(duplicate,'admin-c15',false);
  assert.equal(result.status,'failed');
  assert.equal(result.errors[0]?.path,'directions[0]');
  assert.equal((db.prepare('SELECT COUNT(*) n FROM research_professors WHERE source_system=?').get('transaction-fixture') as {n:number}).n,0);
});

test('the envelope imports groups, meetings, competitions, projects, recruitment, teams, refs and joins',()=>{
  const full={schemaVersion:1,sourceSystem:'full-fixture',professors:[{externalKey:'p',name:'Professor'}],directions:[{externalKey:'d',name:'Direction'}],professorDirections:[{professor:'p',direction:'d',isPrimary:true}],groups:[{externalKey:'g',kind:'lab',name:'Lab'}],groupProfessors:[{group:'g',professor:'p',role:'lead'}],meetings:[{externalKey:'m',group:'g',professor:'p',weekday:2,startTime:'10:00',endTime:'11:00',meetingMode:'offline'}],competitions:[{externalKey:'c',name:'Competition'}],activities:[{externalKey:'a',title:'Activity',activityType:'activity'}],projects:[{externalKey:'pr',title:'Project',status:'active'}],projectProfessors:[{project:'pr',professor:'p',role:'lead'}],recruitments:[{externalKey:'r',professor:'p',project:'pr',title:'Recruitment',status:'published'}],teamPosts:[{externalKey:'t',targetType:'other',title:'Team',neededRoles:[{key:'developer',label:'Developer'}]}],knowledgeRefs:[{externalKey:'k',refType:'technology',refKey:'fixture',label:'Fixture'}]};
  const result=importEnvelope(full,'admin-c15',false);
  assert.equal(result.status,'succeeded',JSON.stringify(result.errors));
  assert.equal(result.summary.create,10);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM research_domain_events WHERE aggregate_type='recruitment'").get() as {n:number}).n,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM research_domain_events WHERE aggregate_type='project'").get() as {n:number}).n,1);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM research_team_post_roles WHERE team_post_id=(SELECT id FROM research_team_posts WHERE external_key='t')").get() as {n:number}).n,1);
  const repeated=importEnvelope(full,'admin-c15',false);assert.equal(repeated.summary.unchanged,10);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM research_domain_events WHERE aggregate_id IN (SELECT id FROM research_recruitments UNION SELECT id FROM research_projects)").get() as {n:number}).n,2);
  const professor=(db.prepare("SELECT version,updated_at,updated_by FROM research_professors WHERE source_system='full-fixture' AND external_key='p'").get() as {version:number;updated_at:string;updated_by:string});
  const recruitment=(db.prepare("SELECT version,updated_at,updated_by FROM research_recruitments WHERE source_system='full-fixture' AND external_key='r'").get() as {version:number;updated_at:string;updated_by:string});
  const project=(db.prepare("SELECT version,updated_at,updated_by FROM research_projects WHERE source_system='full-fixture' AND external_key='pr'").get() as {version:number;updated_at:string;updated_by:string});
  const beforeAgain={professor,recruitment,project};
  const third=importEnvelope(full,'admin-c15',false);assert.equal(third.summary.unchanged,10);
  assert.deepEqual({professor:db.prepare("SELECT version,updated_at,updated_by FROM research_professors WHERE source_system='full-fixture' AND external_key='p'").get(),recruitment:db.prepare("SELECT version,updated_at,updated_by FROM research_recruitments WHERE source_system='full-fixture' AND external_key='r'").get(),project:db.prepare("SELECT version,updated_at,updated_by FROM research_projects WHERE source_system='full-fixture' AND external_key='pr'").get()},beforeAgain);
  assert.equal((db.prepare("SELECT COUNT(*) n FROM research_domain_events WHERE aggregate_id IN (SELECT id FROM research_recruitments UNION SELECT id FROM research_projects)").get() as {n:number}).n,2);
});

test('CSV row envelope parses quoted JSON records into the JSON schema',()=>{
  const parsed=csvToEnvelope('entity,externalKey,record\nprofessors,prof-csv,"{""name"":""CSV, Professor""}"','csv-source');
  assert.equal((parsed.professors as Array<{name:string}>)[0]!.name,'CSV, Professor');
  const joins=csvToEnvelope('entity,externalKey,record\nprofessorDirections,,"{""professor"":""p"",""direction"":""d""}"','csv-source');
  assert.equal((joins.professorDirections as Array<{professor:string}>)[0]!.professor,'p');
  assert.throws(()=>csvToEnvelope('entity,externalKey,record\nprofessors,broken,"unclosed','csv-source'),/unterminated/);
});

test('admin API accepts JSON dry-run and CSV, and exposes import run reports',async()=>{
  const preview=await fetch(`${baseUrl}/admin/imports`,{method:'POST',headers:{authorization:'Bearer admin-c15','content-type':'application/json'},body:JSON.stringify({schemaVersion:1,sourceSystem:'admin-api',professors:[{externalKey:'api-prof',name:'API Fixture'}]})});
  assert.equal(preview.status,200);const report=await preview.json() as {runId:string;dryRun:boolean};assert.equal(report.dryRun,true);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM research_professors WHERE source_system=?').get('admin-api') as {n:number}).n,0);
  const response=await fetch(`${baseUrl}/admin/imports?dryRun=false`,{method:'POST',headers:{authorization:'Bearer admin-c15','content-type':'text/csv','x-research-source-system':'admin-csv'},body:'entity,externalKey,record\nprofessors,csv-prof,"{""name"":""Imported via CSV""}"'});
  const imported=await response.json() as {summary:{create:number};errors?:unknown[]};assert.equal(response.status,200,JSON.stringify(imported));assert.equal(imported.summary.create,1);
  const read=await fetch(`${baseUrl}/admin/imports/${report.runId}`,{headers:{authorization:'Bearer admin-c15'}});assert.equal(read.status,200);assert.equal((await read.json() as {status:string}).status,'succeeded');
  const denied=await fetch(`${baseUrl}/admin/imports`,{method:'POST',headers:{authorization:'Bearer unknown','content-type':'application/json'},body:JSON.stringify(base)});assert.equal(denied.status,401);
});
