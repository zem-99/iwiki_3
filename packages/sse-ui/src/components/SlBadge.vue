<script setup lang="ts">
type Status = 'pending' | 'progress' | 'review' | 'success' | 'error' | 'neutral';

defineProps<{
  status?: Status;
  label?: string;
}>();
</script>

<template>
  <span class="sl-badge" :class="status ? `sl-badge--${status}` : 'sl-badge--neutral'">
    <slot>{{ label }}</slot>
  </span>
</template>

<style scoped>
.sl-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
}
.sl-badge--pending { background: #FEF3C7; color: #92400E; }
.sl-badge--progress { background: #DBEAFE; color: #1E40AF; }
.sl-badge--review { background: #EDE9FE; color: #5B21B6; }
.sl-badge--success { background: #D1FAE5; color: #065F46; }
.sl-badge--error { background: #FEE2E2; color: #991B1B; }
.sl-badge--neutral { background: var(--sl-bg-muted); color: var(--sl-text-secondary); }
</style>
