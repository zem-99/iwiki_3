<script setup lang="ts">
import { PAGE_TYPE_OPTIONS } from '@/types/page-type';
import type { PageType } from '@/stores/wiki';

const props = defineProps<{ modelValue: PageType }>();
const emit = defineEmits<{ 'update:modelValue': [value: PageType] }>();
</script>

<template>
  <div class="page-type-picker" role="radiogroup" aria-label="文档类型">
    <button
      v-for="option in PAGE_TYPE_OPTIONS"
      :key="option.type"
      type="button"
      class="page-type-picker__option"
      :class="{ 'page-type-picker__option--active': props.modelValue === option.type }"
      role="radio"
      :aria-checked="props.modelValue === option.type"
      @click="emit('update:modelValue', option.type)"
    >
      <span class="page-type-picker__icon" aria-hidden="true">{{ option.icon }}</span>
      <span class="page-type-picker__copy">
        <strong>{{ option.label }}</strong>
        <small>{{ option.description }}</small>
      </span>
    </button>
  </div>
</template>

<style scoped>
.page-type-picker { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .55rem; }
.page-type-picker__option { display: flex; align-items: flex-start; gap: .65rem; min-width: 0; padding: .7rem; border: 1px solid var(--iwiki-border); border-radius: 7px; background: var(--iwiki-card); text-align: left; cursor: pointer; }
.page-type-picker__option:hover { border-color: var(--iwiki-primary); background: var(--iwiki-primary-soft); }
.page-type-picker__option--active { border-color: var(--iwiki-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--iwiki-primary) 18%, transparent); }
.page-type-picker__icon { display: grid; place-items: center; flex: 0 0 1.8rem; height: 1.8rem; border-radius: 5px; background: var(--iwiki-primary-soft); color: var(--iwiki-primary); font-size: .8rem; font-weight: 700; }
.page-type-picker__copy { display: grid; gap: .15rem; min-width: 0; }
.page-type-picker__copy strong { font-size: .8rem; color: var(--iwiki-fg); }
.page-type-picker__copy small { color: var(--iwiki-muted-fg); font-size: .68rem; line-height: 1.4; }
@media (max-width: 560px) { .page-type-picker { grid-template-columns: 1fr; } }
</style>
