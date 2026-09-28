<script setup lang="ts">
/**
 * 流程图阅读端：直接渲染画布上的图形（和编辑器里看到的一模一样）。
 * 旧版 Mermaid 源码文档继续按 Mermaid 渲染，转换过之后才会走画布。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import mermaid from 'mermaid';
import DiagramCanvas from '@/components/diagram/DiagramCanvas.vue';
import { useDiagramGrid } from '@/composables/wiki/useDiagramGrid';
import { DIAGRAM_FONT } from '@/components/diagram/text-metrics';
import { emptyDiagram, parseDiagramConfig } from '@/types/diagram';

const props = defineProps<{ config?: Record<string, unknown> }>();

/** 网格开关在阅读页的操作栏上（与分享/收藏/导出同一行），这里只读同一个偏好 */
const { showGrid } = useDiagramGrid();

const parsed = computed(() => (props.config ? parseDiagramConfig(props.config) : emptyDiagram()));
const hasNodes = computed(() => parsed.value.nodes.length > 0);
const legacyCode = computed(() => parsed.value.legacyCode ?? '');

/** 画布尺寸按内容外扩一圈，导出的图形不会贴边 */
const size = computed(() => {
  let width = 320;
  let height = 200;
  for (const node of parsed.value.nodes) {
    width = Math.max(width, node.x + node.width);
    height = Math.max(height, node.y + node.height + (node.shape === 'actor' ? 30 : 0));
  }
  return { width: width + 48, height: height + 48 };
});

/* ---------- 旧版 Mermaid 兼容渲染 ---------- */
const host = ref<HTMLElement | null>(null);
const error = ref('');
mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default', flowchart: { htmlLabels: false } });
const instanceId = `diagram-view-${crypto.randomUUID()}`;
let renderSeq = 0;

watch([host, legacyCode, hasNodes], async () => {
  const seq = ++renderSeq;
  const target = host.value;
  if (!target || hasNodes.value) return;
  error.value = '';
  target.replaceChildren();
  if (!legacyCode.value.trim()) return;
  try {
    const { svg } = await mermaid.render(`${instanceId}-${seq}`, legacyCode.value);
    if (seq === renderSeq) target.innerHTML = svg;
  } catch {
    if (seq === renderSeq) error.value = '流程图渲染失败，请检查 Mermaid 语法';
  }
}, { flush: 'post' });
onBeforeUnmount(() => { ++renderSeq; });
</script>

<template>
  <div class="diagram-viewer">
    <!-- 可视化画布 -->
    <template v-if="hasNodes">
      <svg
        class="diagram-viewer__svg"
        :width="size.width"
        :height="size.height"
        :viewBox="`0 0 ${size.width} ${size.height}`"
        :style="{ fontFamily: DIAGRAM_FONT }"
        role="img"
        aria-label="流程图"
      >
        <DiagramCanvas :config="parsed" :grid="showGrid" />
      </svg>
      <details v-if="legacyCode.trim()" class="diagram-viewer__source">
        <summary>原 Mermaid 源码</summary>
        <pre>{{ legacyCode }}</pre>
      </details>
    </template>

    <!-- 旧版文档：继续用 Mermaid 渲染 -->
    <template v-else-if="legacyCode.trim()">
      <div v-if="error" class="diagram-viewer__error">{{ error }}</div>
      <div ref="host" class="diagram-viewer__mermaid" />
    </template>

    <p v-else class="diagram-viewer__empty">该流程图还没有内容。</p>
  </div>
</template>

<style scoped>
.diagram-viewer { width: 100%; overflow: auto; }
.diagram-viewer__svg { display: block; max-width: 100%; height: auto; margin: .5rem auto; }
.diagram-viewer__mermaid { display: flex; justify-content: center; padding: 1rem 0; }
.diagram-viewer__mermaid :deep(svg) { max-width: 100%; height: auto; }
.diagram-viewer__error { margin: .75rem 0; padding: .5rem .75rem; border-radius: 6px; background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; font-size: .82rem; }
.diagram-viewer__empty { color: var(--iwiki-muted-fg, #6b7280); }
.diagram-viewer__source { margin-top: .75rem; font-size: .78rem; color: var(--iwiki-muted-fg, #6b7280); }
.diagram-viewer__source summary { cursor: pointer; }
/* ---- 移动端：不要等比缩 SVG ----
 * max-width:100% 会把大图等比压到版心，1200px 的流程图在 360px 屏上缩到 30%，
 * 节点文字只剩 4-5px 完全不可读。小屏按原始尺寸渲染，容器（overflow:auto）横向滚动。 */
@media (max-width: 900px) {
  .diagram-viewer__svg { max-width: none; width: auto; }
  .diagram-viewer__mermaid { justify-content: flex-start; }
  .diagram-viewer__mermaid :deep(svg) { max-width: none; }
}
.diagram-viewer__source pre {
  max-height: 16rem; overflow: auto; margin: .5rem 0 0; padding: .5rem .6rem;
  border-radius: 6px; background: #f8fafc; border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap;
}
</style>
