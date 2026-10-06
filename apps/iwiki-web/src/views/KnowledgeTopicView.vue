<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { getAppBasePath } from '@/config/app-base';
import { normalizeTopicHash, type KnowledgeTopic } from '@/constants/knowledge-topics';
import { useAuthStore } from '@/stores/auth';

const props = defineProps<{ topic: KnowledgeTopic }>();
const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const frame = ref<HTMLIFrameElement>();
const shareDialog = ref<HTMLDialogElement>();
const shareUrl = ref('');
const copyStatus = ref('');
const title = computed(() => ({ research: '研究方向与导师', postgraduate: '保研：从准备到去向选择', career: '实习与求职' })[props.topic]);
const frameUrl = ref('');
let frameHash = '';

function sendTopicUser() {
  const user = auth.user;
  frame.value?.contentWindow?.postMessage({
    type: 'iwiki-topic-user',
    user: user ? { id: user.id, name: user.name } : null,
  }, '*');
}

watch(() => [auth.user?.id, auth.user?.name], sendTopicUser);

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
  if (data?.type === 'iwiki-topic-ready') { sendTopicUser(); return; }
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
    <iframe
      ref="frame" class="knowledge-topic__frame" :key="topic" :src="frameUrl" :title="title"
      sandbox="allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox"
      referrerpolicy="no-referrer"
      @load="sendTopicUser"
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
