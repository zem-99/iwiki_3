import { computed, ref, watch } from 'vue';
import { militaryBank, filterMilitaryQuestions } from '../../utils/military/bank';
import { gradeMilitaryAnswer, isGradeable } from '../../utils/military/grading';
import { orderMilitaryQuestions } from '../../utils/military/ordering';
import { createMilitaryProgress, loadMilitaryProgressResult, saveMilitaryProgress } from '../../utils/military/progress';
import type { MilitaryProgressWarning } from '../../utils/military/progress';
import type { MilitaryProgress, MilitaryQuestion } from '../../types/military';
import type { MilitaryQuery } from './military-route';
import { loadMilitaryFavorites, saveMilitaryFavorites } from '../../utils/military/favorites';

export type MilitaryPracticeContext = ReturnType<typeof useMilitaryPractice>;
export function useMilitaryPractice(account: () => string, selection: () => MilitaryQuery, options: {
  storage?: Pick<Storage,'getItem'|'setItem'>; random?: () => number;
} = {}) {
  const progress = ref<MilitaryProgress>(createMilitaryProgress());
  const questions = ref<MilitaryQuestion[]>([]);
  const choices = ref<string[]>([]);
  const revealed = ref(false);
  const result = ref<boolean|null>(null);
  const submittedChoices = ref<string[]>([]);
  const lastCorrected = ref<MilitaryQuestion|null>(null);
  const warning = ref<MilitaryProgressWarning>(null);
  const favorites = ref<string[]>([]);
  const favoriteWarning = ref('');
  // Flow mode transient state: in-progress picks, reveal-without-answer, and redo overrides.
  // Submitted state always derives from progress.attempts so both modes share one record.
  const flowChoices = ref<Record<string,string[]>>({});
  const flowRevealed = ref<Record<string,boolean>>({});
  const flowRedoing = ref<Record<string,boolean>>({});
  const index = computed(() => progress.value.index);
  const current = computed(() => questions.value[index.value]);
  const isFavorite = computed(() => !!current.value && favorites.value.includes(current.value.id));
  function storage() { return options.storage ?? window.localStorage; }
  function persist() {
    if (!account()) return;
    try { if (!saveMilitaryProgress(storage(),account(),progress.value)) warning.value='unavailable'; }
    catch { warning.value='unavailable'; }
  }
  function clearTransient() { choices.value=[]; revealed.value=false; result.value=null; submittedChoices.value=[]; lastCorrected.value=null; flowChoices.value={}; flowRevealed.value={}; flowRedoing.value={}; }
  function rebuild(keepIndex=false) {
    questions.value=orderMilitaryQuestions(filterMilitaryQuestions(militaryBank,progress.value,progress.value.attempts,favorites.value),progress.value.order,options.random);
    progress.value.index=keepIndex ? Math.min(progress.value.index,Math.max(0,questions.value.length-1)) : 0;
    clearTransient();
  }
  watch(account, id => {
    warning.value=null;
    favoriteWarning.value='';
    try { favorites.value=id ? loadMilitaryFavorites(storage(),id) : []; }
    catch { favorites.value=[]; favoriteWarning.value='无法读取收藏记录，本次收藏仅在当前页面保留。'; }
    try {
      const loaded=id ? loadMilitaryProgressResult(storage(),id,militaryBank) : {progress:createMilitaryProgress(),warning:null};
      progress.value=loaded.progress;warning.value=loaded.warning;
    }catch{progress.value=createMilitaryProgress();warning.value='unavailable';}
    // URL selection is authoritative; preferences and attempts are account-local.
    progress.value.groupId=selection().group;progress.value.scope=selection().scope;
    rebuild(true);
  },{immediate:true,flush:'sync'});
  watch(() => [selection().group,selection().scope], ([group,scope]) => {
    if(progress.value.groupId===group&&progress.value.scope===scope)return;
    progress.value.groupId=group;progress.value.scope=scope as MilitaryProgress['scope'];rebuild();persist();
  },{flush:'sync'});
  function setType(type:MilitaryProgress['type']) { if(progress.value.type===type)return;progress.value.type=type;rebuild();persist(); }
  function setOrder(order:MilitaryProgress['order']) { if(progress.value.order===order)return;progress.value.order=order;rebuild();persist(); }
  function jump(value:number) {
    if(!Number.isInteger(value)||value<0||value>=questions.value.length)return;
    progress.value.index=value;clearTransient();persist();
  }
  function reveal() { revealed.value=true; }
  function redo() { clearTransient(); }
  function toggleFavoriteFor(question: MilitaryQuestion|null|undefined, removeFromList: boolean) {
    if(!question||!account())return;
    const removing=favorites.value.includes(question.id);
    favorites.value=removing ? favorites.value.filter(id=>id!==question.id) : [...favorites.value,question.id];
    try { saveMilitaryFavorites(storage(),account(),favorites.value);favoriteWarning.value=''; }
    catch { favoriteWarning.value='浏览器存储不可用，本次收藏仅在当前页面保留。'; }
    if(removeFromList&&removing&&progress.value.scope==='favorites') {
      questions.value=questions.value.filter(q=>q.id!==question.id);
      progress.value.index=Math.min(index.value,Math.max(0,questions.value.length-1));clearTransient();persist();
    }
  }
  function toggleFavorite() { toggleFavoriteFor(current.value, true); }
  function toggleFavoriteAt(question: MilitaryQuestion) { toggleFavoriteFor(question, false); }
  function submit() {
    const question=current.value;if(!question||!choices.value.length||revealed.value)return;
    const grade=gradeMilitaryAnswer(question,choices.value);if(grade===null)return;
    submittedChoices.value=[...choices.value];result.value=grade;revealed.value=true;
    progress.value.attempts[question.id]={choices:[...choices.value],correct:grade};
    if(progress.value.scope==='wrong'&&grade) {
      // Remove in-place: the immediate successor now occupies the same index.
      questions.value=questions.value.filter(item=>item.id!==question.id);
      progress.value.index=Math.min(index.value,Math.max(0,questions.value.length-1));clearTransient();
      lastCorrected.value=question;
    }
    persist();
  }
  // Flow mode: grade any question in place. The list itself never reshapes here —
  // wrong/favorites removals surface as inline card states instead, keeping scroll stable.
  function submitAt(question: MilitaryQuestion, picked: string[]) {
    const grade=gradeMilitaryAnswer(question,picked);if(grade===null)return;
    progress.value.attempts[question.id]={choices:[...picked],correct:grade};
    delete flowRedoing.value[question.id];delete flowRevealed.value[question.id];
    persist();
  }
  function revealAt(id: string) { flowRevealed.value={...flowRevealed.value,[id]:true}; }
  function redoAt(id: string) { flowRedoing.value={...flowRedoing.value,[id]:true}; const rest={...flowRevealed.value};delete rest[id];flowRevealed.value=rest; }
  function setFlowChoices(id: string, picked: string[]) { flowChoices.value={...flowChoices.value,[id]:picked}; }
  const stats=computed(()=>{
    const all=filterMilitaryQuestions(militaryBank,{...progress.value,scope:progress.value.scope==='favorites'?'favorites':'all'}, {}, favorites.value);
    let done=0,correct=0;
    for(const question of all){const attempt=progress.value.attempts[question.id];if(!attempt)continue;const grade=gradeMilitaryAnswer(question,attempt.choices);if(grade===null)continue;done++;if(grade)correct++;}
    return {done,correct,wrong:done-correct,total:all.filter(isGradeable).length};
  });
  return { progress,questions,current,index,choices,revealed,result,submittedChoices,lastCorrected,warning,stats,favorites,isFavorite,favoriteWarning,flowChoices,flowRevealed,flowRedoing,toggleFavorite,toggleFavoriteAt,setType,setOrder,jump,reveal,redo,submit,submitAt,revealAt,redoAt,setFlowChoices };
}
