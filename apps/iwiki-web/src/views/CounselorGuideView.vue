<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { loadCounselorGuide } from '@/services/counselor-guide';
import { COUNSELOR_AUTHORS } from '@/constants/counselor-authors';
import GuideSourceLink from '@/components/counselor/GuideSourceLink.vue';
import type { CounselorGuide, GuideEntry } from '@/types/counselor-guide';

const route = useRoute();
const data = ref<CounselorGuide>();
const loading = ref(true);
const error = ref('');
const query = ref('');
const filter = ref('全部');
const selectedYear = ref('26届');
const menuOpen = ref(false);
let requestController: AbortController | undefined;
const topicId = computed(() => String(route.params.topic ?? ''));
const topic = computed(() => data.value?.topics.find(item => item.id === topicId.value));
const categories = ['吃好喝好', '住得舒服', '成长参考'];
const matchingTopics = computed(() => {
  const q = query.value.trim().toLowerCase();
  return (data.value?.topics ?? []).filter(item => !q || [item.title, item.description, ...item.entries.map(entry => entry.name), ...item.qa.map(question => question.question)].join(' ').toLowerCase().includes(q));
});
function entryGroups(entry: GuideEntry): string[] {
  return topic.value?.id === 'drinks' ? entry.tags : entry.regions ?? [entry.group];
}
const filters = computed(() => ['全部', ...new Set((topic.value?.entries ?? []).flatMap(entryGroups))]);
const entries = computed(() => {
  const q = query.value.trim().toLowerCase();
  return (topic.value?.entries ?? []).filter(entry =>
    (filter.value === '全部' || entryGroups(entry).includes(filter.value)) &&
    (!q || [entry.name, entry.group, ...entry.tags, ...entry.sections.map(s => s.text), ...entry.notes.map(n => n.text)].join(' ').toLowerCase().includes(q))
  );
});
const entrySections = computed(() => {
  const groups = new Map<string, GuideEntry[]>();
  for (const entry of entries.value) {
    const group = topic.value?.id === 'drinks' ? (filter.value === '全部' ? entry.tags[0] ?? '饮品推荐' : filter.value) : (filter.value === '全部' ? entry.group : filter.value);
    groups.set(group, [...groups.get(group) ?? [], entry]);
  }
  return Array.from(groups, ([name, items]) => ({ name, items }));
});
const visibleQuestions = computed(() => {
  const q = query.value.trim().toLowerCase();
  return (topic.value?.qa ?? []).filter(item => !q || `${item.question} ${item.answer}`.toLowerCase().includes(q));
});
const sources = computed(() => data.value?.sources.filter(source => topic.value?.sources.includes(source.id)) ?? []);
const year = computed(() => topic.value?.years?.find(item => item.label === selectedYear.value) ?? topic.value?.years?.[0]);
async function load() {
  requestController?.abort();
  const request = new AbortController();
  requestController = request;
  loading.value = true;
  error.value = '';
  try { data.value = await loadCounselorGuide(request.signal); }
  catch (e) { if (!request.signal.aborted) error.value = e instanceof Error ? e.message : '加载失败，请重试。'; }
  finally { if (!request.signal.aborted) loading.value = false; }
}
watch(topicId, () => { query.value = ''; filter.value = '全部'; selectedYear.value = '26届'; menuOpen.value = false; });
onMounted(() => { void load(); });
onBeforeUnmount(() => { requestController?.abort(); });
</script>

