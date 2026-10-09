import {createHash} from 'node:crypto';
import {readFile,copyFile,mkdir,lstat} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {constants} from 'node:fs';
import {db} from '../db/init.js';
import {CourseHostAdapter} from './course-resources/host-adapter.js';
import {createCourseAttachmentPlatform} from './course-resources/attachment-platform.js';
import {createCourseRegistrationService} from './course-resources/registration.js';
import {createCourseSyncService} from './course-resources/sync.js';
import {renderCourseIndex} from './course-resources/projection.js';
import {recordPageEditors} from './permission.js';
import {ensureInitialRevision} from './collab/revision-writer.js';
import type {Actor,Grade,ResourceKind,Semester} from './course-resources/contracts.js';

export type MaterialManifest = {
  version:1;
  resources:Array<{file:string;sha256:string;extension:string;originalName:string;mime:string;title:string;
    grade:Grade;semester:Semester;course:string;year:number;kind:ResourceKind;note:string;sequence:number|null;sizeBytes:number;sources:string[];teacherName?:string}>;
  questions:Array<{id:string;category:string;sub_category:string;question:string;answer:string;created_at:string}>;
};
const digest=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const MARKDOWN_SPECIALS=/[\\`*_{}[\]()#+.!|<>~]/g;
/** 结尾标点不属于链接本体，交回普通文本一起转义。 */
const TRAILING_PUNCTUATION=/[.,;:!?)\]}>，。；：！？）】》、]+$/;
const escapeSpecials=(value:string)=>value.replace(MARKDOWN_SPECIALS,'\\$&');
/**
 * 转义 Markdown 语法字符，但**链接必须原样保留**：阅读端 markdown-it 的 linkify 遇到
 * `https://www\.bilibili\.com/...` 只会把 `https://www` 认成完整地址（host 校验在 `\` 处截断），
 * 结果整条链接只剩一小截可点、且指向错误地址。所以按 URL 区段切分，只转义链接之外的文本。
 */
export function escapeIntakeMarkdown(value:string):string {
  let out='',cursor=0;
  for(const match of value.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    const start=match.index ?? 0;
    const url=match[0].replace(TRAILING_PUNCTUATION,'');
    out+=escapeSpecials(value.slice(cursor,start))+url;
    cursor=start+url.length;
  }
  return out+escapeSpecials(value.slice(cursor));
}
const markdown=escapeIntakeMarkdown;
/**
 * 反转义：把**早期导入写入的** URL 区段里的 `\.`、`\_` 等还原。
 * 仅供存量数据修复脚本使用（see apps/iwiki-api/scripts/repair-intake-links.ts），导入路径不要调用。
 */
export function unescapeIntakeMarkdown(value:string):string {
  let out='',cursor=0;
  for(const match of value.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    const start=match.index ?? 0;
    const url=match[0].replace(/\\([\\`*_{}[\]()#+.!|<>~])/g,'$1');
    out+=value.slice(cursor,start)+url;
    cursor=start+match[0].length;
  }
  return out+value.slice(cursor);
}

/** Operator-only intake. HTTP uploads never accept manifests or bypass their admission limits. */
export async function importMaterialDataset({manifest,staging,libraryId,actor,datasetId}: {
  manifest:MaterialManifest;staging:string;libraryId:string;actor:Actor;datasetId:string;
}) {
  if(manifest.version!==1 || !Array.isArray(manifest.resources) || !Array.isArray(manifest.questions) || !/^[a-zA-Z0-9-]{1,80}$/.test(datasetId)) throw new Error('Invalid intake manifest');
  const host=new CourseHostAdapter(renderCourseIndex);
  await host.assertLibrary(actor,libraryId,'contribute');
  const library=db.prepare('SELECT root_space_id,grade_space_ids FROM course_libraries WHERE id=?').get(libraryId) as {root_space_id:string;grade_space_ids:string};
  const grades=JSON.parse(library.grade_space_ids) as Record<string,string>;
  // Check the entire batch before writing any row; a transfer failure is never a partial successful intake.
  const inputs=[];
  for(const item of manifest.resources) {
    if(!grades[item.grade] || !item.course.trim() || !/^[a-f0-9]{64}$/.test(item.sha256))throw new Error('Invalid course assignment');
    const absolutePath=resolve(staging,item.file),rel=relative(resolve(staging),absolutePath);
    if(isAbsolute(rel)||rel==='..'||rel.startsWith('../'))throw new Error('Unsafe intake file');
    const info=await lstat(absolutePath);
    if(!info.isFile()||info.isSymbolicLink()||info.size!==item.sizeBytes||info.size>50*1024*1024||info.size===0)throw new Error('Invalid intake original: '+item.title);
    if(digest(await readFile(absolutePath))!==item.sha256)throw new Error('Intake checksum mismatch: '+item.title);
    inputs.push({item,absolutePath});
  }
  for(const question of manifest.questions) {
    if(!question.id || !question.question.trim() || !Number.isFinite(Date.parse(question.created_at)))throw new Error('Invalid archive question');
    if(Object.keys(question).some(key=>!['id','category','sub_category','question','answer','created_at'].includes(key)))throw new Error('Unfiltered question metadata');
  }
  const dataRoot=process.env.IWIKI_DATA_DIR!;
  const privateRoot=process.env.IWIKI_COURSE_UPLOAD_DIR || join(dataRoot,'course-uploads');
  await mkdir(privateRoot,{recursive:true,mode:0o700});
  const {platform}=await createCourseAttachmentPlatform({db,host,privateRoot,publicUploadRoot:process.env.IWIKI_UPLOAD_DIR || join(dataRoot,'../upload')});
  const sync=createCourseSyncService({db,host});
  // Render each index once after the complete batch, preserving normal registration ACL/history/idempotency.
  const registration=createCourseRegistrationService({db,host,platform,sync:{syncCourseIndex:async()=> 'pending'},rateLimitPerMinute:Infinity});
  const courses=new Map<string,string>();let resources=0,replayed=0;
  for(const {item,absolutePath} of inputs) {
    let courseId=courses.get(item.course);
    if(!courseId) {
      const course=await registration.createRegisteredCourse(actor,libraryId,{name:item.course,grade:item.grade,
        introduction:`按${item.grade}${item.semester==='秋'?'上学期':item.semester==='春'?'下学期':''}整理的课程资料，包含课件、练习和学习材料。`});
      if(course.grade!==item.grade)throw new Error('Existing course grade conflicts: '+item.course);
      courseId=course.id;courses.set(item.course,courseId);
    }
    if(!/^\.[a-z0-9]{1,16}$/.test(item.extension))throw new Error('Invalid file extension');
    const teacherName=item.teacherName || '教师未标注';
    const teacherId='intake-teacher-'+digest(libraryId+':'+teacherName).slice(0,16);
    if(item.kind==='课件')await host.runRegistrationTransaction(actor,writer=>{
      writer.assertLibrary(libraryId,'contribute');
      db.prepare('INSERT OR IGNORE INTO course_teachers(id,library_id,name,page_id) VALUES (?,?,?,NULL)').run(teacherId,libraryId,teacherName);
    });
    const filename='cr-'+digest(courseId+':'+item.sha256+':'+item.extension).slice(0,32)+item.extension;
    const target=join(privateRoot,filename);
    try { await copyFile(absolutePath,target,constants.COPYFILE_EXCL); }
    catch(error) { if((error as {code?:string}).code!=='EEXIST')throw error; }
    await host.runRegistrationTransaction(actor,writer=>{
      writer.assertLibrary(libraryId,'contribute');
      db.prepare('INSERT OR IGNORE INTO course_uploads(filename,course_id,uploader_id,original_name,mime,size_bytes,sha256,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(filename,courseId,actor.userId,item.originalName,item.mime,item.sizeBytes,item.sha256,new Date().toISOString());
    });
    const result=await registration.registerResource(actor,{courseId,teacherId:item.kind==='课件'?teacherId:null,
      year:item.year,semester:item.semester,kind:item.kind,title:item.title,sequence:item.sequence,note:item.note,
      upload:{filename,originalName:item.originalName,mime:item.mime},idempotencyKey:'intake-'+datasetId+'-'+digest(courseId+':'+item.sha256),
      overrideDuplicate:true,duplicateNote:'资料清单已按文件内容去重，保留内容不同的同名版本。'});
    resources++;if(result.replayed)replayed++;
    if(resources%25===0)console.log(`INTAKE_RESOURCES ${resources}/${inputs.length}`);
  }
  for(const id of courses.values()) if(await sync.syncCourseIndex(id,actor)!=='synced')throw new Error('Course index pending: '+id);
  const prefix=digest(datasetId).slice(0,16),spaceId='space-intake-growth-'+prefix;
  const root=db.prepare('SELECT team_id FROM spaces WHERE id=?').get(library.root_space_id) as {team_id:string};
  const groups=[{key:'study',title:'学习经验：学业发展问答',questions:manifest.questions.filter(q=>q.category==='学业发展')},
    {key:'campus',title:'校园成长：生活、办事与规划问答',questions:manifest.questions.filter(q=>q.category!=='学业发展')}];
  const now=new Date().toISOString();
  db.transaction(()=>{
    db.prepare(`INSERT OR IGNORE INTO spaces(id,team_id,name,description,visibility,updated_at,owner_id,is_personal,parent_id,is_root,member_access)
      VALUES (?,?, '学生成长经验库','按主题整理校园问答与成长经验','public',?,?,0,NULL,1,'editor')`).run(spaceId,root.team_id,now,actor.userId);
    const existing=db.prepare('SELECT owner_id FROM spaces WHERE id=?').get(spaceId) as {owner_id:string};
    if(existing.owner_id!==actor.userId)throw new Error('Archive owner conflicts');
    for(const group of groups) {
      if(!group.questions.length)continue;
      const pageId='page-intake-'+prefix+'-'+group.key;
      const categories=[...new Set(group.questions.map(q=>q.category))];
      const body=['# '+group.title,'','整理自校园公开问答，按主题阅读问题与回答。','','[进入 QA 广场继续讨论](/qa)',''];
      for(const category of categories) {
        body.push('## '+markdown(category),'');
        for(const question of group.questions.filter(q=>q.category===category))body.push('### '+markdown(question.question),'',question.sub_category ? '分类：'+markdown(question.sub_category) : '', '',markdown(question.answer || '等待回答'),'');
      }
      const inserted=db.prepare(`INSERT OR IGNORE INTO pages(id,space_id,parent_id,title,content,visibility,editor_id,updated_at,editor_mode,published,collab_mode,page_type,page_config,allow_all_edit,permission_mode)
        VALUES (?,?,NULL,?,?,'public',?,?,'markdown',1,'normal','md',?,0,'custom')`).run(pageId,spaceId,group.title,body.join('\n'),actor.userId,now,JSON.stringify({experienceGuideKey:group.key,materialDataset:datasetId}));
      if(inserted.changes){recordPageEditors(pageId,actor.userId,actor.userId);ensureInitialRevision(pageId,actor.userId);}
      for(const question of group.questions) {
        const id='qimp-'+prefix+'-'+question.id,createdAt=new Date(question.created_at).toISOString();
        db.prepare(`INSERT OR IGNORE INTO page_comments(id,page_id,user_id,parent_id,content,created_at,updated_at,comment_type) VALUES (?,?,?,NULL,?,?,?,'question')`)
          .run(id,pageId,actor.userId,question.question,createdAt,createdAt);
        if(question.answer)db.prepare(`INSERT OR IGNORE INTO page_comments(id,page_id,user_id,parent_id,content,created_at,updated_at,comment_type) VALUES (?,?,?,?,?,?,?,'comment')`)
          .run(id+'-answer',pageId,actor.userId,id,question.answer,createdAt,createdAt);
      }
    }
  }).immediate();
  return {courses:courses.size,resources,replayed,questions:manifest.questions.length,growthSpaceId:spaceId};
}
