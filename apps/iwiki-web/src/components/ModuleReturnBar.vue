<script setup lang="ts">
import { RouterLink, type RouteLocationRaw } from 'vue-router';

withDefaults(defineProps<{ to?: RouteLocationRaw; label?: string }>(), {
  to: '/home',
  label: '返回首页',
});

</script>

<template>
  <nav class="module-return" :aria-label="label">
    <RouterLink class="module-return__link" :to="to">← {{ label }}</RouterLink>
  </nav>
</template>

<style scoped>
.module-return { display: flex; align-items: center; justify-content: space-between; flex: none; gap: 12px; height: 40px; box-sizing: border-box; padding: 10px 20px; border-bottom: 1px solid #e8edf3; background: #fff; font-size: 12px; line-height: 20px; }
.module-return__link { display: inline-flex; align-items: center; min-height: 24px; flex: none; color: #3567d5; text-decoration: none; }
.module-return__link:hover { text-decoration: underline; }
.module-return__link:focus-visible { outline: 2px solid #3567d5; outline-offset: 3px; border-radius: 2px; }
@media (max-width: 600px) { .module-return { padding-inline: 14px; } }
</style>