<template>
  <div class="counselor-guide" data-counselor-guide>
    <div class="guide-topline">
      <RouterLink to="/home">← 学院首页</RouterLink>
      <span>学院分享 / 生活与成长</span>
    </div>
    <div v-if="loading" class="guide-feedback" role="status">正在整理到你的阅读桌上…</div>
    <div v-else-if="error" class="guide-feedback" role="alert"><p>{{ error }}</p><button type="button" @click="load">重新加载</button></div>
    <template v-else-if="data">
      <header v-if="!topicId" class="guide-hero">
        <div class="guide-hero__copy">
          <p class="guide-eyebrow">来自学院集市的好分享</p>
          <h1>听导员的话</h1>
          <p class="guide-hero__lead">吃好喝好，住得舒服，成长路上少一点迷茫。</p>
          <p class="guide-hero__sub">把好帖和评论里的补充放在一起，留下随时能查的生活与成长指南。</p>
          <div class="guide-byline"><img :src="COUNSELOR_AUTHORS[0].avatar" alt="十栖的头像"><span>本期整理自 <b>十栖</b> 的帖子与答疑</span></div>
        </div>
        <div class="guide-hero__drawing" aria-hidden="true"><span class="guide-paper guide-paper--back"></span><span class="guide-paper"><i>分享</i><b>茶 · 食 · 住 · 学</b><em>生活的小经验<br>成长的好提醒</em></span></div>
      </header>
      <div v-if="!topicId" class="guide-landing">
        <div class="guide-landing__toolbar"><p>从你现在关心的事情开始</p><label class="guide-search"><span class="guide-sr-only">搜索专题、店铺或问题</span><input v-model="query" type="search" placeholder="找饮品、店铺或问题…"><span aria-hidden="true">⌕</span></label></div>
        <section v-for="category in categories" v-show="matchingTopics.some(item => item.category === category)" :key="category" class="guide-category">
          <header><h2>{{ category }}</h2><span>{{ category === '吃好喝好' ? '今天吃什么，喝什么' : category === '住得舒服' ? '先聊清楚，再一起住' : '提前了解，慢慢准备' }}</span></header>
          <div class="guide-topic-grid">
            <RouterLink v-for="item in matchingTopics.filter(t => t.category === category)" :key="item.id" :to="`/counselor/${item.id}`" class="guide-topic-card" :class="`tone-${item.accent}`">
              <span class="guide-topic-card__symbol" aria-hidden="true">{{ item.symbol }}</span><span class="guide-topic-card__arrow" aria-hidden="true">↗</span>
              <h3>{{ item.title }}</h3><p>{{ item.description }}</p><span class="guide-topic-card__read">去看看 →</span>
            </RouterLink>
          </div>
        </section>
        <p v-if="!matchingTopics.length" class="guide-feedback">没有找到相关专题，换个关键词试试。</p>
        <p class="guide-editorial">整理自学院论坛分享。导员推荐、同学补充与编辑整理分别标注；具体口味与体验因人而异。</p>
      </div>

      <div v-else-if="topic" class="guide-reading" :class="`tone-${topic.accent}`">
        <button type="button" class="guide-menu-toggle" :aria-expanded="menuOpen" aria-controls="guide-topic-nav" @click="menuOpen = !menuOpen">{{ menuOpen ? '收起专题目录' : '专题目录' }} ☰</button>
        <aside id="guide-topic-nav" class="guide-nav" :class="{ 'is-open': menuOpen }">
          <RouterLink class="guide-nav__all" to="/counselor">← 听导员的话</RouterLink>
          <template v-for="category in categories" :key="category"><p>{{ category }}</p><RouterLink v-for="item in data.topics.filter(t => t.category === category)" :key="item.id" :to="`/counselor/${item.id}`" :aria-current="item.id === topic.id ? 'page' : undefined">{{ item.title }}</RouterLink></template>
        </aside>
        <main class="guide-document" :key="topic.id">
          <header class="guide-document__header"><p class="guide-eyebrow">{{ topic.category }} / 十栖的分享</p><h1>{{ topic.title }}</h1><p class="guide-intro">{{ topic.intro }}</p></header>
          <div v-for="notice in topic.notices" :key="notice" class="guide-notice">{{ notice }}</div>
          <div v-if="topic.kind === 'list'" class="guide-find">
            <label class="guide-search"><span class="guide-sr-only">搜索{{ topic.title }}</span><input v-model="query" type="search" placeholder="搜索名称、推荐菜或口味…"><span aria-hidden="true">⌕</span></label>
            <div class="guide-filters" aria-label="内容分类"><button v-for="option in filters" :key="option" type="button" :aria-pressed="filter === option" @click="filter = option">{{ option }}</button></div>
          </div>

          <div v-if="topic.steps?.length" class="guide-steps"><article v-for="(step, index) in topic.steps" :key="step.title"><span class="guide-step-number">0{{ index + 1 }}</span><div><h2>{{ step.title }}</h2><p>{{ step.text }}</p><GuideSourceLink :source="step.source" /></div></article></div>

          <template v-if="topic.kind === 'destinations'">
            <div class="guide-year-tabs" aria-label="毕业届别"><button v-for="item in topic.years" :key="item.label" type="button" :aria-pressed="selectedYear === item.label" @click="selectedYear = item.label">{{ item.label }}</button></div>
            <section v-if="year" class="guide-destinations">
              <header><h2>{{ year.label }}国（境）外深造去向</h2><span>原帖统计 <b>{{ year.total }}</b> 人</span></header>
              <p v-if="year.label === '25届'" class="guide-table-note">原帖未提供直博情况，表中未标注不表示没有。</p>
              <div class="guide-table-scroll"><table><thead><tr><th scope="col">学校</th><th scope="col">人数</th><th scope="col">原帖提供的培养信息</th></tr></thead><tbody><tr v-for="row in year.rows" :key="row.school"><td>{{ row.school }}</td><td>{{ row.count }}</td><td>{{ row.detail }}</td></tr></tbody></table></div>
              <template v-if="year.additionalRows?.length">
                <h3 class="guide-additional-title">另列：内地办学高校去向</h3>
                <p class="guide-table-note">原帖另外列出以下 4 人，未计入上方国（境）外留学 17 人。</p>
                <div class="guide-table-scroll"><table><thead><tr><th scope="col">学校</th><th scope="col">人数</th><th scope="col">原帖提供的培养信息</th></tr></thead><tbody><tr v-for="row in year.additionalRows" :key="row.school"><td>{{ row.school }}</td><td>{{ row.count }}</td><td>{{ row.detail }}</td></tr></tbody></table></div>
              </template>
              <GuideSourceLink :source="year.source" />
            </section>
          </template>

          <section v-for="group in entrySections" :key="group.name" class="guide-entry-section">
            <header class="guide-group-head"><h2>{{ group.name }}</h2><span aria-hidden="true"></span></header>
            <div class="guide-entry-grid"><article v-for="entry in group.items" :id="entry.id" :key="entry.id" class="guide-entry">
              <header><h3>{{ entry.name }}</h3><span v-if="entry.sections.length" class="guide-label">{{ entry.tags.includes('口味分歧') ? '个人口味' : '导员推荐' }}</span><span v-else class="guide-label guide-label--student">{{ entry.id === 'honor-followup' ? '导员答疑' : '同学补充' }}</span></header>
              <p v-if="entry.warning" class="guide-entry-warning">{{ entry.warning }}</p>
              <div v-if="entry.tags.length" class="guide-entry-tags"><span v-for="tag in entry.tags" :key="tag">{{ tag }}</span></div>
              <div v-for="(part, index) in entry.sections" :key="`${part.source.postId}-${index}`" class="guide-entry-copy"><span v-if="part.region && (entry.regions?.length ?? 0) > 1" class="guide-region-label">{{ part.region }}</span><p>{{ part.text }}</p><GuideSourceLink :source="part.source" /></div>
              <div v-if="entry.notes.length" class="guide-notes"><div v-for="item in entry.notes" :key="`${item.source.kind}-${item.source.recordId}`" class="guide-note" :class="{ 'guide-note--author': item.label.includes('导员') || item.label.includes('答疑') }"><span class="guide-note__label">{{ item.label }}</span><p>{{ item.text }}</p><GuideSourceLink :source="item.source" /></div></div>
            </article></div>
          </section>
          <p v-if="topic.kind === 'list' && !entries.length" class="guide-feedback">没有找到符合条件的内容。<button type="button" @click="query = ''; filter = '全部'">重置筛选</button></p>

          <section v-if="topic.qa.length" class="guide-questions"><header class="guide-group-head"><h2>常见问题</h2><span aria-hidden="true"></span></header><label v-if="topic.kind === 'qa'" class="guide-search"><span class="guide-sr-only">搜索常见问题</span><input v-model="query" type="search" placeholder="找找你关心的问题…"><span aria-hidden="true">⌕</span></label><article v-for="item in visibleQuestions" :key="item.question" class="guide-question"><h3><span aria-hidden="true">Q</span>{{ item.question }}</h3><p>{{ item.answer }}</p><GuideSourceLink :source="item.source" /></article><p v-if="!visibleQuestions.length" class="guide-feedback">没有找到相关问答。</p></section>
          <section v-if="topic.unanswered.length" class="guide-unanswered"><h2>原帖还没有明确回答的问题</h2><p v-for="item in topic.unanswered" :key="item">{{ item }}</p></section>

          <section class="guide-originals"><header class="guide-group-head"><h2>原帖与来源</h2><span aria-hidden="true"></span></header><p class="guide-originals__hint">重要补充已放在上面的条目与问答里，想读完整原文可以在这里展开。</p><details v-for="original in sources" :key="original.id"><summary><span>{{ original.title }}</span><time>{{ original.date }}</time></summary><div class="guide-original-body"><p>{{ original.body }}</p><a :href="original.url" target="_blank" rel="noopener noreferrer">到学院集市阅读原帖与完整讨论 ↗</a><details v-if="original.images.length" class="guide-photos"><summary>原帖照片</summary><div><img v-for="url in original.images" :key="url" :src="url" :alt="`${original.title}的原帖配图，具体对应条目请以原帖为准`" loading="lazy" referrerpolicy="no-referrer"></div></details></div></details></section>
          <footer class="guide-document-footer"><RouterLink to="/counselor">← 返回全部专题</RouterLink><span>编辑整理 · 保留原文与评论出处</span></footer>
        </main>
      </div>
      <div v-else class="guide-feedback"><p>这个专题暂时不存在。</p><RouterLink to="/counselor">返回全部专题</RouterLink></div>
    </template>
  </div>
