<script setup lang="ts">
defineProps<{
  modelValue?: string;
  label?: string;
  placeholder?: string;
  type?: string;
  error?: string;
  hint?: string;
  disabled?: boolean;
}>();

defineEmits<{ 'update:modelValue': [v: string] }>();
</script>

<template>
  <div class="sl-field">
    <label v-if="label" class="sl-field__label">{{ label }}</label>
    <input
      class="sl-input"
      :class="{ 'sl-input--error': error }"
      :type="type || 'text'"
      :value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      @input="$emit('update:modelValue', ($event.target as HTMLInputElement).value)"
    />
    <p v-if="error" class="sl-field__error">{{ error }}</p>
    <p v-else-if="hint" class="sl-field__hint">{{ hint }}</p>
  </div>
</template>

<style scoped>
.sl-field { margin-bottom: 0; }
.sl-field__label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  margin-bottom: 6px;
  color: var(--sl-text-primary);
}
.sl-input {
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--sl-border);
  border-radius: var(--sl-radius-md);
  font-family: inherit;
  font-size: 14px;
  background: #fff;
  color: var(--sl-text-primary);
  transition: border-color 0.15s, box-shadow 0.15s;
}
.sl-input:focus {
  outline: none;
  border-color: var(--sl-primary-500);
  box-shadow: 0 0 0 3px var(--sl-primary-100);
}
.sl-input--error { border-color: var(--sl-error); }
.sl-input--error:focus { box-shadow: 0 0 0 3px #FEE2E2; }
.sl-input:disabled { background: var(--sl-bg-muted); cursor: not-allowed; }
.sl-field__error { margin-top: 4px; font-size: 12px; color: var(--sl-error); }
.sl-field__hint { margin-top: 4px; font-size: 12px; color: var(--sl-text-secondary); }
</style>
