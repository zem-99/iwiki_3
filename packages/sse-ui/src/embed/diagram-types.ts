/**
 * 流程图嵌入块节点。
 *
 * 沿用平台流程图（apps/iwiki-web/src/types/diagram.ts）的形状与数据结构：
 * nodes + edges 的结构化配置整体存进节点 attrs，Markdown 投影用
 * `{{diagram:<base64(config)}}`，与既有 {{video:}} / {{embed:}} 语法同风格。
 *
 * 形状表在这里放一份精简版：组件库不能反向依赖 app 的 types，
 * 而形状本质是常量表（label + 默认尺寸），保持一致即可。
 */

export type DiagramShapeKey =
  | 'rect'
  | 'roundRect'
  | 'circle'
  | 'ellipse'
  | 'diamond'
  | 'stadium'
  | 'parallelogram'
  | 'hexagon'
  | 'cylinder'
  | 'document'
  | 'actor'
  | 'umlClass'
  | 'package'
  | 'note'
  | 'text';

export interface DiagramNodeItem {
  id: string;
  shape: DiagramShapeKey;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
}
export interface DiagramEdgeItem {
  id: string;
  from: string;
  to: string;
}
export interface DiagramEmbedConfig {
  nodes: DiagramNodeItem[];
  edges: DiagramEdgeItem[];
}

/** 把 attrs 里的 config（JSON 字符串或对象）解析成标准结构 */
export function parseDiagramConfig(raw: unknown): DiagramEmbedConfig {
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as DiagramEmbedConfig;
      if (Array.isArray(parsed?.nodes)) {
        return { nodes: parsed.nodes, edges: Array.isArray(parsed.edges) ? parsed.edges : [] };
      }
    } catch {
      /* 落到默认 */
    }
  }
  if (raw && typeof raw === 'object' && Array.isArray((raw as DiagramEmbedConfig).nodes)) {
    return raw as DiagramEmbedConfig;
  }
  return { nodes: [], edges: [] };
}

/** 节点 attrs → Markdown 投影 */
export function diagramToMarkdown(configRaw: unknown): string {
  const config = parseDiagramConfig(configRaw);
  if (!config.nodes.length) return '';
  const json = JSON.stringify(config);
  // base64：避免 JSON 里的换行/花括号破坏行内语法解析
  const b64 = typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(json))) : json;
  return `{{diagram:${b64}}}`;
}

/** Markdown 投影 → 节点 attrs */
export function parseDiagramMarkdown(raw: string): DiagramEmbedConfig | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const json = typeof atob === 'function' ? decodeURIComponent(escape(atob(text))) : text;
    const parsed = JSON.parse(json) as DiagramEmbedConfig;
    return Array.isArray(parsed?.nodes) ? { nodes: parsed.nodes, edges: parsed.edges ?? [] } : null;
  } catch {
    return null;
  }
}

export const DIAGRAM_MARKDOWN_RE = /\{\{diagram:([^}]+)\}\}/;
