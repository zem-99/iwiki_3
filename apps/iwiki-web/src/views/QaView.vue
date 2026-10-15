<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import QaIcon from '@/components/QaIcon.vue';
import { qaSearchText } from '@/utils/qa-search';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/services/api';
import type { QaQuestion, QaDirectory, QaGuide } from '@/types/qa';

const route = useRoute(), router = useRouter();
const param = (key: string) => typeof route.query[key] === 'string' ? route.query[key] as string : '';
const theme = computed(() => param('theme')), group = computed(() => param('group')), scene = computed(() => param('scene'));
const filter = computed<'all'|'open'|'answered'>(() => param('status') === 'open' ? 'open' : param('status') === 'answered' ? 'answered' : 'all');
const offset = computed(() => { const n = Number(param('offset')); return Number.isSafeInteger(n) && n >= 0 ? n : 0; });
const questions = ref<QaQuestion[]>([]), guides = ref<QaGuide[]>([]);
const recommendationPool = ref<QaQuestion[]>([]), recentPageIds = ref<string[]>([]);
const directory = ref<QaDirectory>({ themes: [], groups: [], scenes: [], uncategorized: 0 });
const directoryTotal = computed(() => directory.value.themes.reduce((sum, item) => sum + item.count, directory.value.uncategorized));
const loading = ref(false), error = ref('');
const questionDraft = ref(qaSearchText(param('q')));
const searchInfo = ref<{mode:'keyword'|'hybrid';degraded:boolean}>();
const examples = ['宿舍花洒坏了怎么报修', '南校怎么去中珠', '体育积分怎么获得'];
const expanded = ref(''), draft = ref(''), sending = ref(false);
const visible = questions, total = ref(0), pageSize = 20;
const hasDirectoryFilter = computed(() => Boolean(theme.value || group.value || scene.value));
const selectionLabel = computed(() => directory.value.groups.find(g => g.id === group.value)?.name
  || directory.value.scenes.find(s => s.id === scene.value)?.name
  || directory.value.themes.find(t => t.id === theme.value)?.name
  || (group.value === 'uncategorized' ? '未分类问题' : '全部问题'));
const isHome = computed(() => !param('view') && !param('q') && !param('question')
  && !theme.value && !group.value && !scene.value && filter.value === 'all' && offset.value === 0);
const groupName = (id: string) => directory.value.groups.find(g => g.id === id)?.name;
const directoryExamples = (themeId: string) => recommendationPool.value.filter(q => q.classification?.theme === themeId).slice(0, 2);
const recommendations = computed(() => {
  const readPages = new Set(recentPageIds.value);
  const interests = new Set(recommendationPool.value.filter(q => q.pageId && readPages.has(q.pageId)).map(q => q.classification?.group).filter(Boolean));
  return [...recommendationPool.value].sort((a, b) => {
    const score = (q: QaQuestion) => (q.pageId && readPages.has(q.pageId) ? 100 : 0)
      + (q.classification?.group && interests.has(q.classification.group) ? 20 : 0)
      + Math.min(q.replyCount, 10);
    return score(b) - score(a) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
  }).slice(0, 5).map(question => ({ question, reason: question.pageId && readPages.has(question.pageId)
    ? '来自你最近阅读的文档' : question.classification?.group && interests.has(question.classification.group)
      ? '与你最近阅读的主题相关' : '已有同学回答' }));
});
let version = 0;

