<script setup lang="ts">
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link';
type Size = 'sm' | 'md' | 'lg';

withDefaults(
  defineProps<{
    variant?: Variant;
    size?: Size;
    disabled?: boolean;
    loading?: boolean;
    block?: boolean;
    type?: 'button' | 'submit' | 'reset';
  }>(),
  { variant: 'primary', size: 'md', type: 'button' }
);

defineEmits<{ click: [e: MouseEvent] }>();
</script>

<template>
  <button
    :type="type"
    class="sl-btn"
    :class="[`sl-btn--${variant}`, `sl-btn--${size}`, { 'sl-btn--block': block, 'sl-btn--loading': loading }]"
    :disabled="disabled || loading"
    @click="$emit('click', $event)"
  >
    <span v-if="loading" class="sl-btn__spinner" />
    <slot />
  </button>
</template>

<style scoped>
.sl-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: none;
  border-radius: var(--sl-radius-md);
  font-family: inherit;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s, color 0.15s, border-color 0.15s, opacity 0.15s;
  white-space: nowrap;
}
.sl-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.sl-btn--sm { height: 32px; padding: 0 12px; font-size: 13px; }
.sl-btn--md { height: 36px; padding: 0 16px; font-size: 14px; }
.sl-btn--lg { height: 40px; padding: 0 20px; font-size: 15px; }
.sl-btn--block { width: 100%; }
.sl-btn--primary { background: var(--sl-primary-500); color: #fff; box-shadow: 0 1px 2px rgba(99,102,241,0.25); }
.sl-btn--primary:hover:not(:disabled) { background: var(--sl-primary-600); box-shadow: 0 2px 8px rgba(99,102,241,0.35); }
.sl-btn--secondary { background: #fff; color: var(--sl-text-primary); border: 1px solid var(--sl-border); }
.sl-btn--secondary:hover:not(:disabled) { background: var(--sl-bg-muted); }
.sl-btn--ghost { background: transparent; color: var(--sl-text-secondary); }
.sl-btn--ghost:hover:not(:disabled) { background: var(--sl-bg-muted); color: var(--sl-text-primary); }
.sl-btn--danger { background: var(--sl-error); color: #fff; }
.sl-btn--danger:hover:not(:disabled) { background: #dc2626; }
.sl-btn--link { background: transparent; color: var(--sl-primary-500); padding: 0; height: auto; }
.sl-btn--link:hover:not(:disabled) { color: var(--sl-primary-600); text-decoration: underline; }
.sl-btn__spinner {
  width: 14px; height: 14px;
  border: 2px solid rgba(255,255,255,0.3);
  border-top-color: #fff;
  border-radius: 50%;
  animation: sse-spin 0.6s linear infinite;
}
.sl-btn--secondary .sl-btn__spinner,
.sl-btn--ghost .sl-btn__spinner {
  border-color: rgba(15,23,42,0.15);
  border-top-color: var(--sl-primary-500);
}
</style>
