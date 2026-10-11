<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { militaryBank, MILITARY_PRACTICE_CATEGORIES, militaryCategoryForGroup, militaryGroupsForCategory } from '@/utils/military/bank';
import { isGradeable } from '@/utils/military/grading';
import { useMilitaryPractice } from '@/composables/military/useMilitaryPractice';
import { militaryRouteQuery, type MilitaryQuery } from '@/composables/military/military-route';
import MilitaryPracticeFlow from './MilitaryPracticeFlow.vue';
import MilitaryFeedbackButton from '@/components/military/MilitaryFeedbackButton.vue';
import type { MilitaryProgress } from '@/types/military';
const props=defineProps<{accountId:string;selection:MilitaryQuery}>();
const practice=useMilitaryPractice(()=>props.accountId,()=>props.selection);
const {progress,questions,current,index,choices,revealed,result,submittedChoices,lastCorrected,warning,stats,favorites,isFavorite,favoriteWarning,toggleFavorite,setType,setOrder,jump,reveal,redo,submit}=practice;
const flow=computed(()=>props.selection.mode==='flow');
const group=computed(()=>militaryBank.groups.find(g=>g.id===props.selection.group));
const router=useRouter();
const category=computed(()=>MILITARY_PRACTICE_CATEGORIES.find(c=>c.id===militaryCategoryForGroup(props.selection.group)));
const categoryGroups=computed(()=>militaryGroupsForCategory(category.value?.id??''));
const questionType=(type:string)=>type==='single'?'单选题':type==='judge'?'判断题':'多选题';
const optionLabel=(value:string)=>current.value?.type==='judge'?(value==='A'?'正确':'错误'):value;
function groupChanged(event:Event){void router.push({path:'/military',query:militaryRouteQuery({...props.selection,category:undefined,group:(event.target as HTMLSelectElement).value})});}
const label=(index:number)=>String.fromCharCode(65+index);
function typeChanged(event:Event){setType((event.target as HTMLSelectElement).value as MilitaryProgress['type']);}
function orderChanged(event:Event){setOrder((event.target as HTMLSelectElement).value as MilitaryProgress['order']);}
function selectSingle(event:Event){
  if(revealed.value)return;
  choices.value=[(event.target as HTMLInputElement).value];
  submit();
}
function optionFeedback(value:string){
  const question=current.value;
  if(!revealed.value||!question||!isGradeable(question))return null;
  if(question.answer!.includes(value))return 'correct';
  return submittedChoices.value.includes(value)?'incorrect':null;
}
</script>

