import assert from 'node:assert/strict';
import test from 'node:test';
import { effectScope, ref, nextTick } from 'vue';
import { militaryBank } from '../../utils/military/bank';
import { normalizeMilitaryQuery, militaryRouteQuery } from './military-route';
import { useMilitaryPractice } from './useMilitaryPractice';
import { useMilitaryResources } from './useMilitaryResources';
import type { MilitaryClient, MilitaryResource } from '../../types/military';

class TestFile extends Blob {
  name: string;
  lastModified: number;

  constructor(parts: BlobPart[], name: string, options: { type?: string; lastModified?: number } = {}) {
    super(parts, options);
    this.name = name;
    this.lastModified = options.lastModified ?? Date.now();
  }
}
globalThis.File = TestFile as unknown as typeof File;

const flush = async () => { await new Promise(resolve => setImmediate(resolve)); await nextTick(); };
const memory = () => { const map = new Map<string,string>(); return { getItem: (key:string) => map.get(key) ?? null, setItem: (key:string,value:string) => { map.set(key,value); } }; };
const resource:MilitaryResource = { id:'r1',title:'复习提纲',kind:'复习笔记',year:2026,note:'第一章',originalName:'notes.pdf',mime:'application/pdf',sizeBytes:50,authorId:'alice',authorName:'Alice',createdAt:'2026-10-08T08:00:00Z',updatedAt:'2026-10-08T08:00:00Z',version:1,canManage:true,previewable:true };
const client = (overrides:Partial<MilitaryClient> = {}):MilitaryClient => ({ listResources: async()=>[], upload: async()=>({id:'receipt',originalName:'notes.pdf',mime:'application/pdf',sizeBytes:50}), register:async()=>resource,update:async()=>({...resource,version:2}),remove:async()=>{},file:async()=>new Blob(['pdf'],{type:'application/pdf'}),...overrides });

test('query normalization rejects unknown groups/kinds and produces a valid routable selection',()=>{
  assert.deepEqual(normalizeMilitaryQuery({section:['resources','practice'],group:'missing',scope:'bogus',kind:'evil'}),{section:'overview',group:militaryBank.groups[0].id,scope:'all',kind:''});
  assert.deepEqual(normalizeMilitaryQuery({section:'resources',kind:'真题',group:militaryBank.groups[1].id,scope:'wrong'}),{section:'resources',kind:'真题',group:militaryBank.groups[1].id,scope:'wrong'});
});

test('flow mode is optional, practice-only, and round-trips through route queries',()=>{
  assert.equal(normalizeMilitaryQuery({section:'practice',group:'ch1',mode:'flow'}).mode,'flow');
  assert.equal(normalizeMilitaryQuery({section:'practice',group:'ch1',mode:'card'}).mode,undefined);
  assert.equal(normalizeMilitaryQuery({section:'practice',scope:'favorites',mode:'flow'}).mode,'flow');
  assert.equal(normalizeMilitaryQuery({section:'resources',kind:'课件',mode:'flow'}).mode,undefined);
  assert.equal(normalizeMilitaryQuery({mode:'flow'}).mode,undefined);
  assert.deepEqual(militaryRouteQuery(normalizeMilitaryQuery({section:'practice',group:'ch1',mode:'flow'})),{section:'practice',category:'chapter',group:'ch1',scope:'all',mode:'flow'});
  assert.deepEqual(militaryRouteQuery(normalizeMilitaryQuery({section:'practice',group:'ch1'})),{section:'practice',category:'chapter',group:'ch1',scope:'all'});
  assert.deepEqual(militaryRouteQuery(normalizeMilitaryQuery({section:'practice',scope:'favorites',mode:'flow'})),{section:'practice',scope:'favorites',mode:'flow'});
});

test('flow submissions grade per question in place and redo reopens a card without losing the record',async()=>{
  const scope=effectScope(),query=ref(normalizeMilitaryQuery({group:'ch1',mode:'flow'}));
  const p=scope.run(()=>useMilitaryPractice(()=>'flow-card',()=>query.value,{storage:memory()}))!;
  try{
    const ids=p.questions.value.map(q=>q.id);
    const [first,second]=p.questions.value;
    p.setFlowChoices(first.id,[first.answer![0]==='A'?'B':'A']);
    p.submitAt(first,p.flowChoices.value[first.id]!);
    assert.equal(p.progress.value.attempts[first.id]?.correct,false);
    assert.deepEqual(p.questions.value.map(q=>q.id),ids,'flow must not reshape the list');
    p.revealAt(second.id);
    assert.equal(p.flowRevealed.value[second.id],true);
    p.redoAt(first.id);
    assert.equal(p.flowRedoing.value[first.id],true);
    p.setFlowChoices(first.id,[...first.answer!]);
    p.submitAt(first,[...first.answer!]);
    assert.equal(p.progress.value.attempts[first.id]?.correct,true);
    assert.equal(p.flowRedoing.value[first.id],undefined);
  }finally{scope.stop();}
});

