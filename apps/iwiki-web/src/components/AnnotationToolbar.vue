<script setup lang="ts">
import type { AnnotationToolbarState } from '@/composables/wiki/useAnnotationSelection';

defineProps<{ state: AnnotationToolbarState }>();
const emit = defineEmits<{
  annotate: [];
  comment: [];
  copy: [];
  cut: [];
  remove: [];
}>();
</script>

<template>
  <Teleport to="body">
    <div
      v-if="state.visible"
      class="anno-toolbar"
      :style="{ left: `${state.x}px`, top: `${state.y}px` }"
      @mousedown.prevent
    >
      <button type="button" class="anno-toolbar__btn" title="为选中文本添加批注" @click="emit('annotate')">
        批注
      </button>
      <button
        v-if="state.canComment"
        type="button"
        class="anno-toolbar__btn"
        title="对选中文本发起评论（评论区会锚定这段文字）"
        @click="emit('comment')"
      >
        评论
      </button>
      <button type="button" class="anno-toolbar__btn" title="复制选中文本" @click="emit('copy')">
        复制
      </button>
      <button
        type="button"
        class="anno-toolbar__btn"
        :disabled="!state.canCut"
        :title="state.canCut ? '剪切选中文本（会改写原文）' : '没有编辑权限，无法剪切'"
        @click="emit('cut')"
      >
        剪切
      </button>
      <button
        type="button"
        class="anno-toolbar__btn anno-toolbar__btn--danger"
        :disabled="!state.removableId"
        :title="state.removableId ? '取消这段文本上的批注' : '选中范围内没有你自己的批注'"
        @click="emit('remove')"
      >
        取消批注
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.anno-toolbar {
  position: fixed;
  z-index: 3000;
  display: flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--iwiki-border-subtle);
  border-radius: 8px;
  background: var(--iwiki-card);
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
}
.anno-toolbar__btn {
  padding: 0.3rem 0.6rem;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--iwiki-fg);
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
}
.anno-toolbar__btn:hover:not(:disabled) {
  background: var(--iwiki-primary-soft);
  color: var(--iwiki-primary);
}
.anno-toolbar__btn:disabled {
  color: var(--iwiki-muted-fg);
  opacity: 0.55;
  cursor: not-allowed;
}
.anno-toolbar__btn--danger:hover:not(:disabled) {
  color: var(--iwiki-danger, #b91c1c);
}
</style>
