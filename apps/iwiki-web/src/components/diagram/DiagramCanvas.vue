<script setup lang="ts">
/**
 * 流程图画布渲染层：只负责「把结构化数据画成 SVG」，不处理任何交互。
 * 阅读端直接用它；编辑端把它放在交互层下面，两边看到的图形完全一致。
 */
import { computed } from 'vue';
import {
  DIAGRAM_GRID,
  edgeKindMeta,
  edgePathFor,
  isEllipseShape,
  shapePath,
  type DiagramConfig,
  type DiagramNode,
} from '@/types/diagram';
import { DIAGRAM_FONT, textWidth, wrapLabel } from './text-metrics';

const props = withDefaults(defineProps<{
  config: DiagramConfig;
  selectedNodes?: string[];
  selectedEdges?: string[];
  grid?: boolean;
}>(), { selectedNodes: () => [], selectedEdges: () => [], grid: false });

const NODE_TEXT = 13;
const NODE_LINE = 18;
const CLASS_BODY = 11.5;
const CLASS_TITLE_BAND = 26;
const EDGE_LABEL = 11.5;

interface NodeLabel {
  lines: string[];
  /** 类图：第一行进标题栏，其余在分隔线下面 */
  title?: string;
  body?: string[];
  size: number;
  lineHeight: number;
  x: number;
  anchor: 'middle' | 'start';
  firstBaseline: number;
  cx?: number;
  titleBaseline?: number;
}

const nodeMap = computed(() => new Map(props.config.nodes.map((node) => [node.id, node])));

function labelOf(node: DiagramNode): NodeLabel {
  const padding = node.shape === 'diamond' ? 24 : node.shape === 'note' || node.shape === 'umlClass' ? 10 : 12;
  const lines = wrapLabel(node.text, NODE_TEXT, Math.max(24, node.width - padding * 2));

  if (node.shape === 'actor') {
    return {
      lines: lines.slice(0, 3), size: 12, lineHeight: 15,
      x: node.x + node.width / 2, anchor: 'middle', firstBaseline: node.y + node.height + 14,
    };
  }
  if (node.shape === 'umlClass') {
    const [title = '', ...body] = lines;
    return {
      lines: [], title, body: body.slice(0, 8), size: CLASS_BODY, lineHeight: 15,
      x: node.x + 10, anchor: 'start', cx: node.x + node.width / 2,
      titleBaseline: node.y + CLASS_TITLE_BAND / 2 + 4.5,
      firstBaseline: node.y + CLASS_TITLE_BAND + 16,
    };
  }
  const total = lines.length * NODE_LINE;
  const leftAligned = node.shape === 'note' || node.shape === 'text';
  return {
    lines, size: NODE_TEXT, lineHeight: NODE_LINE,
    x: leftAligned ? node.x + (node.shape === 'note' ? 10 : 0) : node.x + node.width / 2,
    anchor: leftAligned ? 'start' : 'middle',
    firstBaseline: node.y + node.height / 2 - total / 2 + NODE_TEXT * 0.92,
  };
}

/** 文字排版一次算好，模板里直接取，避免同一段文字反复量测 */
const renderedNodes = computed(() =>
  props.config.nodes.map((node) => ({
    node,
    label: labelOf(node),
    selected: props.selectedNodes.includes(node.id),
  }))
);

const renderedEdges = computed(() =>
  props.config.edges.flatMap((edge) => {
    const geometry = edgePathFor(edge, nodeMap.value);
    if (!geometry) return [];
    const label = edge.label.trim().split('\n')[0];
    const width = label ? textWidth(label, EDGE_LABEL) : 0;
    return [{
      edge,
      geometry,
      label,
      labelWidth: width + 10,
      selected: props.selectedEdges.includes(edge.id),
    }];
  })
);

