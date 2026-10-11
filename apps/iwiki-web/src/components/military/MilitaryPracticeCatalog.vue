<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { MILITARY_PRACTICE_CATEGORIES, militaryGroupsForCategory } from '@/utils/military/bank';
import { militaryRouteQuery, type MilitaryQuery } from '@/composables/military/military-route';
import { loadMilitaryFavorites } from '@/utils/military/favorites';
const props = defineProps<{accountId: string; selection: MilitaryQuery}>();
const category = computed(() => props.selection.section === 'practice' ? MILITARY_PRACTICE_CATEGORIES.find(c => c.id === props.selection.category) : undefined);
const groups = computed(() => militaryGroupsForCategory(category.value?.id ?? ''));
const favoriteCount = ref(0), warning = ref('');
watch(() => props.accountId, id => {
  try { favoriteCount.value = loadMilitaryFavorites(window.localStorage,id).length; warning.value = ''; }
  catch { favoriteCount.value = 0; warning.value = '暂时无法读取收藏记录。'; }
}, {immediate:true});
const icons = [
  'M4 4h6a3 3 0 0 1 3 3v14a4 4 0 0 0-4-2H4V4Zm16 0h-4a3 3 0 0 0-3 3m0 14a4 4 0 0 1 4-2h4V4Z',
  'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
  'M7 3h10v4a5 5 0 0 1-10 0V3Zm0 2H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4M12 12v6m-4 3h8m-7-3h6v3',
];
function groupLink(id: string) {
  return {path:'/military',query:militaryRouteQuery({...props.selection,section:'practice',group:id,scope:'all'})};
}
</script>

<template>
  <section class="military-page military-catalog" aria-label="刷题分类">
    <RouterLink v-if="category" class="military-back" :to="{path:'/military'}">← 返回刷题分类</RouterLink>
    <header class="military-heading">
      <div><p class="military-eyebrow">军理学习 / 刷题练习<span v-if="category"> / {{ category.title }}</span></p>
        <h1>{{ category ? category.title : '选择你的练习方式' }}</h1>
        <p class="military-muted">{{ category ? category.description : '按章节巩固知识，按题库拓展练习，用真题检验学习成果。' }}</p>
      </div>
      <span v-if="category" class="military-total">{{ groups.reduce((n,g)=>n+g.count,0) }}<small>道题目</small></span>
    </header>
    <div v-if="!category" class="military-category-grid">
      <RouterLink v-for="(item,i) in MILITARY_PRACTICE_CATEGORIES" :key="item.id" :data-category="item.id" class="military-category-card" :to="{path:'/military',query:{section:'practice',category:item.id}}">
        <span class="military-category-card__icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="icons[i]"/></svg></span>
        <span class="military-category-card__body"><h2>{{ item.title }}</h2><p>{{ item.description }}</p></span>
        <span class="military-category-card__meta">{{ militaryGroupsForCategory(item.id).length }} {{ item.id==='paper'?'份试卷':'个专题' }} · {{ militaryGroupsForCategory(item.id).reduce((n,g)=>n+g.count,0) }} 题</span>
        <span class="military-category-card__arrow" aria-hidden="true">→</span>
      </RouterLink>
    </div>
    <div v-else class="military-group-grid">
      <RouterLink v-for="(group,i) in groups" :key="group.id" :data-group="group.id" class="military-group-card" :to="groupLink(group.id)">
        <span class="military-group-card__number">{{ String(i+1).padStart(2,'0') }}</span>
        <div><h2>{{ group.title }}</h2><p>{{ group.count }} 道题目<span v-if="category.id==='bank'"> · 单选 / 多选 / 判断</span><span v-else-if="group.category==='appendix'"> · 回忆卷</span></p></div>
        <span class="military-group-card__arrow" aria-hidden="true">→</span>
      </RouterLink>
    </div>
    <RouterLink class="military-favorites-entry" :to="{path:'/military',query:{section:'practice',scope:'favorites'}}">
      <span class="military-favorites-entry__icon" aria-hidden="true">☆</span><div><strong>我的收藏</strong><p>把想再练的题目留下来，随时集中复习</p></div><span>{{ favoriteCount }} 题 <span aria-hidden="true">→</span></span>
    </RouterLink>
    <p v-if="warning" class="military-warning" role="status">{{ warning }}</p>
  </section>
