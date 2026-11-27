import { HeritageAccess } from "./access.js";
import { HeritageArchive } from "./archive.js";
import { currentAcademicYear } from "./year-structures.js";
import { sourceChronology, compareSourceChronology } from "./chronology.js";
import {
  choice,
  date,
  fail,
  id,
  now,
  nullable,
  object,
  page,
  text,
  version,
} from "./contracts.js";
export class HeritageDocuments {
  constructor(private access: HeritageAccess) {}
  get db() {
    return this.access.db;
  }
  activity(user: string, activityId: string) {
    const a = this.db
      .prepare("SELECT * FROM heritage_activities WHERE id=?")
      .get(activityId) as any;
    if (!a || !this.access.canActivity(user, a))
      fail(404, "活动不存在或不在任职范围");
    return {
      ...this.access.present(user,a),
      canManage: this.access.leads(user, a.organizationId, a.departmentId),
      contributions: this.list(user, { activityId, limit: "100" }),
    };
  }
  activities(user: string, query: Record<string, unknown>) {
    const { limit, offset } = page(query, ["organizationId", "departmentId"]);
    const org =
      query.organizationId === undefined ? null : text(query.organizationId);
    const dep =
      query.departmentId === undefined ? null : text(query.departmentId);
    return (
      this.db
        .prepare(
          "SELECT * FROM heritage_activities WHERE (? IS NULL OR organizationId=?) ORDER BY date DESC,id",
        )
        .all(org, org) as any[]
    )
      .filter((a) => this.access.canActivity(user, a) && (!dep || !a.departmentId || this.access.descendant(a.organizationId,dep,a.departmentId)))
      .slice(offset, offset + limit)
      .map((a) => ({
        ...this.access.present(user,a),
        canManage: this.access.leads(user, a.organizationId, a.departmentId),
      }));
  }
  activityOverview(user: string, query: Record<string, unknown>) {
    this.access.user(user);
    const {limit,offset}=page(query,['organizationId','departmentId','academicYear']);
    const org=query.organizationId===undefined?null:text(query.organizationId);
    const dep=query.departmentId===undefined?null:text(query.departmentId);
    if(org) this.access.organization(org);
    if(dep){const department=this.access.department(dep);if(org && department.organizationId!==org) fail(400,'部门不属于所选组织');}
    const year=this.access.academicYear(query.academicYear);
    const inScope=(row:{organizationId:string;departmentId:string|null})=>!dep || this.access.descendant(row.organizationId,dep,row.departmentId,year??currentAcademicYear());
    const activityRows=(this.db.prepare('SELECT * FROM heritage_activities WHERE (? IS NULL OR organizationId=?) ORDER BY date DESC,id').all(org,org) as any[])
      .filter(a=>this.access.canActivity(user,a) && inScope(a))
      .map(a=>({id:`activity:${a.id}`,sourceType:'activity' as const,activityId:a.id,archiveDocId:null,title:a.title,organizationId:a.organizationId,departmentId:a.departmentId,...sourceChronology({activityDate:a.date})}));
    const archive=new HeritageArchive(this.access);
    const archiveRows:any[]=[];
    // Read through the existing document query so its visibility remains authoritative.
    for(let start=0;;start+=100){
      const batch=archive.libraryDocuments(user,{...(org?{organizationId:org}:{}),limit:'100',offset:String(start)});
      archiveRows.push(...batch);
      if(batch.length<100) break;
    }
    const seen=new Set<string>();
    const scopedDocs=archiveRows.filter(inScope);
    const historical=scopedDocs.filter(doc=>{const key=doc.sha256||doc.id;if(seen.has(key))return false;seen.add(key);return true;})
      .map(doc=>({id:`archive:${doc.sha256||doc.id}`,sourceType:'archive' as const,activityId:null,archiveDocId:doc.id,title:doc.title,organizationId:doc.organizationId,departmentId:doc.departmentId,
        sourceDate:doc.sourceDate,sourceDateLabel:doc.sourceDateLabel,sourceAcademicYear:doc.sourceAcademicYear,sourceCalendarYear:doc.sourceCalendarYear,sourceTimePrecision:doc.sourceTimePrecision,sourceTimeSource:doc.sourceTimeSource}));
    // 历史活动的来源文件先按显式 documentId 或同组织同名文稿归并到已展示文稿，归并不上才以档案足迹出现。
    const docRows=new Map(scopedDocs.map(doc=>[doc.id as string,doc]));
    const resolveSource=(source:{file:string;sha256:string;documentId?:string},entry:{organizationId:string|null})=>{
      if(source.documentId && docRows.has(source.documentId)) return docRows.get(source.documentId)!;
      const name=source.file.split(/[\\/]/).at(-1)?.toLowerCase();
      if(!name) return null;
      return [...docRows.values()].find(row=>(row.fileName||'').toLowerCase()===name && (!entry.organizationId || row.organizationId===entry.organizationId)) || null;
    };
    const sourceGroups=new Map<string,{source:{file:string;sha256:string};entries:ReturnType<HeritageArchive['activitySourceEntries']>}>();
    for(const entry of archive.activitySourceEntries(user,org,null).filter(inScope)) for(const source of entry.sources){
      if(resolveSource(source,entry)) continue;
      const key=source.sha256 || entry.entryId;
      if(seen.has(key)) continue;
      if(!sourceGroups.has(key)) sourceGroups.set(key,{source,entries:[]});
      sourceGroups.get(key)!.entries.push(entry);
    }
    const footprints=[...sourceGroups.entries()].map(([key,{source,entries}])=>{
      const first=entries[0];
      return {id:`archive:${key}`,sourceType:'archive' as const,activityId:null,archiveDocId:null,archivePersonId:first.personId,archiveEntryId:first.entryId,
        title:source.file.split(/[\\/]/).at(-1)?.replace(/\.(?:docx?|pdf|txt|md)$/i,'') || first.title,
        organizationId:first.organizationId,departmentId:first.departmentId,...sourceChronology({entries,title:first.title,fileName:source.file})};
    });
    return [...activityRows,...historical,...footprints].filter(row=>year===null || row.sourceAcademicYear===year).sort(compareSourceChronology).slice(offset,offset+limit)
      .map(({sourceDate,sourceDateLabel,sourceAcademicYear,sourceCalendarYear,sourceTimePrecision,sourceTimeSource,...row})=>({...row,date:sourceDate,dateLabel:sourceDateLabel,academicYear:sourceAcademicYear,calendarYear:sourceCalendarYear,timePrecision:sourceTimePrecision}));
  }
  saveActivity(user: string, value: unknown, activityId?: string) {
    const b = object(
      value,
      activityId
        ? ["title", "content", "date", "expectedVersion"]
        : ["organizationId", "departmentId", "title", "content", "date"],
    );
    const old = activityId
      ? (this.db
          .prepare("SELECT * FROM heritage_activities WHERE id=?")
          .get(activityId) as any)
      : null;
    if (activityId && !old) fail(404, "活动不存在");
    const org = old ? old.organizationId : text(b.organizationId),
      dep = old ? old.departmentId : nullable(b.departmentId);
    if(old) this.access.scope(org,dep);
    else this.access.scopeCurrent(org,dep);
    this.access.requireLead(user, org, dep);
    const title = text(b.title),
      content = text(b.content, 100000, true),
      activityDate = date(b.date);
    if (old) {
      if (
        !this.db
          .prepare(
            "UPDATE heritage_activities SET title=?,content=?,date=?,version=version+1 WHERE id=? AND version=?",
          )
          .run(
            title,
            content,
            activityDate,
            activityId,
            version(b.expectedVersion),
          ).changes
      )
        fail(409, "活动已更新，请刷新后重试");
      return this.activity(user, activityId!);
    }
    const newId = id();
    this.db
      .prepare(
        "INSERT INTO heritage_activities(id,organizationId,departmentId,title,content,date,createdBy) VALUES (?,?,?,?,?,?,?)",
      )
      .run(newId, org, dep, title, content, activityDate, user);
    return this.activity(user, newId);
  }
  dto(user: string, row: any) {
    const activity=this.db.prepare("SELECT title,date FROM heritage_activities WHERE id=?").get(row.activityId) as any;
    return {
      ...sourceChronology({activityDate:activity.date,title:row.title}),
      ...this.access.present(user,row),
      reflectionTitle: row.reflectionTitle || (row.reflection ? row.title : ''),
      tags: JSON.parse(row.tags),
      authorName: this.access.realName(row.userId),
      canManage: this.access.canEdit(user,row),
      canDelete:this.access.activeRecordMembership(user,row),
      activityTitle: activity.title,
      files: this.db
        .prepare(
          "SELECT id,recordId,name,sizeBytes,createdAt FROM heritage_files WHERE recordId=? ORDER BY createdAt,id",
        )
        .all(row.id),
    };
  }
  detail(user: string, recordId: string) {
    return this.dto(user, this.access.record(user, recordId));
  }
  list(
    user: string,
    query: Record<string, unknown>,
    publicOnly = false,
    reflectionOnly = false,
  ) {
    query={...query};
    if(query.userId!==undefined) query.userId=this.access.resolvePerson(user,text(query.userId));
    const { limit, offset } = page(query, [
      "organizationId",
      "departmentId",
      "activityId",
      "userId",
      "membershipId",
      "search",
      "tag",
    ]);
    const filters = ["r.deletedAt IS NULL"];
    const values: any[] = [];
    if (publicOnly) {
      filters.push("r.visibility='public'");
      if (!reflectionOnly) filters.push('EXISTS(SELECT 1 FROM heritage_files f WHERE f.recordId=r.id)');
    }
    else {
      filters.push(
        "(r.userId=? OR r.visibility='public' OR (r.visibility='organization' AND (? OR EXISTS(SELECT 1 FROM heritage_memberships m WHERE m.userId=? AND m.organizationId=r.organizationId AND m.endedAt IS NULL))))",
      );
      values.push(user, this.access.teacher(user) ? 1 : 0, user);
    }
    // Ordinary users may browse shared documents, but cannot enumerate someone else's complete timeline.
    if (query.userId !== undefined && text(query.userId) !== user) {
      const org =
        query.organizationId === undefined ? null : text(query.organizationId);
      if (!org || !this.access.canHistory(user, text(query.userId), org))
        fail(403, "没有查看他人完整时间轴的权限");
    }
    if (query.membershipId !== undefined) {
      const membership = this.db
        .prepare("SELECT * FROM heritage_memberships WHERE id=?")
        .get(text(query.membershipId)) as any;
      if (!membership) fail(404, "任职不存在");
      if (
        membership.userId !== user &&
        !this.access.teacher(user) &&
        !this.access.leads(
          user,
          membership.organizationId,
          membership.departmentId,
        )
      )
        fail(403, "没有查看该任职完整时间轴的权限");
    }
    for (const key of [
      "organizationId",
      "departmentId",
      "activityId",
      "userId",
      "membershipId",
    ])
      if (query[key] !== undefined) {
        filters.push(key==='departmentId'?`r.departmentId IN (WITH RECURSIVE subtree(id) AS (SELECT id FROM heritage_departments WHERE id=? UNION SELECT d.id FROM heritage_departments d JOIN subtree s ON d.parentId=s.id) SELECT id FROM subtree)`:`r.${key}=?`);
        values.push(text(query[key]));
      }
    if (query.search !== undefined) {
      filters.push(reflectionOnly
        ? "(instr(r.title,?)>0 OR instr(r.content,?)>0 OR instr(r.reflectionTitle,?)>0 OR instr(r.reflection,?)>0)"
        : "(instr(r.title,?)>0 OR instr(r.content,?)>0)");
      // 契约：检索词最长 100 字，超出部分截断而非拒绝。
      const search =
        typeof query.search === "string" ? query.search.trim().slice(0, 100) : fail(400, "搜索词无效");
      values.push(search, search);
      if (reflectionOnly) values.push(search, search);
    }
    if (query.tag !== undefined) {
      filters.push("EXISTS(SELECT 1 FROM json_each(r.tags) WHERE value=?)");
      values.push(text(query.tag, 30));
    }
    if (reflectionOnly) filters.push("r.reflection<>''");
    const rows = this.db
      .prepare(
        `SELECT r.* FROM heritage_records r WHERE ${filters.join(" AND ")} ORDER BY r.createdAt DESC,r.id`,
      )
      .all(...values) as any[];
    return rows.filter(r=>this.access.canRead(user,r)).filter(r=> (query.userId===undefined && query.membershipId===undefined) || r.userId===user || this.access.teacher(user) || this.access.leads(user,r.organizationId,r.departmentId)).slice(offset,offset+limit).map((r) => this.dto(user, r));
  }
  timeline(user: string, target: string, query: Record<string, unknown>) {
    target=this.access.resolvePerson(user,target);
    page(query, ["organizationId", "departmentId", "membershipId"]);
    const org = text(query.organizationId);
    if (
      !this.access.canHistory(
        user,
        target,
        org,
        query.departmentId ? text(query.departmentId) : null,
      )
    )
      fail(403, "没有查看他人完整时间轴的权限");
    const rows = this.list(user, { ...query, userId: this.access.personRef(target) });
    return rows.filter(
      (r) =>
        user === target ||
        this.access.teacher(user) ||
        this.access.orgLeader(user, org) ||
        this.access.leads(user, org, r.departmentId),
    );
  }
  save(user: string, value: unknown, recordId?: string) {
    const b = object(
      value,
      recordId
        ? [
            "title",
            "content",
            "reflectionTitle",
            "reflection",
            "visibility",
            "tags",
            "expectedVersion",
          ]
        : [
            "membershipId",
            "activityId",
            "title",
            "content",
            "reflectionTitle",
            "reflection",
            "visibility",
            "tags",
          ],
    );
    const title = text(b.title),
      content = text(b.content, 100000, true),
      reflection = text(b.reflection, 20000, true);
    const reflectionTitle = b.reflectionTitle === undefined ? undefined : text(b.reflectionTitle, 200, true);
    const visibility = choice(b.visibility, [
      "private",
      "organization",
      "public",
    ]);
    if (b.tags !== undefined && (!Array.isArray(b.tags) || b.tags.length > 8))
      fail(400, "标签最多 8 个");
    const tags =
      b.tags === undefined
        ? null
        : JSON.stringify([
            ...new Set(b.tags.map((tag: unknown) => text(tag, 30))),
          ]);
    if (recordId) {
      return this.db.transaction(()=>{
        const old=this.access.record(user,recordId);
        if(!this.access.canEdit(user,old)) fail(403,'需要对应负责人权限或本人记录');
        if(old.userId!==user && visibility!==old.visibility) fail(403,'负责人不能改变记录可见范围');
        const expected=version(b.expectedVersion);
        if(old.version!==expected) fail(409,'记录已更新，请刷新后重试');
        this.db.prepare('INSERT INTO heritage_record_history(id,recordId,editorId,editorName,editedAt,version,title,content,reflectionTitle,reflection,tags,visibility) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(id(),recordId,user,this.access.realName(user),now(),old.version,old.title,old.content,old.reflectionTitle,old.reflection,old.tags,old.visibility);
        this.db.prepare('UPDATE heritage_records SET tags=?,title=?,content=?,reflectionTitle=?,reflection=?,visibility=?,updatedAt=?,version=version+1 WHERE id=? AND version=?')
          .run(tags??old.tags,title,content,reflectionTitle ?? old.reflectionTitle,reflection,visibility,now(),recordId,expected);
        return this.detail(user,recordId);
      })();
    }
    const membership = this.access
      .memberships(user)
      .find((m) => m.id === text(b.membershipId));
    if (!membership) fail(403, "请选择自己的有效任职");
    const activity = this.db
      .prepare("SELECT * FROM heritage_activities WHERE id=?")
      .get(text(b.activityId)) as any;
    if (
      !activity ||
      activity.organizationId !== membership.organizationId ||
      (activity.departmentId &&
        activity.departmentId !== membership.departmentId)
    )
      fail(403, "活动不属于当前任职范围");
    const newId = id(),
      stamp = now();
    this.db
      .prepare(
        "INSERT INTO heritage_records(id,userId,membershipId,activityId,organizationId,departmentId,title,content,reflectionTitle,reflection,visibility,createdAt,updatedAt,tags) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        newId,
        user,
        membership.id,
        activity.id,
        membership.organizationId,
        membership.departmentId,
        title,
        content,
        reflectionTitle ?? (reflection ? title : ''),
        reflection,
        visibility,
        stamp,
        stamp,
        tags ?? "[]",
      );
    return this.detail(user, newId);
  }
  history(user:string,recordId:string) {
    const record=this.access.record(user,recordId);
    // 每个历史快照按其保存时的可见性独立授权：公开化的现版本不会解锁曾经的组织内或私密内容。
    return (this.db.prepare('SELECT * FROM heritage_record_history WHERE recordId=? ORDER BY version DESC,id').all(recordId) as any[])
      .filter(row=>this.access.canRead(user,{...record,visibility:row.visibility}))
      .map(row=>this.access.present(user,{...row,reflectionTitle:row.reflectionTitle || (row.reflection ? row.title : ''),tags:JSON.parse(row.tags)}));
  }
  remove(user: string, recordId: string, expected: number) {
    this.access.owner(user, recordId);
    if (
      !this.db
        .prepare(
          "UPDATE heritage_records SET deletedAt=?,updatedAt=?,version=version+1 WHERE id=? AND version=? AND deletedAt IS NULL",
        )
        .run(now(), now(), recordId, expected).changes
    )
      fail(409, "记录已更新，请刷新");
    return { deleted: true };
  }
}
