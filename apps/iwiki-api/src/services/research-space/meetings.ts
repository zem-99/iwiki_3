import type Database from 'better-sqlite3';
import { meetingCalendarDate, meetingIsUnexpired } from './meeting-time.js';
import { db } from '../../db/init.js';
import { ResearchSpaceError, validationError } from './errors.js';
import { isResearchAdmin } from './access.js';
import { buildPageResult, type Pagination } from './pagination.js';
import { GROUP_KINDS, MEETING_MODES } from './status.js';
import type { MeetingScheduleDto, ResearchGroupDto } from './types.js';
import { assertVersion, enumValue, expectedVersion, httpUrl, integer, newId, nowIso, optionalText, queryText, text, isMeetingPublisher, isResearchAdministrator } from './projects-competitions-common.js';

type GroupRow = { id:string; kind:'research_group'|'lab'; name:string; description:string; status:'active'|'inactive'; version:number };
type MeetingRow = { id:string; group_id:string; group_kind:'research_group'|'lab'; group_name:string; group_status:'active'|'inactive'; professor_id:string|null; professor_name:string|null; professor_title:string|null; professor_avatar:string|null; subgroup_name:string; topic:string; weekday:number; start_time:string; end_time:string; timezone:string; meeting_mode:'online'|'offline'|'hybrid'; location:string|null; meeting_code:string|null; join_url:string|null; join_note:string; audience_note:string; is_public:number; valid_from:string|null; valid_until:string|null; status:'active'|'inactive'; version:number; created_by:string };
const groupProfessors = (id:string, database:Database.Database) => (database.prepare("SELECT professor_id FROM research_group_professors WHERE group_id=? ORDER BY role='lead' DESC,sort_order,professor_id").all(id) as Array<{professor_id:string}>).map(x=>x.professor_id);
const mapGroup = (r:GroupRow,d:Database.Database):ResearchGroupDto => ({id:r.id,kind:r.kind,name:r.name,description:r.description,status:r.status,professorIds:groupProfessors(r.id,d),version:r.version});
const mapMeeting = (r:MeetingRow,userId:string,d:Database.Database):MeetingScheduleDto => ({id:r.id,group:{id:r.group_id,kind:r.group_kind,name:r.group_name},professor:r.professor_id?{id:r.professor_id,name:r.professor_name!,title:r.professor_title!,avatarUrl:r.professor_avatar}:null,subgroupName:r.subgroup_name,topic:r.topic,weekday:r.weekday as 1|2|3|4|5|6|7,startTime:r.start_time,endTime:r.end_time,timezone:r.timezone,meetingMode:r.meeting_mode,location:r.location,meetingCode:r.meeting_code,joinUrl:r.join_url,joinNote:r.join_note,audienceNote:r.audience_note,validFrom:r.valid_from,validUntil:r.valid_until,status:r.status,isPublic:Boolean(r.is_public),createdByUserId:r.created_by,canEdit:isResearchAdministrator(userId,d)||(isMeetingPublisher(userId,d)&&r.created_by===userId),version:r.version});
const meetingSelect = `SELECT m.*,g.kind group_kind,g.name group_name,g.status group_status,p.name professor_name,p.title professor_title,p.avatar_url professor_avatar FROM research_meeting_schedules m JOIN research_groups g ON g.id=m.group_id LEFT JOIN research_professors p ON p.id=m.professor_id`;
function groupRow(id:string,d:Database.Database):GroupRow { const r=d.prepare('SELECT * FROM research_groups WHERE id=?').get(id) as GroupRow|undefined; if(!r) throw new ResearchSpaceError('NOT_FOUND','课题组或实验室不存在'); return r; }
function meetingRow(id:string,d:Database.Database):MeetingRow { const r=d.prepare(`${meetingSelect} WHERE m.id=?`).get(id) as MeetingRow|undefined; if(!r) throw new ResearchSpaceError('NOT_FOUND','组会不存在'); return r; }
function admin(userId:string,d:Database.Database) { if(!isResearchAdmin(userId,d)) throw new ResearchSpaceError('FORBIDDEN','需要科研空间管理员权限'); }
export function validateMeetingDate(value:unknown,field:string):string|null { if(value==null||value==='')return null; const v=text(value,field,{max:10}); const parsed=new Date(`${v}T00:00:00.000Z`); if(!/^\d{4}-\d\d-\d\d$/.test(v)||Number.isNaN(parsed.valueOf())||parsed.toISOString().slice(0,10)!==v)throw validationError(`${field} 必须为 YYYY-MM-DD`,{field}); return v; }
export function validateMeetingTimezone(value:unknown):string {
 const v=text(value,'timezone',{required:true,max:100});
 try { meetingCalendarDate(v); } catch { throw validationError('timezone 必须为有效的 IANA 时区',{field:'timezone'}); }
 return v;
}
function date(value:unknown,field:string):string|null { return validateMeetingDate(value,field); }
function timezone(value:unknown):string { return validateMeetingTimezone(value); }
function time(value:unknown,field:string):string { const v=text(value,field,{required:true,max:5}); if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v))throw validationError(`${field} 必须为 HH:mm`,{field}); return v; }

