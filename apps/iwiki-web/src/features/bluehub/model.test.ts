import test from 'node:test';
import assert from 'node:assert/strict';
import { seed } from './data';
import { createBlueHubStore } from './store';
import type { NewExperience, NewEvaluation } from './types';

class MemoryStorage {
  values = new Map<string,string>();
  fail = false;
  getItem(key:string) { return this.values.get(key) ?? null; }
  setItem(key:string, value:string) { if (this.fail) throw new Error('quota'); this.values.set(key,value); }
}
const experience: NewExperience = { memberId:'lin', title:'新同伴入组访谈', date:'2028-10-12', kind:'成员成长', role:'访谈主持', content:'以开放问题了解新成员对团队节奏的期待，并在会议结束前确认彼此可承担的工作。', result:'整理三项可行动建议，交由部门例会讨论。', reflection:'把具体期待问清楚，比直接分配任务更能形成稳定的协作关系。', visibility:'private', documentIds:[] };
const evaluation: NewEvaluation = { memberId:'lin', period:'2028秋季', scores:[18,19,17,18,20], comment:'能将观察转化为可复用的方法，建议继续补充对照证据。', teacher:'指导教师' };

// Catches broken foreign keys, synthetic actual-person biographies, and a hollow seed.
test('seed is a browsable connected corpus and keeps reference people factual', () => {
  const memberIds=new Set(seed.members.map(m=>m.id)), projectIds=new Set(seed.projects.map(p=>p.id)), docIds=new Set(seed.documents.map(d=>d.id)), expIds=new Set(seed.experiences.map(e=>e.id));
  assert.ok(seed.members.filter(m=>m.fictional).length>=32);
  assert.equal(seed.experiences.filter(e=>e.memberId==='lin').length,18);
  assert.equal(seed.documents.filter(d=>d.authorId==='lin').length,12);
  assert.ok(seed.documents.length>=36); assert.equal(seed.projects.length,6);
  assert.deepEqual(seed.departments.filter(d=>d.id!=='roster').map(d=>d.id),['membership','salon','ai','publicity']);
  assert.equal(seed.categories.length,5);
  for(const e of seed.experiences) { assert.ok(memberIds.has(e.memberId)); assert.ok(!e.projectId||projectIds.has(e.projectId)); for(const id of e.documentIds) assert.ok(docIds.has(id)); assert.ok(e.content.length>35&&e.reflection.length>20); }
  for(const d of seed.documents) { assert.ok(memberIds.has(d.authorId)); assert.ok(!d.experienceId||expIds.has(d.experienceId)); assert.ok(d.content.join('').length>250); }
  for(const p of seed.projects) { for(const id of p.memberIds) assert.ok(memberIds.has(id)); for(const id of p.documentIds) assert.ok(docIds.has(id)); }
  for(const m of seed.members.filter(m=>!m.fictional)) { assert.deepEqual(m.years,[2026]); assert.equal(m.departmentId,'roster'); assert.equal(m.title,''); assert.equal(m.bio,''); assert.equal(m.history.length,0); assert.equal(m.projectIds.length,0); assert.equal(seed.experiences.some(e=>e.memberId===m.id),false); }
  assert.equal(seed.evaluations.find(e=>e.memberId==='lin'&&e.period==='2028年春季学期')?.scores.reduce((a,b)=>a+b,0),92);
  assert.equal(seed.evaluations.some(e=>e.period==='2028秋季'),false);
});

// Catches privacy leaks both in list output and visible aggregate counts.
test('role and ownership govern experiences, documents and counts together', () => {
  const store=createBlueHubStore(null);
  assert.equal(store.state.role,'student'); assert.equal(store.state.currentMemberId,'lin');
  assert.equal(store.experiencesFor('lin').length,18); assert.equal(store.documentsFor('lin').length,12);
  store.addExperience(experience);
  assert.equal(store.statsFor('lin').experiences,19);
  store.setRole('visitor');
  assert.ok(store.experiencesFor('lin').every(e=>e.visibility==='public'));
  assert.equal(store.statsFor('lin').experiences,store.experiencesFor('lin').length);
  assert.ok(store.documentsFor('lin').every(d=>!d.experienceId||store.experiencesFor('lin').some(e=>e.id===d.experienceId)));
  store.setRole('teacher');
  assert.ok(store.experiencesFor('lin').some(e=>e.visibility==='teacher'));
  assert.ok(store.experiencesFor('lin').every(e=>e.visibility!=='private'));
  store.setRole('student');
  assert.ok(store.experiencesFor('zhou').every(e=>e.visibility==='public'));
});

// Catches missing authorization and allows honest write failures to remain failures.
test('only the current fictional student can add linked records', () => {
  const store=createBlueHubStore(null);
  store.setRole('teacher'); assert.throws(()=>store.addExperience(experience),/学生|本人/);
  store.setRole('student'); assert.throws(()=>store.addExperience({...experience,memberId:'zhou'}),/本人/);
  assert.throws(()=>store.addExperience({...experience,documentIds:['missing']}),/资料/);
  const added=store.addExperience(experience); assert.ok(added.id); assert.equal(store.experiencesFor('lin')[0]?.id,added.id);
  assert.throws(()=>store.addDocument({...seed.documents[0]!,authorId:'zhou'}),/本人/);
  assert.throws(()=>store.addDocument({...seed.documents[0]!,authorId:'lin',projectId:'missing'}),/项目/);
});

