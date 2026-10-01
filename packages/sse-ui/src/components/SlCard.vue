<script setup lang="ts">
defineProps<{ title?: string; padding?: boolean }>();
</script>

<template>
  <div class="sl-card" :class="{ 'sl-card--flat': padding === false }">
    <div v-if="title || $slots.header || $slots.actions" class="sl-card__header">
      <div class="sl-card__title-row">
        <h3 v-if="title" class="sl-card__title">{{ title }}</h3>
        <slot name="header" />
      </div>
      <div v-if="$slots.actions" class="sl-card__actions"><slot name="actions" /></div>
    </div>
    <div class="sl-card__body"><slot /></div>
    <div v-if="$slots.footer" class="sl-card__footer"><slot name="footer" /></div>
  </div>
</template>

<style scoped>
.sl-card {
  background: var(--sl-bg-surface);
  border: 1px solid var(--sl-border);
  border-radius: var(--sl-radius-lg);
  box-shadow: var(--sl-shadow-sm);
  overflow: hidden;
}
.sl-card__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px 0;
  gap: 12px;
}
.sl-card__title { font-size: 15px; font-weight: 600; margin: 0; }
.sl-card__body { padding: 20px; }
.sl-card--flat .sl-card__body { padding: 0; }
.sl-card__footer {
  padding: 12px 20px;
  border-top: 1px solid var(--sl-border);
  background: var(--sl-bg-muted);
}
</style>
