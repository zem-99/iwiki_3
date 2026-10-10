<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { militaryBank, MILITARY_PRACTICE_CATEGORIES, militaryCategoryForGroup, militaryGroupsForCategory, militarySourceForGroup } from '@/utils/military/bank';
import { isGradeable } from '@/utils/military/grading';
import { useMilitaryPractice } from '@/composables/military/useMilitaryPractice';
import { militaryRouteQuery, type MilitaryQuery } from '@/composables/military/military-route';
import type { MilitaryProgress } from '@/types/military';
const props=defineProps<{accountId:string;selection:MilitaryQuery}>();
const {progress,questions,current,index,choices,revealed,result,submittedChoices,lastCorrected,warning,stats,favorites,isFavorite,favoriteWarning,toggleFavorite,setType,setOrder,jump,reveal,redo,submit}=useMilitaryPractice(()=>props.accountId,()=>props.selection);
const group=computed(()=>militaryBank.groups.find(g=>g.id===props.selection.group));
const router=useRouter();
const category=computed(()=>MILITARY_PRACTICE_CATEGORIES.find(c=>c.id===militaryCategoryForGroup(props.selection.group)));
const categoryGroups=computed(()=>militaryGroupsForCategory(category.value?.id??''));
const source=computed(()=>militarySourceForGroup(current.value?.groupId??props.selection.group));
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
    </div>
    <p class="military-progress" role="status">已做 {{ stats.done }} / {{ stats.total }} · 正确率 {{ stats.done?Math.round(stats.correct/stats.done*100):0 }}% · 错题 {{ stats.wrong }}</p>
    <p class="military-muted">收藏与学习记录保存在当前浏览器，按登录账号区分。{{ stats.done===0?'还没有完成过可判分题目。':'' }}</p>
    <p v-if="favoriteWarning" class="military-warning" role="status">{{ favoriteWarning }}</p>
    <p v-if="warning==='unavailable'" class="military-warning" role="status">浏览器存储不可用，仍可练习；本次记录无法在刷新后保留。</p>
    <p v-else-if="warning==='invalid'" class="military-warning" role="status">部分旧记录无效，已忽略无法核对的内容。</p>
    <section v-if="lastCorrected" class="military-answer military-answer--correct" aria-label="上一道错题的答案与解析" aria-live="polite"><strong>上一道错题已答对，已从当前错题列表移除。</strong><p>第 {{ lastCorrected.number }} 题 · 正确答案：{{ lastCorrected.answer?.join('、') }}</p><p class="military-explanation">{{ lastCorrected.explanation || '原题未提供解析' }}</p></section>
    <div v-if="!current" class="military-empty">{{ selection.scope==='favorites'?(favorites.length?'当前题型下没有收藏题目，请切换题目类型。':'还没有收藏题目。在练习时点击“收藏本题”，即可在这里集中复习。'):selection.scope==='wrong'?'当前筛选下没有错题。可切换章节 / 试卷继续练习。':'当前筛选没有题目，请切换题目类型。' }}</div>
    <div v-else class="military-practice__body">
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
      <details class="military-card" open><summary>答题卡 <small>点击题号跳转；● 正确，○ 错题</small></summary><nav aria-label="答题卡" class="military-card__grid"><button v-for="(question,i) in questions" :key="question.id" type="button" :data-question-id="question.id" :aria-current="i===index?'step':undefined" :aria-label="`跳转第 ${i+1} 题${progress.attempts[question.id]?(progress.attempts[question.id].correct?'，已答对':'，错题'):''}`" @click="jump(i)">{{ i+1 }}<small v-if="progress.attempts[question.id]">{{ progress.attempts[question.id].correct?'●':'○' }}</small></button></nav></details>
    </div>
    <footer class="military-source">题库来源：<a v-if="source.url" :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.author }}</a><span v-else>{{ source.author }}</span> · 导入 {{ source.importedOn }}。答案沿用原资料；原题未提供解析时不补写解析。</footer>
  </section>
</template>