</template>

<style scoped>
.military-catalog{padding-top:42px}.military-heading{margin-bottom:24px}.military-heading .military-muted{margin:8px 0 0}.military-back{display:inline-block;color:var(--course-topic-muted);font-size:12px;text-decoration:none;margin-bottom:20px}.military-back:hover{color:var(--course-topic-blue)}
.military-category-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:0;border:1px solid var(--course-topic-line);border-radius:6px;background:#fff;overflow:hidden}.military-category-card{display:flex;align-items:center;gap:14px;min-height:0;padding:0.85rem 18px;box-sizing:border-box;background:#fff;border:0;text-decoration:none;color:var(--course-topic-ink);transition:background .15s}.military-category-card+.military-category-card{border-top:1px solid var(--course-topic-line)}.military-category-card:hover{background:var(--course-topic-wash)}.military-category-card__icon{display:grid;place-items:center;flex:none;width:40px;height:40px;color:var(--course-topic-blue);background:var(--course-topic-soft);border-radius:6px}.military-category-card__icon svg{width:20px;height:20px}.military-category-card__body{flex:1;min-width:0}.military-category-card h2{font-size:15px;margin:0 0 2px;font-weight:600}.military-category-card p{font-size:12px;color:var(--course-topic-muted);line-height:1.6;margin:0}.military-category-card__meta{flex:none;font-size:12px;color:var(--course-topic-muted)}.military-category-card__arrow{flex:none;font-size:14px;color:var(--course-topic-muted)}
.military-group-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0;border:1px solid var(--course-topic-line);border-radius:6px;background:#fff;overflow:hidden}.military-group-card{display:flex;align-items:center;gap:16px;padding:0.85rem 18px;border:0;border-radius:0;text-decoration:none;color:var(--course-topic-ink);background:#fff;transition:background .15s}.military-group-card:nth-child(n+3){border-top:1px solid var(--course-topic-line)}.military-group-card:nth-child(even){border-left:1px solid var(--course-topic-line)}.military-group-card:hover{background:var(--course-topic-wash)}.military-group-card__number{font-size:13px;font-weight:600;color:var(--course-topic-blue);align-self:flex-start;padding-top:2px}.military-group-card h2{font-size:14px;line-height:1.6;margin:0 0 3px;font-weight:500}.military-group-card p{font-size:12px;margin:0;color:var(--course-topic-muted);line-height:1.6}.military-group-card__arrow{margin-left:auto;color:var(--course-topic-muted)}.military-total{font-size:24px;font-weight:600;color:var(--course-topic-blue)}.military-total small{display:block;text-align:right;font-size:11px;font-weight:400;color:var(--course-topic-muted);margin-top:4px}
.military-favorites-entry{display:flex;align-items:center;gap:14px;padding:0.85rem 18px;margin-top:16px;border:1px solid var(--course-topic-line);border-radius:6px;color:var(--course-topic-ink);text-decoration:none;background:var(--course-topic-wash);transition:background .15s}.military-favorites-entry:hover{background:var(--course-topic-soft)}.military-favorites-entry__icon{font-size:22px;color:var(--course-topic-blue)}.military-favorites-entry strong{font-size:14px;font-weight:600}.military-favorites-entry p{font-size:12px;line-height:1.6;color:var(--course-topic-muted);margin:2px 0 0}.military-favorites-entry>span:last-child{margin-left:auto;white-space:nowrap;color:var(--course-topic-blue);font-size:12px}.military-favorites-entry>span:last-child>span{margin-left:12px}
@media(max-width:700px){.military-group-grid{grid-template-columns:1fr}.military-group-card:nth-child(even){border-left:0}.military-group-card:nth-child(n+2){border-top:1px solid var(--course-topic-line)}.military-category-card{padding:13px 14px}.military-favorites-entry{padding:0.75rem 14px;gap:11px}.military-catalog{padding-top:27px}.military-heading{align-items:center}}
</style>
