<script setup lang="ts">
defineProps<{ maxWidth?: string }>();
</script>

<template>
  <div class="sl-app-shell">
    <slot name="sidebar" />
    <div class="sl-app-shell__main">
      <slot name="topbar" />
      <main class="sl-app-shell__content" :style="{ maxWidth: maxWidth || '1280px' }">
        <slot />
      </main>
    </div>
  </div>
</template>

<style scoped>
.sl-app-shell {
  display: flex;
  min-height: 100vh;
  background: var(--sl-bg-base);
}
.sl-app-shell__main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.sl-app-shell__content {
  flex: 1;
  padding: 24px;
  margin: 0 auto;
  width: 100%;
  animation: sse-fade-in 0.25s ease;
}
@media (max-width: 768px) {
  .sl-app-shell { flex-direction: column; }
  .sl-app-shell__content { padding: 16px; }
}
</style>
