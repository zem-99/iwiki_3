<template>
  <div class="heritage-layout">
    <aside class="heritage-aside">
      <HeritageSidebar />
    </aside>
    <main class="heritage-main">
      <slot />
    </main>
  </div>
</template>

<script setup lang="ts">
import HeritageSidebar from '../components/HeritageSidebar.vue';
</script>

<style scoped>
.heritage-layout {
  display: flex; height: 100%;
  background: var(--v-bg-secondary, #f6f8fa);
}
.heritage-aside {
  width: 240px; flex-shrink: 0;
  background: var(--v-bg-primary, #fff);
  border-right: 1px solid var(--v-border-color, #e1e4e8);
  overflow-y: auto;
  height: 100%;
}
.heritage-main {
  flex: 1; overflow-y: auto; padding: 24px 32px;
  background: var(--v-bg-secondary, #f6f8fa);
}
@media (max-width: 768px) {
  .heritage-aside { width: 180px; }
  .heritage-main { padding: 16px; }
}
</style>