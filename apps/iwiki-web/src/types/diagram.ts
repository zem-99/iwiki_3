/**
 * 流程图数据模型：节点 + 连线的可视化画布（不是写 Mermaid 源码）。
 *
 * 存的是结构化 JSON（pageConfig 里），Markdown 只是给搜索/导出用的投影：
 * 一份画布既能被拖动编辑，也能被检索到「A → B」这样的关系。
 */

export type DiagramShape =
  | 'rect' | 'roundRect' | 'stadium' | 'circle' | 'ellipse' | 'diamond'
  | 'parallelogram' | 'hexagon' | 'cylinder' | 'document' | 'note'
  | 'actor' | 'umlClass' | 'package' | 'text';

export type DiagramSide = 'top' | 'right' | 'bottom' | 'left';
export type DiagramSideInput = DiagramSide | 'auto';
export type DiagramEdgeKind = 'arrow' | 'doubleArrow' | 'line' | 'dashedArrow' | 'dashedLine' | 'openArrow';

export interface DiagramNode {
  id: string;
  shape: DiagramShape;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
}

export interface DiagramEdge {
  id: string;
  from: { node: string; side: DiagramSideInput };
  to: { node: string; side: DiagramSideInput };
  kind: DiagramEdgeKind;
  label: string;
  /** 手动拖动线条后的偏移量（正交走线的中间那一折往哪挪了多少，0 = 自动居中） */
  offset?: number;
  /** 手动拖过的折角（画布坐标）：有它时按这些点走线，不再自动选边 */
  via?: Point[];
}

export const EDGE_OFFSET_MAX = 600;

export interface DiagramConfig {
  version: 2;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  /** 旧版 Mermaid 源码：转换成画布后仍然留着，搜索结果里不丢老内容 */
  legacyCode?: string;
}

export const DIAGRAM_GRID = 8;
export const NODE_MIN = { width: 40, height: 32 } as const;
export const NODE_MAX = { width: 600, height: 400 } as const;
export const DIAGRAM_LIMITS = { nodes: 400, edges: 800, textLength: 2000, labelLength: 200 } as const;

/** 每种形状的默认尺寸与中文名（面板和插入时用同一份） */
export const SHAPE_META: Record<DiagramShape, { label: string; width: number; height: number }> = {
  rect: { label: '矩形', width: 148, height: 56 },
  roundRect: { label: '圆角矩形', width: 148, height: 56 },
  stadium: { label: '起止', width: 132, height: 48 },
  circle: { label: '圆形', width: 84, height: 84 },
  ellipse: { label: '椭圆', width: 140, height: 72 },
  diamond: { label: '判定', width: 136, height: 84 },
  parallelogram: { label: '数据', width: 148, height: 56 },
  hexagon: { label: '准备', width: 148, height: 56 },
  cylinder: { label: '数据库', width: 112, height: 84 },
  document: { label: '文档', width: 148, height: 72 },
  note: { label: '注释', width: 136, height: 72 },
  actor: { label: '小人', width: 56, height: 78 },
  umlClass: { label: '类', width: 168, height: 96 },
  package: { label: '包', width: 160, height: 84 },
  text: { label: '文本', width: 120, height: 32 },
};

export const EDGE_META: Record<DiagramEdgeKind, { label: string }> = {
  arrow: { label: '箭头' },
  doubleArrow: { label: '双箭头' },
  line: { label: '直线' },
  dashedArrow: { label: '虚线箭头' },
  dashedLine: { label: '虚线' },
  openArrow: { label: '空心箭头' },
};

export const SHAPE_GROUPS: { title: string; shapes: DiagramShape[] }[] = [
  { title: '基本形状', shapes: ['rect', 'roundRect', 'circle', 'ellipse', 'diamond'] },
  { title: '流程图', shapes: ['stadium', 'parallelogram', 'hexagon', 'cylinder', 'document'] },
  { title: 'UML / 其他', shapes: ['actor', 'umlClass', 'package', 'note', 'text'] },
];

