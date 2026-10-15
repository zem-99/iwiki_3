import type { Experience, HeritageData, HeritageDocument, HeritageState, MemberStats, Role, NewEvaluation } from './types';

export function canReadExperience(experience:Experience,role:Role,currentMemberId:string):boolean {
  return experience.visibility==='public'||(role==='student'&&experience.memberId===currentMemberId)||(role==='teacher'&&experience.visibility==='teacher');
}
export function visibleExperiences(state:HeritageState,memberId:string):Experience[] {
  return state.experiences.filter(e=>e.memberId===memberId&&canReadExperience(e,state.role,state.currentMemberId)).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
}
export function canReadDocument(state:HeritageState,doc:HeritageDocument):boolean {
  const owner=state.role==='student'&&doc.authorId===state.currentMemberId;
  const experience=doc.experienceId?state.experiences.find(e=>e.id===doc.experienceId):undefined;
  if(doc.experienceId&&!experience) return false;
  if(experience?.visibility==='private') return owner;
  if(experience?.visibility==='teacher') return owner||state.role==='teacher';
  return owner||doc.shared;
}
export function visibleDocuments(state:HeritageState,memberId:string):HeritageDocument[] {
  return state.documents.filter(d=>d.authorId===memberId&&canReadDocument(state,d)).sort((a,b)=>b.date.localeCompare(a.date));
}
export function memberStats(state:HeritageState,memberId:string):MemberStats {
  const experiences=visibleExperiences(state,memberId),documents=visibleDocuments(state,memberId);
  const projectIds=new Set([...experiences.map(e=>e.projectId),...documents.map(d=>d.projectId)].filter((id):id is string=>!!id));
  return {experiences:experiences.length,documents:documents.length,projects:projectIds.size,reflections:experiences.filter(e=>e.reflection.trim()).length,leads:experiences.filter(e=>/负责|主持|协调|召集|主编/.test(e.role)).length};
}
export function validateEvaluation(input:NewEvaluation,data:HeritageData):void {
  if(!data.members.some(m=>m.id===input.memberId&&m.fictional)) throw new Error('参考名单不支持评价，请选择虚构场景中的成员。');
  if(!Array.isArray(input.scores)||input.scores.length!==5||input.scores.some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0||n>20)) throw new Error('请完整填写五个维度，每项须为 0–20 分。');
  if(typeof input.comment!=='string'||!input.comment.trim()) throw new Error('请填写具体评语。');
  if(typeof input.period!=='string'||!input.period.trim()) throw new Error('请选择考核周期。');
  if(typeof input.teacher!=='string'||!input.teacher.trim()) throw new Error('请填写评价教师。');
}
/** Future-scenario calendar: records are dated in 2028, never with the real today. */
export const SCENARIO_YEAR=2028;
export function scenarioToday(now:Date=new Date()):string {
  return `${SCENARIO_YEAR}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
}
const object=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const text=(v:unknown):v is string=>typeof v==='string';
const strings=(v:unknown):v is string[]=>Array.isArray(v)&&v.every(text);
const nonempty=(v:unknown):v is string=>text(v)&&!!v.trim();
export const isDate=(v:unknown):v is string=>text(v)&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(`${v}T00:00:00Z`))&&new Date(`${v}T00:00:00Z`).toISOString().slice(0,10)===v;
const optionalText=(o:Record<string,unknown>,k:string)=>o[k]===undefined||text(o[k]);
const fields=(o:Record<string,unknown>,keys:string[])=>keys.every(k=>text(o[k]));
const onlyKeys=(o:Record<string,unknown>,keys:string[])=>Object.keys(o).every(k=>keys.includes(k));
const list=(v:unknown,validate:(o:Record<string,unknown>)=>boolean)=>Array.isArray(v)&&v.every(x=>object(x)&&validate(x))&&new Set(v.map(x=>x.id)).size===v.length;
/** Validate the entire saved graph before exposing browser data to views. */
export function isHeritageState(value:unknown):value is HeritageState {
  if(!object(value)||!['student','teacher','visitor'].includes(String(value.role))||!text(value.currentMemberId)||!text(value.storageError)) return false;
  if(!onlyKeys(value,['members','departments','projects','activities','experiences','documents','categories','evaluations','role','currentMemberId','storageError'])) return false;
  if(!list(value.members,m=>onlyKeys(m,['id','name','departmentId','title','college','campus','joined','bio','quote','avatarColor','projectIds','fictional','years','history'])&&nonempty(m.id)&&fields(m,['name','departmentId','title','college','campus','joined','bio','quote','avatarColor'])&&strings(m.projectIds)&&typeof m.fictional==='boolean'&&Array.isArray(m.years)&&m.years.every(y=>Number.isInteger(y)&&y>=2000&&y<=2100)&&Array.isArray(m.history)&&m.history.every(h=>object(h)&&Number.isInteger(h.year)&&text(h.title)))) return false;
  if(!list(value.departments,d=>nonempty(d.id)&&fields(d,['name','description','color']))||!list(value.categories,c=>nonempty(c.id)&&fields(c,['name','description','color']))) return false;
  if(!list(value.projects,p=>nonempty(p.id)&&fields(p,['name','tagline','domain','summary','stage','accent'])&&strings(p.memberIds)&&strings(p.documentIds)&&Array.isArray(p.milestones)&&p.milestones.every(m=>object(m)&&isDate(m.date)&&fields(m,['title','detail'])))) return false;
  if(!list(value.activities,a=>nonempty(a.id)&&text(a.title)&&isDate(a.date)&&strings(a.memberIds)&&optionalText(a,'projectId'))) return false;
  if(!list(value.experiences,e=>onlyKeys(e,['id','memberId','title','date','kind','role','content','result','reflection','visibility','documentIds','activityId','projectId'])&&nonempty(e.id)&&fields(e,['memberId','title','kind','role','content','result','reflection'])&&isDate(e.date)&&['public','teacher','private'].includes(String(e.visibility))&&strings(e.documentIds)&&optionalText(e,'projectId')&&optionalText(e,'activityId'))) return false;
  if(!list(value.documents,d=>onlyKeys(d,['id','title','categoryId','format','summary','authorId','date','projectId','experienceId','tags','content','shared','accent','fileKey','fileName','mimeType','size'])&&nonempty(d.id)&&fields(d,['title','categoryId','format','summary','authorId','accent'])&&isDate(d.date)&&strings(d.tags)&&strings(d.content)&&typeof d.shared==='boolean'&&['projectId','experienceId','fileKey','fileName','mimeType'].every(k=>optionalText(d,k))&&(d.size===undefined||(typeof d.size==='number'&&Number.isInteger(d.size)&&d.size>=0&&d.size<=20*1024*1024)))) return false;
  if(!list(value.evaluations,e=>onlyKeys(e,['id','memberId','period','scores','comment','teacher','date'])&&nonempty(e.id)&&fields(e,['memberId','period','comment','teacher'])&&isDate(e.date)&&Array.isArray(e.scores)&&e.scores.length===5&&e.scores.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=20)&&nonempty(e.comment)&&nonempty(e.period))) return false;
  const data=value as unknown as HeritageState;
  const member=(id:string)=>data.members.find(m=>m.id===id),project=(id:string)=>data.projects.find(p=>p.id===id),document=(id:string)=>data.documents.find(d=>d.id===id),experience=(id:string)=>data.experiences.find(e=>e.id===id);
  if(!member(data.currentMemberId)?.fictional) return false;
  if(!data.members.every(m=>m.projectIds.every(id=>!!project(id))&&(m.fictional?data.departments.some(d=>d.id===m.departmentId):m.departmentId==='roster'&&m.title===''&&m.joined===''&&m.bio===''&&m.quote===''&&m.projectIds.length===0&&m.history.length===0&&m.years.length===1&&m.years[0]===2026))) return false;
  if(!data.projects.every(p=>p.memberIds.every(id=>member(id)?.fictional)&&p.documentIds.every(id=>document(id)?.projectId===p.id))) return false;
  if(!data.activities.every(a=>a.memberIds.every(id=>member(id)?.fictional)&&(!a.projectId||!!project(a.projectId)))) return false;
  if(!data.experiences.every(e=>member(e.memberId)?.fictional&&(!e.projectId||!!project(e.projectId))&&(!e.activityId||data.activities.some(a=>a.id===e.activityId))&&e.documentIds.every(id=>document(id)?.authorId===e.memberId))) return false;
  if(!data.documents.every(d=>member(d.authorId)?.fictional&&data.categories.some(c=>c.id===d.categoryId)&&(!d.projectId||!!project(d.projectId))&&(!d.experienceId||experience(d.experienceId)?.memberId===d.authorId))) return false;
  if(!data.evaluations.every(e=>member(e.memberId)?.fictional)) return false;
  return new Set(data.evaluations.map(e=>`${e.memberId}\u0000${e.period}`)).size===data.evaluations.length;
}
