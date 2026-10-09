import type Database from 'better-sqlite3';
import { nanoid } from 'nanoid';
import { db } from '../../db/init.js';
import { ResearchSpaceError } from './errors.js';
import { insertDomainEvent } from './projects-competitions-common.js';
import { assertResearchScopedPage } from './page-bindings.js';
import { validateMeetingDate, validateMeetingTimezone } from './meetings.js';

type Row = Record<string, unknown>;
type Kind = 'professors'|'directions'|'groups'|'meetings'|'competitions'|'activities'|'projects'|'recruitments'|'teamPosts'|'knowledgeRefs';
type Envelope = Row & { schemaVersion: 1; sourceSystem: string };
const table: Record<Kind,string> = { professors:'research_professors',directions:'research_directions',groups:'research_groups',meetings:'research_meeting_schedules',competitions:'research_competitions',activities:'research_activities',projects:'research_projects',recruitments:'research_recruitments',teamPosts:'research_team_posts',knowledgeRefs:'research_knowledge_refs' };
const field: Record<Kind,Record<string,string>> = {
  professors:{userId:'user_id',name:'name',title:'title',organization:'organization',avatarUrl:'avatar_url',profileSummary:'profile_summary',homepageUrl:'homepage_url',contactSummary:'contact_summary',status:'status',sortOrder:'sort_order'},
  directions:{name:'name',plainDescription:'plain_description',undergraduateWork:'undergraduate_work',prerequisites:'prerequisites',keywords:'keywords_json',isFeatured:'is_featured',isEnabled:'is_enabled',sortOrder:'sort_order'},
  groups:{kind:'kind',name:'name',description:'description',status:'status',sortOrder:'sort_order'},
  meetings:{subgroupName:'subgroup_name',topic:'topic',weekday:'weekday',startTime:'start_time',endTime:'end_time',timezone:'timezone',meetingMode:'meeting_mode',location:'location',meetingCode:'meeting_code',joinUrl:'join_url',joinNote:'join_note',audienceNote:'audience_note',isPublic:'is_public',validFrom:'valid_from',validUntil:'valid_until',status:'status',sortOrder:'sort_order'},
  competitions:{name:'name',category:'category',summary:'summary',typicalSchedule:'typical_schedule',bonusInfo:'bonus_info',details:'details',officialUrl:'official_url',isFeatured:'is_featured',status:'status',sortOrder:'sort_order'},
  activities:{title:'title',activityType:'activity_type',sourceName:'source_name',summary:'summary',details:'details',detailUrl:'detail_url',pageId:'page_id',startsAt:'starts_at',endsAt:'ends_at',status:'status',publishedAt:'published_at',sortOrder:'sort_order'},
  projects:{title:'title',summary:'summary',details:'details',status:'status',startsOn:'starts_on',endsOn:'ends_on',detailUrl:'detail_url',pageId:'page_id',sortOrder:'sort_order'},
  recruitments:{title:'title',summary:'summary',details:'details',requirements:'requirements',contact:'contact',neededRoles:'needed_roles_json',deadlineAt:'deadline_at',status:'status',publishedAt:'published_at',endedAt:'ended_at',withdrawnAt:'withdrawn_at'},
  teamPosts:{targetType:'target_type',title:'title',summary:'summary',initiatorGrade:'initiator_grade',contact:'contact',status:'status',expiresAt:'expires_at'},
  knowledgeRefs:{refType:'ref_type',refKey:'ref_key',label:'label',definition:'definition',targetKind:'target_kind',targetDocumentId:'target_document_id',targetRoute:'target_route',isEnabled:'is_enabled'},
};
const listName = (k:Kind) => k;
const joinNames = ['professorDirections','groupProfessors','projectProfessors'] as const;
const hasOwn=(o:Row,k:string)=>Object.prototype.hasOwnProperty.call(o,k);
const object=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
const withPath=<T>(path:string,action:()=>T):T=>{try{return action()}catch(e){const wrapped=new Error(e instanceof Error?e.message:'Import row failed');Object.assign(wrapped,{importPath:path});throw wrapped;}};
const required:Record<Kind,string[]>={professors:['name'],directions:['name'],groups:['kind','name'],meetings:['group','weekday','startTime','endTime','meetingMode'],competitions:['name'],activities:['title','activityType'],projects:['title'],recruitments:['professor','title'],teamPosts:['targetType','title'],knowledgeRefs:['refType','refKey','label']};
const key=(v:unknown,path:string):string=>{if(typeof v!=='string'||!v.trim()||v.trim().length>200)throw Error(`${path} must be a non-empty string (max 200)`);return v.trim()};
// Match SQLite's default BINARY text order. localeCompare() can order mixed-case
// nanoid values differently, making an unchanged join set look modified.
const binaryCompare=(a:unknown,b:unknown):number=>{const left=String(a),right=String(b);return left===right?0:left<right?-1:1;};