// Catches score boundary mistakes and duplicate member+period records.
test('teacher evaluation validates all dimensions and replaces a period atomically', () => {
  const store=createBlueHubStore(null);
  assert.throws(()=>store.saveEvaluation(evaluation),/教师/);
  store.setRole('teacher');
  for(const scores of [[20,20,20,20],[21,19,17,18,20],[-1,19,17,18,20],[NaN,19,17,18,20]]) assert.throws(()=>store.saveEvaluation({...evaluation,scores}),/五|0|20/);
  assert.throws(()=>store.saveEvaluation({...evaluation,comment:'  '}),/评语/);
  assert.throws(()=>store.saveEvaluation({...evaluation,memberId:'roster-1'}),/参考|虚构/);
  const first=store.saveEvaluation(evaluation), second=store.saveEvaluation({...evaluation,scores:[20,20,20,20,20],comment:'修订后的完整评价。'});
  assert.equal(first.id,second.id); assert.equal(store.state.evaluations.filter(e=>e.memberId==='lin'&&e.period==='2028秋季').length,1);
  assert.equal(second.scores.reduce((a,b)=>a+b,0),100);
});

// Catches lost reloads, corruption being trusted, or an unrelated auth key being touched.
test('versioned local persistence reloads valid records and rejects malformed state', () => {
  const storage=new MemoryStorage(); storage.values.set('token','untouched');
  const store=createBlueHubStore(storage); const added=store.addExperience(experience); store.setRole('teacher'); store.saveEvaluation(evaluation);
  const restored=createBlueHubStore(storage); assert.equal(restored.state.role,'teacher');
  assert.ok(restored.state.experiences.some(e=>e.id===added.id)); assert.equal(restored.state.evaluations.filter(e=>e.period==='2028秋季').length,1);
  assert.equal(storage.values.get('token'),'untouched'); assert.deepEqual([...storage.values.keys()].sort(),['iwiki-bluehub-v1','token']);
  for(const broken of ['{bad','{}',JSON.stringify({version:1,state:{experiences:[]}})]) { storage.values.set('iwiki-bluehub-v1',broken); const recovered=createBlueHubStore(storage); assert.equal(recovered.experiencesFor('lin').length,18); assert.ok(recovered.state.storageError); }
});

// Catches misleading success after quota failure and partial evaluation replacement.
test('storage failure preserves the last successful state and exposes a clear error', () => {
  const storage=new MemoryStorage(), store=createBlueHubStore(storage); storage.fail=true;
  assert.throws(()=>store.addExperience(experience),/保存|存储/);
  assert.equal(store.experiencesFor('lin').length,18); assert.ok(store.state.storageError);
  assert.throws(()=>store.setRole('teacher'),/保存|存储/); assert.equal(store.state.role,'student');
});

// Catches a form that cannot save when its explicitly optional reflection is empty.
test('a student can save a concise experience without optional outcomes', () => {
 const store=createBlueHubStore(null); const item=store.addExperience({...experience,result:'',reflection:''});
 assert.equal(item.result,''); assert.equal(item.reflection,'');
 assert.equal(store.statsFor('lin').reflections,18);
});

// Catches attachment-only records being refused and linkage/privacy being lost.
test('local file metadata attaches atomically and inherits restricted experience visibility', () => {
 const store=createBlueHubStore(null),exp=store.addExperience({...experience,visibility:'teacher'});
 const doc=store.addDocument({title:'工作记录.pdf',summary:'现场过程记录',categoryId:'methods',format:'PDF',authorId:'lin',date:'2028-10-12',experienceId:exp.id,tags:[],content:[],shared:true,accent:'#2864DF',fileKey:'local-example',fileName:'工作记录.pdf',mimeType:'application/pdf',size:40});
 assert.ok(store.state.experiences.find(e=>e.id===exp.id)?.documentIds.includes(doc.id)); assert.equal(doc.shared,false);
 store.setRole('visitor'); assert.equal(store.canReadDocument(doc),false);
 store.setRole('teacher'); assert.equal(store.canReadDocument(doc),true);
});

// Catches foreign references or non-finite scores slipping through a saved envelope.
test('saved data with broken references or actual-person inventions is never hydrated', () => {
 for(const mutate of [
  (s:any)=>{s.documents[0].authorId='missing';},
  (s:any)=>{s.experiences[0].visibility='all';},
  (s:any)=>{s.members.find((m:any)=>!m.fictional).history=[{year:2028,title:'优秀负责人'}];},
  (s:any)=>{s.evaluations[0].scores=[20,20,20,20,200];},
 ]) {const storage=new MemoryStorage(),state=JSON.parse(JSON.stringify({...seed,role:'student',currentMemberId:'lin',storageError:''})); mutate(state);storage.values.set('iwiki-bluehub-v1',JSON.stringify({version:1,state}));const recovered=createBlueHubStore(storage);assert.ok(recovered.state.storageError);assert.equal(recovered.state.documents[0]?.authorId,'lin');}
});

// Catches new future-scenario evaluations sorting behind the existing spring record.
test('new autumn evaluation carries the current scenario date after the spring evidence',()=>{
 const store=createBlueHubStore(null);store.setRole('teacher');
 const saved=store.saveEvaluation(evaluation);
 assert.ok(saved.date>store.state.evaluations.find(e=>e.period==='2028年春季学期')!.date);
});
// Catches an overwritten evaluation escaping rollback on a quota error.
test('a failed evaluation update retains the last persisted score and comment',()=>{
 const storage=new MemoryStorage(),store=createBlueHubStore(storage);store.setRole('teacher');store.saveEvaluation(evaluation);storage.fail=true;
 assert.throws(()=>store.saveEvaluation({...evaluation,scores:[1,1,1,1,1],comment:'不会保存的评语'}),/保存|存储/);
 const existing=store.state.evaluations.find(e=>e.period==='2028秋季')!;assert.equal(existing.scores.reduce((a,b)=>a+b,0),92);assert.equal(existing.comment,evaluation.comment);
});