export function listResearchGroups(query:{kind?:unknown;status?:unknown;q?:unknown;pagination:Pagination},userId:string,d:Database.Database=db){
 const isAdmin=isResearchAdmin(userId,d), where:string[]=[], params:unknown[]=[]; const status=queryText(query.status,'status');
 if(status){if(status!=='active'&&status!=='inactive')throw validationError('status 无效',{field:'status'});if(!isAdmin&&status!=='active')throw new ResearchSpaceError('FORBIDDEN','无权查看停用课题组');where.push('g.status=?');params.push(status)} else if(!isAdmin) where.push("g.status='active'");
 const kind=queryText(query.kind,'kind');if(kind){where.push('g.kind=?');params.push(enumValue(kind,'kind',GROUP_KINDS))}
 const q=queryText(query.q,'q');if(q){where.push("(g.name LIKE ? ESCAPE '\\' OR g.description LIKE ? ESCAPE '\\')");const s=`%${q.replace(/[\\%_]/g,'\\$&')}%`;params.push(s,s)}
 const clause=where.length?`WHERE ${where.join(' AND ')}`:''; const total=(d.prepare(`SELECT count(*) n FROM research_groups g ${clause}`).get(...params) as {n:number}).n;
 const rows=d.prepare(`SELECT g.* FROM research_groups g ${clause} ORDER BY g.sort_order,g.name LIMIT ? OFFSET ?`).all(...params,query.pagination.limit,query.pagination.offset) as GroupRow[];
 return buildPageResult(rows.map(r=>mapGroup(r,d)),total,query.pagination);
}
export function getResearchGroup(id:string,userId:string,d:Database.Database=db){const r=groupRow(id,d);if(r.status!=='active'&&!isResearchAdmin(userId,d))throw new ResearchSpaceError('NOT_FOUND','课题组或实验室不存在');return mapGroup(r,d)}
export function createResearchGroup(input:unknown,userId:string,d:Database.Database=db){admin(userId,d);const b=(input??{}) as Record<string,unknown>,kind=enumValue(b.kind,'kind',GROUP_KINDS),name=text(b.name,'name',{required:true,max:200}),description=text(b.description,'description',{max:5000}), ids=Array.isArray(b.professorIds)?b.professorIds.map((x,i)=>text(x,`professorIds[${i}]`,{required:true,max:100})):[];if(new Set(ids).size!==ids.length)throw validationError('professorIds 不能重复');const now=nowIso(),id=newId('group');try{const tx=d.transaction(()=>{d.prepare("INSERT INTO research_groups(id,kind,name,description,status,sort_order,version,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,?, 'active',?,1,?,?,?,?)").run(id,kind,name,description,integer(b.sortOrder,'sortOrder'),now,now,userId,userId);ids.forEach((pid,i)=>{if(!d.prepare('SELECT 1 FROM research_professors WHERE id=?').get(pid))throw new ResearchSpaceError('NOT_FOUND','导师不存在');d.prepare("INSERT INTO research_group_professors(group_id,professor_id,role,sort_order,created_at) VALUES(?,?,?, ?,?)").run(id,pid,i===0?'lead':'member',i,now)});});tx();}catch(e){if(e instanceof ResearchSpaceError)throw e;throw new ResearchSpaceError('VALIDATION_ERROR','课题组名称已存在',{cause:e})}return mapGroup(groupRow(id,d),d)}
export function updateResearchGroup(id:string,input:unknown,userId:string,d:Database.Database=db){admin(userId,d);const old=groupRow(id,d),b=(input??{}) as Record<string,unknown>;assertVersion(old.version,expectedVersion(b.expectedVersion));const name=b.name===undefined?old.name:text(b.name,'name',{required:true,max:200}),description=b.description===undefined?old.description:text(b.description,'description',{max:5000}),status=b.status===undefined?old.status:enumValue(b.status,'status',['active','inactive'] as const),now=nowIso();let ids:string[]|undefined;if(b.professorIds!==undefined){if(!Array.isArray(b.professorIds))throw validationError('professorIds 必须是数组');ids=b.professorIds.map((x,i)=>text(x,`professorIds[${i}]`,{required:true,max:100}));if(new Set(ids).size!==ids.length)throw validationError('professorIds 不能重复');}const tx=d.transaction(()=>{d.prepare('UPDATE research_groups SET name=?,description=?,status=?,version=version+1,updated_at=?,updated_by=? WHERE id=?').run(name,description,status,now,userId,id);if(ids){d.prepare('DELETE FROM research_group_professors WHERE group_id=?').run(id);ids.forEach((pid,i)=>{if(!d.prepare('SELECT 1 FROM research_professors WHERE id=?').get(pid))throw new ResearchSpaceError('NOT_FOUND','导师不存在');d.prepare("INSERT INTO research_group_professors(group_id,professor_id,role,sort_order,created_at) VALUES(?,?,?,?,?)").run(id,pid,i===0?'lead':'member',i,now)});}});tx();return mapGroup(groupRow(id,d),d)}
export function deactivateResearchGroup(id:string,userId:string,d:Database.Database=db){return updateResearchGroup(id,{status:'inactive'},userId,d)}

