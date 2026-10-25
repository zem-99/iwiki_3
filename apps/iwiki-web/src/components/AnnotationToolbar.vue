<script setup lang="ts">
import type { AnnotationToolbarState } from '@/composables/wiki/useAnnotationSelection';

defineProps<{ state: AnnotationToolbarState }>();
const emit = defineEmits<{
  comment: [];
  copy: [];
  cut: [];
  /** 并入的额外动作（如 AI 伴写），回传动作 id 由挂载方处理 */
  extra: [id: string];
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
        v-if="state.canCut"
        type="button"
        class="anno-toolbar__btn"
        title="剪切选中文本（会改写原文）"
        @click="emit('cut')"
      >
        剪切
      </button>
      <template v-if="state.extraActions.length">
        <span class="anno-toolbar__divider" aria-hidden="true" />
        <button
          v-for="action in state.extraActions"
          :key="action.id"
          type="button"
          class="anno-toolbar__btn"
          @click="emit('extra', action.id)"
        >
          {{ action.label }}
        </button>
      </template>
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
.anno-toolbar__divider {
  width: 1px;
  align-self: stretch;
  margin: 3px 4px;
  background: rgba(248, 250, 252, 0.22);
}

@media(max-width:640px){.anno-toolbar{max-width:calc(100vw - 16px);flex-wrap:wrap;box-sizing:border-box}.anno-toolbar__btn{min-height:44px;min-width:44px}}
</style>
