<script setup lang="ts">
/**
 * 正文里的流程图块：直接复用平台的流程图编辑器（DiagramEditor），
 * 因此形状、连线样式、拖动连线、双击改字、缩放等能力与独立流程图页完全一致，
 * 不重复实现一套画布。
 *
 * 与编辑器的衔接：
 * - 节点 attrs.config 存 JSON 字符串 ↔ DiagramEditor 的 v-model 对象；
 * - 编辑器可编辑 → 正常画图；只读（查看页）→ 只展示画布；
 * - 「评论这张流程图」跟随 commentsEnabled（由 extension.options.onComment 是否有值决定）。
 */
import { computed, ref, onBeforeUnmount, onMounted } from 'vue';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/vue-3';
import DiagramEditor from '@/components/DiagramEditor.vue';

const props = defineProps<NodeViewProps>();

const readonly = computed(() => props.editor.isEditable === false);
const blockId = computed(() => String(props.node.attrs.blockId ?? ''));

/**
 * attrs.config(JSON 字符串) → DiagramEditor 的 v-model 对象。
 *
 * 这里必须「原样传递」：平台的解析器要求 config 带 `version: 2`，
 * 若中途经过组件库那份简化解析（只留 nodes/edges），version 会丢失，
 * DiagramEditor 就会把整张图判定为空 → 加进去的形状立刻消失。
 */
const diagramValue = computed<Record<string, unknown>>(() => {
  const raw = props.node.attrs.config;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      /* 落到空图 */
    }
  }
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>;
  return { version: 2, nodes: [], edges: [] };
});

/** DiagramEditor 变更 → 写回节点（随文档保存） */
function onDiagramChange(value: Record<string, unknown>) {
  props.updateAttributes({ config: JSON.stringify(value) });
}

/* ---------- 右键：评论这张流程图 ---------- */
const menu = ref<{ x: number; y: number } | null>(null);
function onContextMenu(event: MouseEvent) {
  if (readonly.value || !props.extension.options.onComment) return;
  event.preventDefault();
  event.stopPropagation();
  menu.value = { x: event.clientX, y: event.clientY };
}
function commentBlock() {
  menu.value = null;
  props.extension.options.onComment?.({ name: '流程图', blockId: blockId.value });
}
function onDocumentPointerDown(event: MouseEvent) {
  if ((event.target as HTMLElement | null)?.closest('.sl-diagram-menu')) return;
  menu.value = null;
}
onMounted(() => document.addEventListener('pointerdown', onDocumentPointerDown, true));
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocumentPointerDown, true));
</script>

<template>
  <NodeViewWrapper
    class="sl-diagram"
    :data-embed-block="blockId"
    contenteditable="false"
    @contextmenu="onContextMenu"
  >
    <div class="sl-diagram__host">
      <DiagramEditor
        layout="top"
        :readonly="readonly"
        :show-export="false"
        :model-value="diagramValue"
        @update:model-value="onDiagramChange"
      />
    </div>

    <Teleport to="body">
      <div
        v-if="menu"
        class="sl-diagram-menu"
        :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
        @pointerdown.stop
        @contextmenu.prevent
      >
        <button type="button" @click="commentBlock">评论这张流程图</button>
      </div>
    </Teleport>
  </NodeViewWrapper>
</template>

<style scoped>
.sl-diagram {
  margin: 0.5rem 0;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 10px;
  overflow: hidden;
  background: var(--iwiki-card, #fff);
}
/* 固定高度：DiagramEditor 自身是 height:100%。
   540px 让「形状面板 + 工具条」之后仍留出约 270px 的画布可视区，
   太小会让拖放频频落到画布外（表现为"拖不进去"）。 */
.sl-diagram__host {
  height: 540px;
}
.sl-diagram-menu {
  position: fixed;
  z-index: 2100;
  min-width: 9rem;
  padding: 0.25rem;
  border: 1px solid var(--iwiki-border, #e5e7eb);
  border-radius: 8px;
  background: var(--iwiki-card, #fff);
  box-shadow: 0 10px 28px rgb(15 23 42 / 18%);
}
.sl-diagram-menu button {
  display: block;
  width: 100%;
  padding: 0.4rem 0.6rem;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  font: inherit;
  font-size: 0.78rem;
  color: var(--iwiki-fg, #111827);
  cursor: pointer;
}
.sl-diagram-menu button:hover { background: var(--iwiki-muted, #f2f3f5); }
</style>
