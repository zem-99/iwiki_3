import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import type {MaterialManifest} from './material-intake.js';
process.env.IWIKI_DATA_DIR=mkdtempSync(join(tmpdir(),'iwiki-intake-db-'));
process.env.IWIKI_UPLOAD_DIR=mkdtempSync(join(tmpdir(),'iwiki-intake-public-'));
const {db,initSchema}=await import('../db/init.js');initSchema();
const {importMaterialDataset}=await import('./material-intake.js');
const {escapeIntakeMarkdown,unescapeIntakeMarkdown}=await import('./material-intake.js');
db.prepare("INSERT INTO users(id,name) VALUES ('intake-owner','Account')").run();
db.prepare("INSERT INTO teams(id,name) VALUES ('intake-team','Team')").run();
for(const [id,parent] of [['intake-root',null],['intake-grade','intake-root']]) db.prepare("INSERT INTO spaces(id,team_id,name,visibility,updated_at,owner_id,parent_id) VALUES (?,'intake-team',?,'public','2026-10-08','intake-owner',?)").run(id,id,parent);
db.prepare(`INSERT INTO course_libraries(id,root_space_id,grade_space_ids,enabled,attachment_mode,maintainer_ids) VALUES ('intake-lib','intake-root','{"大一":"intake-grade"}',1,'verified','["intake-owner"]')`).run();
test('intake creates native course originals and answered questions; reruns never duplicate or overwrite edits',async()=>{
 const staging=mkdtempSync(join(tmpdir(),'iwiki-intake-files-'));mkdirSync(join(staging,'files'));
 const data=Buffer.from('课堂转写原文');const hash=createHash('sha256').update(data).digest('hex');writeFileSync(join(staging,'files',hash+'.txt'),data);
 const manifest:MaterialManifest={version:1,resources:[{file:'files/'+hash+'.txt',sha256:hash,extension:'.txt',originalName:'课堂转写.txt',mime:'text/plain',title:'课堂转写',grade:'大一',semester:'春',course:'概率统计',year:2026,kind:'其他',note:'来自用户提供的资料',sequence:null,sizeBytes:data.length,sources:['课堂转写.txt']}],questions:[{id:'source-q',category:'学业发展',sub_category:'选课',question:'如何选课？',answer:'查看培养方案。',created_at:'2026-04-21T03:00:00Z'}]};
 const options={manifest,staging,libraryId:'intake-lib',actor:{userId:'intake-owner'},datasetId:'test-intake'};
 await importMaterialDataset(options);
 const resource=db.prepare('SELECT * FROM course_resources').get() as any;
 assert.ok(resource);assert.equal(resource.title,'课堂转写');assert.equal(resource.contributor_id,'intake-owner');
 const question=db.prepare("SELECT * FROM page_comments WHERE comment_type='question'").get() as any;
 assert.ok(question);assert.equal(question.content,'如何选课？');
 assert.equal((db.prepare('SELECT content FROM page_comments WHERE parent_id=?').get(question.id) as any).content,'查看培养方案。');
 db.prepare("UPDATE pages SET content='人工编辑后的正文' WHERE id=?").run(question.page_id);
 await importMaterialDataset(options);
 assert.equal((db.prepare('SELECT COUNT(*) AS n FROM course_resources').get() as any).n,1);
 assert.equal((db.prepare('SELECT COUNT(*) AS n FROM page_comments').get() as any).n,2);
 assert.equal((db.prepare('SELECT content FROM pages WHERE id=?').get(question.page_id) as any).content,'人工编辑后的正文');
 const {createCourseAttachmentPlatform}=await import('./course-resources/attachment-platform.js');
 const {CourseHostAdapter}=await import('./course-resources/host-adapter.js');
 const {renderCourseIndex}=await import('./course-resources/projection.js');
 const {platform}=await createCourseAttachmentPlatform({db,host:new CourseHostAdapter(renderCourseIndex),publicUploadRoot:process.env.IWIKI_UPLOAD_DIR!});
 const resolved=await platform.resolveAuthorized(options.actor,resource.id);
 assert.equal(resolved.sizeBytes,data.length);
});
test('intake escaping keeps URLs byte-for-byte so the reader can linkify the whole address',()=>{
  const url='https://www.bilibili.com/video/BV1aW411Q7x1?share_source=copy_web&vd_source=6be993da69e1066ed709831e28f446';
  const answer='【线性代数】数学视频【宋浩老师】 '+url;
  const escaped=escapeIntakeMarkdown(answer);
  // URL 原样保留：早期实现会写成 https://www\.bilibili\.com/...，linkify 只认出 https://www
  assert.ok(escaped.endsWith(url));
  assert.ok(!escaped.includes('\\.'));
  assert.ok(!escaped.includes('\\_'));
  assert.equal(escaped.replace(url,'').trimEnd(),'【线性代数】数学视频【宋浩老师】');
  // 链接之外的文本仍照旧转义，防止 markdown 语法注入
  assert.equal(escapeIntakeMarkdown('*强调* 与 # 标题'),'\\*强调\\* 与 \\# 标题');
  // 结尾标点不属于链接本体
  assert.equal(escapeIntakeMarkdown('见 https://example.com/a。'),'见 https://example.com/a。');
  // 存量数据可被还原（修复脚本使用同一函数）
  assert.equal(unescapeIntakeMarkdown('见 https://www\\.bilibili\\.com/x?share\\_source=copy\\_web'),'见 https://www.bilibili.com/x?share_source=copy_web');
  assert.equal(unescapeIntakeMarkdown(escapeIntakeMarkdown(answer)),answer);
});
