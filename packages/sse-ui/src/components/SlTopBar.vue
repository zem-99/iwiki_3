<script setup lang="ts">
defineProps<{ title?: string }>();
</script>

<template>
  <header class="sl-topbar">
    <div class="sl-topbar__left">
      <slot name="left">{{ title }}</slot>
    </div>
    <div class="sl-topbar__center"><slot name="center" /></div>
    <div class="sl-topbar__right"><slot name="right" /></div>
  </header>
</template>

<style scoped>
.sl-topbar {
  height: var(--sl-topbar-height);
  background: var(--sl-bg-surface);
  border-bottom: 1px solid var(--sl-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 20px;
  flex-shrink: 0;
}
.sl-topbar__left { font-size: 13px; color: var(--sl-text-secondary); }
.sl-topbar__center { flex: 1; max-width: 400px; margin: 0 24px; }
.sl-topbar__right { display: flex; align-items: center; gap: 12px; }
</style>
