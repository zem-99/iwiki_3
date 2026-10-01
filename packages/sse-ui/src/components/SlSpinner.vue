<script setup lang="ts">
defineProps<{ size?: 'sm' | 'md' | 'lg' }>();
</script>

<template>
  <div class="sl-spinner" :class="`sl-spinner--${size || 'md'}`" role="status" aria-label="加载中" />
</template>

<style scoped>
.sl-spinner {
  border-radius: 50%;
  border: 2px solid var(--sl-border);
  border-top-color: var(--sl-primary-500);
  animation: sse-spin 0.7s linear infinite;
}
.sl-spinner--sm { width: 16px; height: 16px; }
.sl-spinner--md { width: 24px; height: 24px; }
.sl-spinner--lg { width: 36px; height: 36px; }
</style>
