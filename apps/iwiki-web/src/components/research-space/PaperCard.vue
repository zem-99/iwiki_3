<script setup lang="ts">
import { computed, ref } from 'vue';

type Paper = {
  key: string; chineseTitle: string; originalTitle: string; year: string; venue: string;
  category?: 'classic' | 'recent' | 'local'; facet?: string; summary?: string;
  digest?: null | { problem?: string; approach?: string; conclusion?: string };
  sourceUrl?: string | null; codeUrl?: string | null; citation?: string; basis?: string;
  href?: string | null; professorNames?: string[];
};

const props = defineProps<{ paper: Paper }>();
const expanded = ref(false);
const citationOpen = ref(false);
const categoryLabel = computed(() => ({ classic: '经典基础', recent: '近期进展', local: '学院成果' }[props.paper.category || 'local']));
const showOriginalTitle = computed(() => {
  const normalize = (value: string | undefined) => (value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  return Boolean(normalize(props.paper.originalTitle)) && normalize(props.paper.originalTitle) !== normalize(props.paper.chineseTitle);
});
</script>

<template>
  <article class="paper-card" :class="{ 'paper-title-card': !paper.digest }">
    <div class="paper-top">
      <span v-if="paper.digest" class="paper-category" :class="paper.category || 'local'">{{ categoryLabel }}</span>
      <span>{{ paper.venue || '公开著录' }}<template v-if="paper.year"> · {{ paper.year }}</template></span>
      <span v-if="paper.facet" class="facet-label">{{ paper.facet }}</span>
      <span v-else-if="!paper.digest" class="facet-label">仅题名</span>
    </div>
    <h3><RouterLink v-if="paper.href" :to="paper.href">{{ paper.chineseTitle }}</RouterLink><span v-else>{{ paper.chineseTitle }}</span></h3>
    <div v-if="showOriginalTitle" class="paper-original">{{ paper.originalTitle }}</div>
    <p v-if="paper.summary" class="paper-summary">{{ paper.summary }}</p>

    <div v-if="expanded && paper.digest" class="paper-expanded">
      <div class="guide-status">摘要导读 · 未作全文评审</div>
      <div class="guide-part"><h4>解决什么问题</h4><p>{{ paper.digest.problem }}</p></div>
      <div class="guide-part"><h4>作者怎么做</h4><p>{{ paper.digest.approach }}</p></div>
      <div class="guide-part"><h4>结论与适用边界</h4><p>{{ paper.digest.conclusion }}</p></div>
      <div v-if="paper.basis" class="source-line">整理依据：{{ paper.basis }}<template v-if="paper.sourceUrl"> · <a :href="paper.sourceUrl" target="_blank" rel="noopener noreferrer">摘要来源 ↗</a></template></div>
    </div>

    <div v-if="paper.citation" class="citation-detail" :class="{ open: citationOpen }">
      <button type="button" @click="citationOpen = !citationOpen">官网完整著录 · 作者、年份、会议与标注 <span>›</span></button>
      <p v-if="citationOpen">{{ paper.citation }}</p>
    </div>

    <div v-if="paper.digest" class="paper-bottom">
      <button type="button" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? '收起摘要导读' : '展开摘要导读' }} <span>›</span></button>
      <RouterLink v-if="paper.href" :to="paper.href">进入论文文档 →</RouterLink>
      <a v-if="paper.sourceUrl" :href="paper.sourceUrl" target="_blank" rel="noopener noreferrer">摘要来源 ↗</a>
      <a v-if="paper.codeUrl" :href="paper.codeUrl" target="_blank" rel="noopener noreferrer">作者代码 ↗</a>
      <span v-if="paper.professorNames?.length" class="author-link">{{ paper.professorNames.join('、') }}</span>
    </div>
  </article>
</template>

<style scoped>
.paper-card{margin-bottom:12px;padding:18px 20px;border:1px solid #e4eaf3;border-radius:7px;background:#fff;color:#25334b;transition:border-color .18s ease,box-shadow .18s ease}.paper-card:hover{border-color:#c3d2e8;box-shadow:0 7px 20px rgba(50,82,126,.07)}
.paper-top{display:flex;align-items:center;gap:9px;color:#9aa7b9;font-size:10px}.paper-category,.facet-label{padding:3px 7px;border-radius:3px;background:#f1f5fb;color:#7187a8;font-weight:600}.paper-category.local{background:#eaf2ff;color:#4c72ab}.paper-category.classic{background:#f4f0ff;color:#8067a9}.paper-category.recent{background:#eef8f3;color:#57856f}
.paper-card h3{margin:10px 0 0;font-size:15px;font-weight:600;line-height:1.8;color:#465f82}.paper-card h3 a{color:inherit;text-decoration:none}.paper-card h3 a:hover{color:#3567d5}
.paper-original{margin-top:5px;color:#9aa7b9;font-size:10px;line-height:1.7;overflow-wrap:anywhere}.paper-summary{margin:10px 0 0;color:#718198;font-size:13px;line-height:1.9}
.paper-expanded{margin:15px -2px 0;padding:16px 17px;border-radius:6px;background:#f7f9fc}.guide-status{margin-bottom:13px;color:#7795c4;font-size:10px}.guide-part+.guide-part{margin-top:14px}.guide-part h4{margin:0 0 5px;color:#516b8f;font-size:12px}.guide-part p{margin:0;color:#718198;font-size:12px;line-height:1.9}.source-line{margin-top:14px;padding-top:11px;border-top:1px solid #e6ebf3;color:#8d9bad;font-size:10px;line-height:1.7}.source-line a{color:#3567b7;text-decoration:none}
.citation-detail{margin-top:12px}.citation-detail>button{display:flex;width:100%;align-items:center;justify-content:space-between;border:0;background:none;padding:0;color:#7c8fa9;font:inherit;font-size:10px;text-align:left;cursor:pointer}.citation-detail>button span{font-size:16px;transition:transform .18s}.citation-detail.open>button span{transform:rotate(90deg)}.citation-detail p{margin:8px 0 0;padding:10px 12px;border-left:2px solid #dce6f5;background:#fafcff;color:#718198;font-size:11px;line-height:1.8}
.paper-bottom{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:15px;padding-top:11px;border-top:1px solid #eef1f6;color:#3567b7;font-size:12px}.paper-bottom button,.paper-bottom a{border:0;background:none;padding:0;color:inherit;font:inherit;font-size:inherit;text-decoration:none;cursor:pointer}.paper-bottom button:hover,.paper-bottom a:hover{color:#174cae}.paper-bottom .author-link{margin-left:auto;color:#8798b0}
.paper-title-card{padding-top:15px;padding-bottom:15px}.paper-title-card h3{font-size:13px}.paper-title-card .citation-detail{margin-top:8px}
@media(max-width:680px){.paper-card{padding:16px}.paper-card h3{font-size:13px}.paper-summary{font-size:11px}.paper-original,.paper-top{font-size:9px}.paper-bottom{gap:10px;font-size:10px}.paper-bottom .author-link{width:100%;margin-left:0}.paper-expanded{padding:14px}}
</style>
