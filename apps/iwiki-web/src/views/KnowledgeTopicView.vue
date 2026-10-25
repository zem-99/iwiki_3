<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/services/api';
import { topicDiscussionForFrame } from '@/utils/topic-discussion-bridge';
import { growthFrameLocation } from '@/utils/growth-home';
import { researchSpaceApi } from '@/services/research-space-api';
import { createResearchPortalBridge } from '@/services/research-portal-bridge';
import type { TopicCommentInput, ResearchModuleId } from '@/types/qa';
import { getAppBasePath } from '@/config/app-base';
import { normalizeTopicHash, type KnowledgeTopic } from '@/constants/knowledge-topics';

const props = defineProps<{ topic: KnowledgeTopic }>();
const route = useRoute();
const router = useRouter();
const frame = ref<HTMLIFrameElement>();
const shareDialog = ref<HTMLDialogElement>();
const shareUrl = ref('');
const copyStatus = ref('');
const title = computed(() => ({ research: '科研与项目', postgraduate: '保研：从准备到去向选择', career: '实习与求职' })[props.topic]);
const frameUrl = ref('');
let frameHash = '';
const researchBridge = createResearchPortalBridge(
  researchSpaceApi,
  (target, message) => target.postMessage(message, '*'),
);

watch(() => props.topic, () => {
  frameHash = normalizeTopicHash(props.topic, route.hash);
  frameUrl.value = `${getAppBasePath()}knowledge/${props.topic}/index.html${frameHash}`;
}, { immediate: true });

watch(() => route.hash, (hash) => {
  const next = normalizeTopicHash(props.topic, hash);
  if (next !== frameHash) {
    frameHash = next;
    frame.value?.contentWindow?.postMessage({ type: 'iwiki-topic-navigate', hash: next }, '*');
  }
});

async function receiveTopicMessage(event: MessageEvent) {
  // 不透明沙箱下 origin 是字符串 'null'；d783742 起沙箱带 allow-same-origin，origin 是同源真实地址——两者都放行
  if (event.source !== frame.value?.contentWindow || (event.origin !== 'null' && event.origin !== location.origin)) return;
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'iwiki-research-request') {
    if (props.topic === 'research') await researchBridge(event);
    return;
  }
  const growthTarget = growthFrameLocation(props.topic, data, route.query.space);
  if (growthTarget) { await router.push(growthTarget); return; }
  if (data.type === 'iwiki-discussion-request') {
    if (typeof data.requestId !== 'string' || data.requestId.length > 80 || !['list','create','resolve','qa','research-module'].includes(data.action)) return;
    const target = event.source as Window;
    const topic = props.topic;
    try {
      let result: unknown;
      if (data.action === 'research-module') {
        if (topic !== 'research' || !['meetings','groups','materials'].includes(data.module)) throw new Error('科研栏目不存在');
        const response = await api.getResearchModule(data.module as ResearchModuleId);
        const module = response.module.status === 'available'
          ? {id:data.module,title:response.module.title,status:response.module.status,items:response.module.items}
          : {id:data.module,title:response.module.title,status:response.module.status,items:[]};
        target.postMessage({type:'iwiki-discussion-response',requestId:data.requestId,result:{module}},'*');
        return;
      }
      if (data.action === 'qa') { await router.push('/qa'); return; }
      if (data.action === 'list') result = await api.getTopicDiscussions(topic);
      else if (data.action === 'resolve') {
        if(typeof data.id !== 'string' || data.id.length > 100 || typeof data.resolved !== 'boolean') throw new Error('无效讨论');
        result = await api.resolveTopicDiscussion(topic,data.id,data.resolved);
      } else {
        const input = data.input;
        if (!input || typeof input.hash !== 'string' || normalizeTopicHash(topic,input.hash) !== input.hash || typeof input.content !== 'string' || input.content.length > 8000 || typeof input.title !== 'string' || input.title.length > 200 || typeof input.quote !== 'string' || input.quote.length > 2000 || !['comment','question'].includes(input.commentType)) throw new Error('评论格式不正确');
        const payload: TopicCommentInput = { hash:input.hash,title:input.title,quote:input.quote,content:input.content,commentType:input.commentType };
        if(typeof input.parentId === 'string' && input.parentId.length < 100) payload.parentId = input.parentId;
        if(typeof input.anchorJson === 'string' && input.anchorJson.length <= 4000) payload.anchorJson = input.anchorJson;
        result = await api.createTopicDiscussion(topic,payload);
      }
      target.postMessage({type:'iwiki-discussion-response',requestId:data.requestId,result:topicDiscussionForFrame(result)},'*');
    } catch(e) { target.postMessage({type:'iwiki-discussion-response',requestId:data.requestId,error:e instanceof Error ? e.message : '操作失败，请重试'},'*'); }
    return;
  }
  if (!['iwiki-topic-hash', 'iwiki-topic-share'].includes(data.type)) return;
  const hash = normalizeTopicHash(props.topic, data.hash);
  if (hash !== data.hash) return;
  if (data.type === 'iwiki-topic-hash') {
    frameHash = hash;
    if (route.hash !== hash) void router.replace({ hash });
  } else {
    shareUrl.value = new URL(router.resolve({ path: route.path, hash }).href, window.location.origin).href;
    copyStatus.value = '';
    shareDialog.value?.showModal();
  }
}

