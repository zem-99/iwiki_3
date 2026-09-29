<script setup lang="ts">
import type { CanvasConfig } from '@/types/canvas';

const props = defineProps<{ config?: Record<string, unknown> }>();
const canvas = (): CanvasConfig => {
  const raw = props.config as Partial<CanvasConfig> | undefined;
  return {
    version: 1,
    pageSize: raw?.pageSize ?? { width: 794, height: 1123 },
    grid: raw?.grid ?? 8,
    elements: Array.isArray(raw?.elements) ? raw.elements : [],
  };
};
</script>

<template>
  <div class="canvas-viewer__viewport">
    <div class="canvas-viewer__page" :style="{ width: `${canvas().pageSize.width}px`, height: `${canvas().pageSize.height}px` }">
      <div
        v-for="el in canvas().elements"
        :key="el.id"
        class="canvas-viewer__element"
        :class="`canvas-viewer__element--${el.kind}`"
        :style="{ left: `${el.x}px`, top: `${el.y}px`, width: `${el.width}px`, height: `${el.height}px`, zIndex: el.z, color: el.color, fontSize: `${el.fontSize ?? 14}px`, fontWeight: el.fontWeight ?? 400 }"
      >
        {{ el.content }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.canvas-viewer__viewport { overflow: auto; padding: 2rem; background: #f1f5f9; }
.canvas-viewer__page { position: relative; margin: 0 auto; background: #fff; box-shadow: 0 8px 30px rgb(15 23 42 / 12%); }
.canvas-viewer__element { position: absolute; display: flex; align-items: center; overflow: hidden; padding: .4rem; white-space: pre-wrap; }
.canvas-viewer__element--image { justify-content: center; background: #e2e8f0; color: #64748b; }
.canvas-viewer__element--shape { border-radius: 8px; background: #e0e7ff; }
.canvas-viewer__element--divider { padding: 0; background: #cbd5e1; }
.canvas-viewer__element--icon { justify-content: center; font-size: 2rem; }
.canvas-viewer__element--skill { border-radius: 4px; background: #dbeafe; color: #1d4ed8; }
/* 移动端：viewport 的 2rem 内边距在手机上吃掉 64px 可视宽度，收紧 */
@media (max-width: 900px) {
  .canvas-viewer__viewport { padding: 0.75rem; }
}
</style>
