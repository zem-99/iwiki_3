import { reactive } from 'vue';
import { seed } from './data';
import { canReadDocument, isDate, isHeritageState, memberStats, scenarioToday, validateEvaluation, visibleDocuments, visibleExperiences } from './model';
import type { BlueHubStore, HeritageState, NewExperience, NewDocument, Role } from './types';
export const BLUEHUB_STORAGE_KEY='iwiki-bluehub-v1';
export interface BlueHubStorage { getItem(key:string):string|null; setItem(key:string,value:string):void }
const clone=<T>(data:T):T=>JSON.parse(JSON.stringify(data));
const fresh=():HeritageState=>({...clone(seed),role:'student',currentMemberId:'lin',storageError:''});
const id=(prefix:string)=>`${prefix}-${globalThis.crypto?.randomUUID?.()??`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`;
function browserStorage():BlueHubStorage|null { try { return typeof window==='undefined'?null:window.localStorage; } catch { return {getItem(){throw new Error('blocked');},setItem(){throw new Error('blocked');}}; } }
export function createBlueHubStore(storage:BlueHubStorage|null=browserStorage()):BlueHubStore {
  let initial=fresh();
  try { const saved=storage?.getItem(BLUEHUB_STORAGE_KEY); if(saved) { const envelope:unknown=JSON.parse(saved); if(!envelope||typeof envelope!=='object'||!('version' in envelope)||envelope.version!==1||!('state' in envelope)||!isHeritageState(envelope.state)) throw new Error('invalid'); initial=clone(envelope.state); initial.storageError=''; } }
  catch { initial.storageError='本地记录无法读取，已恢复初始内容；浏览器中原有记录未被覆盖。'; }
  const state=reactive(initial) as HeritageState;
  function commit<T>(operation:(next:HeritageState)=>T):T {
    const next=clone(state); next.storageError='';
    const result=operation(next);
    if(!isHeritageState(next)) throw new Error('资料关联不完整，请检查后再保存。');
    try { storage?.setItem(BLUEHUB_STORAGE_KEY,JSON.stringify({version:1,state:next})); }
    catch { state.storageError='本地保存失败，可能是浏览器存储空间不足或存储被禁用。本次更改未保存。'; throw new Error(state.storageError); }
    Object.assign(state,next); return result;
  }
  function requireOwner(memberId:string) { if(state.role!=='student') throw new Error('请切换为学生视角后，由本人添加记录。'); if(memberId!==state.currentMemberId) throw new Error('只能为本人添加记录。'); if(!state.members.some(m=>m.id===memberId&&m.fictional)) throw new Error('该成员不支持添加记录，请切换为本人后再试。'); }
  function requireStrings(input:object,keys:string[]) { for(const key of keys) if(typeof (input as Record<string,unknown>)[key]!=='string'||!(input as Record<string,string>)[key]?.trim()) throw new Error('请完整填写标题、内容和相关信息。'); }
  function validateExperience(input:NewExperience) {
    requireOwner(input.memberId); requireStrings(input,['title','kind','role','content']);
    if(typeof input.result!=='string'||typeof input.reflection!=='string') throw new Error('成果与反思应为文字。');
    if(!isDate(input.date)) throw new Error('请选择有效日期。');
    if(!['public','teacher','private'].includes(input.visibility)) throw new Error('请选择有效可见范围。');
    if(input.projectId&&!state.projects.some(p=>p.id===input.projectId)) throw new Error('关联项目不存在。');
    if(input.activityId&&!state.activities.some(a=>a.id===input.activityId)) throw new Error('关联活动不存在。');
    if(!Array.isArray(input.documentIds)||new Set(input.documentIds).size!==input.documentIds.length||input.documentIds.some(id=>!state.documents.some(d=>d.id===id&&d.authorId===input.memberId&&!d.experienceId))) throw new Error('关联资料不存在、已归属其他经历或不属于本人。');
  }
  function validateDocument(input:NewDocument) {
    requireOwner(input.authorId); requireStrings(input,['title','categoryId','format','summary']);
    if(!isDate(input.date)) throw new Error('请选择有效日期。');
    if(!state.categories.some(c=>c.id===input.categoryId)) throw new Error('资料分类不存在。');
    if(input.projectId&&!state.projects.some(p=>p.id===input.projectId)) throw new Error('关联项目不存在。');
    if(input.experienceId&&!state.experiences.some(e=>e.id===input.experienceId&&e.memberId===input.authorId)) throw new Error('关联经历不存在或不属于本人。');
    if(!Array.isArray(input.content)||input.content.some(p=>typeof p!=='string')||(!input.content.join('').trim()&&!(typeof input.fileKey==='string'&&input.fileKey.trim()))||!Array.isArray(input.tags)||input.tags.some(t=>typeof t!=='string')) throw new Error('请填写资料正文与有效标签。');
  }
  return { state,member:memberId=>state.members.find(m=>m.id===memberId),experiencesFor:memberId=>visibleExperiences(state,memberId),documentsFor:memberId=>visibleDocuments(state,memberId),canReadDocument:doc=>canReadDocument(state,doc),statsFor:memberId=>memberStats(state,memberId),
    addExperience(input) { validateExperience(input); return commit(next=>{const record={...clone(input),id:id('exp')}; next.experiences.push(record); for(const docId of record.documentIds) {const doc=next.documents.find(d=>d.id===docId)!;doc.experienceId=record.id;if(record.visibility!=='public')doc.shared=false;} if(record.projectId) {const p=next.projects.find(p=>p.id===record.projectId)!;if(!p.memberIds.includes(record.memberId))p.memberIds.push(record.memberId);const member=next.members.find(m=>m.id===record.memberId)!;if(!member.projectIds.includes(p.id))member.projectIds.push(p.id);} return record;}); },
    addDocument(input) { validateDocument(input); return commit(next=>{const record={...clone(input),id:id('doc')}; if(record.experienceId) { const exp=next.experiences.find(e=>e.id===record.experienceId)!; exp.documentIds.push(record.id); if(exp.visibility!=='public')record.shared=false; if(!record.projectId&&exp.projectId)record.projectId=exp.projectId; } next.documents.push(record); if(record.projectId) {const p=next.projects.find(p=>p.id===record.projectId)!;p.documentIds.push(record.id);if(!p.memberIds.includes(record.authorId))p.memberIds.push(record.authorId);const member=next.members.find(m=>m.id===record.authorId)!;if(!member.projectIds.includes(p.id))member.projectIds.push(p.id);} return record;}); },
    saveEvaluation(input) { if(state.role!=='teacher') throw new Error('请切换为教师视角后填写评价。'); validateEvaluation(input,state); return commit(next=>{const previous=next.evaluations.find(e=>e.memberId===input.memberId&&e.period===input.period.trim()); const record={...clone(input),id:previous?.id??id('eval'),period:input.period.trim(),comment:input.comment.trim(),teacher:input.teacher.trim(),date:scenarioToday()};next.evaluations=next.evaluations.filter(e=>e.memberId!==record.memberId||e.period!==record.period);next.evaluations.push(record);return record;}); },
    setRole(role:Role) { if(!['student','teacher','visitor'].includes(role))throw new Error('请选择有效角色。');commit(next=>{next.role=role;}); },
  };
}
let singleton:BlueHubStore|undefined;
export function useBlueHub():BlueHubStore { return singleton??=createBlueHubStore(); }
