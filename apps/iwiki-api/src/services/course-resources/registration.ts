import { CourseAccess } from './access.js';
import { isPlatformAdmin } from '../platform-admin.js';
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { nanoid } from 'nanoid';
import { GRADES } from './contracts.js';
import type { Actor, AttachmentPlatform, Course, CourseHost, CourseRow, Grade, RegisterInput, RegisterResult, RegistrationWriter, Resource, ResourceInput, ResourceRow, UploadRef } from './contracts.js';
import { createCourseRecord, getCourse, listResourceRows, updateCourse } from './repository.js';
import { buildDownloadName, makeDuplicateKey, normalizeCourseName, validateResource } from './rules.js';
import { renderCourseIndex, renderRegisteredResourceDocument } from './projection.js';
import type { CourseSyncService } from './sync.js';

type CourseInput = {grade: Grade; name: string; introduction?: string; coverUrl?: string|null};
type LibraryRow = {grade_space_ids:string; attachment_mode:string};
type IdempotencyRow = {request_digest:string;resource_id:string};
function fail(code: string, message: string, detail: Record<string,unknown> = {}): never { throw Object.assign(new Error(message), {code, ...detail}); }
function nonempty(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) fail('VALIDATION', `${field}不能为空`, {fieldErrors:{[field]:`${field}不能为空`}});
  return value.trim();
}
function resourceDto({filename:_, duplicateKey:__, ...value}: ResourceRow): Resource { return value; }
function courseDto({normalizedName:_, ...value}: CourseRow): Course { return value; }
function uploadInput(value: UploadRef): UploadRef {
  if (!value || typeof value !== 'object') fail('VALIDATION', '附件字段无效');
  const filename = nonempty(value.filename, 'filename');
  const originalName = nonempty(value.originalName, 'originalName');
  if ([filename,originalName].some(name => /[\\/\u0000-\u001f\u007f]/.test(name) || name === '.' || name === '..')) fail('VALIDATION', '附件必须是单个文件名');
  return {filename, originalName, mime:nonempty(value.mime, 'mime')};
}
export function createCourseRegistrationService({db, host, platform, sync, clock = () => new Date(), rateLimitPerMinute = 5}: {
  db: Database.Database; host: CourseHost; platform: AttachmentPlatform;
  sync: Pick<CourseSyncService,'syncCourseIndex'>; clock?: () => Date;
  /** Server composition only. Offline operator intake uses Infinity; HTTP keeps the default. */
  rateLimitPerMinute?: number;
}) {
  const access=new CourseAccess(db,isPlatformAdmin,clock);
  if (!(rateLimitPerMinute > 0) || (Number.isFinite(rateLimitPerMinute) && !Number.isSafeInteger(rateLimitPerMinute))) throw new Error('Invalid registration rate limit');
  function library(id: string): LibraryRow {
    const value = db.prepare('SELECT grade_space_ids,attachment_mode FROM course_libraries WHERE id=? AND enabled=1').get(id) as LibraryRow|undefined;
    if (!value) fail('NOT_FOUND', '资料库不可用');
    return value;
  }
  function currentCourse(id: string): CourseRow { const value = getCourse(db,id); if (!value) fail('NOT_FOUND','课程不存在'); return value; }
  function teacher(course: Course, teacherId: string|null): {name:string}|null {
    if (!teacherId) return null;
    const value = db.prepare('SELECT name FROM course_teachers WHERE id=? AND library_id=?').get(teacherId,course.libraryId) as {name:string}|undefined;
    if (!value) fail('VALIDATION','教师必须属于同一资料库',{fieldErrors:{teacherId:'教师必须属于同一资料库'}});
    return value;
  }
  async function authorize(actor: Actor, courseId: string): Promise<CourseRow> {
    const course = currentCourse(courseId);
    access.assertCourse(actor.userId,courseId);
    await host.assertLibrary(actor,course.libraryId,'contribute');
    await host.assertPage(actor,course.indexPageId,'view');
    return course;
  }
  function authorizeSync(writer: RegistrationWriter, courseId: string, actor:Actor): CourseRow {
    const course = currentCourse(courseId);
    access.assertCourse(actor.userId,courseId);
    writer.assertLibrary(course.libraryId,'contribute'); writer.assertPage(course.indexPageId,'view');
    return course;
  }
  function keyRow(actor: Actor, key: string): IdempotencyRow|undefined {
    return db.prepare('SELECT request_digest,resource_id FROM course_idempotency WHERE actor_id=? AND key=?').get(actor.userId,key) as IdempotencyRow|undefined;
  }
  function replay(writer: RegistrationWriter, actor: Actor, key: string, digest: string, courseId: string): Resource|null {
    const stored = keyRow(actor,key);
    if (!stored) return null;
    if (stored.request_digest !== digest) fail('CONFLICT','幂等键已用于不同请求');
    const value = listResourceRows(db,courseId).find(resource => resource.id === stored.resource_id && resource.status === 'active');
    if (!value) fail('NOT_FOUND','资料不存在');
    writer.assertPage(value.pageId,'view');
    return resourceDto(value);
  }
  function indexState(courseId: string): 'synced'|'pending' {
    const state = db.prepare('SELECT desired_version,applied_version,status FROM course_index_sync WHERE course_id=?').get(courseId) as {desired_version:number;applied_version:number;status:string}|undefined;
    return state?.status === 'synced' && state.applied_version === state.desired_version ? 'synced' : 'pending';
  }
  async function createRegisteredCourse(actor: Actor, libraryId: string, input: CourseInput): Promise<Course> {
    access.assertTeacher(actor.userId,libraryId);
    await host.assertLibrary(actor,libraryId,'contribute');
    if (!input || !GRADES.includes(input.grade) || typeof input.name !== 'string' || (input.introduction !== undefined && typeof input.introduction !== 'string')
      || (input.coverUrl !== undefined && input.coverUrl !== null && typeof input.coverUrl !== 'string')) fail('VALIDATION','课程字段无效');
    const normalizedName = normalizeCourseName(input.name);
    const clean = {grade:input.grade,name:input.name.trim(),introduction:input.introduction ?? '',coverUrl:input.coverUrl ?? null};
    return host.runRegistrationTransaction(actor, writer => {
      access.assertTeacher(actor.userId,libraryId);
      writer.assertLibrary(libraryId,'contribute');
      const existing = db.prepare('SELECT id FROM course_courses WHERE library_id=? AND normalized_name=?').get(libraryId,normalizedName) as {id:string}|undefined;
      if (existing) { const course=currentCourse(existing.id);writer.assertPage(course.indexPageId,'view');return courseDto(course); }
      const spaceId = (JSON.parse(library(libraryId).grade_space_ids) as Partial<Record<Grade,string>>)[clean.grade];
      if (!spaceId) fail('VALIDATION','年级没有可用资料空间',{fieldErrors:{grade:'年级没有可用资料空间'}});
      const value: CourseRow = {id:nanoid(),libraryId,indexPageId:'',...clean,normalizedName,teacherIds:[],version:1};
      value.indexPageId = writer.createDocument({spaceId,title:value.name,markdown:renderCourseIndex(value,[],[]),purpose:'course-index'}).pageId;
      return createCourseRecord(db,actor,value);
    });
  }
  async function precheckResource(actor: Actor, input: ResourceInput): Promise<{duplicates:Resource[]}> {
    const clean = validateResource(input);
    const course = await authorize(actor,clean.courseId); teacher(course,clean.teacherId);
    const duplicates: Resource[] = [];
    for (const candidate of listResourceRows(db,clean.courseId).filter(value => value.status === 'active' && value.duplicateKey === makeDuplicateKey(clean))) {
      try { await host.assertPage(actor,candidate.pageId,'view'); duplicates.push(resourceDto(candidate)); }
      catch (error) { if (!['NOT_FOUND','FORBIDDEN'].includes((error as {code:string}).code)) throw error; }
    }
    return {duplicates};
  }
  async function registerResource(actor: Actor, input: RegisterInput): Promise<RegisterResult> {
    const clean = validateResource(input);
    const upload = uploadInput(input.upload);
    const key = nonempty(input.idempotencyKey,'idempotencyKey');
    if (typeof input.overrideDuplicate !== 'boolean' || typeof input.duplicateNote !== 'string') fail('VALIDATION','重复确认字段无效');
    const overrideDuplicate = input.overrideDuplicate; const duplicateNote = input.duplicateNote.trim();
    const digest = createHash('sha256').update(JSON.stringify({resource:clean,upload,overrideDuplicate,duplicateNote})).digest('hex');
    const course = await authorize(actor,clean.courseId); teacher(course,clean.teacherId);
    // Successful retry never needs the original attachment or a second platform validation.
    if (keyRow(actor,key)) {
      const resource = await host.runRegistrationTransaction(actor,writer => {authorizeSync(writer,clean.courseId,actor);return replay(writer,actor,key,digest,clean.courseId)!;});
      return {resource,indexSync:indexState(clean.courseId),replayed:true};
    }
    if (library(course.libraryId).attachment_mode !== 'verified') fail('PLATFORM_DEPENDENCY','附件权限平台尚未验证');
    const proof = await platform.validateContribution(actor,upload,{courseId:clean.courseId});
    if (!proof || proof.filename !== upload.filename || proof.verifiedUploaderId !== actor.userId
      || !Number.isSafeInteger(proof.sizeBytes) || proof.sizeBytes < 0) fail('PLATFORM_DEPENDENCY','附件绑定或真实上传账号无法验证');
    if (proof.sizeBytes > 50 * 1024 * 1024) fail('LIMIT_EXCEEDED','单文件不能超过50MiB');
    const similarity=await platform.assessSimilarity?.(actor,upload,{courseId:clean.courseId});
    if(similarity?.similar&&(!overrideDuplicate||!duplicateNote))fail('DUPLICATE_REVIEW_REQUIRED','检测到内容相似度超过90%的资料，请核对后确认并填写仍上传的理由');
    // OCR 未完成/失败/未配置时不能伪装成“相似度低于90%”：等待或明确知情继续，不得无提示绕过。
    if(similarity&&['pending','failed','unavailable'].includes(similarity.ocr)&&(!overrideDuplicate||!duplicateNote)){
      const reason=similarity.ocr==='pending'?'该文件的文字识别（扫描件/图片 OCR）仍在处理，内容相似度尚未评估。可稍后重试，或确认知情并填写说明后继续登记'
        :similarity.ocr==='failed'?'该文件的文字识别（扫描件/图片 OCR）失败，内容相似度未能评估。可稍后重试，或确认知情并填写说明后继续登记'
        :'OCR 服务未配置，无法对扫描件/图片进行内容相似度评估。确认知情并填写说明后可继续登记';
      fail('OCR_REVIEW_REQUIRED',reason);
    }
    const committed = await host.runRegistrationTransaction(actor,writer => {
      const latest = authorizeSync(writer,clean.courseId,actor);
      const replayed = replay(writer,actor,key,digest,clean.courseId);
      if (replayed) return {resource:replayed,replayed:true};
      const config = library(latest.libraryId);
      if (config.attachment_mode !== 'verified') fail('PLATFORM_DEPENDENCY','附件权限平台尚未验证');
      const teacherName = teacher(latest,clean.teacherId)?.name ?? null;
      const duplicateKey = makeDuplicateKey(clean);
      if (db.prepare("SELECT 1 FROM course_resources WHERE course_id=? AND duplicate_key=? AND status='active'").get(clean.courseId,duplicateKey)
        && !similarity?.exact && (!overrideDuplicate || !duplicateNote)) fail('DUPLICATE_REVIEW_REQUIRED','疑似重复，请确认并说明仍上传的原因');
      // Durable accepted registrations survive service/process restarts; future timestamps remain counted after clock rollback.
      const now = clock(); const cutoff = new Date(now.getTime()-60000).toISOString();
      const recent = db.prepare(`SELECT created_at FROM course_idempotency WHERE actor_id=? AND created_at>? ORDER BY created_at`).all(actor.userId,cutoff) as {created_at:string}[];
      if (recent.length >= rateLimitPerMinute) fail('RATE_LIMITED','资料登记频率超出限制',{retryAfterSeconds:Math.max(1,Math.ceil((Date.parse(recent[recent.length-rateLimitPerMinute].created_at)+60000-now.getTime())/1000))});
      const spaceId = (JSON.parse(config.grade_space_ids) as Partial<Record<Grade,string>>)[latest.grade];
      if (!spaceId) fail('NOT_FOUND','资料库不可用');
      const downloadName = buildDownloadName(latest.name,teacherName,clean,upload.originalName);
      const id = nanoid();
      const document = writer.createDocument({spaceId,title:clean.title,markdown:renderRegisteredResourceDocument(id,clean.note),purpose:'resource'});
      const resource: Resource = {...clean,id,pageId:document.pageId,originalName:upload.originalName,mime:upload.mime,sizeBytes:proof.sizeBytes,
        downloadName,contributorId:actor.userId,createdAt:now.toISOString(),version:1,status:'active'};
      db.prepare(`INSERT INTO course_resources (id,course_id,page_id,teacher_id,year,semester,kind,title,sequence,note,original_name,mime,size_bytes,download_name,filename,duplicate_key,contributor_id,created_at,version,status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,'active')`).run(resource.id,resource.courseId,resource.pageId,resource.teacherId,resource.year,resource.semester,resource.kind,resource.title,resource.sequence,resource.note,resource.originalName,resource.mime,resource.sizeBytes,resource.downloadName,proof.filename,duplicateKey,actor.userId,resource.createdAt);
      db.prepare('UPDATE course_resources SET week=?,lesson_date=?,contributor_role=? WHERE id=?').run(clean.week??null,clean.lessonDate??null,access.state(actor.userId,latest.libraryId).role==='assistant'?'assistant':'teacher',resource.id);
      db.prepare(`INSERT INTO course_history (id,entity_type,entity_id,before_json,after_json,version,actor_id,created_at) VALUES (?,'resource',?,NULL,?,1,?,?)`)
        .run(nanoid(),resource.id,JSON.stringify({...resource,duplicateNote:overrideDuplicate ? duplicateNote : ''}),actor.userId,resource.createdAt);
      if (clean.teacherId && !latest.teacherIds.includes(clean.teacherId)) updateCourse(db,actor,latest.id,latest.version,{teacherIds:[...latest.teacherIds,clean.teacherId]});
      db.prepare(`UPDATE course_index_sync SET desired_version=desired_version+1,status='pending',attempts=0,next_attempt_at=NULL,actor_id=? WHERE course_id=?`).run(actor.userId,clean.courseId);
      db.prepare('INSERT INTO course_idempotency (actor_id,key,request_digest,resource_id,result_json,created_at) VALUES (?,?,?,?,?,?)')
        .run(actor.userId,key,digest,resource.id,JSON.stringify({resource,indexSync:'pending',replayed:false}),resource.createdAt);
      return {resource,replayed:false};
    });
    if (!committed.replayed) await sync.syncCourseIndex(clean.courseId,actor).catch(() => 'pending');
    return {...committed,indexSync:indexState(clean.courseId)};
  }
  return {createRegisteredCourse,precheckResource,registerResource};
}