function cx(node: DiagramNode): number {
  return node.x + node.width / 2;
}
/** 火柴人按节点框等比摆放：节点拉高拉宽时图形跟着变，连接点才不会离开图形 */
function actorParts(node: DiagramNode) {
  const cx0 = cx(node);
  const h = node.height;
  const w = node.width;
  const headR = Math.min(w * 0.24, h * 0.14);
  const headY = node.y + h * 0.16;
  const neckY = node.y + h * 0.16 + headR;
  const hipY = node.y + h * 0.62;
  const armY = node.y + h * 0.42;
  // 手脚按框宽铺开（不再被头部尺寸卡住）：节点拉宽时图形也跟着变宽，
  // 否则连接点（落在框边界上）会明显飘在图形外面
  const armX = w * 0.36;
  const footY = node.y + h * 0.88;
  const footX = w * 0.3;
  return { cx0, headR, headY, neckY, hipY, armY, armX, footY, footX };
}
function fold(node: DiagramNode): number {
  return Math.min(20, node.width / 4);
}

const markerId = `dg-${Math.random().toString(36).slice(2, 8)}`;
const gridSize = DIAGRAM_GRID * 4;
</script>

<template>
  <g class="diagram-canvas" :style="{ fontFamily: DIAGRAM_FONT }">
    <defs>
      <!-- 实心 / 空心箭头：连线端点 -->
      <marker :id="`${markerId}-solid`" viewBox="0 0 10 10" refX="9.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" fill="#334155" />
      </marker>
      <marker :id="`${markerId}-hollow`" viewBox="0 0 10 10" refX="9.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" fill="#ffffff" stroke="#334155" stroke-width="1.4" />
      </marker>
      <pattern :id="`${markerId}-grid`" :width="gridSize" :height="gridSize" patternUnits="userSpaceOnUse">
        <circle :cx="1" :cy="1" r="1" fill="#d7dde6" />
      </pattern>
    </defs>

    <rect v-if="grid" class="diagram-canvas__grid" x="-4000" y="-4000" width="8000" height="8000" :fill="`url(#${markerId}-grid)`" />

    <!-- 连线在下，节点在上 -->
    <g class="diagram-canvas__edges">
      <g v-for="item in renderedEdges" :key="item.edge.id" :class="{ 'is-selected': item.selected }">
        <path class="diagram-canvas__edge-hit" :d="item.geometry.d" fill="none" stroke="transparent" stroke-width="14" />
        <path
          class="diagram-canvas__edge"
          :d="item.geometry.d"
          fill="none"
          stroke="#334155"
          stroke-width="1.6"
          :stroke-dasharray="edgeKindMeta(item.edge.kind).dashed ? '7 5' : undefined"
          :marker-end="edgeKindMeta(item.edge.kind).endArrow ? `url(#${markerId}-${edgeKindMeta(item.edge.kind).hollow ? 'hollow' : 'solid'})` : undefined"
          :marker-start="edgeKindMeta(item.edge.kind).startArrow ? `url(#${markerId}-solid)` : undefined"
        />
        <template v-if="item.label">
          <rect
            :x="item.geometry.mid.x - item.labelWidth / 2"
            :y="item.geometry.mid.y - 9"
            :width="item.labelWidth"
            height="16"
            rx="4"
            fill="#ffffff"
          />
          <text
            :x="item.geometry.mid.x"
            :y="item.geometry.mid.y + 3"
            text-anchor="middle"
            :font-size="EDGE_LABEL"
            fill="#1f2937"
          >{{ item.label }}</text>
        </template>
      </g>
    </g>

    <g class="diagram-canvas__nodes">
      <g
        v-for="item in renderedNodes"
        :key="item.node.id"
        class="diagram-canvas__node"
        :class="[`is-${item.node.shape}`, { 'is-selected': item.selected }]"
      >
        <!-- 小人：火柴人 -->
        <g v-if="item.node.shape === 'actor'" stroke="#0f172a" stroke-width="1.6" fill="none">
          <circle :cx="actorParts(item.node).cx0" :cy="actorParts(item.node).headY" :r="actorParts(item.node).headR" />
          <path :d="`M ${actorParts(item.node).cx0} ${actorParts(item.node).neckY} V ${actorParts(item.node).hipY}`" />
          <path :d="`M ${actorParts(item.node).cx0 - actorParts(item.node).armX} ${actorParts(item.node).armY} H ${actorParts(item.node).cx0 + actorParts(item.node).armX}`" />
          <path :d="`M ${actorParts(item.node).cx0} ${actorParts(item.node).hipY} L ${actorParts(item.node).cx0 - actorParts(item.node).footX} ${actorParts(item.node).footY}`" />
          <path :d="`M ${actorParts(item.node).cx0} ${actorParts(item.node).hipY} L ${actorParts(item.node).cx0 + actorParts(item.node).footX} ${actorParts(item.node).footY}`" />
        </g>

        <!-- 类图：标题栏 + 分隔线 -->
        <template v-else-if="item.node.shape === 'umlClass'">
          <path :d="shapePath(item.node)" fill="#ffffff" stroke="#0f172a" stroke-width="1.5" />
          <line
            :x1="item.node.x" :y1="item.node.y + CLASS_TITLE_BAND"
            :x2="item.node.x + item.node.width" :y2="item.node.y + CLASS_TITLE_BAND"
            stroke="#0f172a" stroke-width="1.5"
          />
        </template>

        <!-- 注释：折角 -->
        <template v-else-if="item.node.shape === 'note'">
          <path :d="shapePath(item.node)" fill="#fffbeb" stroke="#d97706" stroke-width="1.4" />
          <path
            :d="`M ${item.node.x + item.node.width - fold(item.node)} ${item.node.y} L ${item.node.x + item.node.width} ${item.node.y + fold(item.node)}`"
            fill="none" stroke="#d97706" stroke-width="1.2"
          />
        </template>

        <ellipse
          v-else-if="isEllipseShape(item.node.shape)"
          :cx="cx(item.node)" :cy="item.node.y + item.node.height / 2"
          :rx="item.node.width / 2" :ry="item.node.height / 2"
          fill="#ffffff" stroke="#0f172a" stroke-width="1.5"
        />

        <!-- 纯文本没有边框 -->
        <template v-else-if="item.node.shape === 'text'" />

        <path v-else :d="shapePath(item.node)" fill="#ffffff" stroke="#0f172a" stroke-width="1.5" />

        <!-- 文字：类图第一行进标题栏，其余形状整体居中 -->
        <template v-if="item.label.title !== undefined">
          <text
            v-if="item.label.title"
            :x="item.label.cx" :y="item.label.titleBaseline"
            text-anchor="middle" font-size="13" font-weight="700" fill="#0f172a"
          >{{ item.label.title }}</text>
          <text
            v-for="(line, index) in item.label.body"
            :key="`b${index}`"
            :x="item.label.x"
            :y="(item.label.firstBaseline ?? 0) + index * item.label.lineHeight"
            font-size="11.5" fill="#334155"
          >{{ line }}</text>
        </template>
        <template v-else>
          <text
            v-for="(line, index) in item.label.lines"
            :key="`l${index}`"
            :x="item.label.x"
            :y="item.label.firstBaseline + index * item.label.lineHeight"
            :text-anchor="item.label.anchor"
            :font-size="item.label.size"
            :font-weight="item.node.shape === 'text' ? 400 : 500"
            fill="#0f172a"
          >{{ line }}</text>
        </template>
      </g>
    </g>
  </g>
</template>

<style scoped>
.diagram-canvas__edge-hit { pointer-events: stroke; }
.diagram-canvas__node.is-selected > path,
.diagram-canvas__node.is-selected > ellipse { stroke: var(--iwiki-primary, #2563eb); stroke-width: 2.2; }
.diagram-canvas__edges .is-selected .diagram-canvas__edge { stroke: var(--iwiki-primary, #2563eb); stroke-width: 2.4; }
</style>