async function copyShareLink() {
  try { await navigator.clipboard.writeText(shareUrl.value); copyStatus.value = '链接已复制'; }
  catch { copyStatus.value = '请选择上方链接并复制'; }
}

onMounted(() => window.addEventListener('message', receiveTopicMessage));
onBeforeUnmount(() => window.removeEventListener('message', receiveTopicMessage));
</script>

<template>
  <section class="knowledge-topic" :aria-label="title">
    <iframe
      ref="frame" class="knowledge-topic__frame" :key="topic" :src="frameUrl" :title="title"
      sandbox="allow-same-origin allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox"
      referrerpolicy="no-referrer"
    />
    <dialog ref="shareDialog" class="knowledge-share" aria-labelledby="knowledge-share-title">
      <h2 id="knowledge-share-title">分享当前内容</h2>
      <label for="knowledge-share-link">页面链接</label>
      <input id="knowledge-share-link" :value="shareUrl" readonly autofocus @focus="($event.target as HTMLInputElement).select()" />
      <p role="status">{{ copyStatus }}</p>
      <div><button type="button" @click="copyShareLink">复制链接</button><form method="dialog"><button>关闭</button></form></div>
    </dialog>
  </section>
</template>

<style scoped>
.knowledge-topic { height: calc(100dvh - var(--iwiki-header-h) - 40px); min-height: 320px; display: flex; flex-direction: column; }
.knowledge-topic__frame { display: block; width: 100%; flex: 1; min-height: 0; border: 0; background: #fff; }
.knowledge-share { width: min(480px, calc(100% - 40px)); padding: 24px; border: 1px solid var(--iwiki-border); border-radius: 16px; color: var(--iwiki-fg); }
.knowledge-share::backdrop { background: rgb(31 35 41 / 30%); }
.knowledge-share h2 { font-size: 20px; margin: 0 0 20px; }
.knowledge-share label { display: block; font-size: 13px; margin-bottom: 8px; }
.knowledge-share input { width: 100%; padding: 10px; border: 1px solid var(--iwiki-border); border-radius: 6px; font: inherit; }
.knowledge-share p { font-size: 13px; min-height: 20px; }
.knowledge-share div { display: flex; justify-content: flex-end; gap: 12px; }
.knowledge-share button { padding: 8px 16px; border: 0; border-radius: 6px; background: var(--iwiki-primary); color: white; font: inherit; cursor: pointer; }
.knowledge-share button:focus-visible { outline: 3px solid var(--iwiki-primary); outline-offset: 4px; }
</style>