<template>
  <section class="military-page military-practice" aria-label="刷题练习">
    <div class="military-practice__links"><RouterLink :to="{path:'/military'}">← 刷题分类</RouterLink><RouterLink v-if="category" :to="{path:'/military',query:{section:'practice',category:category.id}}">{{ category.title }} / 切换{{ category.id==='paper'?'试卷':'专题' }}</RouterLink></div>
    <header class="military-heading"><div><p class="military-eyebrow">军理学习 / {{ selection.scope==='favorites'?'我的收藏':category?.title }}{{ selection.scope==='wrong'?' / 错题复习':'' }}</p><h1>{{ selection.scope==='favorites'?'我的收藏':group?.title }}</h1></div><span class="military-muted">{{ questions.length }} 道题目</span></header>
    <nav class="military-scope" aria-label="练习范围">
      <RouterLink v-if="selection.scope!=='favorites'" :to="{path:'/military',query:militaryRouteQuery({...selection,scope:'all'})}" :aria-current="selection.scope==='all'?'page':undefined">全部练习</RouterLink>
      <RouterLink v-if="selection.scope!=='favorites'" :to="{path:'/military',query:militaryRouteQuery({...selection,scope:'wrong'})}" :aria-current="selection.scope==='wrong'?'page':undefined">错题复习</RouterLink>
      <RouterLink :to="{path:'/military',query:{section:'practice',scope:'favorites'}}" :aria-current="selection.scope==='favorites'?'page':undefined">我的收藏 · {{ favorites.length }}</RouterLink>
    </nav>
    <div class="military-toolbar">
      <label v-if="selection.scope!=='favorites'" class="military-group">{{ category?.id==='paper'?'试卷':category?.id==='bank'?'题库专题':'章节' }}<select aria-label="章节或试卷" :value="selection.group" @change="groupChanged"><option v-for="bankGroup in categoryGroups" :key="bankGroup.id" :value="bankGroup.id">{{ bankGroup.title }} · {{ bankGroup.count }}题</option></select></label>
      <label>题目类型<select aria-label="题目类型" :value="progress.type" @change="typeChanged"><option value="all">全部题型</option><option value="single">仅单选</option><option value="multi">仅多选</option><option value="judge">仅判断</option></select></label>
      <label>练习顺序<select aria-label="练习顺序" :value="progress.order" @change="orderChanged"><option value="sequence">顺序练习</option><option value="random">随机练习</option></select></label>
      <nav class="military-mode" aria-label="练习模式"><span class="military-mode__label">练习模式</span><div class="military-mode__options"><RouterLink :to="{path:'/military',query:militaryRouteQuery({...selection,mode:'card'})}" :aria-current="!flow?'page':undefined">单题</RouterLink><RouterLink :to="{path:'/military',query:militaryRouteQuery({...selection,mode:'flow'})}" :aria-current="flow?'page':undefined">瀑布</RouterLink></div></nav>
    </div>
    <p v-if="!flow" class="military-progress" role="status">已做 {{ stats.done }} / {{ stats.total }} · 正确率 {{ stats.done?Math.round(stats.correct/stats.done*100):0 }}% · 错题 {{ stats.wrong }}</p>
    <p v-if="!flow&&stats.done===0" class="military-muted">还没有完成过可判分题目。</p>
    <p v-if="favoriteWarning" class="military-warning" role="status">{{ favoriteWarning }}</p>
    <p v-if="warning==='unavailable'" class="military-warning" role="status">浏览器存储不可用，仍可练习；本次记录无法在刷新后保留。</p>
    <p v-else-if="warning==='invalid'" class="military-warning" role="status">部分旧记录无效，已忽略无法核对的内容。</p>
    <div v-if="!current" class="military-empty">{{ selection.scope==='favorites'?(favorites.length?'当前题型下没有收藏题目，请切换题目类型。':'还没有收藏题目。在练习时点击“收藏本题”，即可在这里集中复习。'):selection.scope==='wrong'?'当前筛选下没有错题。可切换章节 / 试卷继续练习。':'当前筛选没有题目，请切换题目类型。' }}</div>
    <MilitaryPracticeFlow v-else-if="flow" :practice="practice" :selection="selection"/>
    <div v-else class="military-practice__body">
      <section v-if="lastCorrected" class="military-answer military-answer--correct" aria-label="上一道错题的答案与解析" aria-live="polite"><strong>上一道错题已答对，已从当前错题列表移除。</strong><p>第 {{ lastCorrected.number }} 题 · 正确答案：{{ lastCorrected.answer?.join('、') }}</p><p class="military-explanation">{{ lastCorrected.explanation || '原题未提供解析' }}</p></section>
      <div class="military-question-meta"><span>{{ militaryBank.groups.find(g=>g.id===current.groupId)?.title }} · {{ questionType(current.type) }}</span><button type="button" class="military-favorite-button" :aria-pressed="isFavorite" @click="toggleFavorite">{{ isFavorite?'★ 已收藏 · 取消收藏':'☆ 收藏本题' }}</button></div>
      <form class="military-question" @submit.prevent="submit">
        <fieldset :disabled="revealed||!isGradeable(current)">
          <legend><span class="military-question__type">{{ questionType(current.type) }} · 第 {{ current.number }} 题</span><span class="military-question__stem">{{ current.stem }}</span></legend>
          <p v-if="!current.options.length" class="military-warning">原题缺少选项。</p><p v-if="!current.answer" class="military-warning">原题缺少答案，无法判分，不计入学习进度和错题。</p>
          <label v-for="(option,optionIndex) in current.options" :key="optionIndex" class="military-option" :class="{'military-option--selected':choices.includes(label(optionIndex)),'military-option--correct':optionFeedback(label(optionIndex))==='correct','military-option--incorrect':optionFeedback(label(optionIndex))==='incorrect'}">
            <input v-if="current.type!=='multi'" :key="current.id+'single'+optionIndex" type="radio" :name="current.id" :value="label(optionIndex)" :checked="choices.includes(label(optionIndex))" @change="selectSingle">
            <input v-else :key="current.id+'multi'+optionIndex" v-model="choices" type="checkbox" :value="label(optionIndex)">
            <span class="military-option__text"><strong>{{ label(optionIndex) }}.</strong> {{ option }}</span>
            <span v-if="optionFeedback(label(optionIndex))" class="military-option__feedback">{{ optionFeedback(label(optionIndex))==='correct'?'✓ 正确答案':'× 选错了' }}</span>
          </label>
        </fieldset>
        <div class="military-actions"><button v-if="current.type==='multi'" class="military-primary" type="submit" :disabled="revealed||!choices.length||!isGradeable(current)">提交答案</button><button type="button" :disabled="revealed" @click="reveal">查看答案</button><button v-if="revealed" type="button" @click="redo">重做本题</button></div>
      </form>
      <section v-if="revealed" class="military-answer" :class="{'military-answer--correct':result===true,'military-answer--incorrect':result===false}" aria-label="答案与解析" aria-live="polite">
        <strong>{{ result===null?'已展示答案，未计入作答':result?'回答正确':'回答错误' }}</strong><p v-if="result!==null">你的选项：{{ submittedChoices.map(optionLabel).join('、') }}</p>
        <p>正确答案：{{ current.answer?.map(optionLabel).join('、') || '原题未提供答案' }}</p><p class="military-explanation">{{ current.explanation || '原题未提供解析' }}</p>
      </section>
      <div class="military-pager"><button type="button" :disabled="index===0" @click="jump(index-1)">上一题</button><span>{{ index+1 }} / {{ questions.length }}</span><button type="button" :disabled="index===questions.length-1" @click="jump(index+1)">下一题</button></div>
      <details class="military-card" open><summary>答题卡</summary><nav aria-label="答题卡" class="military-card__grid"><button v-for="(question,i) in questions" :key="question.id" type="button" :data-question-id="question.id" :aria-current="i===index?'step':undefined" :aria-label="`跳转第 ${i+1} 题${progress.attempts[question.id]?(progress.attempts[question.id].correct?'，已答对':'，错题'):''}`" @click="jump(i)">{{ i+1 }}<small v-if="progress.attempts[question.id]">{{ progress.attempts[question.id].correct?'●':'○' }}</small></button></nav></details>
    </div>
    <MilitaryFeedbackButton :selection="selection" :current-question-id="current?.id" />
  </section>