test('flow keeps corrected wrong items inline instead of removing them from the list',async()=>{
  const scope=effectScope(),query=ref(normalizeMilitaryQuery({group:'ch1'}));
  const p=scope.run(()=>useMilitaryPractice(()=>'flow-wrong',()=>query.value,{storage:memory()}))!;
  try{
    const first=p.current.value!;
    p.choices.value=[first.answer![0]==='A'?'B':'A'];p.submit();
    query.value={...query.value,scope:'wrong'};await flush();
    assert.equal(p.questions.value.length,1);assert.equal(p.current.value?.id,first.id);
    p.submitAt(first,[...first.answer!]);
    assert.equal(p.questions.value.length,1,'corrected wrong item stays visible in flow');
    assert.equal(p.progress.value.attempts[first.id]?.correct,true);
  }finally{scope.stop();}
});

test('reveal never counts, multi answers require the exact set, and filters clear transient choices',async()=>{
  const scope=effectScope(),account=ref('alice'),query=ref(normalizeMilitaryQuery({}));
  const p=scope.run(()=>useMilitaryPractice(()=>account.value,()=>query.value,{storage:memory()}))!;
  try {
    p.reveal(); assert.equal(p.stats.value.done,0); assert.equal(p.result.value,null);
    p.setType('multi'); const q=p.current.value!; assert.equal(q.type,'multi');
    p.choices.value=[q.answer![0]]; p.submit(); assert.equal(p.result.value,false); assert.equal(p.stats.value.wrong,1);
    p.redo(); p.choices.value=[...q.answer!]; p.submit(); assert.equal(p.result.value,true); assert.equal(p.stats.value.wrong,0);
    p.redo(); p.choices.value=[q.answer![0]]; query.value={...query.value,group:militaryBank.groups[1].id}; await flush();
    assert.deepEqual(p.choices.value,[]); assert.equal(p.revealed.value,false);
  }finally{scope.stop();}
});

test('correct redo removes the current wrong item and advances to its immediate successor',async()=>{
  const scope=effectScope(),query=ref(normalizeMilitaryQuery({}));
  const p=scope.run(()=>useMilitaryPractice(()=> 'alice',()=>query.value,{storage:memory()}))!;
  try{
    const first=p.current.value!; p.choices.value=[first.answer![0]==='A'?'B':'A'];p.submit();p.jump(1);
    const second=p.current.value!; p.choices.value=[second.answer![0]==='A'?'B':'A'];p.submit();p.jump(2);
    const third=p.current.value!; p.choices.value=[third.answer![0]==='A'?'B':'A'];p.submit();
    query.value={...query.value,scope:'wrong'};await flush();assert.equal(p.current.value?.id,first.id);
    p.choices.value=[...first.answer!];p.submit();assert.equal(p.current.value?.id,second.id);assert.equal(p.index.value,0);assert.equal(p.lastCorrected.value?.id,first.id);
    p.choices.value=[...second.answer!];p.submit();assert.equal(p.current.value?.id,third.id);
  }finally{scope.stop();}
});

test('random practice retains order through grading/jumps and account switches isolate records',async()=>{
  const scope=effectScope(),account=ref('alice'),query=ref(normalizeMilitaryQuery({})),storage=memory();
  const p=scope.run(()=>useMilitaryPractice(()=>account.value,()=>query.value,{storage,random:()=>0.25}))!;
  try{
    p.setOrder('random');const ids=p.questions.value.map(q=>q.id);const q=p.current.value!;
    p.choices.value=[...q.answer!];p.submit();p.jump(2);p.reveal();assert.deepEqual(p.questions.value.map(q=>q.id),ids);
    account.value='bob';await flush();assert.equal(p.stats.value.done,0);assert.deepEqual(p.choices.value,[]);
    account.value='alice';await flush();assert.equal(p.stats.value.done,1);
  }finally{scope.stop();}
});

