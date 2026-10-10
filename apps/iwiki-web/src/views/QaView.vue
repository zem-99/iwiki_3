<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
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
const directory = ref<QaDirectory>({ themes: [], groups: [], scenes: [], uncategorized: 0 });
const loading = ref(false), error = ref(''), search = ref(qaSearchText(param('q')));
const expanded = ref(''), draft = ref(''), sending = ref(false);
const visible = questions, total = ref(0), pageSize = 20;
const hasDirectoryFilter = computed(() => Boolean(theme.value || group.value || scene.value));
const selectionLabel = computed(() => directory.value.groups.find(g => g.id === group.value)?.name
  || directory.value.scenes.find(s => s.id === scene.value)?.name
  || directory.value.themes.find(t => t.id === theme.value)?.name
  || (group.value === 'uncategorized' ? '未分类问题' : '全部问题'));
const groupName = (id: string) => directory.value.groups.find(g => g.id === id)?.name;
let version = 0, searchTimer: ReturnType<typeof setTimeout> | undefined;
function updateQuery(changes: Record<string, string | undefined>, reset = true) {
  clearTimeout(searchTimer);
  void router.push({ query: { ...route.query, q: qaSearchText(search.value) || undefined, ...changes, ...(reset ? { offset: undefined, question: undefined } : {}) } });
}
function selectTheme(id: string) { updateQuery({ theme: id || undefined, group: undefined, scene: undefined }); }
function selectGroup(id: string, parent?: string) { updateQuery({ theme: parent, group: id, scene: undefined }); }
function selectScene(id: string) { updateQuery({ theme: undefined, group: undefined, scene: id }); }
function changePage(delta: number) { updateQuery({ offset: String(Math.max(0, offset.value + delta * pageSize)), question: undefined }, false); }
async function load() {
  const current = ++version; loading.value = true; error.value = '';
  try {
    const result = await api.getQaQuestions({ q: qaSearchText(param('q')), status: filter.value, limit: pageSize, offset: offset.value, theme: theme.value, group: group.value, scene: scene.value });
    if (current !== version) return;
    questions.value = result.questions; total.value = result.total ?? result.questions.length;
    if (result.directory) directory.value = result.directory;
    guides.value = result.guides ?? [];
    if (typeof route.query.question === 'string' && result.questions.some(q => q.id === route.query.question)) expanded.value = route.query.question;
  } catch(e) { if (current === version) error.value = e instanceof Error ? e.message : '加载失败，请重试'; }
  finally { if (current === version) loading.value = false; }
}
watch(search, value => {
  clearTimeout(searchTimer);
  if (qaSearchText(value) === qaSearchText(param('q'))) return;
  searchTimer = setTimeout(() => updateQuery({ q: qaSearchText(value) || undefined }), 250);
});
watch(() => route.fullPath, () => {
  // 离开 /qa 去其他页面时 fullPath 也会变；此时不重置状态、不再发起请求。
  if (route.path !== '/qa') return;
  clearTimeout(searchTimer); search.value = qaSearchText(param('q')); expanded.value = ''; draft.value = ''; questions.value = [];
  void load();
});
onBeforeUnmount(() => { clearTimeout(searchTimer); version++; });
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
onMounted(load);
</script>
<template>
  <section class="qa-page">
    <header class="qa-heading"><div><p>IWIKI / QUESTIONS & ANSWERS</p><h1>QA 广场</h1><span>把阅读中的疑问，变成一起探索的起点。</span></div><span class="qa-heading__mark" aria-hidden="true">Q<span>↗</span></span></header>
    <div class="qa-tools"><div role="group" aria-label="筛选问题"><button v-for="item in ([['all','全部问题'],['open','等待回答'],['answered','已有回答']] as const)" :key="item[0]" :aria-pressed="filter===item[0]" @click="updateQuery({ status: item[0] === 'all' ? undefined : item[0] })">{{item[1]}}</button></div><input v-model="search" type="search" aria-label="搜索问题" placeholder="搜索问题或文档…" /></div>
    <section v-if="directory.themes.length" class="qa-directory" aria-label="问答主题目录">
      <header class="qa-directory-heading"><h2>按主题浏览</h2><button :aria-pressed="!hasDirectoryFilter" @click="selectTheme('')">全部主题</button><button v-if="directory.uncategorized" :aria-pressed="group==='uncategorized'" @click="selectGroup('uncategorized')">未分类问题 · {{directory.uncategorized}}</button></header>
      <div class="qa-theme-grid">
        <section v-for="t in directory.themes" :key="t.id" :class="['qa-theme',{'is-selected':theme===t.id}]" data-qa-theme>
          <button class="qa-theme-title" :aria-label="t.name" :aria-pressed="theme===t.id && !group" @click="selectTheme(t.id)"><strong>{{t.name}}</strong><span>{{t.count}} 条问答 <span aria-hidden="true">→</span></span></button>
          <p>{{t.description}}</p>
          <div class="qa-group-list"><button v-for="g in directory.groups.filter(g=>g.theme===t.id)" :key="g.id" data-qa-group :aria-label="g.name" :aria-pressed="group===g.id" @click="selectGroup(g.id,t.id)">{{g.name}}<span>{{g.count}}</span></button></div>
        </section>
      </div>
      <div class="qa-scenes" role="group" aria-label="按场景查找"><span>按场景查找</span><button v-for="s in directory.scenes" :key="s.id" :aria-pressed="scene===s.id" :title="s.hint" @click="selectScene(s.id)">{{s.name}} <span aria-hidden="true">↗</span></button></div>
    </section>
    <details v-if="guides.length" class="qa-guide-library" :open="hasDirectoryFilter || Boolean(search)">
      <summary>常用问答整理 <span>{{guides.length}} 个入口</span></summary>
      <div class="qa-guide-grid"><details v-for="guide in guides" :key="guide.id" class="qa-guide">
        <summary><strong>{{guide.title}}</strong><span>{{groupName(guide.group)}} · {{guide.sources.length}} 条来源</span></summary>
        <div class="qa-guide-body"><p>{{guide.summary}}</p><ol><li v-for="step in guide.steps" :key="step">{{step}}</li></ol><p class="qa-guide-note">根据历史问答整理，可对照下方原始回答。</p><nav aria-label="整理入口的原始来源"><RouterLink v-for="source in guide.sources" :key="source.id" :to="source.href">{{source.title}} ↗</RouterLink></nav></div>
      </details></div>
    </details>
    <p class="qa-window-note" role="status">{{selectionLabel}} · 共 {{total}} 个问题<span v-if="total"> · 第 {{Math.floor(offset/pageSize)+1}} / {{Math.ceil(total/pageSize)}} 页</span></p>
    <p v-if="error" class="qa-error" role="alert">{{error}} <button @click="load">重新加载</button></p>
    <p v-if="loading && !questions.length" class="qa-empty" role="status">正在加载问题…</p>
    <div v-else-if="!visible.length && !error" class="qa-empty"><strong>{{search || hasDirectoryFilter || filter !== 'all' ? '没有找到相关问题' : '这里还在等待第一个问题'}}</strong><p>{{search || hasDirectoryFilter || filter !== 'all' ? '试试其他关键词、目录或回答状态。' : '阅读文档时选中正文，将评论类型设为「提问」，就会出现在这里。'}}</p><RouterLink to="/home">去看看四大模块 →</RouterLink></div>
    <article v-for="q in visible" :key="q.id" class="qa-question">
      <div class="qa-meta"><span :class="['qa-status',{'answered':q.replyCount>0}]">{{q.replyCount ? '已有回答' : '等待回答'}}</span><span v-if="q.classification" class="qa-category-label">{{groupName(q.classification.group)}}</span><span>{{q.authorName}}</span><time>{{new Date(q.createdAt).toLocaleDateString('zh-CN')}}</time></div>
      <h2>{{q.content}}</h2><blockquote v-if="q.quote">{{q.quote}}</blockquote>
      <footer><RouterLink :to="q.href">{{q.title || '查看原文'}} ↗</RouterLink><button :aria-expanded="expanded===q.id" @click="open(q)">{{q.replyCount}} 条回答 · {{expanded===q.id ? '收起' : '参与回答'}}</button></footer>
      <div v-if="expanded===q.id" class="qa-thread"><div v-for="reply in q.replies" :key="reply.id" class="qa-reply"><strong>{{reply.userName}}</strong><p>{{reply.content}}</p></div><form @submit.prevent="answer(q)"><label :for="'answer-'+q.id">你的回答</label><textarea :id="'answer-'+q.id" v-model="draft" rows="3" maxlength="8000" placeholder="分享你的理解、经验或线索…" required></textarea><button type="submit" :disabled="sending || !draft.trim()">{{sending ? '正在发送…' : '发布回答'}}</button></form></div>
    </article>
    <nav v-if="total>pageSize" class="qa-pagination" aria-label="问题分页"><button :disabled="loading || offset===0" @click="changePage(-1)">上一页</button><span>{{Math.floor(offset/pageSize)+1}} / {{Math.ceil(total/pageSize)}}</span><button :disabled="loading || offset+pageSize>=total" @click="changePage(1)">下一页</button></nav>
  </section>
