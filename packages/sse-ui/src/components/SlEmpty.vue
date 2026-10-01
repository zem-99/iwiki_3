<script setup lang="ts">
defineProps<{
  title?: string;
  description?: string;
}>();
</script>

<template>
  <div class="sl-empty">
    <div class="sl-empty__icon"><slot name="icon">📭</slot></div>
    <h3 v-if="title" class="sl-empty__title">{{ title }}</h3>
    <p v-if="description" class="sl-empty__desc">{{ description }}</p>
    <div v-if="$slots.default" class="sl-empty__action"><slot /></div>
  </div>
</template>

<style scoped>
.sl-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 24px;
  text-align: center;
  animation: sse-fade-in 0.3s ease;
}
.sl-empty__icon { font-size: 40px; margin-bottom: 16px; opacity: 0.8; }
.sl-empty__title { font-size: 16px; font-weight: 600; margin: 0 0 8px; }
.sl-empty__desc { font-size: 14px; color: var(--sl-text-secondary); margin: 0 0 16px; max-width: 360px; }
</style>
