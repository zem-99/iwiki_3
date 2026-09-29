<script setup lang="ts">
defineProps<{ modelValue: boolean; title?: string; width?: string }>();
defineEmits<{ 'update:modelValue': [v: boolean] }>();
</script>

<template>
  <Teleport to="body">
    <Transition name="sl-modal">
      <div v-if="modelValue" class="sl-modal-overlay" @click.self="$emit('update:modelValue', false)">
        <div class="sl-modal" :style="{ maxWidth: `min(${width || '480px'}, calc(100vw - 24px))` }">
          <div v-if="title || $slots.header" class="sl-modal__header">
            <h2 class="sl-modal__title">{{ title }}</h2>
            <slot name="header" />
            <button type="button" class="sl-modal__close" @click="$emit('update:modelValue', false)">×</button>
          </div>
          <div class="sl-modal__body"><slot /></div>
          <div v-if="$slots.footer" class="sl-modal__footer"><slot name="footer" /></div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sl-modal-overlay {
  position: fixed; inset: 0; z-index: 1000;
  background: rgba(15, 23, 42, 0.5);
  backdrop-filter: blur(4px);
  display: flex; align-items: center; justify-content: center;
  padding: 24px;
}
/* 弹窗整体限高并纵向分栏：标题与底部按钮固定，正文区滚动。
   否则内容一多（读者/编辑人/授权列表）就会顶出视口，底部内容永远看不到。 */
.sl-modal {
  background: #fff;
  border-radius: var(--sl-radius-lg);
  box-shadow: var(--sl-shadow-lg);
  width: 100%;
  max-height: calc(100vh - 48px);
  max-height: calc(100dvh - 48px);
  display: flex;
  flex-direction: column;
  animation: sse-fade-in 0.2s ease;
}
.sl-modal__header {
  flex: 0 0 auto;
  display: flex; align-items: center; justify-content: space-between;
  padding: 20px 20px 0;
}
.sl-modal__title { font-size: 18px; font-weight: 600; margin: 0; flex: 1; }
.sl-modal__close {
  background: none; border: none; font-size: 24px; cursor: pointer;
  color: var(--sl-text-secondary); line-height: 1;
  flex-shrink: 0;
}
.sl-modal__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 20px;
}
.sl-modal__footer {
  flex: 0 0 auto;
  display: flex; justify-content: flex-end; gap: 8px;
  padding: 0 20px 20px;
}
.sl-modal-enter-active, .sl-modal-leave-active { transition: opacity 0.2s; }
.sl-modal-enter-from, .sl-modal-leave-to { opacity: 0; }

@media (max-width: 640px) {
  .sl-modal-overlay { padding: 12px; }
  .sl-modal {
    max-height: calc(100vh - 24px);
    max-height: calc(100dvh - 24px);
  }
}
</style>