</template>
<style scoped>
.qa-directory{margin-top:28px}.qa-directory-heading{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:16px}.qa-directory-heading h2{font-size:17px;margin:0 auto 0 0}.qa-directory-heading button,.qa-scenes button{border:0;border-radius:8px;background:transparent;color:#5672ae;cursor:pointer;font:inherit;font-size:12px;padding:8px 10px}.qa-directory-heading button[aria-pressed=true],.qa-scenes button[aria-pressed=true]{background:#eef2ff;color:#4265c4}.qa-theme-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.qa-theme{padding:18px 16px;border:1px solid var(--iwiki-border);border-radius:12px;background:var(--iwiki-card);min-width:0}.qa-theme.is-selected{border-color:#a6baf0;background:var(--iwiki-card)}.qa-theme-title{width:100%;padding:0;border:0;background:transparent;color:var(--iwiki-fg);text-align:left;cursor:pointer;display:flex;flex-direction:column;gap:7px}.qa-theme-title strong{font-size:16px}.qa-theme-title>span{font-size:12px;color:#6478a6}.qa-theme p{font-size:12px;line-height:1.65;color:var(--iwiki-fg-secondary);min-height:40px;margin:12px 0}.qa-group-list{display:flex;flex-direction:column;gap:3px}.qa-group-list button{display:flex;justify-content:space-between;gap:6px;text-align:left;border:0;background:transparent;padding:7px 8px;border-radius:6px;font:inherit;font-size:12px;color:var(--iwiki-fg-secondary);cursor:pointer}.qa-group-list button:hover{background:#f5f7fd}.qa-group-list button[aria-pressed=true]{background:#eef2ff;color:#4265c4}.qa-group-list button span{color:#8795af;font-size:11px}.qa-scenes{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:14px;font-size:12px;color:var(--iwiki-fg-secondary)}.qa-guide-library{margin:0 0 24px;border:1px solid var(--iwiki-border);border-radius:12px;background:var(--iwiki-card)}.qa-guide-library>summary{padding:16px 20px;font-size:14px;font-weight:600;cursor:pointer}.qa-guide-library>summary span{margin-left:10px;color:var(--iwiki-fg-secondary);font-size:12px;font-weight:400}.qa-guide-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:0 16px 16px}.qa-guide{border:1px solid var(--iwiki-border);border-radius:10px;min-width:0}.qa-guide>summary{padding:15px;cursor:pointer;font-size:13px;line-height:1.6}.qa-guide summary strong{font-weight:500}.qa-guide summary>span{display:block;margin-top:6px;font-size:11px;color:var(--iwiki-fg-secondary)}.qa-guide-body{border-top:1px solid var(--iwiki-border);padding:4px 16px 16px;font-size:13px;line-height:1.8;overflow-wrap:anywhere}.qa-guide-body ol{padding-left:20px}.qa-guide-body nav{display:flex;flex-direction:column;gap:7px}.qa-guide-body a{color:#5672ae;text-decoration:none}.qa-guide-note{font-size:12px;color:var(--iwiki-fg-secondary)}.qa-category-label{background:#f3f6fd;color:#6478a6;padding:4px 8px;border-radius:5px}.qa-meta{flex-wrap:wrap}summary:focus-visible{outline:3px solid #91a9ea;outline-offset:3px}@media(max-width:1000px){.qa-theme-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:640px){.qa-theme{padding:14px 12px}.qa-theme-title strong{font-size:15px}.qa-directory-heading{gap:6px}.qa-directory-heading button{padding:8px 6px}.qa-guide-grid{grid-template-columns:1fr}.qa-scenes{gap:4px}.qa-meta{gap:8px}.qa-tools div{flex-wrap:wrap}}

.qa-pagination{display:flex;align-items:center;justify-content:center;gap:20px;margin:28px 0;color:var(--iwiki-fg-secondary);font-size:13px}.qa-pagination button{border:1px solid var(--iwiki-border);background:var(--iwiki-card);color:var(--iwiki-fg);border-radius:8px;padding:9px 16px;cursor:pointer}.qa-pagination button:disabled{opacity:.45;cursor:default}.qa-window-note{color:var(--iwiki-fg-secondary);font-size:13px}
.qa-page{width:min(100%,1120px);margin:0 auto;padding:40px 40px 80px;color:var(--iwiki-fg)}.qa-heading{display:flex;align-items:center;justify-content:space-between;padding-bottom:32px;border-bottom:1px solid var(--iwiki-border)}.qa-heading p{color:#6478a6;font-size:11px;letter-spacing:2px;margin:0 0 12px}.qa-heading h1{font-size:34px;margin:0 0 12px;letter-spacing:-1px}.qa-heading span{color:var(--iwiki-fg-secondary);font-size:14px}.qa-heading .qa-heading__mark{font-size:64px;font-weight:700;color:#dce4fa;position:relative;padding-right:20px}.qa-heading__mark span{position:absolute;bottom:3px;right:0;color:#92a4d5;font-size:30px}.qa-tools{display:flex;justify-content:space-between;gap:16px;align-items:center;margin:28px 0}.qa-tools div{display:flex;gap:8px}.qa-tools button{border:0;border-radius:8px;padding:9px 14px;background:transparent;color:var(--iwiki-fg-secondary);cursor:pointer;font:inherit;font-size:13px}.qa-tools button[aria-pressed=true]{background:#eef2ff;color:#4265c4}.qa-tools input{padding:10px 14px;border:1px solid var(--iwiki-border);border-radius:10px;background:var(--iwiki-card);font:inherit;font-size:13px;min-width:220px;color:inherit}.qa-question{padding:25px 28px;border:1px solid var(--iwiki-border);border-radius:16px;margin-bottom:16px;background:var(--iwiki-card)}.qa-meta{display:flex;align-items:center;gap:12px;font-size:12px;color:var(--iwiki-fg-secondary)}.qa-status{background:#fff5e2;color:#a47620;padding:4px 9px;border-radius:5px}.qa-status.answered{background:#edf6f2;color:#37866c}.qa-question h2{font-size:17px;line-height:1.6;font-weight:600;white-space:pre-wrap;overflow-wrap:anywhere;margin:18px 0}.qa-question blockquote{margin:0 0 18px;border-left:3px solid #d7e0f5;background:#f7f9fd;color:#71809d;padding:12px 16px;font-size:13px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere}.qa-question footer{display:flex;justify-content:space-between;gap:16px;font-size:12px;align-items:center}.qa-question a{color:#5672ae;text-decoration:none}.qa-question button{border:0;background:transparent;color:#4265c4;cursor:pointer;font:inherit}.qa-thread{margin-top:22px;border-top:1px solid var(--iwiki-border);padding-top:16px}.qa-reply{padding:10px 0;font-size:13px}.qa-reply strong{font-size:12px;color:var(--iwiki-fg-secondary)}.qa-reply p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7}.qa-thread form{display:flex;flex-direction:column;gap:10px;font-size:13px}.qa-thread textarea{border:1px solid var(--iwiki-border);border-radius:8px;padding:12px;font:inherit;color:inherit;background:var(--iwiki-card);resize:vertical}.qa-thread form button{align-self:flex-end;background:#486bc9;color:white;padding:10px 18px;border-radius:8px}.qa-thread button:disabled{opacity:.5;cursor:default}.qa-empty{padding:70px 20px;text-align:center;color:var(--iwiki-fg-secondary);font-size:14px;line-height:1.8}.qa-empty strong{color:var(--iwiki-fg);font-size:18px}.qa-empty a{color:#486bc9;text-decoration:none}.qa-error{color:#ba4141;font-size:14px}button:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid #91a9ea;outline-offset:3px}@media(max-width:640px){.qa-page{padding:24px 18px 60px}.qa-heading h1{font-size:28px}.qa-tools{flex-direction:column;align-items:stretch}.qa-tools div{gap:2px}.qa-question{padding:20px 18px}.qa-question footer{align-items:flex-start}.qa-tools input{min-width:0}}
</style>