</template>

<style scoped>
.guide-additional-title{margin:25px 0 12px!important;font-size:16px;font-weight:600}
.counselor-guide{width:100%;max-width:1380px;margin:0 auto;padding:25px 36px 70px;color:#23314b;font-family:var(--iwiki-font)}.counselor-guide *{box-sizing:border-box}.counselor-guide h1,.counselor-guide h2,.counselor-guide h3,.counselor-guide p{margin:0}.counselor-guide a{text-decoration:none}.guide-sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.guide-topline{display:flex;justify-content:space-between;gap:14px;align-items:center;font-size:12px;color:#96a1b2;margin-bottom:23px}.guide-topline>a{color:#73829a}.guide-hero{display:flex;align-items:center;justify-content:space-between;gap:36px;min-height:272px;padding:40px 44px;border:1px solid #e5e7f0;border-radius:8px;background:linear-gradient(125deg,#f7f8fe,#fbf8f4 80%);overflow:hidden}.guide-eyebrow{font-size:11px;letter-spacing:.12em;color:#8992a8;margin-bottom:13px!important}.guide-hero h1{font-family:var(--iwiki-font-display);font-size:40px;letter-spacing:-.05em;font-weight:700}.guide-hero__lead{margin-top:17px!important;font-size:18px;line-height:1.75;color:#51617b}.guide-hero__sub{margin-top:7px!important;font-size:13px;line-height:1.8;color:#8a94a8}.guide-byline{display:flex;gap:10px;align-items:center;margin-top:22px;font-size:11px;color:#8a94a8}.guide-byline img{width:28px;height:28px;object-fit:cover;border-radius:50%}.guide-byline b{color:#65718a;font-weight:500}.guide-hero__drawing{position:relative;flex:none;width:180px;height:170px;margin-right:25px}.guide-paper{position:absolute;width:146px;height:168px;left:12px;top:0;padding:22px;border:1px solid #dcdde8;border-radius:4px;background:#fffdfa;transform:rotate(7deg);box-shadow:0 10px 24px #64535a08;display:flex;flex-direction:column;justify-content:space-between}.guide-paper--back{background:#eef0f8;transform:rotate(-9deg);left:0;top:2px}.guide-paper i{font-style:normal;font-size:11px;color:#a39180;letter-spacing:.16em}.guide-paper b{font-size:14px;font-weight:500;color:#786978;white-space:nowrap}.guide-paper em{font-size:11px;color:#a295a0;line-height:1.8;font-style:normal}.guide-landing{padding-top:28px}.guide-landing__toolbar{display:flex;justify-content:space-between;gap:24px;align-items:center;margin-bottom:33px}.guide-landing__toolbar>p{font-size:13px;color:#8793a7}.guide-search{display:flex;align-items:center;gap:12px;border:1px solid #e3e8ef;border-radius:5px;padding:0 12px;background:#fff;width:min(330px,100%)}.guide-search:focus-within{border-color:#96add5;box-shadow:0 0 0 2px #3370ff09}.guide-search input{width:100%;min-width:0;border:0;background:none;padding:11px 0;outline:none;font:inherit;font-size:12px;color:#34445f}.guide-search input::placeholder{color:#a0aabd}.guide-search>span:last-child{color:#8896ad;font-size:22px}.guide-category{margin-bottom:37px}.guide-category>header{display:flex;align-items:baseline;gap:15px;margin-bottom:16px}.guide-category h2{font-size:21px;font-weight:650;letter-spacing:-.035em}.guide-category>header>span{font-size:11px;color:#97a1b1}.guide-topic-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.tone-rose{--guide-accent:#aa657b;--guide-tint:#faf3f5}.tone-amber{--guide-accent:#a77a42;--guide-tint:#faf6ef}.tone-teal{--guide-accent:#4a8a83;--guide-tint:#f0f7f5}.tone-blue{--guide-accent:#567daa;--guide-tint:#f1f5fa}.tone-violet{--guide-accent:#8870a2;--guide-tint:#f6f3fa}.tone-green{--guide-accent:#778c59;--guide-tint:#f5f7ef}.guide-topic-card{position:relative;padding:24px 27px;border:1px solid #e4e8ef;border-radius:6px;background:linear-gradient(125deg,#fff 30%,var(--guide-tint));color:inherit;transition:border-color .2s,transform .2s}.guide-topic-card:hover{border-color:var(--guide-accent);transform:translateY(-2px)}.guide-topic-card__symbol{display:grid;place-items:center;width:35px;height:35px;border:1px solid #ffffff;background:var(--guide-tint);border-radius:9px;color:var(--guide-accent);font-size:18px;font-family:serif;margin-bottom:18px}.guide-topic-card__arrow{position:absolute;right:26px;top:27px;color:var(--guide-accent);font-size:20px}.guide-topic-card h3{font-size:19px;font-weight:600;letter-spacing:-.035em}.guide-topic-card p{margin-top:9px;font-size:12px;color:#8c97a8;line-height:1.8;max-width:90%}.guide-topic-card__read{display:block;margin-top:23px;font-size:11px;color:var(--guide-accent)}.guide-editorial{padding-top:18px;border-top:1px solid #ebedf3;font-size:11px;color:#9aa4b4;line-height:1.8}.guide-feedback{padding:40px 20px;text-align:center;color:#8491a5;font-size:14px;line-height:1.8}.guide-feedback button{margin:14px 10px;border:1px solid #dbe4f2;background:#fff;border-radius:4px;padding:8px 15px;color:var(--iwiki-primary);font:inherit;cursor:pointer}.guide-feedback a{color:var(--iwiki-primary)}
.guide-reading{display:grid;grid-template-columns:202px minmax(0,1fr);gap:45px}.guide-nav{align-self:start;position:sticky;top:22px;border-right:1px solid #edf0f5;padding-right:19px;padding-top:7px}.guide-nav a{display:block;padding:10px 11px;border-radius:4px;font-size:12px;color:#8390a6;line-height:1.65;margin:3px 0}.guide-nav a[aria-current=page]{background:var(--guide-tint);color:var(--guide-accent);font-weight:600}.guide-nav a:hover{color:var(--guide-accent);background:#f8f9fb}.guide-nav .guide-nav__all{padding-left:9px;margin-bottom:24px;color:#556681}.guide-nav p{font-size:10px;color:#a4adba;margin:22px 0 9px;padding-left:11px;letter-spacing:.08em}.guide-document{min-width:0;max-width:1000px}.guide-document__header{padding:8px 0 20px}.guide-document__header h1{font-family:var(--iwiki-font-display);font-size:31px;letter-spacing:-.04em;font-weight:650;line-height:1.4}.guide-intro{margin-top:17px!important;font-size:14px;line-height:1.95;color:#7d899d;max-width:850px}.guide-notice{font-size:12px;line-height:1.85;padding:12px 16px;border-left:2px solid var(--guide-accent);background:var(--guide-tint);color:#7b8192;margin-bottom:17px}.guide-find{margin:25px 0 33px}.guide-find>.guide-search{width:min(420px,100%);margin-bottom:17px}.guide-filters{display:flex;flex-wrap:wrap;gap:7px}.guide-filters button,.guide-year-tabs button{padding:6px 11px;border:1px solid #e4e8f0;background:#fff;border-radius:4px;font:inherit;font-size:11px;color:#8794a7;cursor:pointer}.guide-filters button[aria-pressed=true],.guide-year-tabs button[aria-pressed=true]{background:var(--guide-tint);border-color:var(--guide-accent);color:var(--guide-accent)}.guide-entry-section{margin-bottom:32px}.guide-group-head{display:flex;align-items:center;gap:17px;margin-bottom:17px}.guide-group-head h2{font-size:19px;font-weight:600;letter-spacing:-.025em}.guide-group-head>span{height:1px;background:#edf0f5;flex:1}.guide-entry-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:17px;align-items:start}.guide-entry{border:1px solid #e6eaf0;border-radius:5px;padding:21px 23px;background:#fff;min-width:0;scroll-margin-top:30px}.guide-entry>header{display:flex;align-items:baseline;justify-content:space-between;gap:12px}.guide-entry h3{font-size:17px;font-weight:600;line-height:1.65}.guide-label{font-size:9px;line-height:1.7;color:var(--guide-accent);background:var(--guide-tint);padding:2px 6px;border-radius:3px;white-space:nowrap}.guide-label--student{color:#8a92a1;background:#f2f4f7}.guide-entry-tags{display:flex;gap:5px;flex-wrap:wrap;margin-top:9px}.guide-entry-tags span{font-size:9px;color:#929dae;padding:2px 5px;background:#f7f8fa;border-radius:2px}.guide-entry-copy{margin-top:14px}.guide-entry-copy+ .guide-entry-copy{padding-top:13px;border-top:1px dashed #eceff3}.guide-entry-copy p,.guide-note p{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px;line-height:1.9;color:#69778e}.guide-region-label{font-size:10px;display:block;color:var(--guide-accent);margin-bottom:6px}.guide-entry-warning{margin-top:11px!important;color:#aa7f45;font-size:11px;background:#fcf7ed;padding:7px 9px;border-radius:3px;line-height:1.7}.guide-notes{margin-top:17px;border-top:1px solid #edf0f5;padding-top:13px}.guide-note{padding-left:11px;border-left:2px solid #e6eaf0;margin-bottom:14px}.guide-note:last-child{margin-bottom:0}.guide-note--author{border-left-color:var(--guide-accent)}.guide-note__label{display:block;font-size:10px;color:#8895aa;margin-bottom:5px}.guide-note p{font-size:12px;color:#8791a1}.guide-note--author .guide-note__label{color:var(--guide-accent)}.guide-steps{margin:27px 0 35px;display:grid;gap:0;border:1px solid #e5eaf2;border-radius:5px;padding:5px 25px}.guide-steps article{display:flex;gap:17px;padding:19px 0;border-bottom:1px solid #edf0f5}.guide-steps article:last-child{border:0}.guide-step-number{color:var(--guide-accent);font-size:17px;font-family:Georgia,serif;padding-top:1px}.guide-steps h2{font-size:16px;font-weight:600;margin-bottom:7px}.guide-steps p{color:#7b879a;font-size:13px;line-height:1.9}.guide-questions{margin:31px 0}.guide-questions>.guide-search{margin-bottom:15px}.guide-question{padding:22px 0;border-bottom:1px solid #edf0f5}.guide-question h3{display:flex;gap:13px;font-size:16px;line-height:1.7;font-weight:600}.guide-question h3>span{color:var(--guide-accent);font-size:14px}.guide-question p{padding-left:24px;margin-top:10px;font-size:13px;color:#78859a;line-height:1.95}.guide-question>.guide-source-link{margin-left:24px}.guide-unanswered{padding:20px 23px;background:#f8f9fb;border:1px solid #e9edf2;border-radius:5px;margin:30px 0}.guide-unanswered h2{font-size:15px;color:#7b879a;font-weight:500;margin-bottom:11px}.guide-unanswered p{font-size:12px;line-height:1.9;color:#929bae;margin-top:7px}.guide-year-tabs{display:flex;gap:9px;margin:25px 0 20px}.guide-year-tabs button{padding:9px 23px;font-size:13px}.guide-destinations{margin-bottom:38px}.guide-destinations>header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:9px 0 19px}.guide-destinations h2{font-size:19px;font-weight:600}.guide-destinations>header>span{font-size:12px;color:#95a0b1}.guide-destinations b{font-size:19px;color:var(--guide-accent);font-weight:500}.guide-table-scroll{overflow:auto;border:1px solid #e5eaf0;border-radius:5px}.guide-destinations table{width:100%;border-collapse:collapse;text-align:left;font-size:13px}.guide-destinations th{font-size:11px;color:#929aae;background:var(--guide-tint);font-weight:500;padding:13px 20px}.guide-destinations td{padding:13px 20px;border-top:1px solid #edf0f5;color:#65748c}.guide-destinations td:nth-child(2){color:var(--guide-accent);width:70px}.guide-destinations td:nth-child(3){font-size:12px;color:#95a0b1}.guide-table-note{font-size:12px;color:#95a0b1;margin-bottom:13px!important}.guide-originals{margin-top:36px;padding-top:25px;border-top:1px solid #e5eaf1}.guide-originals__hint{color:#9aa4b4;font-size:12px;line-height:1.8;margin-bottom:15px!important}.guide-originals>details{border-bottom:1px solid #edf0f5}.guide-originals summary{cursor:pointer;padding:14px 0;color:#75839a;font-size:12px;line-height:1.8}.guide-originals summary>span{margin-right:18px}.guide-originals time{font-size:10px;color:#9ba5b4;white-space:nowrap}.guide-original-body{padding:9px 0 23px}.guide-original-body>p{white-space:pre-wrap;font-size:13px;color:#7c8799;line-height:1.95;overflow-wrap:anywhere}.guide-original-body>a{display:inline-block;font-size:11px;color:var(--iwiki-primary);margin-top:17px}.guide-photos{margin-top:15px}.guide-photos>div{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.guide-photos img{width:100%;max-height:420px;object-fit:contain;background:#f7f8fa;border-radius:5px}.guide-document-footer{display:flex;justify-content:space-between;gap:15px;align-items:center;margin-top:30px;font-size:11px;color:#a4acba}.guide-document-footer a{color:#7c8ca5}.guide-menu-toggle{display:none}.counselor-guide button:focus-visible,.counselor-guide a:focus-visible,.counselor-guide summary:focus-visible{outline:2px solid var(--iwiki-primary);outline-offset:3px}
@media(min-width:1300px){.guide-entry-grid{gap:20px}.guide-entry{padding:23px 25px}}
@media(max-width:1100px){.counselor-guide{padding:23px 26px 70px}.guide-reading{grid-template-columns:175px minmax(0,1fr);gap:28px}.guide-nav{padding-right:13px}.guide-entry-grid{grid-template-columns:1fr}.guide-hero{padding:32px}.guide-hero__drawing{margin-right:0}}
@media(max-width:760px){.counselor-guide{padding:17px 18px 85px}.guide-topline>span{font-size:10px}.guide-hero{padding:29px 24px;min-height:0}.guide-hero h1{font-size:31px}.guide-hero__lead{font-size:15px;margin-top:14px!important}.guide-hero__sub{font-size:12px}.guide-hero__drawing{display:none}.guide-topic-grid{grid-template-columns:1fr}.guide-topic-card{padding:23px}.guide-category>header>span{font-size:10px}.guide-category h2{font-size:20px}.guide-landing__toolbar{align-items:stretch;flex-direction:column;gap:14px;margin-bottom:28px}.guide-landing__toolbar>.guide-search{width:100%}.guide-reading{display:block}.guide-menu-toggle{display:block;width:100%;text-align:left;border:1px solid #e3e8f0;border-radius:4px;background:#fff;padding:11px 14px;font:inherit;font-size:12px;color:#7e8da5;margin-bottom:21px}.guide-nav{display:none;position:static;border-right:0;border-bottom:1px solid #e7ebf1;padding:0 0 18px;margin-bottom:24px}.guide-nav.is-open{display:block}.guide-nav a{font-size:13px}.guide-document__header h1{font-size:27px}.guide-intro{font-size:13px;line-height:1.95}.guide-entry{padding:20px}.guide-entry-grid{grid-template-columns:1fr}.guide-group-head h2{font-size:18px}.guide-steps{padding:3px 18px}.guide-steps article{gap:13px}.guide-question h3{font-size:15px}.guide-destinations>header{align-items:flex-start;flex-direction:column;gap:9px}.guide-destinations table{min-width:390px}.guide-destinations th,.guide-destinations td{padding:12px}.guide-document-footer{align-items:flex-start;flex-direction:column}.guide-photos>div{grid-template-columns:1fr}}
@media(prefers-reduced-motion:reduce){.guide-topic-card{transition:none}.guide-topic-card:hover{transform:none}}
</style>
