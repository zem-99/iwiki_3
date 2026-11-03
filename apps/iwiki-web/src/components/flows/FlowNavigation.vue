<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';

const route = useRoute();
const items = [
  { key: 'fixed', label: '固定流程', icon: 'M7 3h10v4H7zM5 7h14v14H5zM8 11h8M8 15h6' },
  { key: 'activities', label: '活动通知', icon: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4' },
  { key: 'history', label: '往年今时', icon: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2' },
  { key: 'favorites', label: '我的收藏', icon: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z' },
];
const current = computed(() => route.params.section as string ?? (route.path.includes('/series/') ? 'history' : 'activities'));
</script>

<template>
  <aside class="flow-nav">
    <div class="flow-nav__title">流程与通知</div>
    <RouterLink v-for="item in items" :key="item.key" :to="`/flows/${item.key}`" class="flow-nav__item" :class="{ active: current === item.key }">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path :d="item.icon" /></svg>
      <span>{{ item.label }}</span>
    </RouterLink>
  </aside>
</template>

<style scoped>
.flow-nav { width: 208px; flex: 0 0 208px; position: sticky; top: var(--iwiki-header-h); align-self: flex-start; min-height: calc(100vh - var(--iwiki-header-h)); padding: 28px 16px; border-right: 1px solid var(--iwiki-border-subtle); background: var(--iwiki-card); }
.flow-nav__title { padding: 0 12px 22px; font-size: 18px; font-weight: 700; color: var(--iwiki-fg); }
.flow-nav__item { display: flex; align-items: center; gap: 10px; padding: 11px 12px; margin-bottom: 4px; border-radius: 9px; color: var(--iwiki-fg-secondary); text-decoration: none; font-size: 14px; }
.flow-nav__item svg { width: 19px; height: 19px; }
.flow-nav__item:hover { background: var(--iwiki-muted); color: var(--iwiki-fg); }
.flow-nav__item.active { color: #2563eb; background: var(--iwiki-primary-soft); font-weight: 600; }
@media (max-width: 1024px) { .flow-nav { width: 68px; flex-basis: 68px; padding: 24px 10px; } .flow-nav__title, .flow-nav__item span { display: none; } .flow-nav__item { justify-content: center; } }
@media (max-width: 640px) { .flow-nav { min-height: auto; width: 100%; flex-basis: auto; position: static; display: flex; overflow-x: auto; padding: 8px 12px; border-right: 0; border-bottom: 1px solid var(--iwiki-border-subtle); } .flow-nav__item { flex: 1 0 auto; padding: 8px 10px; margin: 0; } .flow-nav__item span { display: inline; font-size: 12px; } .flow-nav__item svg { width: 16px; height: 16px; } }
</style>
