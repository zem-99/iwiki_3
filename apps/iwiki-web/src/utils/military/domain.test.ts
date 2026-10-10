import assert from 'node:assert/strict';
import { test } from 'node:test';
import { originalMilitaryBank as militaryBank, filterMilitaryQuestions } from './bank';
import { isGradeable, gradeMilitaryAnswer } from './grading';
import { orderMilitaryQuestions } from './ordering';
import type { MilitaryQuestion } from '../../types/military';

const single: MilitaryQuestion = {id:'s',groupId:'g',type:'single',number:1,stem:'Single',options:['one','two','three'],answer:['B'],explanation:null};
const multi: MilitaryQuestion = {...single,id:'m',type:'multi',answer:['A','B']};
const missing: MilitaryQuestion = {...single,id:'missing',answer:null};

test('only complete choice questions can contribute grades', () => {
  assert.equal(militaryBank.questions.length, 578);
  assert.equal(militaryBank.questions.filter(isGradeable).length, 561);
  for (const q of [missing,{...single,options:[]},{...single,answer:[]},{...single,answer:['D']},{...single,answer:['A','B']},{...multi,answer:['A','A']}]) {
    assert.equal(isGradeable(q),false);
    assert.equal(gradeMilitaryAnswer(q, []),null);
  }
});
test('single and multi answers require exact nonduplicate valid choices', () => {
  assert.equal(gradeMilitaryAnswer(single,['B']),true);
  assert.equal(gradeMilitaryAnswer(single,['A']),false);
  assert.equal(gradeMilitaryAnswer(multi,['A']),false);
  assert.equal(gradeMilitaryAnswer(multi,['B','A']),true);
  assert.equal(gradeMilitaryAnswer(multi,['A','B','C']),false);
  for (const choices of [[],['A','A','B'],['A','B','Z'],['a','b']]) assert.equal(gradeMilitaryAnswer(multi,choices),false);
  assert.equal(gradeMilitaryAnswer(missing,[]),null);
});
test('bank filters group, type and wrong attempts without changing snapshot', () => {
  const questions = filterMilitaryQuestions(militaryBank, {groupId:'ch1',type:'multi',scope:'all'}, {});
  assert.equal(questions.length,25);
  assert.ok(questions.every(q => q.groupId === 'ch1' && q.type === 'multi'));
  const q = questions[0];
  assert.deepEqual(filterMilitaryQuestions(militaryBank,{groupId:'ch1',type:'all',scope:'wrong'},{[q.id]:{choices:['A'],correct:true}}),[q]);
  assert.deepEqual(filterMilitaryQuestions(militaryBank,{groupId:'ch1',type:'all',scope:'wrong'},{[q.id]:{choices:q.answer!,correct:false}}),[]);
  assert.deepEqual(filterMilitaryQuestions(militaryBank,{groupId:'unknown',type:'all',scope:'all'},{}),[]);
  assert.equal(militaryBank.questions.length,578);
});
test('sequence preserves bank order and random shuffles copied array once', () => {
  const source = [single,multi,missing];
  const sequence = orderMilitaryQuestions(source,'sequence');
  assert.deepEqual(sequence,source);
  assert.notEqual(sequence,source);
  const random = orderMilitaryQuestions(source,'random',()=>0);
  assert.deepEqual(random.map(q => q.id),['m','missing','s']);
  assert.deepEqual(source.map(q => q.id),['s','m','missing']);
  assert.deepEqual(random.map(q => q.id),['m','missing','s']);
});
