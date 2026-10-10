<script setup lang="ts">
/**
 * 流程图编辑器：画图拖动，不是写格式化文本。
 *
 * 左边的形状面板拖到画布上就得到一个节点；节点四边有连接点，从一个连接点拖到
 * 另一个节点即成连线；双击节点写文字，双击连线写标签。
 * 存的是结构化数据（节点 + 连线），Markdown 只是投影，供搜索与导出使用。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import DiagramCanvas from '@/components/diagram/DiagramCanvas.vue';
import EdgePreview from '@/components/diagram/EdgePreview.vue';
import { useDiagramGrid } from '@/composables/wiki/useDiagramGrid';
import ShapePreview from '@/components/diagram/ShapePreview.vue';
import { wrapLabel } from '@/components/diagram/text-metrics';
import {
  DIAGRAM_GRID,
  DIAGRAM_LIMITS,
  EDGE_META,
  NODE_MAX,
  NODE_MIN,
  SHAPE_GROUPS,
  SHAPE_META,
  EDGE_OFFSET_MAX,
  anchor,
  autoSide,
  diagramToMarkdown,
  edgeOffsetAxis,
  edgePathFor,
  emptyDiagram,
  mermaidToDiagram,
  nearestSide,
  newDiagramId,
  parseDiagramConfig,
  pointInNode,
  distanceToPolyline,
  type DiagramConfig,
  type DiagramEdge,
  type DiagramEdgeKind,
  type DiagramNode,
  type DiagramShape,
  type DiagramSide,
  type EdgeGeometry,
  type Point,
} from '@/types/diagram';

const props = withDefaults(
  defineProps<{
    modelValue?: Record<string, unknown>;
    /** 嵌入正文时用横向紧凑布局（形状面板横排，省纵向空间） */
    layout?: 'side' | 'top';
    /** 只读：查看页里只展示画布，不给交互 */
    readonly?: boolean;
    /** 工具条里是否显示「导出 SVG/PNG」（嵌入正文的编辑态不需要，查看态用右下角浮动按钮） */
    showExport?: boolean;
  }>(),
  { layout: 'side', readonly: false, showExport: true }
);
const emit = defineEmits<{
  'update:modelValue': [value: Record<string, unknown>];
  'update:content': [value: string];
}>();

const config = ref<DiagramConfig>(parseDiagramConfig(props.modelValue));
/** 网格显示开关：与阅读页共用同一个偏好 */
const { showGrid, toggleGrid } = useDiagramGrid();

/** 画布上方的横幅：info = 操作提示（自动消失），warn = 需要留意的限制 */
interface Notice { kind: 'info' | 'warn'; text: string }
const notice = ref<Notice | null>(null);
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
function setNotice(kind: Notice['kind'], text: string, autoHide = false) {
  if (noticeTimer) clearTimeout(noticeTimer);
  notice.value = text ? { kind, text } : null;
  if (text && autoHide) noticeTimer = setTimeout(() => { notice.value = null; }, 4000);
}
onBeforeUnmount(() => { if (noticeTimer) clearTimeout(noticeTimer); });

watch(
  () => props.modelValue,
  (raw) => {
    const next = parseDiagramConfig(raw);
    // 自己提交的内容回流时保持引用不变，避免打断拖拽与选中
    if (JSON.stringify(next) !== JSON.stringify(config.value)) config.value = next;
  }
);

/* ---------- 提交 / 撤销 ---------- */
const history = ref<DiagramConfig[]>([]);
const future = ref<DiagramConfig[]>([]);

function commit(next: DiagramConfig) {
  history.value = [...history.value.slice(-49), config.value];
  future.value = [];
  config.value = next;
  emit('update:modelValue', { ...next });
  emit('update:content', diagramToMarkdown(next));
}
function undo() {
  const previous = history.value[history.value.length - 1];
  if (!previous) return;
  history.value = history.value.slice(0, -1);
  future.value = [...future.value, config.value];
  config.value = previous;
  emit('update:modelValue', { ...previous });
  emit('update:content', diagramToMarkdown(previous));
}
function redo() {
  const next = future.value[future.value.length - 1];
  if (!next) return;
  future.value = future.value.slice(0, -1);
  history.value = [...history.value, config.value];
  config.value = next;
  emit('update:modelValue', { ...next });
  emit('update:content', diagramToMarkdown(next));
}

/* ---------- 旧版 Mermaid 文档 ---------- */
const legacyCode = computed(() => config.value.legacyCode ?? '');
const isLegacy = computed(() => config.value.nodes.length === 0 && config.value.edges.length === 0 && !!legacyCode.value.trim());

function convertLegacy() {
  if (!legacyCode.value.trim()) return;
  if (!window.confirm('把这份 Mermaid 源码转换成交互式画布？原源码会保留在文档里。')) return;
  const converted = mermaidToDiagram(legacyCode.value);
  if (!converted.nodes.length) {
    setNotice('warn', '没能从源码里认出节点，已创建空白画布；原源码保留在文档中。');
    commit(emptyDiagram({ legacyCode: legacyCode.value }));
    return;
  }
  setNotice('info', '');
  commit(converted);
  void nextTick(fit);
}

/* ---------- 画布尺寸 / 缩放 ---------- */
const zoom = ref(1);
const snap = ref(true);

const stageRef = ref<HTMLElement | null>(null);
const editorRef = ref<HTMLElement | null>(null);
/**
 * 快捷键是否归本编辑器管：在画布/面板里点过才算「接管」，
 * 点回页面其它地方（标题、AI 面板等）就交还给浏览器，避免误删误撤销。
 */
const engaged = ref(false);

/**
 * 画布四周的留白：编辑时留大片空间方便往右/下继续拖节点；
 * 只读（查看页）只需要一点呼吸感，留白过大会让「完整显示」时图被缩得很小。
 */
const PADDING = { right: 260, bottom: 220 };
const READONLY_PADDING = { right: 40, bottom: 40 };
const stage = computed(() => {
  const padding = props.readonly ? READONLY_PADDING : PADDING;
  let width = 520;
  let height = 380;
  for (const node of config.value.nodes) {
    const extra = node.shape === 'actor' ? 20 : 0;
    width = Math.max(width, node.x + node.width + extra);
    height = Math.max(height, node.y + node.height + extra);
  }
  return { width: width + padding.right, height: height + padding.bottom };
});

const snapValue = (value: number) => (snap.value ? Math.round(value / DIAGRAM_GRID) * DIAGRAM_GRID : Math.round(value));

function fit() {
  const nodes = config.value.nodes;
  if (!nodes.length) { zoom.value = 1; return; }
  const box = stageRef.value?.getBoundingClientRect();
  if (!box) return;
  // 用「画布实际尺寸」(stage) 作分母：svg 的 width/height 就是 stage × zoom，
  // 之前按内容包围盒算，而 stage 还含留白，导致算出来的图仍然比容器宽、仍要滚动。
  const cw = stage.value.width;
  const ch = stage.value.height;
  if (!cw || !ch) return;
  // 只读（查看页）允许缩得更小，让大图也能「一眼看全、不用滚动」；
  // 编辑页保持 0.3 下限，免得缩到看不清还在画。
  const minZoom = props.readonly ? 0.1 : 0.3;
  zoom.value = Math.max(minZoom, Math.min(1.4, Math.min(box.width / cw, box.height / ch)));
}

/**
 * 只读模式：进来自动缩放到完整显示，并在容器宽度变化时重新适配。
 * 用防抖 + 「仅宽度变化才重算」避免滚动条出现/消失导致的抖动循环。
 */
let fitObserver: ResizeObserver | null = null;
let fitTimer: ReturnType<typeof setTimeout> | null = null;
let lastFitWidth = -1;
function scheduleFit() {
  if (fitTimer) clearTimeout(fitTimer);
  fitTimer = setTimeout(() => {
    fitTimer = null;
    fit();
  }, 120);
}

function setZoom(next: number) {
  zoom.value = Math.max(0.25, Math.min(2, Math.round(next * 100) / 100));
}

/* ---------- 命中判定与选中 ---------- */
const selectedNodes = ref<string[]>([]);
const selectedEdges = ref<string[]>([]);
const hoverNode = ref<string | null>(null);

const nodeMap = computed(() => new Map(config.value.nodes.map((node) => [node.id, node])));
const geometries = computed(() => {
  const map = new Map<string, ReturnType<typeof edgePathFor>>();
  for (const edge of config.value.edges) map.set(edge.id, edgePathFor(edge, nodeMap.value));
  return map;
});

function toCanvas(event: { clientX: number; clientY: number }) {
  const box = stageSvgRef.value?.getBoundingClientRect();
  if (!box) return { x: 0, y: 0 };
  return { x: (event.clientX - box.left) / zoom.value, y: (event.clientY - box.top) / zoom.value };
}

const HANDLES: { key: string; x: number; y: number }[] = [
  { key: 'nw', x: 0, y: 0 }, { key: 'n', x: 0.5, y: 0 }, { key: 'ne', x: 1, y: 0 },
  { key: 'e', x: 1, y: 0.5 }, { key: 'se', x: 1, y: 1 }, { key: 's', x: 0.5, y: 1 },
  { key: 'sw', x: 0, y: 1 }, { key: 'w', x: 0, y: 0.5 },
];
const handleSize = computed(() => 10 / zoom.value);
const PORT_SIZE = computed(() => 9 / zoom.value);
/** 连线把手的视觉半径与透明命中半径（屏幕像素，除以缩放才是画布单位） */
const edgeDotRadius = computed(() => 7.5 / zoom.value);
const edgeHitRadius = computed(() => 13 / zoom.value);
const selectedNode = computed(() => (selectedNodes.value.length === 1 ? nodeMap.value.get(selectedNodes.value[0]) ?? null : null));
/**
 * 显示连接点的节点：悬停的，或当前选中的那个。
 * 连接点已经外移到边框之外，和缩放手柄不再重叠，所以选中态也一并显示——
 * 否则鼠标一移开圆点就消失，没法从选中的节点拉线。
 */
const portNode = computed(() => {
  const state = interaction.value;
  // 正在拉线：显示起点节点的连接点，让人看清这条线是从哪儿出去的
  if (state?.kind === 'connect') return nodeMap.value.get(state.from.node) ?? null;
  const id = hoverNode.value ?? (selectedNodes.value.length === 1 ? selectedNodes.value[0] : null);
  return id ? nodeMap.value.get(id) ?? null : null;
});
/** 拉线时高亮出发的那一边 */
const connectSourceSide = computed(() => {
  const state = interaction.value;
  return state?.kind === 'connect' ? state.from.side : null;
});

/** 选中的那条连线：用来画可拖动的端点与中点把手 */
const selectedEdge = computed(() => (selectedEdges.value.length === 1 ? config.value.edges.find((edge) => edge.id === selectedEdges.value[0]) ?? null : null));
const selectedEdgeGeometry = computed<EdgeGeometry | null>(() => (selectedEdge.value ? geometries.value.get(selectedEdge.value.id) ?? null : null));
const selectedEdgeEnds = computed(() => {
  const geometry = selectedEdgeGeometry.value;
  if (!geometry?.points.length) return null;
  return { start: geometry.points[0], end: geometry.points[geometry.points.length - 1] };
});

