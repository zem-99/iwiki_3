import assert from 'node:assert/strict';
import test from 'node:test';
import { effectScope, ref } from 'vue';
import { docxMilitaryBank, originalMilitaryBank, militaryBank, militaryGroupsForCategory, filterMilitaryQuestions } from './bank';
import { isGradeable, gradeMilitaryAnswer } from './grading';
import { loadMilitaryFavorites, saveMilitaryFavorites, militaryFavoritesKey } from './favorites';
import { militaryProgressKey } from './progress';
import { normalizeMilitaryQuery, militaryRouteQuery } from '../../composables/military/military-route';
import { useMilitaryPractice } from '../../composables/military/useMilitaryPractice';

function memory() {
  const values = new Map<string,string>();
  return {getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);},values};
}

test('DOCX imports all 842 keyed questions including four judgments in one source paragraph', () => {
  assert.equal(docxMilitaryBank.questions.length,842);
  assert.equal(docxMilitaryBank.groups.length,8);
  assert.equal(docxMilitaryBank.questions.filter(q=>q.type==='single').length,273);
  assert.equal(docxMilitaryBank.questions.filter(q=>q.type==='multi').length,250);
  assert.equal(docxMilitaryBank.questions.filter(q=>q.type==='judge').length,319);
  assert.ok(docxMilitaryBank.questions.every(isGradeable));
  assert.equal(new Set(militaryBank.questions.map(q=>q.id)).size,1420);
  for(const group of docxMilitaryBank.groups) assert.equal(group.count,docxMilitaryBank.questions.filter(q=>q.groupId===group.id).length);
  for(const number of [6,7,8,9]) assert.ok(docxMilitaryBank.questions.find(q=>q.id===`docx-latest-3-judge-${number}`));
  assert.deepEqual(docxMilitaryBank.questions.find(q=>q.id==='docx-latest-2-single-2')?.options,['7','8','9','11']);
  const c4isr=docxMilitaryBank.questions.find(q=>q.stem.includes('电子对抗技术发展的重点'))!;
  assert.match(c4isr.options[1],/C4ISR/);assert.equal(c4isr.options.length,4);
});
test('category pools are disjoint, papers include recollections, and old progress retains its key', () => {
  assert.ok(militaryGroupsForCategory('chapter').every(g=>g.category==='chapter'));
  assert.ok(militaryGroupsForCategory('bank').every(g=>g.category==='bank'));
  const papers=militaryGroupsForCategory('paper');
  assert.ok(papers.some(g=>g.category==='paper'));assert.ok(papers.some(g=>g.category==='appendix'));
  const ids=['chapter','bank','paper'].flatMap(c=>militaryGroupsForCategory(c as 'chapter'|'bank'|'paper').map(g=>g.id));
  assert.equal(new Set(ids).size,militaryBank.groups.length);
  assert.equal(militaryProgressKey('alice',militaryBank),militaryProgressKey('alice',originalMilitaryBank));
});
test('landing, category list, legacy deep links, favorites and invalid URLs normalize safely', () => {
  assert.equal(normalizeMilitaryQuery({}).section,'overview');
  assert.deepEqual(militaryRouteQuery(normalizeMilitaryQuery({})),{});
  for(const category of ['chapter','bank','paper']) {
    const query=normalizeMilitaryQuery({section:'practice',category});
    assert.equal(query.group,'');assert.equal(query.category,category);assert.equal(query.section,'practice');
    assert.deepEqual(normalizeMilitaryQuery(militaryRouteQuery(query)),query);
  }
  const old=normalizeMilitaryQuery({section:'practice',group:'ch1',scope:'wrong',category:'bank'});
  assert.equal(old.category,'chapter');assert.equal(old.group,'ch1');assert.equal(old.scope,'wrong');
  const favorites=normalizeMilitaryQuery({scope:'favorites',group:'ch1'});
  assert.equal(favorites.group,'__favorites__');assert.equal(favorites.scope,'favorites');
  assert.equal(normalizeMilitaryQuery({category:['chapter'],group:'missing'}).section,'overview');
});
test('judgment grading rejects multiple answers and supports true and false', () => {
  const q=docxMilitaryBank.questions.find(q=>q.type==='judge')!;
  assert.equal(gradeMilitaryAnswer(q,q.answer!),true);
  assert.equal(gradeMilitaryAnswer(q,['A','B']),false);
  assert.equal(isGradeable({...q,answer:['A','B']}),false);
});
test('favorites persist by account, ignore deleted IDs, deduplicate and span all pools', () => {
  const storage=memory(),ids=[originalMilitaryBank.questions[0].id,docxMilitaryBank.questions[0].id];
  saveMilitaryFavorites(storage,'alice',[...ids,ids[0],'deleted']);
  assert.deepEqual(loadMilitaryFavorites(storage,'alice'),ids);
  assert.deepEqual(loadMilitaryFavorites(storage,'bob'),[]);
  const favorites=filterMilitaryQuestions(militaryBank,{groupId:'__favorites__',scope:'favorites',type:'all'}, {},ids);
  assert.deepEqual(favorites.map(q=>q.id),ids);
  storage.setItem(militaryFavoritesKey('alice'),'{}');
  assert.throws(()=>loadMilitaryFavorites(storage,'alice'));
});
test('favorite toggle preserves grading and random order, survives remount and cancellation advances to successor', () => {
  const scope=effectScope(),account=ref('alice'),query=ref(normalizeMilitaryQuery({group:'ch1'})),storage=memory();
  const p=scope.run(()=>useMilitaryPractice(()=>account.value,()=>query.value,{storage,random:()=>.25}))!;
  try {
    p.setOrder('random');const order=p.questions.value.map(q=>q.id),first=p.current.value!;
    p.choices.value=[...first.answer!];p.submit();p.toggleFavorite();
    assert.equal(p.isFavorite.value,true);assert.equal(p.revealed.value,true);assert.equal(p.stats.value.done,1);
    assert.deepEqual(p.questions.value.map(q=>q.id),order);
    p.jump(1);const second=p.current.value!;p.toggleFavorite();
    account.value='bob';assert.equal(p.favorites.value.length,0);
    account.value='alice';assert.deepEqual(p.favorites.value,[first.id,second.id]);
    query.value=normalizeMilitaryQuery({scope:'favorites'});p.setOrder('sequence');
    assert.equal(p.questions.value.length,2);const next=p.questions.value[1].id;
    p.toggleFavorite();assert.equal(p.current.value?.id,next);assert.equal(p.questions.value.length,1);
    p.toggleFavorite();assert.equal(p.current.value,undefined);assert.equal(p.questions.value.length,0);
    assert.deepEqual(loadMilitaryFavorites(storage,'alice'),[]);
  } finally {scope.stop();}
});
test('storage failure reports a visible warning but favorites can still be toggled in memory', () => {
  const scope=effectScope();const p=scope.run(()=>useMilitaryPractice(()=> 'alice',()=>normalizeMilitaryQuery({group:'ch1'}),{storage:{getItem(){throw Error('denied');},setItem(){throw Error('quota');}}}))!;
  try {p.toggleFavorite();assert.equal(p.isFavorite.value,true);assert.match(p.favoriteWarning.value,/存储不可用/);p.toggleFavorite();assert.equal(p.isFavorite.value,false);} finally {scope.stop();}
});
