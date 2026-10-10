import assert from 'node:assert/strict';
import { test } from 'node:test';
import { militaryBank } from './bank';
import { loadMilitaryProgress, loadMilitaryProgressResult, militaryProgressKey, saveMilitaryProgress } from './progress';
import type { MilitaryProgress } from '../../types/military';

function memory() {
  const values = new Map<string,string>();
  return {getItem:(key:string)=>values.get(key) ?? null,setItem:(key:string,value:string)=>{values.set(key,value);},values};
}
const q = militaryBank.questions.find(q => q.type === 'multi' && q.answer?.join('') === 'AB')!;
const missing = militaryBank.questions.find(q => q.answer === null)!;
const progress: MilitaryProgress = {attempts:{[q.id]:{choices:['B','A'],correct:false}},groupId:q.groupId,type:'multi',order:'random',scope:'all',index:2};

test('progress is isolated by account and bank version and restores recomputed grades', () => {
  const storage = memory();
  assert.equal(saveMilitaryProgress(storage,'alice',progress),true);
  const loaded = loadMilitaryProgress(storage,'alice',militaryBank);
  assert.deepEqual(loaded.attempts[q.id],{choices:['B','A'],correct:true});
  assert.equal(loaded.groupId,q.groupId);
  assert.equal(loaded.index,2);
  assert.deepEqual(loadMilitaryProgress(storage,'bob',militaryBank).attempts,{});
  assert.deepEqual(loadMilitaryProgress(storage,'alice',{...militaryBank,source:{...militaryBank.source,sha256:'new-version'}}).attempts,{});
  assert.notEqual(militaryProgressKey('a:b',militaryBank),militaryProgressKey('a',militaryBank));
  assert.deepEqual(progress.attempts[q.id],{choices:['B','A'],correct:false});
});
test('unknown, ungradeable, empty, duplicate and invalid attempts are excluded', () => {
  const storage = memory();
  const attempts = {
    [q.id]:{choices:['A'],correct:true},unknown:{choices:['A'],correct:true},
    [missing.id]:{choices:['A'],correct:false},
    [militaryBank.questions[0].id]:{choices:['A','A'],correct:true},
    [militaryBank.questions[1].id]:{choices:['Z'],correct:false},
    [militaryBank.questions[2].id]:{choices:[],correct:true},
    [militaryBank.questions[3].id]:{choices:'A',correct:true},
  };
  storage.setItem(militaryProgressKey('alice',militaryBank),JSON.stringify({...progress,attempts}));
  assert.deepEqual(loadMilitaryProgress(storage,'alice',militaryBank).attempts,{[q.id]:{choices:['A'],correct:false}});
});
test('corrupt and structurally invalid data safely returns defaults with warning', () => {
  const storage = memory();
  assert.equal(loadMilitaryProgressResult(storage,'alice',militaryBank).warning,null);
  for (const value of ['{','null','[]','42']) {
    storage.setItem(militaryProgressKey('alice',militaryBank),value);
    const result = loadMilitaryProgressResult(storage,'alice',militaryBank);
    assert.equal(result.warning,'invalid');
    assert.deepEqual(result.progress.attempts,{});
    assert.equal(result.progress.index,0);
  }
});
test('invalid filters and index are normalized to bank-safe values', () => {
  const storage = memory();
  storage.setItem(militaryProgressKey('alice',militaryBank),JSON.stringify({attempts:null,groupId:'unknown',type:'unknown',scope:'evil',order:'evil',index:-1}));
  assert.deepEqual(loadMilitaryProgress(storage,'alice',militaryBank),{attempts:{},groupId:'ch1',type:'all',scope:'all',order:'sequence',index:0});
  storage.setItem(militaryProgressKey('alice',militaryBank),JSON.stringify({...progress,type:'single',index:99999,attempts:{}}));
  assert.equal(loadMilitaryProgress(storage,'alice',militaryBank).index,49);
  storage.setItem(militaryProgressKey('alice',militaryBank),JSON.stringify({...progress,scope:'wrong',index:2,attempts:{}}));
  assert.equal(loadMilitaryProgress(storage,'alice',militaryBank).index,0);
});
test('denied storage does not throw and reports persistence unavailability', () => {
  const storage = {getItem:()=>{throw new Error('blocked');},setItem:()=>{throw new Error('quota');}};
  assert.equal(loadMilitaryProgressResult(storage,'alice',militaryBank).warning,'unavailable');
  assert.deepEqual(loadMilitaryProgress(storage,'alice',militaryBank).attempts,{});
  assert.equal(saveMilitaryProgress(storage,'alice',progress),false);
});