/** 选中连线的折角把手：拖它就能任意挪这条线（比拖整条线好抓） */
const selectedEdgeCorners = computed(() => {
  const geometry = selectedEdgeGeometry.value;
  const edge = selectedEdge.value;
  if (!geometry || !edge || geometry.points.length < 3) return [];
  // 手动调过折角：每个折点都能拖，索引与 edge.via 一一对应
  if (edge.via?.length) return edge.via.map((point, index) => ({ point, index }));
  const inner = geometry.points.slice(1, -1);
  const corners: { point: Point; index: number }[] = [];
  inner.forEach((point, index) => {
    const prev = index === 0 ? geometry.points[0] : inner[index - 1];
    const next = index === inner.length - 1 ? geometry.points[geometry.points.length - 1] : inner[index + 1];
    const horizontalIn = Math.abs(prev.y - point.y) < 0.5;
    const horizontalOut = Math.abs(point.y - next.y) < 0.5;
    if (horizontalIn !== horizontalOut) corners.push({ point, index });
  });
  return corners;
});

/** 中间把手与折角把手挨得太近就不画了，否则互相抢事件（拖不动就是这原因） */
const selectedEdgeMid = computed(() => {
  const geometry = selectedEdgeGeometry.value;
  if (!geometry) return null;
  const limit = 26 / zoom.value;
  const near = selectedEdgeCorners.value.some((corner) => Math.hypot(corner.point.x - geometry.mid.x, corner.point.y - geometry.mid.y) < limit);
  return near ? null : geometry.mid;
});

/** 拖动端点时的预览线：从头（或尾）指向光标 */
const edgeEndPreview = computed(() => {
  const state = interaction.value;
  if (state?.kind !== 'edge-end' || !selectedEdgeEnds.value) return null;
  const anchorPoint = state.end === 'from' ? selectedEdgeEnds.value.end : selectedEdgeEnds.value.start;
  return { x1: anchorPoint.x, y1: anchorPoint.y, x2: state.cursor.x, y2: state.cursor.y };
});

/** 偏移量作用在哪条轴上 */
function offsetAxisOf(edge: DiagramEdge): 'x' | 'y' {
  const from = nodeMap.value.get(edge.from.node);
  const to = nodeMap.value.get(edge.to.node);
  if (!from || !to || from.id === to.id) return 'x';
  const fromSide = edge.from.side === 'auto' ? autoSide(from, to, 'from') : edge.from.side;
  const toSide = edge.to.side === 'auto' ? autoSide(from, to, 'to') : edge.to.side;
  return edgeOffsetAxis(fromSide, toSide);
}

/** 各边的朝外方向：连接点要画在节点外面，才不会和缩放手柄叠在一起 */
const SIDE_DIR: Record<DiagramSide, { x: number; y: number }> = {
  top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 },
};
/** 连接点相对节点边框外移的距离（屏幕像素） */
const portOffset = computed(() => 14 / zoom.value);
/** 悬停判定的额外余量：指针靠近节点（不必压在上面）就把四个连接点亮出来 */
const hoverMargin = computed(() => 28 / zoom.value);

function portsOf(node: DiagramNode) {
  return (['top', 'right', 'bottom', 'left'] as DiagramSide[]).map((side) => {
    const point = anchor(node, side);
    return {
      side,
      x: point.x + SIDE_DIR[side].x * portOffset.value,
      y: point.y + SIDE_DIR[side].y * portOffset.value,
    };
  });
}

function hitNode(point: { x: number; y: number }): DiagramNode | null {
  // 从上往下找，后画的在上层
  for (let i = config.value.nodes.length - 1; i >= 0; i -= 1) {
    const node = config.value.nodes[i];
    if (node.shape === 'actor') {
      if (pointInNode(point, node)) return node;
      const label = wrapLabel(node.text, 12, Math.max(24, node.width));
      if (label.length && point.y > node.y + node.height && point.y < node.y + node.height + 14 + label.length * 15) return node;
      continue;
    }
    if (pointInNode(point, node)) return node;
  }
  return null;
}

/** 指针到节点矩形的距离（在节点内为 0）：用于「靠近就算悬停」的判定 */
function distanceToNode(point: { x: number; y: number }, node: DiagramNode): number {
  const dx = Math.max(node.x - point.x, 0, point.x - (node.x + node.width));
  const dy = Math.max(node.y - point.y, 0, point.y - (node.y + node.height));
  return Math.hypot(dx, dy);
}

/** 附近的节点（外扩一圈内最近的那个）：指针不用压在节点上也能亮出连接点 */
function nearestNodeWithin(point: { x: number; y: number }, margin: number): DiagramNode | null {
  let best: DiagramNode | null = null;
  let bestDistance = margin;
  for (const node of config.value.nodes) {
    const distance = distanceToNode(point, node);
    if (distance < bestDistance) { bestDistance = distance; best = node; }
  }
  return best;
}

function hitEdge(point: { x: number; y: number }): DiagramEdge | null {
  for (let i = config.value.edges.length - 1; i >= 0; i -= 1) {
    const edge = config.value.edges[i];
    const geometry = geometries.value.get(edge.id);
    if (geometry && distanceToPolyline(point, geometry.points) < 8 / zoom.value + 4) return edge;
  }
  return null;
}

/* ---------- 拖拽状态机 ---------- */
type Interaction =
  | { kind: 'move'; start: { x: number; y: number }; origins: Map<string, { x: number; y: number }>; moved: boolean }
  | { kind: 'resize'; handle: string; start: { x: number; y: number }; origin: { x: number; y: number; width: number; height: number }; id: string }
  | { kind: 'connect'; from: { node: string; side: DiagramSide }; cursor: { x: number; y: number } }
  | { kind: 'marquee'; start: { x: number; y: number }; cursor: { x: number; y: number } }
  | { kind: 'edge-end'; edge: string; end: 'from' | 'to'; cursor: Point }
  | { kind: 'edge-offset'; edge: string; start: Point; base: number; axis: 'x' | 'y'; via?: Point[] }
  | { kind: 'edge-via'; edge: string; index: number; start: Point; origin: Point };

const interaction = ref<Interaction | null>(null);
interface EditingState {
  id: string;
  /** 普通形状：整段文字；类图用 title/body 两个字段 */
  text: string;
  isClass?: boolean;
  title?: string;
  body?: string;
}
const editing = ref<EditingState | null>(null);
const editingEdge = ref<{ id: string; text: string; x: number; y: number } | null>(null);
const menu = ref<{ x: number; y: number; node?: string; edge?: string } | null>(null);
const clipboard = ref<DiagramNode[]>([]);
const editorInput = ref<HTMLInputElement | HTMLTextAreaElement | null>(null);
const editBoxRef = ref<HTMLElement | null>(null);

function onPointerDown(event: PointerEvent) {
  if (props.readonly) return;
  if (event.button === 2) return;
  // 不阻止默认行为的话，浏览器会在 SVG 文字上开始划选并把指针序列 cancel 掉，
  // 拖拽会中途失效（收不到 pointerup）
  event.preventDefault();
  // 顺手把焦点收到画布：否则页面标题框一直握着焦点，退格键会被它吃掉
  stageRef.value?.focus?.({ preventScroll: true });
  menu.value = null;
  editing.value = null;
  editingEdge.value = null;
  const point = toCanvas(event);
  const target = event.target as Element;

  // 1) 选中节点上的缩放手柄
  if (selectedNode.value && target.classList.contains('diagram-editor__handle')) {
    const handle = target.getAttribute('data-handle') ?? 'se';
    interaction.value = {
      kind: 'resize', handle, start: point,
      origin: { x: selectedNode.value.x, y: selectedNode.value.y, width: selectedNode.value.width, height: selectedNode.value.height },
      id: selectedNode.value.id,
    };
    bindWindow();
    return;
  }
  // 2) 选中连线的端点/中点把手：拖动端点改接线目标，拖动中点挪走线位置
  if (target.classList.contains('diagram-editor__edge-handle-hit') && selectedEdge.value) {
    const end = (target.getAttribute('data-end') ?? 'to') as 'from' | 'to';
    interaction.value = { kind: 'edge-end', edge: selectedEdge.value.id, end, cursor: point };
    bindWindow();
    return;
  }
  if (target.classList.contains('diagram-editor__edge-corner-hit') && selectedEdge.value) {
    const edge = selectedEdge.value;
    // 把手列表就是画出来的那一份（手调过 = edge.via；自动走线 = 检测到的拐点），
    // 索引按「离指针最近」来配对，不依赖 DOM 上的 data-index，避免对不上号。
    const list = selectedEdgeCorners.value.map((corner) => ({ ...corner.point }));
    if (!list.length) return;
    let index = 0;
    let best = Number.POSITIVE_INFINITY;
    list.forEach((item, i) => {
      const distance = Math.hypot(item.x - point.x, item.y - point.y);
      if (distance < best) { best = distance; index = i; }
    });
    const origin = { ...list[index] };
    // 第一次拖：把当前折点固化成可编辑的折角列表（自动走线的那一折不再自动居中）
    if (!edge.via?.length) {
      config.value = {
        ...config.value,
        edges: config.value.edges.map((item) => (item.id === edge.id ? { ...item, offset: 0, via: list } : item)),
      };
    }
    interaction.value = { kind: 'edge-via', edge: edge.id, index, start: point, origin };
    bindWindow();
    return;
  }
  if (target.classList.contains('diagram-editor__edge-mid-hit') && selectedEdge.value) {
    interaction.value = {
      kind: 'edge-offset', edge: selectedEdge.value.id, start: point,
      base: selectedEdge.value.offset ?? 0, axis: offsetAxisOf(selectedEdge.value),
      via: selectedEdge.value.via?.map((item) => ({ ...item })),
    };
    bindWindow();
    return;
  }

  // 3) 连接点：拉一根线出去
  if (target.classList.contains('diagram-editor__port-hit')) {
    const nodeId = target.getAttribute('data-node') ?? '';
    const side = (target.getAttribute('data-side') ?? 'right') as DiagramSide;
    interaction.value = { kind: 'connect', from: { node: nodeId, side }, cursor: point };
    bindWindow();
    return;
  }

  const node = hitNode(point);
  if (node) {
    if (event.shiftKey) {
      selectedNodes.value = selectedNodes.value.includes(node.id)
        ? selectedNodes.value.filter((id) => id !== node.id)
        : [...selectedNodes.value, node.id];
    } else if (!selectedNodes.value.includes(node.id)) {
      selectedNodes.value = [node.id];
    }
    selectedEdges.value = [];
    const origins = new Map<string, { x: number; y: number }>();
    for (const id of selectedNodes.value) {
      const item = nodeMap.value.get(id);
      if (item) origins.set(id, { x: item.x, y: item.y });
    }
    interaction.value = { kind: 'move', start: point, origins, moved: false };
    bindWindow();
    return;
  }

  const edge = hitEdge(point);
  if (edge) {
    // 再点一下同一条连线就取消选中
    const already = selectedEdges.value.length === 1 && selectedEdges.value[0] === edge.id;
    selectedEdges.value = already ? [] : [edge.id];
    selectedNodes.value = [];
    return;
  }

  if (!event.shiftKey) { selectedNodes.value = []; selectedEdges.value = []; }
  interaction.value = { kind: 'marquee', start: point, cursor: point };
  bindWindow();
}