/** CSV is a row envelope: entity,externalKey,record. record is a JSON object. */
export function csvToEnvelope(csv:string,sourceSystem:string):Envelope {
  const rows:string[][]=[];let row:string[]=[],cell='',quoted=false;
  for(let i=0;i<csv.length;i++){const c=csv[i]!;if(quoted){if(c==='"'&&csv[i+1]==='"'){cell+='"';i++;}else if(c==='"')quoted=false;else cell+=c;}else if(c==='"'&&!cell)quoted=true;else if(c===','){row.push(cell);cell='';}else if(c==='\n'){row.push(cell.replace(/\r$/,''));rows.push(row);row=[];cell='';}else cell+=c;}
  if(quoted)throw Error('CSV has an unterminated quoted field');if(cell||row.length){row.push(cell.replace(/\r$/,''));rows.push(row);}if(!rows.length)return {schemaVersion:1,sourceSystem};
  const headers=rows.shift()!.map(x=>x.trim());if(headers.join(',')!=='entity,externalKey,record')throw Error('CSV headers must be entity,externalKey,record');
  const result:Envelope={schemaVersion:1,sourceSystem};
  for(const [i,r] of rows.entries()){if(!r.some(Boolean))continue;if(r.length!==3)throw Error(`CSV row ${i+2} must have 3 cells`);const kind=r[0] as Kind|typeof joinNames[number];if(!(kind in table)&&!joinNames.includes(kind as typeof joinNames[number]))throw Error(`CSV row ${i+2} has unsupported entity`);let value:unknown;try{value=JSON.parse(r[2]!)}catch{throw Error(`CSV row ${i+2} record must be JSON`)}if(!object(value))throw Error(`CSV row ${i+2} record must be an object`);((result[kind] as Row[]|undefined)??=[]).push({...value,...(kind in table?{externalKey:r[1]}:{})});}
  return result;
}

function validate(input:unknown,errors:Array<{path:string;message:string}>):Envelope {
  if(!object(input)||input.schemaVersion!==1)throw Error('schemaVersion must be 1');
  const sourceSystem=key(input.sourceSystem,'sourceSystem');if(sourceSystem.length>100)throw Error('sourceSystem cannot exceed 100 characters');
  for(const k of [...Object.keys(table),...joinNames])if(input[k]!==undefined&&!Array.isArray(input[k]))throw Error(`${k} must be an array`);
  for(const kind of Object.keys(table) as Kind[]){const seen=new Set<string>();for(const [i,r] of ((input[kind] as unknown[]|undefined)??[]).entries()){const path=`${kind}[${i}]`;if(!object(r)){errors.push({path,message:'must be an object'});continue;}try{const external=key(r.externalKey,`${path}.externalKey`);if(seen.has(external))errors.push({path:`${path}.externalKey`,message:'is duplicated'});seen.add(external);}catch(e){errors.push({path:`${path}.externalKey`,message:e instanceof Error?e.message:'is invalid'});}for(const f of required[kind])if(r[f]===undefined||r[f]===null||r[f]==='')errors.push({path:`${path}.${f}`,message:'is required'});if(kind==='teamPosts'&&r.neededRoles!==undefined){if(!Array.isArray(r.neededRoles))errors.push({path:`${path}.neededRoles`,message:'must be an array'});else r.neededRoles.forEach((role,j)=>{if(!object(role)||typeof role.key!=='string'||!role.key.trim()||typeof role.label!=='string'||!role.label.trim())errors.push({path:`${path}.neededRoles[${j}]`,message:'key and label are required'});});}}}
  return {...input,schemaVersion:1,sourceSystem} as Envelope;
}

