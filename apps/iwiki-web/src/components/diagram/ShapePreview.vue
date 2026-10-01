<script setup lang="ts">
/** 形状面板里的小图标：和画布上用同一套路径，看到的就是画出来的样子 */
import { computed } from 'vue';
import { isEllipseShape, shapePath, type DiagramShape } from '@/types/diagram';

const props = defineProps<{ shape: DiagramShape }>();

const box = computed(() => ({ id: 'preview', shape: props.shape, x: 4, y: 4, width: 32, height: 20, text: '' }));
</script>

<template>
  <svg width="40" height="28" viewBox="0 0 40 28" aria-hidden="true" class="shape-preview">
    <g v-if="shape === 'actor'" fill="none" stroke="currentColor" stroke-width="1.4">
      <circle cx="20" cy="7" r="3.4" />
      <path d="M20 10.4 V18" />
      <path d="M14.5 13 H25.5" />
      <path d="M20 18 L15.5 23.5 M20 18 L24.5 23.5" />
    </g>
    <ellipse
      v-else-if="isEllipseShape(shape)"
      cx="20" cy="14" rx="16" ry="10"
      fill="none" stroke="currentColor" stroke-width="1.4"
    />
    <text v-else-if="shape === 'text'" x="20" y="19" text-anchor="middle" font-size="14" font-weight="600" fill="currentColor">T</text>
    <path v-else :d="shapePath(box)" fill="none" stroke="currentColor" stroke-width="1.4" />
  </svg>
</template>

<style scoped>
.shape-preview { display: block; color: #475569; }
</style>
