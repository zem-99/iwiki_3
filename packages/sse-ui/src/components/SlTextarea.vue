<script setup lang="ts">
defineProps<{
  modelValue?: string;
  label?: string;
  placeholder?: string;
  rows?: number;
  error?: string;
  disabled?: boolean;
}>();

defineEmits<{ 'update:modelValue': [v: string] }>();
</script>

<template>
  <div class="sl-field">
    <label v-if="label" class="sl-field__label">{{ label }}</label>
    <textarea
      class="sl-textarea"
      :class="{ 'sl-textarea--error': error }"
      :value="modelValue"
      :placeholder="placeholder"
      :rows="rows || 4"
      :disabled="disabled"
      @input="$emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
    />
    <p v-if="error" class="sl-field__error">{{ error }}</p>
  </div>
</template>

<style scoped>
.sl-field__label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  margin-bottom: 6px;
}
.sl-textarea {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--sl-border);
  border-radius: var(--sl-radius-md);
  font-family: inherit;
  font-size: 14px;
  resize: vertical;
  min-height: 80px;
  line-height: 1.6;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.sl-textarea:focus {
  outline: none;
  border-color: var(--sl-primary-500);
  box-shadow: 0 0 0 3px var(--sl-primary-100);
}
.sl-textarea--error { border-color: var(--sl-error); }
.sl-field__error { margin-top: 4px; font-size: 12px; color: var(--sl-error); }
</style>