export function newDiagramId(prefix: string): string {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`}`;
}

export function emptyDiagram(config?: Partial<DiagramConfig>): DiagramConfig {
  return { version: 2, nodes: [], edges: [], ...config };
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** 读取配置：非法结构回退成空画布，旧版 Mermaid 源码原样保留在 legacyCode */
export function parseDiagramConfig(raw: Record<string, unknown> | undefined): DiagramConfig {
  const value = raw ?? {};
  const legacyCode = typeof value.legacyCode === 'string' ? value.legacyCode : typeof value.code === 'string' ? value.code : undefined;
  if (value.version !== 2) return emptyDiagram(legacyCode ? { legacyCode } : undefined);

  const nodes: DiagramNode[] = Array.isArray(value.nodes)
    ? (value.nodes as unknown[]).slice(0, DIAGRAM_LIMITS.nodes).flatMap((item) => {
        if (!record(item) || typeof item.id !== 'string' || !item.id) return [];
        const shape = (Object.keys(SHAPE_META) as DiagramShape[]).includes(item.shape as DiagramShape)
          ? (item.shape as DiagramShape)
          : 'rect';
        const meta = SHAPE_META[shape];
        return [{
          id: item.id,
          shape,
          x: Math.round(Number(item.x) || 0),
          y: Math.round(Number(item.y) || 0),
          width: clamp(Math.round(Number(item.width) || meta.width), NODE_MIN.width, NODE_MAX.width),
          height: clamp(Math.round(Number(item.height) || meta.height), NODE_MIN.height, NODE_MAX.height),
          text: String(item.text ?? '').slice(0, DIAGRAM_LIMITS.textLength),
        }];
      })
    : [];

  const ids = new Set(nodes.map((node) => node.id));
  const edges: DiagramEdge[] = Array.isArray(value.edges)
    ? (value.edges as unknown[]).slice(0, DIAGRAM_LIMITS.edges).flatMap((item) => {
        if (!record(item) || typeof item.id !== 'string') return [];
        const from = record(item.from) ? item.from : {};
        const to = record(item.to) ? item.to : {};
        const fromNode = String(from.node ?? '');
        const toNode = String(to.node ?? '');
        if (!ids.has(fromNode) || !ids.has(toNode)) return [];
        const kind = (Object.keys(EDGE_META) as DiagramEdgeKind[]).includes(item.kind as DiagramEdgeKind)
          ? (item.kind as DiagramEdgeKind)
          : 'arrow';
        const side = (value2: unknown): DiagramSideInput =>
          value2 === 'top' || value2 === 'right' || value2 === 'bottom' || value2 === 'left' ? value2 : 'auto';
        const offset = Number(item.offset);
        const via = Array.isArray(item.via)
          ? (item.via as unknown[]).slice(0, 12).flatMap((point) => {
              if (!record(point)) return [];
              const x = Number(point.x);
              const y = Number(point.y);
              return Number.isFinite(x) && Number.isFinite(y) ? [{ x: Math.round(x), y: Math.round(y) }] : [];
            })
          : [];
        return [{
          id: item.id,
          from: { node: fromNode, side: side(from.side) },
          to: { node: toNode, side: side(to.side) },
          kind,
          label: String(item.label ?? '').slice(0, DIAGRAM_LIMITS.labelLength),
          ...(Number.isFinite(offset) && offset ? { offset: clamp(Math.round(offset), -EDGE_OFFSET_MAX, EDGE_OFFSET_MAX) } : {}),
          ...(via.length ? { via } : {}),
        }];
      })
    : [];

  return { version: 2, nodes, edges, ...(legacyCode ? { legacyCode } : {}) };
}

export function isDiagramConfig(raw: Record<string, unknown> | undefined): boolean {
  return raw?.version === 2 && Array.isArray(raw.nodes);
}

export function edgeKindMeta(kind: DiagramEdgeKind) {
  return {
    dashed: kind === 'dashedArrow' || kind === 'dashedLine',
    startArrow: kind === 'doubleArrow',
    endArrow: kind === 'arrow' || kind === 'dashedArrow' || kind === 'openArrow',
    hollow: kind === 'openArrow',
  };
}

/* ------------------------------------------------------------------ */
/* 几何：锚点、自动选边、正交折线                                       */
/* ------------------------------------------------------------------ */
export interface Point { x: number; y: number }

export function nodeCenter(node: DiagramNode): Point {
  return { x: node.x + node.width / 2, y: node.y + node.height / 2 };
}

/**
 * 图形的实际范围：小人的火柴人是缩在节点框里画的（头/脚/手都留了边距），
 * 连接点和连线锚点要贴图形而不是贴框，否则看起来就是"飘在图形外面、位置错位"。
 */
export function visualBounds(node: DiagramNode): { x: number; y: number; width: number; height: number } {
  if (node.shape !== 'actor') return { x: node.x, y: node.y, width: node.width, height: node.height };
  const headR = Math.min(node.width * 0.24, node.height * 0.14);
  const armX = node.width * 0.36;
  const centerX = node.x + node.width / 2;
  const top = node.y + node.height * 0.16 - headR;
  const bottom = node.y + node.height * 0.88;
  return { x: centerX - armX, y: top, width: armX * 2, height: bottom - top };
}

/** 锚点：落在图形边界中点，两个方向分量给折线出线用 */
export function anchor(node: DiagramNode, side: DiagramSide): Point {
  const box = visualBounds(node);
  switch (side) {
    case 'top': return { x: box.x + box.width / 2, y: box.y };
    case 'bottom': return { x: box.x + box.width / 2, y: box.y + box.height };
    case 'left': return { x: box.x, y: box.y + box.height / 2 };
    default: return { x: box.x + box.width, y: box.y + box.height / 2 };
  }
}

const OPPOSITE: Record<DiagramSide, DiagramSide> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/** 没指定边时按两节点的相对位置自动选，尽量少绕弯 */
export function autoSide(from: DiagramNode, to: DiagramNode, prefer: 'from' | 'to'): DiagramSide {
  const a = nodeCenter(from);
  const b = nodeCenter(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const horizontal: DiagramSide = dx >= 0 ? 'right' : 'left';
    return prefer === 'from' ? horizontal : OPPOSITE[horizontal];
  }
  const vertical: DiagramSide = dy >= 0 ? 'bottom' : 'top';
  return prefer === 'from' ? vertical : OPPOSITE[vertical];
}

const DIR: Record<DiagramSide, Point> = {
  top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
};

/** 折线转角半径（视觉圆角，不参与命中判定） */
const CORNER = 7;

function roundedPath(points: Point[]): string {
  if (points.length < 2) return '';
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1];
    const current = points[i];
    const next = points[i + 1];
    const inLength = Math.hypot(current.x - prev.x, current.y - prev.y);
    const outLength = Math.hypot(next.x - current.x, next.y - current.y);
    const radius = Math.min(CORNER, inLength / 2, outLength / 2);
    if (radius < 1) {
      d += ` L ${current.x} ${current.y}`;
      continue;
    }
    const enter = { x: current.x + ((prev.x - current.x) / inLength) * radius, y: current.y + ((prev.y - current.y) / inLength) * radius };
    const exit = { x: current.x + ((next.x - current.x) / outLength) * radius, y: current.y + ((next.y - current.y) / outLength) * radius };
    d += ` L ${enter.x} ${enter.y} Q ${current.x} ${current.y} ${exit.x} ${exit.y}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}

export interface EdgeGeometry { d: string; points: Point[]; mid: Point }

/** 折角之间补成直角折线：拖过的折角是自由坐标，两段之间可能既不在同一行也不在同一列 */
export function routeThrough(start: Point, end: Point, middle: Point[]): Point[] {
  const targets = [start, ...middle, end];
  const out: Point[] = [targets[0]];
  for (let i = 1; i < targets.length; i += 1) {
    const prev = out[out.length - 1];
    const current = targets[i];
    if (Math.abs(prev.x - current.x) > 0.5 && Math.abs(prev.y - current.y) > 0.5) {
      const before = out.length > 1 ? out[out.length - 2] : null;
      // 顺着上一段的方向补拐点，走线才不会来回折
      const horizontalFirst = before
        ? Math.abs(before.y - prev.y) < 0.5
        : Math.abs(current.x - prev.x) >= Math.abs(current.y - prev.y);
      out.push(horizontalFirst ? { x: current.x, y: prev.y } : { x: prev.x, y: current.y });
    }
    out.push(current);
  }
  return out;
}

/** 由折点生成几何：圆角路径 + 标签中点 */
export function geometryFromPoints(points: Point[]): EdgeGeometry {
  const compact = points.filter((point, index) => index === 0
    || Math.abs(point.x - points[index - 1].x) > 0.5
    || Math.abs(point.y - points[index - 1].y) > 0.5);
  const middle = compact[Math.floor(compact.length / 2)];
  const before = compact[Math.max(0, Math.floor(compact.length / 2) - 1)];
  return {
    d: roundedPath(compact),
    points: compact,
    mid: { x: (middle.x + before.x) / 2, y: (middle.y + before.y) / 2 },
  };
}

/** 两节点之间的正交折线：先按出线方向走一小段，再直角折到目标 */
export function edgeGeometry(fromNode: DiagramNode, fromSide: DiagramSide, toNode: DiagramNode, toSide: DiagramSide, stub = 18, offset = 0): EdgeGeometry {
  const start = anchor(fromNode, fromSide);
  const end = anchor(toNode, toSide);
  const p1 = { x: start.x + DIR[fromSide].x * stub, y: start.y + DIR[fromSide].y * stub };
  const p2 = { x: end.x + DIR[toSide].x * stub, y: end.y + DIR[toSide].y * stub };

  const horizontalFrom = fromSide === 'left' || fromSide === 'right';
  const horizontalTo = toSide === 'left' || toSide === 'right';
  const points: Point[] = [start, p1];
  if (horizontalFrom && horizontalTo) {
    // 竖折：offset 决定中间这条竖线横在哪里
    const midX = Math.round((p1.x + p2.x) / 2) + offset;
    if (Math.abs(p1.y - p2.y) > 1) points.push({ x: midX, y: p1.y }, { x: midX, y: p2.y });
  } else if (!horizontalFrom && !horizontalTo) {
    const midY = Math.round((p1.y + p2.y) / 2) + offset;
    if (Math.abs(p1.x - p2.x) > 1) points.push({ x: p1.x, y: midY }, { x: p2.x, y: midY });
  } else if (horizontalFrom) {
    // 横进竖出：offset 把转角那一列挪开
    const cornerX = p2.x + offset;
    points.push({ x: cornerX, y: p1.y }, { x: cornerX, y: p2.y });
  } else {
    const cornerY = p2.y + offset;
    points.push({ x: p1.x, y: cornerY }, { x: p2.x, y: cornerY });
  }
  points.push(p2, end);

  // 去掉重合点，避免出现 0 长度线段
  const compact = points.filter((point, index) => index === 0 || Math.abs(point.x - points[index - 1].x) > 0.5 || Math.abs(point.y - points[index - 1].y) > 0.5);
  const middle = compact[Math.floor(compact.length / 2)];
  const before = compact[Math.max(0, Math.floor(compact.length / 2) - 1)];
  const mid = { x: (middle.x + before.x) / 2, y: (middle.y + before.y) / 2 };
  return { d: roundedPath(compact), points: compact, mid };
}

/** 偏移量作用在哪条轴上：竖折看 x，横折看 y，混合走线看转角那条轴 */
export function edgeOffsetAxis(fromSide: DiagramSide, toSide: DiagramSide): 'x' | 'y' {
  const horizontalFrom = fromSide === 'left' || fromSide === 'right';
  const horizontalTo = toSide === 'left' || toSide === 'right';
  if (horizontalFrom && horizontalTo) return 'x';
  if (!horizontalFrom && !horizontalTo) return 'y';
  return horizontalFrom ? 'x' : 'y';
}

/** 离得最近的那条边：把连线端点拖到节点上时，用来决定吸附到哪一边 */
export function nearestSide(node: DiagramNode, point: Point): DiagramSide {
  const box = visualBounds(node);
  const distances: [DiagramSide, number][] = [
    ['top', Math.abs(point.y - box.y)],
    ['bottom', Math.abs(point.y - (box.y + box.height))],
    ['left', Math.abs(point.x - box.x)],
    ['right', Math.abs(point.x - (box.x + box.width))],
  ];
  return distances.sort((a, b) => a[1] - b[1])[0][0];
}

/** 自环：从右侧出线绕一圈回到顶部 */
function selfLoop(node: DiagramNode): EdgeGeometry {
  const start = anchor(node, 'right');
  // 贴着画布顶端时改成从下方绕，箭头不会跑到画布外面
  const above = node.y >= 44;
  const end = anchor(node, above ? 'top' : 'bottom');
  const outX = node.x + node.width + 34;
  const outY = above ? node.y - 34 : node.y + node.height + 34;
  const points = [start, { x: outX, y: start.y }, { x: outX, y: outY }, { x: end.x, y: outY }, end];
  return { d: roundedPath(points), points, mid: { x: outX, y: outY } };
}

/** 一条连线的完整几何：两端节点 + 自动选边 + 自环 */
export function edgePathFor(edge: DiagramEdge, nodes: Map<string, DiagramNode>): EdgeGeometry | null {
  const from = nodes.get(edge.from.node);
  const to = nodes.get(edge.to.node);
  if (!from || !to) return null;
  if (from.id === to.id) return selfLoop(from);
  const fromSide = edge.from.side === 'auto' ? autoSide(from, to, 'from') : edge.from.side;
  const toSide = edge.to.side === 'auto' ? autoSide(from, to, 'to') : edge.to.side;
  if (edge.via?.length) {
    // 手动调过折角：按折角走线，两端各留一小段出线
    const start = anchor(from, fromSide);
    const end = anchor(to, toSide);
    const out = { x: start.x + DIR[fromSide].x * 18, y: start.y + DIR[fromSide].y * 18 };
    const into = { x: end.x + DIR[toSide].x * 18, y: end.y + DIR[toSide].y * 18 };
    return geometryFromPoints(routeThrough(start, end, [out, ...edge.via, into]));
  }
  return edgeGeometry(from, fromSide, to, toSide, 18, edge.offset ?? 0);
}

/** 点到折线的距离：用于点选连线 */
export function distanceToPolyline(point: Point, points: Point[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq ? clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq, 0, 1) : 0;
    best = Math.min(best, Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy)));
  }
  return best;
}

export function pointInNode(point: Point, node: DiagramNode, padding = 0): boolean {
  return point.x >= node.x - padding && point.x <= node.x + node.width + padding
    && point.y >= node.y - padding && point.y <= node.y + node.height + padding;
}

/* ------------------------------------------------------------------ */
/* 形状路径：渲染器与导出共用                                          */
/* ------------------------------------------------------------------ */
export function shapePath(node: DiagramNode): string {
  const { x, y, width: w, height: h } = node;
  switch (node.shape) {
    case 'roundRect':
      return `M ${x + 12} ${y} H ${x + w - 12} Q ${x + w} ${y} ${x + w} ${y + 12} V ${y + h - 12} Q ${x + w} ${y + h} ${x + w - 12} ${y + h} H ${x + 12} Q ${x} ${y + h} ${x} ${y + h - 12} V ${y + 12} Q ${x} ${y} ${x + 12} ${y} Z`;
    case 'stadium': {
      const r = Math.min(h / 2, w / 2);
      return `M ${x + r} ${y} H ${x + w - r} A ${r} ${r} 0 0 1 ${x + w - r} ${y + h} H ${x + r} A ${r} ${r} 0 0 1 ${x + r} ${y} Z`;
    }
    case 'diamond':
      return `M ${x + w / 2} ${y} L ${x + w} ${y + h / 2} L ${x + w / 2} ${y + h} L ${x} ${y + h / 2} Z`;
    case 'parallelogram': {
      const skew = Math.min(22, w / 5);
      return `M ${x + skew} ${y} H ${x + w} L ${x + w - skew} ${y + h} H ${x} Z`;
    }
    case 'hexagon': {
      const inset = Math.min(22, w / 5);
      return `M ${x + inset} ${y} H ${x + w - inset} L ${x + w} ${y + h / 2} L ${x + w - inset} ${y + h} H ${x + inset} L ${x} ${y + h / 2} Z`;
    }
    case 'cylinder': {
      const ry = Math.min(14, h / 5);
      return `M ${x} ${y + ry} A ${w / 2} ${ry} 0 0 1 ${x + w} ${y + ry} V ${y + h - ry} A ${w / 2} ${ry} 0 0 1 ${x} ${y + h - ry} Z`;
    }
    case 'document': {
      const wave = Math.min(16, h / 4);
      return `M ${x} ${y} H ${x + w} V ${y + h - wave} C ${x + w * 0.72} ${y + h + wave * 0.35} ${x + w * 0.28} ${y + h - wave * 1.7} ${x} ${y + h - wave * 0.6} Z`;
    }
    case 'note': {
      const fold = Math.min(20, w / 4, h / 4);
      return `M ${x} ${y} H ${x + w - fold} L ${x + w} ${y + fold} V ${y + h} H ${x} Z`;
    }
    case 'package': {
      const tab = Math.min(46, w / 3);
      const tabHeight = Math.min(18, h / 4);
      return `M ${x} ${y} H ${x + tab} V ${y + tabHeight} H ${x + w} V ${y + h} H ${x} Z`;
    }
    case 'text':
      return '';
    case 'circle':
    case 'ellipse':
      return '';
    default:
      return `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`;
  }
}

/** 圆形/椭圆用 <ellipse>，其余用 <path> */
export function isEllipseShape(shape: DiagramShape): boolean {
  return shape === 'circle' || shape === 'ellipse';
}

/* ------------------------------------------------------------------ */
/* Markdown 投影：搜索、导出、版本对比都靠它                            */
/* ------------------------------------------------------------------ */
export function diagramToMarkdown(config: DiagramConfig): string {
  const byId = new Map(config.nodes.map((node) => [node.id, node]));
  const label = (node: DiagramNode) => (node.text.trim().split('\n')[0] || SHAPE_META[node.shape].label).replace(/[[\](){}]/g, '');
  const lines: string[] = ['## 流程图', ''];
  const connected = new Set<string>();
  for (const edge of config.edges) {
    const from = byId.get(edge.from.node);
    const to = byId.get(edge.to.node);
    if (!from || !to) continue;
    connected.add(from.id);
    connected.add(to.id);
    const arrow = edge.kind === 'line' || edge.kind === 'dashedLine' ? '—' : '→';
    const note = edge.label.trim() ? `（${edge.label.trim()}）` : '';
    lines.push(`- ${label(from)} ${arrow}${note} ${label(to)}`);
  }
  const loose = config.nodes.filter((node) => !connected.has(node.id));
  if (loose.length) {
    lines.push('', '独立节点：');
    for (const node of loose) lines.push(`- ${label(node)}`);
  }
  if (config.legacyCode?.trim()) lines.push('', '原 Mermaid 源码：', '', '```mermaid', config.legacyCode.trim(), '```');
  return `${lines.join('\n')}\n`;
}

/* ------------------------------------------------------------------ */
/* 旧版 Mermaid 源码 → 画布（尽力而为，认不出来就给空白画布）            */
/* ------------------------------------------------------------------ */
interface ParsedMermaid { nodes: { key: string; shape: DiagramShape; text: string }[]; edges: { from: string; to: string; label: string; dashed: boolean }[] }

/** 节点括号写法 → 形状；长括号优先，避免 ( 抢了 ([ 的位置 */
const MERMAID_PAIRS: [string, string, DiagramShape][] = [
  ['([', '])', 'stadium'],
  ['((', '))', 'circle'],
  ['[[', ']]', 'rect'],
  ['{{', '}}', 'hexagon'],
  ['[', ']', 'rect'],
  ['(', ')', 'roundRect'],
  ['{', '}', 'diamond'],
  ['>', ']', 'rect'],
];

/** 连线写法，按「带标签 → 普通」的顺序匹配，`A -- 是 --> B` 不能被 `--` 抢走 */
const MERMAID_EDGES: { re: RegExp; dashed?: boolean; label?: boolean }[] = [
  { re: /^(.+?)\s*--\s*(.+?)\s*-->\s*(.+)$/, label: true },
  { re: /^(.+?)\s*-\.->\s*\|(.+?)\|\s*(.+)$/, label: true, dashed: true },
  { re: /^(.+?)\s*-->\s*\|(.+?)\|\s*(.+)$/, label: true },
  { re: /^(.+?)\s*-\.->\s*(.+)$/, dashed: true },
  { re: /^(.+?)\s*-{2,}>\s*(.+)$/ },
  { re: /^(.+?)\s*={2,}>\s*(.+)$/ },
  { re: /^(.+?)\s*-{2,}\s*(.+)$/ },
];

export function parseMermaidFlowchart(code: string): ParsedMermaid {
  const nodes = new Map<string, { key: string; shape: DiagramShape; text: string }>();
  const edges: ParsedMermaid['edges'] = [];

  const declare = (raw: string): string | null => {
    const text = raw.trim().replace(/^["']|["']$/g, '');
    const idMatch = /^([A-Za-z0-9_\u4e00-\u9fa5]+)/.exec(text);
    if (!idMatch) return null;
    const key = idMatch[1];
    let rest = text.slice(key.length).trim();
    let shape: DiagramShape = 'rect';
    let label = '';
    for (const [open, close, kind] of MERMAID_PAIRS) {
      if (rest.startsWith(open) && rest.endsWith(close) && rest.length >= open.length + close.length) {
        shape = kind;
        label = rest.slice(open.length, rest.length - close.length).trim();
        break;
      }
    }
    const cleaned = (label || key).replace(/^["']|["']$/g, '').replace(/<br\s*\/?>/gi, '\n');
    if (!nodes.has(key)) nodes.set(key, { key, shape, text: cleaned });
    return key;
  };

  for (const rawLine of code.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^(flowchart|graph)\s+\w+/i, '').replace(/;+$/, '');
    if (!line || line.startsWith('%%') || line.startsWith('subgraph') || line === 'end' || line.startsWith('classDef') || line.startsWith('linkStyle') || line.startsWith('style ')) continue;
    const matched = MERMAID_EDGES.map((rule) => ({ rule, match: rule.re.exec(line) })).find((item) => item.match);
    if (matched?.match) {
      const [, left, second, third] = matched.match;
      const from = declare(left ?? '');
      const to = declare(matched.rule.label ? (third ?? '') : (second ?? ''));
      if (from && to) edges.push({ from, to, label: matched.rule.label ? (second ?? '').trim() : '', dashed: !!matched.rule.dashed });
      continue;
    }
    declare(line);
  }
  return { nodes: [...nodes.values()], edges };
}

/** 依 BFS 层次给个初始布局，转换后直接能看（尊重源码里的方向，回边绕开正向连线） */
export function mermaidToDiagram(code: string): DiagramConfig {
  const { nodes, edges } = parseMermaidFlowchart(code);
  const direction = (/^\s*(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)/im.exec(code)?.[1] ?? 'TD').toUpperCase();
  const vertical = direction !== 'LR' && direction !== 'RL';
  const reversed = direction === 'BT' || direction === 'RL';

  const depth = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const node of nodes) { outgoing.set(node.key, []); incoming.set(node.key, 0); }
  for (const edge of edges) {
    outgoing.get(edge.from)?.push(edge.to);
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
  }
  const queue: string[] = [];
  for (const node of nodes) {
    if ((incoming.get(node.key) ?? 0) === 0) {
      depth.set(node.key, 0);
      queue.push(node.key);
    }
  }
  for (;;) {
    while (queue.length) {
      const key = queue.shift()!;
      for (const next of outgoing.get(key) ?? []) {
        // 已经分过层的节点不再因为回边加深：循环结构否则会被推到很远的列上
        if (depth.has(next)) continue;
        depth.set(next, (depth.get(key) ?? 0) + 1);
        queue.push(next);
      }
    }
    // 全是环（没有入度为 0 的节点）时按出现顺序补一个种子，否则所有节点会挤在同一层
    const missing = nodes.find((node) => !depth.has(node.key));
    if (!missing) break;
    depth.set(missing.key, 0);
    queue.push(missing.key);
  }

  const maxLevel = nodes.reduce((max, node) => Math.max(max, depth.get(node.key) ?? 0), 0);
  const levelOf = new Map<string, number>();
  const rows = new Map<number, string[]>();
  for (const node of nodes) {
    const raw = depth.get(node.key) ?? 0;
    const level = reversed ? maxLevel - raw : raw;
    levelOf.set(node.key, raw);
    rows.set(level, [...(rows.get(level) ?? []), node.key]);
  }

  const [stepX, stepY] = vertical ? [210, 150] : [260, 130];
  const idByKey = new Map<string, string>();
  const built: DiagramNode[] = nodes.map((node) => {
    const level = reversed ? maxLevel - (depth.get(node.key) ?? 0) : depth.get(node.key) ?? 0;
    const index = rows.get(level)!.indexOf(node.key);
    const meta = SHAPE_META[node.shape];
    const id = newDiagramId('n');
    idByKey.set(node.key, id);
    return {
      id,
      shape: node.shape,
      x: 60 + (vertical ? index * stepX : level * stepX),
      y: 60 + (vertical ? level * stepY : index * stepY),
      width: meta.width,
      height: meta.height,
      text: node.text,
    };
  });

  // 回边（指向同级或更前面的节点）从侧面绕过去，避免和正向连线叠在一起
  const backSides = vertical ? { from: 'left' as const, to: 'left' as const } : { from: 'bottom' as const, to: 'bottom' as const };
  const mapped: DiagramEdge[] = edges.flatMap((edge) => {
    const from = idByKey.get(edge.from);
    const to = idByKey.get(edge.to);
    if (!from || !to) return [];
    const isBack = (levelOf.get(edge.to) ?? 0) <= (levelOf.get(edge.from) ?? 0);
    return [{
      id: newDiagramId('e'),
      from: { node: from, side: isBack ? backSides.from : ('auto' as const) },
      to: { node: to, side: isBack ? backSides.to : ('auto' as const) },
      kind: edge.dashed ? 'dashedArrow' as const : 'arrow' as const,
      label: edge.label,
    }];
  });

  return emptyDiagram({ nodes: built, edges: mapped, legacyCode: code });
}
