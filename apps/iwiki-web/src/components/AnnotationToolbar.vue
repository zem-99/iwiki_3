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
/* 查看页选区气泡：与编辑器选区气泡同一观感（深色浮层），出现在选区上方 */
.anno-toolbar {
  position: fixed;
  z-index: 3000;
  display: flex;
  gap: 2px;
  padding: 4px;
  border: 1px solid #334155;
  border-radius: 8px;
  background: #0f172a;
  box-shadow: 0 5px 18px rgba(15, 23, 42, 0.35);
}
.anno-toolbar__btn {
  padding: 0.3rem 0.6rem;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #f8fafc;
  font: inherit;
  font-size: 0.78rem;
  cursor: pointer;
  white-space: nowrap;
}
.anno-toolbar__btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
}
.anno-toolbar__btn:disabled {
  color: #94a3b8;
  opacity: 0.6;
  cursor: not-allowed;
}
.anno-toolbar__btn--danger:hover:not(:disabled) {
  background: rgba(248, 113, 113, 0.25);
  color: #fecaca;
}
</style>
