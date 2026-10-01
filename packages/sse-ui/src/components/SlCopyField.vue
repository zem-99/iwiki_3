<script setup lang="ts">
const props = defineProps<{ value?: string; label?: string }>();
const emit = defineEmits<{ copy: [] }>();

async function copy() {
  if (props.value) {
    await navigator.clipboard.writeText(props.value);
    emit('copy');
  }
}
</script>

<template>
  <div class="sl-copy-field">
    <span v-if="label" class="sl-copy-field__label">{{ label }}</span>
    <div class="sl-copy-field__row">
      <code class="sl-copy-field__value">{{ value }}</code>
      <button type="button" class="sl-copy-field__btn" @click="copy">复制</button>
    </div>
  </div>
</template>

<style scoped>
.sl-copy-field__label {
  display: block;
  font-size: 12px;
  color: var(--sl-text-secondary);
  margin-bottom: 6px;
}
.sl-copy-field__row {
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--sl-bg-muted);
  border: 1px solid var(--sl-border);
  border-radius: var(--sl-radius-md);
  padding: 8px 12px;
}
.sl-copy-field__value {
  flex: 1;
  font-family: var(--sl-font-mono);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--sl-primary-600);
}
.sl-copy-field__btn {
  flex-shrink: 0;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--sl-border);
  border-radius: var(--sl-radius-sm);
  background: #fff;
  font-size: 12px;
  cursor: pointer;
  font-family: inherit;
}
.sl-copy-field__btn:hover { background: var(--sl-bg-muted); }
</style>
