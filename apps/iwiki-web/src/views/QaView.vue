<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api } from '@/services/api';
import type { QaQuestion } from '@/types/qa';
const questions = ref<QaQuestion[]>([]);
const loading = ref(false), error = ref(''), search = ref('');
const filter = ref<'all'|'open'|'answered'>('all');
const expanded = ref(''), draft = ref(''), sending = ref(false);
const visible = computed(() => questions.value.filter(q => (filter.value === 'all' || (filter.value === 'answered' ? q.replyCount > 0 : q.replyCount === 0)) && `${q.content} ${q.title} ${q.quote}`.toLowerCase().includes(search.value.toLowerCase().trim())));
async function load() { loading.value = true; error.value = ''; try { questions.value = (await api.getQaQuestions()).questions; } catch(e) { error.value = e instanceof Error ? e.message : '加载失败，请重试'; } finally { loading.value = false; } }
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
    <div class="qa-tools"><div role="group" aria-label="筛选问题"><button v-for="item in ([['all','全部问题'],['open','等待回答'],['answered','已有回答']] as const)" :key="item[0]" :aria-pressed="filter===item[0]" @click="filter=item[0]">{{item[1]}}</button></div><input v-model="search" type="search" aria-label="搜索问题" placeholder="搜索问题或文档…" /></div>
    <p v-if="questions.length >= 100" class="qa-window-note">显示最近 100 条可查看的问题</p>
    <p v-if="error" class="qa-error" role="alert">{{error}} <button @click="load">重新加载</button></p>
    <p v-if="loading && !questions.length" class="qa-empty" role="status">正在加载问题…</p>
    <div v-else-if="!visible.length && !error" class="qa-empty"><strong>{{search ? '没有找到相关问题' : '这里还在等待第一个问题'}}</strong><p>阅读文档时选中正文，将评论类型设为「提问」，就会出现在这里。</p><RouterLink to="/home">去看看四大模块 →</RouterLink></div>
    <article v-for="q in visible" :key="q.id" class="qa-question">
      <div class="qa-meta"><span :class="['qa-status',{'answered':q.replyCount>0}]">{{q.replyCount ? '已有回答' : '等待回答'}}</span><span>{{q.authorName}}</span><time>{{new Date(q.createdAt).toLocaleDateString('zh-CN')}}</time></div>
      <h2>{{q.content}}</h2><blockquote v-if="q.quote">{{q.quote}}</blockquote>
      <footer><RouterLink :to="q.href">{{q.title || '查看原文'}} ↗</RouterLink><button :aria-expanded="expanded===q.id" @click="open(q)">{{q.replyCount}} 条回答 · {{expanded===q.id ? '收起' : '参与回答'}}</button></footer>
      <div v-if="expanded===q.id" class="qa-thread"><div v-for="reply in q.replies" :key="reply.id" class="qa-reply"><strong>{{reply.userName}}</strong><p>{{reply.content}}</p></div><form @submit.prevent="answer(q)"><label :for="'answer-'+q.id">你的回答</label><textarea :id="'answer-'+q.id" v-model="draft" rows="3" maxlength="8000" placeholder="分享你的理解、经验或线索…" required></textarea><button type="submit" :disabled="sending || !draft.trim()">{{sending ? '正在发送…' : '发布回答'}}</button></form></div>
    </article>
  </section>
</template>
<style scoped>
.qa-page{width:min(100%,1120px);margin:0 auto;padding:40px 40px 80px;color:var(--iwiki-fg)}.qa-heading{display:flex;align-items:center;justify-content:space-between;padding-bottom:32px;border-bottom:1px solid var(--iwiki-border)}.qa-heading p{color:#6478a6;font-size:11px;letter-spacing:2px;margin:0 0 12px}.qa-heading h1{font-size:34px;margin:0 0 12px;letter-spacing:-1px}.qa-heading span{color:var(--iwiki-fg-secondary);font-size:14px}.qa-heading .qa-heading__mark{font-size:64px;font-weight:700;color:#dce4fa;position:relative;padding-right:20px}.qa-heading__mark span{position:absolute;bottom:3px;right:0;color:#92a4d5;font-size:30px}.qa-tools{display:flex;justify-content:space-between;gap:16px;align-items:center;margin:28px 0}.qa-tools div{display:flex;gap:8px}.qa-tools button{border:0;border-radius:8px;padding:9px 14px;background:transparent;color:var(--iwiki-fg-secondary);cursor:pointer;font:inherit;font-size:13px}.qa-tools button[aria-pressed=true]{background:#eef2ff;color:#4265c4}.qa-tools input{padding:10px 14px;border:1px solid var(--iwiki-border);border-radius:10px;background:var(--iwiki-card);font:inherit;font-size:13px;min-width:220px;color:inherit}.qa-question{padding:25px 28px;border:1px solid var(--iwiki-border);border-radius:16px;margin-bottom:16px;background:var(--iwiki-card)}.qa-meta{display:flex;align-items:center;gap:12px;font-size:12px;color:var(--iwiki-fg-secondary)}.qa-status{background:#fff5e2;color:#a47620;padding:4px 9px;border-radius:5px}.qa-status.answered{background:#edf6f2;color:#37866c}.qa-question h2{font-size:17px;line-height:1.6;font-weight:600;white-space:pre-wrap;overflow-wrap:anywhere;margin:18px 0}.qa-question blockquote{margin:0 0 18px;border-left:3px solid #d7e0f5;background:#f7f9fd;color:#71809d;padding:12px 16px;font-size:13px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere}.qa-question footer{display:flex;justify-content:space-between;gap:16px;font-size:12px;align-items:center}.qa-question a{color:#5672ae;text-decoration:none}.qa-question button{border:0;background:transparent;color:#4265c4;cursor:pointer;font:inherit}.qa-thread{margin-top:22px;border-top:1px solid var(--iwiki-border);padding-top:16px}.qa-reply{padding:10px 0;font-size:13px}.qa-reply strong{font-size:12px;color:var(--iwiki-fg-secondary)}.qa-reply p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7}.qa-thread form{display:flex;flex-direction:column;gap:10px;font-size:13px}.qa-thread textarea{border:1px solid var(--iwiki-border);border-radius:8px;padding:12px;font:inherit;color:inherit;background:var(--iwiki-card);resize:vertical}.qa-thread form button{align-self:flex-end;background:#486bc9;color:white;padding:10px 18px;border-radius:8px}.qa-thread button:disabled{opacity:.5;cursor:default}.qa-empty{padding:70px 20px;text-align:center;color:var(--iwiki-fg-secondary);font-size:14px;line-height:1.8}.qa-empty strong{color:var(--iwiki-fg);font-size:18px}.qa-empty a{color:#486bc9;text-decoration:none}.qa-error{color:#ba4141;font-size:14px}button:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid #91a9ea;outline-offset:3px}@media(max-width:640px){.qa-page{padding:24px 18px 60px}.qa-heading h1{font-size:28px}.qa-tools{flex-direction:column;align-items:stretch}.qa-tools div{gap:2px}.qa-question{padding:20px 18px}.qa-question footer{align-items:flex-start}.qa-tools input{min-width:0}}
</style>