</template>

<style scoped>
.military-practice__links{display:flex;align-items:center;gap:20px;flex-wrap:wrap;margin-bottom:24px;font-size:12px}.military-practice__links a{color:var(--course-topic-muted);text-decoration:none}.military-practice__links a:hover{color:var(--course-topic-blue)}
.military-scope{display:flex;gap:8px;margin-bottom:20px}.military-scope a{padding:8px 15px;border-radius:6px;color:var(--course-topic-muted);font-size:13px;text-decoration:none}.military-scope a[aria-current=page]{color:var(--course-topic-blue);background:var(--course-topic-soft);font-weight:600}.military-scope a:hover{background:var(--course-topic-wash)}.military-group{flex:1;min-width:220px}.military-group select{width:100%}@media(max-width:600px){.military-group{flex-basis:100%;min-width:0}}
.military-mode{margin-left:auto;display:flex;flex-direction:column;gap:7px;font-size:12px;color:#718198}.military-mode__options{display:inline-flex;border:1px solid #d8e0ed;border-radius:6px;overflow:hidden;background:#fff}.military-mode__options a{padding:7px 16px;font-size:12.5px;color:var(--course-topic-muted);text-decoration:none;border-right:1px solid #d8e0ed}.military-mode__options a:last-child{border-right:0}.military-mode__options a[aria-current=page]{background:var(--course-topic-blue);color:#fff;font-weight:600}.military-mode__options a:not([aria-current=page]):hover{background:var(--course-topic-wash)}
.military-question{margin-top:26px}
.military-progress{font-size:13px;color:var(--course-topic-ink);padding-top:10px}
.military-pager{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:26px 0;font-size:13px;color:var(--course-topic-muted)}
.military-card{border-top:1px solid var(--course-topic-line);padding:20px 0}.military-card summary{font-size:14px;cursor:pointer}.military-card__grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(43px,1fr));gap:7px;margin-top:18px}.military-card__grid button{position:relative;padding:8px 3px;min-height:36px}.military-card__grid button[aria-current=step]{background:var(--course-topic-soft);border-color:var(--course-topic-blue);color:var(--course-topic-blue)}.military-card__grid small{position:absolute;right:3px;top:1px;font-size:9px}
</style>
