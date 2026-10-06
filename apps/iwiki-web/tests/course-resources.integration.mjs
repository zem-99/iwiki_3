// Explicit synthetic native fixture required. No production URLs or response mocks.
// Product listeners use Node 18; this Playwright driver uses the bundled browser runtime.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const { IWIKI_BROWSER_DRIVER, IWIKI_T8_FIXTURE, IWIKI_T8_EVIDENCE } = process.env;
assert.ok(IWIKI_BROWSER_DRIVER && IWIKI_T8_FIXTURE && IWIKI_T8_EVIDENCE);
const fixture = JSON.parse(fs.readFileSync(IWIKI_T8_FIXTURE,'utf8'));
assert.ok(fixture.actors.every(id=>id.startsWith('synthetic-')));
const apiBase=`http://127.0.0.1:${fixture.ports.api}/api`, webBase=`http://127.0.0.1:${fixture.ports.web}`;
assert.equal((await (await fetch(apiBase+'/health')).json()).synthetic,true);
const {chromium} = await import(IWIKI_BROWSER_DRIVER);
fs.mkdirSync(IWIKI_T8_EVIDENCE,{recursive:true});
const outcomes=[], http=[], errors=[], downloads=[];
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext({viewport:{width:1440,height:941},acceptDownloads:true});
await context.addInitScript(()=>localStorage.setItem('iwiki-token','synthetic-contributor'));
const page=await context.newPage(); page.on('pageerror',error=>errors.push(error.message));
page.on('response',r=>{if(r.url().includes('/api/'))http.push({method:r.request().method(),url:r.url().replace(webBase,''),status:r.status()});});
page.on('download',d=>downloads.push(d.suggestedFilename()));
const wait=selector=>page.waitForSelector(selector,{timeout:15000});
const goto=async(route,selector)=>{await page.goto(webBase+route);if(selector)await wait(selector);};
const shot=async name=>{await page.evaluate(()=>document.fonts.ready);await page.waitForFunction(()=>[...document.querySelectorAll('main .iwiki-animate-in')].every(el=>parseFloat(getComputedStyle(el).opacity)>.99));return page.screenshot({path:path.join(IWIKI_T8_EVIDENCE,name+'.png'),fullPage:false});};
const call=async(route,actor='synthetic-contributor',method='GET',data)=>{const r=await fetch(apiBase+route,{method,headers:{Authorization:'Bearer '+actor,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});const body=await r.json();http.push({method,url:route,status:r.status});return{status:r.status,body};};
const test=async(name,run)=>{try{const detail=await run();outcomes.push({name,status:'PASS',detail});console.log('PASS',name);}catch(error){outcomes.push({name,status:'FAIL',error:error.message});console.log('FAIL',name,error.message);await shot('failure-'+outcomes.length);}};
const course=fixture.courses[0], largeCourse=fixture.courses[1], courseRoute='/space/synthetic-g1/page/'+course.indexPageId;
try {
await test('three native entrances and responsive host geometry',async()=>{
 const result=[];for(const width of [1672,1440,768,390]){await page.setViewportSize({width,height:941});await goto('/space/synthetic-root','.course-library__grade-name');assert.deepEqual(await page.locator('.course-library__grade-name').allTextContents(),['大一','大二','大三']);assert.equal(await page.locator('main h1').count(),1);const geometry=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth}));assert.ok(geometry.scrollWidth<=width+1,JSON.stringify(geometry));result.push(geometry);await shot('root-'+width);}return result;
});
await test('native grade cards name only and keyboard course link',async()=>{
 await page.setViewportSize({width:1440,height:941});await goto('/space/synthetic-g1','.course-card');assert.deepEqual(await page.locator('.course-card').allTextContents(),['数据结构']);await page.locator('.course-card').focus();await page.keyboard.press('Enter');await wait('.course-document');assert.ok(page.url().endsWith(course.indexPageId));await shot('grade-1440');
});
await test('same-title ordinary document and original space list remain native',async()=>{
 await goto('/space/synthetic-ordinary','.doc-list');assert.equal(await page.locator('.course-library').count(),0);await goto('/space/synthetic-ordinary/page/synthetic-same-title','.doc-article');assert.equal(await page.locator('.course-document').count(),0);assert.ok((await page.locator('main').innerText()).includes('合成原生正文'));
});
await test('single course H1 two H2 three groups and keyboard expansion',async()=>{
 await goto(courseRoute,'.course-document');assert.deepEqual(await page.locator('main h1').allTextContents(),['数据结构']);assert.deepEqual(await page.locator('.course-document h2').allTextContents(),['任教老师','学习资料']);assert.deepEqual((await page.locator('.course-document__group h3').allTextContents()).map(x=>x.trim()),['课件','真题','其他']);const intro=page.locator('.course-document__introduction');assert.equal(await intro.evaluate(el=>getComputedStyle(el).webkitLineClamp),'3');await page.getByRole('button',{name:'展开介绍',exact:true}).focus();await page.keyboard.press('Enter');assert.equal(await page.getByRole('button',{name:'收起介绍',exact:true}).getAttribute('aria-expanded'),'true');assert.ok(await intro.evaluate(el=>el.clientHeight>100));await page.getByRole('button',{name:'收起介绍',exact:true}).click();for(const width of [1672,1440,768,390]){await page.setViewportSize({width,height:941});await shot('course-'+width);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}
});
await test('filter reconciliation twenty unique limit and zero selection disabled',async()=>{
 await page.setViewportSize({width:1440,height:941});await goto(courseRoute,'.course-document');assert.ok(await page.getByRole('button',{name:'下载所选（0）',exact:true}).isDisabled());await page.locator('.course-document__period').evaluateAll(els=>els.forEach(el=>el.open=true));const boxes=page.locator('.course-document input[type=checkbox]');assert.equal(await boxes.count(),23);for(let i=0;i<20;i++)await boxes.nth(i).check();await boxes.nth(20).click();assert.equal(await boxes.nth(20).isChecked(),false);assert.equal(await page.locator('.course-document input[type=checkbox]:checked').count(),20);assert.ok((await page.locator('.course-document').innerText()).includes('20'));await page.locator('.course-document__filters select').nth(1).selectOption('2025');assert.equal(await page.locator('.course-document input[type=checkbox]:checked').count(),0);assert.ok(await page.getByRole('button',{name:'下载所选（0）',exact:true}).isDisabled());await shot('selection-filter');
});
await test('100MiB UX stops HTTP before transfer',async()=>{
 await goto('/space/synthetic-g2/page/'+largeCourse.indexPageId,'.course-document');for(const box of await page.locator('.course-document input[type=checkbox]').all())await box.check();const before=http.filter(r=>r.url.includes('/zip')).length;await page.getByRole('button',{name:'下载所选（3）',exact:true}).click();await page.getByRole('status').filter({hasText:'超过 100 MiB'}).waitFor();assert.equal(http.filter(r=>r.url.includes('/zip')).length,before);await shot('over-100MiB');
});
await test('native Markdown export retains H1 H2 and registered links',async()=>{
 await goto(courseRoute,'.course-document');await page.locator('.page-export__trigger').click();const pending=page.waitForEvent('download');await page.getByRole('menuitem',{name:'导出 Markdown',exact:true}).click();const download=await pending;await download.saveAs(path.join(IWIKI_T8_EVIDENCE,'course-export.md'));const text=fs.readFileSync(await download.path(),'utf8');assert.ok(text.includes('# 数据结构'));assert.ok(text.includes('## 任教老师'));assert.ok(text.includes('## 学习资料'));assert.ok(text.includes('/course-resources/resources/'));return{filename:download.suggestedFilename(),bytes:Buffer.byteLength(text)};
});
await test('unknown-format Chinese original native file link saves intact',async()=>{
 const resource=fixture.resources[1];await goto('/space/synthetic-g1/page/'+resource.pageId,'.doc-article');assert.equal(await page.locator('.course-document').count(),0);assert.ok((await page.locator('main').innerText()).includes('未提供兼容预览'));const pending=page.waitForEvent('download');await page.locator('.doc-article__body a[href*="/course-resources/resources/"][href$="/file"]').click();const download=await pending;const bytes=fs.readFileSync(await download.path());assert.equal(bytes.toString(),'SYNTHETIC T8 FILE 1\n');assert.equal(download.suggestedFilename(),resource.downloadName);assert.ok(page.url().endsWith(resource.pageId));return{filename:download.suggestedFilename(),bytes:bytes.length};
});
await test('explicit course search groups historical grades and global default',async()=>{
 await goto('/search?q=大四&mode=courses&courseSpaceId=synthetic-root','.course-card');assert.ok((await page.locator('.course-card').innerText()).includes('大四历史课程'));await page.locator('.course-card').click();await wait('.course-document');assert.ok(page.url().includes('/space/synthetic-g4/'));await goto('/search?q=合成资料01&mode=courses&courseSpaceId=synthetic-root','.course-search-resources li');assert.ok((await page.locator('.course-search-resources').innerText()).includes('所属课程：数据结构'));await page.getByRole('button',{name:'所属课程：数据结构',exact:true}).click();await wait('.course-document');await goto('/search?q=数据结构','.search-page__count');assert.equal(await page.locator('.course-library').count(),0);assert.ok((await page.locator('.docs-grid').innerText()).includes('数据结构'));
});
await test('native contribution dialog focus boundaries and reopen preserves input',async()=>{
 await goto(courseRoute,'.course-document');await page.getByRole('button',{name:'贡献资料',exact:true}).click();await wait('dialog.contribution[open]');const dialog=page.locator('dialog.contribution');await page.locator('#contribution-title').fill('合成保留输入');const controls=dialog.locator('button:enabled,input:enabled,select:enabled,textarea:enabled,a[href]');const visible=await controls.evaluateAll(els=>els.filter(el=>el.getClientRects().length>0).length);const first=controls.first(),last=controls.last();await last.focus();await page.keyboard.press('Tab');assert.ok(await first.evaluate(el=>document.activeElement===el));await first.focus();await page.keyboard.press('Shift+Tab');assert.ok(await last.evaluate(el=>document.activeElement===el));await page.keyboard.press('Escape');await page.getByRole('button',{name:'贡献资料',exact:true}).click();await wait('dialog.contribution[open]');assert.equal(await page.locator('#contribution-title').inputValue(),'合成保留输入');for(const width of [1672,1440,768,390]){await page.setViewportSize({width,height:941});await shot('contribution-'+width);}await page.keyboard.press('Escape');return{focusable:visible};
});
} finally {fs.writeFileSync(path.join(IWIKI_T8_EVIDENCE,'results.json'),JSON.stringify({outcomes,http,errors,downloads},null,2));await browser.close();}
console.log(JSON.stringify({pass:outcomes.filter(x=>x.status==='PASS').length,fail:outcomes.filter(x=>x.status==='FAIL').length,errors},null,2));
if(outcomes.some(x=>x.status==='FAIL')||errors.length)process.exitCode=1;
