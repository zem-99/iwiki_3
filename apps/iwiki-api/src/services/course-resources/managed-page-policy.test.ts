import {enrollFixtureUsers} from './native-test-support.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
process.env.IWIKI_DATA_DIR = mkdtempSync(join(tmpdir(), 'iwiki-managed-test-'));
process.env.IWIKI_UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'iwiki-managed-upload-'));
const { db,initSchema }=await import('../../db/init.js'); initSchema();
const { pinTestSessionsForAllUsers }=await import('../../testing/test-sessions.js');
const { assertManagedPageMutation,onHostPageRemoved,isManagedPageAvailable,runHostPageAccessMutation }=await import('./managed-page-policy.js');
const { CourseHostAdapter }=await import('./host-adapter.js');
const { default: admin }=await import('../../routes/admin.js');
const { default: spaces }=await import('../../routes/spaces.js');
const { createCourseRecord }=await import('./repository.js');
const { ensureInitialRevision }=await import('../collab/revision-writer.js');
const { savePageWithMerge,resolveConflictSave }=await import('../collab/collab-service.js');
const { setupCollabServer,discardCollabRoom }=await import('../../collab/yjs-server.js');
const { enqueueWrite }=await import('../collab/write-queue.js');
const { publishPageToSpace }=await import('../page-publish.js');
const { backfillCodeWikiSubSpaces,deleteCodeWiki }=await import('../code-wiki.js');
const { backfillCollectionSpaces }=await import('../collection-space.js');
const { appendAgentDigest,AGENT_DIGEST_TITLE }=await import('../agent/context-compactor.js');
const { executeTool }=await import('../agent/tools.js');
const { deleteSpaceCascade }=await import('../space-tree.js');
const { trashPageRecursive,restorePageRecursive,purgePageRecursive }=await import('../page-delete.js');
const { default: pages }=await import('../../routes/pages.js');
const { default: drafts }=await import('../../routes/drafts.js');
const { default: wiki }=await import('../../routes/wiki-collab.js');
const actor={userId:'owner'};
db.prepare("INSERT INTO users(id,name) VALUES ('owner','Owner')").run();
db.prepare("INSERT INTO users(id,name) VALUES ('other','Other')").run();
pinTestSessionsForAllUsers();enrollFixtureUsers(db);
db.prepare("INSERT INTO teams(id,name) VALUES ('team','Team')").run();
db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id) VALUES ('space','team','Space','public','2026-10-03','owner')").run();
db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,maintainer_ids) VALUES ('library','space','{"大一":"space"}',1,'["owner"]')`).run();
for(const id of ['ordinary','index','resource']) {
 db.prepare("INSERT INTO pages(id,space_id,title,content,visibility,editor_id,updated_at,collab_mode) VALUES (?,'space',?,'original','public','owner','2026-10-03','normal')").run(id,id);
 ensureInitialRevision(id,'owner');
}
createCourseRecord(db,actor,{id:'course',libraryId:'library',indexPageId:'index',name:'index',normalizedName:'index',grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1});
db.prepare(`INSERT INTO course_resources(id,course_id,page_id,year,semester,kind,title,original_name,mime,size_bytes,download_name,filename,duplicate_key,contributor_id,created_at) VALUES ('registered','course','resource',2026,'秋','其他','resource','sample.txt','text/plain',1,'sample.txt','synthetic','key','owner','2026-10-03')`).run();
const app=express(); app.use(express.json());app.use('/pages',pages);app.use('/pages',drafts);app.use('/wiki',wiki);app.use('/spaces',spaces);app.use('/admin',admin);
const server=app.listen(0,'127.0.0.1');
const wss=setupCollabServer(server);
await new Promise<void>(resolve=>server.once('listening',resolve));
const port=(server.address() as {port:number}).port;
async function call(path:string,method:string,body:unknown,user='owner') {
 const r=await fetch(`http://127.0.0.1:${port}${path}`,{method,headers:{Authorization:`Bearer ${user}`,'Content-Type':'application/json'},...(method==='GET'?{}:{body:JSON.stringify(body)})});
 return {status:r.status,body:await r.json() as any};
}
test.after(()=>new Promise<void>(resolve=>{for(const id of ['ordinary','resource','index']) discardCollabRoom(id);wss.close();server.close(()=>resolve());}));
function content(id:string) {return (db.prepare('SELECT content FROM pages WHERE id=?').get(id) as {content:string}).content;}
test('ordinary_page_remains_editable_but_managed_index_is_guarded',async()=>{
 assert.doesNotThrow(()=>assertManagedPageMutation('ordinary','content'));
 for(const operation of ['content','title','move','restore','collab'] as const) assert.throws(()=>assertManagedPageMutation('index',operation),/维护表单/);
 assert.doesNotThrow(()=>assertManagedPageMutation('resource','content'));
 assert.throws(()=>assertManagedPageMutation('resource','title'),/维护表单/);
 assert.equal((await call('/pages/ordinary','PUT',{title:'ordinary',content:'ordinary saved'})).status,200);
 assert.equal((await call('/pages/index','PUT',{title:'index',content:'corrupted'})).status,409);assert.equal(content('index'),'original');
 assert.equal((await call('/pages/resource','PUT',{title:'resource',content:'resource saved'})).status,200);
 assert.equal((await call('/pages/resource/meta','PATCH',{title:''})).status,200);
 assert.equal((await call('/pages/resource','PUT',{title:null,content:'resource null title save'})).status,200);
 assert.equal((await call('/pages/resource/meta','PATCH',{title:'changed'})).status,409);
 assert.equal((await call('/pages/index/meta','PATCH',{title:'changed'})).status,409);
 assert.equal((await call('/pages/index/move','PATCH',{targetSpaceId:'space'})).status,409);
 assert.equal((await call('/pages/index/rollback','POST',{revNo:1,expectedRevNo:1})).status,409);
 assert.equal((await call('/pages/index/draft','PUT',{title:'index',content:'draft',visibility:'public',baseRevNo:1})).status,409);
 assert.equal((await call('/pages/index/draft/publish','POST',{title:'index',content:'draft',baseRevNo:1})).status,409);
 await assert.rejects(savePageWithMerge({pageId:'index',userId:'owner',baseRevNo:1,draftContent:'merged'}),/维护表单/);
 await assert.rejects(resolveConflictSave('index','owner',undefined,'merged'),/维护表单/);
 assert.equal((await savePageWithMerge({pageId:'resource',userId:'owner',baseRevNo:(db.prepare("SELECT latest_rev_no AS n FROM pages WHERE id='resource'").get() as {n:number}).n,draftContent:'resource merged',title:'resource'})).code,0);
 assert.match(content('index'),/^# index\n\n## 任教老师\n\n## 学习资料/);
 // Unauthorized users receive the existing host denial, without managed membership disclosure.
 const denied=await call('/pages/index','PUT',{content:'no'},'other');assert.equal(denied.status,403);assert.doesNotMatch(JSON.stringify(denied.body),/维护表单/);
});
test('ordinary_create_preserves_default_private',async()=>{
 const result=await call('/pages','POST',{spaceId:'space',title:'ordinary new'});
 assert.equal(result.status,201);assert.equal(result.body.page.visibility,'private');
});
test('host_soft_removal_marks_projection_pending_without_irreversible_business_removal',async()=>{
 const before=(db.prepare("SELECT desired_version AS n FROM course_index_sync WHERE course_id='course'").get() as {n:number}).n;
 trashPageRecursive('resource','owner');await onHostPageRemoved('resource',actor);
 assert.equal((db.prepare("SELECT status FROM course_resources WHERE id='registered'").get() as {status:string}).status,'active');
 const sync=db.prepare("SELECT desired_version AS n,status FROM course_index_sync WHERE course_id='course'").get() as {n:number,status:string};assert.ok(sync.n>before);assert.equal(sync.status,'pending');
 assert.throws(()=>purgePageRecursive('resource'),/登记|FOREIGN KEY/);
 restorePageRecursive('resource','owner');assert.equal((db.prepare("SELECT status FROM course_resources WHERE id='registered'").get() as {status:string}).status,'active');
 assert.equal(isManagedPageAvailable('resource'),true);
 db.prepare("UPDATE course_resources SET status='removed' WHERE id='registered'").run();
 trashPageRecursive('resource','owner');restorePageRecursive('resource','owner');
 assert.equal((db.prepare("SELECT status FROM course_resources WHERE id='registered'").get() as {status:string}).status,'removed');
 assert.equal(isManagedPageAvailable('resource'),false);
 db.prepare("UPDATE course_resources SET status='active' WHERE id='registered'").run();
 trashPageRecursive('index','owner');restorePageRecursive('index','owner');assert.match(content('index'),/# index\n/);
 assert.ok(db.prepare("SELECT 1 FROM course_history WHERE entity_id='course'").get());
});

test('ordinary_draft_publish_history_and_conflict_resolution_remain_functional',async()=>{
 const revision=(db.prepare("SELECT latest_rev_no AS n FROM pages WHERE id='ordinary'").get() as {n:number}).n;
 assert.equal((await call('/pages/ordinary/draft','PUT',{title:'ordinary',content:'draft published',visibility:'public',baseRevNo:revision})).status,200);
 assert.equal((await call('/pages/ordinary/draft/publish','POST',{})).status,200);
 assert.equal(content('ordinary'),'draft published');
 const current=(db.prepare("SELECT latest_rev_no AS n FROM pages WHERE id='ordinary'").get() as {n:number}).n;
 assert.equal((await call('/pages/ordinary/rollback','POST',{revNo:1,expectedRevNo:current})).status,200);
 assert.equal(content('ordinary'),'original');
 assert.equal((await resolveConflictSave('ordinary','owner',undefined,'resolved content')).code,0);
 assert.equal(content('ordinary'),'resolved content');
});
test('yjs_index_editor_join_rejected_normal_pages_readonly_and_shared_resources_persist',async()=>{
 await new Promise<void>((resolve,reject)=>{
  const ws=new WebSocket(`ws://127.0.0.1:${port}/ws/collab/index?token=owner`);
  ws.on('unexpected-response',(_request,response)=>{try {assert.equal(response.statusCode,409);response.resume();resolve();}catch(e){reject(e);}});
  ws.on('open',()=>{ws.close();reject(new Error('managed index joined as editor'));});
  ws.on('error',()=>{});
 });
 for(const mode of ['normal','collab']) for(const pageId of ['ordinary','resource']) {
  db.prepare('UPDATE pages SET collab_mode=? WHERE id=?').run(mode,pageId);
  const beforeText=content(pageId);
  const ws=new WebSocket(`ws://127.0.0.1:${port}/ws/collab/${pageId}?token=owner`);
  await new Promise<void>((resolve,reject)=>{ws.once('open',()=>resolve());ws.once('error',reject);});
  const doc=new Y.Doc();
  // SyncStep2 of an independent document adds a valid CRDT update to the live host room.
  doc.getText('content').insert(0,'Yjs contribution');
  const encoder=encoding.createEncoder();encoding.writeVarUint(encoder,0);syncProtocol.writeUpdate(encoder,Y.encodeStateAsUpdate(doc));
  ws.send(encoding.toUint8Array(encoder));
  await new Promise<void>(resolve=>{ws.once('close',()=>resolve());ws.close();});
  const deadline=Date.now()+(mode==='collab'?1000:30);
  while ((mode==='normal' || !content(pageId).includes('Yjs contribution')) && Date.now()<deadline) {
    await new Promise(resolve=>setTimeout(resolve,10));
    await enqueueWrite(()=>undefined);
  }
  if(mode==='normal') assert.equal(content(pageId),beforeText,'ordinary docs cannot publish through their presence room');
  else {assert.match(content(pageId),/Yjs contribution/);assert.ok(db.prepare('SELECT 1 FROM yjs_docs WHERE page_id=?').get(pageId));}
  doc.destroy();discardCollabRoom(pageId);
  db.prepare("UPDATE pages SET collab_mode='normal' WHERE id=?").run(pageId);
 }
 assert.doesNotMatch(content('index'),/corrupted|merged|AI overwrite|AI append/);
 assert.equal(db.prepare("SELECT 1 FROM yjs_docs WHERE page_id='index'").get(),undefined);
});
test('space_purge_rejects_registered_root_and_teacher_references_before_destructive_work',()=>{
 const count=()=> (db.prepare('SELECT COUNT(*) AS n FROM pages').get() as {n:number}).n;
 const before=count();
 assert.throws(()=>deleteSpaceCascade('space'),/登记|引用/);assert.equal(count(),before);
 db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at) VALUES ('teacher-space','team','Teachers','public','2026-10-03')").run();
 db.prepare("INSERT INTO pages(id,space_id,title,content,visibility,editor_id,updated_at) VALUES ('teacher-page','teacher-space','Teacher','teacher text','public','owner','2026-10-03')").run();
 db.prepare("INSERT INTO course_teachers(id,library_id,name,page_id) VALUES ('teacher','library','Teacher','teacher-page')").run();
 assert.throws(()=>purgePageRecursive('teacher-page'),/登记|引用/);
 assert.throws(()=>deleteSpaceCascade('teacher-space'),/登记|引用/);
 assert.equal(content('teacher-page'),'teacher text');
});

test('mcp_and_ai_edit_tools_reuse_guarded_service',async()=>{
 const result=await executeTool('owner',{},'edit_doc',{doc_id:'index',content:'AI overwrite'});
 assert.equal(result.ok,false);assert.match(result.summary,/维护表单/);
 await assert.rejects(executeTool('owner',{},'append_to_doc',{doc_id:'index',content:'AI append'}),/维护表单/);
 const resource=await executeTool('owner',{},'edit_doc',{doc_id:'resource',content:'AI resource body',title:'resource'});
 assert.equal(resource.ok,true);assert.equal(content('resource'),'AI resource body');
 assert.doesNotMatch(content('index'),/corrupted|merged|AI overwrite|AI append/);
});

// These fixtures exercise the actual startup services and native SQLite writes.
// Removing the reference preflight must make the complete preservation snapshot fail.
function withStartupBackfillFixture(run:()=>void) {
 db.exec('SAVEPOINT startup_backfill_fixture');
 try {
  // Isolate this call from legacy rows created by other tests in this same file.
  db.prepare("UPDATE code_wikis SET wiki_space_id='space'").run();
  db.prepare("UPDATE assignment_collections SET collection_space_id='space'").run();
  run();
 } finally {db.exec('ROLLBACK TO startup_backfill_fixture; RELEASE startup_backfill_fixture');}
}
function startupBackfillSnapshot() {
 const tables=['pages','spaces','teams','code_wikis','assignment_collections','assignment_submissions',
  'space_allowed_users','space_allowed_teams','page_allowed_users','page_allowed_teams','page_editors',
  'wiki_revision','page_rag_chunks','course_libraries','course_courses','course_teachers',
  'course_course_teachers','course_resources','course_history','course_index_sync'];
 return Object.fromEntries(tables.map(table=>[table,db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
}
function addStartupBackfillSource(kind:'codewiki'|'collection',prefix:string) {
 const root=prefix+'-root',source=prefix+'-source';
 for(const id of [root,source]) {
  db.prepare("INSERT INTO pages(id,space_id,parent_id,title,content,page_config,visibility,editor_id,updated_at) VALUES (?,'space',?,'Legacy source',?,'{\"preserve\":true}','public','owner','2026-10-03')").run(id,id===source?root:null,`/space/space-code-wiki/page/${source}`);
  ensureInitialRevision(id,'owner');
 }
 if(kind==='codewiki') {
  db.prepare("INSERT INTO code_wikis(id,user_id,repo_url,repo_url_norm,root_page_id,space_id,created_at,updated_at) VALUES (?,'owner','https://example.invalid/legacy',?,?,'space','2026-10-03','2026-10-03')").run(prefix,prefix,root);
 } else {
  db.prepare("INSERT INTO assignment_collections(id,space_id,title,created_by,created_at) VALUES (?,'space','Legacy collection','owner','2026-10-03')").run(prefix);
  db.prepare("INSERT INTO assignment_submissions(id,collection_id,page_id,student_id,submitted_at,updated_at) VALUES (?,?,?,'owner','2026-10-03','2026-10-03')").run(prefix+'-submission',prefix,source);
 }
 return {root,source};
}
for(const kind of ['codewiki','collection'] as const) {
 for(const reference of ['teacher','resource'] as const) {
  test(`actorless_startup_backfill_${kind}_${reference}_reference_preserves_all_native_state`,async()=>{
   const {ensureCodeWikiSpace}=await import('../code-wiki-space.js');
   withStartupBackfillFixture(()=>{
    ensureCodeWikiSpace();
    // Even cosmetic root-space writes must follow the migration preflight.
    db.prepare("UPDATE spaces SET name='Legacy root name',description='Legacy description' WHERE id='space-code-wiki'").run();
    const prefix=`startup-${kind}-${reference}`,{source}=addStartupBackfillSource(kind,prefix);
    const indexId=prefix+'-index';
    db.prepare("INSERT INTO pages(id,space_id,title,content,visibility,editor_id,updated_at) VALUES (?,'space','Course','shared original','public','owner','2026-10-03')").run(indexId);
    ensureInitialRevision(indexId,'owner');
    createCourseRecord(db,actor,{id:prefix+'-course',libraryId:'library',indexPageId:indexId,name:prefix,normalizedName:prefix,grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1});
    if(reference==='teacher') {
     db.prepare("INSERT INTO course_teachers(id,library_id,name,page_id) VALUES (?,'library','Teacher',?)").run(prefix+'-teacher',source);
     db.prepare('INSERT INTO course_course_teachers(course_id,teacher_id) VALUES (?,?)').run(prefix+'-course',prefix+'-teacher');
    } else {
     db.prepare("INSERT INTO course_resources(id,course_id,page_id,year,semester,kind,title,original_name,mime,size_bytes,download_name,filename,duplicate_key,contributor_id,created_at) VALUES (?,?,?,2026,'秋','其他','Resource','sample.txt','text/plain',1,'sample.txt','synthetic',?,'owner','2026-10-03')").run(prefix+'-resource',prefix+'-course',source,prefix);
    }
    db.prepare("UPDATE course_index_sync SET status='synced',applied_version=desired_version,actor_id='other' WHERE course_id=?").run(prefix+'-course');
    const before=startupBackfillSnapshot(),messages:string[]=[];
    const priorWarn=console.warn,priorError=console.error;
    console.warn=console.error=(...values)=>messages.push(values.map(String).join(' '));
    try {
     if(kind==='codewiki') backfillCodeWikiSubSpaces();
     else assert.equal(backfillCollectionSpaces(),0);
    } finally {console.warn=priorWarn;console.error=priorError;}
    assert.deepEqual(startupBackfillSnapshot(),before);
    assert.ok(messages.some(message=>/真实操作账号.*安全修复或迁移/.test(message)));
   });
  });
 }
 test(`actorless_startup_backfill_${kind}_ordinary_move_and_reference_noop_remain_native`,async()=>{
  const {ensureCodeWikiSpace}=await import('../code-wiki-space.js');
  withStartupBackfillFixture(()=>{
   ensureCodeWikiSpace();
   const prefix=`startup-${kind}-ordinary`,{root,source}=addStartupBackfillSource(kind,prefix);
   const revisionsBefore=db.prepare('SELECT * FROM wiki_revision ORDER BY rowid').all();
   const syncBefore=db.prepare('SELECT * FROM course_index_sync ORDER BY rowid').all();
   if(kind==='codewiki') backfillCodeWikiSubSpaces();else assert.equal(backfillCollectionSpaces(),1);
   const target=(db.prepare(kind==='codewiki'?'SELECT wiki_space_id AS id FROM code_wikis WHERE id=?':'SELECT collection_space_id AS id FROM assignment_collections WHERE id=?').get(prefix) as {id:string}).id;
   assert.ok(target);assert.notEqual(target,'space');
   assert.equal((db.prepare('SELECT space_id FROM pages WHERE id=?').get(source) as {space_id:string}).space_id,target);
   assert.equal((db.prepare('SELECT space_id FROM pages WHERE id=?').get(root) as {space_id:string}).space_id,kind==='codewiki'?target:'space');
   if(kind==='codewiki') assert.equal(content(root),`/space/${target}/page/${source}`);
   assert.deepEqual(db.prepare('SELECT * FROM wiki_revision ORDER BY rowid').all(),revisionsBefore);
   assert.deepEqual(db.prepare('SELECT * FROM course_index_sync ORDER BY rowid').all(),syncBefore);
   // A registered teacher in an already migrated source is a genuine location no-op.
   db.prepare("INSERT INTO course_teachers(id,library_id,name,page_id) VALUES (?,'library','Teacher',?)").run(prefix+'-teacher',source);
   db.prepare("INSERT INTO course_course_teachers(course_id,teacher_id) VALUES ('course',?)").run(prefix+'-teacher');
   const before=startupBackfillSnapshot();
   if(kind==='codewiki') backfillCodeWikiSubSpaces();else assert.equal(backfillCollectionSpaces(),0);
   assert.deepEqual(startupBackfillSnapshot(),before);
  });
 });
}
test('actorless_startup_backfills_before_registry_schema_migrate_ordinary_sources',()=>{
 const dataDir=mkdtempSync(join(tmpdir(),'iwiki-startup-schema-data-'));
 const uploadDir=mkdtempSync(join(tmpdir(),'iwiki-startup-schema-upload-'));
 try {
  const child=spawnSync(process.execPath,['--import','tsx','--input-type=module','-'],{
   cwd:process.cwd(),env:{...process.env,IWIKI_DATA_DIR:dataDir,IWIKI_UPLOAD_DIR:uploadDir},encoding:'utf8',input:`
    import assert from 'node:assert/strict';
    const {db,initSchema}=await import('./apps/iwiki-api/src/db/init.ts');initSchema();
    for(const table of ['course_reports','course_idempotency','course_index_sync','course_history','course_resources','course_course_teachers','course_teachers','course_courses','course_libraries']) db.exec('DROP TABLE '+table);
    db.prepare("INSERT INTO users(id,name) VALUES ('owner','Owner')").run();
    db.prepare("INSERT INTO teams(id,name) VALUES ('team','Team')").run();
    db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at) VALUES ('space','team','Source','public','2026-10-03')").run();
    for(const id of ['wiki','submission']) db.prepare("INSERT INTO pages(id,space_id,title,content,visibility,editor_id,updated_at) VALUES (?,'space',?,'ordinary','public','owner','2026-10-03')").run(id,id);
    db.prepare("INSERT INTO code_wikis(id,user_id,repo_url,repo_url_norm,root_page_id,space_id,created_at,updated_at) VALUES ('wiki','owner','https://example.invalid/legacy','legacy','wiki','space','2026-10-03','2026-10-03')").run();
    db.prepare("INSERT INTO assignment_collections(id,space_id,title,created_by,created_at) VALUES ('collection','space','Legacy','owner','2026-10-03')").run();
    db.prepare("INSERT INTO assignment_submissions(id,collection_id,page_id,student_id,submitted_at,updated_at) VALUES ('submission','collection','submission','owner','2026-10-03','2026-10-03')").run();
    const {backfillCodeWikiSubSpaces}=await import('./apps/iwiki-api/src/services/code-wiki.ts');
    const {backfillCollectionSpaces}=await import('./apps/iwiki-api/src/services/collection-space.ts');
    backfillCodeWikiSubSpaces();assert.equal(backfillCollectionSpaces(),1);
    for(const id of ['wiki','submission']) assert.notEqual(db.prepare('SELECT space_id FROM pages WHERE id=?').get(id).space_id,'space');
    backfillCodeWikiSubSpaces();assert.equal(backfillCollectionSpaces(),0);
    db.close();console.log('initial schema: both ordinary moves and no-ops passed');
   `});
  assert.equal(child.status,0,child.stdout+'\n'+child.stderr);
  assert.match(child.stdout,/both ordinary moves and no-ops passed/);
 } finally {rmSync(dataDir,{recursive:true,force:true});rmSync(uploadDir,{recursive:true,force:true});}
});

test('legacy_existing_id_bulk_migrations_and_personal_publish_cannot_change_index',()=>{
 db.prepare("INSERT INTO code_wikis(id,user_id,repo_url,repo_url_norm,root_page_id,space_id,created_at,updated_at) VALUES ('registered-wiki','owner','https://example.invalid/synthetic','synthetic','index','space','2026-10-03','2026-10-03')").run();
 const warnings:string[]=[];const priorWarn=console.warn;console.warn=(...values)=>warnings.push(values.map(String).join(' '));
 try {backfillCodeWikiSubSpaces();} finally {console.warn=priorWarn;}
 assert.ok(warnings.some(value=>value.includes('真实操作账号')));
 assert.equal((db.prepare("SELECT space_id FROM pages WHERE id='index'").get() as {space_id:string}).space_id,'space');
 assert.throws(()=>deleteCodeWiki('owner','registered-wiki'),/登记|引用/);
 assert.ok(db.prepare("SELECT 1 FROM code_wikis WHERE id='registered-wiki'").get());
 db.prepare("INSERT INTO assignment_collections(id,space_id,title,created_by,created_at) VALUES ('legacy-collection','space','Legacy','owner','2026-10-03')").run();
 db.prepare("INSERT INTO assignment_submissions(id,collection_id,page_id,student_id,submitted_at,updated_at) VALUES ('legacy-sub','legacy-collection','index','owner','2026-10-03','2026-10-03')").run();
 const errors:string[]=[];const priorError=console.error;console.error=(...values)=>errors.push(values.map(String).join(' '));
 try {assert.equal(backfillCollectionSpaces(),0);} finally {console.error=priorError;}
 assert.ok(errors.some(value=>value.includes('真实操作账号')));
 assert.equal((db.prepare("SELECT collection_space_id AS id FROM assignment_collections WHERE id='legacy-collection'").get() as {id:string|null}).id,null);
 db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,is_personal) VALUES ('space-personal-owner','team','Personal','private','2026-10-03','owner',1)").run();
 db.prepare("UPDATE pages SET space_id='space-personal-owner' WHERE id='index'").run();
 assert.throws(()=>publishPageToSpace('index','owner','space'),/维护表单/);
 assert.doesNotMatch(content('index'),/corrupted|merged|AI overwrite|AI append/);
 db.prepare("UPDATE pages SET space_id='space' WHERE id='index'").run();
});
test('agent_digest_existing_page_lookup_cannot_overwrite_a_registered_index',()=>{
 db.prepare("INSERT INTO pages(id,space_id,title,content,visibility,editor_id,updated_at) VALUES ('digest-index','space-personal-owner',?,'digest original','private','owner','2026-10-03')").run(AGENT_DIGEST_TITLE);
 createCourseRecord(db,actor,{id:'digest-course',libraryId:'library',indexPageId:'digest-index',name:'Digest',normalizedName:'Digest',grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1});
 assert.throws(()=>appendAgentDigest('owner','should fail'),/维护表单/);
 assert.equal(content('digest-index'),'digest original');
});

test('real_host_acl_mutations_synchronously_remove_materialized_resource_and_teacher_disclosures',async()=>{
 const indexId='safe-index',resourceId='safe-resource',teacherId='safe-teacher';
 for(const id of [indexId,resourceId,teacherId]) {db.prepare("INSERT INTO pages(id,space_id,title,content,visibility,editor_id,updated_at,collab_mode) VALUES (?,'space',?,'body','public','owner','2026-10-03','normal')").run(id,id);ensureInitialRevision(id,'owner');}
 createCourseRecord(db,actor,{id:'safe-course',libraryId:'library',indexPageId:indexId,name:'Safe course',normalizedName:'Safe course',grade:'大一',introduction:'',coverUrl:null,teacherIds:[],version:1});
 db.prepare(`INSERT INTO course_resources(id,course_id,page_id,year,semester,kind,title,original_name,mime,size_bytes,download_name,filename,duplicate_key,contributor_id,created_at) VALUES ('safe-registration','safe-course',?,2026,'秋','其他','RESTRICTED_RESOURCE_TITLE','sample.txt','text/plain',1,'sample.txt','synthetic','safe-key','owner','2026-10-03')`).run(resourceId);
 db.prepare("INSERT INTO course_teachers(id,library_id,name,page_id) VALUES ('safe-teacher-row','library','Teacher',?)").run(teacherId);
 db.prepare("INSERT INTO course_course_teachers(course_id,teacher_id) VALUES ('safe-course','safe-teacher-row')").run();
 const host=new CourseHostAdapter((course,teachers,resources,context)=>`# ${course.name}\n${resources.map(r=>`${r.title} ${context?.documentPaths[r.pageId]}`).join('\n')}\n${teachers.map(t=>t.pageId?context?.documentPaths[t.pageId]:'Teacher').join('\n')}`);
 const sync=()=>db.prepare("SELECT desired_version AS desired,actor_id AS actor,status FROM course_index_sync WHERE course_id='safe-course'").get() as {desired:number;actor:string;status:string};
 const generate=async()=>{await host.writeIndex({courseId:'safe-course',actor,expectedCourseVersion:1,expectedProjectionVersion:sync().desired});db.prepare("UPDATE course_index_sync SET applied_version=desired_version,status='synced' WHERE course_id='safe-course'").run();};
 const assertSafe=async()=>{
  const response=await call('/pages/'+indexId,'GET',undefined,'other');assert.equal(response.status,200);
  assert.doesNotMatch(JSON.stringify(response.body),/RESTRICTED_RESOURCE_TITLE/);
  assert.equal(JSON.stringify(response.body).includes('/page/'+teacherId),false);
  const search=await call('/pages/search?q=RESTRICTED_RESOURCE_TITLE','GET',undefined,'other');assert.equal(search.status,200);assert.doesNotMatch(JSON.stringify(search.body),/RESTRICTED_RESOURCE_TITLE/);
 };
 await generate();assert.match(content(indexId),/RESTRICTED_RESOURCE_TITLE/);const historical=(db.prepare('SELECT latest_rev_no AS n FROM pages WHERE id=?').get(indexId) as {n:number}).n;
 for(const [path,method,body] of [
  ['/pages/'+resourceId+'/visibility','PUT',{visibility:'private'}],
  ['/pages/'+resourceId+'/permissions','PUT',{visibility:'restricted',allowedUserIds:['owner']}],
  ['/pages/'+resourceId+'/meta','PATCH',{visibility:'private'}],
  ['/pages/'+resourceId,'PUT',{title:resourceId,content:'body',visibility:'private'}],
  ['/pages/'+teacherId+'/visibility','PUT',{visibility:'private'}],
 ] as Array<[string,string,unknown]>) {
  db.prepare("UPDATE pages SET visibility='public' WHERE id IN (?,?)").run(resourceId,teacherId);await generate();
  const prior=sync().desired;assert.equal((await call(path,method,body)).status,200);assert.ok(sync().desired>prior);assert.equal(sync().status,'pending');assert.equal(sync().actor,'owner');await assertSafe();
 }
 assert.equal((await call(`/pages/${indexId}/history/${historical}/content`,'GET',undefined,'other')).status,409);
 assert.equal((await call('/pages/ordinary/history/1/content','GET',undefined,'other')).status,200);
 assert.ok(db.prepare('SELECT 1 FROM wiki_revision WHERE page_id=? AND rev_no=?').get(indexId,historical));
 db.prepare("UPDATE pages SET visibility='public' WHERE id IN (?,?)").run(resourceId,teacherId);await generate();
 const prior=sync().desired;trashPageRecursive(resourceId,'owner');await assertSafe();assert.ok(sync().desired>prior);
 restorePageRecursive(resourceId,'owner');await generate();
 db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id) VALUES ('safe-outside','team','Outside','public','2026-10-03','owner')").run();
 assert.equal((await call('/pages/'+resourceId+'/move','PATCH',{targetSpaceId:'safe-outside'})).status,200);await assertSafe();
});


test('space_acl_publication_collab_and_reset_paths_preserve_safe_index_and_real_actor',async()=>{
 const indexId='safe-index',resourceId='safe-resource',teacherId='safe-teacher';
 db.prepare("UPDATE pages SET space_id='space',visibility='public',published=1 WHERE id IN (?,?)").run(resourceId,teacherId);
 db.prepare("INSERT INTO team_members(team_id,user_id,role,joined_at) VALUES ('team','owner','owner','2026-10-03')").run();
 db.prepare("UPDATE users SET oauth_id='owner-admin' WHERE id='owner'").run();
 db.prepare("INSERT INTO platform_admins(oauth_id,added_at) VALUES ('owner-admin','2026-10-03')").run();
 const host=new CourseHostAdapter(course=>'# '+course.name+'\nRESTRICTED_RESOURCE_TITLE /page/'+teacherId);
 const desired=()=> (db.prepare("SELECT desired_version AS n FROM course_index_sync WHERE course_id='safe-course'").get() as {n:number}).n;
 const generate=async()=>{await host.writeIndex({courseId:'safe-course',actor,expectedCourseVersion:1,expectedProjectionVersion:desired()});};
 const assertSafe=async()=>{assert.doesNotMatch(content(indexId),/RESTRICTED_RESOURCE_TITLE/);assert.equal((db.prepare("SELECT actor_id AS actor FROM course_index_sync WHERE course_id='safe-course'").get() as {actor:string}).actor,'owner');};
 await generate();const revision=(db.prepare('SELECT latest_rev_no AS n FROM pages WHERE id=?').get(resourceId) as {n:number}).n;
 assert.equal((await savePageWithMerge({pageId:resourceId,userId:'owner',baseRevNo:revision,draftContent:'body',title:resourceId,visibility:'private'})).code,0);await assertSafe();
 db.prepare("UPDATE pages SET visibility='public' WHERE id=?").run(resourceId);await generate();
 assert.equal((await resolveConflictSave(resourceId,'owner',undefined,'body',{visibility:'private'})).code,0);await assertSafe();
 db.prepare("UPDATE pages SET visibility='public',published=0 WHERE id=?").run(resourceId);await generate();
 // Publishing a registered resource goes through the queued transaction even with unchanged title.
 const current=(db.prepare('SELECT latest_rev_no AS n FROM pages WHERE id=?').get(resourceId) as {n:number}).n;
 await savePageWithMerge({pageId:resourceId,userId:'owner',baseRevNo:current,draftContent:'body',title:resourceId});await assertSafe();
 for(const path of ['/spaces/space','/admin/spaces/space']) {
  db.prepare("UPDATE spaces SET visibility='public' WHERE id='space'").run();await generate();
  const before=desired();assert.equal((await call(path,'PUT',{visibility:'private',allowedUserIds:['owner']})).status,200);
  assert.ok(desired()>before);await assertSafe();db.prepare("UPDATE spaces SET visibility='public' WHERE id='space'").run();
 }
 await generate();const reset=await call('/admin/permissions/reset-all','POST',{});assert.equal(reset.status,200);await assertSafe();
});

test('failed_placeholder_quota_or_missing_actor_rolls_back_source_acl_and_revision',async()=>{
 const { setSpaceQuota,computeSpaceUsage }=await import('../space-quota.js');
 const indexId='safe-index',resourceId='safe-resource';
 db.prepare("UPDATE pages SET content='x',visibility='public' WHERE id=?").run(indexId);
 db.prepare("UPDATE pages SET visibility='public' WHERE id=?").run(resourceId);
 const before=db.prepare('SELECT content,latest_rev_no FROM pages WHERE id=?').get(indexId);
 const pending=db.prepare("SELECT * FROM course_index_sync WHERE course_id='safe-course'").get();
 setSpaceQuota('space',{maxBytes:computeSpaceUsage(['space']).bytes},'owner');
 const response=await call('/pages/'+resourceId+'/visibility','PUT',{visibility:'private'});assert.equal(response.status,403);assert.match(JSON.stringify(response.body),/配额/);
 assert.equal((db.prepare('SELECT visibility AS v FROM pages WHERE id=?').get(resourceId) as {v:string}).v,'public');
 assert.deepEqual(db.prepare('SELECT content,latest_rev_no FROM pages WHERE id=?').get(indexId),before);assert.deepEqual(db.prepare("SELECT * FROM course_index_sync WHERE course_id='safe-course'").get(),pending);
 const { registerCollabRoomHook }=await import('../../collab/room-bridge.js');
 const delivered: Array<{text:string;inTransaction:boolean}>=[];
 registerCollabRoomHook({hasRoom:()=>true,applyExternalWrite:(_id,text)=>{delivered.push({text,inTransaction:db.inTransaction});}});
 const page=db.prepare('SELECT content,latest_rev_no FROM pages WHERE id=?').get(resourceId) as {content:string;latest_rev_no:number};
 await assert.rejects(savePageWithMerge({pageId:resourceId,userId:'owner',baseRevNo:page.latest_rev_no,draftContent:page.content,visibility:'private'}),/配额/);
 assert.deepEqual(delivered,[],'failed publish must not deliver uncommitted text to online rooms');
 await assert.rejects(resolveConflictSave(resourceId,'owner',undefined,page.content,{visibility:'private'}),/配额/);
 assert.deepEqual(delivered,[],'failed conflict resolution must not deliver uncommitted text');
 const failedPut=await call('/pages/'+resourceId,'PUT',{content:page.content.toUpperCase(),title:resourceId,visibility:'private'});
 assert.equal(failedPut.status,403);assert.deepEqual(delivered,[],'failed PUT must not synchronize online rooms');
 setSpaceQuota('space',{},'owner');
 await savePageWithMerge({pageId:resourceId,userId:'owner',baseRevNo:page.latest_rev_no,draftContent:page.content,visibility:'private'});
 assert.equal(delivered.length,1);assert.equal((delivered as Array<{inTransaction:boolean}>)[0]!.inTransaction,false,'successful publish synchronizes after the outer transaction commits');
 db.prepare("UPDATE pages SET visibility='public' WHERE id=?").run(resourceId);
 registerCollabRoomHook({hasRoom:()=>false,applyExternalWrite:()=>{}});

 assert.throws(()=>runHostPageAccessMutation(undefined,[resourceId],()=>db.prepare("UPDATE pages SET visibility='private' WHERE id=?").run(resourceId)),/真实操作账号/);
 assert.equal((db.prepare('SELECT visibility AS v FROM pages WHERE id=?').get(resourceId) as {v:string}).v,'public');
});

test('stale_inflight_and_queued_rag_jobs_cannot_resurrect_or_delete_newer_safe_projection',async()=>{
 const { indexPage,loadChunksForPages,getRagIndexQueueStatus }=await import('../rag-index.js');
 const { setSiliconFlowApiKey,clearSiliconFlowApiKey }=await import('../rag-settings.js');
 const { appendRevision }=await import('../collab/revision-writer.js');
 const priorFetch=globalThis.fetch;let release: (()=>void)|undefined;const requests:string[]=[];
 let hold=true;
 globalThis.fetch=(async(input,init)=>{
  const url=String(input);if(!url.endsWith('/embeddings')) return priorFetch(input,init);
  const body=JSON.parse(String(init?.body));requests.push(JSON.stringify(body.input));
  if(hold){hold=false;await new Promise<void>(resolve=>{release=resolve;});}
  const inputs=Array.isArray(body.input)?body.input:[body.input];
  return new Response(JSON.stringify({data:inputs.map((_value:unknown,index:number)=>({index,embedding:[0.1,0.2,0.3]}))}),{status:200,headers:{'Content-Type':'application/json'}});
 }) as typeof fetch;
 try {
  setSiliconFlowApiKey('synthetic-local-test-key','owner');
  const indexId='safe-index',resourceId='safe-resource';
  appendRevision(indexId,'owner','# Safe course\nRESTRICTED_RESOURCE_TITLE');
  const stale=indexPage(indexId,'safe-index',content(indexId));
  while(!release) await new Promise(resolve=>setTimeout(resolve,1));
  db.prepare("UPDATE pages SET visibility='public' WHERE id=?").run(resourceId);
  assert.equal((await call('/pages/'+resourceId+'/visibility','PUT',{visibility:'private'})).status,200);
  assert.deepEqual(loadChunksForPages([indexId]),[]);
  const safeText=content(indexId);assert.doesNotMatch(safeText,/RESTRICTED_RESOURCE_TITLE/);
  assert.ok(await indexPage(indexId,'safe-index',safeText)>0);
  const newer=loadChunksForPages([indexId]);assert.ok(newer.length>0);
  release!();assert.equal(await stale,0);assert.deepEqual(loadChunksForPages([indexId]),newer);
  const requestStart=requests.length;
  assert.ok(await indexPage(indexId,'safe-index','# Safe course\nRESTRICTED_RESOURCE_TITLE')>0);
  assert.doesNotMatch(requests.slice(requestStart).join(' '),/RESTRICTED_RESOURCE_TITLE/);
  assert.doesNotMatch(JSON.stringify(loadChunksForPages([indexId])),/RESTRICTED_RESOURCE_TITLE/);
  const deadline=Date.now()+1000;while(getRagIndexQueueStatus().active && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,1));
 } finally {release?.();clearSiliconFlowApiKey();globalThis.fetch=priorFetch;}
});


test('actorless_startup_repairs_reject_only_referenced_access_changes_and_runtime_repairs_attribute_request_actor',async()=>{
 const { ensurePersonalSpace,repairPersonalSpaces }=await import('../personal-space.js');
 const { ensureCodeWikiSpace,CODE_WIKI_SPACE_ID }=await import('../code-wiki-space.js');
 const { ensureAgentNotesPrivate }=await import('../../db/init.js');
 const makeTeacher=(pageId:string,spaceId:string)=>{
  db.prepare("INSERT INTO pages(id,space_id,title,content,visibility,editor_id,updated_at,published) VALUES (?,?,'Teacher','Public','public','owner','2026-10-03',1)").run(pageId,spaceId);
  db.prepare("INSERT INTO course_teachers(id,library_id,name,page_id) VALUES (?,'library','Teacher',?)").run(pageId+'-row',pageId);
  db.prepare("INSERT INTO course_course_teachers(course_id,teacher_id) VALUES ('safe-course',?)").run(pageId+'-row');
 };
 db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,is_personal) VALUES ('space-personal-repair','team','Repair','public','2026-10-03','owner',0)").run();
 makeTeacher('repair-teacher','space-personal-repair');
 assert.throws(()=>repairPersonalSpaces(),/自动权限修复.*真实操作账号/);
 assert.equal((db.prepare("SELECT visibility AS v FROM spaces WHERE id='space-personal-repair'").get() as {v:string}).v,'public');
 repairPersonalSpaces(actor);assert.equal((db.prepare("SELECT visibility AS v FROM spaces WHERE id='space-personal-repair'").get() as {v:string}).v,'private');
 assert.doesNotThrow(()=>repairPersonalSpaces()); // already private, same owner/allowlist
 ensurePersonalSpace('owner','Owner');
 db.prepare("UPDATE spaces SET visibility='public',is_personal=0 WHERE id='space-personal-owner'").run();makeTeacher('ensure-personal-teacher','space-personal-owner');
 ensurePersonalSpace('owner','Owner');assert.match(content('safe-index'),/索引待同步/);
 ensureCodeWikiSpace();
 db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at,parent_id,is_personal) VALUES ('public-teacher-child','team','Child','public','2026-10-03',?,0)").run(CODE_WIKI_SPACE_ID);
 makeTeacher('public-child-teacher','public-teacher-child');
 db.prepare("UPDATE spaces SET visibility='private' WHERE id=?").run(CODE_WIKI_SPACE_ID);
 const unchangedDesired=(db.prepare("SELECT desired_version AS n FROM course_index_sync WHERE course_id='safe-course'").get() as {n:number}).n;
 assert.doesNotThrow(()=>ensureCodeWikiSpace()); // the child's explicit public gate did not change
 assert.equal((db.prepare("SELECT desired_version AS n FROM course_index_sync WHERE course_id='safe-course'").get() as {n:number}).n,unchangedDesired);
 makeTeacher('codewiki-teacher',CODE_WIKI_SPACE_ID);
 assert.doesNotThrow(()=>ensureCodeWikiSpace()); // no access change
 db.prepare("UPDATE spaces SET visibility='private' WHERE id=?").run(CODE_WIKI_SPACE_ID);
 assert.throws(()=>ensureCodeWikiSpace(),/自动权限修复/);
 assert.equal((db.prepare('SELECT visibility AS v FROM spaces WHERE id=?').get(CODE_WIKI_SPACE_ID) as {v:string}).v,'private');
 ensureCodeWikiSpace(actor);assert.equal((db.prepare('SELECT visibility AS v FROM spaces WHERE id=?').get(CODE_WIKI_SPACE_ID) as {v:string}).v,'public');
 // Actual boot repair has no actor; ordinary child rows still migrate and reference no-ops succeed.
 db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id,is_personal) VALUES ('boot-child','team','Boot','public','2026-10-03','owner','space-personal-owner',0)").run();
 db.prepare("UPDATE spaces SET is_personal=1,visibility='private' WHERE id='space-personal-owner'").run();
 initSchema();assert.equal((db.prepare("SELECT is_personal AS n FROM spaces WHERE id='boot-child'").get() as {n:number}).n,1);
 db.prepare("UPDATE spaces SET is_personal=0,visibility='public' WHERE id='boot-child'").run();makeTeacher('boot-teacher','boot-child');
 assert.throws(()=>initSchema(),/自动权限修复/);assert.equal((db.prepare("SELECT visibility AS v FROM spaces WHERE id='boot-child'").get() as {v:string}).v,'public');
 db.prepare("UPDATE spaces SET is_personal=1,visibility='private' WHERE id='boot-child'").run();assert.doesNotThrow(()=>initSchema());
 db.prepare("UPDATE pages SET content='由 AI Agent 生成于 synthetic' WHERE id='safe-teacher'").run();
 db.prepare("INSERT INTO page_allowed_users(page_id,user_id) VALUES ('safe-teacher','owner')").run();
 assert.throws(()=>ensureAgentNotesPrivate(),/自动权限修复/);
 assert.equal((await call('/admin/rag/fix-agent-notes','POST',{})).status,200);
 assert.doesNotThrow(()=>ensureAgentNotesPrivate());
 assert.equal((db.prepare("SELECT actor_id AS actor FROM course_index_sync WHERE course_id='safe-course'").get() as {actor:string}).actor,'owner');
});