test('storage failure and incomplete questions remain usable without recording a grade',()=>{
  const scope=effectScope(),query=ref(normalizeMilitaryQuery({group:militaryBank.questions.find(q=>!q.answer)?.groupId}));
  const p=scope.run(()=>useMilitaryPractice(()=> 'alice',()=>query.value,{storage:{getItem:()=>{throw Error('disabled');},setItem:()=>{throw Error('disabled');}}}))!;
  try{p.jump(p.questions.value.findIndex(q=>!q.answer));p.choices.value=['A'];p.submit();p.reveal();assert.equal(p.stats.value.done,0);assert.equal(p.result.value,null);assert.equal(p.warning.value,'unavailable');}finally{scope.stop();}
});

test('registration retry reuses its upload receipt, preserves fields, and duplicate submit cannot upload twice',async()=>{
  const scope=effectScope();let uploads=0, registrations=0;let finish!:(value:MilitaryResource)=>void;
  const c=client({upload:async()=>{uploads++;return{id:'receipt',originalName:'notes.pdf',mime:'application/pdf',sizeBytes:50};},register:async(draft,id)=>{assert.equal(id,'receipt');assert.equal(draft.title,'复习提纲');registrations++;if(registrations===1)throw Error('登记暂时失败');return new Promise(resolve=>finish=resolve);}});
  const r=scope.run(()=>useMilitaryResources(c,()=> 'alice',()=>({kind:'',search:''})))!;
  try{
    r.openForm();Object.assign(r.draft, {title:'复习提纲',kind:'复习笔记',year:2026,note:'第一章'});r.file.value=new File(['pdf'],'notes.pdf',{type:'application/pdf'});
    await r.save();assert.equal(r.receipt.value?.id,'receipt');assert.equal(r.draft.note,'第一章');assert.match(r.formError.value,/登记/);
    const retry=r.save();await flush();await r.save();assert.equal(uploads,1);assert.equal(registrations,2);assert.equal(r.saving.value,true);
    finish(resource);await retry;assert.equal(r.formOpen.value,false);assert.match(r.notice.value,/登记/);
  }finally{scope.stop();}
});

test('cancelled form and stale list responses cannot overwrite current account/filter state',async()=>{
  const scope=effectScope(),account=ref('alice'),filters=ref({kind:'',search:''});
  const lists:Array<(value:MilitaryResource[])=>void>=[];let register!:(value:MilitaryResource)=>void;
  const r=scope.run(()=>useMilitaryResources(client({listResources:async()=>new Promise(resolve=>lists.push(resolve)),register:async()=>new Promise(resolve=>register=resolve)}),()=>account.value,()=>filters.value))!;
  try{
    filters.value={kind:'真题',search:'卷'};await flush();lists[1]([]);await flush();lists[0]([resource]);await flush();assert.deepEqual(r.resources.value,[]);
    r.openForm();r.draft.title='复习提纲';r.file.value=new File(['pdf'],'notes.pdf');const saving=r.save();await flush();r.closeForm();r.openForm();r.draft.title='新资料';register(resource);await saving;assert.equal(r.formOpen.value,true);assert.equal(r.draft.title,'新资料');
    account.value='bob';await flush();assert.equal(r.formOpen.value,false);assert.deepEqual(r.resources.value,[]);assert.equal(r.receipt.value,null);
  }finally{scope.stop();}
});

test('maintenance uses the selected version and shows conflicts without discarding edits',async()=>{
  const scope=effectScope();const r=scope.run(()=>useMilitaryResources(client({update:async(id,draft,version)=>{assert.equal(id,'r1');assert.equal(version,1);assert.equal(draft.title,'已修改');throw Error('资料已更新，请重新打开');}}),()=> 'alice',()=>({kind:'',search:''})))!;
  try{r.openForm(resource);r.draft.title='已修改';await r.save();assert.equal(r.formOpen.value,true);assert.equal(r.draft.title,'已修改');assert.match(r.formError.value,/更新/);}finally{scope.stop();}
});

test('failed original upload preserves the file and list retry replaces the error with genuine empty state',async()=>{
  const scope=effectScope();let first=true;const r=scope.run(()=>useMilitaryResources(client({listResources:async()=>{if(first){first=false;throw Error('查询失败');}return[];},upload:async()=>{throw Error('上传失败');}}),()=> 'alice',()=>({kind:'',search:''})))!;
  try{await flush();assert.match(r.listError.value,/查询失败/);await r.load();assert.equal(r.listError.value,'');assert.deepEqual(r.resources.value,[]);r.openForm();r.draft.title='笔记';const file=new File(['bytes'],'notes.pdf');r.file.value=file;await r.save();assert.equal(r.file.value,file);assert.equal(r.draft.title,'笔记');assert.equal(r.receipt.value,null);assert.equal(r.formOpen.value,true);assert.match(r.formError.value,/上传失败/);}finally{scope.stop();}
});
