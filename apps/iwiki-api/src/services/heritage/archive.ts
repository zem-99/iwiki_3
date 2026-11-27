import {
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { HeritageAccess } from './access.js';
import { sourceChronology, compareSourceChronology, validSourceDate } from './chronology.js';
import { admissionYear, choice, fail, id, nullable, object, page, text, version, now } from './contracts.js';

export const MAX_ARCHIVE_ORIGINAL = 50 * 1024 * 1024;
export const ARCHIVE_FILE_KINDS = ['docx','doc','pdf','txt','md','other'] as const;

/** People and their evidence have stable identities, with an optional login-account link. */
export class HeritageArchive {
  private originalRoot?: string;
  constructor(private access: HeritageAccess, originalRoot?: string) {
    if (originalRoot) {
      this.originalRoot = resolve(originalRoot);
      mkdirSync(this.originalRoot, { recursive: true, mode: 0o700 });
      this.checkOriginalRoot();
    }
  }
  /** 原件目录沿用附件目录的防护：禁符号链接、禁公开目录。 */
  private checkOriginalRoot() {
    let current = this.originalRoot!;
    while (true) {
      if (existsSync(current) && lstatSync(current).isSymbolicLink())
        throw new Error('策划案原件目录不能包含符号链接');
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    if (realpathSync(this.originalRoot!) !== this.originalRoot)
      throw new Error('策划案原件目录路径异常');
  }
  get db() { return this.access.db; }
  private person(personId: string) {
    const p = this.db.prepare(`SELECT p.id,p.name,p.organizationId,p.departmentId,p.contextLabel,
      p.roleTitle,p.termLabel,p.admissionYear,p.linkedUserId,p.version,p.endedAt,u.name linkedUserName
      FROM heritage_archived_people p LEFT JOIN users u ON u.id=p.linkedUserId WHERE p.id=?`).get(personId) as any;
    if (!p) fail(404,'成员档案不存在');
    return p;
  }
  private canRead(user: string, person: any) {
    // 满足自认领条件的普通成员也能查看这份未关联档案：否则认领入口对他们不可达。
    return person.linkedUserId === user || this.canSelfBind(user, person) || this.access.teacher(user) || this.access.isAdmin(user)
      || this.access.leads(user, person.organizationId, person.departmentId);
  }
  private canBind(user: string, person: any) {
    return this.access.teacher(user) || this.access.isAdmin(user) || this.access.orgLeader(user,person.organizationId);
  }
  private canSelfBind(user:string,p:any) {
    const realName=(this.db.prepare('SELECT realName FROM heritage_profiles WHERE userId=?').get(user) as any)?.realName;
    return !p.linkedUserId && !!realName && realName===p.name && this.access.memberships(user).some(m=>m.organizationId===p.organizationId && m.departmentId===p.departmentId && m.displayName===realName);
  }
  private rosterIdentity(user:string,person:any) {
    const canManage=this.access.leads(user,person.organizationId,person.departmentId);
    const appointments=person.linkedUserId ? this.db.prepare('SELECT departmentId FROM heritage_memberships WHERE userId=? AND organizationId=? AND endedAt IS NULL').all(person.linkedUserId,person.organizationId) as any[] : [];
    return {personKey:person.linkedUserId?this.access.personRef(person.linkedUserId):`archive:${person.id}`,
      canManage,canRevokeAccess:canManage&&appointments.some(m=>!person.departmentId||this.access.descendant(person.organizationId,person.departmentId,m.departmentId))};
  }
  list(user: string, organizationId: string, query:Record<string,unknown> = {}) {
    object(query,['academicYear','scope']);
    if(query.scope!==undefined && query.scope!=='all') fail(400,'名录范围无效');
    if(query.scope==='all' && query.academicYear!==undefined) fail(400,'全部名录与学年筛选不能同时使用');
    const year = this.access.academicYear(query.academicYear);
    this.access.user(user);
    this.access.organization(organizationId);
    if (!this.access.teacher(user) && !this.access.isAdmin(user) && !this.access.member(user,organizationId))
      fail(403,'加入组织后可查看组织成员');
    // Basic roster is visible to organization members; full timelines remain independently scoped.
    return (this.db.prepare(`SELECT p.id,p.name,p.organizationId,p.departmentId,p.contextLabel,
      p.roleTitle,p.termLabel,p.admissionYear,p.linkedUserId,p.version,p.endedAt,u.name linkedUserName,count(e.id) recordCount
      FROM heritage_archived_people p LEFT JOIN users u ON u.id=p.linkedUserId
      LEFT JOIN heritage_archived_entries e ON e.personId=p.id
      WHERE p.organizationId=? GROUP BY p.id ORDER BY p.name,p.id`).all(organizationId) as any[])
      .filter(p => query.scope==='all' || this.access.archiveInYear(p,year))
      .map(p => this.access.present(user,{...p,...this.rosterIdentity(user,p),academicYears:this.access.archiveYears(p),periodStatus:this.access.archiveYears(p).length?'dated':'undated',isLinked:p.linkedUserId===user,canViewTimeline:this.canRead(user,p),canBind:this.canSelfBind(user,p),canManage:this.access.leads(user,organizationId,p.departmentId)}));
  }
  /** Overview fallbacks retain the original person's timeline read permission. */
  activitySourceEntries(user:string,organizationId:string|null,departmentId:string|null) {
    this.access.user(user);
    const rows=this.db.prepare(`SELECT e.id entryId,e.title,e.date,e.dateLabel,e.sources,
      p.id,p.organizationId,p.departmentId,p.name,p.linkedUserId,p.termLabel,p.contextLabel
      FROM heritage_archived_entries e JOIN heritage_archived_people p ON p.id=e.personId
      WHERE (? IS NULL OR p.organizationId=?) ORDER BY e.date DESC,e.id`).all(organizationId,organizationId) as any[];
    return rows.filter(row=>(!departmentId || this.access.descendant(row.organizationId,departmentId,row.departmentId)) && this.canRead(user,row))
      .map(row=>({entryId:row.entryId,personId:row.id,organizationId:row.organizationId,departmentId:row.departmentId,title:row.title,date:row.date,dateLabel:row.dateLabel,termLabel:row.termLabel,contextLabel:row.contextLabel,sources:JSON.parse(row.sources) as {file:string;sha256:string;locator:string}[]}));
  }
  /** Scoped roster maintenance creates real people, never accounts or permissions. */
  savePerson(user: string, input:unknown, personId?:string) {
    this.access.user(user);
    const b=object(input,personId?['organizationId','departmentId','name','roleTitle','termLabel','contextLabel','admissionYear','expectedVersion']:['organizationId','departmentId','name','roleTitle','termLabel','contextLabel','admissionYear']);
    return this.db.transaction(()=>{
      const old=personId?this.person(personId):null;
      const org=old?old.organizationId:text(b.organizationId);
      if(old && b.organizationId!==undefined && text(b.organizationId)!==org) fail(400,'不能跨组织修改名录');
      const dep=b.departmentId===undefined&&old?old.departmentId:nullable(b.departmentId);
      if(old && dep===old.departmentId) this.access.scope(org,dep);
      else this.access.scopeCurrent(org,dep);
      if(old) this.access.requireLead(user,org,old.departmentId);
      this.access.requireLead(user,org,dep);
      const name=b.name===undefined&&old?old.name:text(b.name,50);
      const roleTitle=b.roleTitle===undefined?old?.roleTitle??'':text(b.roleTitle,100,true);
      const termLabel=b.termLabel===undefined?old?.termLabel??'':text(b.termLabel,100,true);
      const contextLabel=b.contextLabel===undefined?old?.contextLabel??'':text(b.contextLabel,200,true);
      const cohort=b.admissionYear===undefined?old?.admissionYear??null:b.admissionYear===null?null:admissionYear(b.admissionYear);
      let resultId=personId;
      if(old) {
        if(old.version!==version(b.expectedVersion)) fail(409,'人员名录已更新，请刷新');
        this.db.prepare('UPDATE heritage_archived_people SET name=?,departmentId=?,roleTitle=?,termLabel=?,contextLabel=?,admissionYear=?,version=version+1 WHERE id=? AND version=?')
          .run(name,dep,roleTitle,termLabel,contextLabel,cohort,personId,old.version);
      } else {
        resultId=id();
        this.db.prepare('INSERT INTO heritage_archived_people(id,organizationId,departmentId,name,roleTitle,termLabel,contextLabel,admissionYear,importedBy,batchId,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
          .run(resultId,org,dep,name,roleTitle,termLabel,contextLabel,cohort,user,'roster-maintenance',now());
      }
      const person=this.person(resultId!);
      return this.access.present(user,{...person,...this.rosterIdentity(user,person),academicYears:this.access.archiveYears(person),periodStatus:this.access.archiveYears(person).length?'dated':'undated',isLinked:person.linkedUserId===user,canViewTimeline:this.canRead(user,person),canBind:this.canSelfBind(user,person),canManage:true});
    })();
  }
  detail(user: string, personId: string) {
    this.access.user(user);
    const person = this.person(personId);
    if (!this.canRead(user,person)) fail(404,'档案不存在或无权查看');
    const entries = (this.db.prepare(`SELECT id,personId,title,date,dateLabel,evidenceKind,content,sources,createdAt
      FROM heritage_archived_entries WHERE personId=? ORDER BY date IS NULL,date DESC,id`).all(personId) as any[])
      .map(e => ({...e,sources:JSON.parse(e.sources)}));
    // 来源若已承载为「策划案文稿」，附带 documentId 供前端直接跳转。
    const digests = [...new Set(entries.flatMap((e:any) => (e.sources as any[]).map(s => s.sha256)))];
    const docBySha = new Map<string,string>();
    for (let i = 0; i < digests.length; i += 100) {
      const chunk = digests.slice(i, i + 100);
      for (const row of this.db.prepare(
        `SELECT sha256,id FROM heritage_archive_documents WHERE sha256 IN (${chunk.map(() => '?').join(',')})`,
      ).all(...chunk) as any[]) docBySha.set(row.sha256, row.id);
    }
    for (const entry of entries) for (const source of entry.sources as any[])
      source.documentId = docBySha.get(source.sha256) ?? null;
    return {person:this.access.present(user,{...person,...this.rosterIdentity(user,person),isLinked:person.linkedUserId===user,canViewTimeline:true,canBind:this.canSelfBind(user,person)}),entries};
  }
  bindingCandidates(user: string, personId: string, input: unknown) {
    this.access.user(user); this.person(personId); object(input,['q']);
    return [];
  }
  bind(user: string, personId: string, input: unknown) {
    this.access.user(user);
    const b=object(input,['userId','expectedVersion']);
    if(b.userId!==undefined && b.userId!==user) fail(403,'只能申请关联本人档案');
    return this.db.transaction(()=>{
      const p=this.person(personId);
      const realName=(this.db.prepare('SELECT realName FROM heritage_profiles WHERE userId=?').get(user) as any)?.realName;
      if(!this.canSelfBind(user,p)) fail(403,'请完善本人实名，并由对应组织确认任职后关联');
      if(p.version!==version(b.expectedVersion)) fail(409,'成员状态已变化，请刷新');
      if(p.linkedUserId || this.db.prepare('SELECT 1 FROM heritage_archived_people WHERE organizationId=? AND linkedUserId=?').get(p.organizationId,user)) fail(409,'档案已关联，请核实');
      this.db.prepare('UPDATE heritage_archived_people SET linkedUserId=?,version=version+1 WHERE id=?').run(user,personId);
      return this.access.present(user,{...this.person(personId),...this.rosterIdentity(user,this.person(personId)),isLinked:true,canViewTimeline:true,canBind:false});
    })();
  }
  /** Maintenance import only: no public write route, no account creation, no role grants. */
  importBatch(user: string, input: unknown) {
    this.access.user(user);
    if (!this.access.isAdmin(user)) fail(403,'需要平台管理员权限');
    const b = object(input,['batchId','people','entries']);
    const batchId = text(b.batchId,100);
    if (!Array.isArray(b.people) || b.people.length > 1000 || !Array.isArray(b.entries) || b.entries.length > 10000)
      fail(400,'导入档案数量无效');
    const safeId = (value: unknown) => {
      const id = text(value,100);
      if (!/^[a-zA-Z0-9_-]+$/.test(id)) fail(400,'档案编号无效');
      return id;
    };
    const people = b.people.map(value => {
      const p = object(value,['id','name','organizationId','departmentId','contextLabel']);
      const organizationId=text(p.organizationId),departmentId=nullable(p.departmentId);
      this.access.scope(organizationId,departmentId);
      return {id:safeId(p.id),organizationId,departmentId,name:text(p.name,50),contextLabel:text(p.contextLabel,200)};
    });
    const entries = b.entries.map(value => {
      const e=object(value,['id','personId','title','date','dateLabel','evidenceKind','content','sources']);
      const date=nullable(e.date);
      if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date))
        fail(400,'日期必须是有效的年月日；不确定时留空');
      if (!Array.isArray(e.sources) || e.sources.length===0 || e.sources.length>20) fail(400,'需要文件来源');
      const sources=e.sources.map(value => {
        const s=object(value,['file','sha256','locator']);
        const sha256=text(s.sha256,64);
        if (!/^[a-f0-9]{64}$/.test(sha256)) fail(400,'来源校验值无效');
        return {file:text(s.file,300),sha256,locator:text(s.locator,300)};
      });
      return {id:safeId(e.id),personId:safeId(e.personId),title:text(e.title,200),date,dateLabel:text(e.dateLabel,100),
        evidenceKind:choice(e.evidenceKind,['planned','reported','authored']),content:text(e.content,20000),sources:JSON.stringify(sources)};
    });
    return this.db.transaction(() => {
      let peopleInserted=0,entriesInserted=0;
      const createdAt=new Date().toISOString();
      const add=(table:string,row:Record<string,unknown>) => {
        const old=this.db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(row.id) as any;
        if (old) {
          if (Object.entries(row).some(([key,value])=>old[key]!==value)) fail(409,'导入内容与已有档案冲突，请人工复核');
          return 0;
        }
        const keys=[...Object.keys(row),'importedBy','batchId','createdAt'];
        this.db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`)
          .run(...Object.values(row),user,batchId,createdAt);
        return 1;
      };
      for (const p of people) peopleInserted+=add('heritage_archived_people',p);
      for (const e of entries) {
        if (!this.db.prepare('SELECT 1 FROM heritage_archived_people WHERE id=?').get(e.personId)) fail(400,'记录对应的成员档案不存在');
        entriesInserted+=add('heritage_archived_entries',e);
      }
      return {peopleInserted,entriesInserted};
    })();
  }

  /** ===== 策划案文稿：原件承载为可读文档，来源一键跳转 ===== */

  private documentRow(docId: string) {
    const doc = this.db.prepare('SELECT * FROM heritage_archive_documents WHERE id=?').get(docId) as any;
    if (!doc) fail(404,'文稿不存在');
    return doc;
  }
  /** 与档案名录同一道门：本组织有效成员、教师或平台管理员。 */
  private requireDocumentReader(user: string, doc: any) {
    if (!this.access.teacher(user) && !this.access.isAdmin(user) && !this.access.member(user,doc.organizationId))
      fail(403,'加入组织后可查看组织资料');
  }
  /** 引用扫描：sources 为 JSON 文本，数量级为百条，直接在内存里匹配 sha256。 */
  private citationsFor(doc: any) {
    const rows = this.db.prepare(`SELECT e.id,e.title,e.date,e.dateLabel,e.sources,p.id personId,p.name personName
      FROM heritage_archived_entries e JOIN heritage_archived_people p ON p.id=e.personId
      WHERE p.organizationId=?`).all(doc.organizationId) as any[];
    const citations: any[] = [];
    for (const e of rows) for (const s of JSON.parse(e.sources) as any[])
      if (s.sha256 === doc.sha256)
        citations.push({entryId:e.id,title:e.title,date:e.date,dateLabel:e.dateLabel,personId:e.personId,personName:e.personName,locator:s.locator});
    return citations;
  }
  /** Source metadata is computed without changing any imported bytes or text. */
  documentChronology(doc: any) {
    const entries = this.db.prepare(`SELECT e.date,e.dateLabel,p.termLabel,p.contextLabel
      FROM heritage_archived_entries e JOIN heritage_archived_people p ON p.id=e.personId
      WHERE p.organizationId=? AND EXISTS(SELECT 1 FROM json_each(e.sources) s
        WHERE json_extract(s.value,'$.sha256')=?) ORDER BY e.date DESC,e.id`).all(doc.organizationId,doc.sha256) as any[];
    return sourceChronology({...doc,entries});
  }
  correctDocumentTime(user: string, docId: string, input: unknown) {
    this.access.user(user);
    const b=object(input,['sourceDate','sourceAcademicYear','expectedVersion']);
    const sourceDate=b.sourceDate == null ? null : b.sourceDate;
    const sourceAcademicYear=b.sourceAcademicYear == null ? null : b.sourceAcademicYear;
    if(sourceDate!==null && !validSourceDate(sourceDate)) fail(400,'日期格式无效');
    if(sourceAcademicYear!==null && (!Number.isInteger(sourceAcademicYear) || sourceAcademicYear<1900 || sourceAcademicYear>=9999)) fail(400,'学年无效');
    if(sourceDate!==null && sourceAcademicYear!==null) fail(400,'请选择归属日期或学年其中一项');
    return this.db.transaction(()=>{
      const doc=this.documentRow(docId);
      this.access.requireLead(user,doc.organizationId,doc.departmentId);
      const expected=version(b.expectedVersion);
      if(doc.version!==expected) fail(409,'资料已更新，请刷新后重试');
      this.db.prepare(`INSERT INTO heritage_document_time_history(id,documentId,editorId,editedAt,version,sourceDate,sourceAcademicYear) VALUES (?,?,?,?,?,?,?)`)
        .run(id(),docId,user,now(),doc.version,doc.sourceDate??null,doc.sourceAcademicYear??null);
      this.db.prepare('UPDATE heritage_archive_documents SET sourceDate=?,sourceAcademicYear=?,version=version+1 WHERE id=? AND version=?')
        .run(sourceDate,sourceAcademicYear,docId,expected);
      return this.documentDetail(user,docId);
    })();
  }
  documentsList(user: string, organizationId: string) {
    this.access.user(user);
    this.access.organization(organizationId);
    if (!this.access.teacher(user) && !this.access.isAdmin(user) && !this.access.member(user,organizationId))
      fail(403,'加入组织后可查看组织资料');
    const docs = this.db.prepare(`SELECT id,organizationId,departmentId,title,fileKind,fileName,sha256,sizeBytes,note,createdAt,version,sourceDate,sourceAcademicYear
      FROM heritage_archive_documents WHERE organizationId=? ORDER BY departmentId IS NULL,departmentId,title,id`).all(organizationId) as any[];
    const counts = new Map<string,number>();
    const rows = this.db.prepare(`SELECT e.sources FROM heritage_archived_entries e
      JOIN heritage_archived_people p ON p.id=e.personId WHERE p.organizationId=?`).all(organizationId) as any[];
    for (const row of rows) for (const s of JSON.parse(row.sources) as any[])
      counts.set(s.sha256,(counts.get(s.sha256) ?? 0) + 1);
    return docs.map(doc => ({...doc,...this.documentChronology(doc),citedEntries:counts.get(doc.sha256) ?? 0})).sort(compareSourceChronology);
  }
  /** 书房只增加同源入口，不复制文稿、不改变组织资料的读取权限。 */
  libraryDocuments(user: string, query: Record<string, unknown>) {
    this.access.user(user);
    const {limit,offset} = page(query,['organizationId','departmentId','search','tag']);
    const filters = [`(? OR EXISTS(SELECT 1 FROM heritage_memberships m
      WHERE m.userId=? AND m.organizationId=d.organizationId AND m.endedAt IS NULL))`];
    const values: (string | number)[] = [this.access.teacher(user) || this.access.isAdmin(user) ? 1 : 0,user];
    if(query.organizationId!==undefined) {
      filters.push('d.organizationId=?');
      values.push(text(query.organizationId));
    }
    const department=query.departmentId===undefined?null:text(query.departmentId);
    if (query.search !== undefined) {
      if (typeof query.search !== 'string') fail(400,'搜索词无效');
      const search = query.search.trim().slice(0,100);
      filters.push('(instr(d.title,?)>0 OR instr(d.content,?)>0)');
      values.push(search,search);
    }
    // 历史策划案尚无自定义标签；不误混入其他标签的结果。
    if (query.tag !== undefined) {
      filters.push("?='策划案'");
      values.push(text(query.tag,30));
    }
    const docs = this.db.prepare(`SELECT d.id,d.organizationId,d.departmentId,d.title,d.fileKind,d.fileName,
      d.sha256,d.sizeBytes,d.note,d.createdAt,d.version,d.sourceDate,d.sourceAcademicYear,
      (SELECT count(DISTINCT e.id) FROM heritage_archived_entries e
        JOIN heritage_archived_people p ON p.id=e.personId JOIN json_each(e.sources) s
        WHERE p.organizationId=d.organizationId AND json_extract(s.value,'$.sha256')=d.sha256) citedEntries
      FROM heritage_archive_documents d WHERE ${filters.join(' AND ')}
      ORDER BY d.id`).all(...values) as any[];
    return docs.filter(doc=>!department || this.access.descendant(doc.organizationId,department,doc.departmentId)).map(doc=>({...doc,...this.documentChronology(doc)})).sort(compareSourceChronology).slice(offset,offset+limit);
  }
  documentDetail(user: string, docId: string) {
    this.access.user(user);
    const doc = this.documentRow(docId);
    this.requireDocumentReader(user,doc);
    return {...doc,...this.documentChronology(doc),canCorrectTime:this.access.leads(user,doc.organizationId,doc.departmentId),citations:this.citationsFor(doc)};
  }
  /** 管理员维护导入：sha256 幂等，重复且内容一致零新增，冲突整批回滚。 */
  importDocuments(user: string, input: unknown) {
    this.access.user(user);
    if (!this.access.isAdmin(user)) fail(403,'需要平台管理员权限');
    const b = object(input,['batchId','documents']);
    const batchId = text(b.batchId,100);
    if (!Array.isArray(b.documents) || b.documents.length === 0 || b.documents.length > 200)
      fail(400,'文稿数量无效');
    const documents = b.documents.map((value: unknown) => {
      const d = object(value,['organizationId','departmentId','title','content','fileKind','fileName','sha256','sizeBytes','note']);
      const organizationId = text(d.organizationId,100), departmentId = nullable(d.departmentId);
      this.access.scope(organizationId,departmentId);
      const sha256 = text(d.sha256,64);
      if (!/^[a-f0-9]{64}$/.test(sha256)) fail(400,'原件校验值无效');
      const sizeBytes = d.sizeBytes;
      if (!Number.isSafeInteger(sizeBytes) || (sizeBytes as number) < 1 || (sizeBytes as number) > MAX_ARCHIVE_ORIGINAL)
        fail(400,'原件大小无效');
      return {organizationId,departmentId,title:text(d.title,200),content:text(d.content,300000),
        fileKind:choice(d.fileKind,ARCHIVE_FILE_KINDS),fileName:text(d.fileName,300),sha256,
        sizeBytes:sizeBytes as number,note:text(d.note,300,true)};
    });
    return this.db.transaction(() => {
      let documentsInserted = 0;
      const createdAt = new Date().toISOString();
      for (const doc of documents) {
        const old = this.db.prepare('SELECT * FROM heritage_archive_documents WHERE sha256=?').get(doc.sha256) as any;
        if (old) {
          if (Object.entries(doc).some(([key,value]) => old[key] !== value))
            fail(409,'导入文稿与已有内容冲突，请人工复核');
          continue;
        }
        this.db.prepare(`INSERT INTO heritage_archive_documents
          (id,organizationId,departmentId,title,content,fileKind,fileName,sha256,sizeBytes,note,createdBy,createdAt,version)
          VALUES (${Array.from({length:13},() => '?').join(',')})`)
          .run(id(),doc.organizationId,doc.departmentId,doc.title,doc.content,doc.fileKind,doc.fileName,doc.sha256,doc.sizeBytes,doc.note,user,createdAt,1);
        documentsInserted += 1;
      }
      return {documentsInserted};
    })();
  }
  /** 上传原件字节：校验值必须与登记一致，以 sha256 落盘实现天然幂等。 */
  saveDocumentOriginal(user: string, docId: string, bytes: unknown) {
    this.access.user(user);
    if (!this.access.isAdmin(user)) fail(403,'需要平台管理员权限');
    const doc = this.documentRow(docId);
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) fail(400,'请上传非空原文件');
    if (bytes.length > MAX_ARCHIVE_ORIGINAL) fail(413,'原文件超过 50MB 上限');
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== doc.sha256) fail(400,'原文件校验值与登记不符');
    if (bytes.length !== doc.sizeBytes) fail(400,'原文件大小与登记不符');
    if (!this.originalRoot) fail(500,'原件目录未配置');
    this.checkOriginalRoot();
    const path = join(this.originalRoot,doc.sha256);
    if (!existsSync(path)) {
      const fd = openSync(path,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY|constants.O_NOFOLLOW,0o600);
      try { writeFileSync(fd,bytes); } catch (e) { unlinkSync(path); throw e; } finally { closeSync(fd); }
    }
    return {saved:true,sizeBytes:bytes.length};
  }
  readDocumentOriginal(user: string, docId: string) {
    this.access.user(user);
    const doc = this.documentRow(docId);
    this.requireDocumentReader(user,doc);
    if (!this.originalRoot) fail(500,'原件目录未配置');
    this.checkOriginalRoot();
    let fd: number;
    try {
      fd = openSync(join(this.originalRoot,doc.sha256),constants.O_RDONLY|constants.O_NOFOLLOW);
    } catch {
      fail(404,'原件暂未上传，请稍后重试');
    }
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size !== doc.sizeBytes) fail(404,'原件暂不可用');
      return {fileName:doc.fileName,fileKind:doc.fileKind,bytes:readFileSync(fd)};
    } finally {
      closeSync(fd);
    }
  }

  /** ===== 历史档案人物评级：仅指导教师可评，可读时间轴者可见结果 ===== */

  evaluationState(user: string, personId: string) {
    this.access.user(user);
    const person = this.person(personId);
    if (!this.canRead(user,person)) fail(404,'档案不存在或无权查看');
    const evaluations = (this.db.prepare(`SELECT e.rating,e.comment,e.teacherId,e.updatedAt,COALESCE((SELECT realName FROM heritage_profiles WHERE userId=e.teacherId),'未填写实名') teacherName
      FROM heritage_archived_evaluations e LEFT JOIN users u ON u.id=e.teacherId
      WHERE e.personId=? ORDER BY e.updatedAt DESC`).all(personId) as any[]);
    return {
      canRate:this.access.teacher(user),
      mine:this.access.present(user,evaluations.find(e => e.teacherId===user) ?? null),
      evaluations:evaluations.map(e => ({rating:e.rating,comment:e.comment,teacherId:this.access.personRef(e.teacherId),teacherName:e.teacherName,updatedAt:e.updatedAt})),
    };
  }
  /** 评级幂等：同一教师对同一份档案重复评价即覆盖更新。 */
  ratePerson(user: string, personId: string, input: unknown) {
    this.access.user(user);
    this.person(personId);
    if (!this.access.teacher(user)) fail(403,'仅指导教师可以评级');
    const rating = choice(object(input,['rating']).rating,['优秀','称职','不称职'] as const);
    const timestamp = now();
    this.db.prepare(`INSERT INTO heritage_archived_evaluations(id,personId,teacherId,rating,comment,createdAt,updatedAt)
      VALUES (?,?,?,?,'',?,?)
      ON CONFLICT(personId,teacherId) DO UPDATE SET rating=excluded.rating,updatedAt=excluded.updatedAt`)
      .run(id(),personId,user,rating,timestamp,timestamp);
    return this.evaluationState(user,personId);
  }

  /** 评测记录页批量读取：名录级门禁与列表一致，逐人评级仍只对可读时间轴者可见。 */
  ratingSummaries(user: string, organizationId: string) {
    this.access.user(user);
    this.access.organization(organizationId);
    if (!this.access.teacher(user) && !this.access.isAdmin(user) && !this.access.member(user,organizationId))
      fail(403,'加入组织后可查看组织成员');
    const people = (this.db.prepare('SELECT id,organizationId,departmentId,linkedUserId FROM heritage_archived_people WHERE organizationId=? AND endedAt IS NULL').all(organizationId) as any[]);
    const rows = (this.db.prepare(`SELECT e.personId,e.rating,e.comment,e.teacherId,e.updatedAt,COALESCE((SELECT realName FROM heritage_profiles WHERE userId=e.teacherId),'未填写实名') teacherName
      FROM heritage_archived_evaluations e LEFT JOIN users u ON u.id=e.teacherId
      JOIN heritage_archived_people p ON p.id=e.personId AND p.organizationId=?
      ORDER BY e.updatedAt DESC`).all(organizationId) as any[]);
    const byPerson = new Map<string, any[]>();
    for (const row of rows) {
      const item = {rating:row.rating,comment:row.comment,teacherId:this.access.personRef(row.teacherId),teacherName:row.teacherName,updatedAt:row.updatedAt};
      const list = byPerson.get(row.personId);
      if (list) list.push(item); else byPerson.set(row.personId,[item]);
    }
    return {
      canRate:this.access.teacher(user),
      ratings:people.filter(p => this.canRead(user,p)).map(p => ({
        personId:p.id,
        mine:byPerson.get(p.id)?.find(e => e.teacherId===this.access.personRef(user)) ?? null,
        evaluations:byPerson.get(p.id) ?? [],
      })),
    };
  }
}