export interface ImportResult {runId:string;dryRun:boolean;status:'succeeded'|'failed';summary:{create:number;update:number;unchanged:number;error:number};errors:Array<{path:string;message:string}>}
export function importEnvelope(input:unknown,actor:string,dryRun=true,database:Database.Database=db):ImportResult {
  const runId=`import_${nanoid(18)}`,createdAt=new Date().toISOString(),errors:Array<{path:string;message:string}>=[];
  const summary={create:0,update:0,unchanged:0,error:0};let source='invalid',schemaVersion=1;
  let env:Envelope|undefined;
  try{
    env=validate(input,errors);source=env.sourceSystem;schemaVersion=env.schemaVersion;
    for(const [i,row] of ((env.meetings as Row[]|undefined)??[]).entries()){
      const path=`meetings[${i}]`;
      const prior=database.prepare('SELECT * FROM research_meeting_schedules WHERE source_system=? AND external_key=?').get(source,String(row.externalKey)) as Row|undefined;
      try{
        const timezoneValue=hasOwn(row,'timezone')?row.timezone:prior?.timezone??'Asia/Shanghai';
        const addError=(field:string,validate:()=>unknown)=>{try{validate();}catch(e){errors.push({path:`${path}.${field}`,message:e instanceof Error?e.message:'is invalid'});}};
        addError('timezone',()=>validateMeetingTimezone(timezoneValue));
        const validFrom=hasOwn(row,'validFrom')?row.validFrom:prior?.valid_from;
        const validUntil=hasOwn(row,'validUntil')?row.validUntil:prior?.valid_until;
        const parseDate=(field:string,value:unknown):string|null|undefined=>{try{return validateMeetingDate(value,field);}catch(e){errors.push({path:`${path}.${field}`,message:e instanceof Error?e.message:'is invalid'});return undefined;}};
        const from=parseDate('validFrom',validFrom);
        const until=parseDate('validUntil',validUntil);
        if(typeof from==='string'&&typeof until==='string'&&from>until)errors.push({path:`${path}.validUntil`,message:'validUntil cannot precede validFrom'});
      }catch(e){
        const field=e instanceof ResearchSpaceError&&typeof e.details?.field==='string'?e.details.field:undefined;
        errors.push({path:field?`${path}.${field}`:path,message:e instanceof Error?e.message:'is invalid'});
      }
    }
    for(const [i,row] of ((env.activities as Row[]|undefined)??[]).entries()){
      const prior=database.prepare('SELECT page_id,status FROM research_activities WHERE source_system=? AND external_key=?').get(source,String(row.externalKey)) as {page_id:string|null;status:string}|undefined;
      const pageId=row.pageId===undefined?prior?.page_id:row.pageId;
      const status=String(row.status??prior?.status??'draft');
      if(status==='published'&&(typeof pageId!=='string'||!pageId.trim())) errors.push({path:`activities[${i}].pageId`,message:'published activity requires a bound public universal document pageId'});
      else if(pageId!=null)try{assertResearchScopedPage(String(pageId),database);}catch(e){errors.push({path:`activities[${i}].pageId`,message:e instanceof Error?e.message:'must reference the configured research Space'});}
    }
    for(const [i,row] of ((env.projects as Row[]|undefined)??[]).entries()) if(row.pageId!=null)try{assertResearchScopedPage(String(row.pageId),database);}catch(e){errors.push({path:`projects[${i}].pageId`,message:e instanceof Error?e.message:'must reference the configured research Space'});}
  }catch(e){errors.push({path:'$',message:e instanceof Error?e.message:'Invalid envelope'});}
  if(env){
    const operations:Array<{kind:Kind;row:Row;path:string;external:string;id:string;prior?:Row;values:Array<[string,unknown]>}>=[];
    const ids=new Map<string,string>();
    for(const kind of Object.keys(table) as Kind[]){for(const [i,row] of ((env[kind] as Row[]|undefined)??[]).entries()){
      const path=`${kind}[${i}]`,external=String(row.externalKey);const prior=database.prepare(`SELECT * FROM ${table[kind]} WHERE source_system=? AND external_key=?`).get(source,external) as Row|undefined;
      const id=String(prior?.id??`imp_${nanoid(18)}`);ids.set(`${kind}\0${external}`,id);
      const values:Array<[string,unknown]>=[];
      for(const [prop,col] of Object.entries(field[kind]))if(hasOwn(row,prop)){let value=row[prop];if((col==='keywords_json'||col==='needed_roles_json')&&Array.isArray(value))value=JSON.stringify(value);if(typeof value==='boolean')value=Number(value);values.push([col,value]);}
      const importedStatus=String(row.status??prior?.status??'');
      if(kind==='recruitments'){if(importedStatus==='published'&&!hasOwn(row,'publishedAt')&&!prior?.published_at)values.push(['published_at',createdAt]);if(importedStatus==='ended'&&!hasOwn(row,'endedAt')&&!prior?.ended_at)values.push(['ended_at',createdAt]);if(importedStatus==='withdrawn'&&!hasOwn(row,'withdrawnAt')&&!prior?.withdrawn_at)values.push(['withdrawn_at',createdAt]);}
      if(kind==='activities'&&importedStatus==='published'&&!hasOwn(row,'publishedAt')&&!prior?.published_at)values.push(['published_at',createdAt]);
      values.push(['source_system',source],['external_key',external],['updated_by',actor]);
      operations.push({kind,row,path,external,id,prior,values});
    }}
    const resolve=(kind:Kind,value:unknown,path:string):string=>{const k=key(value,path),local=ids.get(`${kind}\0${k}`);if(local)return local;const found=database.prepare(`SELECT id FROM ${table[kind]} WHERE source_system=? AND external_key=?`).get(source,k) as {id:string}|undefined;if(!found)throw Error(`${path} references unknown ${kind} externalKey "${k}"`);return found.id;};
    const associations:Array<{name:string;left:string;right:string;leftId:string;rightId:string;attrs:Row;path:string}>=[];
    const assocSpecs=[['professorDirections','professors','professor','directions','direction','professor_id','direction_id'],['groupProfessors','groups','group','professors','professor','group_id','professor_id'],['projectProfessors','projects','project','professors','professor','project_id','professor_id']] as const;
    for(const [name,left,leftProp,right,rightProp,leftCol,rightCol] of assocSpecs){for(const [i,r] of ((env[name] as Row[]|undefined)??[]).entries()){try{if(!object(r))throw Error('must be an object');const leftId=resolve(left,r[leftProp],`${name}[${i}].${leftProp}`),rightId=resolve(right,r[rightProp],`${name}[${i}].${rightProp}`);associations.push({name,left:leftCol,right:rightCol,leftId,rightId,attrs:r,path:`${name}[${i}]`});}catch(e){errors.push({path:`${name}[${i}]`,message:e instanceof Error?e.message:'Invalid association'});}}}
    const fkOps:Array<{op:typeof operations[number];values:Array<[string,unknown]>}>=[];
    for(const op of operations){try{const x=op.row,v:[string,unknown][]=[];if(op.kind==='meetings'){v.push(['group_id',resolve('groups',x.group,`${op.path}.group`)]);if(x.professor!=null)v.push(['professor_id',resolve('professors',x.professor,`${op.path}.professor`)]);}if(op.kind==='recruitments'){v.push(['professor_id',resolve('professors',x.professor,`${op.path}.professor`)]);if(x.project!=null)v.push(['project_id',resolve('projects',x.project,`${op.path}.project`)]);if(x.competition!=null)v.push(['competition_id',resolve('competitions',x.competition,`${op.path}.competition`)]);}if(op.kind==='teamPosts'){if(x.targetType==='project')v.push(['project_id',resolve('projects',x.target,`${op.path}.target`)]);else if(x.targetType==='competition')v.push(['competition_id',resolve('competitions',x.target,`${op.path}.target`)]);else if(x.targetType!=='other')throw Error(`${op.path}.targetType must be project, competition, or other`);}fkOps.push({op,values:v});}catch(e){errors.push({path:op.path,message:e instanceof Error?e.message:'Invalid reference'});}}
    for(const a of associations){const fields=a.name==='professorDirections'?['is_primary','sort_order']:['role','sort_order'];const vals=a.name==='professorDirections'?[Number(a.attrs.isPrimary??false),Number(a.attrs.sortOrder??0)]:[a.attrs.role??'member',Number(a.attrs.sortOrder??0)];a.attrs._fields=fields;a.attrs._values=vals;}
    const relationChanges=new Map<Kind,Set<string>>();
    const markRelation=(kind:Kind,id:string)=>{const changed=relationChanges.get(kind)??new Set<string>();changed.add(id);relationChanges.set(kind,changed);};
    const joinSpecs=[
      {name:'professorDirections',kind:'professors' as Kind,table:'research_professor_directions',owner:'professor_id',target:'direction_id',attrs:['is_primary','sort_order']},
      {name:'groupProfessors',kind:'groups' as Kind,table:'research_group_professors',owner:'group_id',target:'professor_id',attrs:['role','sort_order']},
      {name:'projectProfessors',kind:'projects' as Kind,table:'research_project_professors',owner:'project_id',target:'professor_id',attrs:['role','sort_order']},
    ];
    for(const spec of joinSpecs)if(hasOwn(env,spec.name))for(const op of operations.filter(x=>x.kind===spec.kind)){const before=database.prepare(`SELECT ${spec.target},${spec.attrs.join(',')} FROM ${spec.table} WHERE ${spec.owner}=? ORDER BY ${spec.target},${spec.attrs.join(',')}`).all(op.id) as Row[];const after=associations.filter(a=>a.name===spec.name&&a.leftId===op.id).map(a=>[a.rightId,...a.attrs._values as unknown[]]).sort((a,b)=>binaryCompare(a[0],b[0])||binaryCompare(a[1],b[1])||Number(a[2])-Number(b[2]));const current=before.map(r=>[r[spec.target],...spec.attrs.map(c=>r[c])]);if(JSON.stringify(current)!==JSON.stringify(after))markRelation(spec.kind,op.id);}
    for(const op of operations.filter(x=>x.kind==='teamPosts'&&hasOwn(x.row,'neededRoles'))){const before=database.prepare('SELECT role_key,label,sort_order FROM research_team_post_roles WHERE team_post_id=? ORDER BY role_key').all(op.id) as Row[];const after=(op.row.neededRoles as Row[]).map((r,i)=>[String(r.key).trim(),String(r.label).trim(),Number(r.sortOrder??i)]).sort((a,b)=>binaryCompare(a[0],b[0]));const current=before.map(r=>[r.role_key,r.label,r.sort_order]);if(JSON.stringify(current)!==JSON.stringify(after))markRelation('teamPosts',op.id);}
    for(const op of operations.filter(x=>x.kind==='projects')){const projectId=op.id;const planned=hasOwn(env,'projectProfessors')?associations.filter(a=>a.name==='projectProfessors'&&a.leftId===projectId).map(a=>String(a.attrs.role??'member')):(database.prepare('SELECT role FROM research_project_professors WHERE project_id=?').all(projectId) as Array<{role:string}>).map(a=>a.role);if(planned.length===0||planned.filter(r=>r==='lead').length!==1)errors.push({path:`${op.path}.professors`,message:'project must have exactly one lead professor'});}
    for(const op of operations){if(!op.prior)summary.create++;else{const refs=fkOps.find(x=>x.op===op)?.values??[],entries=[...new Map([...op.values,...refs])];if(entries.some(([c,v])=>!['source_system','external_key','updated_by'].includes(c)&&op.prior![c]!==v)||relationChanges.get(op.kind)?.has(op.id))summary.update++;else summary.unchanged++;}}
    if(!errors.length){
      try{
        const apply=database.transaction(()=>{
          // Replace joins only for imported parents and only when the envelope explicitly includes that join array.
          const replaceParent=(join:string,kind:Kind,left:string,leftCol:string)=>{if(!hasOwn(env!,join))return;const del=database.prepare(`DELETE FROM ${left} WHERE ${leftCol}=?`);for(const row of ((env![kind] as Row[]|undefined)??[]))del.run(ids.get(`${kind}\0${row.externalKey}`));};
          replaceParent('professorDirections','professors','research_professor_directions','professor_id');replaceParent('groupProfessors','groups','research_group_professors','group_id');replaceParent('projectProfessors','projects','research_project_professors','project_id');
          for(const {op,values:refs} of fkOps){const all=new Map([...op.values,...refs]);const now=new Date().toISOString();const entries=[...all];
            if(!op.prior){const vals=new Map<string,unknown>([['id',op.id],...entries,['version',1],['created_at',now],['updated_at',now],['created_by',actor]]);const cols=[...vals.keys()];withPath(op.path,()=>database.prepare(`INSERT INTO ${table[op.kind]} (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')})`).run(...[...vals.values()]));}
            else {const changes=entries.filter(([c,v])=>!['source_system','external_key','updated_by'].includes(c)&&op.prior![c]!==v),relationChanged=relationChanges.get(op.kind)?.has(op.id)??false;if(changes.length||relationChanged)withPath(op.path,()=>database.prepare(`UPDATE ${table[op.kind]} SET ${[...changes.map(([c])=>`${c}=?`),'updated_by=?','updated_at=?','version=version+1'].join(',')} WHERE id=?`).run(...changes.map(x=>x[1]),actor,now,op.id));}
          }
          const now=new Date().toISOString();for(const a of associations){const cols=[a.left,a.right,...a.attrs._fields as string[],'created_at'];const vals=[a.leftId,a.rightId,...a.attrs._values as unknown[],now];const updates=(a.attrs._fields as string[]).map(c=>`${c}=excluded.${c}`).join(',');withPath(a.path,()=>database.prepare(`INSERT INTO ${a.name==='professorDirections'?'research_professor_directions':a.name==='groupProfessors'?'research_group_professors':'research_project_professors'} (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')}) ON CONFLICT(${a.left},${a.right}) DO UPDATE SET ${updates}`).run(...vals));}
          for(const op of operations.filter(x=>x.kind==='teamPosts'&&hasOwn(x.row,'neededRoles'))){withPath(`${op.path}.neededRoles`,()=>{database.prepare('DELETE FROM research_team_post_roles WHERE team_post_id=?').run(op.id);for(const [i,r] of (op.row.neededRoles as Row[]).entries())database.prepare('INSERT INTO research_team_post_roles(team_post_id,role_key,label,sort_order) VALUES(?,?,?,?)').run(op.id,String(r.key).trim(),String(r.label).trim(),Number(r.sortOrder??i));});}
          // Published Recruitment/project changes enter the same outbox contract as normal writes.
          for(const {op,values:refs} of fkOps){
            const before=String(op.prior?.status??'');const after=String(op.row.status??before);const changed=!op.prior||op.values.some(([c,v])=>!['source_system','external_key','updated_by'].includes(c)&&op.prior![c]!==v)||refs.some(([c,v])=>op.prior?.[c]!==v)||relationChanges.get(op.kind)?.has(op.id);const version=Number(op.prior?.version??0)+(changed?1:0);
            if(op.kind==='recruitments'&&after==='published'&&(before!=='published'||changed))insertDomainEvent({eventType:before==='published'?'recruitment.updated':'recruitment.published',aggregateType:'recruitment',aggregateId:op.id,aggregateVersion:version,professorId:String(refs.find(x=>x[0]==='professor_id')![1]),operation:before==='published'?'update':'publish',occurredAt:now},database);
            if(op.kind==='projects'&&(after!==before||(after==='active'&&changed))){const eventType=after==='active'?(before==='active'?'project.updated':'project.activated'):after==='completed'?'project.completed':after==='cancelled'?'project.cancelled':null;if(eventType){const professors=database.prepare('SELECT professor_id FROM research_project_professors WHERE project_id=?').all(op.id) as Array<{professor_id:string}>;for(const p of professors)insertDomainEvent({eventType,aggregateType:'project',aggregateId:op.id,aggregateVersion:version,professorId:p.professor_id,operation:op.prior?'update':'create',occurredAt:now},database);}}
          }
          if(dryRun)throw new Error('__IMPORT_DRY_RUN_ROLLBACK__');
        });
        try{apply()}catch(e){if(!(dryRun&&e instanceof Error&&e.message==='__IMPORT_DRY_RUN_ROLLBACK__'))throw e;}
      }catch(e){const path=e&&typeof e==='object'&&'importPath'in e?String((e as {importPath:unknown}).importPath):'$';errors.push({path,message:e instanceof Error?e.message:'Import transaction failed'});}
    }
  }
  summary.error=errors.length;const result:ImportResult={runId,dryRun,status:errors.length?'failed':'succeeded',summary,errors};
  database.prepare('INSERT INTO research_import_runs(id,source_system,schema_version,dry_run,status,summary_json,error_json,created_by,created_at,finished_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(runId,source,schemaVersion,Number(dryRun),result.status,JSON.stringify(summary),errors.length?JSON.stringify(errors):null,actor,createdAt,new Date().toISOString());
  return result;
}

export function getImportRun(id:string,database:Database.Database=db){const r=database.prepare('SELECT * FROM research_import_runs WHERE id=?').get(id) as Row|undefined;if(!r)throw new ResearchSpaceError('NOT_FOUND','导入记录不存在');return {runId:r.id,sourceSystem:r.source_system,schemaVersion:r.schema_version,dryRun:Boolean(r.dry_run),status:r.status,summary:JSON.parse(String(r.summary_json)),errors:r.error_json?JSON.parse(String(r.error_json)):[],createdAt:r.created_at,finishedAt:r.finished_at};}
