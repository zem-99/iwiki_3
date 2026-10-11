<script setup lang="ts">
import { computed } from 'vue';
import { militaryBank } from '@/utils/military/bank';
import { isGradeable } from '@/utils/military/grading';
import type { MilitaryPracticeContext } from '@/composables/military/useMilitaryPractice';
import type { MilitaryQuery } from '@/composables/military/military-route';
import type { MilitaryQuestion } from '@/types/military';
const props=defineProps<{practice:MilitaryPracticeContext;selection:MilitaryQuery}>();
const {progress,questions,favorites}=props.practice;
const label=(index:number)=>String.fromCharCode(65+index);
const questionType=(type:string)=>type==='single'?'单选题':type==='judge'?'判断题':'多选题';
const optionLabel=(question:MilitaryQuestion,value:string)=>question.type==='judge'?(value==='A'?'正确':'错误'):value;
const anchorId=(id:string)=>`military-flow-${id}`;
function attemptFor(question:MilitaryQuestion){return progress.value.attempts[question.id];}
function isDone(question:MilitaryQuestion){return !!attemptFor(question)&&!props.practice.flowRedoing.value[question.id];}
function revealedOnly(question:MilitaryQuestion){return !isDone(question)&&!!props.practice.flowRevealed.value[question.id];}
function showingAnswer(question:MilitaryQuestion){return isDone(question)||revealedOnly(question);}
function pickedFor(question:MilitaryQuestion){return props.practice.flowChoices.value[question.id]??[];}
function selectedFor(question:MilitaryQuestion,value:string){return isDone(question)?(attemptFor(question)?.choices.includes(value)??false):pickedFor(question).includes(value);}
function optionFeedback(question:MilitaryQuestion,value:string){
  if(!showingAnswer(question)||!isGradeable(question))return null;
  if(question.answer!.includes(value))return 'correct';
  return isDone(question)&&attemptFor(question)!.choices.includes(value)?'incorrect':null;
}
function removedNote(question:MilitaryQuestion){
  if(props.selection.scope==='wrong'&&progress.value.attempts[question.id]?.correct)return '已答对 · 已移出错题复习';
  if(props.selection.scope==='favorites'&&!favorites.value.includes(question.id))return '已移出收藏夹';
  return null;
}
function selectSingle(question:MilitaryQuestion,value:string){
  if(showingAnswer(question))return;
  props.practice.setFlowChoices(question.id,[value]);
  props.practice.submitAt(question,[value]);
}
function toggleMulti(question:MilitaryQuestion,value:string,event:Event){
  const {checked}=(event.target as HTMLInputElement);
  const current=pickedFor(question).filter(item=>item!==value);
  props.practice.setFlowChoices(question.id,checked?[...current,value]:current);
}
function submitFlow(question:MilitaryQuestion){
  const picked=pickedFor(question);if(!picked.length)return;
  props.practice.submitAt(question,picked);
}
function scrollToIndex(index:number){
  const question=questions.value[index];if(!question)return;
  document.getElementById(anchorId(question.id))?.scrollIntoView?.({behavior:'smooth',block:'start'});
}
function resultText(question:MilitaryQuestion){return attemptFor(question)?.correct?'回答正确':'回答错误';}
function submittedText(question:MilitaryQuestion){return (attemptFor(question)?.choices??[]).map(value=>optionLabel(question,value)).join('、');}
const doneCount=computed(()=>questions.value.filter(q=>q.id in progress.value.attempts).length);
const correctCount=computed(()=>questions.value.filter(q=>progress.value.attempts[q.id]?.correct).length);
const firstUndone=computed(()=>{
  const index=questions.value.findIndex(q=>!isDone(q)&&!removedNote(q));
  return index;
});
const totalCount=computed(()=>questions.value.length);
</script>

