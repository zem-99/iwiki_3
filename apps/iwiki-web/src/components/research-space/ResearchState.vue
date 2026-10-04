<script setup lang="ts">
withDefaults(
  defineProps<{
    kind: 'loading' | 'empty' | 'error' | 'forbidden';
    title?: string;
    description?: string;
    retryLabel?: string;
  }>(),
  { title: '', description: '', retryLabel: '重试' }
);

defineEmits<{ retry: [] }>();
</script>

<template>
  <div class="research-state" :class="`research-state--${kind}`" :role="kind === 'error' ? 'alert' : 'status'">
    <span v-if="kind === 'loading'" class="research-state__spinner" aria-hidden="true" />
    <p class="research-state__title">
      {{ title || (kind === 'loading' ? '正在加载…' : kind === 'error' ? '暂时无法加载' : kind === 'forbidden' ? '暂无访问权限' : '暂无内容') }}
    </p>
    <p v-if="description" class="research-state__description">{{ description }}</p>
    <button v-if="kind === 'error'" class="research-state__retry" type="button" @click="$emit('retry')">
      {{ retryLabel }}
    </button>
  </div>
</template>

<style scoped>
.research-state {
  display: flex;
  min-height: 12rem;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding: 1.5rem;
  border: 1px solid var(--iwiki-border);
  border-radius: var(--iwiki-radius-lg, var(--iwiki-radius));
  background: var(--iwiki-card);
  text-align: center;
}
.research-state__title,
.research-state__description { margin: 0; }
.research-state__title { color: var(--iwiki-fg); font-weight: 600; }
.research-state__description { max-width: 34rem; color: var(--iwiki-fg-secondary); font-size: 0.875rem; }
.research-state__spinner {
  width: 1.5rem;
  height: 1.5rem;
  border: 2px solid var(--iwiki-border);
  border-top-color: var(--iwiki-primary);
  border-radius: 50%;
  animation: research-spin 0.8s linear infinite;
}
.research-state__retry {
  min-height: 2.75rem;
  margin-top: 0.25rem;
  padding: 0.5rem 1rem;
  border: 1px solid var(--iwiki-primary);
  border-radius: var(--iwiki-radius);
  background: var(--iwiki-primary);
  color: #fff;
  font: inherit;
  cursor: pointer;
}
@keyframes research-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .research-state__spinner { animation-duration: 2s; } }
</style>
