// Actual native states and synthetic fault injection; no successful response mocks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
const {IWIKI_BROWSER_DRIVER,IWIKI_T8_FIXTURE,IWIKI_T8_EVIDENCE}=process.env;
assert.ok(IWIKI_BROWSER_DRIVER&&IWIKI_T8_FIXTURE&&IWIKI_T8_EVIDENCE);
const fixture=JSON.parse(fs.readFileSync(IWIKI_T8_FIXTURE,'utf8'));
assert.ok(fixture.scratch.includes('iwiki-t8-synthetic-')&&fixture.actors.every(id=>id.startsWith('synthetic-')));
const api=`http://127.0.0.1:${fixture.ports.api}/api`,web=`http://127.0.0.1:${fixture.ports.web}`;
assert.equal((await(await fetch(api+'/health')).json()).synthetic,true);
const {chromium}=await import(IWIKI_BROWSER_DRIVER),Zip=createRequire(import.meta.url)('adm-zip');
fs.mkdirSync(IWIKI_T8_EVIDENCE,{recursive:true});
const outcomes=[],http=[],errors=[],downloads=[],controls=[];
const browser=await chromium.launch({channel:'chrome',headless:true}),context=await browser.newContext({viewport:{width:1440,height:941},acceptDownloads:true}),page=await context.newPage();
await context.addInitScript(()=>localStorage.setItem('iwiki-token','synthetic-maintainer'));
page.on('pageerror',e=>errors.push(e.message));page.on('download',d=>downloads.push(d.suggestedFilename()));
page.on('response',r=>{if(r.url().includes('/api/'))http.push({method:r.request().method(),path:r.url().replace(web,''),status:r.status()});});
const course=fixture.courses[0],route='/space/synthetic-g1/page/'+course.indexPageId;
const call=async(url,actor='synthetic-maintainer',method='GET',data)=>{const r=await fetch(api+url,{method,headers:{Authorization:'Bearer '+actor,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const body=await r.json();http.push({method,path:url,status:r.status});return{status:r.status,body};};
const go=async(url=route)=>{await page.goto(web+url);await page.waitForSelector('.course-document');};
const shot=async(name)=>{await page.evaluate(()=>document.fonts.ready);await page.waitForFunction(()=>[...document.querySelectorAll('main .iwiki-animate-in')].every(el=>parseFloat(getComputedStyle(el).opacity)>.99));await page.screenshot({path:path.join(IWIKI_T8_EVIDENCE,name+'.png'),fullPage:false});};
const test=async(name,run)=>{if(process.env.IWIKI_T8_STATE_CASE&&!name.startsWith(process.env.IWIKI_T8_STATE_CASE))return;try{outcomes.push({name,status:'PASS',detail:await run()});console.log('PASS',name);}catch(e){outcomes.push({name,status:'FAIL',error:e.message});console.log('FAIL',name,e.message);await shot('failure-'+outcomes.length);}};
const control=operation=>{const r=spawnSync(path.resolve('.tools/node-v18.20.2-darwin-arm64/bin/node'),['--import','tsx','.superpowers/sdd/2026-10-03-course-resources-implementation/task-8-harness/db-control.mts',operation],{env:{...process.env,TSX_TSCONFIG_PATH:path.resolve('apps/iwiki-web/tsconfig.json')},encoding:'utf8'});assert.equal(r.status,0,r.stderr);const result=JSON.parse(r.stdout);controls.push(result);return result;};
const exportMarkdown=async(name)=>{await page.locator('.page-export__trigger').click();const pending=page.waitForEvent('download');await page.getByRole('menuitem',{name:'导出 Markdown',exact:true}).click();const d=await pending;await d.saveAs(path.join(IWIKI_T8_EVIDENCE,name+'.md'));return fs.readFileSync(await d.path(),'utf8');};
const nativeRemovalSnapshot=resourceId=>{
 const source=`const Database=require('better-sqlite3'),db=new Database(process.argv[1],{readonly:true});const library=db.prepare('SELECT * FROM course_libraries WHERE id=?').get('synthetic-library');const resource=db.prepare('SELECT * FROM course_resources WHERE id=?').get(process.argv[2]);console.log(JSON.stringify({library:{id:library.id,rootSpaceId:library.root_space_id,gradeSpaceIds:JSON.parse(library.grade_space_ids),enabled:!!library.enabled,attachmentMode:library.attachment_mode,maintainerIds:JSON.parse(library.maintainer_ids),version:library.version},resource,page:resource?db.prepare('SELECT id,content,title FROM pages WHERE id=?').get(resource.page_id):null,history:db.prepare('SELECT * FROM course_history WHERE entity_id=? ORDER BY version').all(process.argv[2]),index:resource?db.prepare('SELECT id,content,title FROM pages WHERE id=(SELECT index_page_id FROM course_courses WHERE id=?)').get(resource.course_id):null,sync:resource?db.prepare('SELECT * FROM course_index_sync WHERE course_id=?').get(resource.course_id):null}));db.close();`;
 const r=spawnSync(path.resolve('.tools/node-v18.20.2-darwin-arm64/bin/node'),['-e',source,path.join(fixture.scratch,'data/iwiki.db'),resourceId??''],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
};
const pageRoute=(resource,library)=>'/space/'+library.gradeSpaceIds[fixture.courses.find(c=>c.id===resource.courseId).grade]+'/page/'+resource.pageId;
const pageViewIdentity=async target=>target.evaluate(()=>{
 let vm=document.querySelector('.doc-article')?.__vueParentComponent;while(vm&&vm.type.__name!=='PageView')vm=vm.parent;
 const state=vm?.setupState;return{uid:vm?.uid,marker:window.__t8PageVisit,path:location.pathname,resourceId:state?.courseContext?.resourceId,contextLoading:state?.courseContextLoading};
});
try {
await test('final removal distinguishes actual native administrator from nonadmin library maintainer',async()=>{
 const detail=(await call('/course-resources/courses/'+course.id)).body,a=detail.resources.find(r=>fixture.resources.some(original=>original.id===r.id));assert.ok(a);
 const before=nativeRemovalSnapshot(a.id),config=before.library,adminAuth=(await call('/bootstrap')).body.user,nonadminAuth=(await call('/bootstrap','synthetic-denied')).body.user;
 assert.equal(adminAuth.isPlatformAdmin,true);assert.equal(nonadminAuth.isPlatformAdmin,false);assert.notEqual(adminAuth.id,nonadminAuth.id);
 const {id,version,...originalInput}=config;const changed=await call('/course-resources/libraries/'+id,'synthetic-maintainer','PUT',{expectedVersion:version,...originalInput,maintainerIds:[...new Set([...config.maintainerIds,nonadminAuth.id])]});assert.equal(changed.status,200);
 let nonadminContext;
 try {
  await page.goto(web+pageRoute(a,config));await page.getByRole('button',{name:'维护资料信息',exact:true}).waitFor();
  nonadminContext=await browser.newContext({viewport:{width:1440,height:941}});await nonadminContext.addInitScript(id=>localStorage.setItem('iwiki-token',id),nonadminAuth.id);const nonadmin=await nonadminContext.newPage();await nonadmin.goto(web+pageRoute(a,config));await nonadmin.getByRole('button',{name:'维护资料信息',exact:true}).waitFor();
  const actualContext=await call('/course-resources/context?spaceId='+config.gradeSpaceIds[course.grade]+'&pageId='+a.pageId,nonadminAuth.id);assert.equal(actualContext.status,200);assert.equal(actualContext.body.canMaintain,true);
  const deniedBefore=nativeRemovalSnapshot(a.id),denial=await call('/course-resources/resources/'+a.id,nonadminAuth.id,'DELETE',{expectedVersion:a.version,reason:'合成非管理员维护成员权限检验'}),deniedAfter=nativeRemovalSnapshot(a.id);assert.equal(denial.status,404);assert.equal(denial.body.error.code,'FORBIDDEN');assert.deepEqual(deniedAfter,deniedBefore);controls.push({operation:'actual current API denies nonadmin maintainer removal',status:denial.status,body:denial.body,unchangedSnapshot:deniedAfter});
  const state={operation:'native removal administrator affordance',adminAuth,nonadminAuth,configuredMaintainerContext:actualContext.body,adminRemove:await page.getByRole('button',{name:'移除登记',exact:true}).count(),nonadminRemove:await nonadmin.getByRole('button',{name:'移除登记',exact:true}).count(),adminMetadata:await page.getByRole('button',{name:'维护资料信息',exact:true}).count(),nonadminMetadata:await nonadmin.getByRole('button',{name:'维护资料信息',exact:true}).count()};controls.push(state);await shot('removal-admin-control');await nonadmin.screenshot({path:path.join(IWIKI_T8_EVIDENCE,'removal-nonadmin-maintainer.png'),fullPage:false});
  assert.equal(state.adminRemove,1);assert.equal(state.nonadminRemove,0,JSON.stringify(state));assert.equal(state.adminMetadata,1);assert.equal(state.nonadminMetadata,1);return state;
 } finally {
  if(nonadminContext)await nonadminContext.close();const current=nativeRemovalSnapshot(a.id).library;const restored=await call('/course-resources/libraries/'+id,'synthetic-maintainer','PUT',{expectedVersion:current.version,...originalInput});assert.equal(restored.status,200);const after=nativeRemovalSnapshot(a.id);assert.deepEqual(Object.fromEntries(Object.entries(after.library).filter(([key])=>key!=='version')),Object.fromEntries(Object.entries(config).filter(([key])=>key!=='version')));assert.deepEqual(after.resource,before.resource);controls.push({operation:'maintainer configuration finally restored via actual admin CAS',before:config,after:after.library,resourceUnchanged:true});
 }
});
await test('final removal delayed committed DELETE does not replace reused destination page or show stale notice',async()=>{
 const detail=(await call('/course-resources/courses/'+course.id)).body,title='合成延迟移除'+Date.now();const form=new FormData();form.append('file',new Blob(['SYNTHETIC T8 DELAYED REMOVE\n'],{type:'text/plain'}),'T8-delayed-removal.txt');const uploadResponse=await fetch(api+'/uploads/file',{method:'POST',headers:{Authorization:'Bearer synthetic-maintainer'},body:form});assert.equal(uploadResponse.status,201);const upload=await uploadResponse.json();assert.ok(upload.filename);http.push({method:'POST',path:'/uploads/file',status:uploadResponse.status});const registered=await call('/course-resources/resources','synthetic-maintainer','POST',{courseId:course.id,teacherId:null,year:2026,semester:'秋',kind:'其他',title,sequence:null,note:'仅合成延迟删除响应测试',upload:{filename:upload.filename,originalName:'T8-delayed-removal.txt',mime:'text/plain'},idempotencyKey:'final-t8-removal-'+crypto.randomUUID(),overrideDuplicate:false,duplicateNote:''});assert.equal(registered.status,201);const a=registered.body.resource;assert.ok(a);controls.push({operation:'fresh own synthetic A via native upload and registration',resourceId:a.id,pageId:a.pageId,uploadedFilename:upload.filename,registrationStatus:registered.status});const before=nativeRemovalSnapshot(a.id),library=before.library,b=fixture.large[0];assert.ok(b&&b.courseId!==a.courseId);const aRoute=pageRoute(a,library),bRoute=pageRoute(b,library),original=path.join(fixture.scratch,'uploads',before.resource.filename),originalHash=fs.readFileSync(original).toString('base64');
 await page.addInitScript(()=>window.__t8PageVisit=crypto.randomUUID());await page.goto(web+bRoute);await page.getByRole('button',{name:'下载原文件',exact:true}).waitFor();const bInitial=await pageViewIdentity(page);assert.ok(bInitial.uid!==undefined&&bInitial.marker);
 const resourceButton=page.locator('.wiki-tree__nav .tree-branch__main').filter({hasText:a.title}).first();if(!await resourceButton.count()){await page.locator('.wiki-tree__nav .tree-branch__main').filter({hasText:detail.course.grade}).first().locator('..').getByRole('button',{name:'展开',exact:true}).click();}await resourceButton.waitFor();await resourceButton.click();await page.waitForURL(web+aRoute);await page.getByRole('button',{name:'移除登记',exact:true}).waitFor();const origin=await pageViewIdentity(page);controls.push({operation:'native sidebar SPA navigation identity',bInitial,origin});assert.equal(origin.uid,bInitial.uid);assert.equal(origin.marker,bInitial.marker);assert.equal(origin.resourceId,a.id);assert.equal(origin.contextLoading,false);
 const pattern='**/api/course-resources/resources/'+a.id;let release,heldResolve;const gate=new Promise(r=>release=r),heldReady=new Promise(r=>heldResolve=r);let deleteRequests=0;
 await page.route(pattern,async request=>{if(request.request().method()!=='DELETE'){await request.continue();return;}deleteRequests++;heldResolve();await gate;await request.continue();});
 try {
  page.once('dialog',dialog=>dialog.accept('合成延迟响应移除测试，保留原文件'));await page.getByRole('button',{name:'移除登记',exact:true}).click();await Promise.race([heldReady,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Actual DELETE was not held')),10000))]);
  await page.goBack();await page.waitForURL(web+bRoute);await page.getByRole('button',{name:'下载原文件',exact:true}).waitFor();const destination=await pageViewIdentity(page);assert.equal(destination.uid,origin.uid);assert.equal(destination.marker,origin.marker);assert.equal(destination.resourceId,b.id);assert.equal(destination.contextLoading,false);
  const actualResponse=page.waitForResponse(r=>r.url().endsWith('/course-resources/resources/'+a.id)&&r.request().method()==='DELETE');release();const response=await actualResponse;assert.equal(response.status(),200);await page.waitForTimeout(450);
  const after=nativeRemovalSnapshot(a.id),settled=await pageViewIdentity(page),notices=await page.locator('.course-host-notice').allTextContents(),fileRetained=fs.readFileSync(original).toString('base64')===originalHash;const state={operation:'real DELETE continued after native back history',origin,destination,settled,bRoute,aRoute,deleteRequests,status:response.status(),notices,resourceBefore:before.resource,resourceAfter:after.resource,nativePageRetained:!!after.page,originalRetained:fileRetained,originalBytes:fs.statSync(original).size};controls.push(state);await shot('delayed-removal-destination');
  assert.equal(after.resource.status,'removed');assert.equal(after.resource.version,before.resource.version+1);assert.equal(after.page.id,before.page.id);assert.equal(fileRetained,true);assert.equal(settled.path,bRoute,JSON.stringify(state));assert.equal(settled.uid,origin.uid);assert.equal(settled.resourceId,b.id);assert.equal(notices.length,0,JSON.stringify(state));assert.equal(deleteRequests,1);return state;
 } finally {release();await page.unroute(pattern);}
});
await test('course search unresolved context keeps loader past query debounce then resolves real results',async()=>{
 const pattern='**/api/course-resources/context?spaceId=synthetic-root';let release;const gate=new Promise(r=>release=r);let heldResolve;const heldReady=new Promise(r=>heldResolve=r);const requests=[];
 const observe=r=>{if(r.url().includes('/api/course-resources/'))requests.push({method:r.method(),path:new URL(r.url()).pathname+new URL(r.url()).search});};
 page.on('request',observe);await page.route(pattern,async request=>{heldResolve();await gate;await request.continue();});
 try {
  await page.goto(web+'/search?q='+encodeURIComponent('数据结构')+'&mode=courses&courseSpaceId=synthetic-root');
  await Promise.race([heldReady,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Native context request was not held')),10000))]);
  await page.getByRole('status').filter({hasText:'正在加载课程资源'}).waitFor();await page.waitForTimeout(450);
  const held={loading:await page.getByRole('status').filter({hasText:'正在加载课程资源'}).count(),courses:await page.locator('.course-card').count(),resources:await page.locator('.course-search-resources li').count(),error:await page.locator('.course-library [role=alert]').count(),searchRequests:requests.filter(r=>r.path.includes('/libraries/synthetic-library/search?')).length};
  await shot('search-context-held');
  const contextResponse=page.waitForResponse(r=>r.url().endsWith('/course-resources/context?spaceId=synthetic-root')&&r.status()===200),searchResponse=page.waitForResponse(r=>r.url().includes('/course-resources/libraries/synthetic-library/search?')&&r.status()===200);
  release();const [actualContext,actualSearch]=await Promise.all([contextResponse,searchResponse]);await page.locator('.course-card').filter({hasText:'数据结构'}).waitFor();await page.waitForFunction(()=>!document.querySelector('.course-library [role=status]'));
  const settled={loading:await page.getByRole('status').filter({hasText:'正在加载课程资源'}).count(),courses:await page.locator('.course-card').count(),resources:await page.locator('.course-search-resources li').count(),error:await page.locator('.course-library [role=alert]').count()};
  const evidence={operation:'held native search context',holdPastDebounceMs:450,held,settled,contextStatus:actualContext.status(),searchStatus:actualSearch.status(),requests};controls.push(evidence);await shot('search-context-resolved');
  assert.equal(held.loading,1,JSON.stringify(evidence));assert.equal(held.courses+held.resources,0);assert.equal(held.searchRequests,0);assert.equal(held.error,0);assert.equal(settled.loading,0);assert.ok(settled.courses>0);assert.equal(settled.error,0);return evidence;
 } finally {release();await page.unroute(pattern);page.off('request',observe);}
});
await test('course search blank supersedes pending real response and stays idle',async()=>{
 const pattern='**/api/course-resources/libraries/synthetic-library/search?*';let release;const gate=new Promise(r=>release=r);let held=0,heldResolve;const heldReady=new Promise(r=>heldResolve=r);const before=http.length;
 await page.route(pattern,async request=>{held++;heldResolve();await gate;await request.continue();});
 try {
  await page.goto(web+'/search?q='+encodeURIComponent('数据结构')+'&mode=courses&courseSpaceId=synthetic-root');
  await heldReady;await page.getByRole('status').filter({hasText:'正在加载课程资源'}).waitFor();assert.ok(held>0);
  await page.locator('.course-library__search input').fill('');await page.locator('.course-library__search input').press('Enter');
  await page.waitForTimeout(400);
  const immediate={loading:await page.getByRole('status').filter({hasText:'正在加载课程资源'}).count(),courses:await page.locator('.course-card').count(),resources:await page.locator('.course-search-resources li').count(),error:await page.locator('.course-library [role=alert]').count()};
  const oldResponse=page.waitForResponse(r=>r.url().includes('/course-resources/libraries/synthetic-library/search?')&&r.status()===200);release();await oldResponse;await page.waitForTimeout(350);
  const settled={loading:await page.getByRole('status').filter({hasText:'正在加载课程资源'}).count(),courses:await page.locator('.course-card').count(),resources:await page.locator('.course-search-resources li').count(),error:await page.locator('.course-library [role=alert]').count()};
  const searchRequests=http.slice(before).filter(r=>r.path.includes('/libraries/synthetic-library/search?'));
  const blankRequests=searchRequests.filter(r=>!new URL(r.path,web).searchParams.get('q'));
  await shot('search-pending-to-blank');
  assert.equal(immediate.loading,0,JSON.stringify({immediate,settled}));assert.equal(settled.loading,0);assert.equal(immediate.courses+immediate.resources,0);assert.equal(settled.courses+settled.resources,0);assert.equal(blankRequests.length,0);
  return{heldRequests:held,immediate,settled,blankRequests:blankRequests.length,searchRequests};
 } finally {release();await page.unroute(pattern);}
});
await test('course search failed query then blank clears stale error without blank API',async()=>{
 const pattern='**/api/course-resources/libraries/synthetic-library/search?*';const before=http.length;
 await page.route(pattern,request=>request.abort('failed'));
 try {await page.goto(web+'/search?q='+encodeURIComponent('数据结构')+'&mode=courses&courseSpaceId=synthetic-root');await page.locator('.course-library [role=alert]').filter({hasText:'搜索不可用'}).waitFor();}
 finally {await page.unroute(pattern);}
 await page.locator('.course-library__search input').fill('');await page.locator('.course-library__search input').press('Enter');await page.waitForTimeout(400);
 const state={loading:await page.getByRole('status').filter({hasText:'正在加载课程资源'}).count(),error:await page.locator('.course-library [role=alert]').count(),courses:await page.locator('.course-card').count(),resources:await page.locator('.course-search-resources li').count()};
 await shot('search-failure-to-blank');assert.equal(state.loading,0);assert.equal(state.error,0,JSON.stringify(state));assert.equal(state.courses+state.resources,0);assert.equal(http.slice(before).filter(r=>r.path.includes('/libraries/synthetic-library/search?')&&!new URL(r.path,web).searchParams.get('q')).length,0);return{state,blankRequests:0,fault:'synthetic aborted real search transport'};
});
await test('course search blank preserves unavailable context explanation',async()=>{
 const before=http.length;await page.goto(web+'/search?q=probe&mode=courses&courseSpaceId=synthetic-ordinary');const alert=page.locator('.course-library [role=alert]');await alert.filter({hasText:'资料库不可用或无权访问'}).waitFor();await page.locator('.course-library__search input').fill('');await page.locator('.course-library__search input').press('Enter');await page.waitForTimeout(400);assert.equal(await alert.innerText(),'资料库不可用或无权访问。');assert.equal(await page.getByRole('status').filter({hasText:'正在加载课程资源'}).count(),0);assert.equal(http.slice(before).filter(r=>r.path.includes('/libraries/synthetic-library/search?')).length,0);await shot('search-unavailable-context');return{explanation:await alert.innerText(),searchRequests:0};
});
await test('empty course keeps native headings and all three empty groups',async()=>{await go('/space/synthetic-g3/page/'+fixture.courses[4].indexPageId);assert.equal(await page.locator('.course-document__empty').count(),3);assert.equal(await page.locator('.course-document__resource').count(),0);assert.deepEqual(await page.locator('.course-document h2').allTextContents(),['任教老师','学习资料']);await shot('empty');});
await test('loading waits for actual HTTP and transport failure remains explicit',async()=>{
 const pattern='**/api/course-resources/courses/'+course.id;let release;const gate=new Promise(r=>release=r);
 await page.route(pattern,async r=>{await gate;await r.continue();});
 try {const navigation=page.goto(web+route);await page.getByRole('status').filter({hasText:'正在加载课程资料'}).waitFor();assert.equal(await page.locator('.course-document').count(),0);await shot('loading');release();await navigation;await page.waitForSelector('.course-document');}
 finally {release();await page.unroute(pattern);}
 await page.route(pattern,r=>r.abort('failed'));try{await page.reload();await page.locator('.doc-article__body [role=alert]').waitFor();assert.equal(await page.locator('.course-document').count(),0);assert.equal(await page.locator('.doc-edit').count(),0);await shot('transport-error');}finally{await page.unroute(pattern);}
 await go();return{fault:'synthetic held request / aborted transport; no response body mock'};
});
await test('authorized multiple teachers render and metadata restore retains introduction',async()=>{
 const current=(await call('/course-resources/courses/'+course.id)).body.course,teachers=(await call('/course-resources/libraries/synthetic-library/teachers')).body;
 const ids=teachers.map(t=>t.id);assert.equal(ids.length,2);const changed=await call('/course-resources/courses/'+course.id,'synthetic-maintainer','PATCH',{expectedVersion:current.version,teacherIds:ids});assert.equal(changed.status,200);
 try {await go();assert.equal(await page.locator('.course-document__teacher-list span').count(),2);await shot('multiple-teachers');}
 finally {const latest=(await call('/course-resources/courses/'+course.id)).body.course;assert.equal((await call('/course-resources/courses/'+course.id,'synthetic-maintainer','PATCH',{expectedVersion:latest.version,teacherIds:current.teacherIds})).status,200);}
 return{teacherCount:2};
});
await test('projection failure commits pending metadata and exports safe native index then recovers',async()=>{
 const resource=fixture.resources[4],acl={allowAllEdit:false,allowedUserIds:[],editorUserIds:[],allowedTeams:[]};
 assert.equal((await call('/pages/'+resource.pageId+'/permissions','synthetic-contributor','PUT',{...acl,visibility:'private'})).status,200);
 try {
  assert.equal(control('create').triggerCount,1);
  try {const current=(await call('/course-resources/courses/'+course.id)).body.course;const updated=await call('/course-resources/courses/'+course.id,'synthetic-maintainer','PATCH',{expectedVersion:current.version,introduction:current.introduction+' 合成同步失败注入'});assert.equal(updated.status,200);assert.equal(updated.body.indexSync,'pending');await go();await page.getByRole('status').filter({hasText:'课程索引正在同步'}).waitFor();await shot('projection-pending');const md=await exportMarkdown('pending-safe-export');assert.ok(md.includes('# 数据结构')&&md.includes('## 任教老师')&&md.includes('## 学习资料'));assert.ok(!md.includes(resource.title)&&!md.includes(resource.id));assert.equal(control('status').sync.status,'pending');}
  finally {assert.equal(control('drop').triggerCount,0);}
  const recovery=await call('/course-resources/courses/'+course.id+'/sync','synthetic-maintainer','POST',{});assert.equal(recovery.status,200);assert.equal(recovery.body.indexSync,'synced');await go();assert.equal(await page.getByRole('status').filter({hasText:'课程索引正在同步'}).count(),0);await shot('projection-recovered');
 } finally {assert.equal(control('drop').triggerCount,0);assert.equal((await call('/pages/'+resource.pageId+'/permissions','synthetic-contributor','PUT',{...acl,visibility:'public'})).status,200);assert.equal((await call('/course-resources/courses/'+course.id+'/sync','synthetic-maintainer','POST',{})).body.indexSync,'synced');}
 return{fault:'synthetic exact-index SQLite UPDATE trigger; finally dropped',remainingTriggers:control('status').triggerCount};
});
await test('actual selected originals ZIP saves complete entries with names CRC and bytes',async()=>{
 await go();await page.locator('.course-document__period').evaluateAll(els=>els.forEach(el=>el.open=true));for(const r of fixture.resources.slice(0,2))await page.getByRole('checkbox',{name:'选择'+r.title,exact:true}).check();const pending=page.waitForEvent('download'),response=page.waitForResponse(r=>r.url().endsWith('/zip')&&r.request().method()==='POST');await page.getByRole('button',{name:'下载所选（2）',exact:true}).click();assert.equal((await response).status(),200);const d=await pending;const filename=path.join(IWIKI_T8_EVIDENCE,'complete-originals.zip');await d.saveAs(filename);const entries=new Zip(filename).getEntries();assert.equal(entries.length,2);const result=entries.map(e=>({name:e.entryName,crc:e.header.crc,bytes:e.getData().length}));for(let i=0;i<2;i++){const entry=entries.find(e=>e.entryName===fixture.resources[i].downloadName);assert.ok(entry);assert.equal(entry.getData().toString(),`SYNTHETIC T8 FILE ${i}\n`);}return{filename:d.suggestedFilename(),entries:result};
});
await test('missing own synthetic original fails whole ZIP and never saves a partial file',async()=>{
 await go();await page.locator('.course-document__period').evaluateAll(els=>els.forEach(el=>el.open=true));for(const r of fixture.resources.slice(0,2))await page.getByRole('checkbox',{name:'选择'+r.title,exact:true}).check();const original=path.join(fixture.scratch,'uploads/synthetic-1.txt'),held=original+'.t8-held',before=downloads.length;fs.renameSync(original,held);
 try {const response=page.waitForResponse(r=>r.url().endsWith('/zip')&&r.request().method()==='POST');await page.getByRole('button',{name:'下载所选（2）',exact:true}).click();assert.equal((await response).status(),404);await page.getByRole('status').filter({hasText:'未保存文件'}).waitFor();await shot('zip-whole-failure');assert.equal(downloads.length,before);}
 finally {fs.renameSync(held,original);assert.equal(fs.readFileSync(original,'utf8'),'SYNTHETIC T8 FILE 1\n');}
 return{fault:'synthetic own original temporarily moved',saveEvents:0,originalRestored:true};
});
} finally {fs.writeFileSync(path.join(IWIKI_T8_EVIDENCE,'results.json'),JSON.stringify({outcomes,http,errors,downloads,controls},null,2));await browser.close();}
console.log(JSON.stringify({pass:outcomes.filter(r=>r.status==='PASS').length,fail:outcomes.filter(r=>r.status==='FAIL').length,errors},null,2));
if(outcomes.some(r=>r.status==='FAIL')||errors.length)process.exitCode=1;