<template>
  <div class="military-flow">
    <div class="military-flow__bar" role="status">
      <span>已做 {{ doneCount }} / {{ totalCount }} · 正确率 {{ doneCount?Math.round(correctCount/doneCount*100):0 }}% · 错题 {{ doneCount-correctCount }}</span>
      <button v-if="firstUndone>=0" type="button" @click="scrollToIndex(firstUndone)">继续未做 · 第 {{ firstUndone+1 }} 题</button>
      <span v-else class="military-flow__bar-complete">全部题目已完成</span>
    </div>
    <article v-for="(question,i) in questions" :id="anchorId(question.id)" :key="question.id" :data-question-id="question.id" class="military-flow__card" :class="{'military-flow__card--removed':!!removedNote(question)}">
      <div class="military-question-meta">
        <span>{{ militaryBank.groups.find(g=>g.id===question.groupId)?.title }} · {{ questionType(question.type) }} · 第 {{ question.number }} 题 · {{ i+1 }}/{{ questions.length }}</span>
        <button type="button" class="military-favorite-button" :aria-pressed="favorites.includes(question.id)" @click="props.practice.toggleFavoriteAt(question)">{{ favorites.includes(question.id)?'★ 已收藏 · 取消收藏':'☆ 收藏本题' }}</button>
      </div>
      <p v-if="removedNote(question)" class="military-flow__removed">{{ removedNote(question) }}</p>
      <form class="military-question" @submit.prevent="submitFlow(question)">
        <fieldset :disabled="showingAnswer(question)||!isGradeable(question)">
          <legend><span class="military-question__type">{{ questionType(question.type) }} · 第 {{ question.number }} 题</span><span class="military-question__stem">{{ question.stem }}</span></legend>
          <p v-if="!question.options.length" class="military-warning">原题缺少选项。</p><p v-if="!question.answer" class="military-warning">原题缺少答案，无法判分，不计入学习进度和错题。</p>
          <label v-for="(option,optionIndex) in question.options" :key="optionIndex" class="military-option" :class="{'military-option--selected':selectedFor(question,label(optionIndex)),'military-option--correct':optionFeedback(question,label(optionIndex))==='correct','military-option--incorrect':optionFeedback(question,label(optionIndex))==='incorrect'}">
            <input v-if="question.type!=='multi'" type="radio" :name="question.id" :value="label(optionIndex)" :checked="selectedFor(question,label(optionIndex))" @change="selectSingle(question,label(optionIndex))">
            <input v-else type="checkbox" :value="label(optionIndex)" :checked="selectedFor(question,label(optionIndex))" @change="toggleMulti(question,label(optionIndex),$event)">
            <span class="military-option__text"><strong>{{ label(optionIndex) }}.</strong> {{ option }}</span>
            <span v-if="optionFeedback(question,label(optionIndex))" class="military-option__feedback">{{ optionFeedback(question,label(optionIndex))==='correct'?'✓ 正确答案':'× 选错了' }}</span>
          </label>
        </fieldset>
        <div class="military-actions">
          <button v-if="question.type==='multi'" class="military-primary" type="submit" :disabled="showingAnswer(question)||!pickedFor(question).length||!isGradeable(question)">提交答案</button>
          <button type="button" :disabled="showingAnswer(question)" @click="props.practice.revealAt(question.id)">查看答案</button>
          <button v-if="showingAnswer(question)" type="button" @click="props.practice.redoAt(question.id)">重做本题</button>
          <button v-if="showingAnswer(question)&&i<questions.length-1" type="button" class="military-flow__next" @click="scrollToIndex(i+1)">下一题 ↓</button>
        </div>
      </form>
      <section v-if="showingAnswer(question)" class="military-answer" :class="{'military-answer--correct':isDone(question)&&attemptFor(question)?.correct===true,'military-answer--incorrect':isDone(question)&&attemptFor(question)?.correct===false}" :aria-label="`第 ${question.number} 题答案与解析`">
        <strong>{{ isDone(question)?resultText(question):'已展示答案，未计入作答' }}</strong><p v-if="isDone(question)">你的选项：{{ submittedText(question) }}</p>
        <p>正确答案：{{ question.answer?.map(value=>optionLabel(question,value)).join('、') || '原题未提供答案' }}</p><p class="military-explanation">{{ question.explanation || '原题未提供解析' }}</p>
      </section>
    </article>
    <div v-if="totalCount&&firstUndone<0" class="military-flow__finish">已做完当前列表的全部题目。</div>
  </div>
</template>

<style scoped>
.military-flow{margin-top:6px}
.military-flow__bar{position:sticky;top:0;z-index:6;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:18px 0 4px;padding:9px 14px;background:#fff;border:1px solid var(--course-topic-line);border-radius:7px;font-size:12.5px;color:var(--course-topic-ink);box-shadow:0 2px 10px rgb(35 53 82 / 6%)}
.military-flow__bar button{padding:5px 11px;flex:none}
.military-flow__bar-complete{color:#226541;font-weight:600}
.military-flow__card{padding:22px 0 26px;border-bottom:1px solid var(--course-topic-line);scroll-margin-top:64px}
.military-flow__card--removed{opacity:.72}
.military-flow__removed{margin:10px 0 0;font-size:12px;font-weight:600;color:#226541}
.military-flow__next{border-color:#b7caee}
.military-flow__finish{padding:26px 15px;text-align:center;font-size:13px;color:var(--course-topic-muted)}
</style>