function onPointerMove(event: PointerEvent) {
  if (props.readonly) return;
  const point = toCanvas(event);
  if (!interaction.value) {
    const node = hitNode(point);
    if (node) {
      hoverNode.value = node.id;
      return;
    }
    // 连接点画在节点外面，指针从节点移到圆点会经过一条空隙；
    // 而且用户希望「靠近节点」就能看见四个圆点，不必压在节点上。
    // 因此统一按「节点向外扩一圈」判定：先看刚刚悬停的那个，再就近找一个。
    const margin = portOffset.value + PORT_SIZE.value + hoverMargin.value;
    const current = hoverNode.value ? nodeMap.value.get(hoverNode.value) : null;
    if (current && pointInNode(point, current, margin)) return;
    const near = nearestNodeWithin(point, margin);
    hoverNode.value = near?.id ?? null;
    return;
  }
  const state = interaction.value;
  if (state.kind === 'move') {
    const dx = point.x - state.start.x;
    const dy = point.y - state.start.y;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) state.moved = true;
    config.value = {
      ...config.value,
      nodes: config.value.nodes.map((node) => {
        const origin = state.origins.get(node.id);
        return origin ? { ...node, x: snapValue(origin.x + dx), y: snapValue(origin.y + dy) } : node;
      }),
    };
    return;
  }
  if (state.kind === 'resize') {
    const node = nodeMap.value.get(state.id);
    if (!node) return;
    const dx = point.x - state.start.x;
    const dy = point.y - state.start.y;
    const origin = state.origin;
    let { x, y, width, height } = origin;
    if (state.handle.includes('e')) width = origin.width + dx;
    if (state.handle.includes('s')) height = origin.height + dy;
    if (state.handle.includes('w')) { width = origin.width - dx; x = origin.x + dx; }
    if (state.handle.includes('n')) { height = origin.height - dy; y = origin.y + dy; }
    width = Math.min(NODE_MAX.width, Math.max(NODE_MIN.width, snapValue(width)));
    height = Math.min(NODE_MAX.height, Math.max(NODE_MIN.height, snapValue(height)));
    if (state.handle.includes('w')) x = origin.x + origin.width - width;
    if (state.handle.includes('n')) y = origin.y + origin.height - height;
    config.value = {
      ...config.value,
      nodes: config.value.nodes.map((item) => (item.id === state.id ? { ...item, x: snapValue(x), y: snapValue(y), width, height } : item)),
    };
    return;
  }
  if (state.kind === 'connect' || state.kind === 'marquee' || state.kind === 'edge-end') {
    state.cursor = point;
    interaction.value = { ...state };
    return;
  }
  if (state.kind === 'edge-via') {
    const dx = point.x - state.start.x;
    const dy = point.y - state.start.y;
    config.value = {
      ...config.value,
      edges: config.value.edges.map((edge) => {
        if (edge.id !== state.edge || !edge.via) return edge;
        return {
          ...edge,
          via: edge.via.map((item, i) => (i === state.index
            ? { x: snapValue(state.origin.x + dx), y: snapValue(state.origin.y + dy) }
            : item)),
        };
      }),
    };
    return;
  }
  if (state.kind === 'edge-offset') {
    const dx = point.x - state.start.x;
    const dy = point.y - state.start.y;
    config.value = {
      ...config.value,
      edges: config.value.edges.map((edge) => {
        if (edge.id !== state.edge) return edge;
        // 手动调过折角：整体平移所有折角；否则挪自动走线的那一折
        if (edge.via?.length) {
          return {
            ...edge,
            via: edge.via.map((item, i) => {
              const origin = state.via?.[i] ?? item;
              return { x: snapValue(origin.x + dx), y: snapValue(origin.y + dy) };
            }),
          };
        }
        const delta = state.axis === 'x' ? dx : dy;
        const offset = Math.max(-EDGE_OFFSET_MAX, Math.min(EDGE_OFFSET_MAX, Math.round(state.base + delta)));
        return { ...edge, offset };
      }),
    };
  }
}

function onPointerUp(event: PointerEvent) {
  const state = interaction.value;
  interaction.value = null;
  unbindWindow();
  if (!state) return;
  const point = toCanvas(event);

  if (state.kind === 'move') {
    if (state.moved) commit(config.value);
    return;
  }
  if (state.kind === 'resize') {
    commit(config.value);
    return;
  }
  if (state.kind === 'connect') {
    // 判定范围包含节点外的一圈：这样把线拖到目标的圆点（在节点外 14px）上松手也能连上
    const target = connectTarget(point);
    if (!target) {
      setNotice('warn', '连线要落在节点上：把线拖到目标节点（或它四边的圆点）上再松手。');
      return;
    }
    const fromId = state.from.node;
    if (config.value.edges.length >= DIAGRAM_LIMITS.edges) {
      setNotice('warn', `连线数量已达上限（${DIAGRAM_LIMITS.edges} 条）。`);
      return;
    }
    const edge: DiagramEdge = {
      id: newDiagramId('e'),
      from: { node: fromId, side: fromId === target.id ? 'right' : state.from.side },
      to: { node: target.id, side: fromId === target.id ? 'top' : 'auto' },
      kind: connector.value ?? 'arrow',
      label: '',
    };
    commit({ ...config.value, edges: [...config.value.edges, edge] });
    selectedEdges.value = [edge.id];
    selectedNodes.value = [];
    return;
  }
  if (state.kind === 'edge-end') {
    const target = connectTarget(point);
    const edge = config.value.edges.find((item) => item.id === state.edge);
    if (!target || !edge) {
      setNotice('warn', '连线端点要落在节点上：拖到目标节点里面再松手。');
      return;
    }
    // 端点接到目标节点离得最近的那条边，并清掉手动偏移（走线重新自动排）
    const side = nearestSide(target, point);
    const ends = state.end === 'from'
      ? { from: { node: target.id, side }, to: edge.to }
      : { from: edge.from, to: { node: target.id, side } };
    commit({
      ...config.value,
      edges: config.value.edges.map((item) => (item.id === state.edge ? { ...item, ...ends, offset: 0 } : item)),
    });
    return;
  }
  if (state.kind === 'edge-offset' || state.kind === 'edge-via') {
    commit(config.value);
    return;
  }
  if (state.kind === 'marquee') {
    const box = {
      x1: Math.min(state.start.x, point.x), x2: Math.max(state.start.x, point.x),
      y1: Math.min(state.start.y, point.y), y2: Math.max(state.start.y, point.y),
    };
    if (box.x2 - box.x1 < 4 && box.y2 - box.y1 < 4) return;
    selectedNodes.value = config.value.nodes
      .filter((node) => node.x < box.x2 && node.x + node.width > box.x1 && node.y < box.y2 && node.y + node.height > box.y1)
      .map((node) => node.id);
  }
}

function onPointerCancel() {
  const state = interaction.value;
  interaction.value = null;
  unbindWindow();
  if (!state) return;
  // 拖拽被打断时保留已经拖到的位置，直接落库
  if ((state.kind === 'move' && state.moved) || state.kind === 'resize') commit(config.value);
}
function bindWindow() {
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
}
function unbindWindow() {
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);
  window.removeEventListener('pointercancel', onPointerCancel);
}
onBeforeUnmount(unbindWindow);

/* ---------- 增删改 ---------- */
/** 当前连线样式；null = 没选样式，新连线用默认箭头 */
const connector = ref<DiagramEdgeKind | null>('arrow');
function pickConnector(kind: DiagramEdgeKind) {
  // 再点一次取消选择（不选样式时新连线走默认箭头）
  if (connector.value === kind) {
    connector.value = null;
    setNotice('info', '已取消样式选择：新连线用默认箭头；选中已有连线后仍可在这里换样式。', true);
    return;
  }
  connector.value = kind;
  setNotice('info', `已选「${EDGE_META[kind].label}」：把鼠标移到节点上，从四边的小圆点拖到目标节点松手即可。`, true);
}
const paletteDrag = ref<{ shape: DiagramShape; x: number; y: number } | null>(null);

function addNode(shape: DiagramShape, at: { x: number; y: number }) {
  if (config.value.nodes.length >= DIAGRAM_LIMITS.nodes) {
    setNotice('warn', `节点数量已达上限（${DIAGRAM_LIMITS.nodes} 个）。`);
    return;
  }
  const meta = SHAPE_META[shape];
  const node: DiagramNode = {
    id: newDiagramId('n'),
    shape,
    x: snapValue(Math.max(0, at.x - meta.width / 2)),
    y: snapValue(Math.max(0, at.y - meta.height / 2)),
    width: meta.width,
    height: meta.height,
    text: '',
  };
  setNotice('info', '');
  commit({ ...config.value, nodes: [...config.value.nodes, node] });
  selectedNodes.value = [node.id];
  selectedEdges.value = [];
  // 独立流程图页保留"新建即编辑"的顺手体验；
  // 嵌在正文里时不自动进编辑态（否则形状会被输入框盖住，看起来像凭空冒出个文本框），
  // 改为只选中，双击再写文字。
  if (props.layout !== 'top') void nextTick(() => startEditing(node));
}

