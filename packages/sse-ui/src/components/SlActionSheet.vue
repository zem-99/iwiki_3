<script setup lang="ts">
import { onMounted, onUnmounted, withDefaults } from 'vue';

/**
 * 底部动作面板（移动端的下拉/右键菜单等价物，对标飞书手机版）。
 *
 * items 形状与 WikiTreeContextMenu 的菜单项一致，同一份菜单数据在
 * 桌面弹浮层、手机弹底部面板，两边共用。
 */
export interface ActionSheetItem {
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
}

const props = withDefaults(defineProps<{
  modelValue: boolean;
  title?: string;
  /** 结构化菜单项；不传时可用默认插槽自定义内容 */
  items?: ActionSheetItem[];
  cancelLabel?: string;
}>(), { items: () => [] });

const emit = defineEmits<{
  'update:modelValue': [v: boolean];
  select: [id: string];
  close: [];
}>();

function close() {
  emit('update:modelValue', false);
  emit('close');
}

function onSelect(id: string) {
  emit('select', id);
  close();
}

function onEscape(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.modelValue) close();
}

onMounted(() => window.addEventListener('keydown', onEscape));
onUnmounted(() => window.removeEventListener('keydown', onEscape));
</script>

<template>
  <Teleport to="body">
    <Transition name="sl-sheet">
      <div v-if="modelValue" class="sl-sheet" @click.self="close">
        <div class="sl-sheet__panel" role="menu" aria-modal="true">
          <div v-if="title" class="sl-sheet__title">{{ title }}</div>
          <div class="sl-sheet__list">
            <!-- 默认插槽：自定义内容（release 线用法）；未提供时走 items 渲染 -->
            <slot v-if="$slots.default" />
            <template v-for="item in items" :key="item.id">
              <div v-if="item.dividerBefore" class="sl-sheet__divider" role="separator" />
              <button
                type="button"
                class="sl-sheet__item"
                :class="{ 'sl-sheet__item--danger': item.danger }"
                :disabled="item.disabled"
                role="menuitem"
                @click="onSelect(item.id)"
              >
                {{ item.label }}
              </button>
            </template>
          </div>
          <button type="button" class="sl-sheet__cancel" @click="close">
            {{ cancelLabel ?? '取消' }}
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sl-sheet {
  position: fixed;
  inset: 0;
  z-index: 1100;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(15, 23, 42, 0.4);
}
.sl-sheet__panel {
  width: 100%;
  max-width: 32rem;
  max-height: min(70vh, 70dvh);
  display: flex;
  flex-direction: column;
  padding: 0.5rem;
  padding-bottom: calc(0.5rem + env(safe-area-inset-bottom, 0px));
  background: var(--sl-bg-surface, #fff);
  border-radius: var(--sl-radius-lg, 12px) var(--sl-radius-lg, 12px) 0 0;
  box-shadow: var(--sl-shadow-lg, 0 12px 32px rgba(15, 23, 42, 0.12));
}
.sl-sheet__title {
  flex: 0 0 auto;
  padding: 0.625rem 0.75rem 0.25rem;
  text-align: center;
  font-size: 0.75rem;
  color: var(--sl-text-secondary, #64748b);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sl-sheet__list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.sl-sheet__item {
  display: block;
  width: 100%;
  min-height: 2.75rem;
  padding: 0.625rem 1rem;
  border: none;
  background: transparent;
  font: inherit;
  font-size: 1rem;
  text-align: left;
  color: var(--sl-text-primary, #0f172a);
  border-radius: var(--sl-radius-sm, 6px);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.sl-sheet__item:hover:not(:disabled),
.sl-sheet__item:active:not(:disabled) {
  background: var(--sl-bg-muted, #f1f5f9);
}
.sl-sheet__item--danger {
  color: var(--sl-error, #ef4444);
}
.sl-sheet__item:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.sl-sheet__divider {
  height: 1px;
  margin: 0.25rem 0.75rem;
  background: var(--sl-border, #e2e8f0);
}
.sl-sheet__cancel {
  flex: 0 0 auto;
  width: 100%;
  min-height: 2.75rem;
  margin-top: 0.375rem;
  border: none;
  background: var(--sl-bg-muted, #f1f5f9);
  font: inherit;
  font-size: 1rem;
  font-weight: 500;
  color: var(--sl-text-primary, #0f172a);
  border-radius: var(--sl-radius-sm, 6px);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.sl-sheet__cancel:active {
  background: var(--sl-border, #e2e8f0);
}
.sl-sheet-enter-active,
.sl-sheet-leave-active {
  transition: opacity 0.2s ease;
}
.sl-sheet-enter-active .sl-sheet__panel,
.sl-sheet-leave-active .sl-sheet__panel {
  transition: transform 0.2s ease;
}
.sl-sheet-enter-from,
.sl-sheet-leave-to {
  opacity: 0;
}
.sl-sheet-enter-from .sl-sheet__panel,
.sl-sheet-leave-to .sl-sheet__panel {
  transform: translateY(100%);
}
</style>
