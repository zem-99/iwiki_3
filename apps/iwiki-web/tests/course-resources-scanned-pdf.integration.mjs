// Real browser regression for scanned originals. Start scripts/course-resources-demo.mjs --web first.
// The source PDF stays outside Git. Only an isolated loopback fixture may receive the upload.
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
const {IWIKI_COURSE_QA_FIXTURE,IWIKI_COURSE_PDF_SOURCE,IWIKI_BROWSER_DRIVER,IWIKI_COURSE_QA_EVIDENCE,IWIKI_COURSE_PDF_PAGES}=process.env;
assert.ok(IWIKI_COURSE_QA_FIXTURE&&IWIKI_COURSE_PDF_SOURCE&&IWIKI_BROWSER_DRIVER&&IWIKI_COURSE_QA_EVIDENCE,'fixture, source, browser driver and evidence directory are required');
const fixture=JSON.parse(readFileSync(IWIKI_COURSE_QA_FIXTURE,'utf8'));
assert.equal(fixture.synthetic,true);
for(const address of [fixture.apiBase,fixture.webBase]){const u=new URL(address);assert.equal(u.protocol,'http:');assert.equal(u.hostname,'127.0.0.1');}
const evidence=resolve(IWIKI_COURSE_QA_EVIDENCE);mkdirSync(evidence,{recursive:true});
const headers={Authorization:'Bearer '+fixture.accounts.contributor,'Content-Type':'application/json'};
const bytes=readFileSync(IWIKI_COURSE_PDF_SOURCE);assert.ok(bytes.length>0&&bytes.length<=50*1024*1024);
const upload=await fetch(fixture.apiBase+`/course-resources/courses/${fixture.course.id}/uploads`,{method:'POST',headers:{Authorization:headers.Authorization,'Content-Type':'application/pdf','X-Filename':encodeURIComponent('扫描PDF回归.pdf')},body:bytes});
assert.equal(upload.status,201,await upload.clone().text());const receipt=await upload.json();
const response=await fetch(fixture.apiBase+'/course-resources/resources',{method:'POST',headers,body:JSON.stringify({courseId:fixture.course.id,teacherId:null,year:2026,semester:'秋',kind:'其他',title:'扫描PDF浏览器回归',sequence:null,note:'隔离原件渲染核验',upload:{filename:receipt.filename,originalName:receipt.name,mime:receipt.type},idempotencyKey:`qa-scanned-${Date.now()}`,overrideDuplicate:true,duplicateNote:'隔离核验原件解码'})});
assert.equal(response.status,201,await response.clone().text());const {resource}=await response.json();
const {chromium}=await import(IWIKI_BROWSER_DRIVER);const browser=await chromium.launch({headless:true});
const context=await browser.newContext({viewport:{width:1440,height:950}});
await context.addInitScript(token=>localStorage.setItem('iwiki-token',token),fixture.accounts.reader);
const page=await context.newPage(),errors=[],decoderWarnings=[];
page.on('pageerror',error=>errors.push(error.message));
page.on('console',message=>{if(/Unable to decode image|Ensure that the .*Url|JBig2 failed/.test(message.text()))decoderWarnings.push(message.text());});
// No external SSO provider exists in this local fixture. Keep its already pinned local session.
// All course, file, worker, font and image-decoder requests remain real.
await page.route('**/api/auth/sso/try',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":"isolated SSO provider unavailable"}'}));
try{
 await page.goto(fixture.webBase+`/space/course-demo-g1/page/${resource.pageId}`);await page.waitForLoadState('networkidle');
 const preview=page.locator('.course-original-preview');await preview.waitFor();await preview.scrollIntoViewIfNeeded();
 await page.locator('.sl-pdf__flow-page').first().waitFor({timeout:45000});
 await page.waitForFunction(()=>{const c=document.querySelector('.sl-pdf__flow-page canvas');return c&&c.width>0&&getComputedStyle(c).display!=='none';},undefined,{timeout:45000});
 const pageCount=await page.locator('.sl-pdf__flow-page').count();
 if(IWIKI_COURSE_PDF_PAGES)assert.equal(pageCount,Number(IWIKI_COURSE_PDF_PAGES));
 const pixels=await page.locator('.sl-pdf__flow-page canvas').first().evaluate(canvas=>{
  const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
  let ink=0;for(let i=0;i<data.length;i+=4)if(data[i+3]&&Math.min(data[i],data[i+1],data[i+2])<180)ink++;
  return {ink,width:canvas.width,height:canvas.height};
 });
 assert.ok(pixels.ink>100,'scanned first page must contain visible content, not a white canvas');
 assert.deepEqual(errors,[]);assert.deepEqual(decoderWarnings,[]);
 await page.screenshot({path:join(evidence,'scanned-pdf.png')});
 const result={pageCount,pixels,errors,decoderWarnings,resourceId:resource.id,localSsoUnavailable:true};
 writeFileSync(join(evidence,'scanned-pdf.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await browser.close();}
