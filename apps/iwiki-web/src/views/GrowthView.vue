<script setup lang="ts">
import { onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useWikiStore, type WikiPage } from '@/stores/wiki';
import GrowthNavigation from '@/components/growth/GrowthNavigation.vue';
import GrowthExperienceView from '@/views/GrowthExperienceView.vue';
import { loadGrowthExperience } from '@/utils/growth-home';
import { api } from '@/services/api';

const route = useRoute();
const wiki = useWikiStore();
const pages = shallowRef<WikiPage[]>([]);
const loading = ref(false);
const error = ref('');
let version = 0;
async function load() {
  const current = ++version;
  loading.value = true;
  error.value = '';
  pages.value = [];
  try {
    const result = await loadGrowthExperience({
      ensureInitialized: wiki.ensureInitialized,
      getRootSharedSpaces: wiki.getRootSharedSpaces,
      getSpaceTree: api.getSpaceTree,
    }, route.query.space ?? '');
    if (current === version) { pages.value = result.pages; error.value = result.error; }
  } catch { if (current === version) error.value = '成长经验加载失败，请重试。'; }
  finally { if (current === version) loading.value = false; }
}
watch(() => route.query.space, load, { immediate: true });
onBeforeUnmount(() => { version++; });
</script>

<template>
  <div class="growth-home">
    <GrowthNavigation />
    <GrowthExperienceView :pages="pages" :loading="loading" :error="error" @retry="load" />
  </div>
</template>

<style scoped>
.growth-home { display: flex; min-height: calc(100dvh - var(--iwiki-header-h) - 40px); background: #fff; }
.growth-home > :last-child { flex: 1; min-width: 0; }
@media (max-width: 760px) { .growth-home { flex-direction: column; } }
</style>
