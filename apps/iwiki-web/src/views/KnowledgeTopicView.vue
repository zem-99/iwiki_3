<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { getAppBasePath } from '@/config/app-base';
import { normalizeTopicHash, type KnowledgeTopic } from '@/constants/knowledge-topics';

const props = defineProps<{ topic: KnowledgeTopic }>();
const route = useRoute();
const router = useRouter();
const frame = ref<HTMLIFrameElement>();
const shareDialog = ref<HTMLDialogElement>();
const shareUrl = ref('');
const copyStatus = ref('');
const title = computed(() => props.topic === 'research' ? '研究方向与导师' : '保研：从准备到去向选择');
const backPath = computed(() => props.topic === 'research' ? '/home' : '/growth');
const frameUrl = ref('');
let frameHash = '';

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

function receiveTopicMessage(event: MessageEvent) {
  if (event.source !== frame.value?.contentWindow || event.origin !== 'null') return;
  const data = event.data;
  if (!data || typeof data !== 'object' || !['iwiki-topic-hash', 'iwiki-topic-share'].includes(data.type)) return;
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
    <div class="knowledge-topic__bar">
      <RouterLink :to="backPath">← {{ topic === 'research' ? '返回首页' : '返回学生成长经验库' }}</RouterLink>
      <span class="knowledge-topic__notice">评论、编辑与收藏为展示交互，仅本次页面有效</span>
    </div>
    <iframe
      ref="frame" class="knowledge-topic__frame" :key="topic" :src="frameUrl" :title="title"
      sandbox="allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox"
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
.knowledge-topic { height: calc(100dvh - var(--iwiki-header-h)); min-height: 320px; display: flex; flex-direction: column; }
.knowledge-topic__bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 10px 20px; border-bottom: 1px solid var(--iwiki-border-subtle); background: var(--iwiki-card); font-size: 12px; }
.knowledge-topic__bar a { color: var(--iwiki-primary); text-decoration: none; }
.knowledge-topic__notice { color: var(--iwiki-fg-secondary); }
.knowledge-topic__frame { display: block; width: 100%; flex: 1; min-height: 0; border: 0; background: #fff; }
.knowledge-share { width: min(480px, calc(100% - 40px)); padding: 24px; border: 1px solid var(--iwiki-border); border-radius: 16px; color: var(--iwiki-fg); }
.knowledge-share::backdrop { background: rgb(31 35 41 / 30%); }
.knowledge-share h2 { font-size: 20px; margin: 0 0 20px; }
.knowledge-share label { display: block; font-size: 13px; margin-bottom: 8px; }
.knowledge-share input { width: 100%; padding: 10px; border: 1px solid var(--iwiki-border); border-radius: 6px; font: inherit; }
.knowledge-share p { font-size: 13px; min-height: 20px; }
.knowledge-share div { display: flex; justify-content: flex-end; gap: 12px; }
.knowledge-share button { padding: 8px 16px; border: 0; border-radius: 6px; background: var(--iwiki-primary); color: white; font: inherit; cursor: pointer; }
.knowledge-topic a:focus-visible, .knowledge-share button:focus-visible { outline: 3px solid var(--iwiki-primary); outline-offset: 4px; }
@media (max-width: 600px) { .knowledge-topic__bar { padding: 10px 14px; gap: 6px; } .knowledge-topic__notice { font-size: 11px; } }
</style>
