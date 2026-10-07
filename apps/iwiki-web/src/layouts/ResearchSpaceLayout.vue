<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { researchSpaceApi } from '@/services/research-space-api';
import { markResearchRoute } from '@/composables/research-space/useResearchRouteBack';

const route = useRoute();
const isResearchAdmin = ref(false);
watch(() => route.fullPath, (path) => markResearchRoute(path), { immediate: true });
const title = computed(() => {
  const titles: Record<string, string> = {
    'research-professors': '导师库',
    'research-directions': '研究方向',
    'research-meetings': '组会橱窗',
    'research-projects': '竞赛与项目',
    'research-admin-permissions': '科研空间权限管理',
  };
  return titles[String(route.name)] ?? '科研与项目知识';
});

const items = [
  { name: 'research-professors', label: '导师库' },
  { name: 'research-directions', label: '研究方向' },
  { name: 'research-meetings', label: '组会橱窗' },
  { name: 'research-projects', label: '竞赛与项目' },
];

// Admin-only entries are capability-gated; the backend enforces the same rule
// on every request, hiding the link is never the access control itself.
onMounted(() => {
  void researchSpaceApi.getCapabilities()
    .then((capabilities) => { isResearchAdmin.value = capabilities.isResearchAdmin; })
    .catch(() => { isResearchAdmin.value = false; });
});
</script>

<template>
  <div class="research-space">
    <aside class="research-space__sidebar" aria-label="科研与项目知识导航">
      <div class="research-space__heading">科研与项目知识</div>
      <nav class="research-space__nav">
        <RouterLink
          v-for="item in items"
          :key="item.name"
          :to="{ name: item.name }"
          class="research-space__nav-link"
          :class="{ 'research-space__nav-link--active': route.name === item.name }"
          :aria-current="route.name === item.name ? 'page' : undefined"
        >
          {{ item.label }}
        </RouterLink>
        <RouterLink
          v-if="isResearchAdmin"
          :to="{ name: 'research-admin-permissions' }"
          class="research-space__nav-link research-space__nav-link--admin"
          :class="{ 'research-space__nav-link--active': route.name === 'research-admin-permissions' }"
          :aria-current="route.name === 'research-admin-permissions' ? 'page' : undefined"
        >
          权限管理
        </RouterLink>
      </nav>
    </aside>
    <section class="research-space__content" :aria-label="title">
      <RouterView />
    </section>
  </div>
</template>

<style scoped>
.research-space {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 100%;
  background: var(--iwiki-bg);
  overflow-x: clip;
}
.research-space__sidebar {
  width: 13.75rem;
  flex: 0 0 13.75rem;
  padding: 1.5rem 0.75rem;
  border-right: 1px solid var(--iwiki-border-subtle);
  background: var(--iwiki-card);
}
.research-space__heading {
  padding: 0.25rem 0.75rem 1rem;
  color: var(--iwiki-fg);
  font-size: 0.95rem;
  font-weight: 650;
}
.research-space__nav { display: grid; gap: 0.25rem; }
.research-space__nav-link {
  display: flex;
  align-items: center;
  min-height: 2.75rem;
  padding: 0.625rem 0.75rem;
  border-radius: var(--iwiki-radius);
  color: var(--iwiki-fg-secondary);
  text-decoration: none;
  font-size: 0.9rem;
  transition: color var(--iwiki-duration) var(--iwiki-ease), background var(--iwiki-duration) var(--iwiki-ease);
}
.research-space__nav-link:hover { color: var(--iwiki-fg); background: var(--iwiki-muted); }
.research-space__nav-link--active,
.research-space__nav-link--active:hover {
  color: var(--iwiki-primary);
  background: var(--iwiki-primary-soft);
  font-weight: 600;
}
.research-space__nav-link--admin { margin-top: 0.75rem; border-top: 1px solid var(--iwiki-border-subtle); border-radius: 0; padding-top: 0.75rem; }
.research-space__content { flex: 1; min-width: 0; padding: 1.5rem; }
@media (max-width: 900px) {
  .research-space__sidebar { display: none; }
  .research-space__content { width: 100%; max-width: 100%; box-sizing: border-box; padding: 1rem; overflow-x: clip; }
}
</style>