test('stale_conflict_resolution_commits_replacement_draft_without_mutating_native_page_then_recovers',async()=>{
 const { appendRevision }=await import('../collab/revision-writer.js');
 const { getConflictDraft }=await import('../collab/conflict-draft.js');
 const { threeWayMerge }=await import('../collab/merge-service.js');
 const pageId='ordinary-reconflict';
 const base='# Draft\nbase value\n',remoteN='# Draft\nremote first\n',remoteNext='# Draft\nremote next\n',proposed='# Draft\nuser resolved first\n';
 db.prepare("INSERT INTO pages(id,space_id,title,content,visibility,editor_id,updated_at,collab_mode,published) VALUES (?,'space','Draft',?,'public','owner','2026-10-03','normal',1)").run(pageId,base);
 ensureInitialRevision(pageId,'owner');appendRevision(pageId,'owner',remoteN);
 const initial=await savePageWithMerge({pageId,userId:'owner',baseRevNo:1,draftContent:'# Draft\nuser first\n'});
 assert.equal(initial.code,409);const draft=getConflictDraft(pageId,'owner')!;assert.equal(draft.baseRevNo,2);
 appendRevision(pageId,'owner',remoteNext);
 const before=db.prepare('SELECT * FROM pages WHERE id=?').get(pageId);
 const revisionsBefore=db.prepare('SELECT COUNT(*) AS n FROM wiki_revision WHERE page_id=?').get(pageId);
 const acl=()=>({users:db.prepare('SELECT * FROM page_allowed_users WHERE page_id=? ORDER BY user_id').all(pageId),teams:db.prepare('SELECT * FROM page_allowed_teams WHERE page_id=? ORDER BY team_id').all(pageId),editors:db.prepare('SELECT * FROM page_editors WHERE page_id=? ORDER BY user_id').all(pageId)});
 const aclBefore=acl();const expected=threeWayMerge(remoteN,proposed,remoteNext);assert.equal(expected.hasConflict,true);
 await assert.rejects(resolveConflictSave(pageId,'owner',undefined,proposed,{title:'Attempted title',visibility:'private',allowedUserIds:['owner']}),{status:409});
 const replacement=getConflictDraft(pageId,'owner')!;
 assert.equal(replacement.baseRevNo,3);assert.equal(replacement.mergedDraft,expected.mergedText);assert.deepEqual(replacement.conflictList,expected.conflictList);
 assert.notEqual(replacement.mergedDraft,draft.mergedDraft);
 assert.deepEqual(db.prepare('SELECT * FROM pages WHERE id=?').get(pageId),before);assert.deepEqual(acl(),aclBefore);assert.deepEqual(db.prepare('SELECT COUNT(*) AS n FROM wiki_revision WHERE page_id=?').get(pageId),revisionsBefore);
 const recovered=await call('/wiki/'+pageId+'/draft','GET',undefined);assert.equal(recovered.status,200);assert.equal(recovered.body.data.baseRevNo,3);assert.equal(recovered.body.data.mergedDraft,expected.mergedText);assert.deepEqual(recovered.body.data.conflictList,expected.conflictList);
 // Genuine authorization/validation failures still leave native and recovery state unchanged.
 await assert.rejects(resolveConflictSave(pageId,'other',undefined,'unauthorized'),{status:403});
 await assert.rejects(resolveConflictSave(pageId,'owner',undefined,'<<<<<<< unresolved'),{status:400});
 assert.deepEqual(getConflictDraft(pageId,'owner'),replacement);assert.deepEqual(db.prepare('SELECT * FROM pages WHERE id=?').get(pageId),before);assert.deepEqual(acl(),aclBefore);
 const final='# Draft\nuser confirmed latest\n';const result=await resolveConflictSave(pageId,'owner',undefined,final);
 assert.equal(result.code,0);assert.equal(result.newRevNo,4);assert.equal(content(pageId),final);assert.equal(getConflictDraft(pageId,'owner'),null);assert.equal(result.page.visibility,'public');
});