function onPaletteDown(shape: DiagramShape, event: PointerEvent) {
  event.preventDefault();
  paletteDrag.value = { shape, x: event.clientX, y: event.clientY };
  const move = (moveEvent: PointerEvent) => {
    if (paletteDrag.value) paletteDrag.value = { ...paletteDrag.value, x: moveEvent.clientX, y: moveEvent.clientY };
  };
  const up = (upEvent: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    const stage = stageRef.value?.getBoundingClientRect();
    // 落点判定放宽：只要松手时还在整个流程图块内就认（此前只认画布框内部，
    // 稍微拖偏一点就两个分支都不进，用户感觉「拖了没反应」）。
    const host = editorRef.value?.getBoundingClientRect();
    const dragged = Math.hypot(upEvent.clientX - event.clientX, upEvent.clientY - event.clientY) > 6;
    const inHost = host && upEvent.clientX > host.left && upEvent.clientX < host.right && upEvent.clientY > host.top && upEvent.clientY < host.bottom;
    paletteDrag.value = null;
    if (dragged && inHost) {
      // 松手点若在画布框外（例如落在面板上），夹取到画布可视区内的位置
      let clientX = upEvent.clientX;
      let clientY = upEvent.clientY;
      if (stage) {
        const outsideX = clientX < stage.left || clientX > stage.right;
        const outsideY = clientY < stage.top || clientY > stage.bottom;
        if (outsideX || outsideY) {
          // 落偏时放到可视区中心，用户一眼能看到刚添加的形状
          clientX = stage.left + stage.width / 2;
          clientY = stage.top + stage.height / 2;
        }
      }
      addNode(shape, toCanvas({ clientX, clientY }));
      return;
    }
    if (!dragged && stage) {
      const relative = { clientX: stage.left + stage.width / 2, clientY: stage.top + stage.height / 2 };
      addNode(shape, toCanvas(relative));
    }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

function deleteSelection() {
  if (!selectedNodes.value.length && !selectedEdges.value.length) return;
  const nodes = new Set(selectedNodes.value);
  const edges = new Set(selectedEdges.value);
  setNotice('info', '');
  commit({
    ...config.value,
    nodes: config.value.nodes.filter((node) => !nodes.has(node.id)),
    edges: config.value.edges.filter((edge) => !edges.has(edge.id) && !nodes.has(edge.from.node) && !nodes.has(edge.to.node)),
  });
  selectedNodes.value = [];
  selectedEdges.value = [];
}

function duplicateSelection() {
  const picked = config.value.nodes.filter((node) => selectedNodes.value.includes(node.id));
  if (!picked.length) return;
  const idMap = new Map<string, string>();
  const copies = picked.map((node) => {
    const id = newDiagramId('n');
    idMap.set(node.id, id);
    return { ...node, id, x: node.x + 24, y: node.y + 24 };
  });
  commit({ ...config.value, nodes: [...config.value.nodes, ...copies] });
  selectedNodes.value = copies.map((node) => node.id);
}

function copySelection() {
  clipboard.value = config.value.nodes.filter((node) => selectedNodes.value.includes(node.id)).map((node) => ({ ...node }));
}
function cutSelection() {
  copySelection();
  deleteSelection();
}

function pasteClipboard() {
  if (!clipboard.value.length) return;
  const idMap = new Map<string, string>();
  const copies = clipboard.value.map((node) => {
    const id = newDiagramId('n');
    idMap.set(node.id, id);
    return { ...node, id, x: node.x + 32, y: node.y + 32 };
  });
  commit({ ...config.value, nodes: [...config.value.nodes, ...copies] });
  selectedNodes.value = copies.map((node) => node.id);
}

function bringToFront() {
  if (!selectedNodes.value.length) return;
  const picked = config.value.nodes.filter((node) => selectedNodes.value.includes(node.id));
  commit({ ...config.value, nodes: [...config.value.nodes.filter((node) => !selectedNodes.value.includes(node.id)), ...picked] });
}
function sendToBack() {
  if (!selectedNodes.value.length) return;
  const picked = config.value.nodes.filter((node) => selectedNodes.value.includes(node.id));
  commit({ ...config.value, nodes: [...picked, ...config.value.nodes.filter((node) => !selectedNodes.value.includes(node.id))] });
}

function setEdgeKind(kind: DiagramEdgeKind) {
  if (!selectedEdges.value.length) return;
  commit({ ...config.value, edges: config.value.edges.map((edge) => (selectedEdges.value.includes(edge.id) ? { ...edge, kind } : edge)) });
}

/* ---------- 文字编辑 ---------- */
function startEditing(node: DiagramNode) {
  selectedNodes.value = [node.id];
  selectedEdges.value = [];
  if (node.shape === 'umlClass') {
    // 类图分两栏：第一行是类名（标题栏），其余每行一个属性/方法（正文区）
    const [title = '', ...rest] = node.text.split('\n');
    editing.value = { id: node.id, text: node.text, isClass: true, title, body: rest.join('\n') };
    void nextTick(() => editorInput.value?.focus());
    return;
  }
  editing.value = { id: node.id, text: node.text };
  void nextTick(() => editorInput.value?.focus());
}

/** 类图编辑框：标题占标题栏高度，正文铺在下面 */
const editingClassNode = computed(() => {
  const state = editing.value;
  if (!state?.isClass) return null;
  return nodeMap.value.get(state.id) ?? null;
});
const classTitleHeight = 26;

/** 类图正文输入框（标题按回车跳过来） */
const classBodyRef = ref<HTMLTextAreaElement | null>(null);
function focusClassBody() {
  classBodyRef.value?.focus();
}
/** 焦点还在编辑框内就不提交，只有点出去才落库 */
function onEditBlur(event: FocusEvent) {
  const next = event.relatedTarget as Node | null;
  if (next && editBoxRef.value?.contains(next)) return;
  commitEditing();
}

function commitEditing() {
  const state = editing.value;
  editing.value = null;
  if (!state) return;
  const next = state.isClass
    ? [state.title ?? '', (state.body ?? '').replace(/\s+$/, '')].filter((part, index) => index === 0 || part).join('\n')
    : state.text;
  const node = nodeMap.value.get(state.id);
  if (!node || node.text === next) return;
  commit({ ...config.value, nodes: config.value.nodes.map((item) => (item.id === state.id ? { ...item, text: next.slice(0, DIAGRAM_LIMITS.textLength) } : item)) });
}

function startEdgeEditing(edge: DiagramEdge) {
  const geometry = geometries.value.get(edge.id);
  if (!geometry) return;
  editingEdge.value = { id: edge.id, text: edge.label, x: geometry.mid.x, y: geometry.mid.y };
}

function commitEdgeEditing() {
  const state = editingEdge.value;
  editingEdge.value = null;
  if (!state) return;
  const edge = config.value.edges.find((item) => item.id === state.id);
  if (!edge || edge.label === state.text) return;
  commit({ ...config.value, edges: config.value.edges.map((item) => (item.id === state.id ? { ...item, label: state.text.slice(0, DIAGRAM_LIMITS.labelLength) } : item)) });
}

function onDoubleClick(event: MouseEvent) {
  if (props.readonly) return;
  if (!editing.value) {
    const point = toCanvas(event);
    const node = hitNode(point);
    if (node) {
      startEditing(node);
      return;
    }
    const edge = hitEdge(point);
    if (edge) startEdgeEditing(edge);
  }
}

/* ---------- 右键菜单 ---------- */
function onContextMenu(event: MouseEvent) {
  if (props.readonly) return;
  event.preventDefault();
  const point = toCanvas(event);
  const node = hitNode(point);
  const edge = node ? null : hitEdge(point);
  if (node) {
    if (!selectedNodes.value.includes(node.id)) {
      selectedNodes.value = [node.id];
      selectedEdges.value = [];
    }
  } else if (edge) {
    selectedEdges.value = [edge.id];
    selectedNodes.value = [];
  }
  menu.value = { x: event.clientX, y: event.clientY, node: node?.id, edge: edge?.id };
}

/* ---------- 键盘 ---------- */
function onKeyDown(event: KeyboardEvent) {
  if (!engaged.value) return;
  if (editing.value || editingEdge.value) return;
  const target = event.target as HTMLElement | null;
  // 只让开「画布自己的输入」：节点文字、连线标签。页面标题等编辑框在外面，
  // 之前一刀切跳过 INPUT 导致焦点停在标题框时退格/Delete 全都失效。
  if (target?.closest?.('.diagram-editor') && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
  const meta = event.ctrlKey || event.metaKey;
  if (meta && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }
  if (meta && event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); return; }
  if (meta && event.key.toLowerCase() === 'c') { copySelection(); return; }
  if (meta && event.key.toLowerCase() === 'v') {
    // 不 preventDefault：让浏览器的 paste 事件先跑（内容来自系统剪贴板，
    // 跨文档/跨页面复制粘贴都能用）；万一没触发再退回编辑器内部剪贴板。
    scheduleFallbackPaste();
    return;
  }
  if (meta && event.key.toLowerCase() === 'd') { event.preventDefault(); duplicateSelection(); return; }
  if (meta && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    selectedNodes.value = config.value.nodes.map((node) => node.id);
    return;
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    deleteSelection();
    return;
  }
  if (event.key === 'Escape') {
    selectedNodes.value = [];
    selectedEdges.value = [];
    menu.value = null;
    return;
  }
  if (event.key.startsWith('Arrow') && selectedNodes.value.length) {
    event.preventDefault();
    const step = event.shiftKey ? DIAGRAM_GRID * 4 : snap.value ? DIAGRAM_GRID : 1;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    config.value = {
      ...config.value,
      nodes: config.value.nodes.map((node) =>
        selectedNodes.value.includes(node.id) ? { ...node, x: Math.max(0, node.x + dx), y: Math.max(0, node.y + dy) } : node),
    };
    debounceCommit();
  }
}

let commitTimer: ReturnType<typeof setTimeout> | null = null;
function debounceCommit() {
  if (commitTimer) clearTimeout(commitTimer);
  commitTimer = setTimeout(() => commit(config.value), 350);
}
onBeforeUnmount(() => { if (commitTimer) clearTimeout(commitTimer); });

/* ---------- 剪贴板：走系统剪贴板，Ctrl+C/V 与右键菜单共用 ---------- */
const CLIPBOARD_TYPE = 'iwiki-diagram-nodes';
/** 剪贴板里的自定义 MIME（带斜杠才是合法 MIME，浏览器才肯收） */
const CLIPBOARD_MIME = 'application/x-iwiki-diagram-nodes';
/** 全局粘贴事件名：正文编辑器识别到流程图数据时派发，转交给画布处理 */
const DIAGRAM_PASTE_EVENT = 'iwiki:diagram-paste';
/**
 * 模块级：最近交互过的流程图实例 id。
 * 一页可能有多个流程图块，粘贴要落到「刚点过的那块」上。
 */
let lastActiveDiagramId = '';
/** Ctrl+V 的兜底：paste 事件没来（没有可粘贴目标等）时用编辑器内部剪贴板 */
let pasteFallback: ReturnType<typeof setTimeout> | null = null;
function scheduleFallbackPaste() {
  if (pasteFallback) clearTimeout(pasteFallback);
  pasteFallback = setTimeout(() => {
    pasteFallback = null;
    pasteClipboard();
  }, 150);
}

function clipboardPayload(): string | null {
  const picked = config.value.nodes.filter((node) => selectedNodes.value.includes(node.id));
  if (!picked.length) return null;
  return JSON.stringify({ type: CLIPBOARD_TYPE, nodes: picked });
}

const instanceId = `dg-${Math.random().toString(36).slice(2, 8)}`;

function onCopy(event: ClipboardEvent) {
  if (!engaged.value) return;
  if ((event.target as HTMLElement | null)?.closest('input, textarea, [contenteditable="true"]')) return;
  const payload = clipboardPayload();
  if (!payload) return;
  copySelection();
  // 同时写自定义 MIME：正文编辑器据此识别「这是流程图数据」，避免当普通文本插进正文
  event.clipboardData?.setData(CLIPBOARD_MIME, payload);
  event.clipboardData?.setData('text/plain', payload);
  event.preventDefault();
}

function onCut(event: ClipboardEvent) {
  if (!engaged.value) return;
  if ((event.target as HTMLElement | null)?.closest('input, textarea, [contenteditable="true"]')) return;
  const payload = clipboardPayload();
  if (!payload) return;
  event.clipboardData?.setData(CLIPBOARD_MIME, payload);
  event.clipboardData?.setData('text/plain', payload);
  event.preventDefault();
  deleteSelection();
}

function pasteNodes(payload: string | null): boolean {
  if (!payload) return false;
  try {
    const parsed = JSON.parse(payload) as { type?: string; nodes?: unknown };
    if (parsed.type !== CLIPBOARD_TYPE || !Array.isArray(parsed.nodes)) return false;
    const source = parseDiagramConfig({ version: 2, nodes: parsed.nodes, edges: [] }).nodes;
    if (!source.length) return false;
    const idMap = new Map<string, string>();
    const copies = source.map((node) => {
      const id = newDiagramId('n');
      idMap.set(node.id, id);
      return { ...node, id, x: node.x + 32, y: node.y + 32 };
    });
    commit({ ...config.value, nodes: [...config.value.nodes, ...copies] });
    selectedNodes.value = copies.map((node) => node.id);
    selectedEdges.value = [];
    setNotice('info', `已粘贴 ${copies.length} 个节点。`, true);
    return true;
  } catch {
    return false;
  }
}

function onPaste(event: ClipboardEvent) {
  if (pasteFallback) { clearTimeout(pasteFallback); pasteFallback = null; }
  const target = event.target as HTMLElement | null;
  if (target?.closest('input, textarea')) return;
  // 流程图结构化数据：即使焦点在正文里（点过正文后 engaged=false），
  // 只要本实例是「最近交互过的那块」就接管，避免 JSON 被当文本插进正文。
  const structured =
    event.clipboardData?.getData(CLIPBOARD_MIME) ||
    event.clipboardData?.getData('text/plain') ||
    '';
  if (structured && lastActiveDiagramId === instanceId && pasteNodes(structured)) {
    event.preventDefault();
    return;
  }
  if (!engaged.value) return;
  if (target?.closest('[contenteditable="true"]')) return;
  const text = event.clipboardData?.getData('text/plain') ?? null;
  // 外部复制过来的普通文本不拦，交给浏览器；只有本编辑器自己的结构化内容才接管
  if (pasteNodes(text)) event.preventDefault();
}

function onGlobalPointerDown(event: PointerEvent) {
  engaged.value = Boolean(editorRef.value?.contains(event.target as Node));
  if (engaged.value) lastActiveDiagramId = instanceId;
}

/** 正文编辑器识别到流程图数据后转交过来（见 SlBlockEditor.handlePaste） */
function onTransferPaste(event: Event) {
  if (lastActiveDiagramId !== instanceId) return;
  const payload = (event as CustomEvent<string>).detail;
  if (typeof payload === 'string' && payload) pasteNodes(payload);
}

onMounted(() => {
  if (props.readonly) {
    // 首帧布局完成后再 fit（此时 stage 才有真实尺寸）
    void nextTick(() => {
      fit();
      scheduleFit();
    });
    const host = editorRef.value;
    if (host && typeof ResizeObserver !== 'undefined') {
      fitObserver = new ResizeObserver(() => {
        const width = Math.round(host.clientWidth);
        if (width === lastFitWidth) return;
        lastFitWidth = width;
        scheduleFit();
      });
      fitObserver.observe(host);
    }
  }
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener(DIAGRAM_PASTE_EVENT, onTransferPaste);
  window.addEventListener('copy', onCopy);
  window.addEventListener('cut', onCut);
  window.addEventListener('paste', onPaste);
  document.addEventListener('pointerdown', onGlobalPointerDown, true);
});
onBeforeUnmount(() => {
  fitObserver?.disconnect();
  fitObserver = null;
  if (fitTimer) clearTimeout(fitTimer);
  fitTimer = null;
  if (pasteFallback) clearTimeout(pasteFallback);
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener(DIAGRAM_PASTE_EVENT, onTransferPaste);
  window.removeEventListener('copy', onCopy);
  window.removeEventListener('cut', onCut);
  window.removeEventListener('paste', onPaste);
  document.removeEventListener('pointerdown', onGlobalPointerDown, true);
});

/* ---------- 画布交互：滚轮缩放 ---------- */
const stageSvgRef = ref<SVGSVGElement | null>(null);
function onWheel(event: WheelEvent) {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  const box = stageSvgRef.value?.getBoundingClientRect();
  const before = zoom.value;
  setZoom(zoom.value * (event.deltaY < 0 ? 1.1 : 0.9));
  if (!box || before === zoom.value) return;
  // 以光标为锚点缩放：滚动位置按比例换算
  const host = stageRef.value;
  if (!host) return;
  const ratio = zoom.value / before;
  host.scrollLeft = (host.scrollLeft + event.clientX - box.left) * ratio - (event.clientX - box.left);
  host.scrollTop = (host.scrollTop + event.clientY - box.top) * ratio - (event.clientY - box.top);
}

/* ---------- 导出 ---------- */
function download(blob: Blob, extension: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `diagram-${Date.now()}.${extension}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function exportSvg() {
  // stageSvgRef 本身就是那块 <svg>（DiagramCanvas 渲染的是 <g>，内部没有嵌套 svg），
  // 之前写成 querySelector('svg') 永远拿到 null → 导出静默失败（按钮能点但没反应）。
  const source = stageSvgRef.value ?? (editorRef.value?.querySelector('.diagram-editor__svg') as SVGSVGElement | null);
  if (!source) return;
  const clone = source.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(stage.value.width));
  clone.setAttribute('height', String(stage.value.height));
  clone.setAttribute('viewBox', `0 0 ${stage.value.width} ${stage.value.height}`);
  clone.querySelector('.diagram-canvas__grid')?.remove();
  const background = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  background.setAttribute('width', String(stage.value.width));
  background.setAttribute('height', String(stage.value.height));
  background.setAttribute('fill', '#ffffff');
  clone.insertBefore(background, clone.firstChild);
  download(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml;charset=utf-8' }), 'svg');
}

async function exportPng() {
  // stageSvgRef 本身就是那块 <svg>（DiagramCanvas 渲染的是 <g>，内部没有嵌套 svg），
  // 之前写成 querySelector('svg') 永远拿到 null → 导出静默失败（按钮能点但没反应）。
  const source = stageSvgRef.value ?? (editorRef.value?.querySelector('.diagram-editor__svg') as SVGSVGElement | null);
  if (!source) return;
  const scale = 2;
  const clone = source.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('width', String(stage.value.width));
  clone.setAttribute('height', String(stage.value.height));
  clone.setAttribute('viewBox', `0 0 ${stage.value.width} ${stage.value.height}`);
  clone.querySelector('.diagram-canvas__grid')?.remove();
  const serialized = new XMLSerializer().serializeToString(clone);
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('图形渲染失败'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
  });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(stage.value.width * scale));
  canvas.height = Math.max(1, Math.round(stage.value.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  canvas.toBlob((blob) => { if (blob) download(blob, 'png'); }, 'image/png');
}

/** 拖拽中的视觉反馈：待落连线 / 框选矩形（在模板里做联合类型窄化不可靠，这里先算好） */
const connectPreview = computed(() => {
  const state = interaction.value;
  if (state?.kind !== 'connect') return null;
  const node = nodeMap.value.get(state.from.node);
  if (!node) return null;
  // 从圆点（边框外 14px）起笔，和按住的那个点对齐；松手后正式连线仍接在节点边框上
  const start = anchor(node, state.from.side);
  const dir = SIDE_DIR[state.from.side];
  return {
    x1: start.x + dir.x * portOffset.value,
    y1: start.y + dir.y * portOffset.value,
    x2: state.cursor.x,
    y2: state.cursor.y,
  };
});
/**
 * 落点判定半径：节点外面这一圈也算「落在节点上」。
 * 四个连接点就在节点外 14px，只在节点内部判定的话，瞄准端点松手会被判成没落上、连接被取消。
 */
const connectSnapMargin = computed(() => portOffset.value + PORT_SIZE.value + 12 / zoom.value);

/** 光标下的目标节点：先看节点内部，再看外面一圈 */
function connectTarget(point: { x: number; y: number }): DiagramNode | null {
  return hitNode(point) ?? nearestNodeWithin(point, connectSnapMargin.value);
}

/** 拉线过程中光标下的目标节点：高亮它的边框并显示四个连接点，让人知道会连到哪 */
const connectTargetNode = computed(() => {
  const state = interaction.value;
  if (state?.kind !== 'connect') return null;
  return connectTarget(state.cursor);
});

/** 会接在目标节点的哪一条边（拖动中实时高亮那一个端点，松手就接这里） */
const connectTargetSide = computed<DiagramSide | null>(() => {
  const state = interaction.value;
  const node = connectTargetNode.value;
  if (state?.kind !== 'connect' || !node) return null;
  return nearestSide(node, state.cursor);
});
const connectTargetPorts = computed(() => {
  const node = connectTargetNode.value;
  if (!node) return [];
  return portsOf(node);
});

const marqueeBox = computed(() => {
  const state = interaction.value;
  if (state?.kind !== 'marquee') return null;
  return {
    x: Math.min(state.start.x, state.cursor.x),
    y: Math.min(state.start.y, state.cursor.y),
    width: Math.abs(state.cursor.x - state.start.x),
    height: Math.abs(state.cursor.y - state.start.y),
  };
});

/* ---------- 右键菜单动作 ---------- */
function currentEdgeKind(): DiagramEdgeKind {
  return config.value.edges.find((edge) => edge.id === menu.value?.edge)?.kind ?? 'arrow';
}
function menuEditNode() {
  const id = menu.value?.node;
  menu.value = null;
  const node = id ? nodeMap.value.get(id) : null;
  if (node) startEditing(node);
}
function selectAllNodes() {
  selectedNodes.value = config.value.nodes.map((node) => node.id);
}
/** 反转箭头方向：两端互换，箭头就指向另一边 */
function reverseSelectedEdge() {
  const id = selectedEdges.value[0];
  if (!id) return;
  commit({
    ...config.value,
    edges: config.value.edges.map((edge) => (edge.id === id ? { ...edge, from: edge.to, to: edge.from } : edge)),
  });
}
/** 恢复自动走线：两端交回自动选边，并清掉手动偏移 */
function resetEdgeRoute() {
  const id = selectedEdges.value[0];
  if (!id) return;
  commit({
    ...config.value,
    edges: config.value.edges.map((edge) => (edge.id === id
      ? { ...edge, from: { ...edge.from, side: 'auto' as const }, to: { ...edge.to, side: 'auto' as const }, offset: 0, via: undefined }
      : edge)),
  });
}
function menuRun(action: () => void) {
  menu.value = null;
  action();
}

/* ---------- 空状态 / 提示 ---------- */
const isEmpty = computed(() => !config.value.nodes.length && !isLegacy.value);
const HINT_KEY = 'iwiki-diagram-connect-hint';
const hintDismissed = ref(readHintFlag());
/** 连出第一条线之前一直给操作提示，之后自动收起 */
const showHint = computed(() => !hintDismissed.value && config.value.nodes.length > 0 && !config.value.edges.length && !isLegacy.value);
function readHintFlag(): boolean {
  try {
    return window.localStorage.getItem(HINT_KEY) === 'off';
  } catch {
    return true;
  }
}
function dismissHint() {
  hintDismissed.value = true;
  try {
    window.localStorage.setItem(HINT_KEY, 'off');
  } catch {
    /* 隐私模式下写不了，忽略 */
  }
}
const selectedCount = computed(() => selectedNodes.value.length + selectedEdges.value.length);

onMounted(() => { if (config.value.nodes.length) void nextTick(fit); });
</script>

<template>
  <div
    ref="editorRef"
    class="diagram-editor"
    :class="[`diagram-editor--${props.layout}`, { 'is-readonly': props.readonly }]"
  >
    <!-- 形状面板 -->
    <aside class="diagram-editor__palette" aria-label="形状面板">
      <p class="diagram-editor__palette-hint">拖到画布，或点一下直接添加</p>
      <section v-for="group in SHAPE_GROUPS" :key="group.title">
        <h4>{{ group.title }}</h4>
        <div class="diagram-editor__shapes">
          <button
            v-for="shape in group.shapes"
            :key="shape"
            type="button"
            :title="SHAPE_META[shape].label"
            @pointerdown="onPaletteDown(shape, $event)"
          >
            <ShapePreview :shape="shape" />
            <span>{{ SHAPE_META[shape].label }}</span>
          </button>
        </div>
      </section>
      <section>
        <h4>连线样式</h4>
        <p class="diagram-editor__palette-note">先选样式，再从节点四边的小圆点拖到另一个节点</p>
        <div class="diagram-editor__connectors">
          <button
            v-for="(meta, kind) in EDGE_META"
            :key="kind"
            type="button"
            :class="{ 'is-active': connector === kind }"
            :title="`${meta.label}：从节点四边的小圆点拖到目标节点`"
            @click="pickConnector(kind as DiagramEdgeKind)"
          >
            <EdgePreview :kind="kind as DiagramEdgeKind" />
            <span>{{ meta.label }}</span>
          </button>
        </div>
        <p class="diagram-editor__palette-note">
          {{ connector ? '再点一下可取消选择 · 选中已有连线也能在这里换样式' : '未选样式：新连线用默认箭头' }}
        </p>
      </section>
    </aside>

    <!-- 画布 -->
    <div class="diagram-editor__main">
      <div class="diagram-editor__bar" aria-label="画布工具">
        <button type="button" title="撤销 (Ctrl+Z)" :disabled="!history.length" @click="undo">撤销</button>
        <button type="button" title="重做 (Ctrl+Shift+Z)" :disabled="!future.length" @click="redo">重做</button>
        <span class="diagram-editor__sep" aria-hidden="true" />
        <button type="button" :disabled="!selectedCount" @click="duplicateSelection">复制一份</button>
        <button type="button" :disabled="!selectedCount" @click="deleteSelection">删除</button>
        <span class="diagram-editor__sep" aria-hidden="true" />
        <label class="diagram-editor__check">
          <input v-model="snap" type="checkbox" />
          网格吸附
        </label>
        <label class="diagram-editor__check">
          <input :checked="showGrid" type="checkbox" @change="toggleGrid" />
          显示网格
        </label>
        <span class="diagram-editor__sep" aria-hidden="true" />
        <button type="button" title="缩小" @click="setZoom(zoom / 1.15)">－</button>
        <span class="diagram-editor__zoom">{{ Math.round(zoom * 100) }}%</span>
        <button type="button" title="放大" @click="setZoom(zoom * 1.15)">＋</button>
        <button type="button" @click="fit">适应</button>
        <span class="diagram-editor__sep" aria-hidden="true" />
        <template v-if="props.showExport">
          <button type="button" :disabled="!config.nodes.length" @click="exportSvg">导出 SVG</button>
          <button type="button" :disabled="!config.nodes.length" @click="exportPng">导出 PNG</button>
        </template>
      </div>

      <p v-if="notice" class="diagram-editor__notice" :class="`is-${notice.kind}`" role="status">{{ notice.text }}</p>

      <!-- 查看页（只读）：右下角浮动导出，正文里编辑时不需要 -->
      <div v-if="props.readonly && config.nodes.length" class="diagram-editor__float-export">
        <button type="button" @click="exportSvg">导出 SVG</button>
        <button type="button" @click="exportPng">导出 PNG</button>
      </div>

      <div
        ref="stageRef"
        class="diagram-editor__stage"
        tabindex="0"
        aria-label="流程图画布"
        @wheel="onWheel"
      >
        <svg
          ref="stageSvgRef"
          class="diagram-editor__svg"
          :width="stage.width * zoom"
          :height="stage.height * zoom"
          :viewBox="`0 0 ${stage.width} ${stage.height}`"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @dblclick="onDoubleClick"
          v-long-press
      @contextmenu="onContextMenu"
        >
          <DiagramCanvas
            :config="config"
            :selected-nodes="selectedNodes"
            :selected-edges="selectedEdges"
            :grid="showGrid"
          />

          <!-- 交互层：手柄、连接点、框选、待落连线 -->
          <g class="diagram-editor__overlay">
            <template v-if="selectedNode">
              <rect
                class="diagram-editor__selection"
                :x="selectedNode.x" :y="selectedNode.y"
                :width="selectedNode.width" :height="selectedNode.height"
                :stroke-width="1.4 / zoom"
                fill="none"
              />
              <rect
                v-for="handle in HANDLES"
                :key="handle.key"
                class="diagram-editor__handle"
                :data-handle="handle.key"
                :x="selectedNode.x + selectedNode.width * handle.x - handleSize / 2"
                :y="selectedNode.y + selectedNode.height * handle.y - handleSize / 2"
                :width="handleSize" :height="handleSize"
                :stroke-width="1 / zoom"
              />
            </template>

            <template v-if="portNode && (!interaction || interaction.kind === 'connect')">
              <!-- 每个连接点两层：外层是更大的透明命中区（好按住），内层是小圆点 -->
              <g v-for="port in portsOf(portNode)" :key="port.side">
                <circle
                  class="diagram-editor__port-hit"
                  :data-node="portNode.id"
                  :data-side="port.side"
                  :cx="port.x" :cy="port.y" :r="PORT_SIZE * 1.1"
                >
                  <title>从这里拖到另一个节点即可连线</title>
                </circle>
                <circle
                  class="diagram-editor__port"
                  :class="{ 'diagram-editor__port--active': connectSourceSide === port.side }"
                  :cx="port.x" :cy="port.y" :r="PORT_SIZE / 2"
                  :stroke-width="1.2 / zoom"
                />
              </g>
            </template>

            <!-- 选中连线：两端可拖动换接到别的节点，中间圆点可拖动挪走线位置 -->
            <template v-if="selectedEdge && selectedEdgeEnds && selectedEdgeGeometry">
              <g v-for="end in [{ key: 'from', point: selectedEdgeEnds.start, hint: '拖到别的节点上，改这条线的起点' }, { key: 'to', point: selectedEdgeEnds.end, hint: '拖到别的节点上，改这条线的终点' }]" :key="end.key">
                <circle
                  class="diagram-editor__edge-handle-hit"
                  :data-end="end.key"
                  :cx="end.point.x" :cy="end.point.y" :r="edgeHitRadius"
                >
                  <title>{{ end.hint }}</title>
                </circle>
                <circle
                  class="diagram-editor__edge-handle"
                  :cx="end.point.x" :cy="end.point.y" :r="edgeDotRadius" :stroke-width="1.6 / zoom"
                />
              </g>
              <g v-if="selectedEdgeMid">
                <circle
                  class="diagram-editor__edge-mid-hit"
                  :cx="selectedEdgeMid.x" :cy="selectedEdgeMid.y" :r="edgeHitRadius"
                >
                  <title>拖动这条线，整体挪位置</title>
                </circle>
                <circle
                  class="diagram-editor__edge-mid"
                  :cx="selectedEdgeMid.x" :cy="selectedEdgeMid.y" :r="edgeDotRadius * 0.85" :stroke-width="1.6 / zoom"
                />
              </g>
            </template>

            <template v-if="selectedEdge && selectedEdgeCorners.length">
              <g v-for="corner in selectedEdgeCorners" :key="`c${corner.index}`">
                <circle
                  class="diagram-editor__edge-corner-hit"
                  :data-index="corner.index"
                  :cx="corner.point.x" :cy="corner.point.y" :r="edgeHitRadius"
                >
                  <title>拖动这个折角，调整线的走向</title>
                </circle>
                <circle
                  class="diagram-editor__edge-corner"
                  :cx="corner.point.x" :cy="corner.point.y"
                  :r="edgeDotRadius" :stroke-width="1.6 / zoom"
                />
              </g>
            </template>

            <!-- 拉线时：高亮光标下的目标节点，并把它的四个连接点显示出来 -->
            <template v-if="connectTargetNode">
              <rect
                class="diagram-editor__connect-target"
                :x="connectTargetNode.x - 3" :y="connectTargetNode.y - 3"
                :width="connectTargetNode.width + 6" :height="connectTargetNode.height + 6"
                :rx="6" fill="none"
                :stroke-width="2 / zoom"
              />
              <circle
                v-for="port in connectTargetPorts"
                :key="`tp-${port.side}`"
                class="diagram-editor__connect-port"
                :class="{ 'diagram-editor__port--active': connectTargetSide === port.side }"
                :cx="port.x" :cy="port.y" :r="PORT_SIZE * 0.55"
                :stroke-width="1.2 / zoom"
              />
            </template>

            <path
              v-if="edgeEndPreview"
              class="diagram-editor__pending"
              :d="`M ${edgeEndPreview.x1} ${edgeEndPreview.y1} L ${edgeEndPreview.x2} ${edgeEndPreview.y2}`"
              :stroke-width="1.6 / zoom"
              stroke-dasharray="6 4"
            />

            <path
              v-if="connectPreview"
              class="diagram-editor__pending"
              :d="`M ${connectPreview.x1} ${connectPreview.y1} L ${connectPreview.x2} ${connectPreview.y2}`"
              :stroke-width="1.6 / zoom"
              stroke-dasharray="6 4"
            />

            <rect
              v-if="marqueeBox"
              class="diagram-editor__marquee"
              :x="marqueeBox.x" :y="marqueeBox.y"
              :width="marqueeBox.width" :height="marqueeBox.height"
              :stroke-width="1 / zoom"
            />
          </g>
        </svg>

        <!-- 类图：标题栏 + 正文区分开编辑，正文每行一个属性/方法 -->
        <div
          v-if="editing?.isClass && editingClassNode"
          ref="editBoxRef"
          class="diagram-editor__class-input"
          :style="{
            left: `${editingClassNode.x * zoom}px`,
            top: `${editingClassNode.y * zoom}px`,
            width: `${editingClassNode.width * zoom}px`,
            height: `${editingClassNode.height * zoom}px`,
            fontSize: `${13 * zoom}px`,
          }"
        >
          <input
            ref="editorInput"
            v-model="editing.title"
            class="diagram-editor__class-title"
            :style="{ height: `${classTitleHeight * zoom}px` }"
            placeholder="类名"
            @keydown.enter.prevent="focusClassBody"
            @keydown.esc="editing = null"
            @blur="onEditBlur"
          />
          <textarea
            ref="classBodyRef"
            v-model="editing.body"
            class="diagram-editor__class-body"
            placeholder="每行一个属性或方法，例如：&#10;+ name: string&#10;+ save(): void"
            @keydown.esc="editing = null"
            @blur="onEditBlur"
          />
        </div>

        <!-- 其余形状：整段文字编辑 -->
        <textarea
          v-else-if="editing"
          ref="editorInput"
          v-model="editing.text"
          class="diagram-editor__text-input"
          :class="{ 'diagram-editor__text-input--left': ['note', 'text'].includes(nodeMap.get(editing.id)?.shape ?? '') }"
          :style="{
            left: `${(nodeMap.get(editing.id)?.x ?? 0) * zoom}px`,
            top: `${(nodeMap.get(editing.id)?.y ?? 0) * zoom}px`,
            width: `${(nodeMap.get(editing.id)?.width ?? 80) * zoom}px`,
            height: `${Math.max((nodeMap.get(editing.id)?.height ?? 40), 44) * zoom}px`,
            fontSize: `${13 * zoom}px`,
          }"
          @blur="onEditBlur"
          @keydown.enter.exact.prevent="commitEditing"
          @keydown.esc="editing = null"
        />

        <!-- 连线标签编辑 -->
        <input
          v-if="editingEdge"
          v-model="editingEdge.text"
          class="diagram-editor__label-input"
          :style="{ left: `${editingEdge.x * zoom}px`, top: `${editingEdge.y * zoom}px` }"
          placeholder="连线文字"
          @blur="commitEdgeEditing"
          @keydown.enter.prevent="commitEdgeEditing"
          @keydown.esc="editingEdge = null"
        />

        <div v-if="showHint && !props.readonly" class="diagram-editor__hint">
          <span>
            <strong>怎么连线：</strong>把鼠标移到节点上 → 四边出现小圆点 → 按住圆点拖到另一个节点松手。选中一条线后：两端圆点可换接节点、中间圆点可拖走线位置、右键可反转箭头方向。类图的正文区在双击后单独编辑，每行一个属性或方法。
          </span>
          <button type="button" @click="dismissHint">知道了</button>
        </div>

        <div v-if="isEmpty" class="diagram-editor__empty">
          <h3>画一张流程图</h3>
          <p>从{{ props.layout === 'top' ? '上方' : '左侧' }}面板把形状拖进来（或点一下直接添加），拖动节点四边的圆点连到另一个节点即成箭头；连线可拖动、可反转方向。</p>
        </div>

        <!-- 旧版 Mermaid 文档：保留源码，可一键转成画布 -->
        <div v-else-if="isLegacy" class="diagram-editor__legacy">
          <h3>这是旧版 Mermaid 源码文档</h3>
          <p>源码会继续保存在文档里；点下面的按钮把它转成可拖拽的画布。</p>
          <pre>{{ legacyCode }}</pre>
          <div class="diagram-editor__legacy-actions">
            <button type="button" class="diagram-editor__primary" @click="convertLegacy">转换为画布</button>
            <button type="button" @click="commit(emptyDiagram({ legacyCode: legacyCode }))">清空并新建画布</button>
          </div>
        </div>

        <!-- 右键菜单（挂到 body 上，避免祖先 transform 让 fixed 定位跑偏） -->
        <Teleport to="body">
        <div
          v-if="menu"
          class="diagram-editor__menu"
          :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
          @pointerdown.stop
        >
          <template v-if="menu.node">
            <button type="button" @click="menuEditNode">编辑文字</button>
            <button type="button" @click="menuRun(copySelection)">复制 (Ctrl+C)</button>
            <button type="button" @click="menuRun(cutSelection)">剪切 (Ctrl+X)</button>
            <button type="button" @click="menuRun(duplicateSelection)">复制一份</button>
            <button type="button" @click="menuRun(bringToFront)">置于顶层</button>
            <button type="button" @click="menuRun(sendToBack)">置于底层</button>
            <button type="button" class="is-danger" @click="menuRun(deleteSelection)">删除</button>
          </template>
          <template v-else-if="menu.edge">
            <button type="button" @click="menuRun(reverseSelectedEdge)">反转箭头方向</button>
            <button type="button" @click="menuRun(resetEdgeRoute)">恢复自动走线</button>
            <span class="diagram-editor__menu-sep" aria-hidden="true"></span>
            <button
              v-for="(meta, kind) in EDGE_META"
              :key="kind"
              type="button"
              :class="{ 'is-active': currentEdgeKind() === kind }"
              @click="menuRun(() => setEdgeKind(kind as DiagramEdgeKind))"
            >{{ meta.label }}</button>
            <button type="button" class="is-danger" @click="menuRun(deleteSelection)">删除连线</button>
          </template>
          <template v-else>
            <button type="button" :disabled="!clipboard.length" @click="menuRun(pasteClipboard)">粘贴</button>
            <button type="button" @click="menuRun(selectAllNodes)">全选</button>
          </template>
        </div>
        </Teleport>
      </div>

      <p class="diagram-editor__status">
        {{ config.nodes.length }} 个节点 · {{ config.edges.length }} 条连线
        <span v-if="selectedEdge">（连线已选中：两端圆点换接节点、中间圆点拖位置、右键反转箭头）</span>
        <span v-else-if="selectedCount">（已选中 {{ selectedCount }} 项）</span>
        <span v-if="!props.readonly" class="diagram-editor__status-hint">Delete 删除 · Ctrl+C/V 复制粘贴 · Ctrl+Z 撤销 · Ctrl+滚轮缩放</span>
      </p>
    </div>

    <!-- 拖动形状时的跟随预览 -->
    <Teleport to="body">
      <div
        v-if="paletteDrag"
        class="diagram-editor__ghost"
        :style="{ left: `${paletteDrag.x}px`, top: `${paletteDrag.y}px` }"
      >
        <ShapePreview :shape="paletteDrag.shape" />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.diagram-editor { display: flex; height: 100%; min-height: 0; background: #fff; color: var(--iwiki-fg, #111827); }

/* ---------- 嵌入模式：横向紧凑布局（形状面板横排到顶部） ---------- */
.diagram-editor--top { flex-direction: column; }
.diagram-editor--top .diagram-editor__palette {
  flex: 0 0 auto; width: auto; overflow: visible;
  display: flex; flex-wrap: wrap; gap: .5rem; align-items: center;
  padding: .45rem .55rem;
  border-right: 0; border-bottom: 1px solid var(--iwiki-border-subtle, #e5e7eb);
}
.diagram-editor--top .diagram-editor__palette section {
  display: flex; flex-wrap: wrap; align-items: center; gap: .3rem;
}
.diagram-editor--top .diagram-editor__palette h4 { margin: 0 .15rem 0 0; }
.diagram-editor--top .diagram-editor__shapes { display: flex; flex-wrap: wrap; gap: .25rem; }
.diagram-editor--top .diagram-editor__connectors { display: flex; flex-wrap: wrap; gap: .25rem; }
/* 嵌入里省掉说明文字，只留形状与连线样式 */
.diagram-editor--top .diagram-editor__palette-hint,
.diagram-editor--top .diagram-editor__palette-note { display: none; }
.diagram-editor--top .diagram-editor__main { flex: 1; min-height: 0; }
.diagram-editor--top .diagram-editor__bar { flex-wrap: wrap; }

/* 只读模式的右下角浮动导出 */
.diagram-editor { position: relative; }
.diagram-editor__float-export {
  position: absolute;
  right: .5rem;
  bottom: .5rem;
  z-index: 8;
  pointer-events: auto;
  display: flex;
  gap: .3rem;
  padding: .2rem;
  border-radius: 8px;
  background: color-mix(in srgb, var(--iwiki-card, #fff) 88%, transparent);
  backdrop-filter: blur(2px);
  box-shadow: 0 2px 10px rgb(15 23 42 / 12%);
  opacity: .55;
  transition: opacity .15s ease;
}
.diagram-editor__float-export:hover { opacity: 1; }
.diagram-editor__float-export button {
  padding: .2rem .5rem;
  border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  border-radius: 6px;
  background: var(--iwiki-card, #fff);
  font: inherit;
  font-size: .72rem;
  color: var(--iwiki-fg-secondary, #475569);
  cursor: pointer;
}
.diagram-editor__float-export button:hover { border-color: var(--iwiki-primary-border, #c7d9ff); color: var(--iwiki-primary, #2563eb); }

/* ---------- 只读：查看页只展示画布 ---------- */
.diagram-editor.is-readonly .diagram-editor__palette,
.diagram-editor.is-readonly .diagram-editor__bar { display: none; }
/* 注意：不能给整个 main 加 pointer-events:none —— 那会把浮动导出按钮和
   画布下方的横向滚动条一起禁掉（表现为"导出点不动、滚动条拖不动"）。
   只屏蔽画布上的编辑手势层，滚动与缩放（浏览行为）保留。 */
.diagram-editor.is-readonly .diagram-editor__svg,
.diagram-editor.is-readonly .diagram-editor__overlay { pointer-events: none; }
.diagram-editor.is-readonly .diagram-editor__stage { cursor: default; }
.diagram-editor.is-readonly .diagram-editor__float-export { pointer-events: auto; }

/* ---------- 形状面板 ---------- */
.diagram-editor__palette {
  flex: 0 0 12.5rem; width: 12.5rem; overflow: auto;
  padding: .75rem .6rem 1.5rem; border-right: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  background: var(--iwiki-muted, #f8fafc);
}
.diagram-editor__palette h4 { margin: .7rem 0 .35rem; font-size: .72rem; font-weight: 600; color: var(--iwiki-muted-fg, #64748b); }
.diagram-editor__palette-hint { margin: 0; font-size: .7rem; color: var(--iwiki-muted-fg, #94a3b8); }
.diagram-editor__shapes { display: grid; grid-template-columns: 1fr 1fr; gap: .3rem; }
.diagram-editor__shapes button {
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  padding: .35rem .2rem; border: 1px solid var(--iwiki-border-subtle, #e2e8f0); border-radius: 6px;
  background: #fff; color: inherit; font: inherit; font-size: .66rem; cursor: grab; touch-action: none;
}
.diagram-editor__shapes button:hover { border-color: var(--iwiki-primary, #2563eb); color: var(--iwiki-primary, #2563eb); }
.diagram-editor__connectors { display: grid; grid-template-columns: 1fr 1fr; gap: .3rem; }
.diagram-editor__connectors button {
  display: flex; flex-direction: column; align-items: center; gap: 2px;
  color: #475569;
}
.diagram-editor__connectors button span { font-size: .68rem; }
.diagram-editor__connectors button:hover { color: var(--iwiki-primary, #2563eb); }
.diagram-editor__connectors button.is-active { color: var(--iwiki-primary, #2563eb); }
.diagram-editor__connectors button,
.diagram-editor button {
  padding: .3rem .45rem; border: 1px solid var(--iwiki-border-subtle, #e2e8f0); border-radius: 5px;
  background: #fff; color: inherit; font: inherit; font-size: .72rem; cursor: pointer;
}
.diagram-editor__connectors button:hover,
.diagram-editor button:hover:not(:disabled) { border-color: var(--iwiki-primary, #2563eb); color: var(--iwiki-primary, #2563eb); }
.diagram-editor__connectors button.is-active { border-color: var(--iwiki-primary, #2563eb); background: var(--iwiki-primary-soft, #e6ecff); color: var(--iwiki-primary, #2563eb); font-weight: 600; }
.diagram-editor button:disabled { opacity: .45; cursor: not-allowed; }
.diagram-editor__palette-note { margin: .35rem 0 0; font-size: .66rem; color: var(--iwiki-muted-fg, #94a3b8); }

/* ---------- 工具栏 ---------- */
.diagram-editor__main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.diagram-editor__bar {
  display: flex; align-items: center; flex-wrap: wrap; gap: .3rem; flex-shrink: 0;
  padding: .4rem .6rem; border-bottom: 1px solid var(--iwiki-border-subtle, #e5e7eb);
}
.diagram-editor__sep { width: 1px; height: 1rem; background: var(--iwiki-border-subtle, #e5e7eb); }
.diagram-editor__check { display: inline-flex; align-items: center; gap: .25rem; font-size: .72rem; }
.diagram-editor__zoom { min-width: 2.6rem; text-align: center; font-size: .72rem; font-variant-numeric: tabular-nums; }
.diagram-editor__notice { margin: 0; padding: .4rem .75rem; border-bottom: 1px solid transparent; font-size: .76rem; }
.diagram-editor__notice.is-info { background: #eff6ff; border-bottom-color: #bfdbfe; color: #1e40af; }
.diagram-editor__notice.is-warn { background: #fffbeb; border-bottom-color: #fde68a; color: #92400e; }

/* ---------- 画布 ---------- */
.diagram-editor__stage { position: relative; flex: 1; min-height: 0; overflow: auto; background: #fff; }
.diagram-editor__stage:focus-visible { outline: 2px solid var(--iwiki-primary, #2563eb); outline-offset: -2px; }
.diagram-editor__svg { display: block; touch-action: none; user-select: none; }
/* 装饰层（选框/待落连线/框选）不接指针，避免挡住节点与连接点 */
.diagram-editor__selection,
.diagram-editor__pending,
.diagram-editor__marquee { pointer-events: none; }
.diagram-editor__selection { stroke: var(--iwiki-primary, #2563eb); stroke-dasharray: 5 4; }
.diagram-editor__handle { fill: #fff; stroke: var(--iwiki-primary, #2563eb); cursor: pointer; }
.diagram-editor__edge-handle, .diagram-editor__edge-mid, .diagram-editor__edge-corner { pointer-events: none; }
.diagram-editor__edge-handle { fill: #fff; stroke: var(--iwiki-primary, #2563eb); }
.diagram-editor__edge-corner { fill: #fff; stroke: #0ea5e9; }
.diagram-editor__edge-handle-hit, .diagram-editor__edge-mid-hit, .diagram-editor__edge-corner-hit { fill: transparent; cursor: grab; }
.diagram-editor__edge-handle-hit { cursor: move; }
.diagram-editor__edge-corner-hit:hover + .diagram-editor__edge-corner { fill: #e0f2fe; r: 9px; }
.diagram-editor__edge-mid-hit:hover + .diagram-editor__edge-mid { fill: #bfdbfe; }
.diagram-editor__connect-target { stroke: var(--iwiki-primary, #2563eb); stroke-dasharray: 6 4; }
.diagram-editor__connect-port { fill: #fff; stroke: var(--iwiki-primary, #2563eb); }
.diagram-editor__edge-mid { fill: var(--iwiki-primary-soft, #dbeafe); stroke: var(--iwiki-primary, #2563eb); cursor: grab; }
.diagram-editor__port-hit { fill: transparent; cursor: crosshair; }
.diagram-editor__port { fill: #fff; stroke: var(--iwiki-primary, #2563eb); pointer-events: none; }
.diagram-editor__port-hit:hover + .diagram-editor__port { fill: var(--iwiki-primary-soft, #e6ecff); r: 6px; }
.diagram-editor__port--active { fill: var(--iwiki-primary, #2563eb) !important; r: 6px; }
.diagram-editor__pending { fill: none; stroke: var(--iwiki-primary, #2563eb); }
.diagram-editor__marquee { fill: rgb(37 99 235 / 8%); stroke: var(--iwiki-primary, #2563eb); }

.diagram-editor__text-input,
.diagram-editor__label-input {
  position: absolute; z-index: 5; box-sizing: border-box;
  border: 1px solid var(--iwiki-primary, #2563eb); border-radius: 4px;
  background: #fff; color: inherit; font-family: inherit; text-align: center;
  padding: .2rem .3rem; resize: none; outline: none;
}
.diagram-editor__label-input { width: 9rem; font-size: .75rem; text-align: left; }
.diagram-editor__text-input--left { text-align: left; }

/* 类图编辑框：上面标题栏、下面正文区，和画出来的样子对得上 */
.diagram-editor__class-input {
  position: absolute; z-index: 5; box-sizing: border-box;
  display: flex; flex-direction: column;
  border: 1px solid var(--iwiki-primary, #2563eb); border-radius: 4px;
  background: #fff; overflow: hidden;
}
.diagram-editor__class-title {
  flex: 0 0 auto; box-sizing: border-box; width: 100%;
  border: 0; border-bottom: 1px solid var(--iwiki-primary, #2563eb);
  background: #f8fafc; color: inherit; font: inherit; font-weight: 700; text-align: center;
  padding: 0 .35rem; outline: none;
}
.diagram-editor__class-body {
  flex: 1 1 auto; box-sizing: border-box; width: 100%; min-height: 0;
  border: 0; background: transparent; color: inherit; font: inherit;
  padding: .3rem .4rem; resize: none; outline: none; line-height: 1.25;
}
.diagram-editor__class-title::placeholder,
.diagram-editor__class-body::placeholder { color: #b6bec9; }

.diagram-editor__hint {
  position: absolute; left: .6rem; right: .6rem; top: .6rem; z-index: 4;
  display: flex; align-items: center; gap: .6rem;
  padding: .45rem .7rem; border: 1px solid #bfdbfe; border-radius: 8px;
  background: #eff6ff; color: #1e40af; font-size: .76rem; line-height: 1.45;
}
.diagram-editor__hint span { flex: 1; }
.diagram-editor__hint button {
  flex: 0 0 auto; padding: .25rem .55rem; border: 1px solid #93c5fd; border-radius: 5px;
  background: #fff; color: #1e40af; font: inherit; font-size: .72rem; cursor: pointer;
}
.diagram-editor__hint button:hover { border-color: #1e40af; }

.diagram-editor__empty,
.diagram-editor__legacy {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
  width: min(34rem, 88%); padding: 1.1rem 1.3rem; border-radius: 10px;
  border: 1px dashed var(--iwiki-border-subtle, #cbd5e1); background: rgb(255 255 255 / 94%);
  text-align: center;
}
.diagram-editor__empty h3,
.diagram-editor__legacy h3 { margin: 0 0 .35rem; font-size: .95rem; }
.diagram-editor__empty p,
.diagram-editor__legacy p { margin: 0; color: var(--iwiki-muted-fg, #64748b); font-size: .78rem; }
.diagram-editor__legacy { text-align: left; }
.diagram-editor__legacy pre {
  max-height: 12rem; overflow: auto; margin: .6rem 0; padding: .5rem .6rem;
  border-radius: 6px; background: #f8fafc; border: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .72rem; white-space: pre-wrap;
}
.diagram-editor__legacy-actions { display: flex; gap: .4rem; justify-content: flex-end; }
.diagram-editor__primary { border-color: var(--iwiki-primary, #2563eb) !important; background: var(--iwiki-primary, #2563eb) !important; color: #fff !important; }

.diagram-editor__menu {
  position: fixed; z-index: 40; display: flex; flex-direction: column; min-width: 9rem; padding: .25rem;
  border: 1px solid var(--iwiki-border-subtle, #e2e8f0); border-radius: 8px; background: #fff;
  box-shadow: 0 10px 26px rgb(15 23 42 / 16%);
}
.diagram-editor__menu button { border: 0; background: transparent; text-align: left; font-size: .78rem; padding: .38rem .5rem; }
.diagram-editor__menu button:hover { background: var(--iwiki-primary-soft, #eef2ff); }
.diagram-editor__menu button.is-active { color: var(--iwiki-primary, #2563eb); font-weight: 600; }
.diagram-editor__menu button.is-danger { color: #b42318; }
.diagram-editor__menu-sep { height: 1px; margin: .25rem .35rem; background: var(--iwiki-border-subtle, #e5e7eb); }

.diagram-editor__status {
  display: flex; gap: .6rem; align-items: center; flex-shrink: 0;
  margin: 0; padding: .35rem .75rem; border-top: 1px solid var(--iwiki-border-subtle, #e5e7eb);
  color: var(--iwiki-muted-fg, #64748b); font-size: .72rem;
}
.diagram-editor__status-hint { margin-left: auto; color: var(--iwiki-muted-fg, #94a3b8); }

.diagram-editor__ghost {
  position: fixed; z-index: 60; transform: translate(-50%, -50%); pointer-events: none;
  padding: .2rem; border: 1px solid var(--iwiki-primary, #2563eb); border-radius: 6px; background: #fff;
  box-shadow: 0 8px 20px rgb(15 23 42 / 18%);
}

@media(hover:none) and (pointer:coarse){.diagram-editor__float-export{opacity:1;pointer-events:auto}.diagram-editor button{min-height:44px}}

@media(max-width:900px){.diagram-editor:not(.is-readonly){flex-direction:column;min-height:65dvh}.diagram-editor__palette{width:100%;flex:none;max-height:160px;padding:8px;box-sizing:border-box;border-right:0;border-bottom:1px solid #e5e7eb}.diagram-editor__shapes{grid-template-columns:repeat(5,minmax(0,1fr))}.diagram-editor__palette-hint,.diagram-editor__palette-note{display:none}.diagram-editor__main{min-height:45dvh}.diagram-editor__bar{flex-wrap:nowrap;overflow-x:auto;max-width:100%;box-sizing:border-box}.diagram-editor__bar>button{flex:none;white-space:nowrap}.diagram-editor__menu{max-width:calc(100vw - 16px);max-height:70dvh;overflow:auto}.diagram-editor__hint{flex-wrap:wrap}}

</style>