function updateQuery(changes: Record<string, string | undefined>, reset = true) {
  void router.push({ query: { ...route.query, ...changes, ...(reset ? { offset: undefined, question: undefined } : {}) } });
}
function selectTheme(id: string) { updateQuery({ theme: id || undefined, group: undefined, scene: undefined }); }
function selectGroup(id: string, parent?: string) { updateQuery({ theme: parent, group: id, scene: undefined }); }
function selectScene(id: string) { updateQuery({ theme: undefined, group: undefined, scene: id }); }
function changePage(delta: number) { updateQuery({ offset: String(Math.max(0, offset.value + delta * pageSize)), question: undefined }, false); }
function openDirectory() { questionDraft.value = ''; void router.push({ query: {} }); }
function openAllQuestions() { questionDraft.value = ''; void router.push({ query: { view: 'all' } }); }
function submitSearch() {
  const q = qaSearchText(questionDraft.value).trim();
  if (!q || loading.value) return;
  if (q === param('q')) { void load(); return; }
  updateQuery({q,view:undefined});
}
function highlightParts(text: string, terms: string[]) {
  const found = terms.filter(Boolean).sort((a,b)=>b.length-a.length);
  if (!found.length) return [{text,marked:false}];
  const pattern = found.map(term=>term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  return text.split(new RegExp('('+pattern+')','gi')).filter(Boolean).map(part=>({text:part,marked:found.some(term=>term.toLocaleLowerCase()===part.toLocaleLowerCase())}));
}
async function loadRecommendations() {
  const [qaResult, recentResult] = await Promise.allSettled([
    api.getQaQuestions({ status: 'answered', limit: 100, offset: 0 }), api.getRecentRead(),
  ]);
  if (qaResult.status === 'fulfilled') recommendationPool.value = qaResult.value.questions.filter(q => q.replyCount > 0);
  if (recentResult.status === 'fulfilled') recentPageIds.value = recentResult.value.records.slice(0, 20).map(entry => entry.record.pageId);
}
async function load() {
  const current = ++version; loading.value = true; error.value = ''; searchInfo.value = undefined; guides.value = [];
  try {
    const result = await api.getQaQuestions({ q: qaSearchText(param('q')), status: filter.value, limit: pageSize, offset: offset.value, theme: theme.value, group: group.value, scene: scene.value });
    if (current !== version) return;
    questions.value = result.questions; total.value = result.total ?? result.questions.length;
    if (result.directory) directory.value = result.directory;
    guides.value = result.guides ?? []; searchInfo.value = result.search;
    if (typeof route.query.question === 'string' && result.questions.some(q => q.id === route.query.question)) expanded.value = route.query.question;
  } catch(e) { if (current === version) error.value = e instanceof Error ? e.message : '加载失败，请重试'; }
  finally { if (current === version) loading.value = false; }
}
watch(() => param('q'), q => { questionDraft.value = qaSearchText(q); });
// Section anchors only scroll; preserve unfinished replies on hash-only navigation.
watch(() => JSON.stringify([route.path, route.query]), () => {
  // 离开 /qa 时不重置状态、不再发起请求。
  if (route.path !== '/qa') return;
  expanded.value = ''; draft.value = ''; questions.value = [];
  void load();
});
onBeforeUnmount(() => { version++; });
function open(q: QaQuestion) { expanded.value = expanded.value === q.id ? '' : q.id; draft.value = ''; error.value = ''; }
async function answer(q: QaQuestion) {
  if (!draft.value.trim() || sending.value) return;
  sending.value = true; error.value = '';
  try {
    if(q.source === 'page') await api.createPageComment(q.pageId!, draft.value.trim(), q.id);
    else await api.createTopicDiscussion(q.topic!, { hash:q.hash!, title:q.title, quote:'', content:draft.value.trim(), parentId:q.id, commentType:'comment' });
    draft.value = ''; await load();
  } catch(e) { error.value = e instanceof Error ? e.message : '回答发送失败，请重试'; } finally { sending.value = false; }
}
onMounted(() => { void load(); void loadRecommendations(); });
</script>

<template>
  <section class="qa-page">
    <header class="qa-page-heading">
      <div><h1>问答广场</h1><p>同学们留下的经验，从这里继续被找到。</p></div>
      <button type="button" class="qa-link" @click="openAllQuestions">全部问答 →</button>
    </header>

    <section class="qa-ask" aria-labelledby="qa-ask-title">
      <div class="qa-ask-heading"><QaIcon name="sparkle" /><div><h2 id="qa-ask-title">把问题说出来，找到同学们的答案。</h2><p>问问已有的经验，也看看每份回答从哪里来。</p></div></div>
      <form class="qa-composer" role="search" @submit.prevent="submitSearch">
        <textarea v-model="questionDraft" aria-label="描述你的问题" aria-describedby="qa-search-note" maxlength="500" rows="3" @keydown.ctrl.enter.prevent="submitSearch" @keydown.meta.enter.prevent="submitSearch" placeholder="比如：想找南校能小组讨论的地方，有什么推荐？"></textarea>
        <div class="qa-composer-footer"><span>{{isHome ? `资料检索 · ${total} 条历史问答` : '检索问题与回答正文'}}</span><button type="submit" class="qa-search-button" aria-label="查找答案" :disabled="loading || !questionDraft.trim()">{{loading && param('q') ? '正在查找…' : '查找答案'}} <span aria-hidden="true">→</span></button></div>
      </form>
      <p id="qa-search-note" class="qa-search-note">从同学留下的问题和回答中查找，结果可回到原文。</p>
      <div class="qa-examples"><span>试着问</span><button v-for="example in examples" :key="example" type="button" data-qa-example @click="questionDraft = example">{{example}}</button></div>
    </section>

    <p v-if="error" class="qa-error" role="alert">{{error}} <button @click="load">重新加载</button></p>
    <p v-if="loading && !questions.length" class="qa-empty" role="status">{{param('q') ? '正在查找相关问答…' : '正在加载问题…'}}</p>

    <template v-if="isHome">
      <section v-if="directory.themes.length" class="qa-home-directory" aria-label="问答主题目录">
        <div class="qa-section-title"><div><h2>问答积累</h2><span>{{total}} 条历史问答 · {{directory.groups.length}} 个细分目录</span></div><button type="button" class="qa-link" @click="openAllQuestions">按目录浏览 →</button></div>
        <div class="qa-directory">
          <section v-for="t in directory.themes" :key="t.id" class="qa-domain" data-qa-theme>
            <button class="qa-domain-head" :aria-label="t.name" :aria-pressed="theme===t.id" @click="selectTheme(t.id)"><QaIcon class="qa-domain-icon" :name="t.id" /><h3>{{t.name}}</h3><span>{{t.count}} 条问答　→</span></button>
            <p>{{t.description}}</p>
            <div class="qa-subtopics"><button v-for="g in directory.groups.filter(g=>g.theme===t.id)" :key="g.id" data-qa-group :aria-label="g.name" :aria-pressed="group===g.id" @click="selectGroup(g.id,t.id)">{{g.name}}</button></div>
            <div v-if="directoryExamples(t.id).length" class="qa-domain-examples"><RouterLink v-for="q in directoryExamples(t.id)" :key="q.id" :to="q.href">· {{q.content}}</RouterLink></div>
          </section>
        </div>
      </section>

      <div class="qa-home-lower">
        <section>
          <div class="qa-section-title"><div><h2>先看看这些问题</h2><span>{{recentPageIds.length ? '根据最近阅读推荐 · 可回到原始回答' : '已有同学回答 · 可回到原始回答'}}</span></div></div>
          <div class="qa-paper qa-guide-list" aria-label="推荐问答">
            <RouterLink v-for="({question,reason},index) in recommendations" :key="question.id" class="qa-recommendation" :to="question.href">
              <span class="qa-number">{{String(index+1).padStart(2,'0')}}</span><span class="qa-recommendation-copy"><strong>{{question.content}}</strong><small>{{groupName(question.classification?.group || '') || '问答广场'}} · {{reason}}</small></span><span aria-hidden="true">↗</span>
            </RouterLink>
            <p v-if="!recommendations.length" class="qa-inline-empty">暂无可推荐的已回答问题</p>
          </div>
        </section>
        <section>
          <div class="qa-section-title"><h2>按场景快速找</h2></div>
          <div class="qa-paper qa-scenes">
            <button v-for="s in directory.scenes" :key="s.id" class="qa-scene" :aria-pressed="scene===s.id" @click="selectScene(s.id)"><QaIcon class="qa-scene-icon" :name="s.id" /><span><strong>{{s.name}}</strong><small>{{s.hint}}</small></span><span aria-hidden="true">→</span></button>
          </div>
          <p class="qa-side-note">经验还在继续积累，阅读文档时也可以把评论设为“提问”。</p>
        </section>
      </div>
    </template>

    <div v-else class="qa-results-layout">
      <section class="qa-results-main">
        <div class="qa-section-title"><div><h2>{{param('q') ? '与你的问题相关的问答' : selectionLabel}}</h2><span v-if="!loading" role="status" aria-live="polite">{{total}} 条原始记录<span v-if="guides.length"> · {{guides.length}} 个整理入口</span></span></div><button type="button" class="qa-link" @click="openDirectory">返回问答目录</button></div>
        <div v-if="param('q')" class="qa-query"><span>“{{param('q')}}”</span><span>{{loading ? '正在查找…' : searchInfo?.mode === 'hybrid' ? '按语义与关键词匹配' : '按关键词匹配'}}</span></div>

        <p v-if="searchInfo?.degraded" class="qa-search-notice" role="status">语义检索暂时不可用，已为你显示关键词匹配结果。</p>
        <div v-if="guides.length" class="qa-guide-results">
          <div class="qa-minihead"><span aria-hidden="true">▤</span> 先看整理后的入口</div>
          <details v-for="guide in guides" :key="guide.id" class="qa-guide">
            <summary><span><strong>{{guide.title}}</strong><small>{{groupName(guide.group)}} · {{guide.sources.length}} 条来源<span v-if="guide.latestSourceAt"> · 来源最近更新 {{new Date(guide.latestSourceAt).toLocaleDateString('zh-CN')}}</span></small><span class="qa-guide-preview">{{guide.summary}}</span></span><span aria-hidden="true">→</span></summary>
            <div class="qa-guide-body"><ol><li v-for="step in guide.steps" :key="step">{{step}}</li></ol><nav aria-label="整理入口的原始来源"><RouterLink v-for="source in guide.sources" :key="source.id" :to="source.href">{{source.title}} ↗</RouterLink></nav></div>
          </details>
        </div>

        <div v-if="visible.length" class="qa-original-heading"><h3>原始问答</h3><span>保留原文、回答与日期</span></div>
        <div v-if="visible.length" class="qa-paper">
          <article v-for="q in visible" :key="q.id" class="qa-question">
            <RouterLink class="qa-result-title" :to="q.href">{{q.content}}<span aria-hidden="true">↗</span></RouterLink>
            <div v-if="q.match" class="qa-match"><p><span class="qa-match-label">{{q.match.source === 'reply' ? '回答片段' : '问题片段'}}</span><template v-for="(part,index) in highlightParts(q.match.text,q.match.terms)" :key="index"><mark v-if="part.marked">{{part.text}}</mark><span v-else>{{part.text}}</span></template></p><div><time>{{new Date(q.match.updatedAt).toLocaleDateString('zh-CN')}}</time><RouterLink :to="q.href">查看原始{{q.match.source === 'reply' ? '回答' : '问题'}} ↗</RouterLink></div></div>
            <blockquote v-if="q.quote">{{q.quote}}</blockquote>
            <div class="qa-meta"><span :class="['qa-status',{'answered':q.replyCount>0}]">{{q.replyCount ? '已有回答' : '等待回答'}}</span><span v-if="q.classification" class="qa-category-label">{{groupName(q.classification.group)}}</span><span>{{q.authorName}}</span><time>{{new Date(q.createdAt).toLocaleDateString('zh-CN')}}</time></div>
            <footer><RouterLink :to="q.href">{{q.title || '查看原文'}} ↗</RouterLink><button :aria-expanded="expanded===q.id" @click="open(q)">{{q.replyCount}} 条回答 · {{expanded===q.id ? '收起' : '参与回答'}}</button></footer>
            <div v-if="expanded===q.id" class="qa-thread"><div v-for="reply in q.replies" :key="reply.id" class="qa-reply"><strong>{{reply.userName}}</strong><p>{{reply.content}}</p></div><form @submit.prevent="answer(q)"><label :for="'answer-'+q.id">你的回答</label><textarea :id="'answer-'+q.id" v-model="draft" rows="3" maxlength="8000" placeholder="分享你的理解、经验或线索…" required></textarea><button type="submit" :disabled="sending || !draft.trim()">{{sending ? '正在发送…' : '发布回答'}}</button></form></div>
          </article>
        </div>
        <div v-else-if="!loading && !error" class="qa-empty"><strong>{{param('q') || hasDirectoryFilter || filter !== 'all' ? '没有找到相关问题' : '这里还在等待第一个问题'}}</strong><p>{{param('q') || hasDirectoryFilter || filter !== 'all' ? '试试其他关键词、目录或回答状态。' : '阅读文档时选中正文，将评论类型设为「提问」，就会出现在这里。'}}</p><button type="button" class="qa-link" @click="openDirectory">返回问答目录</button></div>
        <nav v-if="total>pageSize" class="qa-pagination" aria-label="问题分页"><button :disabled="loading || offset===0" @click="changePage(-1)">上一页</button><span>{{Math.floor(offset/pageSize)+1}} / {{Math.ceil(total/pageSize)}}</span><button :disabled="loading || offset+pageSize>=total" @click="changePage(1)">下一页</button></nav>
      </section>

      <aside class="qa-filter" aria-label="问答筛选">
        <h3>回答状态</h3>
        <button v-for="item in ([['all','全部问题'],['open','等待回答'],['answered','已有回答']] as const)" :key="item[0]" :aria-pressed="filter===item[0]" @click="updateQuery({ status: item[0] === 'all' ? undefined : item[0] })">{{item[1]}}</button>
        <hr><h3>按主题缩小范围</h3>
        <button aria-label="全部主题" :aria-pressed="!theme&&!group&&!scene" @click="selectTheme('')">全部主题 <span>{{directoryTotal}}</span></button>
        <button v-for="t in directory.themes" :key="t.id" :aria-label="t.name" :aria-pressed="theme===t.id&&!group" @click="selectTheme(t.id)">{{t.name}} <span>{{t.count}}</span></button>
        <button v-if="directory.uncategorized" :aria-pressed="group==='uncategorized'" @click="selectGroup('uncategorized')">未分类问题 <span>{{directory.uncategorized}}</span></button>
        <hr><h3>细分目录</h3>
        <div class="qa-filter-groups"><button v-for="g in directory.groups.filter(g=>!theme||g.theme===theme)" :key="g.id" :aria-label="g.name" :aria-pressed="group===g.id" @click="selectGroup(g.id,g.theme)">{{g.name}} <span>{{g.count}}</span></button></div>
        <hr><p>整理入口帮助快速了解；原始问答保留具体经历与不同说法。</p>
      </aside>
    </div>

    <footer class="qa-footer"><span>{{loading ? '正在查找' : `${total} 条可见问答`}} · 已按用途整理，保留原文</span><RouterLink to="/home">返回知识首页 →</RouterLink></footer>
  </section>
</template>

<style scoped>
.qa-page{--qa-brand:var(--iwiki-primary,#315fbd);--qa-brand-pale:#f2f5fb;--qa-line:var(--iwiki-border,#e5e9ef);--qa-paper:var(--iwiki-card,#fff);--qa-muted:var(--iwiki-fg-secondary,#8290a5);width:min(100%,1120px);margin:0 auto;padding:39px 40px 72px;color:var(--iwiki-fg);font-family:var(--iwiki-font-body,Inter,"PingFang SC",sans-serif)}
.qa-page button,.qa-page input,.qa-page textarea{font:inherit}.qa-page-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;padding-bottom:24px;border-bottom:1px solid var(--qa-line)}.qa-page-heading h1{font-size:27px;font-weight:620;letter-spacing:-.035em;margin:0}.qa-page-heading p{color:var(--qa-muted);font-size:13px;margin:8px 0 0}.qa-link{border:0;background:none;color:var(--qa-brand);font-size:13px;padding:5px;cursor:pointer;text-decoration:none}.qa-link:hover{text-decoration:underline}
.qa-ask{background:#f8f9fb;border:1px solid var(--qa-line);padding:25px 28px 21px;margin:27px 0 34px}.qa-ask.is-compact{padding:20px 23px;margin-bottom:27px}.qa-ask-heading{display:flex;align-items:center;gap:10px}.qa-ask-heading h2{font-size:19px;font-weight:600;letter-spacing:-.025em;margin:0}.qa-spark{color:var(--qa-brand);font-size:19px}.qa-ask-hint{font-size:12px;color:var(--qa-muted);margin:7px 0 15px 29px}.qa-inputbox{background:var(--qa-paper);border:1px solid #dfe4eb;padding:12px 14px}.qa-inputbox input{width:100%;border:0;outline:0;background:transparent;color:inherit;font-size:15px;padding:3px 0 13px}.qa-inputfoot{display:flex;align-items:center;border-top:1px solid #eef1f5;padding-top:10px;gap:16px}.qa-inputfoot>span{font-size:11px;color:var(--qa-muted)}.qa-primary{margin-left:auto;border:0;background:var(--qa-brand);color:#fff;padding:8px 13px;cursor:pointer}.qa-examples{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:11px;font-size:11px;color:var(--qa-muted)}.qa-examples button{border:0;background:none;padding:3px;color:#73829a;cursor:pointer}.qa-examples button:hover{color:var(--qa-brand)}
.qa-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.qa-section-title{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;margin:0 0 15px}.qa-section-title>div{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}.qa-section-title h2{font-size:18px;font-weight:600;margin:0;letter-spacing:-.02em}.qa-section-title span{font-size:11px;color:var(--qa-muted)}
.qa-directory{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid var(--qa-line);background:var(--qa-paper);margin-bottom:32px}.qa-domain{padding:22px 20px;border-right:1px solid var(--qa-line);min-width:0}.qa-domain:last-child{border-right:0}.qa-domain-head{display:grid;grid-template-columns:26px 1fr;align-items:center;gap:4px 8px;width:100%;border:0;background:none;text-align:left;padding:0;color:inherit;cursor:pointer}.qa-domain-icon{grid-row:1/3;font-size:21px;color:var(--qa-brand)}.qa-domain-head h3{font-size:16px;font-weight:600;margin:0}.qa-domain-head>span:last-child{font-size:10px;color:var(--qa-muted)}.qa-domain>p{font-size:11px;line-height:1.7;color:var(--qa-muted);margin:15px 0 12px}.qa-subtopics{display:flex;flex-direction:column;align-items:flex-start;gap:2px}.qa-subtopics button{border:0;background:none;color:#687892;padding:4px 0;font-size:11px;text-align:left;cursor:pointer}.qa-subtopics button:hover,.qa-subtopics button[aria-pressed=true]{color:var(--qa-brand)}
.qa-home-lower{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(260px,.7fr);gap:28px}.qa-paper{border:1px solid var(--qa-line);background:var(--qa-paper)}.qa-guide{border-bottom:1px solid var(--qa-line)}.qa-guide:last-child{border-bottom:0}.qa-guide>summary{display:flex;align-items:center;gap:14px;padding:16px 18px;cursor:pointer;list-style:none}.qa-guide>summary::-webkit-details-marker{display:none}.qa-guide>summary>span:nth-child(2){min-width:0;flex:1}.qa-guide>summary strong{display:block;font-size:14px;font-weight:550;line-height:1.55}.qa-guide>summary small{display:block;color:var(--qa-muted);font-size:10px;margin-top:4px}.qa-number{font-family:Georgia,serif;color:var(--qa-muted);font-size:13px}.qa-guide-body{border-top:1px solid var(--qa-line);padding:17px 20px 20px;font-size:12px;line-height:1.85;color:#68778e}.qa-guide-body ol{padding-left:20px}.qa-guide-body nav{display:flex;flex-direction:column;gap:6px}.qa-guide-body a{color:var(--qa-brand);text-decoration:none}.qa-scenes{display:flex;flex-direction:column}.qa-scene{display:grid;grid-template-columns:30px 1fr auto;align-items:center;gap:11px;padding:17px 18px;border:0;border-bottom:1px solid var(--qa-line);background:none;color:inherit;text-align:left;cursor:pointer}.qa-scene:last-child{border-bottom:0}.qa-scene:hover,.qa-scene[aria-pressed=true]{background:var(--qa-brand-pale)}.qa-scene-icon{color:var(--qa-brand);font-size:20px}.qa-scene strong{display:block;font-size:13px;font-weight:550}.qa-scene small{display:block;color:var(--qa-muted);font-size:10px;margin-top:4px}.qa-side-note,.qa-inline-empty{font-size:11px;color:var(--qa-muted);line-height:1.75;margin:12px 2px}
.qa-results-layout{display:grid;grid-template-columns:minmax(0,1fr) 218px;gap:28px;align-items:start}.qa-query{display:flex;justify-content:space-between;gap:12px;background:var(--qa-brand-pale);color:#536d9f;padding:10px 14px;margin:-2px 0 17px;font-size:12px}.qa-minihead{font-size:12px;color:#657695;margin-bottom:9px}.qa-guide-results{margin-bottom:25px}.qa-guide-results>.qa-guide{border:1px solid var(--qa-line);border-bottom:0;background:var(--qa-paper)}.qa-guide-results>.qa-guide:last-child{border-bottom:1px solid var(--qa-line)}.qa-original-heading{display:flex;align-items:baseline;justify-content:space-between;margin:20px 0 11px}.qa-original-heading h3{font-size:15px;margin:0}.qa-original-heading span{font-size:10px;color:var(--qa-muted)}
.qa-question{padding:21px 22px;border-bottom:1px solid var(--qa-line)}.qa-question:last-child{border-bottom:0}.qa-result-title{display:flex;justify-content:space-between;gap:14px;min-width:0;overflow-wrap:anywhere;color:var(--iwiki-fg);font-size:15px;font-weight:550;line-height:1.65;text-decoration:none}.qa-result-title:hover{color:var(--qa-brand)}.qa-question blockquote{margin:13px 0;border-left:2px solid #d5ddec;background:#f8f9fb;color:#728099;padding:10px 13px;font-size:12px;line-height:1.7;white-space:pre-wrap}.qa-meta{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:13px;font-size:10px;color:var(--qa-muted)}.qa-status,.qa-category-label{padding:3px 6px;background:#faf4e7;color:#9c772f}.qa-status.answered{background:#edf6f2;color:#3f826d}.qa-category-label{background:#f0f3f9;color:#637696}.qa-question footer{display:flex;justify-content:space-between;gap:14px;align-items:center;margin-top:14px;font-size:11px}.qa-question footer>*{min-width:0;overflow-wrap:anywhere}.qa-question footer a{color:var(--qa-brand);text-decoration:none}.qa-question footer button{border:0;background:none;color:var(--qa-brand);cursor:pointer}.qa-thread{margin-top:16px;border-top:1px solid var(--qa-line);padding-top:12px}.qa-reply{padding:9px 0;font-size:12px}.qa-reply strong{font-size:10px;color:var(--qa-muted)}.qa-reply p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.75}.qa-thread form{display:flex;flex-direction:column;gap:9px;font-size:12px}.qa-thread textarea{border:1px solid var(--qa-line);padding:11px;color:inherit;background:var(--qa-paper);resize:vertical}.qa-thread form button{align-self:flex-end;border:0;background:var(--qa-brand);color:#fff;padding:8px 15px;cursor:pointer}.qa-thread button:disabled{opacity:.5;cursor:default}
.qa-filter{position:sticky;top:18px;border-left:1px solid var(--qa-line);padding-left:20px;display:flex;flex-direction:column;align-items:stretch}.qa-filter h3{font-size:12px;color:var(--qa-muted);margin:0 0 8px}.qa-filter>button,.qa-filter-groups button{display:flex;justify-content:space-between;align-items:center;min-height:32px;gap:8px;border:0;background:none;color:#687892;padding:6px 7px;text-align:left;font-size:12px;cursor:pointer}.qa-filter button:hover,.qa-filter button[aria-pressed=true]{color:var(--qa-brand);background:var(--qa-brand-pale)}.qa-filter button span{color:var(--qa-muted)}.qa-filter hr{width:100%;border:0;border-top:1px solid var(--qa-line);margin:15px 0}.qa-filter-groups{display:flex;flex-direction:column}.qa-filter p{font-size:11px;color:var(--qa-muted);line-height:1.7;margin:0}
.qa-pagination{display:flex;align-items:center;justify-content:center;gap:18px;margin:25px 0;color:var(--qa-muted);font-size:12px}.qa-pagination button{border:1px solid var(--qa-line);background:var(--qa-paper);color:inherit;padding:8px 14px;cursor:pointer}.qa-pagination button:disabled{opacity:.4;cursor:default}.qa-empty{padding:56px 18px;text-align:center;color:var(--qa-muted);font-size:13px;line-height:1.8}.qa-empty strong{display:block;color:var(--iwiki-fg);font-size:17px}.qa-error{color:#b24b4b;background:#fff4f2;border-left:2px solid #c75b52;padding:10px 13px;font-size:12px}.qa-error button{border:0;background:none;color:inherit;text-decoration:underline;cursor:pointer}.qa-footer{display:flex;justify-content:space-between;gap:16px;align-items:center;margin-top:34px;padding-top:18px;border-top:1px solid var(--qa-line);font-size:10px;color:var(--qa-muted)}.qa-footer a{color:var(--qa-brand);text-decoration:none}
button:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible,summary:focus-visible{outline:2px solid #7798dc;outline-offset:3px}
@media(max-width:900px){.qa-directory{grid-template-columns:repeat(2,minmax(0,1fr))}.qa-domain:nth-child(2){border-right:0}.qa-domain:nth-child(-n+2){border-bottom:1px solid var(--qa-line)}.qa-results-layout{grid-template-columns:minmax(0,1fr) 185px;gap:20px}.qa-home-lower{gap:20px}}
@media(max-width:700px){.qa-page{padding:25px 20px 64px}.qa-page-heading{gap:12px}.qa-page-heading h1{font-size:23px}.qa-ask{padding:20px 17px}.qa-ask-hint{margin-left:0}.qa-home-lower,.qa-results-layout{grid-template-columns:1fr}.qa-filter{position:static;order:-1;border-left:0;border:1px solid var(--qa-line);padding:13px;display:flex;flex-direction:row;flex-wrap:wrap;gap:4px 9px}.qa-filter h3{width:100%;margin-top:5px}.qa-filter hr,.qa-filter p{display:none}.qa-filter-groups{display:flex;flex-direction:row;flex-wrap:wrap}.qa-filter>button,.qa-filter-groups button{padding:5px 7px}.qa-results-main{min-width:0}}
@media(max-width:500px){.qa-directory{grid-template-columns:1fr}.qa-domain{border-right:0;border-bottom:1px solid var(--qa-line)!important}.qa-domain:last-child{border-bottom:0!important}.qa-inputfoot{align-items:flex-end}.qa-inputfoot>span{max-width:130px}.qa-examples{display:none}.qa-page-heading p{font-size:11px}.qa-page-heading .qa-link{white-space:nowrap}.qa-footer{flex-wrap:wrap}}
.qa-page{width:min(100%,1600px)}
.qa-page-heading>div{display:flex;align-items:baseline;gap:18px;flex-wrap:wrap}.qa-page-heading p{margin:0}
.qa-ask{background:var(--qa-paper);border-top:3px solid var(--qa-brand);box-shadow:0 2px 12px #1b385a0a}
.qa-inputbox{background:#f6f8fa;border:0;min-height:140px;display:flex;flex-direction:column;justify-content:space-between}.qa-inputbox input{background:transparent}.qa-inputfoot{border-top:0}
.qa-directory{grid-template-columns:repeat(2,minmax(0,1fr));border-top:2px solid #71879d}
.qa-domain{min-height:215px;padding:26px 31px;border-bottom:1px solid var(--qa-line)}.qa-domain:nth-child(2n){border-right:0}.qa-domain:nth-last-child(-n+2){border-bottom:0}
.qa-domain-head{grid-template-columns:29px 1fr auto}.qa-domain-head>span:last-child{grid-column:3;grid-row:1;font-size:12px}.qa-domain>p{margin:9px 0 12px 37px;font-size:12px}.qa-subtopics{margin-left:37px;flex-direction:row;flex-wrap:wrap;gap:4px 14px}.qa-subtopics button{font-size:12px}.qa-domain-examples{display:flex;flex-direction:column;gap:5px;margin:14px 0 0 37px}.qa-domain-examples a{color:var(--qa-muted);text-decoration:none;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.qa-domain-examples a:hover{color:var(--qa-brand)}
.qa-home-lower{grid-template-columns:minmax(0,1.55fr) minmax(280px,1fr)}.qa-recommendation{display:flex;align-items:center;gap:20px;padding:19px 23px;border-bottom:1px solid var(--qa-line);color:var(--iwiki-fg);text-decoration:none;min-width:0}.qa-recommendation:last-of-type{border-bottom:0}.qa-recommendation:hover{background:var(--qa-brand-pale)}.qa-recommendation-copy{flex:1;min-width:0}.qa-recommendation-copy strong{display:block;font-size:14px;font-weight:550;overflow-wrap:anywhere}.qa-recommendation-copy small{display:block;color:var(--qa-muted);font-size:11px;margin-top:6px}
@media(max-width:900px){.qa-domain:nth-child(2){border-bottom:1px solid var(--qa-line)}}
@media(max-width:700px){.qa-home-lower{grid-template-columns:1fr}.qa-domain{padding:20px 18px}.qa-domain>p,.qa-subtopics,.qa-domain-examples{margin-left:0}.qa-domain-head{grid-template-columns:25px 1fr auto}}
@media(max-width:500px){.qa-directory{grid-template-columns:1fr}.qa-domain{min-height:0}.qa-domain:nth-last-child(2){border-bottom:1px solid var(--qa-line)}.qa-page-heading>div{display:block}.qa-page-heading p{margin-top:7px}.qa-inputbox{min-height:120px}.qa-recommendation{padding:16px 14px;gap:11px}}
.qa-ask {
  border:1px solid var(--qa-line);
  border-top:3px solid var(--qa-brand);
  background:var(--qa-paper);
  padding:26px 28px 20px;
  border-radius:3px;
}
.qa-ask-heading {
  display:flex;
  gap:12px;
  align-items:flex-start;
  margin-bottom:21px;
}
.qa-ask-heading>svg {
  color:var(--qa-brand);
  flex-shrink:0;
  margin-top:4px;
  width:22px;
  height:22px;
}
.qa-ask h2 {
  font-size:23px;
  font-weight:650;
}
.qa-ask-heading p {
  margin:8px 0 0;
  color:var(--qa-muted);
  font-size:13px;
}
.qa-composer {
  border:1px solid var(--qa-line);
  background:var(--iwiki-bg,#f5f6f7);
  border-radius:6px;
  padding:16px;
}
.qa-composer:focus-within {
  border-color:var(--qa-brand);
}
.qa-composer textarea {
  display:block;
  box-sizing:border-box;
  width:100%;
  min-height:86px;
  padding:0;
  border:0;
  resize:vertical;
  background:transparent;
  color:var(--iwiki-fg);
  font-size:16px;
  line-height:1.8;
}
.qa-composer textarea:focus-visible {
  outline:none;
}
.qa-composer textarea::placeholder {
  color:var(--qa-muted);
  opacity:.8;
}
.qa-composer-footer {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
  margin-top:8px;
}
.qa-composer-footer>span {
  font-size:12px;
  color:var(--qa-muted);
}
.qa-search-button {
  display:flex;
  gap:20px;
  align-items:center;
  flex-shrink:0;
  border:0;
  border-radius:4px;
  background:var(--qa-brand);
  color:#fff;
  padding:10px 18px;
}
.qa-search-button:not(:disabled) { cursor:pointer; }
.qa-search-button:disabled {
  opacity:.65;
}
.qa-search-button span {
  font-size:19px;
  line-height:1;
}
.qa-examples {
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:8px 14px;
  margin-top:15px;
  color:var(--qa-muted);
  font-size:12px;
}
.qa-examples button {
  padding:2px 5px;
  border:0;
  border-radius:3px;
  background:var(--iwiki-primary-soft,#eef3ff);
  color:var(--qa-muted);
  font-size:12px;
}
.qa-examples button:hover {
  color:var(--qa-brand);
}

.qa-page { width:100%; max-width:1440px; box-sizing:border-box; padding:40px clamp(24px,4vw,64px) 40px; }
.qa-page-heading { border-bottom:0; padding-bottom:0; align-items:center; }
.qa-page-heading h1 { font-size:32px; font-weight:700; }
.qa-domain-icon,.qa-scene-icon { width:22px; height:22px; }
.qa-search-note { margin:10px 0 0; color:var(--qa-muted); font-size:12px; }
.qa-keyword-label { display:block; font-size:13px; font-weight:600; margin-bottom:10px; }
.qa-keyword { width:100%; box-sizing:border-box; border:1px solid var(--qa-line); background:var(--qa-paper); color:inherit; padding:9px 10px; margin-bottom:20px; border-radius:4px; font-size:13px; }
.qa-composer:focus-within { outline:2px solid var(--qa-brand); outline-offset:2px; }
.qa-composer textarea { scroll-margin-top:20px; }
.qa-domain-examples a,.qa-result-title,.qa-recommendation-copy strong { overflow-wrap:anywhere; }
@media(max-width:640px) {
 .qa-page { padding:24px 16px 40px; }
 .qa-page-heading h1 { font-size:27px; }
 .qa-ask { padding:20px 16px 16px; }
 .qa-ask h2 { font-size:19px; }
 .qa-composer-footer { align-items:flex-start; flex-direction:column; gap:12px; }
 .qa-search-button { align-self:flex-end; }
 .qa-composer textarea { font-size:14px; }
 .qa-ask-heading { align-items:flex-start; }
}
@media(prefers-reduced-motion:reduce) { .qa-page * { transition:none; scroll-behavior:auto; } }
.qa-guide-preview { display:block; margin-top:9px; color:var(--qa-muted); font-size:13px; line-height:1.8; }
.qa-search-notice { font-size:12px; color:var(--qa-muted); margin:0 0 18px; line-height:1.7; }
.qa-match { margin:12px 0; padding:12px 14px; background:var(--qa-brand-pale); border-radius:4px; font-size:13px; line-height:1.8; overflow-wrap:anywhere; }
.qa-match p { margin:0; white-space:pre-wrap; }
.qa-match-label { color:var(--qa-brand); font-size:11px; margin-right:10px; }
.qa-match>div { display:flex; gap:14px; color:var(--qa-muted); font-size:11px; margin-top:7px; }
.qa-match a { color:var(--qa-brand); text-decoration:none; }
.qa-match mark { background:#f8e9b9; color:inherit; border-radius:2px; }
</style>
