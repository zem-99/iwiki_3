<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue';
const AgentDemoPreview = defineAsyncComponent(() => import('@/components/agent-workspace/AgentDemoPreview.vue'));
const agentDemoPreview = window.location.hostname === 'test.iwiki.ssemarket.cn' && new URLSearchParams(window.location.search).get('demo') === 'agents';
import DocumentMoveDialog from '@/components/DocumentMoveDialog.vue';
import SplashAnnouncementModal from '@/components/SplashAnnouncementModal.vue';
import { useRoute } from 'vue-router';
import { useAppBootstrap } from '@/composables/auth/useAppBootstrap';
import { isPublicPath } from '@/composables/auth/oauth-guard';

const route = useRoute();
const { wiki } = useAppBootstrap();

const showPublicShell = computed(() => isPublicPath(route.path));

const retrying = ref(false);
async function onRetryBootstrap() {
  if (retrying.value) return;
  retrying.value = true;
  try {
    await wiki.bootstrap();
  } catch {
    /* bootstrap 内部已写入 wiki.error，这里只需结束 loading 态 */
  } finally {
    retrying.value = false;
  }
}
</script>

<template>
  <div v-if="showPublicShell" class="sse-ui-root">
    <RouterView />
  </div>
  <div v-else-if="!wiki.initialized && wiki.loading" class="app-loading">
    <SlSpinner size="lg" />
    <p>加载 iWiki…</p>
  </div>
  <div v-else-if="wiki.error" class="app-loading">
    <div class="app-loading__error">
      <h1 class="app-loading__title">无法载入 iWiki</h1>
      <p class="app-loading__msg">{{ wiki.error }}</p>
      <SlButton :disabled="retrying" @click="onRetryBootstrap">
        {{ retrying ? '重试中…' : '重试' }}
      </SlButton>
    </div>
  </div>
  <div v-else class="sse-ui-root">
    <RouterView />
    <DocumentMoveDialog />
    <SplashAnnouncementModal />
  </div>
  <AgentDemoPreview v-if="agentDemoPreview && route.path === '/login'" />
</template>

<style>
html, body, #app {
  margin: 0;
  padding: 0;
  min-height: 100vh;
  min-height: 100dvh;
}
.app-loading {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  padding: 1.5rem;
  color: var(--iwiki-muted-fg);
}
.app-loading__error {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.75rem;
  max-width: 22rem;
  text-align: center;
}
.app-loading__title {
  margin: 0;
  font-family: var(--iwiki-font-display);
  font-size: 1.0625rem;
  font-weight: 700;
  color: var(--iwiki-fg);
}
.app-loading__msg {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.6;
}
</style>