<style scoped>
.military-practice__links{display:flex;align-items:center;gap:20px;flex-wrap:wrap;margin-bottom:24px;font-size:12px}.military-practice__links a{color:var(--course-topic-muted);text-decoration:none}.military-practice__links a:hover{color:var(--course-topic-blue)}.military-question-meta{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:24px 0 0;font-size:11px;color:var(--course-topic-muted)}.military-favorite-button{flex:none;min-height:38px}.military-favorite-button[aria-pressed=true]{background:#fff7df;color:#8a671a;border-color:#e8d8a0}
.military-scope{display:flex;gap:8px;margin-bottom:20px}.military-scope a{padding:8px 15px;border-radius:6px;color:var(--course-topic-muted);font-size:13px;text-decoration:none}.military-scope a[aria-current=page]{color:var(--course-topic-blue);background:var(--course-topic-soft);font-weight:600}.military-scope a:hover{background:var(--course-topic-wash)}.military-group{flex:1;min-width:220px}.military-group select{width:100%}@media(max-width:600px){.military-group{flex-basis:100%;min-width:0}}

.military-question{margin-top:26px}.military-question fieldset{padding:0;border:0;min-width:0}.military-question legend{width:100%;padding:0;margin-bottom:18px}.military-question__type{display:block;font-size:12px;color:var(--course-topic-blue);margin-bottom:12px}.military-question__stem{display:block;font-size:18px;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere;font-weight:600}
.military-option{display:flex;align-items:flex-start;gap:12px;margin:10px 0;padding:14px 16px;border:1px solid var(--course-topic-line);border-radius:6px;cursor:pointer;line-height:1.8;font-size:14px;overflow-wrap:anywhere}.military-option input{margin:5px 0 0;flex:none;accent-color:var(--course-topic-blue)}.military-option--selected{background:var(--course-topic-soft);border-color:#b7caee}.military-option span{white-space:pre-wrap}.military-option strong{margin-right:6px}.military-question fieldset:disabled .military-option{cursor:default}
.military-option__text{flex:1;min-width:0}.military-option .military-option__feedback{align-self:center;flex:none;font-size:12px;font-weight:600;white-space:nowrap}.military-option--correct{background:#edf8f1;border-color:#93c9a5;color:#226541}.military-option--incorrect{background:#fff0f0;border-color:#e8aaaa;color:#982e2e}.military-option--correct input{accent-color:#226541}.military-option--incorrect input{accent-color:#982e2e}
.military-progress{font-size:13px;color:var(--course-topic-ink);padding-top:10px}.military-answer{margin:22px 0;padding:20px;border-left:3px solid var(--course-topic-blue);background:var(--course-topic-wash);font-size:14px;line-height:1.8}.military-answer--correct{background:#edf8f1;border-color:#3d9159;color:#226541}.military-answer--incorrect{background:#fff0f0;border-color:#c45252;color:#982e2e}.military-explanation{white-space:pre-wrap;overflow-wrap:anywhere}.military-pager{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:26px 0;font-size:13px;color:var(--course-topic-muted)}
.military-card{border-top:1px solid var(--course-topic-line);padding:20px 0}.military-card summary{font-size:14px;cursor:pointer}.military-card summary small{font-size:11px;color:var(--course-topic-muted);margin-left:10px}.military-card__grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(43px,1fr));gap:7px;margin-top:18px}.military-card__grid button{position:relative;padding:8px 3px;min-height:36px}.military-card__grid button[aria-current=step]{background:var(--course-topic-soft);border-color:var(--course-topic-blue);color:var(--course-topic-blue)}.military-card__grid small{position:absolute;right:3px;top:1px;font-size:9px}.military-source{border-top:1px solid var(--course-topic-line);padding-top:18px;margin-top:20px;font-size:11px;line-height:1.8;color:var(--course-topic-muted)}.military-source a{color:var(--course-topic-blue)}
@media(max-width:600px){.military-question__stem{font-size:16px}.military-option{padding:12px;font-size:13px}.military-card summary small{display:block;margin:7px 0 0 18px}}
</style>
