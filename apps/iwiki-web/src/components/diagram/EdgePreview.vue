<script setup lang="ts">
/** 连线样式的小预览：线型（实线/虚线）+ 端点箭头，一眼看出六种有什么区别 */
import { computed } from 'vue';
import { edgeKindMeta, type DiagramEdgeKind } from '@/types/diagram';

const props = defineProps<{ kind: DiagramEdgeKind }>();

const meta = computed(() => edgeKindMeta(props.kind));
const lineEnd = computed(() => (meta.value.endArrow && meta.value.hollow ? 37 : 40));
</script>

<template>
  <svg width="46" height="22" viewBox="0 0 46 22" aria-hidden="true" class="edge-preview">
    <line
      x1="5" y1="11" :x2="lineEnd" y2="11"
      stroke="currentColor" stroke-width="1.5"
      :stroke-dasharray="meta.dashed ? '5 3.5' : undefined"
    />
    <path
      v-if="meta.endArrow"
      d="M 43 11 L 35 6.5 L 35 15.5 Z"
      :fill="meta.hollow ? '#fff' : 'currentColor'"
      stroke="currentColor" stroke-width="1.3"
      stroke-linejoin="round"
    />
    <path v-if="meta.startArrow" d="M 3 11 L 11 6.5 L 11 15.5 Z" fill="currentColor" />
  </svg>
</template>

<style scoped>
.edge-preview { display: block; }
</style>
