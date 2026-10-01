<script setup lang="ts">
type Variant = 'info' | 'success' | 'warning' | 'error';

defineProps<{ variant?: Variant; title?: string; closable?: boolean }>();

const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <div class="sl-alert" :class="`sl-alert--${variant || 'info'}`" role="alert">
    <div class="sl-alert__content">
      <strong v-if="title" class="sl-alert__title">{{ title }}</strong>
      <div class="sl-alert__body"><slot /></div>
    </div>
    <button v-if="closable" type="button" class="sl-alert__close" @click="emit('close')">×</button>
  </div>
</template>

<style scoped>
.sl-alert {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 16px;
  border-radius: var(--sl-radius-md);
  border: 1px solid;
  font-size: 14px;
}
.sl-alert--info { background: var(--sl-primary-50); border-color: var(--sl-primary-100); color: #1e40af; }
.sl-alert--success { background: #ecfdf5; border-color: #a7f3d0; color: #065f46; }
.sl-alert--warning { background: #fffbeb; border-color: #fde68a; color: #92400e; }
.sl-alert--error { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
.sl-alert__title { display: block; margin-bottom: 4px; }
.sl-alert__close {
  background: none; border: none; font-size: 20px; cursor: pointer; opacity: 0.6; line-height: 1;
}
</style>