export function listMeetingSchedules(
  query: { professorId?: unknown; groupId?: unknown; weekday?: unknown; status?: unknown; pagination: Pagination },
  userId: string,
  d: Database.Database = db,
  view: 'public' | 'admin' = 'public',
) {
  const adminView = view === 'admin';
  if (adminView) admin(userId, d);
  const where: string[] = [];
  const params: unknown[] = [];
  if (!adminView) {
    const instant = new Date();
    d.function('research_meeting_is_unexpired', (timezone: string, validUntil: string | null) => {
      return meetingIsUnexpired(validUntil, timezone, instant) ? 1 : 0;
    });
    where.push("m.status='active' AND m.is_public=1 AND g.status='active' AND research_meeting_is_unexpired(m.timezone,m.valid_until)=1");
  }
  const status = queryText(query.status, 'status');
  if (status) {
    if (status !== 'active' && status !== 'inactive') throw validationError('status 无效', { field: 'status' });
    where.push('m.status=?');
    params.push(status);
  }
  const professorId = queryText(query.professorId, 'professorId');
  if (professorId) { where.push('m.professor_id=?'); params.push(professorId); }
  const groupId = queryText(query.groupId, 'groupId');
  if (groupId) { where.push('m.group_id=?'); params.push(groupId); }
  const weekday = queryText(query.weekday, 'weekday');
  if (weekday !== undefined) {
    if (!/^[1-7]$/.test(weekday)) throw validationError('weekday 必须是 1 到 7 的整数', { field: 'weekday' });
    where.push('m.weekday=?');
    params.push(Number(weekday));
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (d.prepare(`SELECT count(*) n FROM research_meeting_schedules m JOIN research_groups g ON g.id=m.group_id ${clause}`).get(...params) as { n: number }).n;
  const rows = d.prepare(`${meetingSelect} ${clause} ORDER BY m.weekday,m.start_time,m.sort_order,m.id LIMIT ? OFFSET ?`).all(...params, query.pagination.limit, query.pagination.offset) as MeetingRow[];
  return buildPageResult(rows.map((row)=>mapMeeting(row,userId,d)), total, query.pagination);
}
export function getMeetingSchedule(id:string,userId:string,d:Database.Database=db){const row=meetingRow(id,d);const visible=row.status==='active'&&row.group_status==='active'&&row.is_public&&meetingIsUnexpired(row.valid_until,row.timezone);if(!visible&&!isResearchAdministrator(userId,d)&&row.created_by!==userId)throw new ResearchSpaceError('NOT_FOUND','组会不存在');return mapMeeting(row,userId,d)}
function meetingInput(b:Record<string,unknown>,prior?:MeetingRow){const val=<T,>(key:string,f:()=>T,old:T|undefined):T=>b[key]===undefined?(old===undefined?f():old):f();const groupId=val('groupId',()=>text(b.groupId,'groupId',{required:true,max:100}),prior?.group_id), professorId=val('professorId',()=>optionalText(b.professorId,'professorId',100),prior?.professor_id??null);const weekday=val('weekday',()=>integer(b.weekday,'weekday'),prior?.weekday);if(weekday<1||weekday>7)throw validationError('weekday 必须在 1 到 7 之间');const startTime=val('startTime',()=>time(b.startTime,'startTime'),prior?.start_time),endTime=val('endTime',()=>time(b.endTime,'endTime'),prior?.end_time);if(startTime>=endTime)throw validationError('endTime 必须晚于 startTime');const mode=val('meetingMode',()=>enumValue(b.meetingMode,'meetingMode',MEETING_MODES),prior?.meeting_mode);const joinUrl=val('joinUrl',()=>httpUrl(b.joinUrl,'joinUrl'),prior?.join_url??null),meetingCode=val('meetingCode',()=>optionalText(b.meetingCode,'meetingCode',200),prior?.meeting_code??null);if(mode==='online'&&!joinUrl&&!meetingCode)throw validationError('线上组会必须提供会议号或加入链接');return {groupId,professorId,subgroupName:val('subgroupName',()=>text(b.subgroupName,'subgroupName',{max:200}),prior?.subgroup_name),topic:val('topic',()=>text(b.topic,'topic',{max:1000}),prior?.topic),weekday,startTime,endTime,timezone:val('timezone',()=>timezone(b.timezone),prior?.timezone??'Asia/Shanghai'),mode,location:val('location',()=>optionalText(b.location,'location',500),prior?.location??null),meetingCode,joinUrl,joinNote:val('joinNote',()=>text(b.joinNote,'joinNote',{max:2000}),prior?.join_note),audienceNote:val('audienceNote',()=>text(b.audienceNote,'audienceNote',{max:2000}),prior?.audience_note),validFrom:val('validFrom',()=>date(b.validFrom,'validFrom'),prior?.valid_from??null),validUntil:val('validUntil',()=>date(b.validUntil,'validUntil'),prior?.valid_until??null),isPublic:val('isPublic',()=>b.isPublic===undefined?true:typeof b.isPublic==='boolean'?b.isPublic:(()=>{throw validationError('isPublic 必须是布尔值')})(),Boolean(prior?.is_public)),status:val('status',()=>enumValue(b.status,'status',['active','inactive'] as const),prior?.status??'active'),sortOrder:val('sortOrder',()=>integer(b.sortOrder,'sortOrder'),0)};}
export function createMeetingSchedule(input:unknown,userId:string,d:Database.Database=db){if(!isMeetingPublisher(userId,d))throw new ResearchSpaceError('FORBIDDEN','Meeting publisher permission is required');const b=(input??{}) as Record<string,unknown>,v=meetingInput(b);groupRow(v.groupId,d);if(v.professorId&&!d.prepare('SELECT 1 FROM research_professors WHERE id=?').get(v.professorId))throw new ResearchSpaceError('NOT_FOUND','导师不存在');if(v.validFrom&&v.validUntil&&v.validFrom>v.validUntil)throw validationError('validUntil 不能早于 validFrom');const now=nowIso(),id=newId('meeting');d.prepare(`INSERT INTO research_meeting_schedules(id,group_id,professor_id,subgroup_name,topic,weekday,start_time,end_time,timezone,meeting_mode,location,meeting_code,join_url,join_note,audience_note,is_public,valid_from,valid_until,status,sort_order,version,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)`).run(id,v.groupId,v.professorId,v.subgroupName,v.topic,v.weekday,v.startTime,v.endTime,v.timezone,v.mode,v.location,v.meetingCode,v.joinUrl,v.joinNote,v.audienceNote,Number(v.isPublic),v.validFrom,v.validUntil,v.status,v.sortOrder,now,now,userId,userId);return mapMeeting(meetingRow(id,d),userId,d)}
export function updateMeetingSchedule(id:string,input:unknown,userId:string,d:Database.Database=db){const old=meetingRow(id,d);if(!isResearchAdministrator(userId,d)&&(!isMeetingPublisher(userId,d)||old.created_by!==userId))throw new ResearchSpaceError('FORBIDDEN','Only the meeting publisher or research admin may edit this meeting');const b=(input??{}) as Record<string,unknown>;assertVersion(old.version,expectedVersion(b.expectedVersion));const v=meetingInput(b,old);groupRow(v.groupId,d);if(v.professorId&&!d.prepare('SELECT 1 FROM research_professors WHERE id=?').get(v.professorId))throw new ResearchSpaceError('NOT_FOUND','导师不存在');if(v.validFrom&&v.validUntil&&v.validFrom>v.validUntil)throw validationError('validUntil 不能早于 validFrom');d.prepare(`UPDATE research_meeting_schedules SET group_id=?,professor_id=?,subgroup_name=?,topic=?,weekday=?,start_time=?,end_time=?,timezone=?,meeting_mode=?,location=?,meeting_code=?,join_url=?,join_note=?,audience_note=?,is_public=?,valid_from=?,valid_until=?,status=?,sort_order=?,version=version+1,updated_at=?,updated_by=? WHERE id=?`).run(v.groupId,v.professorId,v.subgroupName,v.topic,v.weekday,v.startTime,v.endTime,v.timezone,v.mode,v.location,v.meetingCode,v.joinUrl,v.joinNote,v.audienceNote,Number(v.isPublic),v.validFrom,v.validUntil,v.status,v.sortOrder,nowIso(),userId,id);return mapMeeting(meetingRow(id,d),userId,d)}
export function deactivateMeetingSchedule(id:string,userId:string,d:Database.Database=db,expectedVersion?:unknown){
  const current=meetingRow(id,d);
  return updateMeetingSchedule(id,{status:'inactive',expectedVersion:expectedVersion??current.version},userId,d);
}
