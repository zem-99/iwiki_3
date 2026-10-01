<script setup lang="ts">
defineProps<{ label?: string }>();
</script>

<template>
  <span class="sl-tag"><slot>{{ label }}</slot></span>
</template>

<style scoped>
.sl-tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--sl-radius-sm);
  font-size: 12px;
  font-family: var(--sl-font-mono);
  background: var(--sl-bg-muted);
  color: var(--sl-text-secondary);
  border: 1px solid var(--sl-border);
}
</style>
