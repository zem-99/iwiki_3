import { computed, ref, watch } from 'vue';
import { militaryBank, filterMilitaryQuestions } from '../../utils/military/bank';
import { gradeMilitaryAnswer, isGradeable } from '../../utils/military/grading';
import { orderMilitaryQuestions } from '../../utils/military/ordering';
import { createMilitaryProgress, loadMilitaryProgressResult, saveMilitaryProgress } from '../../utils/military/progress';
import type { MilitaryProgressWarning } from '../../utils/military/progress';
import type { MilitaryProgress, MilitaryQuestion } from '../../types/military';
import type { MilitaryQuery } from './military-route';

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
  const index = computed(() => progress.value.index);
  const current = computed(() => questions.value[index.value]);
  function storage() { return options.storage ?? window.localStorage; }
  function persist() {
    if (!account()) return;
    try { if (!saveMilitaryProgress(storage(),account(),progress.value)) warning.value='unavailable'; }
    catch { warning.value='unavailable'; }
  }
  function clearTransient() { choices.value=[]; revealed.value=false; result.value=null; submittedChoices.value=[]; lastCorrected.value=null; }
  function rebuild(keepIndex=false) {
    questions.value=orderMilitaryQuestions(filterMilitaryQuestions(militaryBank,progress.value,progress.value.attempts),progress.value.order,options.random);
    progress.value.index=keepIndex ? Math.min(progress.value.index,Math.max(0,questions.value.length-1)) : 0;
    clearTransient();
  }
  watch(account, id => {
    warning.value=null;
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
    progress.value.groupId=group;progress.value.scope=scope as 'all'|'wrong';rebuild();persist();
  },{flush:'sync'});
  function setType(type:MilitaryProgress['type']) { if(progress.value.type===type)return;progress.value.type=type;rebuild();persist(); }
  function setOrder(order:MilitaryProgress['order']) { if(progress.value.order===order)return;progress.value.order=order;rebuild();persist(); }
  function jump(value:number) {
    if(!Number.isInteger(value)||value<0||value>=questions.value.length)return;
    progress.value.index=value;clearTransient();persist();
  }
  function reveal() { revealed.value=true; }
  function redo() { clearTransient(); }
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
  const stats=computed(()=>{
    const all=filterMilitaryQuestions(militaryBank,{...progress.value,scope:'all'});
    let done=0,correct=0;
    for(const question of all){const attempt=progress.value.attempts[question.id];if(!attempt)continue;const grade=gradeMilitaryAnswer(question,attempt.choices);if(grade===null)continue;done++;if(grade)correct++;}
    return {done,correct,wrong:done-correct,total:all.filter(isGradeable).length};
  });
  return { progress,questions,current,index,choices,revealed,result,submittedChoices,lastCorrected,warning,stats,setType,setOrder,jump,reveal,redo,submit };
}
